import { existsSync } from "node:fs";
import { open as openFile, stat } from "node:fs/promises";
import path from "node:path";
import { FlashbrowseError } from "../errors.js";
import { minimumBundledGlibcVersion, platformTargetFor, runtimeHasGlibc, supportsBundledLinuxBinary } from "../utils/platform.js";
import type { FlashbrowseOptions } from "../types/index.js";

interface PlatformModule {
  binaryPath?: string;
}

function isMissingPlatformPackage(error: unknown, packageName: string): boolean {
  if (!(error instanceof Error)) return false;
  const code = (error as NodeJS.ErrnoException).code;
  return (code === "ERR_MODULE_NOT_FOUND" || code === "MODULE_NOT_FOUND") && error.message.includes(packageName);
}

export class BinaryResolver {
  constructor(private readonly options: FlashbrowseOptions) {}

  private async resolveBinary(env: NodeJS.ProcessEnv, cwd: string | undefined): Promise<string> {
    const configuredPath = this.options.binaryPath ?? env.FLASHBROWSE_BIN;
    if (configuredPath) {
      return path.isAbsolute(configuredPath) || configuredPath.includes(path.sep)
        ? path.resolve(cwd ?? process.cwd(), configuredPath)
        : configuredPath;
    }

    const target = platformTargetFor(process.platform, process.arch, runtimeHasGlibc());
    const canUseBundledLinuxBinary = process.platform !== "linux" || supportsBundledLinuxBinary();
    if (target && canUseBundledLinuxBinary) {
      try {
        const loaded = await import(target.packageName) as PlatformModule & { default?: PlatformModule };
        const packageModule = loaded.default ?? loaded;
        if (!packageModule.binaryPath) {
          throw new Error(`Platform package ${target.packageName} does not export binaryPath.`);
        }
        if (!existsSync(packageModule.binaryPath)) {
          throw new Error(`Platform package ${target.packageName} is missing its executable.`);
        }
        return packageModule.binaryPath;
      } catch (error) {
        if (!isMissingPlatformPackage(error, target.packageName)) throw error;
      }
    }

    const pathValue = env.PATH ?? "";
    const names = process.platform === "win32" ? ["flashbrowse.exe"] : ["flashbrowse"];
    let foundJavaScriptShim = false;
    const pathBase = cwd ?? process.cwd();
    for (const directory of pathValue.split(path.delimiter)) {
      if (!directory) continue;
      for (const name of names) {
        const candidate = path.resolve(pathBase, directory, name);
        let metadata;
        try {
          metadata = await stat(candidate);
        } catch (error) {
          const code = (error as NodeJS.ErrnoException).code;
          if (code === "ENOENT" || code === "EACCES" || code === "ENOTDIR") continue;
          throw error;
        }
        if (!metadata.isFile()) continue;
        if (process.platform !== "win32" && (metadata.mode & 0o111) === 0) continue;
        let handle;
        try {
          handle = await openFile(candidate, "r");
          const prefixBuffer = Buffer.alloc(256);
          const { bytesRead } = await handle.read(prefixBuffer, 0, prefixBuffer.length, 0);
          const prefix = prefixBuffer.subarray(0, bytesRead).toString("utf8");
          if (prefix.startsWith("#!/usr/bin/env node") || prefix.startsWith("@ECHO off")) {
            foundJavaScriptShim = true;
            continue;
          }
          return candidate;
        } catch (error) {
          const code = (error as NodeJS.ErrnoException).code;
          if (code !== "ENOENT" && code !== "EACCES" && code !== "EISDIR" && code !== "ENOTDIR") {
            throw error;
          }
        } finally {
          await handle?.close();
        }
      }
    }
    if (foundJavaScriptShim) {
      throw new Error("The flashbrowse command on PATH is an npm JavaScript shim. Install the matching platform package or set binaryPath or FLASHBROWSE_BIN.");
    }
    return process.platform
 === "win32" ? "flashbrowse.exe" : "flashbrowse";
  }

  async resolveBinaryFor(args: readonly string[], env: NodeJS.ProcessEnv, cwd: string | undefined): Promise<string> {
    try {
      return await this.resolveBinary(env, cwd);
    } catch (cause) {
      if (cause instanceof FlashbrowseError) throw cause;
      const binaryPath = this.options.binaryPath ?? env.FLASHBROWSE_BIN ?? "flashbrowse";
      throw new FlashbrowseError(`Could not resolve the flashbrowse executable: ${String(cause)}`, {
        args,
        binaryPath,
        cause,
      });
    }
  }

  spawnError(binaryPath: string, args: readonly string[], cause: unknown, env: NodeJS.ProcessEnv): FlashbrowseError {
    const causeCode = (cause as NodeJS.ErrnoException | undefined)?.code;
    const configured = this.options.binaryPath || env.FLASHBROWSE_BIN;
    const target = platformTargetFor(process.platform, process.arch, runtimeHasGlibc());
    const glibcTooOld = process.platform === "linux" && runtimeHasGlibc() && !supportsBundledLinuxBinary();
    const message = causeCode === "ENOENT" && !configured
      ? glibcTooOld
        ? `The bundled flashbrowse binary requires glibc ${minimumBundledGlibcVersion} or newer. Set binaryPath or FLASHBROWSE_BIN to a compatible executable.`
        : `Could not locate flashbrowse for ${process.platform}/${process.arch}. Install @nhrbuilds/flashbrowse with optional dependencies or set binaryPath or FLASHBROWSE_BIN to an executable.`
      : `Could not start flashbrowse executable ${binaryPath}: ${String(cause)}`;
    const stderr = glibcTooOld
      ? `The bundled Linux binary requires glibc ${minimumBundledGlibcVersion} or newer.`
      : target ? "" : "The current platform has no bundled flashbrowse binary.";
    return new FlashbrowseError(message, { args, binaryPath, cause, stderr });
  }
}
