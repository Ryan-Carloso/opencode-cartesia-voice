import { spawn, type ChildProcess } from "node:child_process"
import { appendFile, chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"

import { Plugin } from "@opencode/plugin"

import { CartesiaVoice, type VoiceStatus, type VoiceWireState } from "./rpc.js"

const CARTESIA_URL = "https://api.cartesia.ai/tts/bytes"
const CARTESIA_VERSION = "2026-08-14"
const MIN_RATE = 0.5
const MAX_RATE = 2
const LOG_FILE = join(homedir(), ".local", "share", "opencode", "log", "cartesia-voice.log")
const KEY_FILE = join(homedir(), ".config", "opencode", "secrets", "cartesia-key")

type Settings = {
  enabled: boolean
  voiceID: string
  modelID: string
  language: string
  volume: number
  maxChars: number
  speakSubagents: boolean
}

const DEFAULTS: Settings = {
  enabled: true,
  voiceID: "db6b0ed5-d5d3-463d-ae85-518a07d3c2b4",
  modelID: "sonic-3.6",
  language: "pt-BR",
  volume: 1,
  maxChars: 1200,
  speakSubagents: false,
}

type Playback = {
  status: VoiceStatus
  rate: number
  enabled: boolean
  messageID?: string
  preview?: string
}

type VoiceRuntime = {
  controller?: AbortController
  spoken: Set<string>
  playback: Playback
  player?: ChildProcess
  file?: string
  lastText?: string
  emit?: (data: VoiceWireState) => void
}

const registry = globalThis as unknown as { __opencodeCartesiaVoiceV2?: VoiceRuntime }

function voiceRuntime(): VoiceRuntime {
  const existing = registry.__opencodeCartesiaVoiceV2
  if (existing) {
    if (!(existing.spoken instanceof Set)) existing.spoken = new Set<string>()
    if (!existing.playback) existing.playback = { status: "idle", rate: 1, enabled: DEFAULTS.enabled }
    return existing
  }
  const created: VoiceRuntime = {
    spoken: new Set<string>(),
    playback: { status: "idle", rate: 1, enabled: DEFAULTS.enabled },
  }
  registry.__opencodeCartesiaVoiceV2 = created
  return created
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function readOption<T>(options: Record<string, unknown>, key: string, fallback: T): T {
  const value = options[key]
  if (typeof value === typeof fallback) return value as T
  return fallback
}

function resolveSettings(options: unknown): Settings {
  const values = isRecord(options) ? options : {}
  return {
    enabled: readOption(values, "enabled", DEFAULTS.enabled),
    voiceID: readOption(values, "voiceID", DEFAULTS.voiceID),
    modelID: readOption(values, "modelID", DEFAULTS.modelID),
    language: readOption(values, "language", DEFAULTS.language),
    volume: readOption(values, "volume", DEFAULTS.volume),
    maxChars: readOption(values, "maxChars", DEFAULTS.maxChars),
    speakSubagents: readOption(values, "speakSubagents", DEFAULTS.speakSubagents),
  }
}

async function log(message: string): Promise<void> {
  try {
    await mkdir(join(homedir(), ".local", "share", "opencode", "log"), { recursive: true })
    await appendFile(LOG_FILE, `${new Date().toISOString()} ${message}\n`)
  } catch {
    // Logging must never break a turn.
  }
}

async function readAPIKey(): Promise<string | undefined> {
  const fromEnv = process.env.CARTESIA_API_KEY?.trim()
  if (fromEnv) return fromEnv
  try {
    const fromFile = (await readFile(KEY_FILE, "utf8")).trim()
    return fromFile.length > 0 ? fromFile : undefined
  } catch {
    return undefined
  }
}

function environmentKey(): string | undefined {
  return process.env.CARTESIA_API_KEY?.trim() || undefined
}

async function hasStoredKey(): Promise<boolean> {
  try {
    return (await readFile(KEY_FILE, "utf8")).trim().length > 0
  } catch {
    return false
  }
}

async function validateKey(key: string): Promise<{ ok: boolean; message: string }> {
  try {
    const response = await fetch("https://api.cartesia.ai/voices?limit=1", {
      headers: {
        "X-API-Key": key,
        "Cartesia-Version": CARTESIA_VERSION,
      },
    })
    if (response.ok) return { ok: true, message: "Cartesia accepted the key" }
    if (response.status === 401) return { ok: false, message: "Cartesia rejected the key (401)" }
    return { ok: false, message: `Cartesia returned ${response.status}` }
  } catch {
    return { ok: false, message: "Could not reach Cartesia" }
  }
}

async function saveAPIKey(key: string): Promise<void> {
  await mkdir(join(homedir(), ".config", "opencode", "secrets"), { recursive: true, mode: 0o700 })
  await writeFile(KEY_FILE, key, { mode: 0o600 })
  await chmod(KEY_FILE, 0o600)
}

function toSpeech(markdown: string, maxChars: number): string {
  const text = markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s{0,3}>\s?/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/\|/g, " ")
    .replace(/[*_~]{1,3}/g, "")
    .replace(/\s+/g, " ")
    .trim()

  if (text.length <= maxChars) return text

  const cut = text.slice(0, maxChars)
  const stop = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "))
  return (stop > maxChars / 2 ? cut.slice(0, stop + 1) : cut).trim()
}

function wire(runtime: VoiceRuntime): VoiceWireState {
  const state: VoiceWireState = {
    status: runtime.playback.status,
    rate: runtime.playback.rate,
    enabled: runtime.playback.enabled,
  }
  if (runtime.playback.messageID) state.messageID = runtime.playback.messageID
  if (runtime.playback.preview) state.preview = runtime.playback.preview
  return state
}

function publish(runtime: VoiceRuntime): void {
  runtime.emit?.(wire(runtime))
}

function killPlayer(runtime: VoiceRuntime): void {
  if (runtime.player && runtime.player.exitCode === null) runtime.player.kill("SIGTERM")
  runtime.player = undefined
}

function startFile(runtime: VoiceRuntime, file: string, text: string, messageID?: string): void {
  killPlayer(runtime)
  if (runtime.file && runtime.file !== file) {
    const previous = runtime.file
    void rm(previous, { force: true })
  }
  runtime.file = file

  const player = spawn("afplay", ["-r", runtime.playback.rate.toFixed(2), file], { stdio: "ignore" })
  runtime.player = player
  runtime.playback = {
    ...runtime.playback,
    status: "speaking",
    messageID,
    preview: text.slice(0, 80),
  }
  publish(runtime)

  player.on("exit", () => {
    if (runtime.player !== player) return
    runtime.player = undefined
    runtime.playback = { ...runtime.playback, status: "idle" }
    publish(runtime)
  })
  player.on("error", (error) => {
    void log(`afplay failed: ${error.message}`)
    if (runtime.player === player) {
      runtime.player = undefined
      runtime.playback = { ...runtime.playback, status: "idle" }
      publish(runtime)
    }
  })
}

function pause(runtime: VoiceRuntime): void {
  if (runtime.playback.status !== "speaking" || !runtime.player) return
  runtime.player.kill("SIGSTOP")
  runtime.playback = { ...runtime.playback, status: "paused" }
  publish(runtime)
}

function resume(runtime: VoiceRuntime): void {
  if (runtime.playback.status !== "paused" || !runtime.player) return
  runtime.player.kill("SIGCONT")
  runtime.playback = { ...runtime.playback, status: "speaking" }
  publish(runtime)
}

function stop(runtime: VoiceRuntime): void {
  killPlayer(runtime)
  if (runtime.file) {
    const file = runtime.file
    runtime.file = undefined
    void rm(file, { force: true })
  }
  runtime.playback = { ...runtime.playback, status: "idle" }
  publish(runtime)
}

function clampRate(rate: number): number {
  if (!Number.isFinite(rate)) return 1
  return Math.min(MAX_RATE, Math.max(MIN_RATE, Math.round(rate * 100) / 100))
}

function setRate(runtime: VoiceRuntime, rate: number): void {
  runtime.playback = { ...runtime.playback, rate: clampRate(rate) }
  // afplay takes the rate at spawn time, so an active clip restarts to apply it.
  if (runtime.file && runtime.playback.status !== "idle") {
    startFile(runtime, runtime.file, runtime.playback.preview ?? runtime.lastText ?? "")
    return
  }
  publish(runtime)
}

async function synthesize(text: string, settings: Settings): Promise<string> {
  const key = await readAPIKey()
  if (!key) throw new Error(`no API key: set CARTESIA_API_KEY or write ${KEY_FILE}`)

  const response = await fetch(CARTESIA_URL, {
    method: "POST",
    headers: {
      "X-API-Key": key,
      "Cartesia-Version": CARTESIA_VERSION,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model_id: settings.modelID,
      transcript: text,
      voice: { mode: "id", id: settings.voiceID },
      output_format: { container: "wav", encoding: "pcm_s16le", sample_rate: 44100 },
      language: settings.language,
      generation_config: { volume: settings.volume },
    }),
  })

  if (!response.ok) {
    const body = await response.text()
    throw new Error(`Cartesia ${response.status}: ${body.slice(0, 300)}`)
  }

  const audio = Buffer.from(await response.arrayBuffer())
  const file = join(tmpdir(), `opencode-cartesia-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.wav`)
  await writeFile(file, audio)
  return file
}

