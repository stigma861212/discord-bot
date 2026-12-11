import { execFile } from "child_process";
import fs from "fs";
import path from "path";
import YTDlpWrap from "yt-dlp-wrap";

const YT_DLP_UPDATE_TIMEOUT_MS = 60000;

export type YtDlpUpdateResult = { ok: boolean; message: string };

let ytDlpPathPromise: Promise<string> | null = null;
let updatePromise: Promise<YtDlpUpdateResult> | null = null;

function getBinaryPath() {
  const baseDir = (process as { pkg?: unknown }).pkg
    ? path.dirname(process.execPath)
    : process.cwd();
  const cacheDir = path.join(baseDir, ".cache", "yt-dlp");
  const binName = process.platform === "win32" ? "yt-dlp.exe" : "yt-dlp";
  return {
    cacheDir,
    binPath: path.join(cacheDir, binName),
    platform: process.platform, // win32 | linux | darwin
  };
}

/** Run `yt-dlp -U` on the standalone binary. Never throws. */
function runYtDlpUpdate(binPath: string): Promise<YtDlpUpdateResult> {
  return new Promise((resolve) => {
    execFile(
      binPath,
      ["-U"],
      { windowsHide: true, timeout: YT_DLP_UPDATE_TIMEOUT_MS },
      (err, stdout, stderr) => {
        if (err) {
          const message = stderr.trim().split(/\r?\n/).pop() || err.message;
          console.error("yt-dlp update failed:", message);
          resolve({ ok: false, message });
        } else {
          const message = stdout.trim().split(/\r?\n/).pop() ?? "";
          console.log("yt-dlp:", message);
          resolve({ ok: true, message });
        }
      }
    );
  });
}

/**
 * Update yt-dlp to the latest release (used by /updateytdlp).
 * Concurrent calls share one run; getYtDlpPath() waits for it.
 */
export function updateYtDlp(): Promise<YtDlpUpdateResult> {
  if (!updatePromise) {
    updatePromise = (async () => {
      try {
        // Not getYtDlpPath(): it waits for updatePromise, i.e. for this very run.
        const binPath = await resolveBinPath();
        return await runYtDlpUpdate(binPath);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.error("yt-dlp update failed:", message);
        return { ok: false, message };
      }
    })().finally(() => {
      updatePromise = null;
    });
  }
  return updatePromise;
}

/** Binary path, downloading it first if missing (memoized per process). */
function resolveBinPath(): Promise<string> {
  if (!ytDlpPathPromise) {
    ytDlpPathPromise = (async () => {
      const { cacheDir, binPath, platform } = getBinaryPath();

      if (fs.existsSync(binPath)) return binPath;

      await fs.promises.mkdir(cacheDir, { recursive: true });

      // Download yt-dlp standalone binary from GitHub releases.
      // On Windows this downloads yt-dlp.exe (no Python required).
      // IMPORTANT: yt-dlp-wrap expects a release tag (e.g. "2025.12.01") or `undefined` to auto-pick latest.
      await YTDlpWrap.downloadFromGithub(binPath, undefined as any, platform);

      return binPath;
    })();
  }

  return ytDlpPathPromise;
}

export async function getYtDlpPath(): Promise<string> {
  const binPath = await resolveBinPath();
  // Do not spawn while the binary is being replaced.
  if (updatePromise) await updatePromise;
  return binPath;
}
