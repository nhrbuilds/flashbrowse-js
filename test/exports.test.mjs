import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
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
