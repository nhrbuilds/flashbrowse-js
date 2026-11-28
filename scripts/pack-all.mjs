import { mkdir } from "node:fs/promises";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const artifactDirectory = path.join(projectRoot, "artifacts");
const packageDirectories = [
  "packages/flashbrowse-linux-x64-gnu",
  "packages/flashbrowse-linux-arm64-gnu",
  "packages/flashbrowse-darwin-x64",
  "packages/flashbrowse-darwin-arm64",
  "packages/flashbrowse-win32-x64",
  "packages/flashbrowse",
];

if (process.platform === "win32") {
  throw new Error("Pack native binaries from Linux or macOS to preserve executable permissions.");
}

await mkdir(artifactDirectory, { recursive: true });
for (const packageDirectory of packageDirectories) {
  const result = spawnSync("npm", ["pack", `./${packageDirectory}`, "--pack-destination", artifactDirectory], {
    cwd: projectRoot,
    stdio: "inherit",
    windowsHide: true,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`npm pack failed for ${packageDirectory} with status ${result.status}.`);
}

process.stdout.write(`Packed ${packageDirectories.length} packages in ${artifactDirectory}.\n`);
