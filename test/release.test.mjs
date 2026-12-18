import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { deflateRawSync, gzipSync } from "node:zlib";
import test from "node:test";
import { archiveInternals, verifyChecksum } from "../scripts/prepare-native.mjs";

const projectRoot = path.resolve(import.meta.dirname, "..");

test("verifies content against a pinned release digest", () => {
  const contents = Buffer.from("flashbrowse binary");
  const checksum = createHash("sha256").update(contents).digest("hex");
  assert.equal(verifyChecksum(contents, checksum), checksum);
});

test("rejects mismatched pinned digests", () => {
  const checksum = "a".repeat(64);
  assert.throws(() => verifyChecksum(Buffer.from("actual"), checksum), /SHA-256 mismatch/u);
});

test("checks release API metadata against pinned archive digests and sizes", async () => {
  const release = JSON.parse(await readFile(path.join(projectRoot, "scripts/native-release.json"), "utf8"));
  const metadata = {
    tag_name: release.tag,
    assets: release.assets.map((asset) => ({
      name: asset.name,
      size: asset.size,
      digest: `sha256:${asset.sha256}`,
      state: "uploaded",
      browser_download_url: `https://github.com/nhrbuilds/flashbrowse/releases/download/${release.tag}/${asset.name}`,
    })),
  };
  const resolved = archiveInternals.verifyRelease(metadata, release);
  assert.equal(resolved.length, 5);
  assert.throws(() => archiveInternals.verifyRelease({ ...metadata, tag_name: "v1.4.0" }, release), /did not match/u);
  const corrupt = structuredClone(metadata);
  corrupt.assets[0].digest = `sha256:${"0".repeat(64)}`;
  assert.throws(() => archiveInternals.verifyRelease(corrupt, release), /does not match/u);
});

const tarMembers = (executable, extra = []) => [
  ["flashbrowse", executable],
  ["README.md", Buffer.from("readme")],
  ["install.sh", Buffer.from("install")],
  ...extra,
];

function tarArchive(executable, extra = []) {
  return tarFromMembers(tarMembers(executable, extra));
}

function tarFromMembers(members) {
  const chunks = [];
  for (const [name, contents] of members) {
    const header = Buffer.alloc(512);
    header.write(name, 0, 100, "utf8");
    header.write("0000755\0", 100, 8, "ascii");
    header.write("0000000\0", 108, 8, "ascii");
    header.write("0000000\0", 116, 8, "ascii");
    header.write(`${contents.length.toString(8).padStart(11, "0")}\0`, 124, 12, "ascii");
    header.write("00000000000\0", 136, 12, "ascii");
    header.fill(0x20, 148, 156);
    header[156] = 48;
    header.write("ustar\0", 257, 6, "ascii");
    header.write("00", 263, 2, "ascii");
    const checksum = header.reduce((total, byte) => total + byte, 0);
    header.write(`${checksum.toString(8).padStart(6, "0")}\0 `, 148, 8, "ascii");
    chunks.push(header, contents, Buffer.alloc((512 - contents.length % 512) % 512));
  }
  chunks.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(chunks));
}

function crc32(contents) {
  let crc = 0xffffffff;
  for (const byte of contents) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc & 1) ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

const zipMembers = (executable, extra = []) => [
  ["flashbrowse.exe", executable],
  ["install.ps1", Buffer.from("install")],
  ["README.md", Buffer.from("readme")],
  ...extra,
];

function zipArchive(executable, extra = []) {
  return zipFromFiles(zipMembers(executable, extra));
}

function zipFromFiles(files) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const [name, raw] of files) {
    const nameBytes = Buffer.from(name);
    const compressed = deflateRawSync(raw);
    const crc = crc32(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    localParts.push(local, nameBytes, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBytes);
    offset += local.length + nameBytes.length + compressed.length;
  }
  const centralDirectory = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, centralDirectory, end]);
}

test("extracts only the expected executable from release tar and zip archives", () => {
  const linuxExecutable = Buffer.alloc(24);
  Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1]).copy(linuxExecutable);
  linuxExecutable.writeUInt16LE(62, 18);
  const tarAsset = { name: "flashbrowse-linux-x86_64.tar.gz", executable: "flashbrowse" };
  const tarBinary = archiveInternals.readTarBinary(tarArchive(linuxExecutable), tarAsset);
  archiveInternals.verifyExecutable(tarBinary, tarAsset);
  assert.deepEqual(tarBinary, linuxExecutable);

  const windowsExecutable = Buffer.from("MZ windows executable");
  const zipAsset = { name: "flashbrowse-windows-x86_64.zip", executable: "flashbrowse.exe" };
  const zipBinary = archiveInternals.readZipBinary(zipArchive(windowsExecutable), zipAsset);
  archiveInternals.verifyExecutable(zipBinary, zipAsset);
  assert.deepEqual(zipBinary, windowsExecutable);
});

