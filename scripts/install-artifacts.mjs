import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const artifactDirectory = process.env.FLASHBROWSE_TARBALL_DIR;
const testRoot = process.env.FLASHBROWSE_TEST_ROOT;
const platformPackage = process.env.FLASHBROWSE_TEST_PLATFORM_PACKAGE;
assert.ok(artifactDirectory, "FLASHBROWSE_TARBALL_DIR must point to the packed npm tarballs.");
assert.ok(testRoot, "FLASHBROWSE_TEST_ROOT must point to an isolated temporary install directory.");
assert.ok(platformPackage?.startsWith("@nhrbuilds/flashbrowse-"), "FLASHBROWSE_TEST_PLATFORM_PACKAGE must name a flashbrowse platform package.");

const wrapper = JSON.parse(await readFile(path.join(projectRoot, "packages/flashbrowse/package.json"), "utf8"));
const wrapperDirectory = path.join(testRoot, "flashbrowse-wrapper");
await mkdir(testRoot, { recursive: true });
await mkdir(wrapperDirectory, { recursive: true });
const wrapperTarball = path.join(artifactDirectory, `nhrbuilds-flashbrowse-${wrapper.version}.tgz`);
const extractResult = spawnSync("tar", ["-xzf", wrapperTarball, "-C", wrapperDirectory, "--strip-components=1"], {
  cwd: projectRoot,
  stdio: "inherit",
  windowsHide: true,
});
if (extractResult.error) throw extractResult.error;
if (extractResult.status !== 0) throw new Error(`Extracting the packed wrapper failed with status ${extractResult.status}.`);
await readFile(path.join(wrapperDirectory, "dist/esm/index.js"), "utf8");
const stagedManifestPath = path.join(wrapperDirectory, "package.json");
const stagedManifest = JSON.parse(await readFile(stagedManifestPath, "utf8"));
for (const packageName of Object.keys(stagedManifest.optionalDependencies)) {
  const platformTarball = path.join(artifactDirectory, `${packageName.replace("@", "").replace("/", "-")}-${wrapper.version}.tgz`);
  const relativeTarball = path.relative(wrapperDirectory, platformTarball).split(path.sep).join("/");
  stagedManifest.optionalDependencies[packageName] = `file:${relativeTarball}`;
}
await writeFile(stagedManifestPath, `${JSON.stringify(stagedManifest, null, 2)}\n`);

const installArgs = [
  "install",
  "--prefix", testRoot,
  "--no-save",
  "--omit=dev",
  "--legacy-peer-deps",
  "--ignore-scripts",
  "--no-audit",
  "--no-fund",
  wrapperDirectory,
];

let result;
if (process.platform === "win32") {
  const installScript = path.join(testRoot, "install-flashbrowse-packages.cmd");
  await writeFile(installScript, [
    "@echo off",
    "call npm install --prefix \"%FLASHBROWSE_TEST_ROOT%\" --no-save --omit=dev --legacy-peer-deps --ignore-scripts --no-audit --no-fund \"%FLASHBROWSE_WRAPPER_DIRECTORY%\"",
    "exit /b %errorlevel%",
    "",
  ].join("\r\n"));
  result = spawnSync(process.env.ComSpec ?? "cmd.exe", ["/d", "/s", "/c", `\"${installScript}\"`], {
    cwd: projectRoot,
    stdio: "inherit",
    windowsHide: true,
    env: {
      ...process.env,
      FLASHBROWSE_TEST_ROOT: testRoot,
      FLASHBROWSE_WRAPPER_DIRECTORY: wrapperDirectory,
    },
  });
} else {
  result = spawnSync("npm", installArgs, { cwd: projectRoot, stdio: "inherit", windowsHide: true });
}
if (result.error) throw result.error;
if (result.status !== 0) throw new Error(`Installing packed artifacts failed with status ${result.status}.`);

const installedPlatform = path.join(testRoot, "node_modules", ...platformPackage.split("/"));
try {
  await readFile(path.join(installedPlatform, "package.json"), "utf8");
} catch {
  throw new Error(`npm did not select optional platform package ${platformPackage}.`);
}
const installedWrapper = path.join(testRoot, "node_modules", "@nhrbuilds", "flashbrowse");
await readFile(path.join(installedWrapper, "dist/esm/index.js"), "utf8");
const installedModule = await import(pathToFileURL(path.join(installedWrapper, "dist/esm/index.js")).href);
assert.equal(typeof installedModule.Flashbrowse, "function", "npm must install the packed wrapper entry point.");
process.stdout.write(`Installed packed ${wrapper.name} and npm-selected ${platformPackage} ${wrapper.version} into ${testRoot}.\n`);
