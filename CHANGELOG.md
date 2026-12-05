# Changelog

## 0.9.0

### Added
- `ctk db prune [--dry-run] [--vacuum]` and automatic retention after each server startup sync: full transcript text (`turn_content`) is kept 14 days, per-turn telemetry (`token_events`, `turn_tool_calls`, `turn_file_changes`, `turn_hooks`) 90 days. Tunable with the settings `telemetry.contentDays` / `telemetry.otherDays`. Session totals (cost history, statusline) are never pruned.
- PreToolUse hint: a Bash `grep`/`rg` for one camel/Pascal-case identifier in an indexed project suggests `ctk understand` / `ctk index callers` (max 3 per session, `CTK_HOOK_SYMBOL_HINT=0` disables).
- MCP server `instructions`, and `_meta["anthropic/alwaysLoad"]` on `ctk_understand`, `ctk_callers`, `mem_recall` and `mem_save` so Claude Code tool search does not defer them.
- `.ctk/risk.json` accepts `exclude` globs, added to the defaults.

### Changed
- `ctk risk` scores only hand-written source: docs, config, CI files, lockfiles and generated code no longer count toward spread, churn or touched symbols.
- The SessionStart reminder names the CLI commands usable from Bash, only in indexed projects, and lists the titles of this project's 3 newest memories instead of 300 bytes of raw JSON from every project.
- `claude-dist/CLAUDE.md` went from 9.4 KB to 1.5 KB and `persona.md` from 2.2 KB to 0.5 KB; the hook, model-routing and risk reference moved to `docs/hooks.md`.

### Fixed
- `ctk understand` and `ctk index find|deps|callers|map` returned nothing when run from a subdirectory. CLI and MCP now climb to the nearest indexed ancestor (`--cwd` overrides) and fail with the fix when there is none. `ctk_slice` accepts `cwd`.
- The stale-state purge only removed `*.warned`: `.nagged` markers and per-session counter dirs accumulated forever.

### Removed
- Unregistered MCP handlers `ctk_model`, `ctk_git_log`, `ctk_git_changed`.

## 0.8.0

### Changed
- `ctk risk` and MCP `ctk_risk` measure the working tree by default: uncommitted edits and untracked (not ignored) files count, since risk is read before committing. `--committed` (MCP `committed: true`) keeps the old commits-only read.

### Fixed
- `ctk risk` printed `DIRECT (score 0.00)` with nothing touched when the changes were not committed yet or the project was never indexed, which read as a real measurement. It now prints the scope and the files and lines measured, plus a `Note:` when the diff is empty, when the project has no index, or when changed source files map to no indexed symbol (stale index). MCP results carry the same `notes`.

## 0.7.0

### Added
- Team vault: share reviewed memories through a git knowledge repo. `ctk mem team <repo>` configures it, `ctk mem promote <id...>` scans for secrets and opens a PR, `ctk mem pull` imports what was merged as scope `team`.
- `promote` only accepts memories from projects whose git owner the team vault allows (`ctk-team.json`, default: the knowledge repo owner).
- Memories record `ticket`, `author`, `commit_sha` and `git_branch`. The ticket is taken from the branch name (`[A-Z]{2,6}-[0-9]+`).
- `ctk mem recall --ticket [id]` and MCP `mem_recall({ ticket })` search a ticket across projects. MCP `mem_save` accepts `ticket`.

### Notes
- Existing vaults gain the new columns automatically on first open; older dumps still import.

## 0.6.1

