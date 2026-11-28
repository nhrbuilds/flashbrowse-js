import { access, readFile, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";

const packageRoot = process.cwd();
const packageJson = JSON.parse(await readFile(path.join(packageRoot, "package.json"), "utf8"));
const executableName = packageJson.name.endsWith("win32-x64") ? "flashbrowse.exe" : "flashbrowse";
const executablePath = path.join(packageRoot, "bin", executableName);

if (process.platform === "win32") {
  throw new Error("Pack native binaries from Linux or macOS so Unix executable permissions are preserved.");
}

try {
  await access(executablePath);
} catch {
  throw new Error(`Missing ${executablePath}. Run npm run prepare:native before packing platform packages.`);
}

const details = await stat(executablePath);
if (!details.isFile() || (details.mode & 0o111) === 0) {
  throw new Error(`${executablePath} must be a regular executable file.`);
}

const binary = await readFile(executablePath);
const release = JSON.parse(await readFile(path.join(packageRoot, "../../scripts/native-release.json"), "utf8"));
const pinned = release.assets.find((asset) => asset.packageDirectory === path.basename(packageRoot));
if (!pinned) throw new Error(`No pinned native release digest exists for ${packageJson.name}.`);
const digest = createHash("sha256").update(binary).digest("hex");
if (digest !== pinned.binarySha256) {
  throw new Error(`${executablePath} does not match the pinned native binary digest.`);
}
if (packageJson.name.includes("linux-")) {
  const expectedMachine = packageJson.name.includes("arm64") ? 183 : 62;
  if (!binary.subarray(0, 4).equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46]))
    || binary[4] !== 2
    || binary.readUInt16LE(18) !== expectedMachine) {
    throw new Error(`${executablePath} is not a matching 64-bit Linux executable.`);
  }
} else if (packageJson.name.includes("darwin-")) {
  const expectedCpu = packageJson.name.includes("arm64") ? 0x0100000c : 0x01000007;
  if (binary.length < 8 || binary.readUInt32LE(0) !== 0xfeedfacf || binary.readUInt32LE(4) !== expectedCpu) {
    throw new Error(`${executablePath} is not a matching 64-bit macOS executable.`);
  }
} else if (packageJson.name.endsWith("win32-x64")) {
  if (!binary.subarray(0, 2).equals(Buffer.from("MZ"))) {
    throw new Error(`${executablePath} is not a Windows executable.`);
  }
  const peOffset = binary.readUInt32LE(0x3c);
  if (binary.subarray(peOffset, peOffset + 4).toString("ascii") !== "PE\0\0"
    || binary.readUInt16LE(peOffset + 4) !== 0x8664) {
    throw new Error(`${executablePath} is not a Windows x64 executable.`);
  }
} else {
  throw new Error(`Unsupported platform package name ${packageJson.name}.`);
}
