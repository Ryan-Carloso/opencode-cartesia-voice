import { Rpc } from "@opencode/plugin/rpc"

const empty = { type: "object", additionalProperties: false } as const

const state = {
  type: "object",
  properties: {
    status: { type: "string", enum: ["idle", "speaking", "paused"] },
    rate: { type: "number" },
    enabled: { type: "boolean" },
    messageID: { type: "string" },
    preview: { type: "string" },
  },
  required: ["status", "rate", "enabled"],
  additionalProperties: false,
} as const

const speed = {
  type: "object",
  properties: {
    rate: { type: "number" },
    delta: { type: "number" },
  },
  additionalProperties: false,
} as const

const enabled = {
  type: "object",
  properties: {
    enabled: { type: "boolean" },
  },
  required: ["enabled"],
  additionalProperties: false,
} as const

const settings = {
  type: "object",
  properties: {
    enabled: { type: "boolean" },
    rate: { type: "number" },
    hasKey: { type: "boolean" },
    envKey: { type: "boolean" },
    voiceID: { type: "string" },
    language: { type: "string" },
  },
  required: ["enabled", "rate", "hasKey", "envKey", "voiceID", "language"],
  additionalProperties: false,
} as const

const key = {
  type: "object",
  properties: {
    key: { type: "string" },
  },
  required: ["key"],
  additionalProperties: false,
} as const

const result = {
  type: "object",
  properties: {
    ok: { type: "boolean" },
    message: { type: "string" },
  },
  required: ["ok", "message"],
  additionalProperties: false,
} as const

export const CartesiaVoice = Rpc.define({
  id: "cartesia-voice",
  methods: {
    state: { input: empty, output: state },
    pause: { input: empty, output: state },
    resume: { input: empty, output: state },
    replay: { input: empty, output: state },
    stop: { input: empty, output: state },
    speed: { input: speed, output: state },
    setEnabled: { input: enabled, output: state },
    settings: { input: empty, output: settings },
    setAPIKey: { input: key, output: result },
    clearAPIKey: { input: empty, output: result },
  },
  events: {
    state: { schema: state },
  },
})

export type VoiceStatus = "idle" | "speaking" | "paused"

export type VoiceWireState = {
  status: VoiceStatus
  rate: number
  enabled: boolean
  messageID?: string
  preview?: string
}

export function parseState(value: unknown): VoiceWireState | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined
  const record = value as Record<string, unknown>
  const status = record.status
  const rate = record.rate
  const isEnabled = record.enabled
  if (status !== "idle" && status !== "speaking" && status !== "paused") return undefined
  if (typeof rate !== "number" || typeof isEnabled !== "boolean") return undefined
  const parsed: VoiceWireState = { status, rate, enabled: isEnabled }
  if (typeof record.messageID === "string") parsed.messageID = record.messageID
  if (typeof record.preview === "string") parsed.preview = record.preview
  return parsed
}

export type VoiceSettings = {
  enabled: boolean
  rate: number
  hasKey: boolean
  envKey: boolean
  voiceID: string
  language: string
}

export function parseSettings(value: unknown): VoiceSettings | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined
  const record = value as Record<string, unknown>
  if (typeof record.enabled !== "boolean") return undefined
  if (typeof record.rate !== "number") return undefined
  if (typeof record.hasKey !== "boolean") return undefined
  if (typeof record.envKey !== "boolean") return undefined
  if (typeof record.voiceID !== "string") return undefined
  if (typeof record.language !== "string") return undefined
  return {
    enabled: record.enabled,
    rate: record.rate,
    hasKey: record.hasKey,
    envKey: record.envKey,
    voiceID: record.voiceID,
    language: record.language,
  }
}

export type ActionResult = {
  ok: boolean
  message: string
}

export function parseResult(value: unknown): ActionResult | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined
  const record = value as Record<string, unknown>
  if (typeof record.ok !== "boolean" || typeof record.message !== "string") return undefined
  return { ok: record.ok, message: record.message }
}
