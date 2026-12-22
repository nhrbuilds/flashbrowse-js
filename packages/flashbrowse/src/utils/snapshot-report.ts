import type { McpToolCallResult, TreeSnapshotReport } from "../types/index.js";

function isReport(value: unknown): value is TreeSnapshotReport {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as { truncated?: unknown; total_nodes?: unknown };
  return typeof candidate.truncated === "boolean" && typeof candidate.total_nodes === "number";
}

function textOf(entry: unknown): string | undefined {
  if (typeof entry !== "object" || entry === null) return undefined;
  const text = (entry as { text?: unknown }).text;
  return typeof text === "string" ? text : undefined;
}

function reportInText(text: string): TreeSnapshotReport | undefined {
  const lines = text.split("\n");
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = (lines[index] ?? "").trim();
    if (!line.startsWith("{") || !line.endsWith("}")) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    if (isReport(parsed)) return parsed;
  }
  return undefined;
}

/**
 * Reads the snapshot report a tree-shaped MCP call returns.
 *
 * The native server appends the report after the tree, so the report is found
 * at the end of the result text; a server that sends it as structured content
 * is read from there instead. A call that shaped nothing returns no report,
 * which is why this returns `undefined` rather than a zeroed one.
 */
export function readTreeSnapshotReport(result: McpToolCallResult): TreeSnapshotReport | undefined {
  if (isReport(result.structuredContent)) return result.structuredContent;
  const content = Array.isArray(result.content) ? result.content : [];
  for (let index = content.length - 1; index >= 0; index -= 1) {
    const text = textOf(content[index]);
    if (text === undefined) continue;
    const report = reportInText(text);
    if (report !== undefined) return report;
  }
  return undefined;
}
