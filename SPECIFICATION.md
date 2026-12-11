# Specification — Discord Music Bot

> This document defines **how**: architecture, loading mechanism, data flow, constants, build and release. For what gets built and why, see [REQUIREMENTS.md](REQUIREMENTS.md).

## 1. Stack

| Layer | Choice | Notes |
|---|---|---|
| Language | TypeScript 5.6, `target ES2020` / `module CommonJS` / `strict` | [tsconfig.json](tsconfig.json), `rootDir: src` → `outDir: dist` |
| Discord | `discord.js` 14 + `@discordjs/voice` 0.19.1 | |
| Audio source | `yt-dlp-wrap` fetches the yt-dlp binary; `child_process.spawn` streams its stdout | No Python involved |
| Transcoding | `ffmpeg-static` (used via prism-media), `opusscript`, optional `@discordjs/opus` | |
| Metadata | YouTube Data API v3 (`axios`) | |
| Imaging | `sharp` (cover dominant color) | Native module; needs special handling when packaging |
| Packaging | `tsc` → `pkg` (`node18-win-x64`) | |
| Package manager | `npm` locally / `yarn 1.22.22` in CI (corepack) | Both are in use; `yarn.lock` is the committed lockfile |

## 2. Runtime architecture

### 2.1 Startup sequence ([src/main.ts](src/main.ts))

```
main.ts
 ├─ check process.pkg → resolve .env path (pkg mode reads next to the exe)
 ├─ dotenv.config()
 ├─ ClientDataManager.getInstance()   ← constructs Client and calls client.login() immediately
 ├─ loadAllCommands()                 ← scan dirs → build builders → register via REST
 └─ loadEvents(client)                ← scan dirs → client.on / client.once
```

### 2.2 ClientDataManager ([src/clientDataManager.ts](src/clientDataManager.ts))

A singleton that also stashes itself on `globalThis.__discordBotClientDataManager__`, so that if the module gets loaded twice (pkg/bundle scenarios) you still end up with one `Client`.

Intents: `Guilds`, `GuildMessages`, `MessageContent`, `GuildMembers`, `GuildMessageReactions`, `GuildVoiceStates`.
Partials: `Message`, `Reaction`, `User`.

Holds `actions: Collection<commandName, action>`, filled by the loader via `setActions()`, which **concatenates**. Slash and context-menu commands share one Collection, so **command names must not collide**.

### 2.3 Module loading (there is exactly one mechanism — [src/loader.ts](src/loader.ts))

At runtime, `fs.readdir` scans **one level of subdirectories** under three directories and picks up `index.<ext>` from each:

| Directory | Must export |
|---|---|
| `src/events/*/index.ts` | `event: EventMoudle` (`name`, `once?`), `action` |
| `src/slashCommands/*/index.ts` | `command` (SlashCommandBuilder), `action`, `actionOption` |
| `src/contextMenuCommands/*/index.ts` | `command` (ContextMenuCommandBuilder), `action`, `actionOption` |

The extension comes from `path.extname(__filename)` — `.ts` in development, `.js` after a build. In pkg mode the base directory becomes `<exe dir>/dist`.

**Adding a command or event means creating one subdirectory with an `index.ts`. No registry to update.** This is the only extension mechanism in the project.

> Historical baggage: [scripts/generate-imports.js](scripts/generate-imports.js) and [scripts/esbuild-bundle.js](scripts/esbuild-bundle.js) are an **unfinished** esbuild slimming route (static registry + single-file bundle). They are **not wired into any npm script**, and the registry files they produced had no importers — those dead files were deleted while writing this documentation. To revive the route you must first solve the underlying problem: `loader.ts`'s `fs.readdir` loading cannot be statically analyzed by a bundler. **Until then, do not touch these two scripts, and do not assume they run.**

### 2.4 Command dispatch ([src/events/interactionCreate/index.ts](src/events/interactionCreate/index.ts))

```
interaction
 ├─ isChatInputCommand()          → actions.get(commandName)(interaction, options[])
 ├─ isMessageContextMenuCommand() → actions.get(commandName)(interaction, [])
 └─ isButton()                    → playerEventEmitter.emit(customId, interaction)
```

