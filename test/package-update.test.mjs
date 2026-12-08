import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { isPackageUpdate } from "../packages/flashbrowse/dist/esm/utils/package-update.js";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cliPath = path.join(projectRoot, "packages", "flashbrowse", "dist", "esm", "cli.js");

test("finds a self update behind every value flag", () => {
  assert.equal(isPackageUpdate(["update"]), true);
  assert.equal(isPackageUpdate(["--resource-policy", "text-only", "update"]), true);
  assert.equal(isPackageUpdate(["--engine", "firefox", "update"]), true);
  assert.equal(isPackageUpdate(["--firefox-path", "/opt/firefox/firefox", "update"]), true);
  assert.equal(isPackageUpdate(["--bidi-url", "ws://127.0.0.1:4444", "update"]), true);
  assert.equal(isPackageUpdate(["--chrome-variant", "full", "update"]), true);
  assert.equal(isPackageUpdate(["--wss-ca-file", "/tmp/ca.pem", "update"]), true);
  assert.equal(isPackageUpdate(["--engine", "firefox", "--verbose", "update"]), true);
});

test("leaves every other command alone", () => {
  assert.equal(isPackageUpdate([]), false);
  assert.equal(isPackageUpdate(["--verbose"]), false);
  assert.equal(isPackageUpdate(["open", "https://example.com"]), false);
  assert.equal(isPackageUpdate(["--engine", "firefox", "open", "https://example.com"]), false);
  assert.equal(isPackageUpdate(["--engine", "firefox", "mcp"]), false);
  assert.equal(isPackageUpdate(["doctor", "--json"]), false);
});

test("the CLI blocks a self update that hides behind an engine flag", () => {
  const result = spawnSync(process.execPath, [cliPath, "--engine", "firefox", "update"], { encoding: "utf8" });

  assert.equal(result.status, 1);
  assert.match(result.stderr, /npm update @nhrbuilds\/flashbrowse/u);
});
