import {
  Flashbrowse,
  FlashbrowseMcpClient,
  FlashbrowseMcpError,
  type McpClientOptions,
  type McpListToolsResult,
  type McpNotification,
  type McpToolCallResult,
  type ResourcePolicy,
} from "@nhrbuilds/flashbrowse";

const policy: ResourcePolicy = "text-only";
const browser = new Flashbrowse({ resourcePolicy: policy });
const result: Promise<string> = browser.open("https://example.com");
const mcpOptions: McpClientOptions = { requestTimeoutMs: 125_000 };
const mcpClient: Promise<FlashbrowseMcpClient> = browser.startMcpClient({}, {}, mcpOptions);
const mcpError: FlashbrowseMcpError | undefined = undefined;
void result;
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
