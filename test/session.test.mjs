import assert from "node:assert/strict";
import { access, chmod, mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Flashbrowse, FlashbrowseError } from "../packages/flashbrowse/dist/esm/index.js";
import commonJs from "../packages/flashbrowse/dist/cjs/index.js";

const isPosix = process.platform !== "win32";

test("reserves a persistent session before checking disk state", { skip: !isPosix }, async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "flashbrowse-session-race-"));
  const executable = path.join(directory, "bin", "flashbrowse");
  await mkdir(path.dirname(executable));
  await writeFile(executable, "#!/bin/sh\ncase \"$1\" in open) sleep 0.1; printf 'opened\\n' ;; close) printf 'closed\\n' ;; esac\n");
  await chmod(executable, 0o755);

  try {
    const client = new Flashbrowse({ binaryPath: executable, env: { XDG_CACHE_HOME: path.join(directory, "cache") } });
    const firstOpen = client.open("https://example.com", { sessionId: "same-id" });
    const secondOpen = client.open("https://example.com", { sessionId: "same-id" });
    await assert.rejects(secondOpen, /already opening in this process/u);
    assert.equal(await firstOpen, "opened\n");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("shares persistent session reservations between ESM and CommonJS", { skip: !isPosix }, async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "flashbrowse-session-module-race-"));
  const executable = path.join(directory, "bin", "flashbrowse");
  await mkdir(path.dirname(executable));
  await writeFile(executable, "#!/bin/sh\nsleep 0.1\nprintf 'opened\\n'\n");
  await chmod(executable, 0o755);

  try {
    const options = { binaryPath: executable, env: { XDG_CACHE_HOME: path.join(directory, "cache") } };
    const firstOpen = new Flashbrowse(options).open("https://example.com", { sessionId: "shared-modules" });
    await assert.rejects(new commonJs.Flashbrowse(options).open("https://example.com", { sessionId: "shared-modules" }), /already opening/u);
    assert.equal(await firstOpen, "opened\n");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("treats a newly created incomplete session lock as active", { skip: !isPosix }, async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "flashbrowse-incomplete-session-lock-"));
  const cacheDirectory = path.join(directory, "cache");
  const sessionDirectory = path.join(cacheDirectory, "flashbrowse", "sessions");
  const sessionPath = path.join(sessionDirectory, "partial-lock.json");
  await mkdir(sessionDirectory, { recursive: true });
  await writeFile(`${sessionPath}.open.lock`, "{");

  try {
    const client = new Flashbrowse({
      binaryPath: path.join(directory, "flashbrowse"),
      env: { XDG_CACHE_HOME: cacheDirectory },
    });
    await assert.rejects(
      client.open("https://example.com", { sessionId: "partial-lock" }),
      /opening in another process/u,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("serializes persistent session opens across processes", { skip: !isPosix }, async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "flashbrowse-cross-process-race-"));
  const executable = path.join(directory, "bin", "flashbrowse");
  const cacheDirectory = path.join(directory, "cache");
  const openLog = path.join(directory, "open.log");
  const sessionFile = path.join(cacheDirectory, "flashbrowse", "sessions", "cross-process.json");
  const modulePath = fileURLToPath(new URL("../packages/flashbrowse/dist/esm/index.js", import.meta.url));
  const workerPath = path.join(directory, "worker.mjs");
  await mkdir(path.dirname(executable));
  await writeFile(executable, "#!/bin/sh\ncase \"$1\" in open) printf 'open\\n' >> \"$FLASHBROWSE_OPEN_LOG\"; sleep 0.3; mkdir -p \"$(dirname \"$FLASHBROWSE_SESSION_FILE\")\"; printf '{}' > \"$FLASHBROWSE_SESSION_FILE\"; printf 'opened\\n' ;; esac\n");
  await chmod(executable, 0o755);

  const source = `import { writeFile } from "node:fs/promises";
import { Flashbrowse } from ${JSON.stringify(modulePath)};
const client = new Flashbrowse({ binaryPath: ${JSON.stringify(executable)} });
try { await client.open("https://example.com", { sessionId: "cross-process" }); await writeFile(process.env.FLASHBROWSE_RESULT_FILE, "opened"); }
catch (error) { await writeFile(process.env.FLASHBROWSE_RESULT_FILE, /another process|already exists/u.test(error.message) ? "duplicate" : "failed:" + error.message); }`;
  await writeFile(workerPath, source);
  const launch = (resultPath) => new Promise((resolve, reject) => {
    const env = { ...process.env, XDG_CACHE_HOME: cacheDirectory, FLASHBROWSE_OPEN_LOG: openLog, FLASHBROWSE_SESSION_FILE: sessionFile, FLASHBROWSE_RESULT_FILE: resultPath };
    delete env.NODE_TEST_CONTEXT;
    const child = spawn(process.execPath, [workerPath], {
      env,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    let stderr = "";
    child.stderr.setEncoding("utf8").on("data", (chunk) => { stderr += chunk; });
    child.once("error", reject);
    child.once("close", (code) => code === 0 ? resolve() : reject(new Error(`child exit ${code}: ${stderr}`)));
  });

  try {
    const resultPaths = [path.join(directory, "result-one"), path.join(directory, "result-two")];
    await Promise.all(resultPaths.map(launch));
    const outcomes = await Promise.all(resultPaths.map((resultPath) => readFile(resultPath, "utf8")));
    assert.deepEqual(outcomes.sort(), ["duplicate", "opened"]);
    assert.equal((await readFile(openLog, "utf8")).trim().split("\n").length, 1);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("encodes dash-prefixed session IDs for close", { skip: !isPosix }, async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "flashbrowse-close-dash-"));
  const executable = path.join(directory, "flashbrowse");
  await writeFile(executable, "#!/bin/sh\nfor value in \"$@\"; do printf '<%s>\\n' \"$value\"; done\n");
  await chmod(executable, 0o755);
  try {
    const client = new Flashbrowse({ binaryPath: executable, env: { XDG_CACHE_HOME: path.join(directory, "cache") } });
    assert.equal(await client.close({ sessionId: "-review-dash" }), "<close>\n<--session-id=-review-dash>\n");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("closes attached browser targets before removing persistent session files", { skip: process.platform === "win32" }, async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "flashbrowse-attached-close-"));
  const cacheDirectory = path.join(directory, "cache");
  const sessionDirectory = path.join(cacheDirectory, "flashbrowse", "sessions");
  const sessionFile = path.join(sessionDirectory, "attached-close.json");
  const executable = path.join(directory, "flashbrowse");
  const commands = [];
  await mkdir(sessionDirectory, { recursive: true });
  await writeFile(sessionFile, JSON.stringify({
    pid: 0,
    browser_ws_url: "ws://127.0.0.1:9222/devtools/browser/test",
    target_id: "target-to-close",
  }));
  await writeFile(executable, "#!/bin/sh\nrm -f \"$XDG_CACHE_HOME/flashbrowse/sessions/attached-close.json\"\nprintf 'closed\\n'\n");
  await chmod(executable, 0o755);

  class FakeWebSocket {
    static OPEN = 1;
    static CONNECTING = 0;
    readyState = 0;
    listeners = new Map();
    constructor(url) {
      this.url = url;
      queueMicrotask(() => {
        this.readyState = FakeWebSocket.OPEN;
        this.emit("open");
      });
    }
    addEventListener(type, listener) {
      const listeners = this.listeners.get(type) ?? new Set();
      listeners.add(listener);
      this.listeners.set(type, listeners);
    }
    removeEventListener(type, listener) {
      this.listeners.get(type)?.delete(listener);
    }
    send(data) {
      commands.push(JSON.parse(data));
      queueMicrotask(() => this.emit("message", { data: JSON.stringify({ id: 1, result: { success: true } }) }));
    }
    close() {
      this.readyState = 3;
    }
    emit(type, event = {}) {
      for (const listener of this.listeners.get(type) ?? []) listener(event);
    }
  }

  const originalWebSocket = Object.getOwnPropertyDescriptor(globalThis, "WebSocket");
  Object.defineProperty(globalThis, "WebSocket", { configurable: true, writable: true, value: FakeWebSocket });
  try {
    const client = new Flashbrowse({ binaryPath: executable, env: { XDG_CACHE_HOME: cacheDirectory } });
    assert.equal(await client.close({ sessionId: "attached-close" }), "closed\n");
    assert.deepEqual(commands, [{ id: 1, method: "Target.closeTarget", params: { targetId: "target-to-close" } }]);
    await assert.rejects(access(sessionFile), { code: "ENOENT" });
  } finally {
    if (originalWebSocket) Object.defineProperty(globalThis, "WebSocket", originalWebSocket);
    else delete globalThis.WebSocket;
    await rm(directory, { recursive: true, force: true });
  }
});

test("clears local reservation when close removes the file but exceeds output limit", { skip: !isPosix }, async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "flashbrowse-close-output-limit-"));
  const executable = path.join(directory, "flashbrowse");
  const cacheDirectory = path.join(directory, "cache");
  await mkdir(path.dirname(executable), { recursive: true });
  await writeFile(executable, "#!/bin/sh\ncase \"$1\" in open) mkdir -p \"$XDG_CACHE_HOME/flashbrowse/sessions\"; printf '{}' > \"$XDG_CACHE_HOME/flashbrowse/sessions/close-limit.json\"; printf 'opened\\n' ;; close) rm -f \"$XDG_CACHE_HOME/flashbrowse/sessions/close-limit.json\"; printf 'output too long\\n' ;; esac\n");
  await chmod(executable, 0o755);
  try {
    const client = new Flashbrowse({ binaryPath: executable, env: { XDG_CACHE_HOME: cacheDirectory } });
    assert.equal(await client.open("https://example.com", { sessionId: "close-limit" }), "opened\n");
    await assert.rejects(client.close({ sessionId: "close-limit", maxOutputBytes: 1 }), /exceeded the 1 byte output limit/u);
    assert.equal(await client.open("https://example.com", { sessionId: "close-limit" }), "opened\n");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("resolves relative cache roots from the effective command directory", { skip: !isPosix }, async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "flashbrowse-relative-cache-"));
  const sessionDirectory = path.join(directory, "relative-cache", "flashbrowse", "sessions");
  const sessionFile = path.join(sessionDirectory, "cwd-session.json");
  const executable = path.join(directory, "flashbrowse");
  await mkdir(sessionDirectory, { recursive: true });
  await writeFile(sessionFile, JSON.stringify({
    engine: "chrome",
    pid: 0,
    browser_ws_url: "ws://127.0.0.1:9222/devtools/browser/relative",
    target_id: "relative-target",
  }));
  await writeFile(executable, `#!/bin/sh\nrm -f '${sessionFile}'\nprintf 'closed\\n'\n`);
  await chmod(executable, 0o755);
  const { FakeWebSocket, urls } = fakeWebSocket();
  const restore = installWebSocket(FakeWebSocket);
  try {
    const client = new Flashbrowse({ binaryPath: executable });
    assert.equal(await client.close({
      sessionId: "cwd-session",
      cwd: directory,
      env: { XDG_CACHE_HOME: "relative-cache" },
    }), "closed\n");
    // The record was found and acted on, so the relative cache root resolved to
    // the directory the command runs in.
    assert.deepEqual(urls, ["ws://127.0.0.1:9222/devtools/browser/relative"]);
    await assert.rejects(access(sessionFile), { code: "ENOENT" });
  } finally {
    restore();
    await rm(directory, { recursive: true, force: true });
  }
});

