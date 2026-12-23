import { flashbrowseClientVersion } from "../version.js";
import { EventEmitter } from "node:events";
import type { ChildProcess } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import { McpLineReader } from "../utils/mcp-line-reader.js";
import { terminateProcess } from "../utils/terminate-process.js";
import { setTimeout as delay } from "node:timers/promises";
import type {
  McpClientOptions,
  McpErrorKind,
  McpInitializeResult,
  McpListToolsResult,
  McpNotification,
  McpRequestOptions,
  McpToolCallResult,
} from "../types/index.js";

const protocolVersion = "2025-06-18";
const defaultRequestTimeoutMs = 125_000;
/**
 * The server answers `initialize` only after its attach-endpoint probe, which
 * fails on its own 15 second bound. Waiting longer than that lets the server's
 * error, which names the endpoint, win the race against a client timeout.
 */
const defaultInitializeTimeoutMs = 20_000;
const defaultShutdownTimeoutMs = 5_000;
const defaultMaxLineBytes = 1024 * 1024;
const defaultMaxResponseLineBytes = 64 * 1024 * 1024;
const maxStderrExcerptLength = 4_000;
const maxTimerDelayMs = 2_147_483_647;

/** The defaults {@link FlashbrowseMcpClient} applies to an option it is not given. */
export const mcpClientDefaults = Object.freeze({
  requestTimeoutMs: defaultRequestTimeoutMs,
  initializeTimeoutMs: defaultInitializeTimeoutMs,
  shutdownTimeoutMs: defaultShutdownTimeoutMs,
  maxLineBytes: defaultMaxLineBytes,
  maxResponseLineBytes: defaultMaxResponseLineBytes,
});

interface McpClientEvents {
  notification: [notification: McpNotification];
  transportError: [error: FlashbrowseMcpError];
  exit: [result: { code: number | null; signal: NodeJS.Signals | null }];
}

interface PendingRequest {
  method: string;
  resolve(value: unknown): void;
  reject(error: Error): void;
  timer?: NodeJS.Timeout;
  signal?: AbortSignal;
  abortListener?: () => void;
}

function positiveInteger(value: number | undefined, fallback: number, label: string): number {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || value < 1) throw new RangeError(`${label} must be a positive safe integer.`);
  return value;
}

function timeoutDuration(value: number | undefined, fallback: number, label: string): number {
  const duration = positiveInteger(value, fallback, label);
  if (duration > maxTimerDelayMs) throw new RangeError(`${label} must not exceed ${maxTimerDelayMs} ms.`);
  return duration;
}

