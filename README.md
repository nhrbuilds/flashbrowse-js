# flashbrowse JavaScript packages

This repository builds the TypeScript API, CLI wrapper, and platform packages for the Rust flashbrowse executable. For installation, API examples, and runtime requirements, read the [@nhrbuilds/flashbrowse package guide](packages/flashbrowse/README.md).

## Project layout

- `packages/flashbrowse/src/controllers/` contains the public `Flashbrowse` API and maps API calls to services.
- `packages/flashbrowse/src/services/` contains process execution, native binary resolution, MCP communication, and persistent session lifecycle work.
- `packages/flashbrowse/src/types/` contains the public API and MCP type definitions.
- `packages/flashbrowse/src/utils/` contains CLI argument formatting, environment handling, platform selection, and MCP line framing.
- `packages/flashbrowse/src/cli.ts` and `packages/flashbrowse/src/index.ts` are the CLI and package entry points.
- `packages/flashbrowse-*/` contains the optional native executable packages for each supported platform.
- `scripts/` prepares and verifies native releases, packs tarballs, installs packed artifacts, and runs integration and soak checks.
- `test/` groups behavior checks by client commands, sessions, MCP transport, platform selection, exports, and release packaging.

## Development

`npm install` installs the pinned development tools. Run `npm run check` for the build, tests, and ESM/CommonJS type checks.

Before publishing, run `npm run prepare:native`, `npm run pack:all`, `npm run test:integration`, and `npm run soak -- --minutes 5`. The preparation step verifies the pinned Rust release artifacts in `scripts/native-release.json`.

See the package guide for the manual publishing sequence.
