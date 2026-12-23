import assert from "node:assert/strict";
import { access, chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Flashbrowse, FlashbrowseError } from "../packages/flashbrowse/dist/esm/index.js";
import commonJs from "../packages/flashbrowse/dist/cjs/index.js";

const isPosix = process.platform !== "win32";

test("passes command arguments without changing stdout", { skip: !isPosix }, async () => {
  const client = new Flashbrowse({ binaryPath: "/bin/echo", resourcePolicy: "agent-default" });
  const output = await client.open("https://example.com", {
    sessionId: "session one",
    userDataDir: "/tmp/chrome profile",
  });

  assert.equal(output, "--resource-policy agent-default open https://example.com --session-id session one --user-data-dir /tmp/chrome profile\n");
});

test("passes the engine, Firefox path and BiDi endpoint to the native CLI", { skip: !isPosix }, async () => {
  const client = new Flashbrowse({
    binaryPath: "/bin/echo",
    engine: "firefox",
    firefoxPath: "/opt/firefox/firefox",
  });

  const output = await client.open("https://example.com", { bidiUrl: "ws://127.0.0.1:4444" });

  assert.equal(
    output,
    "--engine firefox --firefox-path /opt/firefox/firefox open https://example.com --bidi-url ws://127.0.0.1:4444\n",
  );
});

test("passes the v1.11.0 global options to the native CLI", { skip: !isPosix }, async () => {
  const client = new Flashbrowse({
    binaryPath: "/bin/echo",
    noSandbox: false,
    allowFile: true,
    treeFormat: "compact",
  });

  assert.equal(
    await client.open("https://example.com"),
    "--no-sandbox=false --allow-file=true --tree-format compact open https://example.com\n",
  );
  assert.equal(
    await new Flashbrowse({ binaryPath: "/bin/echo", noSandbox: true }).doctor(),
    "--no-sandbox=true doctor\n",
  );
});

test("passes the link-local opt-in to the native CLI", { skip: !isPosix }, async () => {
  // The switch takes an optional boolean and only accepts the joined form, so
  // the value is always spelled out.
  assert.equal(
    await new Flashbrowse({ binaryPath: "/bin/echo", allowLinkLocal: true }).open("https://example.com"),
    "--allow-link-local=true open https://example.com\n",
  );
  assert.equal(
    await new Flashbrowse({ binaryPath: "/bin/echo", allowLinkLocal: false }).doctor(),
    "--allow-link-local=false doctor\n",
  );
});

test("passes the tree-shaping options OpenOptions now declares", { skip: !isPosix }, async () => {
  const client = new Flashbrowse({ binaryPath: "/bin/echo" });

  assert.equal(
    await client.open("https://example.com", {
      geometry: true,
      maxDepth: 4,
      target: 12,
      out: "/tmp/tree.txt",
      autoOutlineTokens: 4000,
      section: "s2",
      outline: true,
    }),
    "open https://example.com --geometry --max-depth 4 --target 12 --out /tmp/tree.txt --auto-outline-tokens 4000 --section s2 --outline\n",
  );
});

test("passes the page cursor OpenOptions now declares", { skip: !isPosix }, async () => {
  const client = new Flashbrowse({ binaryPath: "/bin/echo" });

  // A page continues a tree a budget cut, so the cursor travels with the
  // budget that produced it and never with outline, which has no pages.
  assert.equal(
    await client.open("https://example.com", { autoOutlineTokens: 2000, page: 120 }),
    "open https://example.com --auto-outline-tokens 2000 --page 120\n",
  );
  assert.equal(await client.open("https://example.com", { page: 1 }), "open https://example.com --page 1\n");
});

test("passes every dump option the native CLI declares", { skip: !isPosix }, async () => {
  const client = new Flashbrowse({ binaryPath: "/bin/echo" });

  assert.equal(
    await client.dump("https://example.com", {
      format: "axtree",
      noPrune: true,
      strict: true,
      minWords: 10,
      geometry: true,
      maxDepth: 3,
      target: 7,
      out: "tree.txt",
      outline: true,
      autoOutlineTokens: 500,
      section: "s1",
    }),
    "dump https://example.com --format axtree --min-words 10 --no-prune --strict --geometry --max-depth 3 --target 7 --out tree.txt --auto-outline-tokens 500 --section s1 --outline\n",
  );
  assert.equal(await client.dump("https://example.com"), "dump https://example.com\n");
  assert.equal(await client.dump("https://example.com", { page: 40 }), "dump https://example.com --page 40\n");
});

