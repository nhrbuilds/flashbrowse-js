import { gunzipSync, inflateRawSync } from "node:zlib";
import path from "node:path";

const maxArchiveBytes = 64 * 1024 * 1024;
const maxBinaryBytes = 64 * 1024 * 1024;

/**
 * Files every release archive has to carry, and the entry names that are
 * allowed beside them.
 *
 * A release may add a file such as `SHA256SUMS` or `LICENSE`, and refusing the
 * whole archive for it would block `npm run prepare:native` for a harmless
 * addition. Any further entry has to be a plain top-level file name, so a
 * directory, a nested path and a duplicate stay refused.
 */
const requiredTarEntries = new Set(["flashbrowse", "README.md", "install.sh"]);
const requiredZipEntries = new Set(["flashbrowse.exe", "install.ps1", "README.md"]);

function isPlainEntryName(name) {
  return name.length > 0 && !name.includes("/") && !name.includes("\\") && name !== "." && name !== "..";
}

function missingEntries(required, seen) {
  return [...required].filter((name) => !seen.has(name));
}

function readTarBinary(archive, asset) {
  let contents;
  try {
    contents = gunzipSync(archive, { maxOutputLength: maxArchiveBytes });
  } catch (cause) {
    throw new Error(`Could not decompress ${asset.name}.`, { cause });
  }

  let offset = 0;
  let found;
  const seen = new Set();
  while (offset + 512 <= contents.length) {
    const header = contents.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;

    let checksum = 0;
    for (let index = 0; index < 512; index++) checksum += index >= 148 && index < 156 ? 32 : header[index];
    const recordedChecksum = Number.parseInt(header.subarray(148, 156).toString("ascii").trim().replace(/\0.*$/u, ""), 8);
    if (!Number.isFinite(recordedChecksum) || checksum !== recordedChecksum) {
      throw new Error(`Invalid tar header checksum in ${asset.name}.`);
    }

    const name = header.subarray(0, 100).toString("utf8").replace(/\0.*$/u, "");
    const prefix = header.subarray(345, 500).toString("utf8").replace(/\0.*$/u, "");
    const entryName = prefix ? `${prefix}/${name}` : name;
    const size = Number.parseInt(header.subarray(124, 136).toString("ascii").trim().replace(/\0.*$/u, ""), 8);
    const type = header[156];
    if (!entryName || path.posix.isAbsolute(entryName) || entryName.split("/").includes("..")) {
      throw new Error(`Unsafe tar entry path in ${asset.name}.`);
    }
    if (!Number.isSafeInteger(size) || size < 0 || size > maxBinaryBytes || offset + 512 + size > contents.length) {
      throw new Error(`Invalid tar entry size for ${entryName} in ${asset.name}.`);
    }
    if (type !== 0 && type !== 48) throw new Error(`Unexpected non-file tar entry ${entryName} in ${asset.name}.`);
    if (!requiredTarEntries.has(entryName) && !isPlainEntryName(entryName)) {
      throw new Error(`Unexpected tar entry ${entryName} in ${asset.name}.`);
    }
    if (seen.has(entryName)) throw new Error(`Duplicate tar entry ${entryName} in ${asset.name}.`);
    seen.add(entryName);
    if (entryName === asset.executable) {
      if (found) throw new Error(`Duplicate executable entry in ${asset.name}.`);
      const mode = Number.parseInt(header.subarray(100, 108).toString("ascii").trim().replace(/\0.*$/u, ""), 8);
      if (!Number.isSafeInteger(mode) || (mode & 0o111) === 0) {
        throw new Error(`${asset.executable} is not executable in ${asset.name}.`);
      }
      found = Buffer.from(contents.subarray(offset + 512, offset + 512 + size));
    }
    offset += 512 + Math.ceil(size / 512) * 512;
  }

  const missing = missingEntries(requiredTarEntries, seen);
  if (offset + 512 > contents.length || !found || missing.length > 0) {
    throw new Error(
      missing.length > 0
        ? `${asset.name} is missing ${missing.join(", ")}.`
        : `${asset.name} is missing its tar terminator or ${asset.executable}.`,
    );
  }
  return found;
}

const crcTable = new Uint32Array(256);
for (let index = 0; index < crcTable.length; index++) {
  let value = index;
  for (let bit = 0; bit < 8; bit++) value = (value & 1) === 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  crcTable[index] = value >>> 0;
}

function crc32(contents) {
  let checksum = 0xffffffff;
  for (const byte of contents) checksum = crcTable[(checksum ^ byte) & 0xff] ^ (checksum >>> 8);
  return (checksum ^ 0xffffffff) >>> 0;
}

