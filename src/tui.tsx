/** @jsxImportSource @opentui/solid */
import { appendFileSync } from "node:fs"

import { Plugin } from "@opencode/plugin/tui"

import {
  CartesiaVoice,
  parseResult,
  parseSettings,
  parseState,
  type VoiceSettings,
  type VoiceWireState,
} from "./rpc.js"

function trace(message: string): void {
  try {
    appendFileSync("/tmp/cartesia-tui.log", `${new Date().toISOString()} ${message}\n`)
  } catch {
    // Trace logging is best effort.
  }
}

type UiState = {
  status: VoiceWireState["status"]
  rate: number
  enabled: boolean
  preview: string
}

export default Plugin.define({
  id: "cartesia-voice.tui",
  setup(context) {
    trace(`setup pid=${process.pid}`)
    const voice = context.client.rpc(CartesiaVoice)
    const [state, update] = context.storage.memory<UiState>("cartesia-voice", {
      initial: { status: "idle", rate: 1, enabled: true, preview: "" },
    })

    const color = context.theme.text.muted

    const apply = (next: VoiceWireState): void => {
      update((draft) => {
        draft.status = next.status
        draft.rate = next.rate
        draft.enabled = next.enabled
        draft.preview = next.preview ?? ""
      })
    }

    const run = async (action: () => Promise<unknown>, message: string): Promise<void> => {
      try {
        const next = parseState(await action())
        if (next) apply(next)
        context.ui.toast.show({ message, variant: "success", duration: 1200 })
      } catch {
        context.ui.toast.show({ message: "Voice control failed", variant: "error", duration: 2500 })
      }
    }

    void voice
      .state({})
      .then((result) => {
        const next = parseState(result)
        if (next) apply(next)
      })
      .catch(() => {})

    const off = voice.events.on("state", (event) => {
      const next = parseState(event.data)
      if (next) apply(next)
    })

    const label = (): string => {
      if (!state.enabled) return "VOICE OFF"
      if (state.status === "paused") return "VOICE PAUSED"
      return `VOICE ${state.rate.toFixed(1)}x`
    }

    const pauseResume = (): Promise<void> => {
      if (state.status === "paused") return run(() => voice.resume({}), "Resumed")
      return run(() => voice.pause({}), "Paused")
    }
    const replayLast = (): Promise<void> => run(() => voice.replay({}), "Replaying")
    const stopAll = (): Promise<void> => run(() => voice.stop({}), "Stopped")
    const faster = (): Promise<void> => run(() => voice.speed({ delta: 0.1 }), "Voice faster")
    const slower = (): Promise<void> => run(() => voice.speed({ delta: -0.1 }), "Voice slower")
    const toggle = (): Promise<void> =>
      run(() => voice.setEnabled({ enabled: !state.enabled }), state.enabled ? "Auto-speak off" : "Auto-speak on")

    const settingsMenu = async (): Promise<void> => {
      let info: VoiceSettings | undefined
      try {
        info = parseSettings(await voice.settings({}))
      } catch {
        context.ui.toast.show({ message: "Voice settings unavailable", variant: "error", duration: 2500 })
        return
      }
      if (!info) return

      const keyState = info.envKey ? "key from environment" : info.hasKey ? "key saved" : "no key"
      const choice = await context.ui.dialog.select<string>({
        title: `Voice · auto-speak ${info.enabled ? "on" : "off"} · ${keyState}`,
        options: [
          { title: info.enabled ? "Disable auto-speak" : "Enable auto-speak", value: "toggle" },
          { title: info.hasKey ? "Replace API key…" : "Set API key…", value: "key" },
          { title: "Remove API key", value: "clear", disabled: !info.hasKey || info.envKey },
          { title: "Test voice", value: "test" },
        ],
      })
      if (choice === undefined) return

      try {
        if (choice === "toggle") {
          const next = parseState(await voice.setEnabled({ enabled: !info.enabled }))
          if (next) apply(next)
          context.ui.toast.show({
            message: info.enabled ? "Auto-speak off" : "Auto-speak on",
            variant: "success",
            duration: 1500,
          })
          return
        }
        if (choice === "key") {
          const typed = await context.ui.dialog.prompt({
            title: "Cartesia API key",
            placeholder: "sk_car_...",
          })
          if (typed === undefined) return
          const saved = parseResult(await voice.setAPIKey({ key: typed.trim() }))
          context.ui.toast.show({
            message: saved?.message ?? "Could not save the key",
            variant: saved?.ok ? "success" : "error",
            duration: 3000,
          })
          return
        }
        if (choice === "clear") {
          const cleared = parseResult(await voice.clearAPIKey({}))
          context.ui.toast.show({
            message: cleared?.message ?? "Could not remove the key",
            variant: cleared?.ok ? "success" : "error",
            duration: 3000,
          })
          return
        }
        if (choice === "test") {
          const next = parseState(await voice.replay({}))
          if (next) apply(next)
          context.ui.toast.show({ message: "Playing", variant: "success", duration: 1200 })
        }
      } catch {
        context.ui.toast.show({ message: "Voice settings failed", variant: "error", duration: 2500 })
      }
    }

    const menu = async (): Promise<void> => {      const choice = await context.ui.dialog.select<string>({
        title: `Voice (${label()})`,
        options: [
          { title: state.status === "paused" ? "Resume" : "Pause", value: "pause" },
          { title: "Replay last reply", value: "replay" },
          { title: "Stop", value: "stop" },
          { title: "Faster", value: "faster", description: `${state.rate.toFixed(1)}x` },
          { title: "Slower", value: "slower", description: `${state.rate.toFixed(1)}x` },
          { title: state.enabled ? "Turn auto-speak off" : "Turn auto-speak on", value: "toggle" },
        ],
      })
      if (choice === undefined) return
      if (choice === "pause") await pauseResume()
      if (choice === "replay") await replayLast()
      if (choice === "stop") await stopAll()
      if (choice === "faster") await faster()
      if (choice === "slower") await slower()
      if (choice === "toggle") await toggle()
    }

    const slash = async (input?: string): Promise<void> => {
      const command = (input ?? "").trim().toLowerCase()
      if (command.length === 0) return menu()
      if (command === "pause" || command === "resume" || command === "play") return pauseResume()
      if (command === "replay") return replayLast()
      if (command === "stop") return stopAll()
      if (command === "faster") return faster()
      if (command === "slower") return slower()
      if (command === "off" || command === "on") return toggle()
      if (command === "settings" || command === "config") return settingsMenu()
      const rate = Number(command)
      if (Number.isFinite(rate)) return run(() => voice.speed({ rate }), `Voice ${rate.toFixed(1)}x`)
      return menu()
    }

    context.keymap.layer(() => ({
      mode: "global",
      priority: 5,
      commands: [
        {
          id: "cartesia.pause",
          title: "Voice: pause or resume",
          group: "Voice",
          bind: "ctrl+alt+p",
          palette: true,
          run: () => pauseResume(),
        },
        {
          id: "cartesia.replay",
          title: "Voice: replay last reply",
          group: "Voice",
          bind: "ctrl+alt+r",
          palette: true,
          run: () => replayLast(),
        },
        {
          id: "cartesia.stop",
          title: "Voice: stop playback",
          group: "Voice",
          bind: "ctrl+alt+s",
          palette: true,
          run: () => stopAll(),
        },
        {
          id: "cartesia.faster",
          title: "Voice: faster",
          group: "Voice",
          bind: "ctrl+alt+up",
          palette: true,
          run: () => faster(),
        },
        {
          id: "cartesia.slower",
          title: "Voice: slower",
          group: "Voice",
          bind: "ctrl+alt+down",
          palette: true,
          run: () => slower(),
        },
        {
          id: "cartesia.enabled",
          title: "Voice: toggle auto-speak",
          group: "Voice",
          bind: "ctrl+alt+v",
          palette: true,
          run: () => toggle(),
        },
        {
          id: "cartesia.settings",
          title: "Voice settings…",
          group: "Voice",
          palette: true,
          run: () => settingsMenu(),
        },
        {
          id: "cartesia.menu",
          title: "Voice controls…",
          group: "Voice",
          palette: true,
          run: () => menu(),
        },
        {
          id: "cartesia.slash",
          title: "Voice command",
          group: "Voice",
          slash: { name: "voice", arguments: true },
          run: (input) => slash(input),
        },
      ],
      bindings: [
        "cartesia.pause",
        "cartesia.replay",
        "cartesia.stop",
        "cartesia.faster",
        "cartesia.slower",
        "cartesia.enabled",
      ],
    }))

    const playPause = (): Promise<void> => {
      if (state.status === "paused") return run(() => voice.resume({}), "Resumed")
      if (state.status === "speaking") return run(() => voice.pause({}), "Paused")
      return run(() => voice.replay({}), "Playing")
    }

    const bar = () => (
      <>
        <text fg={color}>♪ voice{"  "}</text>
        <text fg={color} onMouseDown={() => void playPause()}>
          {state.status === "speaking" ? "▮▮" : "▶︎"}
        </text>
      </>
    )

    context.ui.slot({
      append: "prompt.footer.status",
      render: () => bar(),
    })

    return () => off()
  },
})