test("passes bench geometry and the setup Chrome variant", { skip: !isPosix }, async () => {
  const client = new Flashbrowse({ binaryPath: "/bin/echo" });

  assert.equal(await client.bench(["https://a.example", "https://b.example"], { geometry: true }), "bench https://a.example https://b.example --geometry\n");
  assert.equal(await client.bench(), "bench\n");
  assert.equal(await client.setup({ force: true, chrome: "full" }), "setup --chrome full --force\n");
  assert.equal(await client.setup(), "setup\n");
});

test("passes the tap action the native CLI accepts", { skip: !isPosix }, async () => {
  const client = new Flashbrowse({ binaryPath: "/bin/echo" });
  assert.equal(await client.act(5, { sessionId: "s1", action: "tap" }), "act 5 --session-id s1 --action tap\n");
});

test("passes the outline options act takes for its refreshed tree", { skip: !isPosix }, async () => {
  const client = new Flashbrowse({ binaryPath: "/bin/echo" });
  assert.equal(
    await client.act(5, { sessionId: "s1", outline: true, autoOutlineTokens: 800, section: "s3" }),
    "act 5 --session-id s1 --auto-outline-tokens 800 --section s3 --outline\n",
  );
  assert.equal(await client.act(5, { sessionId: "s1", action: "click" }), "act 5 --session-id s1 --action click\n");
  assert.equal(
    await client.act(5, { sessionId: "s1", autoOutlineTokens: 800, page: 240 }),
    "act 5 --session-id s1 --auto-outline-tokens 800 --page 240\n",
  );
});

