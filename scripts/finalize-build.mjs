import { chmod, copyFile, mkdir, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const packageRoot = path.resolve(scriptDirectory, "../packages/flashbrowse");
const cjsDir = path.join(packageRoot, "dist/cjs");
const esmCli = path.join(packageRoot, "dist/esm/cli.js");

await mkdir(cjsDir, { recursive: true });
// The CommonJS entry point resolves its declarations from this directory, and
// it re-exports from nested modules, so the whole emitted declaration tree is
// copied rather than its root files only.
const declarationDirectory = path.join(packageRoot, "dist/types");
for (const entry of await readdir(declarationDirectory, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile() || !entry.name.endsWith(".d.ts")) continue;
  const source = path.join(entry.parentPath ?? entry.path, entry.name);
  const destination = path.join(cjsDir, path.relative(declarationDirectory, source));
  await mkdir(path.dirname(destination), { recursive: true });
  await copyFile(source, destination);
}
await writeFile(path.join(cjsDir, "package.json"), '{"type":"commonjs"}\n');
await chmod(esmCli, 0o755);
