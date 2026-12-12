/** @jsxImportSource @opentui/solid */
import { Plugin } from "@opencode/plugin/tui"

import { CartesiaVoice, parseState, type VoiceWireState } from "./rpc.js"

function trace(message: string): void {
  void import("node:fs")
    .then((fs) => {
      fs.appendFileSync("/tmp/cartesia-tui.log", `${new Date().toISOString()} ${message}\n`)
    })
    .catch(() => {
      // Trace logging is best effort.
    })
}

type UiState = {
  status: VoiceWireState["status"]
  rate: number
  enabled: boolean
  preview: string
  hover: string
}

export default Plugin.define({
  id: "cartesia-voice.tui",
  setup(context) {
    trace(`setup pid=${process.pid}`)
    const voice = context.client.rpc(CartesiaVoice)
    const [state, update] = context.storage.memory<UiState>("cartesia-voice", {
      initial: { status: "idle", rate: 1, enabled: true, preview: "", hover: "" },
    })

    const setHover = (id: string): void => {
      update((draft) => {
        draft.hover = id
      })
    }

    const readColor = (path: string, fallback: string): string => {
      let current: unknown = context.theme
      for (const key of path.split(".")) {
        if (typeof current !== "object" || current === null) return fallback
        current = (current as Record<string, unknown>)[key]
      }
      return typeof current === "string" ? current : fallback
    }

    const colors = {
      base: readColor("text.base", "white"),
      muted: readColor("text.muted", "gray"),
      raised: readColor("background.raised", "gray"),
      hovered: readColor("background.action", "blue"),
      accent: readColor("primary.base", "blue"),
      onAccent: readColor("background.base", "black"),
      warn: readColor("warning.base", "yellow"),
      ok: readColor("success.base", "green"),
    }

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

    const menu = async (): Promise<void> => {
      const choice = await context.ui.dialog.select<string>({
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

    const pill = (id: string, text: string, onPress: () => void, active = false) => {
      const hovered = state.hover === id
      return (
        <box
          backgroundColor={hovered ? colors.hovered : active ? colors.accent : colors.raised}
          paddingLeft={1}
          paddingRight={1}
          onMouseOver={() => setHover(id)}
          onMouseOut={() => setHover("")}
          onMouseDown={onPress}
        >
          <text fg={active && !hovered ? colors.onAccent : colors.base}>{text}</text>
        </box>
      )
    }

    const bar = () => (
      <box flexDirection="row" gap={1} alignItems="center">
        <text fg={state.status === "paused" ? colors.warn : colors.muted}>voice</text>
        <text fg={colors.base}>{state.rate.toFixed(1)}x</text>
        {pill("slower", "−", () => void slower())}
        {pill("faster", "+", () => void faster())}
        {pill("pause", state.status === "paused" ? "resume" : "pause", () => void pauseResume(), state.status === "paused")}
        {pill("replay", "replay", () => void replayLast())}
        {pill("stop", "stop", () => void stopAll())}
        <box
          backgroundColor={state.hover === "toggle" ? colors.hovered : colors.raised}
          paddingLeft={1}
          paddingRight={1}
          onMouseOver={() => setHover("toggle")}
          onMouseOut={() => setHover("")}
          onMouseDown={() => void toggle()}
        >
          <text fg={state.enabled ? colors.ok : colors.muted}>{state.enabled ? "●" : "○"}</text>
          <text fg={colors.base}>{state.enabled ? " on" : " off"}</text>
        </box>
      </box>
    )

    context.ui.slot({
      append: "prompt.footer.status",
      render: () => {
        try {
          return bar()
        } catch (error) {
          trace(`render failed: ${error instanceof Error ? error.message : String(error)}`)
          return <text fg={colors.base}>voice</text>
        }
      },
    })

    return () => off()
  },
})
