# Agent Protocol

**Server:** @cyanheads/federal-reserve-mcp-server
**Version:** 0.5.1
**Framework:** [@cyanheads/mcp-ts-core](https://www.npmjs.com/package/@cyanheads/mcp-ts-core) `^0.13.29`
**Engines:** Bun ≥1.5.0, Node ≥24.0.0
**MCP SDK:** `@modelcontextprotocol/server` ^2.6.0
**Zod:** ^4.6.7
**DuckDB:** `@duckdb/node-api` ^2.0.1-r.2
**Board HTML:** `linkedom` ^0.18.15

> **Read the framework docs first:** `node_modules/@cyanheads/mcp-ts-core/CLAUDE.md` contains the full API reference — builders, Context, error codes, exports, patterns. This file covers server-specific conventions only.

---

## What's Next?

When the user asks what to do next, what's left, or needs direction, suggest relevant options based on the current project state:

1. **Re-run the `setup` skill** — ensures CLAUDE.md, skills, structure, and metadata are populated and up to date with the current codebase
2. **Run the `design-mcp-server` skill** — if the tool/resource surface hasn't been mapped yet, work through domain design
3. **Add tools/resources/prompts** — scaffold new definitions using the `add-tool`, `add-app-tool`, `add-resource`, `add-prompt` skills
4. **Add services** — scaffold domain service integrations using the `add-service` skill
5. **Add tests** — scaffold tests for existing definitions using the `add-test` skill
6. **Field-test definitions** — exercise tools/resources/prompts with real inputs using the `field-test` skill, get a report of issues and pain points
7. **Run `devcheck`** — lint, format, typecheck, and security audit
8. **Run the `security-pass` skill** — audit handlers for MCP-specific security gaps: output injection, scope blast radius, input sinks, tenant isolation
9. **Run the `polish-docs-meta` skill** — finalize README, CHANGELOG, metadata, and agent protocol for shipping
10. **Run the `maintenance` skill** — investigate changelogs, adopt upstream changes, and sync skills after `bun update --latest`

Tailor suggestions to what's actually missing or stale — don't recite the full list every time.

---

## Domain

Query FRED and ALFRED time series, release tables, regional data, and FOMC meetings, statements and minutes. STDIO or Streamable HTTP.

The [Federal Reserve Bank of St. Louis](https://fred.stlouisfed.org/docs/api/fred/) supplies FRED, ALFRED and Maps. Credit FOMC material to the [Board of Governors of the Federal Reserve System](https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm). Keep publisher links and original names.

**Tool surface**

| Tool | Description |
|:-----|:------------|
| `fedreserve_search_series` | Match text or IDs with a paired filter and semicolon-separated tags |
| `fedreserve_get_series` | Process 50 unique IDs, or 25 with release, tag or category lookups. Notes alone stay at 50 |
| `fedreserve_get_observations` | Process 10 IDs with optional ALFRED windows, vintage labels, paging and SQL staging |
| `fedreserve_browse_categories` | Navigate children and page directly attached series |
| `fedreserve_get_release` | Match by ID or normalized name, page series and fetch publishers and schedule independently |
| `fedreserve_list_release_dates` | Page by date or group a complete window of up to 366 inclusive days by release |
| `fedreserve_get_release_table` | Browse release sections and deduplicated, parent-first table lines |
| `fedreserve_get_regional_data` | Rank actual Maps periods and regions, optionally stage the complete result |
| `fedreserve_get_fomc` | Read Board calendars, archives, statements, implementation notes and minutes |
| `fedreserve_dataframe_describe` | List active tables with provenance, expiry, schema and row counts |
| `fedreserve_dataframe_query` | Run one DuckDB SELECT with optional `register_as` |
| `fedreserve_dataframe_drop` | Drop by name, disabled unless `FRED_DATAFRAME_DROP_ENABLED=true` |

**Service boundaries**

- Startup requires `FRED_API_KEY`. All FRED and Maps attempts share one process pacer (40 per 5 seconds, 120 per minute, 10 concurrent). Honor `upstream_blocked` after a 403. Keep FRED credentials out of Board requests.
- Count supplied IDs before deduplication. `FRED_CLAMP_LIMITS=false` lowers acceptance from 100 to 50 metadata or 10 observation IDs. Enriched metadata still defers after 25. Preserve `failed` and `deferred_ids` separately.
- FRED observation values remain strings, including `"."`. Maps values are numbers or `null` when missing, and region codes are strings. Resolve metadata for the effective ALFRED interval and expose changing labels in `units_history`.
- The [design](docs/design.md) covers paging, errors, notices, staging and timeouts. The [capability reference](README.md#capability-reference) lists caller-facing limits.

**Input aliases.** FRED's own parameter names differ from two tool inputs here, so callers reaching for the upstream spelling are rewritten rather than rejected: `series_id` → `series_ids` on `fedreserve_get_series` and `fedreserve_get_observations`, `search_text` → `query` on `fedreserve_search_series`. Aliases are not advertised — `inputSchema` is identical with or without them. Declare one only where the upstream API or a sibling tool uses that exact spelling; case-style variants (`seriesIds`) are rewritten by the framework with nothing declared.

---

## Core Rules

- **Logic throws, framework catches.** Catch only to recover from an optional upstream availability failure or to translate an exact typed domain error. Preserve caller cancellation and input errors. The framework renders failures; use error factories when the code matters.
- **Use `ctx.log`** for request-scoped logging. No `console` calls.
- **Use `ctx.state`** for tenant-scoped storage. Never access persistence directly.
- **Need input the caller didn't supply?** `return ctx.requestInput(...)` and read `ctx.inputs` when the handler is re-entered. Never `await` for user input mid-handler. (`ctx.elicit` was removed in 0.12.0 — do not reference it.)
- **Secrets in env vars only** — never hardcoded.
- **Cut noise.** Add only what earns its place: no speculative generality, no guards for states the framework already prevents (Zod-validated params, classified errors), no abstraction until a third caller proves it, no option nothing sets.
- **Close the loop on issues.** When implementing work tracked by a GitHub issue, comment on the issue with what landed and close it. Do both — a comment without a close leaves stale issues open; a close without a comment leaves no record of what shipped. The comment is for future readers — state the concrete changes, not the conversation that produced them.

---

## Patterns

### Tool

Use [release tables](src/mcp-server/tools/definitions/fedreserve-get-release-table.tool.ts) for a read-only tool with a shared deadline, typed service failures and navigation notices. [Series metadata](src/mcp-server/tools/definitions/fedreserve-get-series.tool.ts) shows how to build a schema from the startup policy and retain partial successes.

Keep registration in [src/index.ts](src/index.ts). Static definitions are imported directly. Configuration-dependent tools join the same array in `setup()` before the framework builds its registry.

```ts
tools.push(
  buildFedreserveGetSeriesTool(clampLimits),
  buildFedreserveGetObservationsTool(clampLimits),
  buildFedreserveDataframeDropTool(dataframeDrop),
);
```

### Server config

```ts
// src/config/server-config.ts — lazy-parsed, separate from framework config
import { z } from '@cyanheads/mcp-ts-core';
import { parseEnvConfig } from '@cyanheads/mcp-ts-core/config';

const ServerConfigSchema = z.object({
  apiKey: z.string().describe('FRED API key from stlouisfed.org.'),
  baseUrl: z.string().url().default('https://api.stlouisfed.org/fred').describe('FRED API base URL.'),
  datasetTtlSeconds: z.coerce.number().int().positive().default(86400)
    .describe('Lifetime of a registered dataframe from creation, in seconds.'),
  dataframeDrop: z.stringbool().default(false)
    .describe('Set to true to enable fedreserve_dataframe_drop; otherwise registered as disabled.'),
  clampLimits: z.stringbool().default(true)
    .describe('Accept up to 100 IDs and defer IDs beyond each tool processing limit.'),
});

let _config: z.infer<typeof ServerConfigSchema> | undefined;
export function getServerConfig(): z.infer<typeof ServerConfigSchema> {
  _config ??= parseEnvConfig(ServerConfigSchema, {
    apiKey: 'FRED_API_KEY',
    baseUrl: 'FRED_BASE_URL',
    datasetTtlSeconds: 'FRED_DATASET_TTL_SECONDS',
    dataframeDrop: 'FRED_DATAFRAME_DROP_ENABLED',
    clampLimits: 'FRED_CLAMP_LIMITS',
  });
  return _config;
}
```

`parseEnvConfig` maps Zod schema paths → env var names so errors name the variable (`FRED_API_KEY`) not the path (`apiKey`). Throws `ConfigurationError`, which the framework prints as a clean startup banner when the call runs in `setup()`; a call at import, such as a module-scope `disabledTool()` gate, exits on the raw stack instead.

An empty string and a whole-value unsubstituted `${…}` placeholder read as unset on both config paths — an optional field stays `undefined`, a defaulted field takes its default, and a required field fails as missing. Don't add a per-server `z.preprocess` guard for either case.

For env booleans use `z.stringbool()`, never `z.coerce.boolean()` — `Boolean("false")` is `true`, so a coerced flag can't be disabled through the environment. `z.stringbool()` parses `true/false`, `1/0`, `yes/no`, `on/off`, `y/n`, and `enabled/disabled` (any case) and rejects anything else, so `=false` actually disables.

### Session posture and shutdown

```ts
await createApp({
  sessionMode: 'stateless',
  setup(core) { initFredApiService(); initCanvasBridge(core.canvas); },
  teardown() { getFredApiService().dispose(); },
});
```

`sessionMode` declares the HTTP session posture in `src/` instead of leaving it to a deployment's `MCP_SESSION_MODE`, which still wins whenever it carries a meaningful value. This server is `stateless`: no tool calls `ctx.requestInput`, so nothing needs a session store, and `ctx.state` (tenant-scoped storage, where canvas provenance and TTL live) is unaffected by session mode. Add `require: 'stateful'` only if a tool later gates on `ctx.requestInput`.

Dispose the FRED pacer in `teardown()` to cancel queued work. The framework disposes the canvas registry.

---

## Context

Handlers receive a unified `ctx` object. Key properties:

| Property | Description |
|:---------|:------------|
| `ctx.log` | Request-scoped logger — `.debug()`, `.info()`, `.notice()`, `.warning()`, `.error()`. Auto-correlates requestId, traceId, tenantId. Dual-sink: Pino **and** `notifications/message` to the client, so treat it as client-visible. |
| `ctx.state` | Tenant-scoped KV — `.get(key)`, `.set(key, value, { ttl? })`, `.delete(key)`, `.getMany(keys)`, `.list(prefix, { cursor, limit })`. Accepts JSON-serializable values; reads return their JSON form (a `Date` becomes an ISO string). |
| `ctx.signal` | Propagate caller cancellation to queued attempts, fetches, page walks and SQL. |
| `ctx.enrich` | Success-path agent context (empty-result notices, query echo, pagination totals) — `ctx.enrich(...)` or `.notice()` / `.total()` / `.echo()` / `.truncated()`. Reaches `structuredContent` and `content[]`; lands only when the definition declares an `enrichment` block (no-op otherwise). |
| `ctx.tenantId` | Tenant ID from JWT, or `default` for stdio or unauthenticated HTTP. |
| `ctx.requestId` | Generated `XXXXX-XXXXX` token shared by the call's log records and error envelope (`data.requestId`); the client's JSON-RPC id is logged separately as `jsonRpcId`. |


---

## Errors

Handlers throw — the framework catches, classifies, and formats.

**Recommended: typed error contract.** Declare `errors: [{ reason, code, when, recovery, retryable?, severity?, thrownBy? }]` on `tool()` / `resource()` to receive `ctx.fail(reason, …)` typed against the reason union. TypeScript catches typos, `data.reason` is populated for observability, and the linter enforces conformance. The required `recovery` (≥ 5 words) reaches `data.recovery.hint` and `content[]` automatically when an error carrying that reason has no explicit hint, including service throws. Override with `{ recovery: { hint } }` only for dynamic guidance. A declared `retryable` reaches the same failures the same way, as `data.retryable`, unless the throw sets its own. Error envelopes also carry `data.requestId`. Mark a service-thrown entry `thrownBy: 'service'` to skip handler-only lint; `severity` (`debug` / `info` / `notice` / `warning`) moves its log record below `error`. Baseline codes (`InternalError`, `ServiceUnavailable`, `Timeout`, `ValidationError`, `SerializationError`, `RequestCancelled`) bubble freely and don't need declaring.

```ts
errors: [
  { reason: 'series_not_found', code: JsonRpcErrorCode.NotFound,
    when: 'Series ID exists in format but FRED returns no data',
    recovery: 'Verify the series ID with fedreserve_search_series and try again.' },
],
async handler(input, ctx) {
  const response = await getFredApiService().getSeriesById(input.series_id, ctx);
  const series = response.seriess[0];
  if (!series) {
    throw ctx.fail('series_not_found', `Series ${input.series_id} not found`);
  }
  return series;
}
```

**Fallback (no contract entry fits):** error factories or plain `Error`.

```ts
import { notFound, serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
throw notFound('Series not found', { seriesId });
throw serviceUnavailable('FRED API unavailable'); // Never attach a credential-bearing URL or cause.
```

**Declare contracts inline on each tool.** The contract is part of the tool's public surface — one file should give the full picture. Don't extract a shared `errors[]` constant; per-tool repetition is the intended cost of locality.

See framework CLAUDE.md and the `api-errors` skill for the full auto-classification table, all available factories, and the contract reference.

---

## Structure

```text
src/
  index.ts                              # createApp() entry point
  config/
    server-config.ts                    # FRED-specific env vars (Zod schema)
  services/
    board/
      board-page.ts                     # Board-only URLs, fetch and HTML parsing
      fomc-calendar.ts                  # Current and historical meetings
      fomc-document.ts                  # Linked materials and minutes sections
    fred/
      fred-error.ts                     # HTTP and domain error classification
      fred-service.ts                   # Paced FRED and Maps requests
      regional-data.ts                  # Group metadata, range checks and ordering
      release-table.ts                  # Ownership checks and hierarchy traversal
      types.ts                          # FRED domain types
    canvas-bridge/
      canvas-bridge.ts                  # Tenant canvas, expiry, provenance and SQL
  mcp-server/
    tools/
      observation-metadata.ts           # Vintage labels and aggregation notices
      optional-iso-date.ts              # Optional YYYY-MM-DD input
      prepare-series-batch.ts           # ID normalization and deferral
      series-batch-failure.ts           # Common all-failed error handling
      definitions/
        fedreserve-search-series.tool.ts
        fedreserve-get-series.tool.ts
        fedreserve-get-observations.tool.ts
        fedreserve-browse-categories.tool.ts
        fedreserve-get-release.tool.ts
        fedreserve-list-release-dates.tool.ts
        fedreserve-get-release-table.tool.ts
        fedreserve-get-regional-data.tool.ts
        fedreserve-get-fomc.tool.ts
        fedreserve-dataframe-describe.tool.ts
        fedreserve-dataframe-query.tool.ts
        fedreserve-dataframe-drop.tool.ts
```

---

## Naming

| What | Convention | Example |
|:-----|:-----------|:--------|
| Files | kebab-case with suffix | `fedreserve-get-series.tool.ts` |
| Tool/resource/prompt names | snake_case | `fedreserve_get_series` |
| Directories | kebab-case | `src/services/fred/` |
| Descriptions | Single string or template literal, no `+` concatenation | `'Fetch metadata for one or more FRED series.'` |

---

## Skills

Read development skills in `framework-skills/` when a task matches. `bun run list-skills` prints the registry. The optional root `skills/` tree carries instructions for agents that call the server. It ships with the plugins, npm package, Docker image, and MCPB bundle. `createApp({ skills: 'skills' })` also serves that tree over MCP, and `lint:packaging` validates it.

**Agent skill directory:** Copy skills into the directory your agent discovers (Claude Code: `.claude/skills/`, others: equivalent). Skills then load as context without referencing `framework-skills/` paths. After framework updates, run the `maintenance` skill — Phase B re-syncs the agent directory.

Available skills:

| Skill | Purpose |
|:------|:--------|
| `setup` | Post-init project orientation |
| `design-mcp-server` | Design tool surface, resources, and services for a new server |
| `add-tool` | Scaffold a new tool definition |
| `add-app-tool` | Scaffold an MCP App tool + paired UI resource |
| `add-resource` | Scaffold a new resource definition |
| `add-prompt` | Scaffold a new prompt definition |
| `add-skill` | Author a skill the server publishes in root `skills/` for the agents that use it — when one earns its place, structure, validation, delivery |
| `add-service` | Scaffold a new service integration |
| `add-test` | Scaffold test file for a tool, resource, or service |
| `field-test` | Exercise tools/resources/prompts with real inputs, verify behavior, report issues |
| `tool-defs-analysis` | Read-only audit of MCP definition language across the surface — voice, leaks, defaults, recovery hints, output descriptions |
| `security-pass` | Audit server for MCP-flavored security gaps: output injection, scope blast radius, input sinks, tenant isolation |
| `code-simplifier` | Post-session cleanup against `git diff` — modernize syntax, consolidate duplication, align with the codebase |
| `polish-docs-meta` | Finalize docs, README, metadata, and agent protocol for shipping |
| `git-wrapup` | Land working-tree changes as a commit stack — version bump, changelog, verify, commit by concern, release commit on top. No tag, no push to main; opens the release PR |
| `release-pr-review` | Review pass on an open release PR — simplifier + correctness review, fixes as ordinary commits on top of the stack, PR body kept in sync |
| `release-and-publish` | Fast-forward merge + tag + push + npm + MCP Registry + GH Release + Docker. Picks up from `git-wrapup` |
| `maintenance` | Investigate changelogs, adopt upstream changes, sync skills to agent dirs |
| `orchestrations` | Chain task skills into a gated multi-phase pipeline — build-out, QA-fix, update-ship — when you can spawn sub-agents |
| `report-issue-framework` | File a bug or feature request against `@cyanheads/mcp-ts-core` via `gh` CLI |
| `report-issue-local` | File a bug or feature request against this server's own repo via `gh` CLI |
| `api-auth` | Auth modes, scopes, JWT/OAuth |
| `api-canvas` | DataCanvas: register tabular data, run SQL, export, plus the `spillover()` helper for big result sets — Tier 3 opt-in |
| `api-config` | AppConfig, parseConfig, env vars |
| `api-context` | Context interface, RequestContext, logger, state, multi-round-trip input |
| `api-errors` | McpError, JsonRpcErrorCode, error patterns |
| `api-linter` | Definition linter rule catalog — invoked by `bun run lint:mcp` and `devcheck` |
| `api-mirror` | MirrorService: persistent self-refreshing local mirror (embedded SQLite + FTS5) of a bulk upstream dataset — Tier 3 opt-in |
| `api-services` | LLM, Speech, Graph services |
| `api-testing` | createMockContext, test patterns |
| `api-utils` | Formatting, parsing, security, pagination, scheduling, telemetry helpers |
| `api-telemetry` | OTel catalog: spans, metrics, completion logs, env config, cardinality rules |
| `api-workers` | Cloudflare Workers runtime |
| `techniques` | Catalog of response/data-shaping techniques — overflow handling, payload shaping, retrieval patterns |

When you complete a skill's checklist, check the boxes and add a completion timestamp at the end (e.g., `Completed: 2026-05-21`).

---

## Commands

**Runtime:** Scripts use Bun's native TypeScript execution — `bun run <cmd>` is the standard invocation. `npm run <cmd>` also works (npm delegates to bun).

| Command | Purpose |
|:--------|:--------|
| `bun run build` | Compile TypeScript |
| `bun run rebuild` | Clean + build |
| `bun run clean` | Remove build artifacts |
| `bun run devcheck` | Lint + format + typecheck + security + changelog sync |
| `bun run tree` | Generate directory structure doc |
| `bun run format` | Auto-fix formatting (safe fixes only) |
| `bun run format:unsafe` | Also apply Biome's unsafe autofixes — review the diff |
| `bun run test` | Run tests (Vitest — use `bun run test`, not `bun test`) |
| `bun run lint:mcp` | Validate MCP definitions against spec |
| `bun run test:coverage` | Vitest with coverage |
| `bun run start` | Run the compiled server using the configured transport |
| `bun run start:stdio` | Production mode (stdio) |
| `bun run start:http` | Production mode (HTTP) |
| `bun run changelog:build` | Regenerate `CHANGELOG.md` from `changelog/*.md` |
| `bun run changelog:check` | Verify `CHANGELOG.md` is in sync (used by devcheck) |
| `bun run list-skills` | List available project skills (useful for sub-agents) |
| `bun run audit:fix` | `bun audit fix` — upgrade vulnerable packages to the lowest safe version within existing ranges (`--dry-run` previews, `--latest` rewrites ranges). First response when `devcheck` flags a transitive advisory; then `bun update <name>`, then `bun dedupe` |
| `bun run audit:refresh` | Delete `bun.lock` and reinstall. Last resort after `audit:fix`, `bun update <name>`, and `bun dedupe` — re-resolves every ranged dep (the framework pin included) and rewrites the lockfile as `lockfileVersion: 2` |
| `bun run release:github` | Run the GitHub release script |
| `bun run publish-mcp` | Publish to the MCP Registry |
| `bun run bundle` | Build, pack, and clean a `.mcpb` for one-click Claude Desktop install |
| `bun run lint:packaging` | Packaging surface checks — `package.json` `author`, `server.json`/`manifest.json` env-var parity, `.mcpbignore` coverage, plugin manifests, the published `skills/` tree, one `@opentelemetry/api` version for the framework and the OTel SDK (run by devcheck) |

**CI is one file.** `.github/workflows/codeql.yml` is the only GitHub Actions workflow: CodeQL is GitHub-owned end to end, and the file runs only while the repo's CodeQL *default setup* is turned off. Verification — `devcheck`, tests, the release gates — runs locally; don't add a workflow that re-runs it.

---

## Bundling

`bun run bundle` creates the Claude Desktop MCPB extension. `mcpb pack` reads root-anchored exclusions from `.mcpbignore`; root `skills/` ships. `scripts/clean-mcpb.ts` removes development dependencies, dependency-root agent docs, build-only files, node-gyp intermediates, platform-specific DuckDB bindings, and dependency test suites. Nested runtime modules such as the MCP SDK's `dist/ext/skills/` stay in the bundle.

After loading `.env`, `src/index.ts` defaults `CANVAS_PROVIDER_TYPE` to `duckdb`. The MCPB manifest pins `none` because the bundle omits native bindings. Enabled dataframe tools report `canvas_unavailable`, and observation and regional tools return inline pages. Keep the bundle's provider fixed.

**Adding an env var requires both files:** `server.json` (registry discovery, `environmentVariables[]`) and `manifest.json` (bundle install UX, `mcp_config.env` + `user_config`). `lint:packaging` (run by `devcheck`) verifies the env var names match, that every `user_config` option is wired into `mcp_config.env` as `"X": "${user_config.X}"` (the host substitutes nothing else — `"${X}"` reaches the server as that literal string), and that an optional string option carries `"default": ""`.

The Agent Plugins root pair (`plugin.json` and `mcp.json`) declares the server with fixed environment values. The Claude overlay forwards `FRED_API_KEY` through `userConfig` and `"${user_config.fred_api_key}"`. The Codex overlay forwards it through `env_vars` and must keep its `mcpServers` pointer to `./.codex-plugin/mcp.json`. Display names use `federal-reserve-mcp-server`, install arguments use `@cyanheads/federal-reserve-mcp-server`, and all manifest versions match `package.json`.

---

## Changelog

Directory-based, grouped by minor series via the `.x` semver-wildcard convention. Source of truth: `changelog/<major.minor>.x/<version>.md` (e.g. `changelog/0.1.x/0.1.0.md`) — one file per release, shipped in the npm package. At release, author the per-version file with a concrete version and date, then run `bun run changelog:build` to regenerate the rollup. `changelog/template.md` is a **pristine format reference** — never edited or moved; read it for the frontmatter + section layout when scaffolding. `CHANGELOG.md` is a **navigation index** (header + link + summary per version), regenerated by `bun run changelog:build` — devcheck hard-fails on drift; never hand-edit it.

Each per-version file opens with YAML frontmatter:

```markdown
---
summary: "One-line headline, ≤350 chars"  # required — powers the rollup index
breaking: false                            # optional — true flags breaking changes
security: false                            # optional — true ONLY for a source-code security fix, never a dependency CVE bump
---

# 0.1.0 — YYYY-MM-DD
...
```

`breaking: true` renders a `· ⚠️ Breaking` badge — use it when consumers must update code on upgrade (signature changes, removed APIs, config renames). `security: true` renders a `· 🛡️ Security` badge and pairs with a `## Security` body section — set it only for a security fix in this server's *own source code*, never for a routine dependency or transitive CVE bump (record those under `## Dependencies`). When both are set, badges render `· ⚠️ Breaking · 🛡️ Security`.

`agent-notes` is an optional free-form field for maintenance agents processing the release downstream. Content here won't appear in the rendered CHANGELOG — it's consumed by agents running the `maintenance` skill. Use it for adoption instructions that don't fit the human-facing sections: new files to create, fields to populate, one-time migration steps. Omit entirely when there's nothing to say.

**Section order:** the Keep a Changelog sequence — Added, Changed, Deprecated, Removed, Fixed, Security — then `Dependencies` last. Include only sections with entries — don't ship empty headers.

---

## Publishing

**Every release goes through a release PR, straight-through** — `git-wrapup`'s "Release PR mode", mode `straight-through`. One run: `git-wrapup` lands the commit stack on `release/<version>`, pushes it, and opens the PR (title = the release commit subject, body = the release digest: theme line, `## Changes`, `## Gates`, changelog link last); `release-and-publish` then fast-forwards `main` locally with `git merge --ff-only`, creates the tag on `main`'s tip, pushes `main` and the tag, deletes the branch, and publishes. A caller's brief may run a given release as `gated` instead — a `release-pr-review` pass on the open PR before `release-and-publish`. **Never merge through the GitHub UI or `gh pr merge`**: squash and rebase-merge are disabled in the repo settings because both rewrite the stack (rebase-merge also strips the SSH signatures), and a merge commit breaks the linear history.

---

## Imports

```ts
// Framework — z is re-exported, no separate zod import needed
import { tool, z } from '@cyanheads/mcp-ts-core';
import { McpError, JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';

// Server's own code — via path alias
import { getFredApiService } from '@/services/fred/fred-service.js';
```

---

## Checklist

- [ ] Zod schemas: all fields have `.describe()`, only JSON-Schema-serializable types (no `z.custom()`, `z.date()`, `z.bigint()`, `z.symbol()`, `z.void()`, `z.map()`, `z.set()`, `z.function()`, `z.nan()`; no `.transform()` in `output`, though one in `input` lists as its input type)
- [ ] Optional nested objects: handler guards for empty inner values from form-based clients (`if (input.obj?.field && ...)`, not just `if (input.obj)`). On read-only tools the framework treats rejected optional `""` values as unset by default. On tools that write, use the `blankAsUnset` helper from `add-tool` where an empty field should count as absent.
- [ ] JSDoc `@fileoverview` + `@module` on every file
- [ ] `ctx.log` for logging, `ctx.state` for storage
- [ ] Handlers throw on failure; catches recover only from optional upstream failures, preserving caller cancellation and input errors
- [ ] `format()` renders all data the LLM needs — different clients forward different surfaces (Claude Code → `structuredContent`, Claude Desktop → `content[]`); both must carry the same data
- [ ] FRED wrapping: raw/domain/output schemas reviewed against real upstream sparsity/nullability before finalizing required vs optional fields
- [ ] FRED wrapping: normalization and `format()` preserve uncertainty; do not fabricate facts from missing upstream data
- [ ] FRED wrapping: tests include at least one sparse payload case with omitted upstream fields
- [ ] FRED wrapping: observation values kept as strings (FRED returns them as strings to preserve trailing zeros — don't coerce to float)
- [ ] Batch failures retain a shared validation or rate-limit code. Other entirely failed batches use `partial_failure`.
- [ ] Nonempty multi-series pages and observation pages over 500 rows stage on DataCanvas. Show all rows through 500 and preview up to 20 above 500 when staged.
- [ ] For Maps, stage the whole result when it exceeds the page size and a nonempty page was requested. Preserve inline paging without DataCanvas.
- [ ] Distinguish unavailable sources, schedules and Board material from confirmed empty results. Keep Board attribution, source URLs and PDF-only links.
- [ ] Imported directly in `src/index.ts`; configuration-dependent factories run in `setup()` before registration
- [ ] Tests use `createMockContext()` from `@cyanheads/mcp-ts-core/testing`
- [ ] `plugin.json` + `mcp.json` (Agent Plugins 1.0.0 — read by Codex, GitHub Copilot, VS Code, Kiro) populated — `plugin.json` `name` = the unscoped repo name (lowercase `a-z`, `0-9`, `-`, `.` only); `version`, `description`, `author`, `homepage`, `repository`, `license`, `keywords` from `package.json`; no other top-level field, `extensions` included. `mcp.json` holds one `"type": "stdio"` entry keyed by the unscoped name, `npx -y <full package name>`, and the same fixed `env` as `.codex-plugin/mcp.json`. Neither file carries a user-supplied variable (no `""`, no `${…}` besides `${PLUGIN_ROOT}`/`${PLUGIN_DATA}`): keys reach Codex through `.codex-plugin/mcp.json` `env_vars`, which works only while `.codex-plugin/plugin.json` keeps `"mcpServers": "./.codex-plugin/mcp.json"`
- [ ] `.codex-plugin/plugin.json` populated — `name`, `version`, `description`, `repository`, `license` from `package.json`; `interface.displayName` = the unscoped repo name (never the npm scope — `lint:packaging` enforces this); `interface.shortDescription` from `package.json` description
- [ ] `.codex-plugin/mcp.json` updated — server name key is the unscoped repo name; every user-supplied variable is listed in `env_vars` so Codex forwards it from the user's environment. Never write `"KEY": ""` into `env`
- [ ] `.claude-plugin/plugin.json` populated — `name`, `version`, `description`, `author`, `repository`, `license`, `keywords` from `package.json`; inline `mcpServers` entry keyed by the unscoped repo name. Every user-supplied variable is declared under `userConfig` (`type`, `title`, `description`; `sensitive: true` for keys and tokens; `required: true` or `default: ""`) and referenced from `env` as `"KEY": "${user_config.<option>}"` — mirror the `user_config` block in `manifest.json`. Never write `"KEY": ""` into `env`
- [ ] Any new root dev path has a root-anchored line in `.mcpbignore`; `bun run bundle` and `lint:packaging` pass
- [ ] Published `skills/` tree passes `lint:packaging` and `field-test` verification against live tool behavior
- [ ] `bun run devcheck` passes
