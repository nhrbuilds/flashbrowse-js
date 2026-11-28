import flashbrowse = require("@nhrbuilds/flashbrowse");

const browser = new flashbrowse.Flashbrowse({ resourcePolicy: "full-render" });
const result: Promise<string> = browser.open("https://example.com");
const options: flashbrowse.McpClientOptions = { requestTimeoutMs: 125_000 };
const client: Promise<flashbrowse.FlashbrowseMcpClient> = browser.startMcpClient({}, {}, options);
const error: flashbrowse.FlashbrowseMcpError | undefined = undefined;
void result;
void error;
void client.then(async (mcp) => {
  const tools: Promise<flashbrowse.McpListToolsResult> = mcp.listTools();
  const called: Promise<flashbrowse.McpToolCallResult> = mcp.callTool("browser_open", { url: "https://example.com" });
  await Promise.all([tools, called]);
  await mcp.close();
});