export function validateMcpClientOptions(options: McpClientOptions): void {
  timeoutDuration(options.requestTimeoutMs, defaultRequestTimeoutMs, "requestTimeoutMs");
  timeoutDuration(options.initializeTimeoutMs, defaultInitializeTimeoutMs, "initializeTimeoutMs");
  timeoutDuration(options.shutdownTimeoutMs, defaultShutdownTimeoutMs, "shutdownTimeoutMs");
  positiveInteger(options.maxLineBytes, defaultMaxLineBytes, "maxLineBytes");
  positiveInteger(options.maxResponseLineBytes, options.maxLineBytes ?? defaultMaxResponseLineBytes, "maxResponseLineBytes");
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function abortError(reason: unknown): Error {
  if (reason instanceof Error) return reason;
  const error = new Error(typeof reason === "string" ? reason : "The operation was aborted.");
  error.name = "AbortError";
  return error;
}

/** An MCP transport or JSON-RPC error returned by the flashbrowse server. */
export class FlashbrowseMcpError extends Error {
  readonly code?: number;
  readonly method?: string;
  readonly data?: unknown;
  readonly stderr?: string;
  /**
   * The stable class the server puts in `error.data.kind`, when it sent one.
   * The union names the classes this release knows; the server adds one without
   * a breaking change, so match the string rather than assuming it is closed.
   */
  readonly kind?: McpErrorKind | (string & {});

  constructor(message: string, options: { code?: number; method?: string; data?: unknown; stderr?: string; cause?: unknown } = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "FlashbrowseMcpError";
    this.code = options.code;
    this.method = options.method;
    this.data = options.data;
    this.stderr = options.stderr;
    const kind = asRecord(options.data)?.kind;
    if (typeof kind === "string") this.kind = kind;
  }
}

/** A persistent MCP stdio connection to one flashbrowse server process. */
export class FlashbrowseMcpClient extends EventEmitter<McpClientEvents> {
  private readonly requestTimeoutMs: number;
  private readonly initializeTimeoutMs: number;
  private readonly shutdownTimeoutMs: number;
  private readonly maxLineBytes: number;
  private readonly maxResponseLineBytes: number;
  private readonly pending = new Map<number, PendingRequest>();
  private readonly drainWaiters = new Set<() => void>();
  private readonly exitPromise: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
  private resolveExit!: (result: { code: number | null; signal: NodeJS.Signals | null }) => void;
  private readonly lineReader: McpLineReader;
  private readonly stderrDecoder = new StringDecoder("utf8");
  private stderrTail = "";
  private nextRequestId = 1;
  private initialized = false;
  private initialization?: Promise<McpInitializeResult>;
  private closing = false;
  private processExited = false;
  private processExit?: { code: number | null; signal: NodeJS.Signals | null };
  private stdoutEnded = false;
  private processExitFinalized = false;
  private streamsClosed = false;
  private closePromise?: Promise<void>;
  private transportError?: FlashbrowseMcpError;

  constructor(readonly child: ChildProcess, options: McpClientOptions = {}) {
    super();
    this.requestTimeoutMs = timeoutDuration(options.requestTimeoutMs, defaultRequestTimeoutMs, "requestTimeoutMs");
    this.initializeTimeoutMs = timeoutDuration(options.initializeTimeoutMs, defaultInitializeTimeoutMs, "initializeTimeoutMs");
    this.shutdownTimeoutMs = timeoutDuration(options.shutdownTimeoutMs, defaultShutdownTimeoutMs, "shutdownTimeoutMs");
    this.maxLineBytes = positiveInteger(options.maxLineBytes, defaultMaxLineBytes, "maxLineBytes");
    this.maxResponseLineBytes = positiveInteger(
      options.maxResponseLineBytes,
      options.maxLineBytes ?? defaultMaxResponseLineBytes,
      "maxResponseLineBytes",
    );
    this.lineReader = new McpLineReader(this.maxResponseLineBytes);
    if (!child.stdin || !child.stdout || !child.stderr) {
      throw new TypeError("The MCP child process must have piped stdin, stdout, and stderr streams.");
    }

    this.exitPromise = new Promise((resolve) => { this.resolveExit = resolve; });
    child.stdout.on("data", (chunk: Buffer | string) => this.readStdout(Buffer.from(chunk)));
    child.stdout.once("end", () => this.handleStdoutEnd());
    child.stderr.on("data", (chunk: Buffer | string) => this.readStderr(Buffer.from(chunk)));
    child.stdin.on("error", (error) => this.failTransport(this.transportFailure("MCP server stdin failed.", error)));
    child.stdout.on("error", (error) => this.failTransport(this.transportFailure("MCP server stdout failed.", error)));
    child.stderr.on("error", (error) => this.failTransport(this.transportFailure("MCP server stderr failed.", error)));
    child.once("error", (error) => this.failTransport(this.transportFailure("Could not run the MCP server.", error)));
    child.once("exit", (code, signal) => this.handleProcessExit(code, signal));
    child.once("close", () => this.handleStreamsClose());
    if (child.exitCode !== null || child.signalCode !== null) {
      this.handleProcessExit(child.exitCode, child.signalCode);
    }
  }

  /** Completes the MCP initialize exchange and enables requests. */
  async initialize(): Promise<McpInitializeResult> {
    if (this.initialization) return this.initialization;
    this.initialization = this.initializeProcess();
    return this.initialization;
  }

  private async initializeProcess(): Promise<McpInitializeResult> {
    const result = await this.requestRaw<McpInitializeResult>("initialize", {
      protocolVersion,
      capabilities: {},
      clientInfo: { name: "flashbrowse-js", version: flashbrowseClientVersion },
    }, { timeoutMs: this.initializeTimeoutMs });

    if (typeof result?.protocolVersion !== "string" || !result.protocolVersion) {
      throw new FlashbrowseMcpError("The MCP server returned an invalid initialize result.", { method: "initialize" });
    }
    if (result.protocolVersion !== protocolVersion) {
      throw new FlashbrowseMcpError(`The MCP server selected unsupported protocol version '${result.protocolVersion}'.`, { method: "initialize" });
    }
    if (!asRecord(result.capabilities) || !asRecord(result.serverInfo)
      || typeof result.serverInfo.name !== "string" || typeof result.serverInfo.version !== "string") {
      throw new FlashbrowseMcpError("The MCP server returned an invalid initialize result.", { method: "initialize" });
    }
    await this.notifyRaw("notifications/initialized");
    this.initialized = true;
    return result;
  }

  /** Sends a JSON-RPC request over the persistent MCP connection. */
  request<T = unknown>(method: string, params?: Record<string, unknown>, options: McpRequestOptions = {}): Promise<T> {
    if (!this.initialized) return Promise.reject(new Error("The MCP client is not initialized."));
    return this.requestRaw<T>(method, params, options);
  }

  /** Sends a JSON-RPC notification over the persistent MCP connection. */
  notify(method: string, params?: Record<string, unknown>): Promise<void> {
    if (!this.initialized) return Promise.reject(new Error("The MCP client is not initialized."));
    return this.notifyRaw(method, params);
  }

  /** Returns one page of server tools. Use request for cursor pagination. */
  listTools(params: { cursor?: string } = {}, options: McpRequestOptions = {}): Promise<McpListToolsResult> {
    return this.request<McpListToolsResult>("tools/list", params, options);
  }

  /** Calls any MCP tool exposed by the server. */
  callTool(name: string, args: Record<string, unknown> = {}, options: McpRequestOptions = {}): Promise<McpToolCallResult> {
    if (!name.trim()) return Promise.reject(new TypeError("Tool name must not be empty."));
    return this.request<McpToolCallResult>("tools/call", { name, arguments: args }, options);
  }

  /** Waits for in-flight requests, closes stdin, and stops the server if needed. */
  close(): Promise<void> {
    if (this.closePromise) return this.closePromise;
    this.closing = true;
    this.closePromise = this.closeProcess();
    return this.closePromise;
  }

  private async requestRaw<T>(method: string, params: Record<string, unknown> | undefined, options: McpRequestOptions): Promise<T> {
    if (!method.trim()) throw new TypeError("MCP method must not be empty.");
    if (this.closing) throw new FlashbrowseMcpError("The MCP client is closing.", { method });
    if (this.transportError) throw this.transportError;
    if (this.processExited) throw new FlashbrowseMcpError("The MCP server process has exited.", { method });
    const timeoutMs = timeoutDuration(options.timeoutMs, this.requestTimeoutMs, "timeoutMs");
    if (options.signal?.aborted) throw abortError(options.signal.reason);
    if (this.nextRequestId > Number.MAX_SAFE_INTEGER) throw new FlashbrowseMcpError("The MCP request ID limit has been reached.", { method });

    const id = this.nextRequestId++;
    const response = new Promise<T>((resolve, reject) => {
      const entry: PendingRequest = { method, resolve: (value) => resolve(value as T), reject };
      const finish = (error: Error): void => this.finishPending(id, () => reject(error));
      entry.timer = setTimeout(() => {
        const error = new FlashbrowseMcpError(`MCP request '${method}' timed out after ${timeoutMs} ms.`, { method });
        finish(error);
        void this.notifyRaw("notifications/cancelled", { requestId: id, reason: error.message }).catch(() => undefined);
      }, timeoutMs);
      entry.timer.unref();
      if (options.signal) {
        entry.signal = options.signal;
        entry.abortListener = () => {
          const error = abortError(options.signal?.reason);
          finish(error);
          void this.notifyRaw("notifications/cancelled", { requestId: id, reason: error.message }).catch(() => undefined);
        };
        options.signal.addEventListener("abort", entry.abortListener, { once: true });
      }
      this.pending.set(id, entry);
    });

    void this.writeMessage({ jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) }).catch((error: unknown) => {
      const entry = this.pending.get(id);
      if (entry) this.finishPending(id, () => entry.reject(error instanceof Error ? error : new Error(String(error))));
    });
    return response;
  }

  private async notifyRaw(method: string, params?: Record<string, unknown>): Promise<void> {
    if (this.closing) throw new FlashbrowseMcpError("The MCP client is closing.", { method });
    if (this.transportError) throw this.transportError;
    if (!method.trim()) throw new TypeError("MCP method must not be empty.");
    await this.writeMessage({ jsonrpc: "2.0", method, ...(params === undefined ? {} : { params }) });
  }

  private writeMessage(message: Record<string, unknown>): Promise<void> {
    const input = this.child.stdin;
    if (!input || input.destroyed || input.writableEnded) {
      const error = this.transportFailure("MCP server stdin is closed.");
      this.failTransport(error);
      return Promise.reject(error);
    }
    let serialized: string | undefined;
    try {
      serialized = JSON.stringify(message);
    } catch (cause) {
      return Promise.reject(new TypeError("MCP message parameters must be JSON serializable.", { cause }));
    }
    if (!serialized || serialized[0] !== "{") {
      return Promise.reject(new TypeError("MCP message must serialize to a JSON object."));
    }
    const line = `${serialized}\n`;
    if (Buffer.byteLength(line) > this.maxLineBytes) {
      return Promise.reject(new FlashbrowseMcpError(`MCP message exceeds the ${this.maxLineBytes} byte line limit.`));
    }
    return new Promise<void>((resolve, reject) => {
      const fail = (cause: unknown): void => {
        const error = this.transportFailure("Could not write to MCP server stdin.", cause);
        this.failTransport(error);
        reject(error);
      };
      try {
        input.write(line, "utf8", (error) => error ? fail(error) : resolve());
      } catch (error) {
        fail(error);
      }
    });
  }

  private readStdout(chunk: Buffer): void {
    let lines: Buffer[];
    try {
      lines = this.lineReader.push(chunk);
    } catch (error) {
      this.failTransport(this.transportFailure(error instanceof Error ? error.message : String(error)));
      return;
    }
    for (const line of lines) {
      this.readMessage(line);
      if (this.transportError) return;
    }
  }

  private readMessage(line: Buffer): void {
    const content = line.length > 0 && line[line.length - 1] === 0x0d ? line.subarray(0, -1) : line;
    if (content.length === 0) {
      this.failTransport(this.transportFailure("MCP server emitted an empty protocol line."));
      return;
    }
    let message: unknown;
    try {
      message = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(content)) as unknown;
    } catch (error) {
      this.failTransport(this.transportFailure("MCP server emitted invalid JSON on stdout.", error));
      return;
    }
    const record = asRecord(message);
    if (!record || record.jsonrpc !== "2.0") {
      this.failTransport(this.transportFailure("MCP server emitted an invalid JSON-RPC message."));
      return;
    }
    if (typeof record.method === "string") {
      if (Object.hasOwn(record, "id")) {
        if (typeof record.id !== "string" && typeof record.id !== "number") {
          this.failTransport(this.transportFailure("MCP server request has an invalid JSON-RPC ID."));
          return;
        }
        void this.writeMessage({
          jsonrpc: "2.0",
          id: record.id,
          error: { code: -32601, message: `Client method '${record.method}' is not supported.` },
        }).catch((error: unknown) => this.failTransport(this.transportFailure("Could not answer an MCP server request.", error)));
      } else {
        const params = Object.hasOwn(record, "params") ? asRecord(record.params) : undefined;
        if (Object.hasOwn(record, "params") && !params) {
          this.failTransport(this.transportFailure("MCP server notification parameters must be an object."));
          return;
        }
        this.emit("notification", { method: record.method, ...(params ? { params } : {}) });
      }
      return;
    }
    if (!Object.hasOwn(record, "id") || (typeof record.id !== "number" && typeof record.id !== "string")) {
      this.failTransport(this.transportFailure("MCP server emitted an invalid JSON-RPC response."));
      return;
    }
    const entry = typeof record.id === "number" ? this.pending.get(record.id) : undefined;
    if (!entry) return;
    const hasError = Object.hasOwn(record, "error");
    const hasResult = Object.hasOwn(record, "result");
    if (hasError === hasResult) {
      this.finishPending(Number(record.id), () => entry.reject(this.transportFailure("MCP server response must contain exactly one result or error.")));
      return;
    }
    if (hasError) {
      const remoteError = asRecord(record.error);
      if (!remoteError || !Number.isSafeInteger(remoteError.code) || typeof remoteError.message !== "string") {
        this.finishPending(Number(record.id), () => entry.reject(this.transportFailure("MCP server returned an invalid JSON-RPC error.")));
        return;
      }
      this.finishPending(Number(record.id), () => entry.reject(new FlashbrowseMcpError(remoteError.message as string, {
        code: remoteError.code as number,
        method: entry.method,
        data: remoteError.data,
        stderr: this.stderrTail || undefined,
      })));
      return;
    }
    this.finishPending(Number(record.id), () => entry.resolve(record.result));
  }

  private readStderr(chunk: Buffer): void {
    this.appendStderr(this.stderrDecoder.write(chunk));
  }

  private handleProcessExit(code: number | null, signal: NodeJS.Signals | null): void {
    if (this.processExited) return;
    this.processExited = true;
    this.processExit = { code, signal };
    this.resolveExit({ code, signal });
    if (this.closing) {
      this.emit("exit", { code, signal });
      return;
    }
    if (this.stdoutEnded) this.finalizeProcessExit();
    this.emit("exit", { code, signal });
  }

  private handleStdoutEnd(): void {
    this.stdoutEnded = true;
    if (this.lineReader.hasIncompleteLine) {
      this.lineReader.reset();
      this.failTransport(this.transportFailure("MCP server ended stdout with an incomplete protocol line."));
    }
    if (this.processExited && !this.closing) this.finalizeProcessExit();
  }

  private finalizeProcessExit(): void {
    if (this.processExitFinalized || !this.processExit || this.closing) return;
    this.processExitFinalized = true;
    const { code, signal } = this.processExit;
    const message = code === 0
      ? "The MCP server exited unexpectedly."
      : `The MCP server exited with code ${code ?? "unknown"}${signal ? ` after ${signal}` : ""}.`;
    this.failTransport(this.transportFailure(message));
  }

  private handleStreamsClose(): void {
    if (this.streamsClosed) return;
    this.streamsClosed = true;
    this.appendStderr(this.stderrDecoder.end());
  }

  private appendStderr(text: string): void {
    if (text) this.stderrTail = `${this.stderrTail}${text}`.slice(-maxStderrExcerptLength);
  }

  private finishPending(id: number, settle: () => void): void {
    const entry = this.pending.get(id);
    if (!entry) return;
    if (entry.timer) clearTimeout(entry.timer);
    if (entry.signal && entry.abortListener) entry.signal.removeEventListener("abort", entry.abortListener);
    this.pending.delete(id);
    settle();
    if (this.pending.size === 0) {
      for (const notify of this.drainWaiters) notify();
      this.drainWaiters.clear();
    }
  }

  private failTransport(error: FlashbrowseMcpError): void {
    if (this.transportError) return;
    this.transportError = error;
    for (const [id, entry] of [...this.pending]) this.finishPending(id, () => entry.reject(error));
    if (!this.closing && this.child.exitCode === null && !this.child.killed) terminateProcess(this.child);
    this.emit("transportError", error);
  }

  private transportFailure(message: string, cause?: unknown): FlashbrowseMcpError {
    return new FlashbrowseMcpError(message, {
      stderr: this.stderrTail || undefined,
      ...(cause === undefined ? {} : { cause }),
    });
  }

  private async closeProcess(): Promise<void> {
    await this.waitForPending(this.shutdownTimeoutMs);
    if (this.pending.size > 0) {
      const error = new FlashbrowseMcpError("The MCP client closed while requests were still in flight.", { stderr: this.stderrTail || undefined });
      for (const [id, entry] of [...this.pending]) {
        void this.writeMessage({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: id, reason: error.message } }).catch(() => undefined);
        this.finishPending(id, () => entry.reject(error));
      }
    }
    this.child.stdin?.end();
    const exited = await Promise.race([
      this.exitPromise.then((result) => ({ result })),
      delay(this.shutdownTimeoutMs, undefined, { ref: false }).then(() => ({ result: undefined })),
    ]);
    if (exited.result) {
      await this.closeStreamsBounded();
      return;
    }
    terminateProcess(this.child);
    const terminated = await Promise.race([
      this.exitPromise.then(() => true),
      delay(250, false, { ref: false }),
    ]);
    if (!terminated) {
      terminateProcess(this.child, "SIGKILL");
      await Promise.race([
        this.exitPromise,
        delay(250, undefined, { ref: false }),
      ]);
    }
    await this.closeStreamsBounded();
  }

  private async closeStreamsBounded(): Promise<void> {
    if (this.streamsClosed) return;
    await new Promise<void>((resolve) => {
      const onClose = (): void => {
        clearTimeout(timeout);
        resolve();
      };
      const timeout = setTimeout(() => {
        this.child.off("close", onClose);
        resolve();
      }, 250);
      timeout.unref();
      this.child.once("close", onClose);
    });
    if (!this.streamsClosed) {
      this.child.stdin?.destroy();
      this.child.stdout?.destroy();
      this.child.stderr?.destroy();
      this.handleStreamsClose();
    }
  }

  private async waitForPending(timeoutMs: number): Promise<void> {
    if (this.pending.size === 0) return;
    await new Promise<void>((resolve) => {
      const done = (): void => {
        clearTimeout(timer);
        this.drainWaiters.delete(done);
        resolve();
      };
      const timer = setTimeout(done, timeoutMs);
      timer.unref();
      this.drainWaiters.add(done);
    });
  }
}