function readZipBinary(archive, asset) {
  const endOffset = Math.max(0, archive.length - 65_557);
  let directoryOffset = -1;
  for (let index = archive.length - 22; index >= endOffset; index--) {
    if (archive.readUInt32LE(index) === 0x06054b50) {
      directoryOffset = index;
      break;
    }
  }
  if (directoryOffset < 0) throw new Error(`Could not find the zip directory in ${asset.name}.`);

  const disk = archive.readUInt16LE(directoryOffset + 4);
  const directoryDisk = archive.readUInt16LE(directoryOffset + 6);
  const diskEntries = archive.readUInt16LE(directoryOffset + 8);
  const totalEntries = archive.readUInt16LE(directoryOffset + 10);
  const directorySize = archive.readUInt32LE(directoryOffset + 12);
  const declaredOffset = archive.readUInt32LE(directoryOffset + 16);
  const commentLength = archive.readUInt16LE(directoryOffset + 20);
  if (disk || directoryDisk || diskEntries !== totalEntries || directoryOffset + 22 + commentLength !== archive.length) {
    throw new Error(`Unsupported or invalid zip directory in ${asset.name}.`);
  }
  if (declaredOffset + directorySize !== directoryOffset) {
    throw new Error(`Invalid zip directory bounds in ${asset.name}.`);
  }

  const entries = new Set();
  let executable;
  let offset = declaredOffset;
  for (let index = 0; index < totalEntries; index++) {
    if (archive.readUInt32LE(offset) !== 0x02014b50) throw new Error(`Invalid zip entry in ${asset.name}.`);
    const flags = archive.readUInt16LE(offset + 8);
    const method = archive.readUInt16LE(offset + 10);
    const expectedCrc = archive.readUInt32LE(offset + 16);
    const compressedSize = archive.readUInt32LE(offset + 20);
    const uncompressedSize = archive.readUInt32LE(offset + 24);
    const nameLength = archive.readUInt16LE(offset + 28);
    const extraLength = archive.readUInt16LE(offset + 30);
    const commentSize = archive.readUInt16LE(offset + 32);
    const startDisk = archive.readUInt16LE(offset + 34);
    const localOffset = archive.readUInt32LE(offset + 42);
    const nameEnd = offset + 46 + nameLength;
    const nextOffset = nameEnd + extraLength + commentSize;
    if (nextOffset > directoryOffset || startDisk !== 0 || (flags & 1) !== 0 || ![0, 8].includes(method)) {
      throw new Error(`Unsupported zip entry metadata in ${asset.name}.`);
    }
    const name = archive.subarray(offset + 46, nameEnd).toString("utf8");
    if (name.startsWith("/") || name.split(/[\\/]/u).includes("..")) throw new Error(`Unsafe zip entry path in ${asset.name}.`);
    if (!requiredZipEntries.has(name) && !isPlainEntryName(name)) {
      throw new Error(`Unexpected zip entry ${name} in ${asset.name}.`);
    }
    if (entries.has(name)) throw new Error(`Duplicate zip entry ${name} in ${asset.name}.`);
    entries.add(name);

    if (name === asset.executable) {
      if (uncompressedSize > maxBinaryBytes || localOffset + 30 > declaredOffset) {
        throw new Error(`Invalid executable size or location in ${asset.name}.`);
      }
      if (archive.readUInt32LE(localOffset) !== 0x04034b50) throw new Error(`Invalid local zip header in ${asset.name}.`);
      const localNameLength = archive.readUInt16LE(localOffset + 26);
      const localExtraLength = archive.readUInt16LE(localOffset + 28);
      const dataOffset = localOffset + 30 + localNameLength + localExtraLength;
      const dataEnd = dataOffset + compressedSize;
      if (dataEnd > declaredOffset) throw new Error(`Executable data exceeds zip bounds in ${asset.name}.`);
      const compressed = archive.subarray(dataOffset, dataEnd);
      try {
        executable = method === 0
          ? Buffer.from(compressed)
          : inflateRawSync(compressed, { maxOutputLength: maxBinaryBytes });
      } catch (cause) {
        throw new Error(`Could not decompress ${asset.executable} in ${asset.name}.`, { cause });
      }
      if (executable.length !== uncompressedSize || crc32(executable) !== expectedCrc) {
        throw new Error(`Executable size or CRC mismatch in ${asset.name}.`);
      }
    }
    offset = nextOffset;
  }

  const missing = missingEntries(requiredZipEntries, entries);
  if (offset !== declaredOffset + directorySize || !executable || missing.length > 0) {
    throw new Error(
      missing.length > 0
        ? `${asset.name} is missing ${missing.join(", ")}.`
        : `${asset.name} is missing its executable ${asset.executable}.`,
    );
  }
  return executable;
}

function verifyExecutable(binary, asset) {
  const name = asset.name;
  if (name.startsWith("flashbrowse-linux")) {
    const machine = binary.length >= 20 && binary.subarray(0, 4).equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46]))
      ? binary.readUInt16LE(18)
      : 0;
    const expectedMachine = name.includes("aarch64") ? 183 : 62;
    if (binary[4] !== 2 || machine !== expectedMachine) throw new Error(`${name} does not contain the expected Linux executable.`);
    return;
  }
  if (name.startsWith("flashbrowse-macos")) {
    const magic = binary.length >= 8 ? binary.readUInt32LE(0) : 0;
    const cpu = binary.length >= 8 ? binary.readUInt32LE(4) : 0;
    const expectedCpu = name.includes("aarch64") ? 0x0100000c : 0x01000007;
    if (![0xfeedfacf, 0xcffaedfe].includes(magic) || cpu !== expectedCpu) {
      throw new Error(`${name} does not contain the expected macOS executable.`);
    }
    return;
  }
  if (name.startsWith("flashbrowse-windows") && !binary.subarray(0, 2).equals(Buffer.from("MZ"))) {
    throw new Error(`${name} does not contain the expected Windows executable.`);
  }
}
export function extractNativeExecutable(archive, asset) {
  return asset.name.endsWith(".zip") ? readZipBinary(archive, asset) : readTarBinary(archive, asset);
}

export const archiveInternals = { readTarBinary, readZipBinary, verifyExecutable };
