import { randomUUID } from "node:crypto";
import { open as openFile, stat, access, mkdir, readFile, rename, rm } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

const activeSessionsKey = Symbol.for("nhrbuilds.flashbrowse.activeSessions");
export const activeSessions = (() => {
  const existing = Reflect.get(globalThis, activeSessionsKey);
  if (existing instanceof Map) return existing as Map<string, "opening" | "open">;
  const sessions = new Map<string, "opening" | "open">();
  Reflect.set(globalThis, activeSessionsKey, sessions);
  return sessions;
})();

interface SessionLockRecord {
  pid: number;
  token: string;
}

interface WebSocketLike {
  readonly readyState: number;
  addEventListener(type: "open" | "error" | "close", listener: () => void): void;
  addEventListener(type: "message", listener: (event: { data: unknown }) => void): void;
  removeEventListener(type: "open" | "error" | "close", listener: () => void): void;
  removeEventListener(type: "message", listener: (event: { data: unknown }) => void): void;
  send(data: string): void;
  close(): void;
}

interface WebSocketConstructor {
  new (url: string): WebSocketLike;
  readonly OPEN: number;
  readonly CONNECTING: number;
}

const sessionLockStaleMs = 30_000;

function processIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

async function readSessionLock(lockPath: string): Promise<SessionLockRecord | undefined> {
  try {
    const record = JSON.parse(await readFile(lockPath, "utf8")) as Partial<SessionLockRecord>;
    return Number.isSafeInteger(record.pid) && typeof record.token === "string"
      ? { pid: record.pid!, token: record.token }
      : undefined;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    // A new lock file can be visible before its owner finishes writing JSON.
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
}

export async function acquireSessionLock(sessionPath: string): Promise<() => Promise<void>> {
  const lockPath = `${sessionPath}.open.lock`;
  await mkdir(path.dirname(sessionPath), { recursive: true, mode: 0o700 });

  for (;;) {
    const token = randomUUID();
    try {
      const handle = await openFile(lockPath, "wx", 0o600);
      try {
        await handle.writeFile(JSON.stringify({ pid: process.pid, token } satisfies SessionLockRecord));
      } catch (error) {
        await handle.close();
        await rm(lockPath, { force: true });
        throw error;
      }
      return async () => {
        await handle.close().catch(() => undefined);
        const record = await readSessionLock(lockPath).catch(() => undefined);
        if (record?.token === token) await rm(lockPath, { force: true });
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }

    const existing = await readSessionLock(lockPath);
    if (existing && processIsAlive(existing.pid)) {
      throw new Error("A persistent session with this ID is opening in another process.");
    }
    if (!existing) {
      const details = await stat(lockPath).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return undefined;
        throw error;
      });
      if (details && Date.now() - details.mtimeMs < sessionLockStaleMs) {
        throw new Error("A persistent session with this ID is opening in another process.");
      }
    }

    const stalePath = `${lockPath}.stale-${randomUUID()}`;
    try {
      await rename(lockPath, stalePath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
    await rm(stalePath, { force: true });
  }
}

export async function sessionFileExists(sessionPath: string): Promise<boolean> {
  try {
    await access(sessionPath);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

export function persistentSessionPath(id: string, env: NodeJS.ProcessEnv, cwd?: string): string | undefined {
  if (!/^[A-Za-z0-9_-]{1,64}$/u.test(id)) return undefined;
  const cacheRoot = process.platform === "win32"
    ? path.join(env.LOCALAPPDATA ?? path.join(homedir(), "AppData", "Local"), "flashbrowse")
    : path.join(env.XDG_CACHE_HOME || path.join(env.HOME ?? homedir(), ".cache"), "flashbrowse");
  return path.resolve(cwd ?? process.cwd(), cacheRoot, "sessions", `${id}.json`);
}

export async function closeAttachedTarget(sessionPath: string, signal?: AbortSignal): Promise<void> {
  let session: { browser_ws_url?: string; target_id?: string; pid?: number };
  try {
    session = JSON.parse(await readFile(sessionPath, "utf8")) as typeof session;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  if (session.pid !== 0) return;
  if (!session.browser_ws_url || !session.target_id) {
    throw new Error("The persistent session is attached to a browser, but its target details are missing.");
  }
  if (signal?.aborted) throw signal.reason ?? new Error("The operation was aborted.");

  const WebSocketImpl = Reflect.get(globalThis, "WebSocket") as WebSocketConstructor | undefined;
  if (!WebSocketImpl) throw new Error("Closing attached browser tabs requires the Node.js WebSocket API.");
  const socket = new WebSocketImpl(session.browser_ws_url);
  await new Promise<void>((resolve, reject) => {
    const requestId = 1;
    let settled = false;
    const timer = setTimeout(() => finish(new Error("Timed out closing the attached browser tab.")), 5_000);
    const cleanup = (): void => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      socket.removeEventListener("open", onOpen);
      socket.removeEventListener("message", onMessage);
      socket.removeEventListener("error", onError);
      socket.removeEventListener("close", onClose);
      if (socket.readyState === WebSocketImpl.OPEN || socket.readyState === WebSocketImpl.CONNECTING) socket.close();
    };
    const finish = (error?: Error): void => {
      if (settled) return;
      settled = true;
      cleanup();
      if (error) reject(error);
      else resolve();
    };
    const abort = (): void => finish(signal?.reason instanceof Error ? signal.reason : new Error("The operation was aborted."));
    const onOpen = (): void => {
      try {
        socket.send(JSON.stringify({
          id: requestId,
          method: "Target.closeTarget",
          params: { targetId: session.target_id },
        }));
      } catch (error) {
        finish(error instanceof Error ? error : new Error(String(error)));
      }
    };
    const onMessage = (event: { data: unknown }): void => {
      let response: { id?: number; error?: { message?: string }; result?: { success?: boolean } };
      try {
        response = JSON.parse(String(event.data)) as typeof response;
      } catch {
        return;
      }
      if (response.id !== requestId) return;
      if (response.error && !response.error.message?.toLowerCase().includes("no target with given id")) {
        finish(new Error(`Could not close attached browser tab: ${response.error.message ?? "CDP command failed."}`));
        return;
      }
      if (response.result?.success === false) {
        finish(new Error("Could not close attached browser tab: Chrome did not close the target."));
        return;
      }
      finish();
    };
    const onError = (): void => finish(new Error("Could not connect to the attached browser to close its tab."));
    const onClose = (): void => finish(new Error("The attached browser closed before confirming its tab was closed."));

    socket.addEventListener("open", onOpen);
    socket.addEventListener("message", onMessage);
    socket.addEventListener("error", onError);
    socket.addEventListener("close", onClose);
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) abort();
  });
}
