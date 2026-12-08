import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const nativeReleasePath = path.join(projectRoot, "scripts/native-release.json");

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
      `The pinned native release ${tag} is meant for wrapper ${pin.wrapperVersion}, not for ${wrapperVersion}. Re-pin it: npm run pin:native -- ${tag.replace(/^v/u, "")} --wrapper-version ${wrapperVersion}`,
    );
  }
  return true;
}

async function main() {
  const wrapperVersion = process.argv[2];
  if (typeof wrapperVersion !== "string" || !/^\d+\.\d+\.\d+$/u.test(wrapperVersion)) {
    throw new Error("Usage: node scripts/check-native-pin.mjs <wrapper version>");
  }
  const pin = JSON.parse(await readFile(nativeReleasePath, "utf8"));
  checkNativePin(pin, wrapperVersion);
  process.stdout.write(`The pinned native release ${pin.tag} is the one wrapper ${wrapperVersion} ships.\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    process.stderr.write(`check-native-pin: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
