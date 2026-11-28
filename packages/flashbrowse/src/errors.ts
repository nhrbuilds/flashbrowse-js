import type { FlashbrowseErrorOptions } from "./types/index.js";

/** Describes a failed process launch or nonzero flashbrowse exit. */
export class FlashbrowseError extends Error {
  readonly args: readonly string[];
  readonly binaryPath: string;
  readonly exitCode: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly stderr: string;

  constructor(message: string, options: FlashbrowseErrorOptions) {
    super(message, { cause: options.cause });
    this.name = "FlashbrowseError";
    this.args = [...options.args];
    this.binaryPath = options.binaryPath;
    this.exitCode = options.exitCode ?? null;
    this.signal = options.signal ?? null;
    this.stderr = options.stderr ?? "";
    Object.defineProperty(this, Symbol.for("flashbrowse.FlashbrowseError"), { value: true });
  }

  static override [Symbol.hasInstance](value: unknown): boolean {
    return value instanceof Error
      && (Object.prototype.hasOwnProperty.call(value, Symbol.for("flashbrowse.FlashbrowseError"))
        || Object.getPrototypeOf(value) === FlashbrowseError.prototype);
  }
}
