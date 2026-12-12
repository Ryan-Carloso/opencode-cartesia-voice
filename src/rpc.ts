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