**Options are passed as a positional array, not an object.** `interactionCreate` walks `interaction.options.data` in order and pushes each resolved value into an `Array<OptionDataType>`; the action reads `options[0]`, `options[1]`, and so on.

> Consequence: **the declaration order of `initOptionInfoGroup` *is* the index order of `options[]`. Reordering it silently changes meaning.** This is the easiest trap in the codebase.
>
> Second limitation: only `STRING`, `INTEGER`, `BOOLEAN`, and `USER` are converted. Options declared as `CHANNEL`, `ROLE`, or `MENTIONABLE` build fine in [src/command.ts](src/command.ts) but **never reach the action** — they are simply absent from the array. Using them requires extending the `interactionCreate` switch first.

### 2.5 Button event bridge

[src/button.ts](src/button.ts) defines six buttons with `customId` values `music_previous`, `music_play`, `music_pause`, `music_next`, `music_exit`, `music_random`. A press always results in `playerEventEmitter.emit(customId, interaction)`.

The listeners live inside [src/slashCommands/addMusicBot/index.ts](src/slashCommands/addMusicBot/index.ts), guarded by a module-level `eventRegistered` boolean so they **register only once**. When `activeTrackGuilds` empties, `removeAllListeners()` runs and the flag resets.

## 3. Playback specification ([src/slashCommands/addMusicBot/index.ts](src/slashCommands/addMusicBot/index.ts))

### 3.1 State container

`activeTrackGuilds: Map<guildId, MusicBotData>` — a module-level singleton, one entry per guild.

`MusicBotData` fields: `playlist`, `musicChannel`, `panel`, `connection`, `player`, `currentTrackIndex`, `streamProc`, `streamPass`, `guildId`, `preloaded`, `reconnectAttempts`, `isReconnecting`, `isManualSwitch`, `isCleaning`.

Three flags you must understand before touching the playback flow:

- `isManualSwitch` — set to `true` by the previous/next buttons so the player's Idle handler **skips** its own advance, preventing a double skip. Always reset to `false` once the handler is done.
- `isCleaning` — teardown in progress; stops the reconnect loop, preloading, and the player's Idle handler (no auto-advance) from doing further work.
- `isReconnecting` — guards against re-entering the reconnect loop.

### 3.2 URL parsing

1. Parse with `new URL()`; the hostname must contain `youtube.com` or `youtu.be`.
2. A `list=` param takes the playlist branch; a `v=` param (or the `youtu.be` pathname) takes the single-video branch. **If both are present, the playlist branch wins.**
3. Playlists: `getPlaylistInfo` and `getPlaylistItems` run in parallel; the latter loops with `maxResults=50` plus `nextPageToken` until the whole list is fetched.
4. Thumbnail preference: `maxres` → `high` → `medium` → `default` → empty string.
5. On failure, reply with `addmusicbotErrorURLFormat` plus four troubleshooting hints.

### 3.3 Streaming pipeline

`createYtdlpStream(url, guildId)`:

```
spawn(yt-dlp, [--no-playlist --no-warnings --quiet
               --user-agent <Chrome UA>            ← works around region-specific 403s
               --referer https://www.youtube.com/
               --js-runtimes node                  ← works around missing URLs under SABR
               -f bestaudio/best  -o -  <url>])
 → stdout --pipe--> PassThrough(highWaterMark 1MB)
          --------> createAudioResource(StreamType.Arbitrary)
```

- **Fail-fast**: after spawning, wait `YT_DLP_EARLY_EXIT_MS`. If yt-dlp exits non-zero within that window, treat the track as unplayable and throw — `playNext` catches it and skips.
- **Binary lifecycle** (`src/ytDlp.ts`): `getYtDlpPath()` downloads the latest release via `yt-dlp-wrap` if `.cache/yt-dlp/yt-dlp(.exe)` is missing (memoized per process).
- **Manual update** (`/updateytdlp`, `src/slashCommands/updateYtDlp/`): calls `updateYtDlp()`, which runs `yt-dlp -U` (timeout `YT_DLP_UPDATE_TIMEOUT_MS`) and resolves `{ ok, message }` with yt-dlp's last output line; it never throws. Concurrent calls share one in-flight run. While it runs, `getYtDlpPath()` waits for it, so no new yt-dlp is spawned mid-replace; already-running yt-dlp processes are left alone. There is no automatic update.
- **No `--extractor-args youtube:player_client=...`**: forcing `android,web` made YouTube serve SABR-only formats (storyboard images only → "Requested format is not available"). yt-dlp's default client selection is used instead.
- Volume is fixed at `0.1` (`inlineVolume: true`); there is no user-facing volume control.
- `Premature close` errors on the PassThrough are **swallowed deliberately** — teardown always destroys the stream and triggers them.