test("opens over a session record whose browser is gone", { skip: !isPosix }, async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "flashbrowse-stale-record-"));
  const cacheDirectory = path.join(directory, "cache");
  const sessionDirectory = path.join(cacheDirectory, "flashbrowse", "sessions");
  const executable = path.join(directory, "flashbrowse");
  await mkdir(sessionDirectory, { recursive: true });
  await writeFile(path.join(sessionDirectory, "dead-browser.json"), JSON.stringify({
    schema: 4,
    engine: "chrome",
    browser_ws_url: "ws://127.0.0.1:9222/devtools/browser/dead",
    target_id: "dead-target",
    pid: 2_147_483_646,
  }));
  await writeFile(executable, "#!/bin/sh\nprintf 'opened\\n'\n");
  await chmod(executable, 0o755);

  try {
    const client = new Flashbrowse({ binaryPath: executable, env: { XDG_CACHE_HOME: cacheDirectory } });
    assert.equal(await client.open("https://example.com", { sessionId: "dead-browser" }), "opened\n");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("opens over a session record that records no pid", { skip: !isPosix }, async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "flashbrowse-pidless-record-"));
  const cacheDirectory = path.join(directory, "cache");
  const sessionDirectory = path.join(cacheDirectory, "flashbrowse", "sessions");
  const executable = path.join(directory, "flashbrowse");
  await mkdir(sessionDirectory, { recursive: true });
  await writeFile(path.join(sessionDirectory, "pidless.json"), "{}");
  await writeFile(executable, "#!/bin/sh\nprintf 'opened\\n'\n");
  await chmod(executable, 0o755);

  try {
    const client = new Flashbrowse({ binaryPath: executable, env: { XDG_CACHE_HOME: cacheDirectory } });
    assert.equal(await client.open("https://example.com", { sessionId: "pidless" }), "opened\n");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("refuses a session record whose browser is a live process of its engine", { skip: process.platform !== "linux" ? "the live-browser fixture needs /proc/<pid>/cmdline" : false }, async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "flashbrowse-live-record-"));
  const cacheDirectory = path.join(directory, "cache");
  const sessionDirectory = path.join(cacheDirectory, "flashbrowse", "sessions");
  const browser = path.join(directory, "chromium");
  await mkdir(sessionDirectory, { recursive: true });
  await writeFile(browser, "#!/bin/sh\nsleep 5\n");
  await chmod(browser, 0o755);
  const running = spawn(browser, [], { stdio: "ignore" });
  await writeFile(path.join(sessionDirectory, "live-browser.json"), JSON.stringify({ engine: "chrome", pid: running.pid }));

  try {
    const client = new Flashbrowse({ binaryPath: "/bin/echo", env: { XDG_CACHE_HOME: cacheDirectory } });
    await assert.rejects(client.open("https://example.com", { sessionId: "live-browser" }), /already exists/u);
  } finally {
    running.kill("SIGKILL");
    await rm(directory, { recursive: true, force: true });
  }
});

