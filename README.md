<p align="center">
  <img src="https://raw.githubusercontent.com/nhrbuilds/flashbrowse/main/assets/icon.png" alt="flashbrowse icon" width="112" height="112">
</p>

<h1 align="center">flashbrowse for Node.js</h1>

<p align="center">A typed JavaScript API and command line tool for the <a href="https://github.com/nhrbuilds/flashbrowse">flashbrowse browser controller</a>.</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@nhrbuilds/flashbrowse"><img src="https://img.shields.io/npm/v/@nhrbuilds/flashbrowse" alt="npm version"></a>
  <a href="https://github.com/nhrbuilds/flashbrowse-js/actions/workflows/ci.yml"><img src="https://github.com/nhrbuilds/flashbrowse-js/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI status"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue.svg" alt="Apache 2.0 license"></a>
</p>

The `@nhrbuilds/flashbrowse` package wraps the native `flashbrowse` executable. Use it from TypeScript or JavaScript projects, run the executable as a CLI, or connect it to an MCP client. The Rust project owns the browser controller, native releases, and full browser feature documentation.

## Project links

- [flashbrowse Rust project](https://github.com/nhrbuilds/flashbrowse)
- [Rust usage guide](https://github.com/nhrbuilds/flashbrowse/blob/main/docs/usage.md)
- [Rust release notes](https://github.com/nhrbuilds/flashbrowse/blob/main/CHANGELOG.md)
- [Native releases and binary assets](https://github.com/nhrbuilds/flashbrowse/releases)
- [Wrapper changelog](CHANGELOG.md)
- [flashbrowse-js issues](https://github.com/nhrbuilds/flashbrowse-js/issues)

## What it provides

- Typed `Flashbrowse` methods for the native CLI, including `open`, `act`, `dump`, `bench`, `setup`, `doctor`, `stats`, and `close`.
- ESM and CommonJS entry points with TypeScript declarations.
- A `flashbrowse` executable available through npm, plus optional native packages for supported operating systems.
- A managed MCP client that starts one native process and reuses it across requests.
- Native release downloads checked against pinned archive sizes and SHA-256 digests during package preparation.

The JavaScript package does not contain Chrome. Use a compatible Chrome installation or install the managed Chrome for Testing build with `flashbrowse setup`.

## Requirements and platform support

These are runtime requirements for **using the published npm package**, not the development setup for this repository.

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

## Install in a project

Install the package as a dependency:

```sh
npm install @nhrbuilds/flashbrowse
```

The package manager installs the matching optional executable package for supported platforms. Install Chrome once if there is no suitable browser on the machine:

```sh
npx flashbrowse setup
```

### TypeScript API

```ts
import { Flashbrowse } from "@nhrbuilds/flashbrowse";

const browser = new Flashbrowse();
const tree = await browser.open("https://example.com", {
  sessionId: "example-session",
  signal: AbortSignal.timeout(30_000),
});

console.log(tree);
await browser.close({ sessionId: "example-session" });
```

`open` returns the native CLI's stdout as a string. The action IDs in that tree can be passed to `act`:

```ts
const nextTree = await browser.act(3, {
  sessionId: "example-session",
  action: "click",
});
```

Use `FlashbrowseError` to inspect a failed process call:

```ts
import { Flashbrowse, FlashbrowseError } from "@nhrbuilds/flashbrowse";

const browser = new Flashbrowse();

try {
  const tree = await browser.open("https://example.com");
  console.log(tree);
} catch (error) {
  if (error instanceof FlashbrowseError) {
    console.error(error.message);
    console.error(error.stderr);
    console.error(error.exitCode);
  } else {
    throw error;
  }
}
```

`FlashbrowseError` also exposes the signal, executable path, argument list, and original cause. Calls accept `AbortSignal` and per-call environment, working directory, and output size options.

The package also exports `startMcpClient()` through `Flashbrowse`. It starts and initializes one MCP server process for reuse:

```ts
import { Flashbrowse } from "@nhrbuilds/flashbrowse";

const browser = new Flashbrowse();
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

`callTool` resolves for a tool failure too: the server reports one as a successful response carrying `isError: true`, which is what MCP specifies. Check `result.isError` before reading `result.content`.

A request the server refuses rejects with `FlashbrowseMcpError`, and `error.kind` is the stable class the server put in `error.data.kind`, such as `timeout`, `browser_unreachable`, `action_not_found` or `action_tree_moved`. Branch on the class rather than the message: a new class is additive, so handle a name the code does not know.

A tree-shaped tool call (`browser_open`, `browser_act`, `browser_snapshot` and the other tree-returning tools) takes `auto_outline_tokens` and `page` as arguments, and appends a JSON report after the tree. `readTreeSnapshotReport` returns that report as a typed `TreeSnapshotReport`: `truncated_by` names the rung a budget stopped on (`compact`, `lean`, `paged` or `outline`, or `null` when the tree fit as asked) and `next_page` is the line to pass back as `page`:

```ts
import { Flashbrowse, readTreeSnapshotReport } from "@nhrbuilds/flashbrowse";

const browser = new Flashbrowse();
const mcp = await browser.startMcpClient();

try {
  let result = await mcp.callTool("browser_open", {
    url: "https://example.com",
    auto_outline_tokens: 2_000,
  });
  let report = readTreeSnapshotReport(result);

  while (report?.next_page != null) {
    result = await mcp.callTool("browser_open", {
      url: "https://example.com",
      auto_outline_tokens: 2_000,
      page: report.next_page,
    });
    console.log(result.content);
    report = readTreeSnapshotReport(result);
  }
} finally {
  await mcp.close();
}
```

The wrapper ships a pinned native release, so updating the Rust binary requires publishing a matching JS package version. Version `1.14.0` bundles flashbrowse `v1.14.0`. `--tree-format compact` is an opt-in role-coded grammar, `--target` renders one action ID and its descendants instead of the page, and `--out` writes a tree to a file and answers with one summary line; `open` and `dump` take all of them as `treeFormat`, `target` and `out`. `--auto-outline-tokens` is the opt-in context budget: it returns the whole lossless tree when that fits, and otherwise the largest payload that does, moving through a ladder (the compact grammar, then that grammar without optional annotations, then one page of whole subtrees with a cursor, then an outline of section handles) and naming the rung it stopped on in `truncated_by`. A page ends with a `page=<line>` cursor, which the `--page` option continues. `--outline` asks for the structural outline itself, and `--section` reads one handle from it. See the [wrapper changelog](CHANGELOG.md) for the 1.14.0 changes and the [native changelog](https://github.com/nhrbuilds/flashbrowse/blob/main/CHANGELOG.md) for the controller itself. This example opens a page, exports it to PDF, and closes the MCP process:

```ts
import { Flashbrowse } from "@nhrbuilds/flashbrowse";

const browser = new Flashbrowse();
const mcp = await browser.startMcpClient();

try {
  await mcp.callTool("browser_open", {
    url: "https://example.com",
  });

  const pdf = await mcp.callTool("browser_pdf", {
    name: "monthly-report",
    paper_width: 8.27,
    paper_height: 11.69,
    margin_top: 0.25,
    margin_right: 0.25,
    margin_bottom: 0.25,
    margin_left: 0.25,
    prefer_css_page_size: false,
    prepare_lazy_content: true,
    timeout_ms: 8_000,
  });
  console.log(pdf);
} finally {
  await mcp.close();
}
```

`browser_pdf` returns the saved PDF path and byte count. See the [Rust usage guide](https://github.com/nhrbuilds/flashbrowse/blob/main/docs/usage.md) for all browser tools and options.

## Use the CLI

Use the CLI from an installed project:

```sh
npx flashbrowse --help
npx flashbrowse setup
npx flashbrowse open https://example.com
```

Install globally if you want `flashbrowse` on your shell path:

```sh
npm install --global @nhrbuilds/flashbrowse
flashbrowse setup
flashbrowse open https://example.com
```

Common commands:

| Command | Purpose |
| --- | --- |
| `flashbrowse open <url>` | Open a page and print its action tree |
| `flashbrowse open <url> --session-id research` | Keep a browser session for later actions |
| `flashbrowse open <url> --auto-outline-tokens 2000 --page 1241` | Continue a tree a token budget paged |
| `flashbrowse act <id> --session-id research --action click` | Act on an ID from the current tree |
| `flashbrowse close --session-id research` | Close a persistent session |
| `flashbrowse dump <url> --format markdown` | Extract page content in a selected format |
| `flashbrowse bench <url>` | Measure browser operation latency and output size |
| `flashbrowse mcp` | Start the MCP server over standard input and output |
| `flashbrowse doctor` | Check browser and runtime setup |
| `flashbrowse stats --json` | Print operation metrics as JSON |

The CLI accepts global options such as `--engine`, `--chrome-path`, `--firefox-path`, `--chrome-variant`, `--resource-policy`, `--text-only`, `--full-render`, `--stealth-profile`, `--tree-format`, `--no-sandbox`, `--allow-file`, `--allow-link-local`, `--wss-ca-file`, `--wss-insecure`, `--verbose`, and `--log-format`. Run `flashbrowse <command> --help` for command options. The full command guide is in the [Rust usage documentation](https://github.com/nhrbuilds/flashbrowse/blob/main/docs/usage.md).

### MCP client configuration

MCP clients that launch stdio servers can run the package CLI with:

```sh
npx --yes @nhrbuilds/flashbrowse mcp
```

For example, a client configuration can use this command and argument list:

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

See the Rust project's [MCP setup guide](https://github.com/nhrbuilds/flashbrowse/blob/main/docs/usage.md) for client-specific setup and server options.

## Performance

These numbers were recorded on the native `v1.11.0` binary, on a Linux machine
with one browser session at a time; `1.14.0` bundles `v1.14.0`. The
[benchmark report](https://github.com/nhrbuilds/flashbrowse/blob/main/docs/benchmarks.md)
carries the same runs with their methods and conditions.

| Measurement | Result |
| --- | --- |
| Tree cost over 34 fixture pages, `cl100k_base` | 10,820 tokens, against 11,163 on `v1.8.2`; `o200k_base` 10,814 against 11,157 |
| The same pages with `--tree-format compact` | 9,336 tokens, 13.7 percent under the default grammar |
| Chrome, 30 minute sequential soak | 16,480 tool calls at 9.15 calls/s, p50 3 ms, p95 1,360 ms, 0 errors |
| Firefox, 30 minute sequential soak | 12,300 tool calls at 6.83 calls/s, p50 2 ms, p95 1,407 ms, 0 errors |
| Dedupe sweeps, 14 fixture pages, 19 public pages, 5 stress pages | 0 defects on both engines |
| Recorded fixture trees | 59 pages, both grammars, both engines |

The token rows count the tree one `dump --format fidelity` call produces for
each fixture page, tokenized with real tokenizers, one page at a time. The soak
rows are the native `v18` suite on Chrome 159.0.8154.58 and Firefox 162.0. A
sweep page whose content changed between its two renders is reported as
unstable, not as a defect, which is why some pages of a sweep are skipped.

## Configuration

The wrapper selects an executable in this order:

1. `binaryPath` in `new Flashbrowse({ binaryPath })`.
2. The `FLASHBROWSE_BIN` environment variable.
3. The optional executable package for the current platform.
4. A standalone `flashbrowse` executable on `PATH`.

Set `chromePath` in the API or `CHROME_PATH` in the environment when Chrome is installed outside the usual locations, or set `engine` and `firefoxPath` to drive Firefox instead. Global API options include `engine`, `chromePath`, `firefoxPath`, `chromeVariant`, `resourcePolicy`, `stealthProfile`, `noSandbox`, `allowFile`, `allowLinkLocal`, `treeFormat`, `verbose`, `logFormat`, `wssCaFile`, and `wssInsecure`. Per-call options include `signal`, `cwd`, `env`, and `maxOutputBytes`, and `open` and `startMcp` accept `bidiUrl` to attach to a running browser.

A link-local or cloud metadata address is refused by default, because the instance metadata service answers one with the machine's credentials; `allowLinkLocal` (`--allow-link-local`) is the explicit opt-in, and RFC1918 addresses and `localhost` stay reachable.

`open` and `dump` also take the options that shape the tree they render: `geometry`, `maxDepth`, `target`, `out`, `outline`, `autoOutlineTokens`, `section`, and `page`. `act` takes the four budget options, because it returns a refreshed tree too: `outline`, `autoOutlineTokens`, `section`, and `page`. `dump` adds `strict` and `minWords`, `bench` takes `geometry`, and `setup` takes `chrome`. Every one of them maps to the CLI flag of the same name, so `open(url, { outline: true })` runs `flashbrowse open <url> --outline`.

A persistent session id is refused only while the browser that recorded it is still that browser. A record whose browser is gone, such as one left behind by a killed process, is discarded the way the native `open` discards it, so the id is usable again without deleting files from the cache directory.

Update npm-managed binaries through npm:

```sh
npm update @nhrbuilds/flashbrowse
```

`flashbrowse update --check` checks the native Rust release channel. Update the npm package with npm itself.

## Development

Clone this repository and install the pinned development tools:

```sh
git clone https://github.com/nhrbuilds/flashbrowse-js.git
cd flashbrowse-js
npm ci
npm run check
```

To prepare and test the native npm packages on Linux or macOS:

```sh
npm run prepare:native
npm run pack:all
npm run test:integration
npm run soak -- --minutes 5
```

`prepare:native` reads the release tag, archive sizes, and SHA-256 digests from [`scripts/native-release.json`](scripts/native-release.json). It verifies the GitHub release metadata and each archive before staging binaries. Native preparation is explicit and does not run as an install hook. An archive may carry extra files beside the executable, such as a published `SHA256SUMS` or a `LICENSE`; a missing required file is still refused by name.

`npm run check` runs the unit tests, the ESM and CommonJS consumer type gates with `skipLibCheck: false`, and `check:native-pin`, which refuses a wrapper version pinned to another release. `npm run check:native-pin -- --latest` also compares the pin with the newest published native release, and CI runs that comparison on every push to `main` and once a day, so a native release that ships with no matching wrapper fails the build instead of waiting to be noticed.

`npm run check:cli-parity` with `FLASHBROWSE_CLI_PARITY_BIN=/path/to/flashbrowse` reads that executable's own `--help` and fails when an option it declares is not reachable from the typed API, or when the wrapper sends an option it does not declare. Every `native-integration` CI leg runs it against the binary it just installed.

To pin a newer native release, write the pin from the published GitHub release:

```sh
npm run pin:native -- v1.14.0 --wrapper-version 1.14.0
```

The command reads the release metadata, checks every archive against the digest the release publishes, extracts the executable and records its digest too. The pin names the wrapper version it belongs to, and `npm run publish:all` refuses to publish a wrapper version against the native release of another one. Re-pin before every release that ships a newer native binary.

To prepare, pack, and publish all six public npm packages in the correct order, log in to npm and run:

```sh
npm login --registry https://registry.npmjs.org
npm run publish:all
```

The script publishes platform packages before the wrapper and skips package versions that are already on npm. It requires Bash and should be run from Linux or macOS. The repository root package is a private development harness. Publish packages through this script instead of running `npm publish` from the repository root.

To bump the version of all six public packages and create a local release commit and annotated Git tag, run one of:

```sh
bun run version:bump --patch
bun run version:bump --minor
bun run version:bump --major
```

The command reads the current version from the wrapper package, applies the requested SemVer bump to the wrapper and all five platform packages, updates the wrapper's optional platform dependency pins, commits the release files, and creates a matching `vX.Y.Z` tag. npm users can run the equivalent command as `npm run version:bump -- patch`. It accepts changes to `scripts/native-release.json` so a new verified Rust release pin can be included in the same release commit. Commit or discard other changes first. Use `bun run version:bump --patch --dry-run` to preview the next version without changing files, or add `--no-commit` to write the version edits and leave them in the working tree for review. When the wrapper version has to equal the native version and no bump flag expresses the jump, set it directly in the six package manifests, `packages/flashbrowse/src/version.ts`, and the pin's `wrapperVersion`, and make that the last commit of the release. The command does not push the commit or tag, update the pinned Rust release, or publish to npm. Update `scripts/native-release.json` first when publishing a newer native release, then run the version command, checks, and publish command.

### Release order

The pin is a decision a human makes, so the order below is what keeps the wrapper version, the pin, and the Git tag in step. Run the steps from the repository root.

1. Wait for the native release and its GitHub assets to be published, then write the pin: `npm run pin:native -- v1.14.0 --wrapper-version 1.14.0`. The pin records the wrapper version it belongs to, and it reads the published release metadata and archives. Then `npm run prepare:native` fetches the pinned archives again, checks each against the pinned size and digests, and stages the binaries.
2. Bump the version last: `bun run version:bump --patch`. It accepts the pin change as a release file, so the pin and the version bump land in one commit, and it creates the annotated `vX.Y.Z` tag on that commit. That mode commits only the release files and refuses any other change, so a release that also edits `CHANGELOG.md` or `README.md` runs `bun run version:bump --patch --no-commit`, commits those files with the release, and creates the tag on that commit.
3. Check before pushing: `npm run check` and `npm run check:native-pin -- --latest`.
4. Push the commit and the tag: `git push origin main` then `git push origin vX.Y.Z`. `version:bump` pushes nothing, and the tag is what identifies the release commit later, so push both in the same pass.
5. Publish to npm: `npm run publish:all`.

Every wrapper release is therefore one commit tagged `vX.Y.Z` whose `scripts/native-release.json` names the native tag it ships. CI repeats step 3 on every push to `main` and once a day, so a pin left behind by a newer native release fails the build.

The source is organized into controllers, services, types, and utilities under [`packages/flashbrowse/src`](packages/flashbrowse/src). The platform packages and release scripts live alongside the wrapper package.

## License

The wrapper and bundled native executable are distributed under the [Apache License 2.0](LICENSE).
