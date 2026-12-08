import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { archiveInternals, extractNativeExecutable } from "./native-archives.mjs";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const releaseRepository = "nhrbuilds/flashbrowse";
const nativeReleasePath = path.join(projectRoot, "scripts/native-release.json");
const maxArchiveBytes = 64 * 1024 * 1024;

/**
 * The release assets the wrapper ships, and the platform package each one
 * fills. The names match the archives the native release workflow uploads.
 */
export const expectedAssets = [
  { name: "flashbrowse-linux-x86_64.tar.gz", packageDirectory: "flashbrowse-linux-x64-gnu", executable: "flashbrowse" },
  { name: "flashbrowse-linux-aarch64.tar.gz", packageDirectory: "flashbrowse-linux-arm64-gnu", executable: "flashbrowse" },
  { name: "flashbrowse-macos-x86_64.tar.gz", packageDirectory: "flashbrowse-darwin-x64", executable: "flashbrowse" },
  { name: "flashbrowse-macos-aarch64.tar.gz", packageDirectory: "flashbrowse-darwin-arm64", executable: "flashbrowse" },
  { name: "flashbrowse-windows-x86_64.zip", packageDirectory: "flashbrowse-win32-x64", executable: "flashbrowse.exe" },
];

const usage = "Usage: node scripts/pin-native-release.mjs v1.8.0 [--wrapper-version 1.4.0] [--dry-run]";

/**
 * Reads the wrapper version the pin is written for. The pin records it, so a
 * wrapper release can never ship a native binary of another release by
 * accident.
 */
async function currentWrapperVersion() {
  const manifest = JSON.parse(await readFile(path.join(projectRoot, "packages/flashbrowse/package.json"), "utf8"));
  if (typeof manifest.version !== "string") throw new Error("The wrapper package.json carries no version.");
  return manifest.version;
}

export function parseArguments(args) {
  const known = ["--dry-run", "--wrapper-version"];
  const unknownOptions = args.filter((arg) => arg.startsWith("--") && !known.includes(arg));
  if (unknownOptions.length > 0) throw new Error(usage);
  const positional = args.filter((arg, index) => {
    if (arg.startsWith("--")) return false;
    // The value of --wrapper-version belongs to the option, so it is not a
    // positional argument.
    return args[index - 1] !== "--wrapper-version";
  });
  if (positional.length !== 1) throw new Error(usage);
  if (!/^v\d+\.\d+\.\d+$/u.test(positional[0])) throw new Error(`Expected a release tag such as v1.8.0, received ${positional[0]}.`);
  let wrapperVersion;
  const wrapperIndex = args.indexOf("--wrapper-version");
  if (wrapperIndex !== -1) {
    wrapperVersion = args[wrapperIndex + 1];
    if (typeof wrapperVersion !== "string" || !/^\d+\.\d+\.\d+$/u.test(wrapperVersion)) {
      throw new Error(`Expected a stable wrapper version such as 1.4.0, received ${wrapperVersion}.`);
    }
  }
  return { tag: positional[0], wrapperVersion, dryRun: args.includes("--dry-run") };
}

async function fetchBytes(url, maxBytes) {
  const headers = { accept: "application/vnd.github+json", "user-agent": "flashbrowse-js-native-pinning" };
  if (new URL(url).hostname === "api.github.com" && process.env.GITHUB_TOKEN) {
    headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  }
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(120_000) });
  if (!response.ok) {
    const remaining = response.headers.get("x-ratelimit-remaining");
    const rateLimit = remaining === null ? "" : ` (GitHub API requests remaining: ${remaining})`;
    const tokenHint = response.status === 403 && remaining === "0"
      ? ". The anonymous GitHub API limit is spent: set GITHUB_TOKEN to pin with an authenticated request"
      : "";
    throw new Error(`Download failed with HTTP ${response.status}${rateLimit}: ${url}${tokenHint}`);
  }
  if (!response.body) throw new Error(`Download returned an empty body: ${url}`);

  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    const buffer = Buffer.from(chunk);
    size += buffer.length;
    if (size > maxBytes) throw new Error(`Download exceeded the ${maxBytes} byte safety limit: ${url}`);
    chunks.push(buffer);
  }
  return Buffer.concat(chunks, size);
}

function sha256(contents) {
  return createHash("sha256").update(contents).digest("hex");
}

/**
 * Builds the pinned release from the published GitHub release. The archive
 * digest comes from the release metadata, and the binary digest comes from the
 * executable inside the archive, so the pin matches what npm ships.
 */
export async function pinNativeRelease(tag, options = {}) {
  const fetchImpl = options.fetchImpl ?? fetchBytes;
  const metadataUrl = `https://api.github.com/repos/${releaseRepository}/releases/tags/${encodeURIComponent(tag)}`;
  const metadata = JSON.parse((await fetchImpl(metadataUrl, 2 * 1024 * 1024)).toString("utf8"));
  if (metadata?.tag_name !== tag || !Array.isArray(metadata.assets)) {
    throw new Error(`GitHub release metadata did not match ${tag}. The release must be published first.`);
  }

  const assets = [];
  for (const expected of expectedAssets) {
    const matching = metadata.assets.filter((asset) => asset?.name === expected.name);
    if (matching.length !== 1) {
      throw new Error(`Release ${tag} must contain exactly one ${expected.name}. Found ${matching.length}.`);
    }
    const [asset] = matching;
    if (asset.state !== "uploaded") throw new Error(`Release asset ${expected.name} is not uploaded yet.`);
    if (typeof asset.digest !== "string" || !asset.digest.startsWith("sha256:")) {
      throw new Error(`Release asset ${expected.name} has no published SHA-256 digest. Publish the release with digests first.`);
    }
    const archive = await fetchImpl(asset.browser_download_url, maxArchiveBytes);
    if (archive.length !== asset.size) {
      throw new Error(`${expected.name} has an unexpected size: ${archive.length} instead of ${asset.size}.`);
    }
    const archiveSha256 = sha256(archive);
    if (archiveSha256 !== asset.digest.slice("sha256:".length)) {
      throw new Error(`${expected.name} does not match the published digest.`);
    }
    const binary = extractNativeExecutable(archive, expected);
    archiveInternals.verifyExecutable(binary, expected);
    assets.push({
      name: expected.name,
      packageDirectory: expected.packageDirectory,
      executable: expected.executable,
      size: archive.length,
      sha256: archiveSha256,
      binarySha256: sha256(binary),
    });
  }

  const wrapperVersion = options.wrapperVersion;
  if (wrapperVersion !== undefined && !/^\d+\.\d+\.\d+$/u.test(wrapperVersion)) {
    throw new Error(`Expected a stable wrapper version such as 1.4.0, received ${wrapperVersion}.`);
  }
  return { tag, wrapperVersion, assets };
}

async function main() {
  const { tag, wrapperVersion, dryRun } = parseArguments(process.argv.slice(2));
  const pinned = await pinNativeRelease(tag, { wrapperVersion: wrapperVersion ?? (await currentWrapperVersion()) });
  const serialized = `${JSON.stringify(pinned, null, 2)}\n`;
  if (dryRun) {
    process.stdout.write(serialized);
    return;
  }
  await writeFile(nativeReleasePath, serialized);
  process.stdout.write(`Pinned ${pinned.assets.length} release assets from ${tag} in scripts/native-release.json.\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    process.stderr.write(`pin-native-release: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
