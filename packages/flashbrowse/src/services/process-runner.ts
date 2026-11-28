import { spawn as nodeSpawn, type ChildProcess } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import { FlashbrowseError } from "../errors.js";
import { BinaryResolver } from "./binary-resolver.js";
import { globalArgs } from "../utils/cli-args.js";
import { processEnvironment } from "../utils/environment.js";
import { terminateProcess } from "../utils/terminate-process.js";
import type { FlashbrowseOptions, RunOptions, SpawnOptions } from "../types/index.js";

const defaultMaxOutputBytes = 64 * 1024 * 1024;
const maxErrorExcerptLength = 4_000;

function outputLimit(options: RunOptions): number {
  const limit = options.maxOutputBytes ?? defaultMaxOutputBytes;
  if (!Number.isSafeInteger(limit) || limit < 1) {
    throw new RangeError("maxOutputBytes must be a positive safe integer.");
  }
  return limit;
}

export class FlashbrowseProcess {
  constructor(
    private readonly options: FlashbrowseOptions,
    readonly binaryResolver: BinaryResolver,
  ) {}

  /** Starts a raw CLI command and returns its child process. */
  async spawn(args: readonly string[], options: SpawnOptions = {}): Promise<ChildProcess> {
    const env = processEnvironment(this.options.env, options.env);
    const argv = [...globalArgs(this.options), ...args];
    const cwd = options.cwd ?? this.options.cwd;
    const executable = await this.binaryResolver.resolveBinaryFor(argv, env, cwd);

    if (options.signal?.aborted) {
      throw this.binaryResolver.spawnError(executable, argv, options.signal.reason ?? new Error("The operation was aborted."), env);
    }

    return new Promise<ChildProcess>((resolve, reject) => {
      let child: ChildProcess;
      try {
        child = nodeSpawn(executable, argv, {
          cwd,
          env,
          signal: options.signal,
          stdio: options.stdio ?? "pipe",
          windowsHide: true,
        });
      } catch (cause) {
        reject(this.binaryResolver.spawnError(executable, argv, cause, env));
        return;
      }

      child.once("error", (cause) => {
        reject(this.binaryResolver.spawnError(executable, argv, cause, env));
      });
      child.once("spawn", () => resolve(child));
    });
  }

