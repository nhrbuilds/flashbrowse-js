import assert from "node:assert/strict";
import test from "node:test";
import { platformTargetFor } from "../packages/flashbrowse/dist/esm/utils/platform.js";

test("maps the five published platform targets", () => {
  assert.equal(platformTargetFor("linux", "x64", true)?.packageName, "@nhrbuilds/flashbrowse-linux-x64-gnu");
  assert.equal(platformTargetFor("linux", "arm64", true)?.packageName, "@nhrbuilds/flashbrowse-linux-arm64-gnu");
  assert.equal(platformTargetFor("darwin", "x64")?.packageName, "@nhrbuilds/flashbrowse-darwin-x64");
  assert.equal(platformTargetFor("darwin", "arm64")?.packageName, "@nhrbuilds/flashbrowse-darwin-arm64");
  assert.equal(platformTargetFor("win32", "x64")?.packageName, "@nhrbuilds/flashbrowse-win32-x64");
});

test("rejects unsupported architectures and Linux musl", () => {
  assert.equal(platformTargetFor("linux", "x64", false), undefined);
  assert.equal(platformTargetFor("win32", "arm64"), undefined);
  assert.equal(platformTargetFor("freebsd", "x64"), undefined);
});
