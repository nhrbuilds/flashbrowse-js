import type { ChildProcess } from "node:child_process";
import { FlashbrowseError } from "../errors.js";
import { FlashbrowseMcpClient, validateMcpClientOptions } from "../services/mcp-client.js";
import { optionArgs } from "../utils/cli-args.js";
import { BinaryResolver } from "../services/binary-resolver.js";
import { FlashbrowseProcess } from "../services/process-runner.js";
import { processEnvironment, runOptions } from "../utils/environment.js";
import { activeSessions, acquireSessionLock, closeAttachedTarget, persistentSessionPath, sessionFileExists } from "../services/session-state.js";
import type {
  ActOptions,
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
    if (!sessionId || !sessionPath) return this.run(args, runOptions(options));
    let releaseLock: (() => Promise<void>) | undefined;
    try {
      releaseLock = await acquireSessionLock(sessionPath);
    } catch (error) {
      activeSessions.delete(sessionPath);
      throw error;
    }
    try {
      if (await sessionFileExists(sessionPath)) {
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
        let targetClosed = true;
        try {
          await closeAttachedTarget(sessionPath, AbortSignal.timeout(1_000));
        } catch {
          targetClosed = false;
        }
        if (targetClosed) {
          await this.run(commandArgs("close", [["--session-id", sessionId]]), {
            cwd: options.cwd ?? this.options.cwd,
            env: options.env,
            maxOutputBytes: 4_096,
            signal: AbortSignal.timeout(1_000),
          }).catch(() => undefined);
        }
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
    ]));
    return this.run(args, runOptions(options));
  }

  /** Dumps one of the CLI's supported representations for a URL. */
  dump(url: string, options: DumpOptions = {}): Promise<string> {
    const args = commandArgs("dump", [["--format", options.format]]);
    if (options.noPrune) args.push("--no-prune");
    args.splice(1, 0, url);
    return this.run(args, runOptions(options));
  }

  bench(urls: readonly string[] = [], options: RunOptions = {}): Promise<string> {
    return this.run(["bench", ...urls], options);
  }

  setup(options: SetupOptions = {}): Promise<string> {
    return this.run(["setup", ...(options.force ? ["--force"] : [])], runOptions(options));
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
    try {
      releaseLock = await acquireSessionLock(sessionPath);
      await closeAttachedTarget(sessionPath, options.signal);
      return await this.run(args, runOptions(options));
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
