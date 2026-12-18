/** Commands the native CLI exposes, used to find the command word in an argument list. */
const COMMANDS = new Set([
  "mcp",
  "open",
  "act",
  "dump",
  "bench",
  "setup",
  "doctor",
  "stats",
  "update",
  "close",
]);

/**
 * Flags that take a value. Their value must be skipped while scanning, or a
 * value such as "firefox" would be mistaken for the command word.
 *
 * This mirrors the value-taking options in the native `Cli` struct, so it has
 * to move with it: `--tree-format`, and the tree-shaping flags the snapshot
 * options added, take a value like the rest.
 */
const VALUE_FLAGS = new Set([
  "--engine",
  "--chrome-path",
  "--firefox-path",
  "--chrome-variant",
  "--resource-policy",
  "--stealth-profile",
  "--log-format",
  "--tree-format",
  "--bidi-url",
  "--wss-ca-file",
  "--auto-outline-tokens",
  "--section",
]);

/**
 * Reports whether the arguments ask the native binary to update itself.
 *
 * The npm wrapper owns the installed binary, so a self update would replace it
 * with a copy npm does not know about. Every global flag that takes a value
 * must be listed in VALUE_FLAGS, otherwise a flag such as
 * "--engine firefox update" hides the update command from this scan and the
 * native updater runs.
 */
export function isPackageUpdate(args: readonly string[]): boolean {
  for (let index = 0; index < args.length; index++) {
    const argument = args[index];
    if (argument === undefined) continue;
    if (COMMANDS.has(argument)) return argument === "update";
    if (VALUE_FLAGS.has(argument)) {
      index++;
    } else if (!argument.startsWith("-")) {
      return false;
    }
  }

  return false;
}
