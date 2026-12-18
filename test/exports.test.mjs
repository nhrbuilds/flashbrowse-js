import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { access } from "node:fs/promises";
import { createRequire } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { Flashbrowse as ESMFlashbrowse } from "../packages/flashbrowse/dist/esm/index.js";

const require = createRequire(import.meta.url);

test("provides matching ESM and CommonJS entrypoints", async () => {
  const commonJs = require("../packages/flashbrowse/dist/cjs/index.js");
  assert.equal(typeof ESMFlashbrowse, "function");
  assert.equal(typeof commonJs.Flashbrowse, "function");
  assert.equal(typeof commonJs.FlashbrowseError, "function");

  if (process.platform !== "win32") {
    const client = new commonJs.Flashbrowse({ binaryPath: "/bin/echo" });
    assert.equal(await client.run(["commonjs-run"]), "commonjs-run\n");
  }
});

test("CLI shim forwards stdout and exit status", { skip: process.platform === "win32" }, () => {
  const cli = fileURLToPath(new URL("../packages/flashbrowse/dist/esm/cli.js", import.meta.url));
  const result = spawnSync(process.execPath, [cli, "cli-marker"], {
    encoding: "utf8",
    env: { ...process.env, FLASHBROWSE_BIN: "/bin/echo" },
  });
  assert.equal(result.status, 0);
  assert.equal(result.stdout, "cli-marker\n");
  assert.equal(result.stderr, "");

  const direct = spawnSync(cli, ["direct-cli-marker"], {
    encoding: "utf8",
    env: { ...process.env, FLASHBROWSE_BIN: "/bin/echo" },
  });
  assert.equal(direct.status, 0);
  assert.equal(direct.stdout, "direct-cli-marker\n");
  assert.equal(direct.stderr, "");
});

test("publishes the declaration tree the CommonJS entry point re-exports", async () => {
  // `dist/cjs/index.d.ts` re-exports from nested modules, so the whole tree has
  // to be published. A root-only copy makes every CommonJS TypeScript consumer
  // fail with TS7016 under the compiler default `skipLibCheck: false`.
  for (const relative of [
    "dist/cjs/index.d.ts",
    "dist/cjs/controllers/flashbrowse-client.d.ts",
    "dist/cjs/services/mcp-client.d.ts",
    "dist/cjs/services/session-state.d.ts",
    "dist/cjs/types/index.d.ts",
    "dist/cjs/utils/cli-args.d.ts",
    "dist/types/index.d.ts",
    "dist/esm/index.js",
  ]) {
    await access(new URL(`../packages/flashbrowse/${relative}`, import.meta.url));
  }
});