async function speak(
  runtime: VoiceRuntime,
  settings: Settings,
  text: string,
  options: { force?: boolean; messageID?: string } = {},
): Promise<boolean> {
  if (!runtime.playback.enabled && options.force !== true) return false

  const transcript = toSpeech(text, settings.maxChars)
  if (transcript.length < 2) return false

  runtime.lastText = transcript
  const file = await synthesize(transcript, settings)
  startFile(runtime, file, transcript, options.messageID)
  return true
}

async function replay(runtime: VoiceRuntime, settings: Settings): Promise<void> {
  if (runtime.file) {
    startFile(runtime, runtime.file, runtime.playback.preview ?? runtime.lastText ?? "")
    return
  }
  if (runtime.lastText) {
    await speak(runtime, settings, runtime.lastText, { force: true })
  }
}

type AssistantReply = {
  id: string
  text: string
}

function lastAssistantReply(messages: readonly unknown[]): AssistantReply | undefined {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (!isRecord(message) || message.type !== "assistant") continue
    if (typeof message.id !== "string" || !Array.isArray(message.content)) continue

    const parts: string[] = []
    for (const part of message.content) {
      if (!isRecord(part) || part.type !== "text" || typeof part.text !== "string") continue
      parts.push(part.text)
    }

    const text = parts.join("\n").trim()
    if (text.length === 0) continue
    return { id: message.id, text }
  }
  return undefined
}

