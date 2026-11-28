import { lstat, mkdir, rm, symlink } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const scopeDirectory = path.join(projectRoot, "node_modules/@nhrbuilds");
const linkPath = path.join(scopeDirectory, "flashbrowse");
const packagePath = path.join(projectRoot, "packages/flashbrowse");

await mkdir(scopeDirectory, { recursive: true });
try {
  const current = await lstat(linkPath);
  if (!current.isSymbolicLink()) {
    throw new Error(`${linkPath} exists and is not the expected local package link.`);
  }
  await rm(linkPath, { force: true });
} catch (error) {
  if (error?.code !== "ENOENT") throw error;
}

await symlink(packagePath, linkPath, process.platform === "win32" ? "junction" : "dir");
