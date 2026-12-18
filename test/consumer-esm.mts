import {
  Flashbrowse,
  FlashbrowseMcpClient,
  FlashbrowseMcpError,
  type BenchOptions,
  type BrowserAction,
  type DumpOptions,
  type McpClientOptions,
  type McpListToolsResult,
  type McpNotification,
  type McpToolCallResult,
  type OpenOptions,
  type OutlineOptions,
  type ResourcePolicy,
  type SetupOptions,
  type TreeFormat,
  type TreeRenderOptions,
} from "@nhrbuilds/flashbrowse";

const policy: ResourcePolicy = "text-only";
const browser = new Flashbrowse({ resourcePolicy: policy, noSandbox: true, allowFile: false, treeFormat: "compact" });
const result: Promise<string> = browser.open("https://example.com");
const treeOptions: TreeRenderOptions = { geometry: true, maxDepth: 4, target: 12, out: "tree.txt", outline: true, autoOutlineTokens: 4_000, section: "s2" };
const openOptions: OpenOptions = { ...treeOptions, sessionId: "example-session" };
const dumpOptions: DumpOptions = { format: "axtree", noPrune: true, strict: true, minWords: 5, ...treeOptions };
const tapAction: BrowserAction = "tap";
const benchOptions: BenchOptions = { geometry: true };
const setupOptions: SetupOptions = { force: true, chrome: "full" };
const treeFormat: TreeFormat = "text";
const mcpOptions: McpClientOptions = { requestTimeoutMs: 125_000, initializeTimeoutMs: 20_000 };
const mcpClient: Promise<FlashbrowseMcpClient> = browser.startMcpClient({}, {}, mcpOptions);
const mcpError: FlashbrowseMcpError | undefined = undefined;
const opened: Promise<string> = browser.open("https://example.com", openOptions);
const dumped: Promise<string> = browser.dump("https://example.com", dumpOptions);
const outlineOptions: OutlineOptions = { outline: true, autoOutlineTokens: 1_500, section: "s1" };
const tapped: Promise<string> = browser.act(3, { sessionId: "example-session", action: tapAction, ...outlineOptions });
const benched: Promise<string> = browser.bench(["https://example.com"], benchOptions);
const setup: Promise<string> = browser.setup(setupOptions);
void result;
void treeFormat;
void opened;
void dumped;
void tapped;
void benched;
void setup;
void mcpError;
void mcpClient.then(async (mcp) => {
  mcp.on("notification", (notification) => {
    const received: McpNotification = notification;
    void received;
  });
  const tools: Promise<McpListToolsResult> = mcp.listTools();
  const toolResult: Promise<McpToolCallResult> = mcp.callTool("browser_open", { url: "https://example.com" });
  const genericResult: Promise<{ value: string }> = mcp.request("example/result");
  await Promise.all([tools, toolResult, genericResult]);
  await mcp.close();
});
