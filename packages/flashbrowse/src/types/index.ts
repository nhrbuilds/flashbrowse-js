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
/** Text grammar for a rendered tree, matching `--tree-format`. */
export type TreeFormat = "text" | "compact";
export type BrowserAction =
  | "click"
  | "tap"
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
  /** Disable the browser sandbox, or `false` to keep it on when the environment enables it. */
  noSandbox?: boolean;
  /** Allow `file://` URLs, or `false` to keep them closed when the environment allows them. */
  allowFile?: boolean;
  /**
   * Open a link-local or cloud metadata address, or `false` to keep it closed.
   * The instance metadata service answers there with the machine's credentials,
   * so it is refused by default; `FLASHBROWSE_ALLOW_LINK_LOCAL=1` does the same.
   */
  allowLinkLocal?: boolean;
  /** Text grammar for a rendered tree: `text` (default) or `compact`. */
  treeFormat?: TreeFormat;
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

/**
 * Options that select the opt-in structural outline a tree-returning command
 * renders. `open`, `dump` and `act` all take them.
 */
export interface OutlineOptions {
  /** Render a structural outline with section handles instead of the full tree. */
  outline?: boolean;
  /**
   * Return the largest payload of the tree that fits this token estimate and
   * name the rung it stopped on. A page a budget forced ends with a `page=`
   * cursor, which the `page` option continues.
   */
  autoOutlineTokens?: number;
  /** Render only this section handle, such as `s2`, from an outline. */
  section?: string;
  /**
   * Start at this line of the untruncated tree. It is the `page=` cursor a
   * paged output reports, and it cannot be combined with `outline`, which has
   * no pages.
   */
  page?: number;
}

/** Options that shape the tree `open` and `dump` render, matching the native flags. */
export interface TreeRenderOptions extends OutlineOptions {
  /** Append a bounding box to every actionable line, in viewport CSS pixels. */
  geometry?: boolean;
  /** Drop nodes deeper than this level. The output states how many were omitted. */
  maxDepth?: number;
  /** Render only this action ID and its descendants. */
  target?: number;
  /** Write the tree to this file and print one summary line instead of the tree. */
  out?: string;
}

export interface OpenOptions extends RunOptions, TreeRenderOptions {
  sessionId?: string;
  cdpUrl?: string;
  /** Attach to an existing Firefox WebDriver BiDi endpoint instead of launching. */
  bidiUrl?: string;
  userDataDir?: string;
}

export interface ActOptions extends RunOptions, OutlineOptions {
  sessionId: string;
  action?: BrowserAction;
  value?: string;
}

export interface DumpOptions extends RunOptions, TreeRenderOptions {
  format?: DumpFormat;
  noPrune?: boolean;
  /** Fail when the extraction looks incomplete. */
  strict?: boolean;
  /** Fail when the extraction carries fewer words than this. 0 does not check. */
  minWords?: number;
}

export interface BenchOptions extends RunOptions {
  /** Also measure the cost of the opt-in geometry on the same page. */
  geometry?: boolean;
}

export interface SetupOptions extends RunOptions {
  force?: boolean;
  /** Which Chromium build to download: the small headless shell (default) or full Chrome. */
  chrome?: ChromeVariant;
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
  /**
   * Timeout for MCP initialization. Defaults to 20 seconds, which outlasts the
   * server's own startup probe so the server's error wins the race.
   */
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

/**
 * The stable class of an MCP failure, from `error.data.kind`.
 *
 * A client branches on this name instead of matching the message, which is
 * prose. The set is part of the protocol surface: a new name is additive and a
 * rename is breaking, so a caller that must tolerate a class it does not know
 * handles any other string rather than assuming this list is closed.
 */
export type McpErrorKind =
  | "browser"
  | "browser_unreachable"
  | "serialization"
  | "action_not_found"
  | "action_tree_moved"
  | "action_id_exhausted"
  | "action_unavailable"
  | "action_refused"
  | "invalid_params"
  | "navigation_failed"
  | "navigation_stale"
  | "url_refused"
  | "http_auth_refused"
  | "evaluation_failed"
  | "storage_state_refused"
  | "cookie_refused"
  | "timeout"
  | "unsupported_engine"
  | "unsupported_on_engine"
  | "screenshot_marks_failed"
  | "target_not_found"
  | "target_ambiguous"
  | "target_not_actionable"
  | "select_failed"
  | "context_not_disposed"
  | "request_too_large"
  | "parse"
  | "io"
  | "internal";

/** The rung a token budget forced a tree onto, as `truncated_by` reports it. */
export type TreeSnapshotRung = "compact" | "lean" | "paged" | "outline";

/**
 * The snapshot report the native server appends to a tree it shaped.
 *
 * A tree-shaped MCP call appends one JSON object after the tree. `truncated_by`
 * names the rung a token budget stopped on, and `next_page` is the line to pass
 * as `page` to continue a paged tree. A default call shapes nothing and carries
 * no report.
 */
export interface TreeSnapshotReport {
  /** True when a depth limit, a page or an outline removed visible nodes. */
  truncated: boolean;
  omitted_nodes: number;
  omitted_text_nodes: number;
  geometry_nodes: number;
  geometry_missing: number;
  omitted_outside_scope: number;
  target_missing: boolean;
  total_nodes: number;
  total_chars: number;
  estimated_tokens: number;
  omitted_actionable_nodes: number;
  /** True when this payload is an outline rather than the full tree. */
  outline: boolean;
  /** The rung a budget forced, or null when the payload fits as asked. */
  truncated_by: TreeSnapshotRung | null;
  /** The line the next page starts at, or null when there is no next page. */
  next_page: number | null;
  /** Optional annotations the lean rung dropped. Never visible text. */
  omitted_optional: number;
}

export interface FlashbrowseErrorOptions {
  args: readonly string[];
  binaryPath: string;
  exitCode?: number | null;
  signal?: NodeJS.Signals | null;
  stderr?: string;
  cause?: unknown;
}
