/** Splits MCP stdio output into newline terminated, size limited frames. */
export class McpLineReader {
  private readonly chunks: Buffer[] = [];
  private lineBytes = 0;

  constructor(private readonly maxLineBytes: number) {}

  push(chunk: Buffer): Buffer[] {
    const lines: Buffer[] = [];
    let start = 0;
    while (start < chunk.length) {
      const newline = chunk.indexOf(0x0a, start);
      const end = newline === -1 ? chunk.length : newline;
      const fragment = chunk.subarray(start, end);
      const newlineBytes = newline === -1 ? 0 : 1;
      if (this.lineBytes + fragment.length + newlineBytes > this.maxLineBytes) {
        throw new Error(`MCP server message exceeds the ${this.maxLineBytes} byte line limit.`);
      }
      if (fragment.length > 0) {
        this.chunks.push(fragment);
        this.lineBytes += fragment.length;
      }
      if (newline === -1) break;
      lines.push(Buffer.concat(this.chunks, this.lineBytes));
      this.chunks.length = 0;
      this.lineBytes = 0;
      start = newline + 1;
    }
    return lines;
  }

  get hasIncompleteLine(): boolean {
    return this.lineBytes > 0;
  }

  reset(): void {
    this.chunks.length = 0;
    this.lineBytes = 0;
  }
}
