import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const packageDirectories = [
  "packages/flashbrowse",
  "packages/flashbrowse-linux-x64-gnu",
  "packages/flashbrowse-linux-arm64-gnu",
  "packages/flashbrowse-darwin-x64",
  "packages/flashbrowse-darwin-arm64",
  "packages/flashbrowse-win32-x64",
];
const nativeReleasePath = "scripts/native-release.json";
const versionSourcePath = "packages/flashbrowse/src/version.ts";
const usage = "Usage: bun run version:bump --patch|--minor|--major (or pass patch, minor, or major) [--dry-run] [--no-commit]";

function runGit(args, options = {}) {
  const result = spawnSync("git", args, {
    cwd: projectRoot,
    encoding: "utf8",
    stdio: options.inherit ? "inherit" : "pipe",
    windowsHide: true,
  });
  if (result.status !== 0) {
    if (result.error) throw result.error;
    const detail = result.stderr?.trim();
    throw new Error(detail || `git ${args[0]} failed with status ${result.status}.`);
  }
  const output = result.stdout ?? "";
  return options.raw ? output : output.trim();
}

function changedPaths(statusOutput) {
  return statusOutput
    .split("\0")
    .filter(Boolean)
    .map((entry) => entry.slice(3));
}

function parseArguments(args) {
  const switches = ["--dry-run", "--no-commit"];
  const unknownOptions = args.filter((arg) => arg.startsWith("--") && ![...switches, "--patch", "--minor", "--major"].includes(arg));
  if (unknownOptions.length > 0) throw new Error(usage);

  const dryRun = args.includes("--dry-run");
  const commit = !args.includes("--no-commit");
  const bumpFlags = args
    .filter((arg) => !switches.includes(arg))
    .filter((arg) => ["--patch", "--minor", "--major"].includes(arg))
    .map((arg) => arg.slice(2));
  const positional = args.filter((arg) => !switches.includes(arg) && !arg.startsWith("--"));
  if (bumpFlags.length + positional.length !== 1) {
    throw new Error(usage);
  }
  const bump = bumpFlags[0] ?? positional[0];
  if (!["patch", "minor", "major"].includes(bump)) throw new Error(usage);
  return { bump, dryRun, commit };
}

function bumpVersion(version, bump) {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/u.exec(version);
  if (!match) throw new Error(`Expected a stable SemVer version, received ${version}.`);

  let [major, minor, patch] = match.slice(1).map(Number);
  if (![major, minor, patch].every(Number.isSafeInteger)) {
    throw new Error(`Version components exceed the safe integer range: ${version}.`);
  }

  if (bump === "major") {
    major += 1;
    minor = 0;
    patch = 0;
  } else if (bump === "minor") {
    minor += 1;
    patch = 0;
  } else {
    patch += 1;
  }

  if (![major, minor, patch].every(Number.isSafeInteger)) {
    throw new Error(`The ${bump} bump exceeds the safe integer range.`);
  }
  return `${major}.${minor}.${patch}`;
}

async function readPackages() {
  const packages = [];
  for (const directory of packageDirectories) {
    const manifestPath = path.join(projectRoot, directory, "package.json");
    const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
    if (typeof manifest.name !== "string" || !manifest.name.startsWith("@nhrbuilds/")) {
      throw new Error(`Expected a public @nhrbuilds package in ${manifestPath}.`);
    }
    packages.push({ directory, manifestPath, manifest });
  }

  const versions = new Set(packages.map(({ manifest }) => manifest.version));
  if (versions.size !== 1) {
    throw new Error("The wrapper and platform packages must have the same current version.");
  }
  const version = packages[0].manifest.version;
  const versionSource = await readFile(path.join(projectRoot, versionSourcePath), "utf8");
  if (!versionSource.includes(`flashbrowseClientVersion = "${version}"`)) {
    throw new Error(`MCP client version source must match package version ${version}.`);
  }
  const optionalDependencies = packages[0].manifest.optionalDependencies;
  for (const { manifest } of packages.slice(1)) {
    if (optionalDependencies?.[manifest.name] !== version) {
      throw new Error(`Wrapper optional dependency ${manifest.name} must match version ${version}.`);
    }
  }
  return { packages, version };
}

async function main() {
  const { bump, dryRun, commit } = parseArguments(process.argv.slice(2));
  const gitRoot = runGit(["rev-parse", "--show-toplevel"]);
  if (path.resolve(gitRoot) !== projectRoot) {
    throw new Error("Run this command from the flashbrowse-js repository.");
  }

  // `--no-commit` leaves the version edits in the working tree for review, so
  // the tree is expected to hold the release work already.
  if (!dryRun && commit) {
    const status = runGit(["status", "--porcelain=v1", "-z"], { raw: true });
    const allowedChanges = new Set([
      nativeReleasePath,
      versionSourcePath,
      ...packageDirectories.map((directory) => `${directory}/package.json`),
    ]);
    const unexpectedChanges = changedPaths(status).filter((file) => !allowedChanges.has(file));
    if (unexpectedChanges.length > 0) {
      throw new Error(`Commit or discard unrelated changes first: ${unexpectedChanges.join(", ")}.`);
    }
    runGit(["symbolic-ref", "--quiet", "HEAD"]);
    runGit(["var", "GIT_COMMITTER_IDENT"]);
  }

  const { packages, version } = await readPackages();
  const nextVersion = bumpVersion(version, bump);
  const tag = `v${nextVersion}`;
  if (runGit(["tag", "--list", tag]) === tag) throw new Error(`Git tag ${tag} already exists.`);

  if (dryRun) {
    process.stdout.write(`Would bump ${packages.length} packages from ${version} to ${nextVersion}, commit the changes, and create tag ${tag}.\n`);
    return;
  }

  await writeFile(
    path.join(projectRoot, versionSourcePath),
    `export const flashbrowseClientVersion = "${nextVersion}";\n`,
  );

  for (const item of packages) {
    item.manifest.version = nextVersion;
    if (item.directory === "packages/flashbrowse") {
      for (const platformPackage of packages.slice(1)) {
        item.manifest.optionalDependencies[platformPackage.manifest.name] = nextVersion;
      }
    }
    await writeFile(item.manifestPath, `${JSON.stringify(item.manifest, null, 2)}\n`);
  }

  if (!commit) {
    process.stdout.write(`Updated ${packages.length} packages to ${nextVersion} in the working tree.\n`);
    process.stdout.write(`Nothing was committed or tagged; the release commit and tag ${tag} are left to the release step.\n`);
    return;
  }

  const changedFiles = changedPaths(runGit(["status", "--porcelain=v1", "-z"], { raw: true }));
  runGit(["add", "--", ...changedFiles]);
  runGit(["commit", "-m", `Prepare release ${tag}`], { inherit: true });
  runGit(["tag", "-a", tag, "-m", `flashbrowse-js ${tag}`]);
  process.stdout.write(`Updated ${packages.length} packages to ${nextVersion} and created local commit and tag ${tag}.\n`);
  process.stdout.write("The commit and tag have not been pushed, and the packages have not been published.\n");
}

main().catch((error) => {
  process.stderr.write(`version:bump: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
