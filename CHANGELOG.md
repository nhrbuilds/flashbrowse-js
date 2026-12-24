# Changelog - flashbrowse-js

All notable changes to the npm wrapper. Format:
[Keep a Changelog](https://keepachangelog.com/en/1.0.0/). This project uses
stable SemVer versions. The browser controller itself is documented in the
[native flashbrowse changelog](https://github.com/nhrbuilds/flashbrowse/blob/main/CHANGELOG.md),
and each entry here names the native release the wrapper ships.

## [1.14.1] - 2026-12-24

Ships native flashbrowse `v1.14.1`, a patch release for Firefox on Windows
and for the test and CI harness around it. No wrapper surface changes: the
typed API, the argv builder, the MCP report types and the MCP error classes
are the ones 1.14.0 shipped.

### Fixed (native)

- **Firefox on Windows starts its content processes again.** A piped stdout is
  what Firefox's launcher passes on to its tab subprocesses, so giving it a
  real pipe and draining it for the life of the process replaces the `NUL`
  handle that made a tab fail to start and an `open` wait out its 60 second
  timeout. Both engines are unaffected on other platforms.
- **A navigate timeout quotes Firefox's own stderr**, so a stalled load says
  what the browser reported while waiting.
- **A release tag must point at a green push CI run**, and the macOS legs of a
  CI run queue behind each other instead of being cancelled by the hosted
  runner pool.

## [1.14.0] - 2026-12-23

Ships native flashbrowse `v1.14.0`, which refuses a cloud metadata address and
names the class of an MCP failure, and carries the wrapper's own 1.13.0
catch-up. The wrapper version now equals the native version, so the two move
on one number from here.

### Added

- **The page cursor.** `open`, `dump` and `act` take `page` (`--page N`), the
  line a paged tree reports as `page=<line>`. Native 1.13.0 cut a tree by a
  token budget into pages and the typed API had no way to continue one, so a
  caller that saw the cursor had to leave the library to follow it.
- **A typed snapshot report.** `readTreeSnapshotReport(result)` returns the
  report a tree-shaped MCP call appends as a `TreeSnapshotReport`, so
  `truncated_by` (the rung a budget stopped on) and `next_page` (the line the
  next page starts at) are read without casting out of `unknown`.
- **The link-local opt-in.** `allowLinkLocal` (`--allow-link-local`, the joined
  `true`/`false` form the option requires) opens a link-local or cloud metadata
  address. Native 1.14.0 refuses one by default because the instance metadata
  service answers on it with the machine's credentials, and
  `FLASHBROWSE_ALLOW_LINK_LOCAL=1` is the same switch. RFC1918 addresses and
  `localhost` stay reachable.
- **A typed error class.** `FlashbrowseMcpError.kind` carries the stable class
  the server sends in `error.data.kind`, typed as `McpErrorKind`: `timeout`,
  `browser`, `browser_unreachable`, `action_not_found`, `action_tree_moved`,
  `navigation_stale`, `target_not_found`, `request_too_large` and the rest of
  the documented set. A caller branches on a name instead of matching message
  text, and a class the release does not know arrives as its own string.

### Changed (documentation)

- `autoOutlineTokens` is documented as a ceiling that returns the largest
  payload which fits, through the compact, lean, paged and outline rungs, and
  names the rung in `truncated_by`, instead of the all-or-nothing outline it
  described before. `--page`, `truncated_by` and `next_page` are now
  documented, with a paging loop for the MCP client, and the global option
  lists name every real global flag in both READMEs.

## [1.6.2]

Ships native flashbrowse `v1.12.2`, a patch release for the marked capture's
omission count. No wrapper API changes.

### Fixed (native)

- **A marked capture counts every action ID it does not mark.** The omission
  count was the number of IDs past the 500-box cap, so an element with no
  measurable box and an element outside the captured region were in neither the
  mark list nor the omitted count: a 600-button page whose capture showed 417 of
  them reported 100 omitted instead of 183, and the picture looked complete. The
  count now comes from the picture, so the marks and the omitted count add up to
  the size of the action map the capture was taken from, on both engines.

The [native changelog](https://github.com/nhrbuilds/flashbrowse/blob/main/CHANGELOG.md)
has the full record.

## [1.6.1]

Ships native flashbrowse `v1.12.1`, a patch release for Firefox startup and
navigation on a loaded host. No wrapper API changes.

### Fixed (native)

- **A Firefox launch no longer fails when the browser never yields a usable
  tab.** The failure carries the attempts in order, and a browser flashbrowse
  launched is replaced once when its startup never yields an addressable
  context. An attached browser is never replaced.
- **A tab a launch had to create in the background is brought to the front
  before its first navigation**, and a navigation that still times out says
  whether the retry's activation worked and how many requests the browser
  reported, which separates a navigation the browser dropped from one nothing
  answered.
- **The Firefox test server keeps accepting after an aborted connection**,
  which on Windows used to leave the next navigation unanswered.

The [native changelog](https://github.com/nhrbuilds/flashbrowse/blob/main/CHANGELOG.md)
has the full record.

## [1.6.0]

Ships native flashbrowse `v1.12.0`. The full native record, including the
compressor, targeting and parity fixes, is in the
[native changelog](https://github.com/nhrbuilds/flashbrowse/blob/main/CHANGELOG.md);
this entry is what changes for a TypeScript, CLI, or MCP user.

### Added

- **The typed API reaches every option the CLI prints.** `noSandbox`,
  `allowFile` and `treeFormat` are constructor options, so `--no-sandbox`,
  `--allow-file` and `--tree-format` are reachable from TypeScript.
  `open` and `dump` take `geometry`, `maxDepth`, `target` and `out`; `dump`
  takes `strict` and `minWords`; `bench` takes `geometry`; `setup` takes
  `chrome`; and `BrowserAction` carries `tap`. A CommonJS consumer that sees
  the wrong option still fails to compile, which is the point.
- **Context-budget options.** `open`, `dump` and `act` take `outline`,
  `autoOutlineTokens` and `section` (`--outline`, `--auto-outline-tokens N`,
  `--section s2`), the opt-in native mode that answers a large page with a
  structural outline and section handles instead of the whole tree.
- **`BenchOptions`, `TreeRenderOptions` and `OutlineOptions` are exported** so a
  caller can type an options object once and pass it to `open`, `dump` or `act`.

### Changed

- **Initialization waits 20 seconds, not 10.** The server answers `initialize`
  only after it probes the attach endpoint, and that probe gives up on its own
  15 second bound. The client used to give up first and replace the probe's
  error, which names the endpoint, with a generic timeout.
- **`npm run check` gates the native pin.** It now runs `check:native-pin`,
  and CI compares the pin with the native repository's latest release once a
  day, so a native release that ships with no wrapper turns a build red within
  a day instead of being discovered four releases later.

### Fixed

- **CommonJS TypeScript consumers get the declarations the package promises.**
  The published `dist/cjs` carried only the root `.d.ts` files, so a consumer
  with TypeScript's default `skipLibCheck: false` failed with `TS7016` on the
  nested modules. The whole declaration tree is copied now, and both consumer
  gates compile with `skipLibCheck: false` so the packaging cannot regress
  silently.
- **`close()` works for an attached Firefox session.** The wrapper sent the
  Chrome-only `Target.closeTarget` command to WebDriver BiDi endpoints, so the
  call always failed and the record survived. It reads the recorded engine and
  leaves a Firefox session to the native `close`.
- **A session whose browser is gone no longer wedges its id.** `open()` refused
  on the session file's existence alone, so a browser that was killed left an
  id that could never be opened again through the API. It now takes the native
  decision: refuse only while the recorded browser is still that process.
- **A recycled pid no longer holds a session lock forever.** The lock records
  the writer's process start time and compares it, and restamps its own file
  while it is held, so a lock left behind by a process that no longer exists is
  taken over instead of blocking the session id. The stale window is no longer a
  limit on how long a slow `open` may hold its id.
- **A session record from a newer release is not acted on.** The reader accepts
  schema 4 and leaves a newer record to the release that wrote it instead of
  closing whatever its fields happen to name.
- **Cleaning up a failed `open` no longer skips the native `close`.** A tab that
  could not be closed used to leave the record and, for a launched session, the
  browser process behind.
- **`npx flashbrowse --tree-format compact update` is answered with the npm
  message.** `--tree-format` was missing from the list of value-taking flags,
  so its value hid the `update` command and the native self-updater ran against
  a binary npm owns.
- **`prepare:native` accepts a release archive that adds a file.** The archive
  verifier required exactly the three known entries, so publishing `SHA256SUMS`
  or a `LICENSE` in the release would have broken native preparation.

## [1.5.0]

Ships native flashbrowse `v1.11.0`, four releases ahead of the `v1.8.2` that
1.4.1 bundled. This entry is what changes for a TypeScript, CLI, or MCP user;
the [native changelog](https://github.com/nhrbuilds/flashbrowse/blob/main/CHANGELOG.md)
has the full record from 1.9.0 to 1.11.0.

### Added

- **`browser_snapshot` (MCP).** Read the page again without acting on it, with
  the `geometry`, `max_depth`, `tree_format` and `target` arguments a tree tool
  takes. A default call returns exactly the tree `browser_open` returns.
- **`--tree-format compact`.** An opt-in role-coded grammar that writes the
  same nodes, in the same order, with the same action IDs and states. On the
  34-page fixture corpus it costs 13.7 percent fewer cl100k_base tokens than
  the default (9,336 against 10,820). The default stays `text`.
- **`--target <id>`.** Render one action ID and its descendants instead of the
  whole page. An ID the current tree does not have is an explicit failure, not
  an empty tree: the CLI exits non-zero without writing the `--out` file and an
  MCP call returns an error.
- **`--out <path>`, and `filename` on the MCP tree tools.** Write the tree to a
  file and answer with one summary line (where it went, bytes, lines, action
  IDs), so a large tree costs one line of context. A path that is a symbolic
  link is refused by name.
- **`browser_open` declares `http_auth`.** The argument shipped in the native
  binary 1.4.1 bundles but was missing from `tools/list`, so no client could
  discover it.

### Changed

- **The default tree is smaller, and its shape is unchanged.** The `Title:` and
  `URL:` header, the `Role: "name"` lines and every action ID stay as they
  were. A sentence an ancestor line already carries is now printed once, and a
  plain text line that repeats the page title is no longer printed under the
  header that carries it. On the fixture corpus the tree costs 10,820
  cl100k_base tokens against 11,163 for 1.4.1.
- **MCP refuses an argument it cannot use.** All 25 tools declare
  `additionalProperties: false`, so an unknown key, a value of the wrong type,
  an out-of-range number or an unknown enum member is an invalid-params error
  that names the key, checked before a browser starts. A `timeout_ms` above the
  ceiling a tool used to cut it to is now refused instead of silently reduced:
  60000 for `browser_screenshot` and `browser_pdf`, 20000 for
  `browser_downloads`, 30000 for `browser_wait_for`. A caller that relied on
  the old leniency will see these calls fail.
- **The tree of every fixture page is recorded.** 59 pages, both grammars and
  both engines, 236 expectations in the native suite. A release can no longer
  drop, rename or reword a line without the native build failing, which is what
  keeps an upgrade from quietly changing how a page renders.

### Fixed

- **Wrong `http_auth` credentials are reported, not retried.** The native
  session used to answer every challenge with the configured credentials, so a
  server that refused them was re-challenged until Chrome gave up with
  `net::ERR_TOO_MANY_RETRIES`, and the call failed naming neither the request
  nor the credentials. Each request is answered once now, a re-challenge is
  cancelled, and the call fails with an error that says the credentials were
  refused and how many requests were.
- **The credentials belong to the origin the caller named.** A navigation to
  another origin, a subresource of another origin, or a challenge reported as
  coming from a proxy is never answered with them. A later `open` of the same
  origin is still answered.
- **A second authenticated open uses its own credentials.** The task answering
  challenges outlived the call that started it, so a second `open` on the same
  session was answered with the first call's credentials and a correct second
  pair was reported as refused. One call now owns one answerer.
- **A Firefox tab launch that loses its browsing context is attempted three
  times.** Firefox can discard the context a session is about to create, which
  arrives as `no such frame` carrying `DiscardedBrowsingContext`. Only that
  error retries, with the same 100 ms pause, and the third failure still fails
  the session rather than hiding it.

### Known limits

- **The frame completeness note can call a loading frame empty.** A child frame
  that is still arriving is reported in the `empty` bucket because a two second
  budget expired, not because the frame has no document. This is the note
  `browser_open` prints about frames it did not read. The cause is in the
  native settle loop, and the change that would fix it broke pages with a stuck
  frame, so it is not in this release.
- **The Firefox launch retry is not proved against a real discard.** No test
  forces Firefox to discard a browsing context, because the browser does that
  when it unloads a tab itself and WebDriver BiDi has no command for the state.
  The retry is proved at the protocol boundary and against the two failures
  Windows CI recorded.
- **The storage-state download wait is margin, not a fix.** The 20 second wait
  in the native suite did not come from a reproduced failure: the test passed in
  twelve runs under load with the wait put back to 5 seconds.

## Earlier releases

Versions 1.0.0 to 1.4.1 shipped between 2026-11-28 and 2026-12-10 and have no
entries here. Each one is described by its release commit in the git history
(`git log --grep "Prepare release"`), and 1.4.1 is the version this file
replaces.
