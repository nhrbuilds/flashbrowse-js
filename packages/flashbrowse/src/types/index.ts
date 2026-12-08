import type { StdioOptions } from "node:child_process";

/** Browser engine accepted by the flashbrowse CLI. */
export type BrowserEngine = "chrome" | "chromium" | "firefox";
/** Resource loading mode accepted by the flashbrowse CLI. */
export type ResourcePolicy = "agent-default" | "text-only" | "full-render";
export type StealthProfile = "host-native" | "windows";
export type LogFormat = "text" | "json";
/** Chromium build the native binary should prefer. */
export type ChromeVariant = "shell" | "full";
export type DumpFormat = "markdown" | "axtree" | "axtree-nested" | "raw" | "fidelity";
export type BrowserAction =
  | "click"
  | "double_click"
  | "right_click"
  | "drag_and_drop"
  | "fill"
  | "hover"
  | "press_key"
  | "scroll"
  | "select"
  | "upload";

export interface GlobalCliOptions {
  /** Browser engine: `chrome` (default) or `firefox` (WebDriver BiDi). */
  engine?: BrowserEngine;
  chromePath?: string;
  /** Explicit Firefox binary, used with `engine: "firefox"`. */
  firefoxPath?: string;
  /** Chromium build to prefer: the small headless shell or the full Chrome build. */
  chromeVariant?: ChromeVariant;
  /** PEM bundle of extra certificate authorities for an encrypted `wss://` endpoint. */
  wssCaFile?: string;
  /** Accept any certificate for an encrypted `wss://` endpoint. */
  wssInsecure?: boolean;
  textOnly?: boolean;
  fullRender?: boolean;
  resourcePolicy?: ResourcePolicy;
  stealthProfile?: StealthProfile;
  verbose?: boolean;
  logFormat?: LogFormat;
}

/** Executable, process, and global CLI configuration for a client. */
export interface FlashbrowseOptions extends GlobalCliOptions {
  binaryPath?: string;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
}

/** Per-command process settings. No timeout is added unless the caller aborts. */
export interface RunOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  signal?: AbortSignal;
  /** Maximum captured bytes for stdout and stderr separately. Defaults to 64 MiB. */
  maxOutputBytes?: number;
}

export interface SpawnOptions extends RunOptions {
  stdio?: StdioOptions;
}

export interface OpenOptions extends RunOptions {
  sessionId?: string;
  cdpUrl?: string;
  /** Attach to an existing Firefox WebDriver BiDi endpoint instead of launching. */
  bidiUrl?: string;
  userDataDir?: string;
}

export interface ActOptions extends RunOptions {
  sessionId: string;
  action?: BrowserAction;
  value?: string;
}

export interface DumpOptions extends RunOptions {
  format?: DumpFormat;
  noPrune?: boolean;
}

export interface SetupOptions extends RunOptions {
  force?: boolean;
}

export interface DoctorOptions extends RunOptions {
  json?: boolean;
}

export interface StatsOptions extends RunOptions {
  limit?: number;
  json?: boolean;
}

export interface UpdateOptions extends RunOptions {
  check?: boolean;
}

export interface CloseOptions extends RunOptions {
  sessionId: string;
}

/** Options for the long-running MCP stdio server. */
export interface McpOptions extends RunOptions {
  cdpUrl?: string;
  /** Attach to an existing Firefox WebDriver BiDi endpoint instead of launching. */
  bidiUrl?: string;
  userDataDir?: string;
  storageStateRoot?: string;
  fileRoot?: string;
}

/** Timeouts and framing limits for a managed, long-running MCP client. */
export interface McpClientOptions {
  /** Default timeout for each MCP request. Defaults to 125 seconds. */
  requestTimeoutMs?: number;
  /** Timeout for MCP initialization. Defaults to 10 seconds. */
  initializeTimeoutMs?: number;
  /** Time to wait for in-flight calls and graceful server shutdown. Defaults to 5 seconds. */
  shutdownTimeoutMs?: number;
  /** Maximum size of one outgoing message and default response limit. Defaults to 1 MiB. */
  maxLineBytes?: number;
  /** Maximum size of one server response. Defaults to 64 MiB. */
  maxResponseLineBytes?: number;
}

/** Per-request cancellation and timeout settings for the MCP client. */
export interface McpRequestOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface McpInitializeResult {
  protocolVersion: string;
  capabilities: Record<string, unknown>;
  serverInfo: { name: string; version: string; [key: string]: unknown };
  instructions?: string;
  [key: string]: unknown;
}

export interface McpNotification {
  method: string;
  params?: Record<string, unknown>;
}

export interface McpToolDefinition {
  name: string;
  title?: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface McpListToolsResult {
  tools: McpToolDefinition[];
  nextCursor?: string;
  [key: string]: unknown;
}

export interface McpToolCallResult {
  content?: unknown[];
  structuredContent?: unknown;
  isError?: boolean;
  [key: string]: unknown;
}

export interface FlashbrowseErrorOptions {
  args: readonly string[];
  binaryPath: string;
  exitCode?: number | null;
  signal?: NodeJS.Signals | null;
  stderr?: string;
  cause?: unknown;
}