test("accepts a release archive that adds a checksum file or a license", () => {
  const linuxExecutable = Buffer.alloc(24);
  Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1]).copy(linuxExecutable);
  linuxExecutable.writeUInt16LE(62, 18);
  const tarAsset = { name: "flashbrowse-linux-x86_64.tar.gz", executable: "flashbrowse" };
  const additions = [["SHA256SUMS", Buffer.from("digest  flashbrowse-linux-x86_64.tar.gz")], ["LICENSE", Buffer.from("Apache License 2.0")]];
  assert.deepEqual(archiveInternals.readTarBinary(tarArchive(linuxExecutable, additions), tarAsset), linuxExecutable);

  const windowsExecutable = Buffer.from("MZ windows executable");
  const zipAsset = { name: "flashbrowse-windows-x86_64.zip", executable: "flashbrowse.exe" };
  const zipAdditions = [["SHA256SUMS", Buffer.from("digest  flashbrowse-windows-x86_64.zip")], ["LICENSE", Buffer.from("Apache License 2.0")]];
  assert.deepEqual(archiveInternals.readZipBinary(zipArchive(windowsExecutable, zipAdditions), zipAsset), windowsExecutable);
});

test("rejects a release archive that drops a required file, nests one, or repeats one", () => {
  const linuxExecutable = Buffer.alloc(24);
  Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1]).copy(linuxExecutable);
  linuxExecutable.writeUInt16LE(62, 18);
  const tarAsset = { name: "flashbrowse-linux-x86_64.tar.gz", executable: "flashbrowse" };
  const completeTar = tarMembers(linuxExecutable);
  assert.throws(
    () => archiveInternals.readTarBinary(tarFromMembers(completeTar.slice(0, 2)), tarAsset),
    /is missing install\.sh/u,
  );
  assert.throws(
    () => archiveInternals.readTarBinary(tarFromMembers([...completeTar.slice(0, 2), ["install.sh", Buffer.from("install")], ["nested/SHA256SUMS", Buffer.from("x")]]), tarAsset),
    /Unexpected tar entry nested\/SHA256SUMS/u,
  );
  assert.throws(
    () => archiveInternals.readTarBinary(tarFromMembers([...completeTar, ["README.md", Buffer.from("again")]]), tarAsset),
    /Duplicate tar entry README\.md/u,
  );

  const windowsExecutable = Buffer.from("MZ windows executable");
  const zipAsset = { name: "flashbrowse-windows-x86_64.zip", executable: "flashbrowse.exe" };
  const completeZip = zipMembers(windowsExecutable);
  assert.throws(
    () => archiveInternals.readZipBinary(zipFromFiles(completeZip.slice(0, 2)), zipAsset),
    /is missing README\.md/u,
  );
  assert.throws(
    () => archiveInternals.readZipBinary(zipFromFiles([...completeZip, ["./x", Buffer.from("x")]]), zipAsset),
    /Unexpected zip entry/u,
  );
  assert.throws(
    () => archiveInternals.readZipBinary(zipFromFiles([...completeZip, ["SHA256SUMS", Buffer.from("x")], ["SHA256SUMS", Buffer.from("x")]]), zipAsset),
    /Duplicate zip entry SHA256SUMS/u,
  );
});

test("rejects corrupt and truncated native archives", () => {
  assert.throws(() => archiveInternals.readTarBinary(Buffer.from("not gzip"), { name: "bad.tar.gz", executable: "flashbrowse" }), /Could not decompress/u);
  assert.throws(() => archiveInternals.readZipBinary(Buffer.from("not zip"), { name: "bad.zip", executable: "flashbrowse.exe" }), /Could not find/u);
});

test("all optional platform packages match the wrapper version and target", async () => {
  const wrapper = JSON.parse(await readFile(path.join(projectRoot, "packages/flashbrowse/package.json"), "utf8"));
  const targets = [
    ["flashbrowse-linux-x64-gnu", "linux", "x64"],
    ["flashbrowse-linux-arm64-gnu", "linux", "arm64"],
    ["flashbrowse-darwin-x64", "darwin", "x64"],
    ["flashbrowse-darwin-arm64", "darwin", "arm64"],
    ["flashbrowse-win32-x64", "win32", "x64"],
  ];

  for (const [directory, platform, cpu] of targets) {
    const packageJson = JSON.parse(await readFile(path.join(projectRoot, `packages/${directory}/package.json`), "utf8"));
    assert.equal(packageJson.version, wrapper.version);
    assert.deepEqual(packageJson.os, [platform]);
    assert.deepEqual(packageJson.cpu, [cpu]);
    if (platform === "linux") assert.equal(packageJson.libc, "glibc");
    assert.equal(wrapper.optionalDependencies[packageJson.name], wrapper.version);
  }
});
