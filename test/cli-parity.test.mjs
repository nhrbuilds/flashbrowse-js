import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

// The CI legs that run this check install the packed packages instead of
// building the checkout, so the entry point comes from the installed package
// when a test root is given.
const entryPoint = process.env.FLASHBROWSE_TEST_ROOT
  ? path.join(process.env.FLASHBROWSE_TEST_ROOT, "node_modules", "@nhrbuilds", "flashbrowse", "dist/esm/index.js")
  : path.resolve(import.meta.dirname, "../packages/flashbrowse/dist/esm/index.js");
const { Flashbrowse } = await import(pathToFileURL(entryPoint).href);

// The typed API claims to reach the native CLI. That claim is only true for the
// binary it ships beside, so this gate compares the two directly. It needs a
// native executable: `FLASHBROWSE_CLI_PARITY_BIN=/path/to/flashbrowse npm test`.
const nativeBinary = process.env.FLASHBROWSE_CLI_PARITY_BIN;
const skip = process.platform === "win32"
  ? "the argv probe needs /bin/echo"
  : nativeBinary === undefined
    ? "set FLASHBROWSE_CLI_PARITY_BIN to a native flashbrowse binary"
    : false;

// `--help` and `--version` are the CLI's own interface, not the wrapper's.
const cliOnly = new Set(["--help", "--version"]);

function nativeOptions(...commands) {
  const flags = new Set();
  for (const command of commands) {
    const help = execFileSync(nativeBinary, [...(command ? [command] : []), "--help"], { encoding: "utf8" });
    for (const line of help.split("\n")) {
      // An option line starts with indentation and a dash; prose that mentions a
      // flag in a description is not an option.
      if (!/^\s{2,}--?[a-z]/u.test(line)) continue;
      for (const flag of line.match(/--[a-z][a-z-]+/gu) ?? []) {
        if (!cliOnly.has(flag)) flags.add(flag);
      }
    }
  }
  return flags;
}

const globals = {
  engine: "chrome",
  chromePath: "/x/chrome",
  firefoxPath: "/x/firefox",
  chromeVariant: "full",
  resourcePolicy: "text-only",
  stealthProfile: "windows",
  noSandbox: true,
  allowFile: true,
  allowLinkLocal: true,
  treeFormat: "compact",
  verbose: true,
  logFormat: "json",
  wssCaFile: "/x/ca.pem",
  wssInsecure: true,
};
const tree = { geometry: true, maxDepth: 2, target: 3, out: "/x/tree.txt", outline: true, autoOutlineTokens: 4_000, section: "s1" };
const calls = {
  open: (client) => Promise.all([
    client.open("https://example.com", { sessionId: "s1", cdpUrl: "ws://127.0.0.1:1", userDataDir: "/x/profile", ...tree }),
    client.open("https://example.com", { bidiUrl: "ws://127.0.0.1:2" }),
    // `--page` conflicts with `--outline`, so the cursor is measured on a call
    // of its own rather than folded into the outline fixture.
    client.open("https://example.com", { autoOutlineTokens: 2_000, page: 2 }),
  ]).then((outputs) => outputs.join("\n")),
  act: (client) => Promise.all([
    client.act(3, { sessionId: "s1", action: "tap", value: "v", outline: true, autoOutlineTokens: 4_000, section: "s1" }),
    client.act(3, { sessionId: "s1", autoOutlineTokens: 2_000, page: 2 }),
  ]).then((outputs) => outputs.join("\n")),
  dump: (client) => Promise.all([
    client.dump("https://example.com", { format: "axtree", noPrune: true, strict: true, minWords: 5, ...tree }),
    client.dump("https://example.com", { page: 2 }),
  ]).then((outputs) => outputs.join("\n")),
  bench: (client) => client.bench(["https://example.com"], { geometry: true }),
  setup: (client) => client.setup({ force: true, chrome: "full" }),
  doctor: (client) => client.doctor({ json: true }),
  stats: (client) => client.stats({ limit: 10, json: true }),
  update: (client) => client.update({ check: true }),
  close: (client) => client.close({ sessionId: "s1" }),
};

test("every native option is reachable from the typed API", { skip }, async () => {
  for (const [command, call] of Object.entries(calls)) {
    const emitted = new Set();
    // `--text-only` and `--full-render` conflict, so each is measured once.
    for (const exclusive of [{ textOnly: true }, { fullRender: true }]) {
      const output = String(await call(new Flashbrowse({ ...globals, ...exclusive, binaryPath: "/bin/echo" })));
      for (const flag of output.match(/--[a-z][a-z-]+/gu) ?? []) emitted.add(flag);
    }
    const declared = nativeOptions("", command);
    const missing = [...declared].filter((flag) => !emitted.has(flag));
    const unexpected = [...emitted].filter((flag) => !declared.has(flag));
    assert.deepEqual(missing, [], `${command} cannot reach ${missing.join(", ")}`);
    assert.deepEqual(unexpected, [], `${command} sends ${unexpected.join(", ")} which the native CLI does not declare`);
  }
});
