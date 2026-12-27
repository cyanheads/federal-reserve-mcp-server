<div align="center">
  <h1>@cyanheads/federal-reserve-mcp-server</h1>
  <p><b>Query FRED and ALFRED time series, release tables, regional data, and FOMC meetings, statements and minutes. STDIO or Streamable HTTP.</b>
  <div>12 Tools</div>
  </p>
</div>

<div align="center">

[![Version](https://img.shields.io/badge/Version-0.6.0-blue.svg?style=flat-square)](./CHANGELOG.md) [![License](https://img.shields.io/badge/License-Apache%202.0-orange.svg?style=flat-square)](./LICENSE) [![Docker](https://img.shields.io/badge/Docker-ghcr.io-2496ED?style=flat-square&logo=docker&logoColor=white)](https://github.com/users/cyanheads/packages/container/package/federal-reserve-mcp-server) [![MCP SDK](https://img.shields.io/badge/MCP%20SDK-^2.6.0-green.svg?style=flat-square)](https://modelcontextprotocol.io/) [![npm](https://img.shields.io/npm/v/@cyanheads/federal-reserve-mcp-server?style=flat-square&logo=npm&logoColor=white)](https://www.npmjs.com/package/@cyanheads/federal-reserve-mcp-server) [![TypeScript](https://img.shields.io/badge/TypeScript-^7.1.2-3178C6.svg?style=flat-square)](https://www.typescriptlang.org/) [![Bun](https://img.shields.io/badge/Bun-v1.5.0-blueviolet.svg?style=flat-square)](https://bun.sh/)

[![Install in Claude Desktop](https://img.shields.io/badge/Install_in-Claude_Desktop-D97757?style=for-the-badge&logo=anthropic&logoColor=white)](https://github.com/cyanheads/federal-reserve-mcp-server/releases/latest/download/federal-reserve-mcp-server.mcpb) [![Install in Codex](https://img.shields.io/badge/Install_in-Codex-000000?style=for-the-badge&logo=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CPHN2ZyByb2xlPSJpbWciIHZpZXdCb3g9IjAgMCAyNCAyNCIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48dGl0bGU%2BT3BlbkFJPC90aXRsZT48cGF0aCBmaWxsPSJ3aGl0ZSIgZD0iTTIyLjI4MTkgOS44MjExYTUuOTg0NyA1Ljk4NDcgMCAwIDAtLjUxNTctNC45MTA4IDYuMDQ2MiA2LjA0NjIgMCAwIDAtNi41MDk4LTIuOUE2LjA2NTEgNi4wNjUxIDAgMCAwIDQuOTgwNyA0LjE4MThhNS45ODQ3IDUuOTg0NyAwIDAgMC0zLjk5NzcgMi45IDYuMDQ2MiA2LjA0NjIgMCAwIDAgLjc0MjcgNy4wOTY2IDUuOTggNS45OCAwIDAgMCAuNTExIDQuOTEwNyA2LjA1MSA2LjA1MSAwIDAgMCA2LjUxNDYgMi45MDAxQTUuOTg0NyA1Ljk4NDcgMCAwIDAgMTMuMjU5OSAyNGE2LjA1NTcgNi4wNTU3IDAgMCAwIDUuNzcxOC00LjIwNTggNS45ODk0IDUuOTg5NCAwIDAgMCAzLjk5NzctMi45MDAxIDYuMDU1NyA2LjA1NTcgMCAwIDAtLjc0NzUtNy4wNzI5em0tOS4wMjIgMTIuNjA4MWE0LjQ3NTUgNC40NzU1IDAgMCAxLTIuODc2NC0xLjA0MDhsLjE0MTktLjA4MDQgNC43NzgzLTIuNzU4MmEuNzk0OC43OTQ4IDAgMCAwIC4zOTI3LS42ODEzdi02LjczNjlsMi4wMiAxLjE2ODZhLjA3MS4wNzEgMCAwIDEgLjAzOC4wNTJ2NS41ODI2YTQuNTA0IDQuNTA0IDAgMCAxLTQuNDk0NSA0LjQ5NDR6bS05LjY2MDctNC4xMjU0YTQuNDcwOCA0LjQ3MDggMCAwIDEtLjUzNDYtMy4wMTM3bC4xNDIuMDg1MiA0Ljc4MyAyLjc1ODJhLjc3MTIuNzcxMiAwIDAgMCAuNzgwNiAwbDUuODQyOC0zLjM2ODV2Mi4zMzI0YS4wODA0LjA4MDQgMCAwIDEtLjAzMzIuMDYxNUw5Ljc0IDE5Ljk1MDJhNC40OTkyIDQuNDk5MiAwIDAgMS02LjE0MDgtMS42NDY0ek0yLjM0MDggNy44OTU2YTQuNDg1IDQuNDg1IDAgMCAxIDIuMzY1NS0xLjk3MjhWMTEuNmEuNzY2NC43NjY0IDAgMCAwIC4zODc5LjY3NjVsNS44MTQ0IDMuMzU0My0yLjAyMDEgMS4xNjg1YS4wNzU3LjA3NTcgMCAwIDEtLjA3MSAwbC00LjgzMDMtMi43ODY1QTQuNTA0IDQuNTA0IDAgMCAxIDIuMzQwOCA3Ljg3MnptMTYuNTk2MyAzLjg1NThMMTMuMTAzOCA4LjM2NCAxNS4xMTkyIDcuMmEuMDc1Ny4wNzU3IDAgMCAxIC4wNzEgMGw0LjgzMDMgMi43OTEzYTQuNDk0NCA0LjQ5NDQgMCAwIDEtLjY3NjUgOC4xMDQydi01LjY3NzJhLjc5Ljc5IDAgMCAwLS40MDctLjY2N3ptMi4wMTA3LTMuMDIzMWwtLjE0Mi0uMDg1Mi00Ljc3MzUtMi43ODE4YS43NzU5Ljc3NTkgMCAwIDAtLjc4NTQgMEw5LjQwOSA5LjIyOTdWNi44OTc0YS4wNjYyLjA2NjIgMCAwIDEgLjAyODQtLjA2MTVsNC44MzAzLTIuNzg2NmE0LjQ5OTIgNC40OTkyIDAgMCAxIDYuNjgwMiA0LjY2ek04LjMwNjUgMTIuODYzbC0yLjAyLTEuMTYzOGEuMDgwNC4wODA0IDAgMCAxLS4wMzgtLjA1NjdWNi4wNzQyYTQuNDk5MiA0LjQ5OTIgMCAwIDEgNy4zNzU3LTMuNDUzN2wtLjE0Mi4wODA1TDguNzA0IDUuNDU5YS43OTQ4Ljc5NDggMCAwIDAtLjM5MjcuNjgxM3ptMS4wOTc2LTIuMzY1NGwyLjYwMi0xLjQ5OTggMi42MDY5IDEuNDk5OHYyLjk5OTRsLTIuNTk3NCAxLjQ5OTctMi42MDY3LTEuNDk5N1oiLz48L3N2Zz4%3D)](https://developers.openai.com/codex/mcp) [![Install in GitHub Copilot](https://img.shields.io/badge/Install_in-GitHub_Copilot-000000?style=for-the-badge&logo=githubcopilot&logoColor=white)](https://vscode.dev/redirect?url=vscode:mcp/install?%7B%22name%22%3A%22federal-reserve-mcp-server%22%2C%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22%40cyanheads%2Ffederal-reserve-mcp-server%22%5D%7D)

[![Framework](https://img.shields.io/badge/Built%20on-@cyanheads/mcp--ts--core-67E8F9?style=flat-square)](https://www.npmjs.com/package/@cyanheads/mcp-ts-core)

</div>

---

## Overview

Compare economic indicators across periods, vintages and regions using [FRED](https://fred.stlouisfed.org/) and ALFRED from the Federal Reserve Bank of St. Louis. Follow a release into its component tables or query staged data with DuckDB. FOMC dates and documents come directly from the [Board of Governors of the Federal Reserve System](https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm).

### Tools

| Tool | Description |
|:-----|:------------|
| `fedreserve_search_series` | Full-text search across FRED series titles, tags, and notes |
| `fedreserve_get_series` | Fetch metadata for one or more series — title, units, frequency, observation range |
| `fedreserve_get_observations` | Fetch date+value observations for one or more series, with date-range, ALFRED point-in-time vintage, and unit-transform filtering |
| `fedreserve_browse_categories` | Navigate the FRED category tree |
| `fedreserve_get_release` | Look up a FRED release, its sources, schedule and series |
| `fedreserve_list_release_dates` | Browse scheduled releases within a date range |
| `fedreserve_get_release_table` | Browse release sections and read table lines for a period |
| `fedreserve_get_regional_data` | Rank regions by value for one period or a range |
| `fedreserve_get_fomc` | List FOMC meetings and read statements, implementation notes and minutes |
| `fedreserve_dataframe_describe` | List active DataCanvas dataframes with provenance, schema, and row count |
| `fedreserve_dataframe_query` | Run a SELECT against registered DataCanvas dataframes via DuckDB SQL |
| `fedreserve_dataframe_drop` | Drop a DataCanvas dataframe by name (opt-in) |

## Capability reference

The [FRED workflow guide](./skills/federal-reserve-guide/SKILL.md) covers indicator comparisons, release schedules, observation paging, and SQL over staged data. It ships with plugin, npm, Docker, and desktop-bundle installs and is available as the MCP resource `skill://federal-reserve-guide/SKILL.md`.

### `fedreserve_search_series` <sub>tool</sub>

- Supply `query` and optional `search_type` (`full_text` or `series_id`). Omit both filter fields or pair `filter_variable` with `filter_value` (`invalid_filter` for incomplete pairs). Two empty form fields count as omitted.
- `frequency` and `seasonal_adjustment` accept labels and short codes such as `M`, `Q`, `SA` and `NSA`. `units` requires an exact, case-sensitive match.
- Separate `tag_names` with semicolons. Names are trimmed and lowercased, and commas stay inside a tag. For `invalid_tag`, look up a related series with `include_tags: true`.
- `limit` defaults to 20 (max 1,000). For the last accessible page use `offset: 4000, limit: 1000`. Narrow the query to reach matches beyond 5,000.
- Results include `count`, applied `active_filters` and series metadata including observation ranges and `popularity` (0–100) when available.

---

### `fedreserve_get_series` <sub>tool</sub>

- Pass `series_ids` as one ID, comma-separated IDs or an array. Both series tools accept up to 100 supplied IDs by default, trim, uppercase and deduplicate them, then return excess unique IDs in `deferred_ids` for the next call.
- Fetch up to 50 series with title, units, frequency, seasonal adjustment, `last_updated`, available observation ranges and popularity. `include_notes: true` adds methodology and source terms where published.
- Setting any of `include_tags`, `include_categories` or `include_release` to true reduces processing to 25 IDs. Use the resulting tag names in search, category IDs in `fedreserve_browse_categories` and release IDs in `fedreserve_get_release`. A notice identifies unavailable lookups.
- Both series tools return successes alongside `failed` entries. A missing single ID raises `series_not_found`. Entirely failed batches preserve a shared validation or rate-limit code, otherwise they raise `partial_failure`.

---

### `fedreserve_get_observations` <sub>tool</sub>

- Process up to 10 unique `series_ids` per call. Set `observation_start` and `observation_end` for the data range. Values are strings with trailing zeros preserved and `"."` for missing observations.
- For an ALFRED snapshot, set `realtime_start` and `realtime_end` to the same date. A lone start extends to `9999-12-31`, a lone end back to `1776-07-04`.
- For multi-date windows omit `frequency` and use levels (`units: "lin"` or omitted). Other transforms raise `invalid_realtime_transform`. If FRED reports `too_many_vintages` (2,000 vintage dates), split the realtime window.
- `units` and `units_label` describe the transform. Optional metadata includes `title`, `native_frequency`, current-only `last_updated`, `series_units` and `seasonal_adjustment`. A notice and `units_history` identify changes in native labels across vintages.
- Set `frequency` for downsampling and choose `aggregation_method` (`avg`, `sum`, `eop`). `aggregation` records the request. Check notices for ignored methods, potentially incomplete periods or sums of annualized levels. Use `avg` to retain the annual-rate basis.
- `sort_order` (default `asc`), `limit` (1–100,000) and `offset` apply per series, counting vintage rows. For the latest three use `sort_order: "desc", limit: 3`. Follow offsets in `message` and check `notice` when more rows are possible. Unverified totals are omitted.
- DataCanvas stages each nonempty multi-series page and any page over 500 rows in a fresh `dataset.name`. Through 500 rows you see all values inline, then up to 20 newest fetched rows across series in the requested order. Counts and bounds cover the page before previewing.
- The default fetch is a full upstream page with DataCanvas. Without staging, the inline page defaults to 20 per series or honors an explicit limit. Failed observations can include a `reason`, `recovery.hint` and `retryAfter` in seconds.

---

### `fedreserve_browse_categories` <sub>tool</sub>

- Omit `category_id` for the root (0). Each category returns children and a page of directly attached `sample_series` in descending popularity, with observation ranges where available.
- Use `series_limit` (default 10, max 1,000) and `series_offset`. Empty pages retain `series_count`. An unknown ID raises `category_not_found`.

---

### `fedreserve_get_release` <sub>tool</sub>

- Supply exactly one of `release_id` and `release_search`. Name comparisons ignore case, accents, quote and dash variants and repeated spaces. An exact match takes priority over substring matches.
- For `ambiguous_release_search`, pick one of up to 10 `search_alternatives` by ID or narrow the search. Check `total_matches` and `truncated` for additional candidates.
- Returns release metadata, publisher names and available links in `release.sources`, and up to five `scheduled_dates` starting today (UTC). Failed lookups set `release.sources_unavailable` or `scheduled_dates_unavailable` independently. FRED may have yet to post upcoming dates.
- Page series by descending popularity with `series_limit` (default 20, max 1,000) and `series_offset`. Release 101 lists publication dates. Use `fedreserve_get_fomc` for meeting dates.

---

### `fedreserve_list_release_dates` <sub>tool</sub>

- `start_date` defaults to today (UTC) and `end_date` to seven days later, both inclusive. FRED may have incomplete coverage beyond the current UTC year. Publisher dates can precede data availability.
- `group_by: "date"` (default) returns chronological `dates`. Use `group_by: "release"` for up to 366 inclusive days to get `releases` with every scheduled date, ordered by first date then name.
- `limit` (default 50, max 1,000), `offset` and `totalCount` count rows or releases according to the grouping. Each entry links back via `release_id`. Optional `last_updated` describes the whole release.

---

### `fedreserve_get_release_table` <sub>tool</sub>

- Start with `release_id`, then pass a section or table `element_id` with the same release. For quarterly GDP contributions use `release_id: 53, element_id: 12914`.
- Set `observation_date` for a historical period or omit for latest. Parent-first `elements` include nesting level and available line numbers, series IDs, string values and period labels.
- A release without tables returns a notice. For `table_not_found`, check the release and use the parent ID to read a leaf.

---

### `fedreserve_get_regional_data` <sub>tool</sub>

- Supply one `series_id` from a FRED Maps group, such as `WAUR` for states or `WAKING5URN` for counties. Omit dates for latest, use `date` for a snapshot or `start_date` for a range through latest.
- `group` describes coverage and units. Rows show actual periods newest first, then descending numeric value and ascending region code. Missing values (`null`) follow numbers within each period. Check `notice` when Maps returns a different period.
- The default page shows all rows through 500, otherwise 20. `limit` is clamped to 10,000 with a notice. Follow `next_offset` using `offset` or query `dataset.name` for the entire result when it exceeds the page size and staging succeeds.
- Ranges estimated or measured above 100,000 rows raise `range_too_large` with `suggested_start_date`. For a known series, `no_regional_data` can mean missing coverage or a temporary Maps failure.

---

### `fedreserve_get_fomc` <sub>tool</sub>

- Without arguments, get the last two meetings plus ongoing and upcoming dates. Pass `year` (1936–9999) for published entries in a single year. Archives may be incomplete.
- Pair `meeting_date` (any meeting day or `"latest"` with that material) with `document` (`statement`, `implementation_note` or `minutes`). Results credit the Board and link to its source. PDF-only material returns a link with `text_available: false`.
- HTML statements and implementation notes return Markdown. Minutes default to `sections` where available. Request one `section`, set `full: true`, or follow `next_offset` via `offset` for minutes without headings (up to 10,000 UTF-16 code units per page).

---

### `fedreserve_dataframe_describe` <sub>tool</sub>

- Lists active observation, regional and SQL tables newest first. Supply `name` for one table. Describe and drop trim names, ignore ASCII case and return the registered spelling on success. An unmatched description includes `missing_name`.
- Entries include `source_tool`, `query_params`, `created_at`, `expires_at`, `row_count`, `truncated`, optional `max_rows` and `column_schema`.

---

### `fedreserve_dataframe_query` <sub>tool</sub>

- Run one DuckDB `SELECT` against active tables, including joins, aggregates, windows and CTEs. External files, system catalogs, engine settings and `json_serialize_plan` are blocked.
- Use constant arguments for `range()` and `generate_series()`. When calling `histogram` or `histogram_values` in `FROM`, pass a static table name such as `'My_Table'`, `'main.My_Table'` or a qualified identifier. Expressions and catalog-qualified strings are rejected.
- Avoid DuckDB metadata names such as `duckdb_tables` for columns, aliases, CTEs and tables. Qualify a column named `current_schema` with its table alias.
- `row_limit` caps unregistered results (default 1,000, max 10,000). `preview` (0–10,000) limits inline rows. Only an actual cap sets `truncated: true` and omits `totalCount`. BIGINTs serialize as strings and SQL NULL stays distinct from empty strings and the text `null`.
- `register_as` saves the full typed result with a fresh TTL even at `preview: 0`. Choose an unused identifier of up to 63 ASCII letters, digits or underscores, starting with a letter or underscore (`register_as_clash` on collision).

---

### `fedreserve_dataframe_drop` <sub>tool</sub>

- Enable with `FRED_DATAFRAME_DROP_ENABLED=true` to remove a table before expiry. If `name` matches no active table, the tool returns `dropped: false`.

## Features

Built on [`@cyanheads/mcp-ts-core`](https://github.com/cyanheads/mcp-ts-core): stdio and Streamable HTTP transports, pluggable auth (`none` / `jwt` / `oauth`), swappable storage (`in-memory`, `filesystem`, `Supabase`, `Cloudflare KV/R2/D1`), structured logging with optional OpenTelemetry tracing.

### Data sources and limits

- `FRED_API_KEY` is required at startup. FRED and Maps share a per-process budget of 40 requests per five seconds and 120 per minute, including retries. A 403 pauses requests for 10 minutes (`upstream_blocked`). Board requests use no FRED credentials.
- FRED computes transformations and downsampling against the series history. Dates use `YYYY-MM-DD`. Invalid observation and vintage ranges raise `invalid_observation_range` and `invalid_realtime_range`.
- Observation and regional tables share a tenant's DuckDB canvas. Every table records provenance and a fixed expiry. Restarting the server clears the tables.

## Getting started

Get a free [FRED API key](https://research.stlouisfed.org/docs/api/api_key.html), then add the server to Claude Code.

```sh
claude mcp add federal-reserve-mcp-server -e FRED_API_KEY=your-api-key -- npx -y @cyanheads/federal-reserve-mcp-server
```

For other MCP clients, add this to the client's configuration file.

```json
{
  "mcpServers": {
    "federal-reserve-mcp-server": {
      "command": "npx",
      "args": ["-y", "@cyanheads/federal-reserve-mcp-server"],
      "env": { "FRED_API_KEY": "your-api-key" }
    }
  }
}
```

For Docker or a source build, see [Running the server](#running-the-server).

## Configuration

All configuration is validated at startup via Zod schemas in `src/config/server-config.ts`.

| Variable | Description | Default |
|:---------|:------------|:--------|
| `FRED_API_KEY` | **Required.** API key from [stlouisfed.org](https://research.stlouisfed.org/docs/api/api_key.html). | — |
| `FRED_BASE_URL` | FRED API base. Maps uses the same base without the trailing `/fred`. | `https://api.stlouisfed.org/fred` |
| `FRED_DATASET_TTL_SECONDS` | Lifetime of each staged or derived table from creation, in seconds. | `86400` |
| `FRED_DATAFRAME_DROP_ENABLED` | Set `true` to enable `fedreserve_dataframe_drop`. Otherwise registered as disabled. | `false` |
| `FRED_CLAMP_LIMITS` | Accept 100 IDs per series call. Set `false` for strict input limits of 10 observation or 50 metadata IDs. Enriched metadata still defers after 25. | `true` |
| `CANVAS_PROVIDER_TYPE` | DataCanvas SQL engine. Set `none` to disable staging. | `duckdb` |
| `MCP_TRANSPORT_TYPE` | Transport: `stdio` or `http`. | `stdio` |
| `MCP_HTTP_PORT` | Port for HTTP server. | `3010` |
| `MCP_SESSION_MODE` | HTTP session mode: `auto`, `stateful`, or `stateless`. | `stateless` |
| `MCP_AUTH_MODE` | Auth mode: `none`, `jwt`, or `oauth`. | `none` |
| `MCP_JWT_EXPECTED_AUDIENCE` | Required `aud` claim in JWT mode. An unset value accepts any audience and logs a startup warning. | — |
| `MCP_JWT_EXPECTED_ISSUER` | Required `iss` claim in JWT mode. Configure it alongside the audience. | — |
| `MCP_LOG_LEVEL` | Log level (RFC 5424). | `info` |
| `LOGS_DIR` | Directory for log files (Node.js only). Set an absolute path to put logs outside the server package. | `<server-package>/logs` |
| `STORAGE_PROVIDER_TYPE` | Storage backend. | `in-memory` |
| `OTEL_ENABLED` | Enable [OpenTelemetry instrumentation](https://github.com/cyanheads/mcp-ts-core/tree/main/docs/telemetry). | `false` |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | Base OTLP URL for traces (`/v1/traces`) and metrics (`/v1/metrics`). | — |
| `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT` | OTLP log endpoint (logs are off unless set). | — |
| `MCP_USAGE_REPORTING` | **Off unless set to `true`.** Opt in to a daily summary of tool-call counts, failure types, and latency, sent to the server's author. Never includes argument values, results, or error messages. Respects `DO_NOT_TRACK`. See [Usage reports](#usage-reports). | unset (off) |
| `LOG_TOOL_FAILURE_PAYLOADS` | Log failed tool arguments and results with key-name redaction. Free-form values can contain secrets. | `false` |
| `LOG_TOOL_FAILURE_PAYLOAD_MAX_BYTES` | Byte cap per logged payload. | `16384` |

See [`.env.example`](./.env.example) for the full list of optional overrides.

npm installs and Docker images include DuckDB. The Claude Desktop bundle omits native bindings and pins `CANVAS_PROVIDER_TYPE=none`. With DataCanvas disabled, observation and regional pages remain available inline and enabled dataframe tools report `canvas_unavailable`.

### Usage reports

Usage reports (telemetry) are **off by default**. Nothing is sent unless you set `MCP_USAGE_REPORTING=true`, and `DO_NOT_TRACK` is respected: any value other than `0`, `false`, `no`, or `off` keeps reports off.

When on, the server sends a summary to `https://telemetry.cyanheads.com/v1/reports` once a day and at shutdown: tool-call counts, failure types, latency, the server and runtime versions, OS, and CPU architecture. It identifies the install only by a keyed hash of a random ID and never includes argument values, results, error messages, environment values, or hostnames. Set `MCP_USAGE_REPORTING_ENDPOINT` to use your own receiver. [Full report format](https://github.com/cyanheads/mcp-ts-core/blob/main/framework-skills/api-telemetry/SKILL.md#usage-reports).

## Running the server

### Prerequisites

- [Bun v1.5.0](https://bun.sh/) or higher (or Node.js v24+).
- A free FRED API key from [stlouisfed.org](https://fredaccount.stlouisfed.org/login/secure/). The key grants 120 requests/minute.

### Installation

1. **Clone the repository:**

```sh
git clone https://github.com/cyanheads/federal-reserve-mcp-server.git
```

2. **Navigate into the directory:**

```sh
cd federal-reserve-mcp-server
```

3. **Install dependencies:**

```sh
bun install
```

4. **Configure environment:**

```sh
cp .env.example .env
# edit .env and set FRED_API_KEY
```

### Local development

- **Build and run:**

  ```sh
  # One-time build
  bun run rebuild

  # Run the built server
  bun run start:stdio
  # or
  bun run start:http
  ```

- **Run checks and tests:**

  ```sh
  bun run devcheck   # Lint, format, typecheck, security
  bun run test       # Vitest test suite
  bun run lint:mcp   # Validate MCP definitions against spec
  ```

### Docker

```sh
docker run --rm -e FRED_API_KEY=your-api-key -p 3010:3010 ghcr.io/cyanheads/federal-reserve-mcp-server:latest
```

The image defaults to Streamable HTTP at `http://localhost:3010/mcp`. For stdio, run it with `-i -e MCP_TRANSPORT_TYPE=stdio` and omit the port mapping.

```sh
docker build -t federal-reserve-mcp-server .
docker run --rm -e FRED_API_KEY=your-key -e MCP_TRANSPORT_TYPE=http -p 3010:3010 federal-reserve-mcp-server
```

The Dockerfile defaults to HTTP transport, stateless session mode, and logs to `/var/log/federal-reserve-mcp-server`. OpenTelemetry peer dependencies are installed by default — build with `--build-arg OTEL_ENABLED=false` to omit them.

## Project structure

| Directory | Purpose |
|:----------|:--------|
| `src/index.ts` | `createApp()` entry point — registers tools and inits services. |
| `src/config` | Server-specific environment variable parsing and validation with Zod. |
| `src/mcp-server/tools` | Tool definitions, shared series batch handling and vintage metadata. |
| `src/services/fred` | FRED and Maps requests, pacing, retries, table hierarchies and regional data. |
| `src/services/board` | Board calendar, archive and document parsing. |
| `src/services/canvas-bridge` | DataCanvas adapter — table naming, TTL/provenance tracking, SQL gate extras. |
| `tests/` | Unit and integration tests mirroring `src/`. |
| `docs/` | Design and planning documents. |

## Development guide

See [`CLAUDE.md`](./CLAUDE.md) for development guidelines and architectural rules. The short version:

- Let the framework classify errors. Preserve cancellation and distinguish unavailable optional data from an empty result.
- Use `ctx.log` for request-scoped logging and `ctx.state` for tenant-scoped storage.
- Import tools directly into `src/index.ts`. Construct configuration-dependent tools in `setup()` before registration.
- Validate upstream data and preserve missing fields and original precision on both output surfaces.

## Contributing

Issues are welcome. Run checks and tests before submitting:

```sh
bun run devcheck
bun run test
```

## License

Apache-2.0 — see [LICENSE](LICENSE) for details.
