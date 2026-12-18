import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { open as openFile, stat, access, mkdir, readFile, rename, rm, utimes } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import type { BrowserEngine } from "../types/index.js";

/** Newest on-disk session record this reader understands. */
const supportedSessionSchema = 4;

/** The parts of a native session record this package reads. */
export interface PersistentSessionRecord {
  /** Record shape version; missing means the legacy `1`. */
  schema?: number;
  engine?: BrowserEngine;
  browser_ws_url?: string;
  target_id?: string;
  pid?: number;
}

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
  /** The writer's own process start time, used to detect a recycled pid. */
  startTime?: string;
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
/**
 * How often a held lock restamps its own file.
 *
 * The mtime is the only portable evidence that the owner is alive: a start time
 * is compared where the kernel records one (Linux), but on macOS and Windows the
 * file's freshness is all a second process can read. Restamping keeps a slow but
 * healthy `open` (a cold browser launch, a slow page) from losing its lock after
 * the stale window, while a recycled pid stops restamping and heals by itself.
 */
const sessionLockHeartbeatMs = 5_000;

function processIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

/** The process start time the kernel records for `pid`, when the platform exposes it. */
async function readProcessStartTime(pid: number): Promise<string | undefined> {
  if (process.platform !== "linux") return undefined;
  const contents = await readFile(`/proc/${pid}/stat`, "utf8").catch(() => undefined);
  if (contents === undefined) return undefined;
  // The command name is parenthesised and may hold spaces, so the fields are
  // counted from the closing parenthesis: state is field 3 and starttime 22.
  const fields = contents.slice(contents.lastIndexOf(")") + 1).trim().split(/\s+/u);
  const startTime = fields[19];
  return startTime === undefined || !/^\d+$/u.test(startTime) ? undefined : startTime;
}

function matchesEngine(commandLine: string, engine: BrowserEngine): boolean {
  const lower = commandLine.toLowerCase();
  return engine === "firefox"
    ? lower.includes("firefox")
    : lower.includes("chrome") || lower.includes("chromium");
}

/**
 * Whether `pid` is still the browser the record was written for.
 *
 * A recorded pid outlives its browser (SIGKILL, an out-of-memory kill, a host
 * reboot) and the number is then free for any process, so liveness alone would
 * let an unrelated process keep a dead session alive forever. The native CLI
 * answers this from the process command line and so does this check.
 */
function pidBelongsToBrowser(pid: number, engine: BrowserEngine): Promise<boolean> {
  if (process.platform === "linux") {
    return readFile(`/proc/${pid}/cmdline`, "utf8")
      .then((commandLine) => matchesEngine(commandLine, engine), () => false);
  }
  if (process.platform !== "win32") {
    const result = spawnSync("ps", ["-p", String(pid), "-o", "comm="], { encoding: "utf8" });
    return Promise.resolve(result.status === 0 && matchesEngine(result.stdout ?? "", engine));
  }
  // Windows has no portable process-name probe; a live pid is the best evidence
  // available, and the native CLI answers the same way there.
  return Promise.resolve(true);
}

async function readSessionLock(lockPath: string): Promise<SessionLockRecord | undefined> {
  try {
    const record = JSON.parse(await readFile(lockPath, "utf8")) as Partial<SessionLockRecord>;
    return Number.isSafeInteger(record.pid) && typeof record.token === "string"
      ? {
          pid: record.pid!,
          token: record.token,
          startTime: typeof record.startTime === "string" ? record.startTime : undefined,
        }
      : undefined;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    // A new lock file can be visible before its owner finishes writing JSON.
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
}

/** Whether the lock file's mtime says its owner is still inside the stale window. */
async function lockIsFresh(lockPath: string): Promise<boolean> {
  const details = await stat(lockPath).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return undefined;
    throw error;
  });
  return details !== undefined && Date.now() - details.mtimeMs < sessionLockStaleMs;
}

/**
 * Whether a lock still belongs to the process that wrote it.
 *
 * A live pid is not enough: after a container restart or on a busy host the
 * number can belong to an unrelated process, and a lock that the owner never
 * releases would then block its id forever. Where the kernel records process
 * start times (Linux) the recorded one is compared, so a recycled pid is stale
 * immediately. Everywhere else the owner's heartbeat is the evidence: it
 * restamps the file while it holds the lock, so a live pid with a stale file
 * means the pid was recycled and the lock is stale.
 */
