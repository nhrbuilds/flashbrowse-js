import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { Flashbrowse } from "../packages/flashbrowse/dist/esm/index.js";
import { minimumBundledGlibcVersion, platformTargetFor, runtimeHasGlibc, supportsBundledLinuxBinary } from "../packages/flashbrowse/dist/esm/utils/platform.js";

const isPosix = process.platform !== "win32";

test("uses the optional package for the current platform", { skip: !isPosix }, async () => {
  const target = platformTargetFor(process.platform, process.arch, runtimeHasGlibc());
  if (!target) return;

  const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), "flashbrowse-resolver-test-"));
  const scopeDirectory = path.join(temporaryRoot, "node_modules/@nhrbuilds");
  const packageDirectory = path.join(scopeDirectory, "flashbrowse");
  const platformDirectory = path.join(scopeDirectory, target.packageName.split("/")[1]);
  await mkdir(platformDirectory, { recursive: true });
  await cp("packages/flashbrowse/dist", path.join(packageDirectory, "dist"), { recursive: true });
  await writeFile(path.join(packageDirectory, "package.json"), '{"type":"module"}\n');
  await writeFile(path.join(platformDirectory, "package.json"), JSON.stringify({ name: target.packageName, main: "index.cjs" }));
  await writeFile(path.join(platformDirectory, "index.cjs"), '"use strict"; exports.binaryPath = "/bin/echo";\n');

  try {
    const esm = await import(pathToFileURL(path.join(packageDirectory, "dist/esm/index.js")).href);
    const output = await new esm.Flashbrowse().run(["bundled-binary"]);
    assert.equal(output, "bundled-binary\n");
    const require = createRequire(path.join(temporaryRoot, "consumer.cjs"));
    const commonJs = require(path.join(packageDirectory, "dist/cjs/index.js"));
    const commonJsOutput = await new commonJs.Flashbrowse().run(["bundled-commonjs"]);
    assert.equal(commonJsOutput, "bundled-commonjs\n");
  } finally {
    await rm(temporaryRoot, { recursive: true, force: true });
  }
});

test("requires the bundled Linux glibc minimum", () => {
  assert.equal(supportsBundledLinuxBinary("2.38"), false);
  assert.equal(supportsBundledLinuxBinary(minimumBundledGlibcVersion), true);
  assert.equal(supportsBundledLinuxBinary("2.40"), true);
  assert.equal(supportsBundledLinuxBinary("musl"), false);
});

test("uses explicit binaryPath before FLASHBROWSE_BIN", async () => {
  const client = new Flashbrowse({
    binaryPath: process.platform === "win32" ? process.execPath : "/bin/echo",
    env: { FLASHBROWSE_BIN: path.join(os.tmpdir(), "missing-flashbrowse-executable") },
  });

  if (process.platform === "win32") return;
  assert.equal(await client.run(["explicit-path"]), "explicit-path\n");
});

test("accepts FLASHBROWSE_BIN from per-command environment", { skip: !isPosix }, async () => {
  const client = new Flashbrowse();
  assert.equal(await client.run(["env-path"], { env: { FLASHBROWSE_BIN: "/bin/echo" } }), "env-path\n");
});