test("reports an unreadable session record instead of starting a second browser", { skip: !isPosix }, async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "flashbrowse-corrupt-record-"));
  const cacheDirectory = path.join(directory, "cache");
  const sessionDirectory = path.join(cacheDirectory, "flashbrowse", "sessions");
  const executable = path.join(directory, "flashbrowse");
  const openLog = path.join(directory, "opens.log");
  await mkdir(sessionDirectory, { recursive: true });
  await writeFile(path.join(sessionDirectory, "corrupt.json"), "{");
  await writeFile(executable, `#!/bin/sh\nprintf 'open\\n' >> '${openLog}'\n`);
  await chmod(executable, 0o755);

  try {
    const client = new Flashbrowse({ binaryPath: executable, env: { XDG_CACHE_HOME: cacheDirectory } });
    await assert.rejects(client.open("https://example.com", { sessionId: "corrupt" }), /Could not read the persistent session file .*corrupt\.json/u);
    await assert.rejects(access(openLog), { code: "ENOENT" });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("takes over a session lock whose pid now belongs to another process", { skip: process.platform !== "linux" }, async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "flashbrowse-lock-recycled-"));
  const cacheDirectory = path.join(directory, "cache");
  const sessionDirectory = path.join(cacheDirectory, "flashbrowse", "sessions");
  const executable = path.join(directory, "flashbrowse");
  await mkdir(sessionDirectory, { recursive: true });
  await writeFile(`${path.join(sessionDirectory, "recycled.json")}.open.lock`, JSON.stringify({
    pid: process.pid,
    token: "stale",
    startTime: "1",
  }));
  await writeFile(executable, "#!/bin/sh\nprintf 'opened\\n'\n");
  await chmod(executable, 0o755);

  try {
    const client = new Flashbrowse({ binaryPath: executable, env: { XDG_CACHE_HOME: cacheDirectory } });
    assert.equal(await client.open("https://example.com", { sessionId: "recycled" }), "opened\n");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("heals a lock whose owner stopped restamping it, and keeps a beating one", { skip: !isPosix }, async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "flashbrowse-lock-age-"));
  const cacheDirectory = path.join(directory, "cache");
  const sessionDirectory = path.join(cacheDirectory, "flashbrowse", "sessions");
  const executable = path.join(directory, "flashbrowse");
  const lockPath = path.join(sessionDirectory, "aged.json.open.lock");
  const stale = new Date(Date.now() - 600_000);
  await mkdir(sessionDirectory, { recursive: true });
  await writeFile(executable, "#!/bin/sh\nprintf 'opened\\n'\n");
  await chmod(executable, 0o755);
  // A lock written by an earlier release carries no start time, so on macOS and
  // Windows the owner's restamped mtime is the only evidence it is alive: fresh
  // it is held, abandoned it is taken over.
  await writeFile(lockPath, JSON.stringify({ pid: process.pid, token: "aged" }));

  try {
    const client = new Flashbrowse({ binaryPath: executable, env: { XDG_CACHE_HOME: cacheDirectory } });
    await utimes(lockPath, stale, stale);
    assert.equal(await client.open("https://example.com", { sessionId: "aged" }), "opened\n");

    await writeFile(lockPath, JSON.stringify({ pid: process.pid, token: "aged" }));
    await utimes(lockPath, stale, stale);
    const now = new Date();
    await utimes(lockPath, now, now);
    await assert.rejects(client.open("https://example.com", { sessionId: "aged" }), /opening in another process/u);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("keeps a session lock held by this process", { skip: !isPosix }, async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "flashbrowse-lock-held-"));
  const cacheDirectory = path.join(directory, "cache");
  const sessionDirectory = path.join(cacheDirectory, "flashbrowse", "sessions");
  // Where the kernel records a start time it is compared; where it does not, the
  // owner's restamped file is the evidence that the lock is still held.
  const ownStat = await readFile("/proc/self/stat", "utf8").catch(() => undefined);
  const ownStartTime = ownStat?.slice(ownStat.lastIndexOf(")") + 1).trim().split(/\s+/u)[19];
  await mkdir(sessionDirectory, { recursive: true });
  await writeFile(`${path.join(sessionDirectory, "held.json")}.open.lock`, JSON.stringify({
    pid: process.pid,
    token: "held",
    ...(ownStartTime === undefined ? {} : { startTime: ownStartTime }),
  }));

  try {
    const client = new Flashbrowse({ binaryPath: "/bin/echo", env: { XDG_CACHE_HOME: cacheDirectory } });
    await assert.rejects(client.open("https://example.com", { sessionId: "held" }), /opening in another process/u);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("holds the session reservation through failed-open cleanup", { skip: !isPosix }, async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "flashbrowse-session-cleanup-"));
  const executable = path.join(directory, "bin", "flashbrowse");
  const openLog = path.join(directory, "opens.log");
  const closeStarted = path.join(directory, "close-started");
  await mkdir(path.dirname(executable));
  await writeFile(executable, "#!/bin/sh\ncase \"$1\" in open) printf 'open\\n' >> \"$FLASHBROWSE_TEST_OPEN_LOG\"; printf 'output exceeds limit\\n' ;; close) : > \"$FLASHBROWSE_TEST_CLOSE_MARKER\"; sleep 0.5 ;; esac\n");
  await chmod(executable, 0o755);

  try {
    const client = new Flashbrowse({
      binaryPath: executable,
      env: {
        XDG_CACHE_HOME: path.join(directory, "cache"),
        FLASHBROWSE_TEST_OPEN_LOG: openLog,
        FLASHBROWSE_TEST_CLOSE_MARKER: closeStarted,
      },
    });
    const failedOpen = client.open("https://example.com", { sessionId: "cleanup-id", maxOutputBytes: 4 });
    const deadline = Date.now() + 2_000;
    while (Date.now() < deadline) {
      try {
        await access(closeStarted);
        break;
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    }
    await access(closeStarted);
    await assert.rejects(client.open("https://example.com", { sessionId: "cleanup-id" }), /already opening in this process/u);
    await assert.rejects(failedOpen, /exceeded the 4 byte output limit/u);
    assert.equal((await readFile(openLog, "utf8")).trim().split("\n").length, 1);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

function makeSessionFixture(name) {
  return mkdtemp(path.join(os.tmpdir(), `flashbrowse-${name}-`));
}

function fakeWebSocket({ onOpen } = {}) {
  const urls = [];
  class FakeWebSocket {
    static OPEN = 1;
    static CONNECTING = 0;
    readyState = 0;
    listeners = new Map();
    constructor(url) {
      urls.push(url);
      this.url = url;
      queueMicrotask(() => {
        this.readyState = FakeWebSocket.OPEN;
        this.emit("open");
      });
    }
    addEventListener(type, listener) {
      const listeners = this.listeners.get(type) ?? new Set();
      listeners.add(listener);
      this.listeners.set(type, listeners);
    }
    removeEventListener(type, listener) {
      this.listeners.get(type)?.delete(listener);
    }
    send(data) {
      if (onOpen) {
        onOpen(this, JSON.parse(data));
        return;
      }
      const request = JSON.parse(data);
      queueMicrotask(() => this.emit("message", { data: JSON.stringify({ id: request.id, result: { success: true } }) }));
    }
    close() {
      this.readyState = 3;
    }
    emit(type, event = {}) {
      for (const listener of this.listeners.get(type) ?? []) listener(event);
    }
  }
  return { FakeWebSocket, urls };
}

function installWebSocket(FakeWebSocket) {
  const original = Object.getOwnPropertyDescriptor(globalThis, "WebSocket");
  Object.defineProperty(globalThis, "WebSocket", { configurable: true, writable: true, value: FakeWebSocket });
  return () => {
    if (original) Object.defineProperty(globalThis, "WebSocket", original);
    else delete globalThis.WebSocket;
  };
}

test("removes a Firefox session record without sending a CDP command", { skip: !isPosix }, async () => {
  const directory = await makeSessionFixture("firefox-close");
  const cacheDirectory = path.join(directory, "cache");
  const sessionDirectory = path.join(cacheDirectory, "flashbrowse", "sessions");
  const sessionFile = path.join(sessionDirectory, "firefox-close.json");
  const executable = path.join(directory, "flashbrowse");
  const closeMarker = path.join(directory, "closed");
  await mkdir(sessionDirectory, { recursive: true });
  await writeFile(sessionFile, JSON.stringify({
    schema: 4,
    engine: "firefox",
    pid: 0,
    browser_ws_url: "ws://127.0.0.1:4444/session",
    target_id: "ctx",
  }));
  await writeFile(executable, `#!/bin/sh\nrm -f '${sessionFile}'\nprintf 'closed\\n' > '${closeMarker}'\n`);
  await chmod(executable, 0o755);
  const { FakeWebSocket, urls } = fakeWebSocket();
  const restore = installWebSocket(FakeWebSocket);

  try {
    const client = new Flashbrowse({ binaryPath: executable, env: { XDG_CACHE_HOME: cacheDirectory } });
    assert.equal(await client.close({ sessionId: "firefox-close" }), "");
    assert.deepEqual(urls, [], "a BiDi session must not be sent a CDP command");
    assert.equal(await readFile(closeMarker, "utf8"), "closed\n");
    await assert.rejects(access(sessionFile), { code: "ENOENT" });
  } finally {
    restore();
    await rm(directory, { recursive: true, force: true });
  }
});

test("removes the session record when the attached tab cannot be closed", { skip: !isPosix }, async () => {
  const directory = await makeSessionFixture("attached-close-failure");
  const cacheDirectory = path.join(directory, "cache");
  const sessionDirectory = path.join(cacheDirectory, "flashbrowse", "sessions");
  const sessionFile = path.join(sessionDirectory, "attached-failure.json");
  const executable = path.join(directory, "flashbrowse");
  const closeMarker = path.join(directory, "closed");
  await mkdir(sessionDirectory, { recursive: true });
  await writeFile(sessionFile, JSON.stringify({
    schema: 4,
    engine: "chrome",
    pid: 0,
    browser_ws_url: "ws://127.0.0.1:9222/devtools/browser/test",
    target_id: "target-to-close",
  }));
  await writeFile(executable, `#!/bin/sh\nrm -f '${sessionFile}'\nprintf 'closed\\n' > '${closeMarker}'\nprintf 'closed\\n'\n`);
  await chmod(executable, 0o755);
  const { FakeWebSocket } = fakeWebSocket({ onOpen: (socket) => socket.emit("error") });
  const restore = installWebSocket(FakeWebSocket);

  try {
    const client = new Flashbrowse({ binaryPath: executable, env: { XDG_CACHE_HOME: cacheDirectory } });
    await assert.rejects(client.close({ sessionId: "attached-failure" }), /Could not connect to the attached browser/u);
    assert.equal(await readFile(closeMarker, "utf8"), "closed\n");
    await assert.rejects(access(sessionFile), { code: "ENOENT" });
  } finally {
    restore();
    await rm(directory, { recursive: true, force: true });
  }
});

test("leaves a record whose schema is not a number to the native close", { skip: !isPosix }, async () => {
  const directory = await makeSessionFixture("bad-schema-close");
  const cacheDirectory = path.join(directory, "cache");
  const sessionDirectory = path.join(cacheDirectory, "flashbrowse", "sessions");
  const sessionFile = path.join(sessionDirectory, "bad-schema.json");
  const executable = path.join(directory, "flashbrowse");
  await mkdir(sessionDirectory, { recursive: true });
  await writeFile(sessionFile, JSON.stringify({
    schema: "abc",
    engine: "chrome",
    pid: 0,
    browser_ws_url: "ws://127.0.0.1:9222/devtools/browser/test",
    target_id: "some-target",
  }));
  await writeFile(executable, `#!/bin/sh\nrm -f '${sessionFile}'\nprintf 'closed\\n'\n`);
  await chmod(executable, 0o755);
  const { FakeWebSocket, urls } = fakeWebSocket();
  const restore = installWebSocket(FakeWebSocket);

  try {
    const client = new Flashbrowse({ binaryPath: executable, env: { XDG_CACHE_HOME: cacheDirectory } });
    assert.equal(await client.close({ sessionId: "bad-schema" }), "closed\n");
    assert.deepEqual(urls, [], "a record this reader does not understand must not be acted on");
  } finally {
    restore();
    await rm(directory, { recursive: true, force: true });
  }
});

test("leaves a record from a newer session schema to the native close", { skip: !isPosix }, async () => {
  const directory = await makeSessionFixture("newer-schema-close");
  const cacheDirectory = path.join(directory, "cache");
  const sessionDirectory = path.join(cacheDirectory, "flashbrowse", "sessions");
  const sessionFile = path.join(sessionDirectory, "newer-schema.json");
  const executable = path.join(directory, "flashbrowse");
  await mkdir(sessionDirectory, { recursive: true });
  await writeFile(sessionFile, JSON.stringify({
    schema: 5,
    engine: "chrome",
    pid: 0,
    browser_ws_url: "ws://127.0.0.1:9222/devtools/browser/test",
    target_id: "some-target",
  }));
  await writeFile(executable, `#!/bin/sh\nrm -f '${sessionFile}'\nprintf 'closed\\n'\n`);
  await chmod(executable, 0o755);
  const { FakeWebSocket, urls } = fakeWebSocket();
  const restore = installWebSocket(FakeWebSocket);

  try {
    const client = new Flashbrowse({ binaryPath: executable, env: { XDG_CACHE_HOME: cacheDirectory } });
    assert.equal(await client.close({ sessionId: "newer-schema" }), "closed\n");
    assert.deepEqual(urls, [], "a record from a newer release must not be acted on");
    await assert.rejects(access(sessionFile), { code: "ENOENT" });
  } finally {
    restore();
    await rm(directory, { recursive: true, force: true });
  }
});