  /** Runs a CLI command and returns stdout without trimming or parsing it. */
  async run(args: readonly string[], options: RunOptions = {}): Promise<string> {
    const argv = [...globalArgs(this.options), ...args];
    const env = processEnvironment(this.options.env, options.env);
    const cwd = options.cwd ?? this.options.cwd;
    const limit = outputLimit(options);
    if (options.signal?.aborted) {
      const executable = await this.binaryResolver.resolveBinaryFor(argv, env, cwd);
      throw this.binaryResolver.spawnError(executable, argv, options.signal.reason ?? new Error("The operation was aborted."), env);
    }
    const executable = await this.binaryResolver.resolveBinaryFor(argv, env, cwd);
    if (options.signal?.aborted) {
      throw this.binaryResolver.spawnError(executable, argv, options.signal.reason ?? new Error("The operation was aborted."), env);
    }
    let child: ChildProcess;

    try {
      child = nodeSpawn(executable, argv, {
        cwd,
        env,
        stdio: "pipe",
        windowsHide: true,
      });
    } catch (cause) {
      throw this.binaryResolver.spawnError(executable, argv, cause, env);
    }

    const stdout: string[] = [];
    const stdoutDecoder = new StringDecoder("utf8");
    const stderrDecoder = new StringDecoder("utf8");
    let stderrTail = "";
    let stderrTruncated = false;
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let overflowStream: "stdout" | "stderr" | undefined;
    let terminationTimer: NodeJS.Timeout | undefined;
    let abortTimer: NodeJS.Timeout | undefined;
    let settleOverflow: (() => void) | undefined;

    const terminate = (): void => {
      terminateProcess(child, "SIGTERM");
      if (terminationTimer) return;
      terminationTimer = setTimeout(() => {
        terminateProcess(child, "SIGKILL");
        if (overflowStream) settleOverflow?.();
      }, 250);
      terminationTimer.unref();
    };

    const collect = (stream: "stdout" | "stderr", chunk: Buffer | string): void => {
      const contents = Buffer.from(chunk);
      const nextBytes = (stream === "stdout" ? stdoutBytes : stderrBytes) + contents.length;
      if (nextBytes > limit) {
        overflowStream ??= stream;
        terminate();
        return;
      }
      if (stream === "stdout") {
        stdoutBytes = nextBytes;
        stdout.push(stdoutDecoder.write(contents));
      } else {
        stderrBytes = nextBytes;
        stderrTail += stderrDecoder.write(contents);
        if (stderrTail.length > maxErrorExcerptLength) {
          stderrTruncated = true;
          stderrTail = stderrTail.slice(-maxErrorExcerptLength);
        }
      }
    };

    child.stdout?.on("data", (chunk: Buffer | string) => collect("stdout", chunk));
    child.stderr?.on("data", (chunk: Buffer | string) => collect("stderr", chunk));
    child.stdin?.end();

    return new Promise<string>((resolve, reject) => {
      let settled = false;
      let childError: Error | undefined;
      settleOverflow = (): void => {
        if (settled) return;
        settled = true;
        if (terminationTimer) clearTimeout(terminationTimer);
        if (abortTimer) clearTimeout(abortTimer);
        options.signal?.removeEventListener("abort", abort);
        child.stdout?.destroy();
        child.stderr?.destroy();
        const errorDetail = stderrTruncated ? `[stderr excerpt truncated]\n${stderrTail}` : stderrTail;
        reject(new FlashbrowseError(`flashbrowse ${overflowStream} exceeded the ${limit} byte output limit.`, {
          args: argv,
          binaryPath: executable,
          stderr: errorDetail,
        }));
      };
      const finishAbort = (): void => {
        if (settled) return;
        settled = true;
        if (abortTimer) clearTimeout(abortTimer);
        if (terminationTimer) clearTimeout(terminationTimer);
        options.signal?.removeEventListener("abort", abort);
        child.stdout?.destroy();
        child.stderr?.destroy();
        child.stdin?.destroy();
        reject(this.binaryResolver.spawnError(executable, argv, childError ?? options.signal?.reason ?? new Error("The operation was aborted."), env));
      };
      const abort = (): void => {
        terminateProcess(child, "SIGTERM");
        if (abortTimer) return;
        abortTimer = setTimeout(() => {
          terminateProcess(child, "SIGKILL");
          finishAbort();
        }, 250);
        abortTimer.unref();
      };
      child.once("error", (cause) => {
        if (options.signal?.aborted) childError = cause;
        if (settled) return;
        if (options.signal?.aborted) {
          finishAbort();
          return;
        }
        settled = true;
        if (terminationTimer) clearTimeout(terminationTimer);
        if (abortTimer) clearTimeout(abortTimer);
        options.signal?.removeEventListener("abort", abort);
        reject(this.binaryResolver.spawnError(executable, argv, cause, env));
      });
      child.once("exit", () => {
        if (options.signal?.aborted) finishAbort();
      });
      child.once("close", (code, signal) => {
        if (settled) return;
        settled = true;
        if (terminationTimer) clearTimeout(terminationTimer);
        if (abortTimer) clearTimeout(abortTimer);
        options.signal?.removeEventListener("abort", abort);
        const lastStdout = stdoutDecoder.end();
        if (lastStdout) stdout.push(lastStdout);
        const lastStderr = stderrDecoder.end();
        if (lastStderr) stderrTail += lastStderr;
        const output = stdout.join("");
        const errorDetail = stderrTruncated ? `[stderr excerpt truncated]\n${stderrTail}` : stderrTail;
        if (overflowStream) {
          reject(new FlashbrowseError(`flashbrowse ${overflowStream} exceeded the ${limit} byte output limit.`, {
            args: argv,
            binaryPath: executable,
            exitCode: code,
            signal,
            stderr: errorDetail,
          }));
          return;
        }
        if (options.signal?.aborted) {
          reject(this.binaryResolver.spawnError(executable, argv, childError ?? options.signal.reason ?? new Error("The operation was aborted."), env));
          return;
        }
        if (code === 0 && signal === null) {
          resolve(output);
          return;
        }
        const reason = signal ? `terminated by ${signal}` : `exited with code ${code ?? 1}`;
        const detail = errorDetail.length > 0 ? `: ${errorDetail.trimEnd()}` : "";
        reject(new FlashbrowseError(`flashbrowse ${reason}${detail}`, {
          args: argv,
          binaryPath: executable,
          exitCode: code,
          signal,
          stderr: errorDetail,
        }));
      });
      if (options.signal) {
        options.signal.addEventListener("abort", abort, { once: true });
        if (options.signal.aborted) abort();
      }
    });
  }


}