### 3.4 Track advancement

`playNext(guildId, target)` is a **while loop, not recursion** (recursion used to blow up on long playlists):

```
while index < items.length:
    skip if: url empty / title contains "deleted video" | "private video" / url is not http(s)
    stop the current stream → reuse preloaded if preloaded.index matches, else spawn fresh
    delay(STREAM_SWITCH_DELAY_MS) → player.play(resource)
    kick off preloadNext() → return
    on failure → index++ → delay(TRACK_SKIP_DELAY_MS) → continue
loop exhausted → cleanupAndDestroy("playlist ended")
```

`preloadNext` scans forward from `currentTrackIndex + 1` for the first playable track, spawns it, and leaves the stream `pause()`d; `playNext` calls `resume()` when it takes over.

`player.on('stateChange')`, on transition to `Idle`, recovers the `MusicBotData` from `oldState.resource.metadata.guildId` (falling back to matching the player instance). Unless a manual switch is in progress, it increments `currentTrackIndex` and calls `playNext`.

### 3.5 Constants (all at the top of the file — tune only there)

| Constant | Value | Purpose |
|---|---|---|
| `STREAM_SWITCH_DELAY_MS` | 250 | Buffer before switching tracks, avoids broken pipes |
| `TRACK_SKIP_DELAY_MS` | 150 | Throttle when skipping consecutive failures |
| `YT_DLP_EARLY_EXIT_MS` | 600 | Fail-fast observation window |
| `YT_DLP_UPDATE_TIMEOUT_MS` | 60000 | Max time for `/updateytdlp`'s `yt-dlp -U` (defined in `src/ytDlp.ts`) |
| `VOICE_RECONNECT_DELAY_MS` | 2000 | Delay between reconnect attempts |
| `VOICE_READY_TIMEOUT_MS` | 8000 | Timeout waiting for `VoiceConnectionStatus.Ready` |
| `SHUTDOWN_TIMEOUT_MS` | 4000 | Max time for shutdown hooks before a forced exit; below Windows' console-close grace period (defined in `src/shutdown.ts`) |

### 3.6 Voice reconnection

`connection.on("error")` → `attemptReconnect()`: an **unbounded loop** until `isCleaning` becomes true or a reconnect succeeds. Each round delays, calls `joinVoiceChannel` again, re-subscribes the player, reattaches handlers, and waits for `entersState(Ready)`. Only on success is the old connection destroyed and replaced.

### 3.7 Teardown

`cleanupAndDestroy` is the single exit path, made idempotent by `isCleaning`: stop the stream → dispose the preload → `player.stop(true)` → `connection.destroy()` → delete panel and text channel in parallel → remove from the Map → if the Map is now empty, drop all button listeners.

**Every new resource (child process, stream, message, channel) must be added here.** Miss one and you leave orphan yt-dlp processes behind.

Each `createAudioResource(..., StreamType.Arbitrary)` spawns its own `ffmpeg.exe` (via prism-media) the moment it is created — including the preloaded track. That ffmpeg only dies when the resource's `playStream` is destroyed (or its input ends naturally). Destroying the PassThrough alone is not enough, because its listeners are stripped first and the pipeline never learns about it. Therefore:

- `disposePreloaded` destroys `resource.playStream` explicitly.
- Teardown uses `player.stop(true)`: a non-forced stop plays 5 silence frames first, and `connection.destroy()` right after removes the subscriber, so the player sticks in AutoPaused, never reaches Idle, and never destroys the current `playStream`. A forced stop goes to Idle synchronously, and the player destroys the stream itself. The Idle handler checks `isCleaning` so this does not trigger `playNext`.

### 3.8 Process shutdown

