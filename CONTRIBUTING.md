# Contributing

> Branch model, commit conventions, pre-merge checks. For architecture, see [SPECIFICATION.md](SPECIFICATION.md); for what gets built and why, see [REQUIREMENTS.md](REQUIREMENTS.md).

## Branch model

| Branch | Purpose |
|---|---|
| `main` | The only shipping branch. **Pushing here triggers CI to build a Release and bump the version.** |
| `fix` | Current working branch |
| `test`, `dev-fun` | Old remote branches, historical leftovers. Do not merge them |

Rules:

1. **Never develop directly on `main`.** Branch off `main`, then merge back.
2. Before merging into `main`, make sure CI will produce a usable Release — every push to that branch is a release.
3. `main` accumulates CI-generated `chore: bump version [skip ci]` commits. `git pull` before you start, or you will collide.
4. **Never hand-edit `version` in `package.json`** — that belongs to CI.

## Commit message convention

Follow the existing style in this repo: `<Verb>: <what changed>`, verb capitalized, written in English.

| Prefix | Used for |
|---|---|
| `Add:` | New feature or file |
| `Update:` | Behavior change to something that already exists |
| `Fix:` | Bug fix |
| `Edit:` | Docs, copy, minor corrections |
| `chore:` | Version bumps, CI, housekeeping (CI's own commits use lowercase) |

Examples from actual history:

```
Update: Auto reconnect
Fix: Skip the hide or delete video in playlist
Add new slashCommand to change Sever name
```

## Required reading order before you change anything

Read in this order. Do not skip steps:

1. [REQUIREMENTS.md](REQUIREMENTS.md) — whether this should be done at all
2. [SPECIFICATION.md](SPECIFICATION.md) — the relevant section
3. The target code

**Spec changes go into the documents before the code.** Precedence: REQUIREMENTS.md > SPECIFICATION.md > code.

## How to add a command or event

You do not touch a registry — there isn't one. Loading is a runtime directory scan.

**Adding a slash command:**

1. Create `src/slashCommands/<name>/index.ts`.
2. Mirror the shape of the existing commands: a local `initCommandInfo`, plus exported `command`, `action`, and `actionOption`.
3. Declare options in `initOptionInfoGroup`. **Declaration order is the index order the action receives in `options[]`.**
4. Option types are limited to `STRING`, `INTEGER`, `BOOLEAN`, and `USER` — anything else never reaches the action (see SPECIFICATION.md §2.4).
5. The command name must not collide with any context-menu command (they share one actions Collection).

**Adding an event:**

1. Create `src/events/<eventName>/index.ts`.
2. Export `event: EventMoudle` (yes, that misspelling — copy it as-is) and `action`.
3. If it needs a new Gateway Intent, add it in [src/clientDataManager.ts](src/clientDataManager.ts).

**Adding user-facing copy:**

Put the string in [text/data.json](text/data.json) and export it from [src/announcement.ts](src/announcement.ts). Do not hardcode display strings in command files.

## Pre-merge checks

All of these must pass:

1. `npx tsc -p tsconfig.json --noEmit` is clean. There are no tests, so type checking is the only automated safety net.
2. `npm run build && npm run start` connects to Discord and logs `logged in`.
3. When you touch [src/slashCommands/addMusicBot/index.ts](src/slashCommands/addMusicBot/index.ts), also verify by hand:
   - A playlist plays through and skips unavailable videos automatically
   - All six buttons respond
   - After "leave" and after a playlist finishes, **the text channel and panel are both gone and no `yt-dlp.exe` is left in Task Manager**
4. When you touch packaging (the `pkg` block in `package.json`, [scripts/copy-assets.js](scripts/copy-assets.js)), run `npm run package` and actually launch `discord-bot/discord-bot.exe`.

## Never commit

- `.env`, `.env.test` — real Discord tokens and YouTube API keys. They have **never been committed**; keep it that way.
- `dist/`, `discord-bot/`, `.cache/`, `node_modules/` — all build output, already in `.gitignore`.
- When you add an environment variable, update [.example.env](.example.env) **in the same change** and document its purpose in SPECIFICATION.md §4.
