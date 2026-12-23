import type { FlashbrowseOptions, TreeRenderOptions } from "../types/index.js";

function appendValue(args: string[], flag: string, value: string | undefined): void {
  if (value !== undefined) {
    if (value.length === 0 || value.startsWith("-")) {
      args.push(`${flag}=${value}`);
    } else {
      args.push(flag, value);
    }
  }
}

export function globalArgs(options: FlashbrowseOptions): string[] {
  const args: string[] = [];
  appendValue(args, "--engine", options.engine);
  appendValue(args, "--chrome-path", options.chromePath);
  appendValue(args, "--firefox-path", options.firefoxPath);
  appendValue(args, "--chrome-variant", options.chromeVariant);
  appendValue(args, "--resource-policy", options.resourcePolicy);
  appendValue(args, "--wss-ca-file", options.wssCaFile);
  if (options.wssInsecure) args.push("--wss-insecure");

  if (options.textOnly) args.push("--text-only");
  if (options.fullRender) args.push("--full-render");
  appendValue(args, "--stealth-profile", options.stealthProfile);
  // These two take an optional boolean and only accept the joined form, so the
  // value is always spelled out: `--no-sandbox=false` has to reach the browser.
  if (options.noSandbox !== undefined) args.push(`--no-sandbox=${options.noSandbox ? "true" : "false"}`);
  if (options.allowFile !== undefined) args.push(`--allow-file=${options.allowFile ? "true" : "false"}`);
  if (options.allowLinkLocal !== undefined) args.push(`--allow-link-local=${options.allowLinkLocal ? "true" : "false"}`);
  appendValue(args, "--tree-format", options.treeFormat);
  if (options.verbose) args.push("--verbose");
  appendValue(args, "--log-format", options.logFormat);
  return args;
}

export function optionArgs(
  pairs: ReadonlyArray<readonly [flag: string, value: string | undefined]>,
): string[] {
  const args: string[] = [];
  for (const [flag, value] of pairs) appendValue(args, flag, value);
  return args;
}

/** Arguments for the flags that shape a rendered tree, shared by `open` and `dump`. */
export function treeArgs(options: TreeRenderOptions): string[] {
  const args: string[] = [];
  if (options.geometry) args.push("--geometry");
  args.push(...optionArgs([
    ["--max-depth", options.maxDepth === undefined ? undefined : String(options.maxDepth)],
    ["--target", options.target === undefined ? undefined : String(options.target)],
    ["--out", options.out],
    ["--auto-outline-tokens", options.autoOutlineTokens === undefined ? undefined : String(options.autoOutlineTokens)],
    ["--section", options.section],
    ["--page", options.page === undefined ? undefined : String(options.page)],
  ]));
  if (options.outline) args.push("--outline");
  return args;
}
