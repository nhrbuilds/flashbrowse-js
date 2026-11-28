import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";

const packageRoot = process.env.FLASHBROWSE_TEST_ROOT ?? process.cwd();
const require = createRequire(path.join(packageRoot, "package.json"));
const { Flashbrowse } = require("@nhrbuilds/flashbrowse");
const client = new Flashbrowse();
const timeout = () => ({ signal: AbortSignal.timeout(20_000) });
const page = "data:text/html," + encodeURIComponent(
  "<title>flashbrowse package check</title><h1>Installed package works</h1><button onclick=\"document.querySelector('p').textContent='Browser action worked'\">Click package check</button><p>Waiting for action</p>",
);

if (!process.env.CHROME_PATH) await client.setup({ signal: AbortSignal.timeout(600_000) });
const browser = new Flashbrowse();
const sessionId = `npm-package-${process.pid}`;
let sessionOpened = false;
try {
  await assert.rejects(browser.open(page, { sessionId, maxOutputBytes: 32, ...timeout() }), /(?:stdout|stderr) exceeded the 32 byte output limit/u);
  const tree = await browser.open(page, { sessionId, ...timeout() });
  sessionOpened = true;
  assert.match(tree, /Installed package works/u);
  await assert.rejects(browser.open(page, { sessionId, ...timeout() }), /already open/u);
  const actionId = /\[(\d+)\][^\n]*Click package check/u.exec(tree)?.[1];
  assert.ok(actionId, tree);
  const updatedTree = await browser.act(Number(actionId), {
    sessionId,
    action: "click",
    ...timeout(),
  });
  assert.match(updatedTree, /Browser action worked/u);
} finally {
  if (sessionOpened) await browser.close({ sessionId, ...timeout() });
}

const mcp = await browser.startMcpClient({}, timeout());
try {
  const listed = await mcp.listTools({}, { timeoutMs: 20_000 });
  assert.ok(listed.tools.some((tool) => tool.name === "browser_open"));
  assert.ok(listed.tools.some((tool) => tool.name === "browser_act"));

  const opened = await mcp.callTool("browser_open", { url: page }, { timeoutMs: 20_000 });
  const mcpTree = opened.content.map((item) => item.text ?? "").join("\n");
  assert.match(mcpTree, /Installed package works/u);
  const actionId = /\[(\d+)\][^\n]*Click package check/u.exec(mcpTree)?.[1];
  assert.ok(actionId, mcpTree);

  const acted = await mcp.callTool("browser_act", {
    action_id: Number(actionId),
    action: "click",
  }, { timeoutMs: 20_000 });
  assert.match(acted.content.map((item) => item.text ?? "").join("\n"), /Browser action worked/u);
} finally {
  await mcp.close();
  assert.equal(mcp.child.exitCode, 0);
}

process.stdout.write("Installed npm package passed browser and MCP integration checks.\n");
