import { chmod, copyFile, mkdir, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const packageRoot = path.resolve(scriptDirectory, "../packages/flashbrowse");
const cjsDir = path.join(packageRoot, "dist/cjs");
const esmCli = path.join(packageRoot, "dist/esm/cli.js");

await mkdir(cjsDir, { recursive: true });
const declarationDirectory = path.join(packageRoot, "dist/types");
for (const name of await readdir(declarationDirectory)) {
  if (name.endsWith(".d.ts")) {
    await copyFile(path.join(declarationDirectory, name), path.join(cjsDir, name));
  }
}
await writeFile(path.join(cjsDir, "package.json"), '{"type":"commonjs"}\n');
await chmod(esmCli, 0o755);
