import type { RunOptions } from "../types/index.js";

export function processEnvironment(
  configured: NodeJS.ProcessEnv | undefined,
  override: NodeJS.ProcessEnv | undefined,
): NodeJS.ProcessEnv {
  return { ...process.env, ...configured, ...override };
}

export function runOptions(options: RunOptions): RunOptions {
  return {
    cwd: options.cwd,
    env: options.env,
    signal: options.signal,
    maxOutputBytes: options.maxOutputBytes,
  };
}
