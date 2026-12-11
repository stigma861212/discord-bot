# Requirements — Discord Music Bot

> This document defines **what** and **why**. When it conflicts with [SPECIFICATION.md](SPECIFICATION.md), **this document wins**. When it conflicts with the code, update the document first, then the code.

## 1. Purpose

Give small Discord servers a **zero-install, single-executable** music bot: a user pastes a YouTube URL, the bot joins their voice channel and plays it, and posts an interactive control panel in a text channel it creates itself. A few server-management commands come along for the ride.

This is deliberately not a "full-featured music bot". The priorities are **it runs, it doesn't crash, it's easy to deploy** — in that order.

## 2. Users and scenarios

| Role | Scenario |
|---|---|
| Regular member | Already in a voice channel, runs `/addmusicbot` with a YouTube playlist or single-video URL, then drives everything from the panel buttons |
| Server admin | Uses `/purge` to clean up messages and `/changesevername` to rename the server |
| Operator (usually the author) | Downloads the Release zip, fills in `.env`, double-clicks the exe. **No Node, no Python, no ffmpeg installation required** |

## 3. Functional requirements

### FR-1 Music playback (core)

- FR-1.1 Accept YouTube **playlist** URLs (containing `list=`) and **single-video** URLs (`watch?v=` or `youtu.be/`).
- FR-1.2 The caller must already be in a voice channel; otherwise reject with a hint.
- FR-1.3 At most one playback session per guild; reject a new request while the bot is already in a voice channel.
- FR-1.4 Create a text channel (read-only for members) to host the music panel. The default name is `播放室` ("playback room"), configured in [text/data.json](text/data.json).
- FR-1.5 The panel shows track title, uploader, and cover art, with the embed border colored from the cover's dominant color.
- FR-1.6 Deleted, private, and otherwise unplayable entries **must be skipped automatically** without aborting the rest of the playlist.
- FR-1.7 When the playlist ends, leave the voice channel and delete both the panel and the text channel. Leave no litter behind.
- FR-1.8 When the process is shut down normally (Ctrl+C, Ctrl+Break, closing the console window of the packaged exe), tear down every active session the same way as FR-1.7 before exiting.

### FR-2 Panel controls

Six buttons: previous, play/pause (state-dependent), next, leave, shuffle.

- FR-2.1 Shuffle reorders **only the not-yet-played** tracks; the currently playing track is not interrupted.
- FR-2.2 A seventh link button points back to the original YouTube URL.

### FR-3 Server utilities

- FR-3.1 `/purge <amount> [member]` — delete the most recent messages in the current channel, 1–100, optionally restricted to one member.
- FR-3.2 `/changesevername <name>` — rename the server.
- FR-3.3 `/updateytdlp` — update the cached yt-dlp binary to the latest release on demand (YouTube changes break old versions, typically as "Requested format is not available"). Replies ephemerally with the result. There is no automatic update.

### FR-4 Observability

Every failure path (YouTube API, yt-dlp, voice connection, panel edit) must log to the console and **must not crash the process**. This is a self-hosted single-instance bot; a crash means downtime.

### FR-5 Localization

All command names and descriptions ship with `zh-TW` localizations. User-facing strings live in [text/data.json](text/data.json) rather than being scattered through the code.

## 4. Non-functional requirements

| Concern | Requirement |
|---|---|
| Deployment | Single Windows x64 executable (`pkg`); runnable with just a `.env` beside it |
| External dependencies | Must not require the user to pre-install Python, ffmpeg, or yt-dlp. yt-dlp is downloaded on first playback into `.cache/yt-dlp/`; updates only via `/updateytdlp` (FR-3.3) |
| Voice stability | Voice connection errors must trigger automatic reconnection, retried indefinitely until the session is torn down |
| Track-switch latency | Minimized by pre-spawning yt-dlp for the next track |
| Processes and memory | Every track switch, teardown, and shutdown must kill the corresponding yt-dlp child process. No orphan accumulation |
| Release | Pushing to `main` automatically builds a Release with an attached zip and bumps the patch version |

## 5. Out of scope (explicitly not doing)

- **AI / voice-conversation features.** An experimental branch once had a separate Python backend (STT → LLM → TTS) plus voice-chat commands. That line was **abandoned; the code and the branch have both been deleted.** This project does not do AI.
- Queue editing, volume control, loop modes, cross-guild shared playlists.
- Non-YouTube sources (Spotify, SoundCloud, etc.).
- Any database or persisted playback history — sessions live in memory and are lost on restart.
- Channel upload notifications. `getLatestNewVideo()` still exists in the code but **has no callers**; it is a leftover.
- Linux/macOS executables. The code has platform branches, but `pkg` only targets `node18-win-x64`.

## 6. Known limitations

1. YouTube Data API v3 enforces a daily quota. Once exhausted, every playback request fails. A second key exists in `.env` but **the code does not fail over to it**.
2. Playlists must be public or unlisted; private playlists cannot be read.
3. `/purge` inherits Discord's limits: regular text channels only, messages under 14 days old, 100 per call.
4. Session state is in-memory. A normal shutdown (Ctrl+C, Ctrl+Break, closing the console window) tears down every session first (FR-1.8). A hard kill (Task Manager, crash, power loss) or a cleanup that exceeds Windows' close grace period still leaves the playback text channel and panel as orphans that must be deleted by hand.
5. Dominant-color computation downloads the cover art and parses it with sharp; on failure it falls back to Discord blurple.
