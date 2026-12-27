---
name: federal-reserve-guide
description: Use fedreserve_* tools to compare FRED indicators and ALFRED vintages, trace releases to tables and sources, rank regions, read Board FOMC documents or query staged data with DuckDB.
license: Apache-2.0
metadata:
  author: "cyanheads"
  version: "1.3"
---

## Scope

Use FRED for published economic series and release metadata, ALFRED for vintages, and the Board of Governors for FOMC meetings and documents. The server requires a FRED API key at startup. Only FRED and Maps requests use it.

An observation date identifies the period measured. A real-time date identifies what was known then. For a snapshot on date `D`, set both `realtime_start` and `realtime_end` to `D` on `fedreserve_get_observations`. Omit both for current values including revisions. A lone start extends to `9999-12-31` and a lone end goes back to `1776-07-04`. For multiple vintages use `units: "lin"` or omit units, and keep native frequency. FRED limits JSON requests to 2,000 vintage dates. Split the real-time window if it exceeds that limit. Narrower observation dates or a smaller page won't help.

## Identifiers

- Take a series ID from search, a release or a category. To find related series, request `include_categories: true` for a known ID, then pass the category ID to `fedreserve_browse_categories`. Use `include_tags: true` for search tags. Separate names with semicolons and keep commas inside names.
- For “What comes out this week?”, start with `fedreserve_list_release_dates` and supply both dates. Take a release ID from that calendar, from a release lookup, or request the optional release mapping on the series metadata. For an ambiguous release name, match the intended publication to a listed alternative and retry with its exact ID, or narrow `release_search` when the error shows the first 10 of a larger match set.
- Take the staged table name from `dataset.name` on an observation or regional result, or from `registered_as` on a SQL result. Look it up with `fedreserve_dataframe_describe` before writing SQL. There is no `canvas_id`.

## Gates

- Check title, units, frequency and seasonal adjustment before comparing series. Request `include_notes: true` for methodology and source terms. For a vintage window, inspect `units_history` before comparing values across revisions. A change in base year can move a level even without a revision to growth.
- Compare published rates with `lin`. For a percent series, `ch1` gives the difference from a year ago in percentage points and `pc1` gives relative percent change. For year-over-year inflation from a price index, use `pc1`. Read the transformation label separately from the native units. When downsampling annualized rates, use `avg` (the default) to preserve the rate basis. A numeric sum can cover only part of a period. Check the cutoff in any notice before comparing it with a complete period.
- Preserve `.` as missing and the returned text when reporting exact values. For the latest available numeric value, page newest first until you find one and report its observation date.
- Inspect failed and deferred IDs before reporting a comparison as complete. Request deferred IDs separately and resolve failures or disclose the gap. Before concluding a search, release, or category lacks a series, check result counts and remaining pages. If the FRED search window is exhausted, narrow the query or add filters.
- For a calendar grouped by publication, use `group_by: "release"` on windows of up to 366 days. An update timestamp belongs to the release as a whole. A scheduled date need not be the day FRED receives the data. If the schedule is unavailable or empty, leave the next date unknown. Next year's dates may be only partly posted even when some releases appear.
- Metadata calls process 50 unique IDs, or 25 when requesting categories, tags or release mapping. Follow `deferred_ids` and honor any `retryAfter` in seconds before retrying. Use early dataframe deletion only when requested and enabled. Check the registered spelling before dropping a table.

## Core chain

For unemployment and underemployment, use `fedreserve_search_series` to resolve the series and `fedreserve_get_series` to check that their rates and frequencies are comparable. Fetch the same date range at published levels with `fedreserve_get_observations` and compare matching periods. For the next release, request the series-to-release mapping with the metadata and pass its release ID to `fedreserve_get_release`.

## Workflows

### Read FOMC decisions

Use `fedreserve_get_fomc` for meeting dates. FRED release 101 can list every day. Pair `meeting_date: "latest"` with the desired `document` to find the most recent linked statement, implementation note or minutes. They may be from different meetings. To compare documents from one meeting, use either meeting day and specify each document separately.

For minutes, select a returned heading with `section`, or request `full: true`. If a page has no outline, pass its `next_offset` back as `offset` with the same meeting and document. For PDF-only entries use the Board link. Cite the Board of Governors and the source URL. Distinguish the document's publication date from the meeting date.

### Trace a release to a series

Pass the release ID to `fedreserve_get_release_table`, then reuse that release ID with a section or table's `element_id`. For GDP contributions, start with release 53 and follow 13690 → 12913 → 12914 for quarterly figures. Use the period label returned for each value. To calculate changes over time, take the row's `series_id` to `fedreserve_get_observations`. For attribution, check the release sources and the series notes.

### Compare regions

Use a representative series ID on `fedreserve_get_regional_data`. For unemployment, `WAUR` selects states and `WAKING5URN` selects counties. Check seasonal adjustment before comparing the groups. Maps can return `null` for individual regions or an entire period. Exclude missing values from rankings and keep them as SQL NULL. Match rows by actual date and keep `region_code` as text to preserve leading zeros. A request for a future date can return an earlier period. Use `next_offset` for further pages or query the complete staged result. A range runs from `start_date` to the latest period, so use a single `date` for a historical snapshot.

### Page observations

Keep series, date range, vintages, transformation, aggregation and sort order fixed while paging. With DataCanvas, multi-series results still stage when small. Up to 500 fetched rows appear in full. Above 500, the preview shows up to 20 of the newest fetched rows across series. Counts and bounds cover the full staged page. Follow each series' continuation offset in `message`, even when the aggregate total is unknown. Each new staged page has its own table. Without a dataset the default inline page is 20 per series, including in the Claude Desktop bundle.

### Query staged observations

When observations are staged, pass the exact `dataset.name` to `fedreserve_dataframe_describe` before writing SQL with `fedreserve_dataframe_query`. A separate observation fetch that stages rows creates a fresh table in the same tenant's workspace. Keep both names to join results from separate fetches. Use the returned expiry for each table. Reads leave that deadline fixed, and a server restart clears staged tables. Re-fetch observations if the table is gone. Staged pulls with `realtime_start` or `realtime_end` include nullable `realtime_start` and `realtime_end` columns; multi-vintage pulls can hold multiple rows per `(series_id, date)`, so filter or group by vintage columns as well as `date`.

Use a single DuckDB SELECT, including CTEs, joins, or windows as needed. To pivot two rate series fetched together, substitute the table name you described and convert observation text before doing arithmetic.

```sql
SELECT date,
       MAX(TRY_CAST(NULLIF(value, '.') AS DOUBLE))
         FILTER (WHERE series_id = 'UNRATE') AS unemployment_rate,
       MAX(TRY_CAST(NULLIF(value, '.') AS DOUBLE))
         FILTER (WHERE series_id = 'U6RATE') AS underemployment_rate
FROM df_ABCDE_12345
GROUP BY date
ORDER BY date
```

Keep the SQL result's NULLs as missing. If the provider caps a query result, narrow the query or materialize the full result for a later query. A small inline preview can accompany a complete staged table.
