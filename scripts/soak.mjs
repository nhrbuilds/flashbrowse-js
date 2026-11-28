import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const options = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  const key = process.argv[index];
  const value = process.argv[index + 1];
  if (!key?.startsWith("--") || !value) throw new Error("Usage: node scripts/soak.mjs --minutes <positive number>");
  options.set(key, value);
}
const minutes = Number(options.get("--minutes") ?? "5");
if (!Number.isFinite(minutes) || minutes <= 0 || minutes > 1_440) {
  throw new Error("Soak duration must be between 0 and 1440 minutes.");
}

const packageRoot = process.env.FLASHBROWSE_TEST_ROOT ?? process.cwd();
const require = createRequire(path.join(packageRoot, "package.json"));
const { Flashbrowse } = require("@nhrbuilds/flashbrowse");
const client = new Flashbrowse();
const page = "data:text/html," + encodeURIComponent(
  "<title>flashbrowse soak</title><h1>Soak fixture ready</h1><button onclick=\"document.querySelector('p').textContent='Soak action passed'\">Click soak</button><p>Waiting</p>",
);

function sessionsDirectory() {
  if (process.platform === "win32") {
    const base = process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local");
    return path.join(base, "flashbrowse", "sessions");
  }
  const cache = process.env.XDG_CACHE_HOME || path.join(os.homedir(), ".cache");
  return path.join(cache, "flashbrowse", "sessions");
}

async function checkMcp() {
  const mcp = await client.startMcpClient({}, { signal: AbortSignal.timeout(20_000) });

  try {
    assert.ok((await mcp.listTools({}, { timeoutMs: 15_000 })).tools.some((tool) => tool.name === "browser_open"));
    const opened = await mcp.callTool("browser_open", { url: page }, { timeoutMs: 15_000 });
    const tree = opened.content.map((item) => item.text ?? "").join("\n");
    assert.match(tree, /Soak fixture ready/u);
    const actionId = /\[(\d+)\][^\n]*Click soak/u.exec(tree)?.[1];
    assert.ok(actionId, tree);
    const acted = await mcp.callTool("browser_act", {
      action_id: Number(actionId),
      action: "click",
    }, { timeoutMs: 15_000 });
    assert.match(acted.content.map((item) => item.text ?? "").join("\n"), /Soak action passed/u);
  } finally {
    await mcp.close();
    assert.equal(mcp.child.exitCode, 0);
  }
}

if (!process.env.CHROME_PATH) await client.setup({ signal: AbortSignal.timeout(600_000) });
await checkMcp();
const startedAt = Date.now();
const stopAt = startedAt + minutes * 60_000;
const latencies = [];
let cycles = 0;
let maxRssBytes = process.memoryUsage().rss;
process.stdout.write(`Starting sequential ${minutes} minute browser and MCP soak.\n`);

do {
  const start = Date.now();
  const sessionId = `npm-soak-${process.pid}-${cycles}`;
  try {
    const tree = await client.open(page, { sessionId, signal: AbortSignal.timeout(20_000) });
    assert.match(tree, /Soak fixture ready/u);
    const actionId = /\[(\d+)\][^\n]*Click soak/u.exec(tree)?.[1];
    assert.ok(actionId, tree);
    const updated = await client.act(Number(actionId), {
      sessionId,
      action: "click",
      signal: AbortSignal.timeout(20_000),
    });
    assert.match(updated, /Soak action passed/u);
  } finally {
    await client.close({ sessionId, signal: AbortSignal.timeout(20_000) });
  }

  const sessions = await readdir(sessionsDirectory()).catch((error) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  assert.ok(!sessions.includes(`${sessionId}.json`), `session file ${sessionId}.json must be removed after close`);
  latencies.push(Date.now() - start);
  maxRssBytes = Math.max(maxRssBytes, process.memoryUsage().rss);
  cycles++;
  if (cycles === 1 || cycles % 10 === 0) {
    process.stdout.write(`${JSON.stringify({ cycles, elapsedSeconds: Math.round((Date.now() - startedAt) / 1000) })}\n`);
  }
} while (Date.now() < stopAt);

await checkMcp();

latencies.sort((left, right) => left - right);
process.stdout.write(`${JSON.stringify({
  passed: true,
  cycles,
  durationMs: Date.now() - startedAt,
  p95CycleMs: latencies[Math.floor((latencies.length - 1) * 0.95)],
  maxCycleMs: latencies.at(-1),
  maxWrapperRssBytes: maxRssBytes,
  node: process.version,
  platform: process.platform,
  architecture: process.arch,
})}\n`);
