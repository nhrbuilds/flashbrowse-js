import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { deflateRawSync, gzipSync } from "node:zlib";
import { expectedAssets, parseArguments, pinNativeRelease } from "../scripts/pin-native-release.mjs";

function elf(machine) {
  const binary = Buffer.alloc(24);
  Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1]).copy(binary);
  binary.writeUInt16LE(machine, 18);
  return binary;
}

function machO(cpu) {
  const binary = Buffer.alloc(16);
  binary.writeUInt32LE(0xfeedfacf, 0);
  binary.writeUInt32LE(cpu, 4);
  return binary;
}

function tarArchive(executable, name) {
  const members = [[name, executable], ["README.md", Buffer.from("readme")], ["install.sh", Buffer.from("install")]];
  const chunks = [];
  for (const [entryName, contents] of members) {
    const header = Buffer.alloc(512);
    header.write(entryName, 0, 100, "utf8");
    header.write("0000755\0", 100, 8, "ascii");
    header.write("0000000\0", 108, 8, "ascii");
    header.write("0000000\0", 116, 8, "ascii");
    header.write(`${contents.length.toString(8).padStart(11, "0")}\0`, 124, 12, "ascii");
    header.fill(0x20, 148, 156);
    header[156] = 48;
    header.write("ustar\0", 257, 6, "ascii");
    header.write("00", 263, 2, "ascii");
    const checksum = header.reduce((total, byte) => total + byte, 0);
    header.write(`${checksum.toString(8).padStart(6, "0")}\0 `, 148, 6, "ascii");
    chunks.push(header, contents, Buffer.alloc((512 - contents.length % 512) % 512));
  }
  chunks.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(chunks));
}

function crc32(contents) {
  let checksum = 0xffffffff;
  for (const byte of contents) {
    checksum ^= byte;
    for (let bit = 0; bit < 8; bit++) checksum = (checksum & 1) === 1 ? 0xedb88320 ^ (checksum >>> 1) : checksum >>> 1;
  }
  return (checksum ^ 0xffffffff) >>> 0;
}

function zipArchive(executable) {
  const files = [["flashbrowse.exe", executable], ["install.ps1", Buffer.from("install")], ["README.md", Buffer.from("readme")]];
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const [name, raw] of files) {
    const compressed = deflateRawSync(raw);
    const checksum = crc32(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    localParts.push(local, Buffer.from(name, "utf8"), compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, Buffer.from(name, "utf8"));
    offset += local.length + name.length + compressed.length;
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

function fakeBinary(asset) {
  if (asset.name.includes("aarch64") && asset.name.startsWith("flashbrowse-linux")) return elf(183);
  if (asset.name.startsWith("flashbrowse-linux")) return elf(62);
  if (asset.name.includes("aarch64")) return machO(0x0100000c);
  if (asset.name.startsWith("flashbrowse-macos")) return machO(0x01000007);
  return Buffer.from("MZ windows executable");
}

function fakeArchive(asset) {
  const binary = fakeBinary(asset);
  if (asset.name.endsWith(".zip")) return zipArchive(binary);
  return tarArchive(binary, asset.executable);
}

function sha256(contents) {
  return createHash("sha256").update(contents).digest("hex");
}

function fakeFetch(publishDigest = true) {
  const archives = new Map(expectedAssets.map((asset) => [asset.name, fakeArchive(asset)]));
  const metadata = {
    tag_name: "v1.8.0",
    assets: expectedAssets.map((asset) => ({
      name: asset.name,
      size: archives.get(asset.name).length,
      digest: publishDigest ? `sha256:${sha256(archives.get(asset.name))}` : undefined,
      state: "uploaded",
      browser_download_url: `https://github.com/nhrbuilds/flashbrowse/releases/download/v1.8.0/${asset.name}`,
    })),
  };
  return async (url) => {
    if (url.includes("api.github.com")) return Buffer.from(JSON.stringify(metadata));
    const name = url.split("/").pop();
    return archives.get(name);
  };
}

test("pins every release asset with the archive and binary digests", async () => {
  const pinned = await pinNativeRelease("v1.8.0", { fetchImpl: fakeFetch() });
  assert.equal(pinned.tag, "v1.8.0");
  assert.equal(pinned.assets.length, 5);
  for (const [index, asset] of pinned.assets.entries()) {
    const expected = expectedAssets[index];
    assert.equal(asset.name, expected.name);
    assert.equal(asset.packageDirectory, expected.packageDirectory);
    assert.equal(asset.executable, expected.executable);
    assert.match(asset.sha256, /^[0-9a-f]{64}$/u);
    assert.match(asset.binarySha256, /^[0-9a-f]{64}$/u);
    assert.notEqual(asset.sha256, asset.binarySha256);
    assert.ok(asset.size > 0);
  }
});

test("records the wrapper version the pin belongs to", async () => {
  const pinned = await pinNativeRelease("v1.8.0", { fetchImpl: fakeFetch(), wrapperVersion: "1.4.0" });
  assert.equal(pinned.wrapperVersion, "1.4.0");
  assert.equal(pinned.tag, "v1.8.0");
});

test("refuses a wrapper version that is not a stable version", async () => {
  await assert.rejects(
    () => pinNativeRelease("v1.8.0", { fetchImpl: fakeFetch(), wrapperVersion: "1.4" }),
    /stable wrapper version/u,
  );
});

test("refuses to pin a release without published digests", async () => {
  await assert.rejects(
    () => pinNativeRelease("v1.8.0", { fetchImpl: fakeFetch(false) }),
    /no published SHA-256 digest/u,
  );
});

test("reads the wrapper version as the value of its option", () => {
  // The documented command is `pin:native -- v1.8.0 --wrapper-version 1.4.0`,
  // so the value of the option is not a positional argument.
  const parsed = parseArguments(["v1.8.0", "--wrapper-version", "1.4.0"]);
  assert.equal(parsed.tag, "v1.8.0");
  assert.equal(parsed.wrapperVersion, "1.4.0");
  assert.equal(parsed.dryRun, false);
});

test("refuses a second positional argument", () => {
  assert.throws(() => parseArguments(["v1.8.0", "1.4.0"]), /Usage/u);
});

test("refuses to pin a release that is not published yet", async () => {
  const fetchImpl = async () => Buffer.from(JSON.stringify({ tag_name: "v1.8.0", assets: [] }));
  await assert.rejects(() => pinNativeRelease("v1.8.0", { fetchImpl }), /exactly one/u);
});
