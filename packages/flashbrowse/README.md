<p align="center">
  <img src="https://raw.githubusercontent.com/nhrbuilds/flashbrowse/main/assets/icon.png" alt="flashbrowse icon" width="112" height="112">
</p>

<h1 align="center">flashbrowse for Node.js</h1>

<p align="center">A typed API and CLI wrapper for the <a href="https://github.com/nhrbuilds/flashbrowse">flashbrowse browser controller</a>.</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@nhrbuilds/flashbrowse"><img src="https://img.shields.io/npm/v/@nhrbuilds/flashbrowse" alt="npm version"></a>
  <a href="https://github.com/nhrbuilds/flashbrowse-js/actions/workflows/ci.yml"><img src="https://github.com/nhrbuilds/flashbrowse-js/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI status"></a>
  <a href="https://github.com/nhrbuilds/flashbrowse-js/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue.svg" alt="Apache 2.0 license"></a>
</p>

`@nhrbuilds/flashbrowse` runs the native Rust `flashbrowse` executable from Node.js projects. It includes a typed API, a CLI, and optional platform packages with the matching executable.

- [Rust project and browser documentation](https://github.com/nhrbuilds/flashbrowse)
- [CLI and MCP usage guide](https://github.com/nhrbuilds/flashbrowse/blob/main/docs/usage.md)
- [Rust releases and native binaries](https://github.com/nhrbuilds/flashbrowse/releases)
- [Wrapper source and issues](https://github.com/nhrbuilds/flashbrowse-js)

## Requirements

These are runtime and platform requirements for **using the published npm package**, not the development setup for this repository.

- **JavaScript runtime:** Use Node.js 22 or newer, or Bun. Install [Node.js](https://nodejs.org/en/download) or [Bun](https://bun.com/docs/installation) for your operating system. The Node.js minimum applies when using Node.js.
- **Bundled executable platforms:** Linux x64 and arm64 with glibc 2.39 or newer, macOS x64 and arm64, and Windows x64. The glibc requirement applies only to Linux.
- **Browser:** Chrome or Chromium by default, or Firefox through WebDriver BiDi. Select Firefox with `--engine firefox`, point at a specific binary with `--firefox-path`, and attach to a running browser with `--bidi-url`.

The bundled Linux executables are dynamically linked to glibc. They are not fully static binaries.

## Native runtime packages

These are operating system libraries required by the bundled `flashbrowse` executable.

**Ubuntu or Debian, x64 or arm64:**

```sh
sudo apt-get update
sudo apt-get install -y libc6 libgcc-s1
getconf GNU_LIBC_VERSION
```

The reported glibc version must be 2.39 or newer. This command does not make an older Linux distribution meet that minimum. On other Linux distributions, install glibc 2.39 or newer and the package that provides `libgcc_s.so.1`. Linux musl is not supported by the bundled GNU executables.

**macOS:** The executable uses macOS system libraries. No extra system package is required.

**Windows x64:** The executable uses the Microsoft Visual C++ runtime. Install the x64 redistributable if it is missing:

```powershell
winget install --id Microsoft.VCRedist.2015+.x64 --exact
```

See Microsoft's [latest supported Visual C++ Redistributable](https://learn.microsoft.com/en-us/cpp/windows/latest-supported-vc-redist) for the official download and details.

On Linux musl, Windows arm64, or another unsupported target, install a compatible `flashbrowse` executable separately. Set `FLASHBROWSE_BIN` or pass the executable path through the API `binaryPath` option.

## Install

Install it in a Node.js project:

```sh
npm install @nhrbuilds/flashbrowse
```

The package manager selects an optional native package for supported platforms. If Chrome is not already installed, install the managed Chrome for Testing build once:

```sh
npx flashbrowse setup
```

## TypeScript and JavaScript API

```ts
import { Flashbrowse } from "@nhrbuilds/flashbrowse";

const browser = new Flashbrowse();
const sessionId = "example-session";

try {
  const tree = await browser.open("https://example.com", { sessionId });
  console.log(tree);

  const updatedTree = await browser.act(3, {
    sessionId,
    action: "click",
  });
  console.log(updatedTree);
} finally {
  await browser.close({ sessionId });
}
```

`open` and `act` return the exact text written by the native executable. Action IDs come from the latest tree. `Flashbrowse` also provides `dump`, `bench`, `setup`, `doctor`, `stats`, `update`, `run`, and `spawn` methods.

Calls accept an `AbortSignal` and process options:

```ts
const tree = await browser.open("https://example.com", {
  signal: AbortSignal.timeout(30_000),
  cwd: process.cwd(),
  maxOutputBytes: 8 * 1024 * 1024,
});
```

Failed process calls reject with `FlashbrowseError`, which exposes `exitCode`, `signal`, `stderr`, `binaryPath`, `args`, and `cause`.

```ts
import { Flashbrowse, FlashbrowseError } from "@nhrbuilds/flashbrowse";

const browser = new Flashbrowse();
try {
  console.log(await browser.open("https://example.com"));
} catch (error) {
  if (!(error instanceof FlashbrowseError)) throw error;
  console.error(error.message, error.stderr);
}
```

The package provides ESM and CommonJS entry points. For CommonJS:

```js
const { Flashbrowse } = require("@nhrbuilds/flashbrowse");
```

## Command line

Use the project-local executable with `npx`:

```sh
npx flashbrowse --help
npx flashbrowse setup
npx flashbrowse open https://example.com
```

Or install it globally:

```sh
npm install --global @nhrbuilds/flashbrowse
flashbrowse open https://example.com
```

Common commands:

```sh
flashbrowse open https://example.com --session-id docs
flashbrowse act 3 --session-id docs --action click
flashbrowse close --session-id docs
flashbrowse dump https://example.com --format markdown
flashbrowse doctor
flashbrowse stats --json
```

Use `flashbrowse <command> --help` for command options. Global options include `--chrome-path`, `--resource-policy`, `--stealth-profile`, `--allow-link-local`, `--verbose`, and `--log-format`. The complete command reference is in the [Rust usage guide](https://github.com/nhrbuilds/flashbrowse/blob/main/docs/usage.md).

## MCP

Start an MCP stdio server for a compatible client:

```sh
npx --yes @nhrbuilds/flashbrowse mcp
```

A client configuration uses this command and argument list:

```json
{
  "mcpServers": {
    "flashbrowse": {
      "command": "npx",
      "args": ["--yes", "@nhrbuilds/flashbrowse", "mcp"]
    }
  }
}
```

For repeated MCP calls in an application, reuse the initialized client:

```ts
const mcp = await browser.startMcpClient();
try {
  const result = await mcp.callTool("browser_open", {
    url: "https://example.com",
  });
  console.log(result);
} finally {
  await mcp.close();
}
```

A refused request rejects with `FlashbrowseMcpError`, whose `kind` is the stable class the server sent, such as `timeout` or `action_tree_moved`.

The managed client supports `listTools`, `callTool`, `request`, and `notify`. The Rust [MCP guide](https://github.com/nhrbuilds/flashbrowse/blob/main/docs/usage.md) documents browser tools and server options.

## Browser and executable configuration

Chrome discovery checks `chromePath` or `CHROME_PATH`, then the normal system and managed browser locations. Run `flashbrowse setup` to install the managed browser. Use `FLASHBROWSE_BIN` or `binaryPath` to select a custom native executable. Set `engine` to `firefox` with `firefoxPath` to drive Firefox through WebDriver BiDi instead.

Global API options include `engine`, `chromePath`, `firefoxPath`, `chromeVariant`, `resourcePolicy`, `stealthProfile`, `allowLinkLocal`, `verbose`, `logFormat`, `wssCaFile`, and `wssInsecure`. Per-call options include `signal`, `cwd`, `env`, and `maxOutputBytes`, and `open` and `startMcp` accept `bidiUrl` to attach to a running browser.

The wrapper does not use a shell when it starts the native executable. npm-managed releases are updated with npm:

```sh
npm update @nhrbuilds/flashbrowse
```

## License

Apache-2.0. The native executable is distributed under the same license. See the [license file](https://github.com/nhrbuilds/flashbrowse-js/blob/main/LICENSE).
