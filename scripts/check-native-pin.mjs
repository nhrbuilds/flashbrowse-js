import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const nativeReleasePath = path.join(projectRoot, "scripts/native-release.json");
const wrapperManifestPath = path.join(projectRoot, "packages/flashbrowse/package.json");
const releaseRepository = "nhrbuilds/flashbrowse";

const usage = "Usage: node scripts/check-native-pin.mjs [<wrapper version>] [--latest]";

/**
 * Checks that the pinned native release is the one this wrapper release ships.
 *
 * The wrapper version and the native version move on their own clocks, so the
 * mapping between them is a decision a human makes. The pin records that
 * decision, and this check refuses to let a wrapper release go out with the
 * native binary of another release.
 */
export function checkNativePin(pin, wrapperVersion) {
  const tag = typeof pin?.tag === "string" ? pin.tag : "the pinned release";
  if (typeof pin?.wrapperVersion !== "string" || pin.wrapperVersion.length === 0) {
    throw new Error(
      `The pinned native release ${tag} records no wrapper version, so it cannot be checked against ${wrapperVersion}. Re-pin it: npm run pin:native -- ${tag.replace(/^v/u, "")} --wrapper-version ${wrapperVersion}`,
    );
  }
  if (pin.wrapperVersion !== wrapperVersion) {
    throw new Error(
      `The pinned native release ${tag} is meant for wrapper ${pin.wrapperVersion}, not for ${wrapperVersion}. Pin the native release this wrapper ships: npm run pin:native -- <native tag> --wrapper-version ${wrapperVersion}`,
    );
  }
  return true;
}

/**
 * Checks the pin against the native repository's latest published release.
 *
 * A native release can ship with no wrapper at all, which is how the wrapper
 * once stayed four releases behind without any build failing. Nothing local can
 * see that, so this compares the pin with the release channel itself and names
 * both tags when they differ.
 */
export function checkNativeReleaseDrift(pin, latestTag) {
  const pinnedTag = typeof pin?.tag === "string" ? pin.tag : "";
  if (pinnedTag.length === 0) {
    throw new Error(`The native release pin records no tag, so it cannot be checked against the latest release ${latestTag}.`);
  }
  if (latestTag !== pinnedTag) {
    throw new Error(
      `The pinned native release ${pinnedTag} is not the latest one (${latestTag}). Pin the newer release: npm run pin:native -- ${String(latestTag).replace(/^v/u, "")} --wrapper-version <wrapper version>`,
    );
  }
  return true;
}

async function readWrapperVersion() {
  const manifest = JSON.parse(await readFile(wrapperManifestPath, "utf8"));
  const version = manifest.version;
  if (typeof version !== "string" || !/^\d+\.\d+\.\d+$/u.test(version)) {
    throw new Error(`Invalid wrapper version in ${wrapperManifestPath}.`);
  }
  return version;
}

async function fetchLatestNativeTag() {
  const headers = { accept: "application/vnd.github+json", "user-agent": "flashbrowse-js-native-pin-check" };
  if (process.env.GITHUB_TOKEN) headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const response = await fetch(`https://api.github.com/repos/${releaseRepository}/releases/latest`, {
    headers,
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    const remaining = response.headers.get("x-ratelimit-remaining");
    const rateLimit = remaining === null ? "" : ` (GitHub API requests remaining: ${remaining})`;
    throw new Error(`Could not read the latest ${releaseRepository} release: HTTP ${response.status}${rateLimit}.`);
  }
  const release = await response.json();
  if (typeof release?.tag_name !== "string" || release.tag_name.length === 0) {
    throw new Error(`The latest ${releaseRepository} release reports no tag.`);
  }
  return release.tag_name;
}

async function main() {
  const args = process.argv.slice(2);
  const unknown = args.filter((argument) => argument.startsWith("--") && argument !== "--latest");
  const positional = args.filter((argument) => !argument.startsWith("--"));
  if (unknown.length > 0 || positional.length > 1) throw new Error(usage);

  const latest = args.includes("--latest");
  const wrapperVersion = positional[0] ?? await readWrapperVersion();
  if (!/^\d+\.\d+\.\d+$/u.test(wrapperVersion)) throw new Error(usage);

  const pin = JSON.parse(await readFile(nativeReleasePath, "utf8"));
  checkNativePin(pin, wrapperVersion);
  if (latest) checkNativeReleaseDrift(pin, await fetchLatestNativeTag());
  process.stdout.write(
    latest
      ? `The pinned native release ${pin.tag} is the latest ${releaseRepository} release and the one wrapper ${wrapperVersion} ships.\n`
      : `The pinned native release ${pin.tag} is the one wrapper ${wrapperVersion} ships.\n`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    process.stderr.write(`check-native-pin: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
