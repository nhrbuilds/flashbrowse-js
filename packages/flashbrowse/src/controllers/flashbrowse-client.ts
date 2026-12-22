import type { ChildProcess } from "node:child_process";
import { FlashbrowseError } from "../errors.js";
import { FlashbrowseMcpClient, validateMcpClientOptions } from "../services/mcp-client.js";
import { optionArgs, treeArgs } from "../utils/cli-args.js";
import { BinaryResolver } from "../services/binary-resolver.js";
import { FlashbrowseProcess } from "../services/process-runner.js";
import { processEnvironment, runOptions } from "../utils/environment.js";
import {
  activeSessions,
  acquireSessionLock,
  closeAttachedTarget,
  persistentSessionPath,
  readSessionRecord,
  sessionFileExists,
  sessionRecordIsLive,
} from "../services/session-state.js";
import type {
  ActOptions,
  BenchOptions,
  CloseOptions,
  DoctorOptions,
  DumpOptions,
  FlashbrowseOptions,
  McpClientOptions,
  McpOptions,
  OpenOptions,
  RunOptions,
  SetupOptions,
  SpawnOptions,
  StatsOptions,
  UpdateOptions,
} from "../types/index.js";

function commandArgs(command: string, pairs: ReadonlyArray<readonly [string, string | undefined]>): string[] {
  return [command, ...optionArgs(pairs)];
}

/** Typed process wrapper for the flashbrowse command line interface. */
export class Flashbrowse {
  private readonly options: FlashbrowseOptions;
  private readonly binaryResolver: BinaryResolver;
  private readonly processRunner: FlashbrowseProcess;

  constructor(options: FlashbrowseOptions = {}) {
    this.options = { ...options };
    this.binaryResolver = new BinaryResolver(this.options);
    this.processRunner = new FlashbrowseProcess(this.options, this.binaryResolver);
  }

  /** Starts a raw CLI command and returns its child process. */
  spawn(args: readonly string[], options: SpawnOptions = {}): Promise<ChildProcess> {
    return this.processRunner.spawn(args, options);
  }

  /** Runs a CLI command and returns stdout without trimming or parsing it. */
  run(args: readonly string[], options: RunOptions = {}): Promise<string> {
    return this.processRunner.run(args, options);
  }

  /** Opens a URL and returns the rendered accessibility tree from stdout. */
  async open(url: string, options: OpenOptions = {}): Promise<string> {
    const sessionId = options.sessionId;
    const env = processEnvironment(this.options.env, options.env);
    const cwd = options.cwd ?? this.options.cwd;
    const sessionPath = sessionId ? persistentSessionPath(sessionId, env, cwd) : undefined;
    const existingReservation = sessionPath ? activeSessions.get(sessionPath) : undefined;
    if (sessionPath) {
      if (activeSessions.get(sessionPath) === "opening") {
        throw new Error(`Session '${sessionId}' is already opening in this process.`);
      }
      activeSessions.set(sessionPath, "opening");
    }
    const args = commandArgs("open", [["--session-id", options.sessionId], ["--cdp-url", options.cdpUrl], ["--bidi-url", options.bidiUrl], ["--user-data-dir", options.userDataDir]]);
    args.splice(1, 0, url);
    args.push(...treeArgs(options));
    if (!sessionId || !sessionPath) return this.run(args, runOptions(options));
    let releaseLock: (() => Promise<void>) | undefined;
    try {
      releaseLock = await acquireSessionLock(sessionPath);
    } catch (error) {
      activeSessions.delete(sessionPath);
      throw error;
    }
    try {
      // The native `open` refuses only while the recorded browser is alive and
      // is still that browser, and drops a record whose browser is gone. Mirror
      // that decision instead of refusing on the file's existence: a session
      // whose browser was killed must not wedge this id forever.
      const record = await readSessionRecord(sessionPath);
      if (record && await sessionRecordIsLive(record)) {
        if (existingReservation === "open") activeSessions.set(sessionPath, "open");
        else activeSessions.delete(sessionPath);
        const message = existingReservation === "open"
          ? `Session '${sessionId}' is already open in this process.`
          : `Session '${sessionId}' already exists. Close it before opening it again.`;
        throw new Error(message);
      }
    } catch (error) {
      if (existingReservation === "open") activeSessions.set(sessionPath, "open");
      else activeSessions.delete(sessionPath);
      await releaseLock();
      throw error;
    }
    try {
      const output = await this.run(args, runOptions(options));
      activeSessions.set(sessionPath, "open");
      await releaseLock();
      return output;
    } catch (error) {
      try {
        // Close the attached tab first, while the endpoint still answers, then
        // remove the record. Both are best effort: the error being reported is
        // the one that failed the open.
        await closeAttachedTarget(sessionPath, AbortSignal.timeout(1_000)).catch(() => undefined);
        await this.run(commandArgs("close", [["--session-id", sessionId]]), {
          cwd: options.cwd ?? this.options.cwd,
          env: options.env,
          maxOutputBytes: 4_096,
          signal: AbortSignal.timeout(1_000),
        }).catch(() => undefined);
      } finally {
        if (await sessionFileExists(sessionPath).catch(() => true)) activeSessions.set(sessionPath, "open");
        else activeSessions.delete(sessionPath);
        await releaseLock?.();
      }
      throw error;
    }
  }

