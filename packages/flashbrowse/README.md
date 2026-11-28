# flashbrowse JavaScript packages

This repository publishes `@nhrbuilds/flashbrowse`, a TypeScript API and CLI wrapper around the Rust `flashbrowse` executable. It contains one wrapper package and five optional packages with platform executables.

The GitHub repository is `nhrbuilds/flashbrowse-js`. The Rust executable and release assets remain in `nhrbuilds/flashbrowse`.

## Install

```sh
npm install @nhrbuilds/flashbrowse
npx flashbrowse setup
npx flashbrowse open https://example.com
```

The package includes the matching `flashbrowse` executable for Linux x64 and arm64 with glibc, macOS x64 and arm64, and Windows x64. The current Linux release binaries require glibc 2.39 or newer. The package does not include Chrome. Run `flashbrowse setup` once to download managed Chrome, use Chrome already installed on the machine, or set `CHROME_PATH`.

Linux musl, Windows arm64, and other targets are not bundled. They can use a separately built executable by setting `FLASHBROWSE_BIN` or the API `binaryPath` option.

## TypeScript API

```ts
import { Flashbrowse } from "@nhrbuilds/flashbrowse";

const browser = new Flashbrowse({ resourcePolicy: "agent-default" });
const tree = await browser.open("https://example.com");
process.stdout.write(tree);
```

Methods mirror the CLI: `open`, `act`, `dump`, `bench`, `setup`, `doctor`, `stats`, and `close`. They return the executable's exact stdout. A nonzero exit rejects with `FlashbrowseError`, which carries `exitCode`, `signal`, `stderr`, `binaryPath`, and the argument list. TypeScript consumers receive the Node.js declarations through the `@types/node` peer dependency.

```ts
const browser = new Flashbrowse({ chromePath: "/usr/bin/chromium" });
const tree = await browser.open("example.com", {
  sessionId: "research",
  signal: AbortSignal.timeout(30_000),
});
const updatedTree = await browser.act(3, {
  sessionId: "research",
  action: "click",
});
```

Use `run(args, options)` for any CLI command or future flags. Each captured output stream is limited to 64 MiB by default. Set `maxOutputBytes` per call to choose a different positive safe integer limit, or use `spawn()` to stream large output.

For repeated browser actions, `startMcpClient()` starts and initializes one MCP server process. Reuse it across tool calls to avoid starting a new native process for every MCP request. Browser startup, page loading, and Chrome work still contribute to request latency.

```ts
const mcp = await browser.startMcpClient();
try {
  const opened = await mcp.callTool("browser_open", { url: "https://example.com" });
  const listed = await mcp.listTools();
  process.stdout.write(`${listed.tools.length} tools available\n`);
  process.stdout.write(`${opened.content?.length ?? 0} result items\n`);
} finally {
  await mcp.close();
}
```

Use `mcp.request(method, params)` for any MCP request, `mcp.notify(method, params)` for notifications, and `mcp.callTool(name, args)` for any server tool. Request cancellation and timeouts are configurable per call. Requests are limited to 1 MiB by default, and server responses are limited to 64 MiB by default to support screenshot data. Set `maxLineBytes` and `maxResponseLineBytes` when starting the client to change these limits. The raw `startMcp(options)` method remains available when you need to manage the child process and streams yourself.

Binary selection order is API `binaryPath`, `FLASHBROWSE_BIN`, the optional platform package, then a standalone `flashbrowse` executable on `PATH`. JavaScript npm shims are skipped to prevent the wrapper from launching itself. Process arguments are passed without a shell.

Update an npm installation with `npm update @nhrbuilds/flashbrowse`. The CLI command `flashbrowse update` directs npm users to that command. `browser.update({ check: true })` and `flashbrowse update --check` check the native release channel.

The package provides ESM and CommonJS entrypoints and TypeScript declarations. Node.js 22 or newer is required.

## Local development

```sh
npm install
npm run check
```

Before packing or publishing, run the explicit native preparation step on Linux or macOS:

```sh
npm run prepare:native
npm run pack:all
npm run test:integration
npm run soak -- --minutes 5
```

Preparation reads the pinned Rust release tag, archive sizes, and SHA-256 digests from `scripts/native-release.json`. It checks those pins against GitHub release metadata, downloads all five archives, verifies each archive before extracting its executable, and stages the binaries only after every target passes validation. The release tag is independent of the npm package version so wrapper fixes can use an existing Rust release. Preparation does not run as an npm install hook.

## Manual publishing

1. Set the same version in the wrapper and all five platform manifests.
2. Run `npm run check`, `npm run prepare:native`, and `npm run pack:all` on Linux or macOS.
3. Publish the five generated platform tarballs from `artifacts/` with `npm publish <tarball> --access public`.
4. Publish the `@nhrbuilds/flashbrowse` tarball last.

The platform package and wrapper versions must match. Confirm the native release pins and every platform build before publishing.

## License

Apache-2.0. The bundled executable is distributed under the same license.
