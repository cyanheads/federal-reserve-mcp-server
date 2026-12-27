# federal-reserve-mcp-server — Design

Query FRED and ALFRED time series, release tables, regional data, and FOMC meetings, statements and minutes. STDIO or Streamable HTTP.

## MCP surface

[The capability reference](../README.md#capability-reference) covers all 12 tool contracts. Nine tools read external data. Describe and query work on a tenant's local canvas. Drop is destructive and registered as disabled by default. The server publishes the workflow guide at `skill://federal-reserve-guide/SKILL.md`, with no separate economic data resources or prompts.

| Tool | Source | Result |
|:-----|:-------|:-------|
| `fedreserve_search_series` | `/series/search` | Matching series, count, paging and normalized filters |
| `fedreserve_get_series` | `/series`, optional `/series/tags`, `/series/categories`, `/series/release` | Metadata, optional notes, tags, categories and release mapping |
| `fedreserve_get_observations` | `/series/observations`, optional `/series` | Per-series pages, vintage-aware labels and optional dataset |
| `fedreserve_browse_categories` | `/category`, `/category/children`, `/category/series` | Category, children and directly attached series |
| `fedreserve_get_release` | `/releases`, `/release`, `/release/series`, optional `/release/dates` and `/release/sources` | Release, series page, schedule and publisher credits |
| `fedreserve_list_release_dates` | `/releases/dates` | Chronological dates or complete release groups |
| `fedreserve_get_release_table` | `/release/tables`, `/release` for verification | Distinct sections, tables and lines in hierarchy order |
| `fedreserve_get_regional_data` | `/geofred/series/group`, `/geofred/series/data`, `/series` for verification | Group coverage, ranked rows and optional dataset |
| `fedreserve_get_fomc` | Board calendar, historical index, year and document pages | Meeting entries, linked materials, document text or minutes outline |
| `fedreserve_dataframe_describe` | Tenant canvas and `ctx.state` | Active tables with schema, provenance and expiry |
| `fedreserve_dataframe_query` | DuckDB | SELECT results and optional derived table |
| `fedreserve_dataframe_drop` | Tenant canvas and `ctx.state` | Table name and `dropped` flag |

The external tools declare `readOnlyHint` and `openWorldHint`. All three dataframe tools declare `idempotentHint: true` and `openWorldHint: false`. Describe and query declare `readOnlyHint: true`. Drop declares `readOnlyHint: false` and `destructiveHint: true`. A query with `register_as` creates a new local table and repeating that name can fail.

## Services and configuration

[Startup](../src/index.ts) loads the [server configuration](../src/config/server-config.ts), initializes `FredApiService` and `CanvasBridge`, and constructs the three configuration-dependent tools before registration. HTTP defaults to stateless sessions. Canvas ownership follows the tenant, independent of HTTP session state. Both output surfaces carry the same data, including notices, continuation guidance and provenance.

| Variable | Default | Effect |
|:---------|:--------|:-------|
| `FRED_API_KEY` | Required | Key for FRED and Maps. The server requires it at startup even for Board-only use. |
| `FRED_BASE_URL` | `https://api.stlouisfed.org/fred` | Base for FRED paths. Remove the final `/fred` for Maps. |
| `FRED_CLAMP_LIMITS` | `true` | Accept up to 100 supplied IDs. False limits input to 50 metadata or 10 observation IDs. |
| `FRED_DATASET_TTL_SECONDS` | `86400` | Table lifetime from creation. Reads do not extend expiry. |
| `FRED_DATAFRAME_DROP_ENABLED` | `false` | Enable explicit early removal of tables. |
| `CANVAS_PROVIDER_TYPE` | `duckdb` | Use `none` to disable staging and SQL. The desktop bundle pins `none`. |

### Request policy

- All keyed requests, including retries and optional lookups, share a process-local pacer. It allows 40 starts per five seconds, 120 per minute and 10 concurrent requests. Up to 120 can queue with a 12-second wait limit per attempt. Teardown disposes the pacer. Other processes sharing a key consume the same upstream quota independently.
- A primary FRED exchange has 15 seconds for headers and body. Transient retries share a 45-second deadline with a 1.5-second base delay. Optional reads get one two-second exchange after admission. Release detail, grouped calendars, release tables and regional data each have a 50-second overall deadline.
- HTTP 403 starts a 600-second cooldown across FRED and Maps. `upstream_blocked` carries `RateLimited` and remaining `retryAfter` seconds. Preserve parsed retry guidance for 429 responses. Forward only safe FRED validation messages, never raw bodies or URLs containing keys. Parse completed responses outside retries. HTML or invalid JSON raises `SerializationError`.
- Board requests use a separate HTTPS client and no FRED key. Validate each linked URL and redirect against the Board host and supported paths. Allow three redirects, eight seconds per attempt, one transient retry and 18 seconds per hop within a 50-second lookup. Parse HTML with `linkedom`.
- Propagate caller cancellation through queues, body reads, optional lookups, page walks and SQL. Optional availability failures leave primary results intact. Preserve input errors.

## Series and observations

### Discovery and batching

Search accepts `query` (alias `search_text`) and `search_type` (`full_text` or `series_id`). Both empty filter fields count as unset. An incomplete pair raises `invalid_filter`. Normalize known frequency and seasonal adjustment labels and codes, retaining exact case for units. Split `tag_names` on semicolons, trim and lowercase each tag and discard empty segments. Preserve commas inside names. Separators alone or a rejected tag raise `invalid_tag`. Search defaults to 20 rows, up to 1,000. The last accessible page starts at 4,000. Narrow the query on `search_offset_exceeded`.

Browse from `category_id: 0`. The category and release tools order directly associated series by descending popularity and page via `series_offset` and `series_limit` (respectively 10 and 20 by default, maximum 1,000). An empty page retains `series_count`. Unknown categories raise `category_not_found`.

Both series tools accept `series_ids` (alias `series_id`) as a string or array. Split comma lists, trim, uppercase and check the nonempty input count before deduplicating in order. Empty or excessive lists raise `invalid_series_ids`. Process 10 observation IDs or 50 metadata IDs. Any of `include_tags`, `include_release` or `include_categories` reduces metadata work to 25 IDs even in strict mode. Each adds one optional read per successful series. `include_notes` uses the primary record. Notices identify unavailable optional lookups. Return the unprocessed unique IDs in `deferred_ids`.

FRED serves one series per request. Settle individual reads to keep successes alongside `failed` entries. Metadata failures carry `id` and `error`. Observation failures carry `series_id`, `error` and available `reason`, `recovery.hint` and `retryAfter`. A single missing series raises `series_not_found`. If every ID in a batch fails with the same validation or rate-limit code, preserve that code and any shared reason or recovery. Use the longest retry delay. Other wholly failed batches raise `partial_failure` (`ServiceUnavailable`). Retain failed and deferred IDs in error details.

### Observation windows and transforms

FRED tools accept calendar-valid `YYYY-MM-DD` dates. An exact empty string is unset. Reject reversed `observation_start` and `observation_end` (`invalid_observation_range`). For ALFRED use `realtime_start` and `realtime_end` on the same observations endpoint. Reversed bounds or dates before `1776-07-04` raise `invalid_realtime_range`.

- Omit both for the current vintage. Equal dates select a snapshot. A lone start extends to `9999-12-31` and a lone end back to `1776-07-04`. Returning revisions requires levels and no downsampling. Reject non-level multi-date transforms with `invalid_realtime_transform`. On `too_many_vintages`, split the realtime interval because the JSON limit of 2,000 applies to vintage dates independently of page size.
- Request optional metadata for the effective vintage window. Use the latest metadata in that window for title and native frequency. Only current requests can include `last_updated`. Keep stable `series_units` and `seasonal_adjustment`. When a label varies or is missing in some vintages, omit that scalar and return a notice and chronological `units_history`. Merge adjacent identical labels while preserving gaps.
- FRED computes `units` transforms against its history (`lin`, `chg`, `ch1`, `pch`, `pc1`, `pca`, `cch`, `cca`, `log`). Preserve `units_label` separately from native units. Observation values stay strings, including trailing zeros and the missing marker `"."`.
- A requested `frequency` adds `aggregation` with the requested method (`avg` by default, `sum` or `eop`). Native frequency skips aggregation. A higher frequency can raise `frequency_too_high`. A method alone gets an ignored-method notice. Warn when summing annualized levels and when another daily, weekly or biweekly observation could fall within a returned aggregate period.

### Paging and staging

Apply `sort_order` (default `asc`), `limit` (1–100,000) and `offset` per series, counting vintage rows. An empty single series raises `no_observations_in_range`. In a batch, successful empty pages have null date bounds. FRED can report native counts on aggregate pages. When possible, request one extra row on frequency pages to detect continuation, then discard it before staging and computing offsets. Omit unverified `totalCount`. A full 100,000-row frequency page carries a notice to check the next offset.

| Condition | Behavior |
|:----------|:---------|
| No rows or one series through 500 rows | Inline only |
| Nonempty multi-series page through 500 total rows | Stage a fresh table and show every row inline |
| More than 500 total rows | Stage a fresh table and show up to 20 newest fetched rows distributed across series in requested order |
| Canvas disabled or registration failed | Honor explicit page sizes inline, otherwise show up to 20 per series |

With canvas enabled, the default fetch uses FRED's full upstream page. `observation_count`, date bounds and `total_observations` describe the page before a staged preview. Follow per-series offsets in `message`. A staging notice supplies describe and query calls. `dataset` carries `name`, `row_count`, `expires_at`, `preview_rows` and `truncated`. Staged observation tables have nullable string columns `series_id`, `date` and `value`, plus `realtime_start` and `realtime_end` when either vintage parameter was supplied.

## Releases and calendars

Use exactly one of `release_id` and `release_search` (`missing_input` otherwise). Search compares names from `/releases` locally after folding case, accents, quote and dash variants and whitespace. Preserve the published spelling. A unique exact match takes priority over substring matches. No match raises `release_not_found`. For `ambiguous_release_search`, supply up to 10 original names and IDs in `search_alternatives`, plus `total_matches` and `truncated: true` if more exist.

Fetch the series page alongside independent source and schedule lookups. Return organization names and available links in `release.sources`. Omit that list and set `release.sources_unavailable` if the lookup fails. `scheduled_dates` includes up to five dates from today UTC, including dates without data. Distinguish `scheduled_dates_unavailable` from a successful empty schedule, which gets a coverage notice. Release 101 points callers to the Board calendar for meeting dates.

The cross-release calendar defaults to today UTC through seven days later, inclusive. `group_by: "date"` pages chronological `dates` upstream. `group_by: "release"` reads the complete window in 1,000-row pages, groups by ID, sorts by first date then name and ID, and pages the resulting `releases`. A reversed or overflowing window or a grouped window over 366 inclusive days raises `invalid_date_window`. Reject inconsistent grouped pages with `incomplete_calendar` to avoid partial schedules. In both modes `limit` defaults to 50 (max 1,000). `offset` and `totalCount` use the selected unit. Notices distinguish empty windows from out-of-range offsets and warn about dates beyond the current UTC year. Optional `last_updated` is release-wide. Data may reach FRED after the publisher's scheduled date, so consult the original source for time-sensitive releases.

### Release tables

Open a `release_id` at the root, then pass a section or table `element_id`. Optional `observation_date` selects a period. FRED can echo the requested release ID even for a foreign element. Verify ownership on each row and reconcile nested and flat copies by ID. Traverse parents before children, sorting siblings by numeric line then ID. Keep published `period` labels and string values when supplied. Reject disconnected hierarchies. Verify empty or mismatched responses against the release endpoint. An empty valid root returns a notice, an unverifiable branch raises `table_not_found` and an unknown release raises `release_not_found`. Read leaf rows through their parent.

## Regional data

One `series_id` selects a Maps group. Read coverage, geography, units, seasonal adjustment and frequency from group metadata. Choose `date` for a snapshot, `start_date` for an inclusive range through latest, or neither for latest. Preserve actual period dates and disclose any snapshot date adjustment. A range estimate uses native cadence and latest region count. Reject estimated or observed totals above 100,000 with `range_too_large` and `suggested_start_date`.

A Maps 500 can mean unsupported coverage or an outage. Check the ID with FRED before returning `no_regional_data` for a known series. A malformed or confirmed missing ID raises `series_not_found`. A response without rows inside reported coverage raises `SerializationError`. Keep explicit `null` values as unranked rows at the end of their period. Stage `value` as nullable `DOUBLE` even when the entire period is missing. A confirmed empty response outside coverage gets a notice.

Order rows newest first, then by descending numeric value and ascending region code, preserving leading zeros. Return `group`, `rows`, `totalCount`, `offset` and optional `next_offset`. Default to all rows through 500, otherwise 20. Clamp `limit` to 10,000 with a notice. If a nonempty page comes from a result larger than the page size, stage the **entire result**. Return `dataset.name`, `row_count` and `expires_at` on success. Disclose unavailable staging and past-end offsets.

## Board meetings and documents

Credit the [Board of Governors of the Federal Reserve System](https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm) through `source` and `source_url`. Use the current calendar first, then the historical index and published year pages. Without arguments return the last two past meetings plus ongoing and future entries using New York dates. A `year` from 1936 through 9999 selects published entries, including partial years, conference calls, unscheduled meetings, notation votes and cancellations. Preserve tentative and projection flags, linked documents and minutes release dates or references where supplied.

Pair `meeting_date` (any day of a meeting or `"latest"`) with `document` (`statement`, `implementation_note`, `minutes`). Latest searches for linked material by meeting. HTML statements and notes return Markdown. Minutes default to a heading outline, or pages up to 10,000 UTF-16 code units without headings. Choose one of `section`, `full: true` and `offset` using the previous `next_offset`. PDF-only material returns a URL and `text_available: false`.

Conflicting choices or invalid page positions raise `invalid_selection`. Distinguish `meeting_not_found`, `document_not_found` and `section_not_found` from `board_layout` (`SerializationError`). Missing archive links establish only what the Board lists.

## Dataframes

The tenant's shared DataCanvas uses `@duckdb/node-api` in npm, Docker and source installs. The desktop bundle omits native bindings. DuckDB fails closed on Workers. Enabled dataframe tools report `canvas_unavailable` without a canvas. Tables are in memory and disappear on restart.

- Stage each fetch under a fresh random `df_XXXXX_XXXXX` name. Record `source_tool`, `query_params`, creation and expiry timestamps, row count, truncation information and column schema in `ctx.state`. Remove untracked tables when provenance persistence fails. Replacing a canvas clears stale provenance. Describe and drop never create a canvas.
- Sweep expired tables lazily. Describe lists active tables newest first or returns a single match. Describe and drop trim `name` and compare ASCII identifiers case-insensitively while retaining registered spelling. A miss yields `missing_name` on describe or `dropped: false` on drop. The opt-in drop tool removes the table and its metadata before expiry.
- Run one SELECT, including CTEs, joins, aggregates and windows. The bridge denies system catalogs before framework SQL validation. Writes, DDL, external files, engine settings and `json_serialize_plan` are blocked. Use constant arguments for `range` and `generate_series`. As table sources, `histogram` and `histogram_values` accept static names such as `'My_Table'`, `'main.My_Table'` or qualified identifiers. Expressions and catalog-qualified strings are rejected.
- `row_limit` (default 1,000, max 10,000) bounds unregistered results. `preview` (0–10,000) controls inline rows. A provider cap sets `truncated: true` and omits `totalCount`. A smaller preview alone retains the count. BIGINT results serialize as strings. SQL NULL remains distinct from empty strings and literal `null` text.
- `register_as` stores a full derived table even for `preview: 0`. Use an unused identifier of up to 63 ASCII letters, digits and underscores beginning with a letter or underscore. Collisions raise `register_as_clash`. Read the materialized schema to preserve DuckDB types and nullability. Each derived table gets its own expiry independent of its sources.

### Cross-series SQL example

1. `fedreserve_get_observations(series_ids=["UNRATE","CPIAUCSL"], observation_start="2010-01-01")` → spills both series to canvas. Output includes `dataset.name`, such as `df_ABC12_DEF34`
2. Describe the returned table, then call `fedreserve_dataframe_query` with `sql="SELECT date, MAX(CASE WHEN series_id='UNRATE' THEN TRY_CAST(NULLIF(value, '.') AS DOUBLE) END) AS unrate, MAX(CASE WHEN series_id='CPIAUCSL' THEN TRY_CAST(NULLIF(value, '.') AS DOUBLE) END) AS cpi FROM df_ABC12_DEF34 GROUP BY date"` and `register_as="df_PIVOT_00001"` to persist a numeric pivot with missing values preserved as NULL.
3. Describe `df_PIVOT_00001`, then query `SELECT date, AVG(unrate) OVER (ORDER BY date ROWS BETWEEN 11 PRECEDING AND CURRENT ROW) AS rolling_12m_unrate FROM df_PIVOT_00001 ORDER BY date` for a rolling window. Verify monthly spacing before treating 12 rows as 12 months.
4. Use `register_as` again to persist the enriched analysis as a fresh dataframe for follow-up calls without re-running the source query.
