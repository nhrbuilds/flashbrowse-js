import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Flashbrowse } from "../packages/flashbrowse/dist/esm/index.js";

test("does not invoke a JavaScript npm shim as the native PATH fallback", { skip: process.platform === "win32" }, async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "flashbrowse-path-shim-"));
  await writeFile(path.join(directory, "flashbrowse"), "#!/usr/bin/env node\nprocess.exit(99);\n", { mode: 0o755 });
  try {
    await assert.rejects(new Flashbrowse().run(["fallback-check"], { env: { PATH: directory } }), (error) => {
      assert.match(error.message, /npm JavaScript shim/u);
      assert.notEqual(error.exitCode, 99);
      return true;
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("skips directories and non-executable files while looking for a native PATH executable", { skip: process.platform === "win32" }, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "flashbrowse-path-directory-"));
  const first = path.join(root, "first");
  const second = path.join(root, "second");
  await mkdir(path.join(first, "flashbrowse"), { recursive: true });
  await mkdir(path.join(root, "non-executable"));
  await mkdir(second);
  await writeFile(path.join(root, "non-executable", "flashbrowse"), "not executable\n", { mode: 0o644 });
  const executable = path.join(second, "flashbrowse");
  await writeFile(executable, "#!/bin/sh\nprintf 'path-fallback-ok\\n'\n");
  await chmod(executable, 0o755);
  try {
    const client = new Flashbrowse();
    assert.equal(await client.run([], { env: { PATH: [first, path.join(root, "non-executable"), second].join(path.delimiter) } }), "path-fallback-ok\n");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