test("passes the BiDi endpoint to the MCP server", { skip: !isPosix }, async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "flashbrowse-mcp-args-"));
  const executable = path.join(directory, "flashbrowse");
  const argumentFile = path.join(directory, "args.txt");
  await writeFile(executable, `#!/bin/sh
printf '%s\\n' "$@" > '${argumentFile}'
`);
  await chmod(executable, 0o755);

  try {
    const client = new Flashbrowse({ binaryPath: executable, engine: "firefox" });
    const child = await client.startMcp({ bidiUrl: "ws://127.0.0.1:4444" });
    await new Promise((resolve) => child.once("close", resolve));
    const recorded = await readFile(argumentFile, "utf8");
    assert.match(recorded, /^--engine$/mu);
    assert.match(recorded, /^firefox$/mu);
    assert.match(recorded, /^--bidi-url$/mu);
    assert.match(recorded, /^ws:\/\/127\.0\.0\.1:4444$/mu);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("preserves empty and dash-prefixed values as option payloads", { skip: !isPosix }, async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "flashbrowse-args-test-"));
  const executable = path.join(directory, "flashbrowse");
  await writeFile(executable, "#!/bin/sh\nfor value in \"$@\"; do printf '<%s>\\n' \"$value\"; done\n");
  await chmod(executable, 0o755);
  try {
    const client = new Flashbrowse({ binaryPath: executable });
    const output = await client.act(2, { sessionId: "-session", action: "fill", value: "-value" });
    assert.equal(output, "<act>\n<2>\n<--session-id=-session>\n<--action>\n<fill>\n<--value=-value>\n");
    const emptyOutput = await client.act(2, { sessionId: "-session", action: "fill", value: "" });
    assert.equal(emptyOutput, "<act>\n<2>\n<--session-id=-session>\n<--action>\n<fill>\n<--value=>\n");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("passes action payloads as one argument", { skip: !isPosix }, async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "flashbrowse-args-test-"));
  const executable = path.join(directory, "flashbrowse");
  await writeFile(executable, "#!/bin/sh\nfor value in \"$@\"; do printf '<%s>\\n' \"$value\"; done\n");
  await chmod(executable, 0o755);

  try {
    const client = new Flashbrowse({ binaryPath: executable });
    const output = await client.act(4, { sessionId: "s1", action: "fill", value: "two words" });
    assert.equal(output, "<act>\n<4>\n<--session-id>\n<s1>\n<--action>\n<fill>\n<--value>\n<two words>\n");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("returns exact stdout and surfaces nonzero exit details", { skip: !isPosix }, async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "flashbrowse-test-"));
  const executable = path.join(directory, "flashbrowse");
  await writeFile(executable, "#!/bin/sh\nprintf 'native output\\n'\nprintf 'native error\\n' >&2\nexit 17\n");
  await chmod(executable, 0o755);

  try {
    const client = new Flashbrowse({ binaryPath: executable });
    await assert.rejects(client.run(["open", "example.com"]), (error) => {
      assert.ok(error instanceof FlashbrowseError);
      assert.equal(error.exitCode, 17);
      assert.equal(error.stderr, "native error\n");
      assert.deepEqual(error.args, ["open", "example.com"]);
      return true;
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("supports caller cancellation", { skip: !isPosix }, async () => {
  const controller = new AbortController();
  const client = new Flashbrowse({ binaryPath: "/bin/sh" });
  const pending = client.run(["-c", "sleep 10"], { signal: controller.signal });
  setTimeout(() => controller.abort(), 25);
  await assert.rejects(pending, FlashbrowseError);
});

test("bounds cancellation when the child ignores SIGTERM", { skip: !isPosix }, async () => {
  const client = new Flashbrowse({ binaryPath: process.execPath });
  const startedAt = Date.now();
  await assert.rejects(client.run(["-e", "process.on('SIGTERM', () => {}); setTimeout(() => {}, 5000)"], {
    signal: AbortSignal.timeout(50),
  }), FlashbrowseError);
  assert.ok(Date.now() - startedAt < 1_000, "aborted commands should not wait for the child timeout");
});

test("resolves relative PATH entries from the effective command directory", { skip: !isPosix }, async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "flashbrowse-relative-path-"));
  const binDirectory = path.join(directory, "bin");
  const executable = path.join(binDirectory, "flashbrowse");
  await mkdir(binDirectory);
  await writeFile(executable, "#!/bin/sh\nprintf 'relative-PATH-ok\\n'\n");
  await chmod(executable, 0o755);
  try {
    const client = new Flashbrowse();
    assert.equal(await client.run([], { cwd: directory, env: { PATH: "./bin" } }), "relative-PATH-ok\n");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("rejects a child that exceeds the configured output limit", { skip: !isPosix }, async () => {
  const client = new Flashbrowse({ binaryPath: "/bin/sh" });
  await assert.rejects(client.run(["-c", "head -c 1048576 /dev/zero; sleep 10"], { maxOutputBytes: 1024 }), (error) => {
    assert.ok(error instanceof FlashbrowseError);
    assert.match(error.message, /stdout exceeded the 1024 byte output limit/u);
    return true;
  });
});

test("settles output overflow while a descendant keeps the output pipe open", { skip: !isPosix }, async () => {
  const client = new Flashbrowse({ binaryPath: "/bin/sh" });
  const startedAt = Date.now();
  await assert.rejects(client.run(["-c", "printf 'too much output'; sleep 0.6 &"], { maxOutputBytes: 1 }), /exceeded the 1 byte output limit/u);
  assert.ok(Date.now() - startedAt < 500, "output overflow should not wait for descendants to close inherited pipes");
});

test("bounds captured stderr excerpts while preserving short stderr exactly", { skip: !isPosix }, async () => {
  const client = new Flashbrowse({ binaryPath: "/bin/sh" });
  await assert.rejects(client.run(["-c", "head -c 5000 /dev/zero | tr '\\0' x >&2; exit 7"]), (error) => {
    assert.ok(error instanceof FlashbrowseError);
    assert.equal(error.exitCode, 7);
    assert.ok(error.stderr.length <= 4_000 + "[stderr excerpt truncated]\n".length);
    assert.match(error.stderr, /stderr excerpt truncated/u);
    assert.match(error.stderr, /x{100}$/u);
    return true;
  });
});

test("rejects pre-aborted calls without starting the executable", { skip: !isPosix }, async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "flashbrowse-abort-test-"));
  const marker = path.join(directory, "started");
  const executable = path.join(directory, "flashbrowse");
  await writeFile(executable, `#!/bin/sh\ntouch '${marker}'\n`);
  await chmod(executable, 0o755);
  const controller = new AbortController();
  controller.abort();
  try {
    await assert.rejects(new Flashbrowse({ binaryPath: executable }).run([], { signal: controller.signal }), FlashbrowseError);
    await assert.rejects(import("node:fs/promises").then(({ access }) => access(marker)), { code: "ENOENT" });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("does not spawn if cancellation happens during executable resolution", { skip: !isPosix }, async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "flashbrowse-abort-resolution-"));
  const marker = path.join(directory, "started");
  const executable = path.join(directory, "flashbrowse");
  await writeFile(executable, `#!/bin/sh\ntouch '${marker}'\n`);
  await chmod(executable, 0o755);
  const controller = new AbortController();
  let resolveGate;
  let startResolution;
  const gate = new Promise((resolve) => { resolveGate = resolve; });
  const resolutionStarted = new Promise((resolve) => { startResolution = resolve; });
  const client = new Flashbrowse({ binaryPath: executable });
  client.binaryResolver.resolveBinaryFor = async () => {
    startResolution();
    await gate;
    return executable;
  };
  try {
    const pending = client.run([], { signal: controller.signal });
    await resolutionStarted;
    controller.abort();
    resolveGate();
    await assert.rejects(pending, FlashbrowseError);
    await assert.rejects(import("node:fs/promises").then(({ access }) => access(marker)), { code: "ENOENT" });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("removes abort listeners after spawn errors and output overflow", { skip: !isPosix }, async () => {
  const track = () => {
    const controller = new AbortController();
    const counts = { added: 0, removed: 0 };
    const add = controller.signal.addEventListener.bind(controller.signal);
    const remove = controller.signal.removeEventListener.bind(controller.signal);
    Object.defineProperty(controller.signal, "addEventListener", {
      value(type, listener, options) {
        if (type === "abort") counts.added++;
        return add(type, listener, options);
      },
    });
    Object.defineProperty(controller.signal, "removeEventListener", {
      value(type, listener, options) {
        if (type === "abort") counts.removed++;
        return remove(type, listener, options);
      },
    });
    return { signal: controller.signal, counts };
  };

  const missing = track();
  await assert.rejects(new Flashbrowse({ binaryPath: path.join(os.tmpdir(), "missing-flashbrowse-listener-test") }).run([], { signal: missing.signal }));
  assert.deepEqual(missing.counts, { added: 1, removed: 1 });

  const overflow = track();
  await assert.rejects(new Flashbrowse({ binaryPath: "/bin/sh" }).run(["-c", "printf 123"], {
    signal: overflow.signal,
    maxOutputBytes: 1,
  }), /output limit/u);
  assert.deepEqual(overflow.counts, { added: 1, removed: 1 });
});

test("resolves relative executable overrides from the effective command directory", { skip: !isPosix }, async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "flashbrowse-relative-binary-"));
  const executable = path.join(directory, "flashbrowse");
  await writeFile(executable, "#!/bin/sh\nprintf 'relative-ok\\n'\n");
  await chmod(executable, 0o755);
  try {
    const client = new Flashbrowse();
    assert.equal(await client.run([], { cwd: directory, env: { FLASHBROWSE_BIN: "./flashbrowse" } }), "relative-ok\n");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("spawn rejects launch errors and startMcp always provides pipes", { skip: !isPosix }, async () => {
  const client = new Flashbrowse({ binaryPath: path.join(os.tmpdir(), "missing-flashbrowse-spawn") });
  await assert.rejects(client.spawn([]), FlashbrowseError);

  const echo = new Flashbrowse({ binaryPath: "/bin/echo" });
  const child = await echo.startMcp({}, { stdio: "ignore" });
  assert.ok(child.stdin);
  assert.ok(child.stdout);
  assert.ok(child.stderr);
  child.stdin.end();
  await new Promise((resolve) => child.once("close", resolve));
});

test("keeps FlashbrowseError identity between ESM and CommonJS", () => {
  const esmError = new FlashbrowseError("esm", { args: [], binaryPath: "flashbrowse" });
  const cjsError = new commonJs.FlashbrowseError("cjs", { args: [], binaryPath: "flashbrowse" });
  assert.ok(esmError instanceof commonJs.FlashbrowseError);
  assert.ok(cjsError instanceof FlashbrowseError);
});

test("directs npm package updates through npm and keeps native update checks", async () => {
  const client = new Flashbrowse({ binaryPath: "/bin/echo" });
  await assert.rejects(client.update(), /npm update @nhrbuilds\/flashbrowse/u);
  assert.equal(await client.update({ check: true }), "update --check\n");
});

test("forwards update help to the native CLI", { skip: process.platform === "win32" }, () => {
  const cli = fileURLToPath(new URL("../packages/flashbrowse/dist/esm/cli.js", import.meta.url));
  const result = spawnSync(process.execPath, [cli, "update", "--help"], {
    env: { ...process.env, FLASHBROWSE_BIN: "/bin/echo" },
    encoding: "utf8",
    windowsHide: true,
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /update --help/u);
});

test("starts MCP with piped streams", { skip: !isPosix }, async () => {
  const client = new Flashbrowse({ binaryPath: "/bin/echo" });
  const child = await client.startMcp();
  const stdout = await new Promise((resolve, reject) => {
    let output = "";
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk) => { output += chunk; });
    child.once("error", reject);
    child.once("close", (code) => code === 0 ? resolve(output) : reject(new Error(`exit ${code}`)));
  });
  assert.equal(stdout, "mcp\n");
});

test("reports a missing executable as FlashbrowseError", async () => {
  const client = new Flashbrowse({ binaryPath: path.join(os.tmpdir(), "missing-flashbrowse-executable") });
  await assert.rejects(client.run(["--version"]), (error) => {
    assert.ok(error instanceof FlashbrowseError);
    assert.equal(error.exitCode, null);
    return true;
  });
});
