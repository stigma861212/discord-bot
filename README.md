# Discord Music Bot

A Discord music bot written in TypeScript: paste a YouTube URL, it joins your voice channel and plays it, and posts an interactive control panel in a text channel it creates itself. Shipped as a single Windows executable — **users do not need Node, Python, ffmpeg, or yt-dlp installed**.

- **What** it does and **why** → [REQUIREMENTS.md](REQUIREMENTS.md)
- **How** it works (architecture, data flow, constants) → [SPECIFICATION.md](SPECIFICATION.md)
- Changing the code → [CONTRIBUTING.md](CONTRIBUTING.md)

## Status

- Working: playlist and single-track playback, six-button panel control, automatic skipping of unavailable videos, next-track preloading, voice auto-reconnect, self-teardown when the playlist ends.
- Working: `/purge`, `/changesevername`, `/updateytdlp`.
- Of the eight event handlers, only `interactionCreate` is implemented; the rest are reserved extension points.

## Commands

| Command | Description |
|---|---|
| `/addmusicbot <url>` | Brings the music bot into your voice channel; accepts a YouTube playlist or single-video URL |
| `/purge <amount> [member]` | Deletes the most recent messages in the current channel, 1–100, optionally limited to one member |
| `/changesevername <name>` | Renames the server (Discord enforces a cooldown) |
| `/updateytdlp` | Updates the cached yt-dlp to the latest release; use when playback fails with "Requested format is not available" |
| `contextmenutest` (right-click menu) | Test command |

### Panel buttons

Previous, play/pause, next, leave, shuffle, and a link back to the original URL.

Shuffle only reorders tracks that have not played yet; the current track keeps playing.

## Getting started on a new machine

### Prerequisites

- Node.js **20** (tested with 20.20.0; CI uses 24, and `pkg` targets node18-win-x64)
- Windows x64 (the only packaging target)

### Setup

```bash
git clone https://github.com/stigma861212/discord-bot.git
cd discord-bot
npm install
```

Copy [.example.env](.example.env) to `.env` and fill in:

| Variable | Where to get it |
|---|---|
| `DISCORD_TOKEN` | Discord Developer Portal → Bot |
| `APPLICATION_ID` | Discord Developer Portal → General Information |
| `YOUTUBE_V3_API` | Google Cloud Console → YouTube Data API v3 |

`YOUTUBE_V3_API2` and `YOUTUBE_V3_URL` are reserved and currently unread by the code.

Gateway Intents to enable in the Developer Portal: Server Members, Message Content.

### Running

```bash
npm run dev      # development, hot reload
npm run build    # compile to dist/
npm run start    # run the compiled build
npm run package  # produce discord-bot/discord-bot.exe
```

The first `/addmusicbot` downloads yt-dlp into `.cache/yt-dlp/`, so expect a few seconds of delay. If playback logs "Requested format is not available" (usually an outdated yt-dlp), run `/updateytdlp`.

## Using the prebuilt executable

Download `discord-bot-vX.Y.Z.zip` from [Releases](https://github.com/stigma861212/discord-bot/releases), extract it, rename `.env.example` to `.env` and fill it in, then run `discord-bot.exe`.

## Key dependencies

`discord.js` and `@discordjs/voice` (Discord and voice), `yt-dlp-wrap` (audio source), `ffmpeg-static` / `opusscript` (transcoding), `axios` (YouTube Data API v3), `sharp` (panel cover dominant color), `dotenv`.

## License

See [LICENSE](LICENSE).
