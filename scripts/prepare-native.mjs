import { createHash } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { archiveInternals as archiveHelpers, extractNativeExecutable } from "./native-archives.mjs";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const releaseRepository = "nhrbuilds/flashbrowse";
const maxArchiveBytes = 64 * 1024 * 1024;

export function verifyChecksum(contents, expected) {
  const actual = createHash("sha256").update(contents).digest("hex");
  if (actual !== expected.toLowerCase()) {
    throw new Error(`SHA-256 mismatch. Expected ${expected.toLowerCase()}, received ${actual}.`);
  }
  return actual;
}

function verifyRelease(metadata, release) {
  if (metadata?.tag_name !== release.tag || !Array.isArray(metadata.assets)) {
    throw new Error(`GitHub release metadata did not match ${release.tag}.`);
  }

  return release.assets.map((expected) => {
    const matching = metadata.assets.filter((asset) => asset?.name === expected.name);
    if (matching.length !== 1) throw new Error(`Release ${release.tag} must contain exactly one ${expected.name}.`);
    const [asset] = matching;
    const expectedUrl = `https://github.com/${releaseRepository}/releases/download/${encodeURIComponent(release.tag)}/${encodeURIComponent(expected.name)}`;
    if (asset.state !== "uploaded" || asset.size !== expected.size || asset.digest !== `sha256:${expected.sha256}`) {
      throw new Error(`GitHub metadata for ${expected.name} does not match the pinned size and SHA-256 digest.`);
    }
    if (asset.browser_download_url !== expectedUrl) {
      throw new Error(`GitHub metadata for ${expected.name} has an unexpected download URL.`);
    }
    return { ...expected, url: expectedUrl };
  });
}

export const archiveInternals = { ...archiveHelpers, verifyRelease };

async function fetchBytes(url, maxBytes) {
  const headers = { accept: "application/vnd.github+json", "user-agent": "flashbrowse-js-native-preparation" };
  if (new URL(url).hostname === "api.github.com" && process.env.GITHUB_TOKEN) {
    headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  }
  const response = await fetch(url, {
    headers,
    signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok) {
    const remaining = response.headers.get("x-ratelimit-remaining");
    const rateLimit = remaining === null ? "" : ` (GitHub API requests remaining: ${remaining})`;
    throw new Error(`Download failed with HTTP ${response.status}${rateLimit}: ${url}`);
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

async function readPackageVersion() {
  const packagePath = path.join(projectRoot, "packages/flashbrowse/package.json");
  const packageJson = JSON.parse(await readFile(packagePath, "utf8"));
  const version = packageJson.version;
  if (typeof version !== "string" || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u.test(version)) {
    throw new Error(`Invalid package version in ${packagePath}.`);
  }
  for (const asset of JSON.parse(await readFile(path.join(projectRoot, "scripts/native-release.json"), "utf8")).assets) {
    const platformPath = path.join(projectRoot, "packages", asset.packageDirectory, "package.json");
    const platformPackage = JSON.parse(await readFile(platformPath, "utf8"));
    if (platformPackage.version !== version) {
      throw new Error(`${platformPackage.name} version ${platformPackage.version} does not match wrapper version ${version}.`);
    }
  }
  return version;
}

async function replaceBinaries(downloads, temporaryRoot) {
  const staged = [];
  for (const download of downloads) {
    const directory = path.join(projectRoot, "packages", download.packageDirectory, "bin");
    await mkdir(directory, { recursive: true });
    const temporary = path.join(temporaryRoot, `${download.packageDirectory}-${download.executable}`);
    await writeFile(temporary, download.contents, { mode: 0o755, flag: "wx" });
    await chmod(temporary, 0o755);
    staged.push({ destination: path.join(directory, download.executable), temporary, backup: `${temporary}.backup` });
  }

  const changed = [];
  try {
    for (const item of staged) {
      try {
        await stat(item.destination);
        await rename(item.destination, item.backup);
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
      changed.push(item);
      await rename(item.temporary, item.destination);
    }
  } catch (error) {
    for (const item of changed.reverse()) {
      await rm(item.destination, { force: true });
      try {
        await rename(item.backup, item.destination);
      } catch (rollbackError) {
        if (rollbackError.code !== "ENOENT") throw new Error(`Could not roll back ${item.destination}.`, { cause: rollbackError });
      }
    }
    throw error;
  }
}

export async function prepareNative() {
  if (process.platform === "win32") {
    throw new Error("Run native preparation on Linux or macOS to preserve executable permissions.");
  }

  const version = await readPackageVersion();
  const release = JSON.parse(await readFile(path.join(projectRoot, "scripts/native-release.json"), "utf8"));
  const metadataUrl = `https://api.github.com/repos/${releaseRepository}/releases/tags/${encodeURIComponent(release.tag)}`;
  const metadata = JSON.parse((await fetchBytes(metadataUrl, 2 * 1024 * 1024)).toString("utf8"));
  const verifiedAssets = verifyRelease(metadata, release);
  const downloads = [];

  for (const asset of verifiedAssets) {
    const archive = await fetchBytes(asset.url, maxArchiveBytes);
    if (archive.length !== asset.size) throw new Error(`${asset.name} has an unexpected size.`);
    verifyChecksum(archive, asset.sha256);
    const contents = extractNativeExecutable(archive, asset);
    archiveHelpers.verifyExecutable(contents, asset);
    downloads.push({ ...asset, contents });
  }

  const temporaryRoot = await mkdtemp(path.join(projectRoot, ".flashbrowse-native-"));
  try {
    await replaceBinaries(downloads, temporaryRoot);
  } finally {
    await rm(temporaryRoot, { recursive: true, force: true });
  }

  process.stdout.write(`Prepared ${downloads.length} verified native binaries from ${release.tag} for npm ${version}.\n`);
}


if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  prepareNative().catch((error) => {
    process.stderr.write(`prepare-native: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
