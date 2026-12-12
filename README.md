# opencode-cartesia-voice

Cartesia text-to-speech for [OpenCode](https://opencode.ai). Every finished assistant reply is spoken out loud, and the TUI gets controls to pause, replay, change speed, and turn auto-speak off.

> macOS only for now: playback uses the built-in `afplay` binary.

## Features

- **Auto-speak** — speaks the final assistant reply of each turn.
- **Clean speech** — strips fenced code, URLs, tables, and Markdown before synthesis.
- **TUI play button** — one toggle in the prompt footer: `♪ voice   ▶︎` while idle, `♪ voice   ▮▮` while speaking.
- **Controls** — pause/resume, replay the last reply, stop, speed from 0.5x to 2.0x, toggle auto-speak.
- **Keyboard and commands too** — the same actions are available as shortcuts, palette commands, and `/voice`.
- **Safe playback** — one clip at a time, one message spoken once even with several plugin instances or OpenCode reloads.
- **Secrets stay out of config** — the API key is read from `CARTESIA_API_KEY` or a local file.

## Requirements

- macOS (uses `afplay`)
- OpenCode 2.5 or newer
- A [Cartesia API key](https://play.cartesia.ai/keys)
- A Cartesia voice ID (the default is `Skylar`)

## Install

Clone the repository somewhere stable:

```sh
git clone https://github.com/Ryan-Carloso/opencode-cartesia-voice.git ~/dev/opencode-cartesia-voice
```

Add the plugin to `~/.config/opencode/opencode.json`:

```json
{
  "plugins": [
    {
      "package": "file:///Users/YOU/dev/opencode-cartesia-voice",
      "options": {
        "voiceID": "db6b0ed5-d5d3-463d-ae85-518a07d3c2b4",
        "modelID": "sonic-3.6",
        "language": "en"
      }
    }
  ]
}
```

Use an absolute `file://` URL. OpenCode watches the config and reloads, but the TUI part loads when the TUI next starts, so restart OpenCode if the shortcuts do not appear.

### API key

Either export it in the environment that starts OpenCode:

```sh
export CARTESIA_API_KEY=sk_car_your_key_here
```

Or store it in a file (recommended, works even when OpenCode is launched from the desktop):

```sh
mkdir -p ~/.config/opencode/secrets && chmod 700 ~/.config/opencode/secrets
read -rs "k?Cartesia API key: "
printf '%s' "$k" > ~/.config/opencode/secrets/cartesia-key
chmod 600 ~/.config/opencode/secrets/cartesia-key
unset k
```

The file is read on every utterance, so changing it does not require a restart.

## Settings in the TUI

Press `Ctrl+P` and run **Voice settings…** (or `/voice settings`). The dialog shows whether auto-speak is on and whether a key is stored, and lets you:

- enable or disable auto-speak (saved across restarts)
- set or replace the Cartesia API key (validated against Cartesia before saving)
- remove the saved key (blocked when `CARTESIA_API_KEY` comes from the environment)
- test the current voice

A key entered this way is written to `~/.config/opencode/secrets/cartesia-key` with mode `600`; it never goes into `opencode.json` or the repository.

## Options

All options go in the second element of the plugin entry.

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `enabled` | boolean | `true` | Start with auto-speak on. |
| `voiceID` | string | `db6b0ed5-…` | Cartesia voice ID. |
| `modelID` | string | `sonic-3.6` | Cartesia TTS model. |
| `language` | string | `pt-BR` | Language or locale passed to Cartesia. |
| `volume` | number | `1` | Cartesia generation volume, 0.5 to 2. |
| `maxChars` | number | `1200` | Maximum characters spoken per reply; cut at a sentence boundary. |
| `speakSubagents` | boolean | `false` | Also speak replies from subagent sessions. |

Runtime speed changes from the TUI are not written back to the config; playback rate lasts for the current OpenCode session.

## Controls

### Play button

The prompt footer shows a single control:

```text
♪ voice   ▶︎
```

- `▶︎` — idle or paused: start or resume the last reply
- `▮▮` — while speaking: pause it

When a clip reaches the end it stops by itself and the button goes back to `▶︎`; clicking it plays the reply again from the beginning (cached audio, no API call). The bar uses the theme's muted text color, like the rest of the prompt footer, and never changes color with state or hover.

### Keyboard

| Shortcut | Action |
| --- | --- |
| `ctrl+alt+p` | Pause or resume |
| `ctrl+alt+r` | Replay the last reply |
| `ctrl+alt+s` | Stop playback |
| `ctrl+alt+up` | Faster |
| `ctrl+alt+down` | Slower |
| `ctrl+alt+v` | Toggle auto-speak |

The same actions are in the command palette under **Voice** and in the **Voice controls…** menu.

### Slash commands

```text
/voice            open the controls menu
/voice pause      pause or resume
/voice replay     replay the last reply
/voice stop       stop playback
/voice faster     speed up
/voice slower     slow down
/voice 1.5        set the playback rate (0.5 – 2.0)
/voice off        disable auto-speak
/voice on         enable auto-speak
```

### Notes

- Changing speed while a clip plays restarts that clip at the new rate, because `afplay` takes the rate when it starts.
- Replay reuses the cached WAV, so it starts instantly and does not call Cartesia again.
- Errors are written to `~/.local/share/opencode/log/cartesia-voice.log` and never interrupt a turn.

## How it works

The server part listens for `session.execution.succeeded`, reads the last assistant message, sanitizes it, and calls the Cartesia `POST /tts/bytes` endpoint. Playback runs as a detached `afplay` process so a long reply does not block OpenCode.

The TUI part is a separate module (`./tui`) that talks to the server over the plugin RPC contract (`./rpc`). It renders the clickable control bar, registers the keybinds, palette commands, and slash command, and listens for state events to stay in sync.

Duplicate protection:

- only the newest plugin subscription is active;
- a per-message lock file means one process speaks a given message once;
- the runtime is kept on `globalThis` so hot reloads do not lose state.

## Development

```sh
npm install
npx tsc --noEmit
```

The plugin source is TypeScript and runs directly from `src/`; there is no build step.

## Security

Never commit an API key. This repository ignores `.env`, `.env.*`, `secrets/`, `*.key`, and `*.pem`. The plugin reads the key at runtime and never writes it to logs or configuration.

## License

MIT