### Fixed
- Python files larger than 32 KB failed to index with `Invalid argument` (node-tree-sitter's default parse buffer). The parse buffer now scales with the file, so big `models.py` / service modules are indexed.
- Python call edges were bare names the symbol graph dropped, so the code graph had 0 links and thousands of unresolved refs. Imports are now resolved to `file::symbol`: absolute (from the project root or `src/`), relative, module aliases, `from pkg import module`, `self.method()`, same-file calls and base classes (heritage). Builtins and third-party calls are omitted instead of left as unresolved ids. Re-exports through `__init__.py` and star imports are not followed.

## 0.6.0

### Added
- Codex session ingestion: Codex rollout files are parsed and synced into the metrics DB alongside Claude Code sessions, so cost/token analytics cover both agents.
- Claude Code session source with sub-agent tracking.
- Code-graph dashboard: file tree and changes panel in the sidebar, navigation and title bar, and an AI activity / session review view.

## 0.5.3

### Fixed
- `npm i -g claude-master-toolkit` looked frozen after the deprecation warnings: the optional `@huggingface/transformers` dependency pulled `onnxruntime-node`, whose postinstall silently downloads ~236MB of CUDA binaries on linux/x64. transformers.js is no longer a dependency, so the global install only builds `better-sqlite3` and tree-sitter.

### Added
- `ctk mem semantic enable`: opt-in semantic recall. Installs transformers.js into `~/.ctk/ext` with the CUDA download skipped (`ONNXRUNTIME_NODE_INSTALL=skip`), npm output visible on stderr, no stdin and a 15 min timeout, then downloads the model with progress and reindexes the vault.

### Changed
- Without transformers.js, recall is keyword-only and prints no warning. `ctk mem reindex` points to `ctk mem semantic enable` instead of a generic load failure.
- **Upgrading from ≤0.5.2 with semantic recall in use:** run `ctk mem semantic enable` once; existing vectors are kept.

## 0.5.2

### Fixed
- `ctk index build` indexed **0 files** in monorepos (pnpm/turbo/npm workspaces) and said nothing: it only looked for a `tsconfig.json` at the root, and packages keep their own. It now discovers every `tsconfig.json` / `jsconfig.json` in the tree and follows `references` (solution-style configs, e.g. Vite's). Each file is indexed once, by the closest config that includes it, under the single repo-root project, so `ctk risk` and the `ctk_*` tools work from the root and resolve cross-package edges.
- Files no tsconfig governs (a JS-only package, a project with no tsconfig at all) are indexed by a fallback project instead of being dropped. Files a tsconfig excludes stay excluded.
- A tsconfig that fails to load (e.g. a missing `extends` package) is reported in `warnings` and no longer drops its package.
- An index build that finds no source files warns on stderr and in `warnings` instead of exiting quietly. The output also lists the `tsconfigs` used.

### Changed
- TS projects are built lazily, one at a time: peak memory is bounded by the largest package instead of the sum of all, and an incremental build with no changed file parses nothing (3.4k-file monorepo: ~0.3 s instead of a full ~35 s parse).
- `coverage/` is skipped when walking the tree, and files inside dot dirs (e.g. `.claude/worktrees/`) are no longer indexed even when a tsconfig includes them.

## 0.5.1

### Fixed
- The published package was missing `claude-dist/persona.md`, so `ctk install claude` left `~/.claude/persona.md` as a dangling link and sub-agents got no persona.
- `ctk install claude` / `ctk install codex` no longer create links to files missing from the package: they warn and skip, and remove a stale link to the missing file.
- New test installs both agents from exactly the files `npm pack` publishes and fails on any dangling link, so a packaging gap is caught before release.

## 0.5.0

### Added
- Dashboard **Code Graph** view (`/code-graph`): live 3D map of the AST index at module, file or symbol level, with scope drill-down, impact view (`focus` + depth), search, branch-risk overlay and "just reindexed" highlighting. Server routes `/api/code-graph`, `/api/code-graph/projects`, `/api/code-graph/revision`, `/api/code-graph/risk`.
- Code Graph readability: names stay on screen and declutter as you zoom, nodes gather into one island per zone with the zone name at its centre, search frames the node together with its callers and deps, and an **Overview** button reframes the whole graph.

### Changed
- Git stats run `git` through `execFileSync` (no shell).

### Fixed
- Two ctk builds sharing `~/.ctk` no longer erase each other's index: only an index **older** than the running build is rebuilt. A stale long-lived process (e.g. an MCP server started before an upgrade) leaves a newer index untouched and warns on stderr, and `ctk index build` refuses to write into an index built by a newer ctk.

### Removed (breaking)
- Workflow UI in the dashboard and the `/api/plans` routes.

## 0.4.0

### Added
- `ctk_map` MCP tool and `ctk index map` CLI: repo map ranked by weighted PageRank over the call (1.0) and reference (0.5) graph, optionally centered on `focus` files/symbols, cut to a token budget (default 1024).
- SessionStart refreshes the index (incremental, detached) in ctk‑active projects, in both the bash and TypeScript hook runtimes. Toggle: `CTK_HOOK_REINDEX=0`.
- `ctk_find`, `ctk_callers`, `ctk_deps`, `ctk_understand` and `ctk_map` return an explicit error with the fix when the project is not indexed, instead of empty results.
- `signatureTruncated` on `ctk_find` matches whose signature hit the 200‑char cap.
- MCP memory tools `mem_save`, `mem_recall`, `mem_context`, `mem_get`, `mem_trace`, `mem_session` (`action: start|end|summary`, session id defaults to the current session).
- `scripts/bench/oracle.ts`: verifies bench ground truth with the TypeScript type‑checker; new homonym, alias‑import, JSX and exploration tasks.

### Changed (breaking)
- `ctk_find` returns `depsCount` / `callersCount` instead of the `deps` / `callers` lists.
- `ctk_callers` includes `definitions` only when several definitions share the name (it repeated the flat lists otherwise).
- Index schema v5: the first open clears every project's symbol index (rebuilt automatically at session start in ctk‑active projects).
- Removed the `pandorica_*` MCP aliases and the deprecated `ctk pandorica` CLI. Use the `mem_*` tools and `ctk mem`.

### Fixed
- `export const x: Type = value` (non‑function) is indexed with signature `x: Type` instead of `null`.
- Hooks and docs referenced `mem_*` MCP tools that were never registered; agents only saw `pandorica_*`.
- Memory tool output is compact JSON (was pretty‑printed).

### Removed
- Pre‑v4 index compatibility paths (missing `dep_sites` / `referrers` columns).
- Legacy client type aliases `SessionGraph` / `SessionGraphNode` (use the `*DTO` names).

## 0.3.0

- Codex support: `ctk install codex` / `ctk uninstall codex`, hooks for Codex, MCP server registration and the sandbox grant for `~/.ctk`.
- Read‑only MCP tools run unattended in `codex exec` (`readOnlyHint`).
- `ctk_callers` returns `callSites`; `ctk_deps` accepts `symbol` and caps file‑level exports.
- Indexer tracks non‑call references and file imports; `file` disambiguates same‑named symbols.
- `ctk index build` reports which files errored and why.
- Index schema v4.
