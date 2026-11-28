#!/usr/bin/env node

import type { ChildProcess } from "node:child_process";
import { Flashbrowse } from "./controllers/flashbrowse-client.js";

function signalExitCode(signal: NodeJS.Signals | null): number {
  if (signal === "SIGINT") return 130;
  if (signal === "SIGTERM") return 143;
  return 1;
}

function isPackageUpdate(args: readonly string[]): boolean {
  const valueFlags = new Set([
    "--chrome-path",
    "--resource-policy",
    "--stealth-profile",
    "--log-format",
  ]);
  const commands = new Set(["mcp", "open", "act", "dump", "bench", "setup", "doctor", "stats", "update", "close"]);
  for (let index = 0; index < args.length; index++) {
    const argument = args[index];
    if (argument === undefined) continue;
    if (commands.has(argument)) return argument === "update";
    if (valueFlags.has(argument)) {
      index++;
    } else if (!argument.startsWith("-")) {
      return false;
    }
  }
  return false;
}

async function main(): Promise<void> {
  const userArgs = process.argv.slice(2);
  const requestsHelp = userArgs.includes("--help") || userArgs.includes("-h");
  if (isPackageUpdate(userArgs) && !requestsHelp && !userArgs.includes("--check")) {
    process.stderr.write("Update npm-managed flashbrowse packages with npm update @nhrbuilds/flashbrowse. Add --check to check the native release channel.\n");
    process.exitCode = 1;
    return;
  }
  const client = new Flashbrowse();
  let child: ChildProcess;
  try {
    child = await client.spawn(userArgs, { stdio: "inherit" });
  } catch (error) {
    process.stderr.write(`flashbrowse: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
    return;
  }

  const forward = (signal: NodeJS.Signals): void => {
    child.kill(signal);
  };
  const onInterrupt = (): void => forward("SIGINT");
  const onTerminate = (): void => forward("SIGTERM");
  process.on("SIGINT", onInterrupt);
  process.on("SIGTERM", onTerminate);

  await new Promise<void>((resolve) => {
    child.once("error", (error) => {
      process.stderr.write(`flashbrowse: ${error.message}\n`);
      process.exitCode = 1;
      resolve();
    });
    child.once("close", (code, signal) => {
      process.exitCode = code ?? signalExitCode(signal);
      resolve();
    });
  });

  process.off("SIGINT", onInterrupt);
  process.off("SIGTERM", onTerminate);
}

void main().catch((error: unknown) => {
  process.stderr.write(`flashbrowse: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