  /** Performs an action in a persistent session and returns the refreshed tree. */
  act(actionId: number, options: ActOptions): Promise<string> {
    const args = ["act", String(actionId)];
    args.push(...optionArgs([
      ["--session-id", options.sessionId],
      ["--action", options.action],
      ["--value", options.value],
      ["--auto-outline-tokens", options.autoOutlineTokens === undefined ? undefined : String(options.autoOutlineTokens)],
      ["--section", options.section],
      ["--page", options.page === undefined ? undefined : String(options.page)],
    ]));
    if (options.outline) args.push("--outline");
    return this.run(args, runOptions(options));
  }

  /** Dumps one of the CLI's supported representations for a URL. */
  dump(url: string, options: DumpOptions = {}): Promise<string> {
    const args = commandArgs("dump", [
      ["--format", options.format],
      ["--min-words", options.minWords === undefined ? undefined : String(options.minWords)],
    ]);
    if (options.noPrune) args.push("--no-prune");
    if (options.strict) args.push("--strict");
    args.push(...treeArgs(options));
    args.splice(1, 0, url);
    return this.run(args, runOptions(options));
  }

  bench(urls: readonly string[] = [], options: BenchOptions = {}): Promise<string> {
    return this.run(["bench", ...urls, ...(options.geometry ? ["--geometry"] : [])], runOptions(options));
  }

  setup(options: SetupOptions = {}): Promise<string> {
    const args = commandArgs("setup", [["--chrome", options.chrome]]);
    if (options.force) args.push("--force");
    return this.run(args, runOptions(options));
  }

  doctor(options: DoctorOptions = {}): Promise<string> {
    return this.run(["doctor", ...(options.json ? ["--json"] : [])], runOptions(options));
  }

  stats(options: StatsOptions = {}): Promise<string> {
    const args = commandArgs("stats", [["--limit", options.limit === undefined ? undefined : String(options.limit)]]);
    if (options.json) args.push("--json");
    return this.run(args, runOptions(options));
  }

  update(options: UpdateOptions = {}): Promise<string> {
    if (!options.check) {
      return Promise.reject(new FlashbrowseError(
        "Update npm-managed flashbrowse packages with npm update @nhrbuilds/flashbrowse. Use update({ check: true }) to check the native release channel.",
        { args: ["update"], binaryPath: this.options.binaryPath ?? "flashbrowse" },
      ));
    }
    return this.run(["update", "--check"], runOptions(options));
  }

  async close(options: CloseOptions): Promise<string> {
    const env = processEnvironment(this.options.env, options.env);
    const cwd = options.cwd ?? this.options.cwd;
    const sessionPath = persistentSessionPath(options.sessionId, env, cwd);
    const args = commandArgs("close", [["--session-id", options.sessionId]]);
    if (!sessionPath) return this.run(args, runOptions(options));

    if (activeSessions.get(sessionPath) === "opening") {
      throw new Error(`Session '${options.sessionId}' is opening or closing in this process.`);
    }
    activeSessions.set(sessionPath, "opening");
    let releaseLock: (() => Promise<void>) | undefined;
    let targetFailure: { error: unknown } | undefined;
    try {
      releaseLock = await acquireSessionLock(sessionPath);
      // The attached tab is closed while its endpoint still answers. When that
      // fails, the record is still removed so the id is usable again, and the
      // failure is reported after the cleanup.
      try {
        await closeAttachedTarget(sessionPath, options.signal);
      } catch (error) {
        if (options.signal?.aborted) throw error;
        targetFailure = { error };
      }
      const output = await this.run(args, runOptions(options));
      if (targetFailure) throw targetFailure.error;
      return output;
    } finally {
      const stillExists = await sessionFileExists(sessionPath).catch(() => true);
      if (stillExists) activeSessions.set(sessionPath, "open");
      else activeSessions.delete(sessionPath);
      await releaseLock?.();
    }
  }

  /** Starts the MCP server with piped streams for JSON-RPC communication. */
  startMcp(options: McpOptions = {}, spawnOptions: SpawnOptions = {}): Promise<ChildProcess> {
    const args = commandArgs("mcp", [
      ["--cdp-url", options.cdpUrl],
      ["--bidi-url", options.bidiUrl],
      ["--user-data-dir", options.userDataDir],
      ["--storage-state-root", options.storageStateRoot],
      ["--file-root", options.fileRoot],
    ]);
    return this.spawn(args, {
      ...spawnOptions,
      cwd: spawnOptions.cwd ?? options.cwd,
      env: spawnOptions.env ?? options.env,
      signal: spawnOptions.signal ?? options.signal,
      stdio: "pipe",
    });
  }

  /** Starts one MCP server process and initializes a reusable JSON-RPC client. */
  async startMcpClient(
    options: McpOptions = {},
    spawnOptions: SpawnOptions = {},
    clientOptions: McpClientOptions = {},
  ): Promise<FlashbrowseMcpClient> {
    validateMcpClientOptions(clientOptions);
    const child = await this.startMcp(options, spawnOptions);
    let mcpClient: FlashbrowseMcpClient;
    try {
      mcpClient = new FlashbrowseMcpClient(child, clientOptions);
    } catch (error) {
      child.kill("SIGTERM");
      throw error;
    }
    try {
      await mcpClient.initialize();
      return mcpClient;
    } catch (error) {
      await mcpClient.close().catch(() => {
        child.kill("SIGKILL");
      });
      throw error;
    }
  }


}
