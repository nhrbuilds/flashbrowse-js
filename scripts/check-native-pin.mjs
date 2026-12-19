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
      `The pinned native release ${tag} records no wrapper version, so it cannot be checked against ${wrapperVersion}. Re-pin it: ${pinCommand(tag, wrapperVersion)}`,
    );
  }
  if (pin.wrapperVersion !== wrapperVersion) {
    throw new Error(
      `The pinned native release ${tag} is meant for wrapper ${pin.wrapperVersion}, not for ${wrapperVersion}. Pin the native release this wrapper ships: npm run pin:native -- <native tag> --wrapper-version ${wrapperVersion}`,
    );
  }
  return true;
}

const nativeTagPattern = /^v(\d+)\.(\d+)\.(\d+)$/u;

/** Parses a `vX.Y.Z` release tag into its three numbers, or null for any other shape. */
export function parseNativeTag(tag) {
  const match = nativeTagPattern.exec(typeof tag === "string" ? tag : "");
  return match === null ? null : [Number(match[1]), Number(match[2]), Number(match[3])];
}

function compareVersions(left, right) {
  for (let index = 0; index < 3; index += 1) {
    if (left[index] !== right[index]) return left[index] < right[index] ? -1 : 1;
  }
  return 0;
}

/**
 * Builds the command that re-pins, in the form `pin:native` accepts.
 *
 * The pin script takes the release tag as published, `vX.Y.Z`, so the advice
 * this check prints has to carry the `v`. A tag it cannot read is left as a
 * placeholder rather than turned into an argument that would be refused.
 */
function pinCommand(tag, wrapperVersion = "<wrapper version>") {
  const argument = parseNativeTag(tag) === null ? "<native tag>" : tag;
  return `npm run pin:native -- ${argument} --wrapper-version ${wrapperVersion}`;
}

/**
 * Finds the newest published release in the native release channel.
 *
 * The channel's own "latest release" is a flag someone can move, and a release
 * published without moving it is invisible to a check that asks for it. Reading
 * the list and keeping the highest version cannot miss a published release, and
 * a hotfix published for an older line does not read as newer than the line
 * above it. Drafts and pre-releases are not released, so neither counts.
 */
export function newestNativeReleaseTag(releases) {
  if (!Array.isArray(releases)) {
    throw new Error(`The ${releaseRepository} release channel did not answer with a list of releases.`);
  }
  let newestTag = null;
  let newestVersion = null;
  for (const release of releases) {
    if (!release || release.draft === true || release.prerelease === true) continue;
    const version = parseNativeTag(release.tag_name);
    if (version === null) continue;
    if (newestVersion === null || compareVersions(version, newestVersion) > 0) {
      newestTag = release.tag_name;
      newestVersion = version;
    }
  }
  if (newestTag === null) {
    throw new Error(`The ${releaseRepository} release channel publishes no release tagged vX.Y.Z.`);
  }
  return newestTag;
}

/**
 * Checks the pin against the newest release the native repository publishes.
 *
 * A native release can ship with no wrapper at all, which is how the wrapper
 * once stayed four releases behind without any build failing. Nothing local can
 * see that, so this compares the pin with the release channel itself and names
 * both tags when they differ.
 */
export function checkNativeReleaseDrift(pin, newestTag) {
  const pinnedTag = typeof pin?.tag === "string" ? pin.tag : "";
  if (pinnedTag.length === 0) {
    throw new Error(`The native release pin records no tag, so it cannot be checked against the newest release ${newestTag}.`);
  }
  const pinnedVersion = parseNativeTag(pinnedTag);
  const newestVersion = parseNativeTag(newestTag);
  if (pinnedVersion !== null && newestVersion !== null && compareVersions(pinnedVersion, newestVersion) < 0) {
    throw new Error(
      `The pinned native release ${pinnedTag} is not the latest one (${newestTag}). Pin the newer release: ${pinCommand(newestTag)}`,
    );
  }
  if (pinnedVersion !== null && newestVersion !== null && compareVersions(pinnedVersion, newestVersion) > 0) {
    throw new Error(
      `The pin names ${pinnedTag}, newer than every published ${releaseRepository} release (newest: ${newestTag}). Publish that release, then pin it: ${pinCommand(pinnedTag)}`,
    );
  }
  if (pinnedTag !== newestTag) {
    throw new Error(
      `The pinned native release ${pinnedTag} is not the latest one (${newestTag}). Pin the newer release: ${pinCommand(newestTag)}`,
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

async function fetchNewestNativeTag() {
  const headers = { accept: "application/vnd.github+json", "user-agent": "flashbrowse-js-native-pin-check" };
  if (process.env.GITHUB_TOKEN) headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const response = await fetch(`https://api.github.com/repos/${releaseRepository}/releases?per_page=100`, {
    headers,
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    const remaining = response.headers.get("x-ratelimit-remaining");
    const rateLimit = remaining === null ? "" : ` (GitHub API requests remaining: ${remaining})`;
    throw new Error(`Could not read the ${releaseRepository} release channel: HTTP ${response.status}${rateLimit}.`);
  }
  return newestNativeReleaseTag(await response.json());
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
  const newestTag = latest ? await fetchNewestNativeTag() : null;
  if (newestTag !== null) checkNativeReleaseDrift(pin, newestTag);
  process.stdout.write(
    newestTag === null
      ? `The pinned native release ${pin.tag} is the one wrapper ${wrapperVersion} ships.\n`
      : `The pinned native release ${pin.tag} is the newest published ${releaseRepository} release and the one wrapper ${wrapperVersion} ships.\n`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    process.stderr.write(`check-native-pin: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