// A message may reach several plugin instances (server reloads, multiple
// directories) or processes. The lock file lets exactly one of them speak it.
async function claimMessage(messageID: string): Promise<boolean> {
  try {
    const directory = join(tmpdir(), "opencode-cartesia-spoken")
    await mkdir(directory, { recursive: true })
    const safeID = messageID.replace(/[^a-zA-Z0-9_-]/g, "_")
    await writeFile(join(directory, `${safeID}.lock`), String(Date.now()), { flag: "wx" })
    return true
  } catch {
    return false
  }
}

export default Plugin.define({
  id: "cartesia-voice",
  async setup(ctx) {
    const settings = resolveSettings(ctx.options)
    const runtime = voiceRuntime()
    runtime.controller?.abort()
    const controller = new AbortController()
    runtime.controller = controller
    const spoken = runtime.spoken

    const persisted = await ctx.storage.get("settings")
    if (isRecord(persisted) && typeof persisted.enabled === "boolean") {
      runtime.playback = { ...runtime.playback, enabled: persisted.enabled }
    }

    const registration = await ctx.rpc.register(CartesiaVoice, {
      state: async () => wire(runtime),
      pause: async () => {
        pause(runtime)
        return wire(runtime)
      },
      resume: async () => {
        resume(runtime)
        return wire(runtime)
      },
      replay: async () => {
        await replay(runtime, settings)
        return wire(runtime)
      },
      stop: async () => {
        stop(runtime)
        return wire(runtime)
      },
      speed: async (input) => {
        const values = isRecord(input) ? input : {}
        const current = runtime.playback.rate
        const delta = typeof values.delta === "number" ? values.delta : undefined
        const rate = typeof values.rate === "number" ? values.rate : current + (delta ?? 0)
        setRate(runtime, rate)
        return wire(runtime)
      },
      setEnabled: async (input) => {
        const values = isRecord(input) ? input : {}
        const enabled = values.enabled === true
        runtime.playback = { ...runtime.playback, enabled }
        publish(runtime)
        try {
          await ctx.storage.set("settings", { enabled })
        } catch {
          await log("could not persist the enabled setting")
        }
        return wire(runtime)
      },
      settings: async () => {
        const env = environmentKey()
        return {
          enabled: runtime.playback.enabled,
          rate: runtime.playback.rate,
          hasKey: Boolean(env) || (await hasStoredKey()),
          envKey: Boolean(env),
          voiceID: settings.voiceID,
          language: settings.language,
        }
      },
      setAPIKey: async (input) => {
        const values = isRecord(input) ? input : {}
        const candidate = typeof values.key === "string" ? values.key.trim() : ""
        if (candidate.length < 10) return { ok: false, message: "That key looks too short" }
        const check = await validateKey(candidate)
        if (!check.ok) return check
        try {
          await saveAPIKey(candidate)
          return { ok: true, message: "API key saved" }
        } catch {
          return { ok: false, message: "Could not write the key file" }
        }
      },
      clearAPIKey: async () => {
        try {
          await rm(KEY_FILE, { force: true })
        } catch {
          return { ok: false, message: "Could not remove the key file" }
        }
        if (environmentKey()) {
          return { ok: false, message: "File removed, but CARTESIA_API_KEY is still set in the environment" }
        }
        return { ok: true, message: "API key removed" }
      },
    })

    runtime.emit = (data) => {
      void registration.events.emit("state", data).catch(() => {})
    }
    publish(runtime)

    await ctx.tool.transform((editor) => {
      editor.add({
        name: "speak",
        description:
          "Speak text aloud through the local speakers using Cartesia TTS. Use it for short spoken notifications.",
        input: {
          type: "object",
          properties: {
            text: { type: "string", description: "Text to speak aloud." },
          },
          required: ["text"],
          additionalProperties: false,
        },
        options: { codemode: false },
        execute: async (input, context) => {
          if (!isRecord(input) || typeof input.text !== "string" || input.text.trim().length === 0) {
            throw new Error("text is required")
          }
          const played = await speak(runtime, settings, input.text, { force: true })
          if (!played) throw new Error("Cartesia is not configured or returned no audio")
          return { content: "Spoken." }
        },
      })
    })

    void (async () => {
      try {
        await log(`subscribed pid=${process.pid}`)
        for await (const event of ctx.event.subscribe({
          types: ["session.execution.succeeded"],
          signal: controller.signal,
        })) {
          if (!runtime.playback.enabled) continue

          const sessionID = event.data.sessionID
          void (async () => {
            try {
              if (runtime.controller !== controller) return

              const session = await ctx.session.get({ sessionID })
              if (session.parentID && !settings.speakSubagents) return

              const messages: readonly unknown[] = await ctx.session.context({ sessionID })
              const reply = lastAssistantReply(messages)
              if (!reply || spoken.has(reply.id)) return
              if (runtime.controller !== controller) return
              if (!(await claimMessage(reply.id))) return

              spoken.add(reply.id)
              if (spoken.size > 50) {
                const oldest = spoken.values().next()
                if (!oldest.done) spoken.delete(oldest.value)
              }

              const played = await speak(runtime, settings, reply.text, { messageID: reply.id })
              if (played) await log(`spoke ${reply.id}`)
            } catch (error) {
              await log(`speak failed: ${error instanceof Error ? error.message : String(error)}`)
            }
          })()
        }
      } catch (error) {
        if (controller.signal.aborted) return
        await log(`event stream failed: ${error instanceof Error ? error.message : String(error)}`)
      }
    })()

    return () => {
      if (runtime.controller === controller) {
        runtime.controller = undefined
        controller.abort()
      }
    }
  },
})