[src/shutdown.ts](src/shutdown.ts): `main.ts` calls `installShutdownHandlers(client)`, which listens for `SIGINT` (Ctrl+C), `SIGBREAK` (Ctrl+Break), `SIGHUP` (Windows: console window closed) and `SIGTERM`. On the first signal it runs every hook registered with `onShutdown()` in parallel (`Promise.allSettled`), then `client.destroy()` and `process.exit(0)`. If that takes longer than `SHUTDOWN_TIMEOUT_MS`, or a second signal arrives, it exits immediately with code 1.

- The hook list lives on `globalThis` (same reason as `ClientDataManager`): under pkg, `main.ts` runs from the snapshot while commands load from `dist/` beside the exe, so each side gets its own copy of `shutdown.ts`.
- `addMusicBot` registers one hook at module load. Each `MusicBotData` carries `teardown(reason)`, bound to `cleanupAndDestroy` when the session is created; the hook calls it for every entry in `activeTrackGuilds`. Shutdown therefore takes the same single exit path as §3.7.
- Not covered: Task Manager "End task", crashes, power loss — no signal is delivered (REQUIREMENTS.md §6.4).

## 4. Copy and configuration

- User-facing strings all live in [text/data.json](text/data.json), read by [src/announcement.ts](src/announcement.ts) **synchronously at module load** (`readFileSync`; in pkg mode from `text/` beside the exe).
- `text/` is a committed runtime asset and must ship with the executable — see `files` and `pkg.assets` in `package.json`.
- Environment variables are listed in [.example.env](.example.env). `YOUTUBE_V3_API2` and `YOUTUBE_V3_URL` are **not read by the code**; they are reserved.

## 5. Build and release

| Command | Action |
|---|---|
| `npm run dev` | `ts-node-dev src/main.ts` (hot reload) |
| `npm run build` | `tsc -p tsconfig.json` → `dist/` |
| `npm run start` | `node dist/main.js` |
| `npm run package` | `build` → `pkg .` → `package:assets` |
| `npm run package:assets` | [scripts/copy-assets.js](scripts/copy-assets.js): copies `dist`, `text`, `.env`, and sharp natives into `discord-bot/`, plus a slimmed node_modules copy (excluding devDeps, `.bin`, tests, docs, `.ts`, maps, etc.) |

Node versions: 20 locally (README records 20.20.0 as tested), 24 in CI, and `pkg` targets `node18-win-x64`. **All three differing is the current state, not a typo.**

### 5.1 CI ([.github/workflows/release.yml](.github/workflows/release.yml))

- Triggers: push to `main`, published release, manual dispatch.
- `build-and-release` (windows-latest): `yarn install --immutable` → build → package → zip as `discord-bot-<tag>.zip` → create/update the Release → **on a push to main, run `yarn version --patch` and commit `chore: bump version [skip ci]`**.
- `publish-package` (ubuntu): publishes to GitHub Packages under the `@stigma861212` scope, on release events only.
- Manual dispatch only uploads an artifact; it does not create a Release.

> Because CI bumps the version and pushes back to main, **never hand-edit `version` in `package.json` locally** — it will collide.

## 6. Known dead code (recorded, not removed)

The following exports have **no callers**; they are leftovers from removed features. You do not need to maintain them when touching these files. To delete them, open a dedicated commit:

| Location | Export |
|---|---|
| [src/youTubeDataAPIv3.ts](src/youTubeDataAPIv3.ts) | `getUsernameId`, `getUploaderId`, `getLatestNewVideo` (the old subscription-notification feature) |
| [src/command.ts](src/command.ts) | `deletetemp` (debug helper, mostly commented out) |
| [src/channelSetting.ts](src/channelSetting.ts) | `createRolePermisson` (also misspelled) |
| Every command `index.ts` | `actionOption` is exported everywhere and read nowhere |
| [src/type.ts](src/type.ts) | The type name `EventMoudle` is a misspelling of `EventModule`, already used widely — **renaming means updating every event at once** |

Of the eight event handlers, only `interactionCreate` has real logic. `clientReady`, `guildCreate`, `messageCreate`, `messageDelete`, `messageUpdate`, `messageReactionAdd`, and `messageReactionRemove` contain only logging or empty guards; they are reserved extension points.
