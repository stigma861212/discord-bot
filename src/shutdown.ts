import { Client } from "discord.js";

/** Below Windows' grace period after the console window is closed (SPECIFICATION.md §3.8) */
const SHUTDOWN_TIMEOUT_MS = 4000;

type ShutdownHook = (reason: string) => Promise<void>;

/**
 * Hooks live on globalThis: under pkg, main.ts (snapshot) and commands (dist/ beside the exe)
 * load separate copies of this module.
 */
const GLOBAL_KEY = "__discordBotShutdownHooks__";
const globalRef = globalThis as typeof globalThis & { [GLOBAL_KEY]?: ShutdownHook[] };
const hooks: ShutdownHook[] = (globalRef[GLOBAL_KEY] ??= []);

let shuttingDown = false;

/** Register a cleanup to run before the process exits on a shutdown signal. */
export const onShutdown = (hook: ShutdownHook) => {
    hooks.push(hook);
};

const shutdown = async (signal: string, client: Client) => {
    if (shuttingDown) {
        console.warn(`Received ${signal} again, forcing exit`);
        process.exit(1);
    }
    shuttingDown = true;
    console.warn(`Received ${signal}, cleaning up before exit...`);

    const forceTimer = setTimeout(() => {
        console.error(`Shutdown cleanup exceeded ${SHUTDOWN_TIMEOUT_MS}ms, forcing exit`);
        process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);

    await Promise.allSettled(hooks.map(hook => hook(signal)));
    try {
        await client.destroy();
    } catch (error) {
        console.warn("client.destroy failed:", error);
    }
    clearTimeout(forceTimer);
    process.exit(0);
};

/** Listen for Ctrl+C, Ctrl+Break, console window close (SIGHUP on Windows) and SIGTERM. */
export const installShutdownHandlers = (client: Client) => {
    for (const signal of ["SIGINT", "SIGBREAK", "SIGHUP", "SIGTERM"] as const) {
        process.on(signal, () => { void shutdown(signal, client); });
    }
};
