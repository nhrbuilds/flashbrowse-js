import assert from "node:assert/strict";
import test from "node:test";
import { readTreeSnapshotReport } from "../packages/flashbrowse/dist/esm/index.js";
import commonJs from "../packages/flashbrowse/dist/cjs/index.js";

const report = {
  truncated: true,
  omitted_nodes: 0,
  omitted_text_nodes: 0,
  geometry_nodes: 0,
  geometry_missing: 0,
  omitted_outside_scope: 0,
  target_missing: false,
  total_nodes: 3_498,
  total_chars: 132_004,
  estimated_tokens: 41_220,
  omitted_actionable_nodes: 402,
  outline: false,
  truncated_by: "paged",
  next_page: 1_241,
  omitted_optional: 0,
};

const textResult = (text) => ({ content: [{ type: "text", text }] });

test("reads the report the native server appends after a paged tree", () => {
  const tree = [
    "# fb2 | https://example.com | Example",
    "<h1> Example",
    '<1> [1] Link: "More"',
    "... paged: 88 of 3498 lines from line 1; continue with page=1241.",
  ].join("\n");

  assert.deepEqual(readTreeSnapshotReport(textResult(`${tree}\n${JSON.stringify(report)}\n`)), report);
});

test("reads a report carried as structured content", () => {
  assert.deepEqual(readTreeSnapshotReport({ structuredContent: report }), report);
});

test("returns no report for an unshaped tree", () => {
  assert.equal(readTreeSnapshotReport(textResult("# fb2 | https://example.com | Example\n<h1> Example\n")), undefined);
  assert.equal(readTreeSnapshotReport({ content: [] }), undefined);
  assert.equal(readTreeSnapshotReport({}), undefined);
});

test("prefers the report over a JSON line the page itself rendered", () => {
  const pageData = JSON.stringify({ truncated: "no", total_nodes: "not a report" });
  const text = `# fb2 | https://example.com | Example\n${pageData}\n${JSON.stringify(report)}\n`;
  assert.deepEqual(readTreeSnapshotReport(textResult(text)), report);
});

test("skips a trailing line that is not JSON", () => {
  const text = `${JSON.stringify(report)}\n[stderr excerpt truncated]\n`;
  assert.deepEqual(readTreeSnapshotReport(textResult(text)), report);
});

test("the report reader is exported for CommonJS consumers too", () => {
  assert.equal(typeof commonJs.readTreeSnapshotReport, "function");
  assert.equal(readTreeSnapshotReport({ structuredContent: report }).next_page, commonJs.readTreeSnapshotReport({ structuredContent: report }).next_page);
});