async function lockIsHeld(lockPath: string, record: SessionLockRecord): Promise<boolean> {
  if (!processIsAlive(record.pid)) return false;
  const actualStartTime = await readProcessStartTime(record.pid);
  if (record.startTime !== undefined && actualStartTime !== undefined) return record.startTime === actualStartTime;
  return lockIsFresh(lockPath);
}

export async function acquireSessionLock(sessionPath: string): Promise<() => Promise<void>> {
  const lockPath = `${sessionPath}.open.lock`;
  await mkdir(path.dirname(sessionPath), { recursive: true, mode: 0o700 });
  const startTime = await readProcessStartTime(process.pid);

  for (;;) {
    const token = randomUUID();
    try {
      const handle = await openFile(lockPath, "wx", 0o600);
      try {
        await handle.writeFile(JSON.stringify({ pid: process.pid, token, startTime } satisfies SessionLockRecord));
      } catch (error) {
        await handle.close();
        await rm(lockPath, { force: true });
        throw error;
      }
      const heartbeat = setInterval(() => {
        void readSessionLock(lockPath).then(async (record) => {
          if (record?.token !== token) {
            clearInterval(heartbeat);
            return;
          }
          const now = new Date();
          await utimes(lockPath, now, now);
        }).catch(() => undefined);
      }, sessionLockHeartbeatMs);
      heartbeat.unref();
      return async () => {
        clearInterval(heartbeat);
        await handle.close().catch(() => undefined);
        const record = await readSessionLock(lockPath).catch(() => undefined);
        if (record?.token === token) await rm(lockPath, { force: true });
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }

    const existing = await readSessionLock(lockPath);
    if (existing && await lockIsHeld(lockPath, existing)) {
      throw new Error("A persistent session with this ID is opening in another process.");
    }
    if (!existing && await lockIsFresh(lockPath)) {
      throw new Error("A persistent session with this ID is opening in another process.");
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

/**
 * Reads a persistent session record, or reports why it cannot be read.
 *
 * An unparsable record is an error rather than "no session": the native `open`
 * refuses to act on one too, and silently treating it as absent would let two
 * browsers be started under one id.
 */
export async function readSessionRecord(sessionPath: string): Promise<PersistentSessionRecord | undefined> {
  let contents: string;
  try {
    contents = await readFile(sessionPath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  let record: unknown;
  try {
    record = JSON.parse(contents);
  } catch (cause) {
    throw new Error(`Could not read the persistent session file ${sessionPath}. Remove it to continue.`, { cause });
  }
  if (typeof record !== "object" || record === null || Array.isArray(record)) {
    throw new Error(`Could not read the persistent session file ${sessionPath}. Remove it to continue.`);
  }
  return record as PersistentSessionRecord;
}

/** Whether the browser a record points at is still the one it was written for. */
export async function sessionRecordIsLive(record: PersistentSessionRecord): Promise<boolean> {
  const pid = record.pid;
  if (pid === undefined || !Number.isSafeInteger(pid) || pid <= 0) return false;
  if (!processIsAlive(pid)) return false;
  return pidBelongsToBrowser(pid, record.engine === "firefox" ? "firefox" : "chrome");
}

export async function closeAttachedTarget(sessionPath: string, signal?: AbortSignal): Promise<void> {
  let session: PersistentSessionRecord | undefined;
  try {
    session = await readSessionRecord(sessionPath);
  } catch {
    // An unreadable record is the native `close` command's business: it reports
    // the file by name and owns the record.
    return;
  }
  if (!session) return;
  // A record written by a newer release may put another id space in these
  // fields. Acting on it could close the wrong target, so its own release
  // closes it. A schema that is not a number is a record this reader does not
  // understand either.
  if (session.schema !== undefined && !Number.isSafeInteger(session.schema)) return;
  if ((session.schema ?? 1) > supportedSessionSchema) return;
  if (session.pid !== 0) return;
  // `Target.closeTarget` is a Chrome DevTools Protocol method. A Firefox
  // session is reachable only through WebDriver BiDi, which answers it with a
  // protocol error, and the native `close` ends that session itself.
  if ((session.engine ?? "chrome") === "firefox") return;
  if (typeof session.browser_ws_url !== "string" || session.browser_ws_url.length === 0
    || typeof session.target_id !== "string" || session.target_id.length === 0) {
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
