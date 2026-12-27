/**
 * @fileoverview Rank regional observations and stage full result sets for SQL.
 * @module mcp-server/tools/definitions/fedreserve-get-regional-data
 */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline, withRetry } from '@cyanheads/mcp-ts-core/utils';
import { getCanvasBridge, toDatasetField } from '@/services/canvas-bridge/canvas-bridge.js';
import { RegionalGroup, readRegionalData } from '@/services/fred/regional-data.js';
import { OptionalIsoDateSchema } from '../optional-iso-date.js';

const name = 'fedreserve_get_regional_data';
const MAX_LIMIT = 10_000;

/** Fetch one regional series group and page the ranked observations. */
export const fedreserveGetRegionalDataTool = tool(name, {
  title: 'Get FRED Regional Data',
  description:
    'Rank regions for one FRED Maps series such as WAUR (states) or WAKING5URN (counties). Use date for one period, start_date for a range through latest, or neither for latest. Ranges may contain up to 100,000 rows. Results exceeding the page size are staged for fedreserve_dataframe_query when available.',
  annotations: { readOnlyHint: true, openWorldHint: true },
  errors: [
    {
      reason: 'series_not_found',
      code: JsonRpcErrorCode.NotFound,
      when: 'The series ID is malformed or FRED confirms it does not exist.',
      recovery: 'Use fedreserve_search_series to find a valid regional series ID.',
    },
    {
      reason: 'no_regional_data',
      code: JsonRpcErrorCode.NotFound,
      when: 'Maps failed for a known FRED series.',
      recovery: 'Retry later or use fedreserve_get_observations for this series.',
    },
    {
      reason: 'range_too_large',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The estimated or observed range exceeds 100,000 rows.',
      recovery: 'Use the suggested start_date or select one period with date.',
    },
  ],
  input: z
    .object({
      series_id: z
        .string()
        .trim()
        .min(1)
        .describe('One FRED series ID in the desired regional group.'),
      date: OptionalIsoDateSchema.describe(
        'Snapshot date (YYYY-MM-DD). Defaults to latest. Omit when using start_date.',
      ),
      start_date: OptionalIsoDateSchema.describe(
        'Inclusive start date (YYYY-MM-DD) for all periods through latest. Omit when using date.',
      ),
      limit: z
        .int()
        .positive()
        .optional()
        .describe(
          'Inline page size, clamped to 10,000. Defaults to all rows through 500, otherwise 20.',
        ),
      offset: z.int().nonnegative().default(0).describe('Rows to skip (default 0).'),
    })
    .refine((input) => !(input.date && input.start_date), {
      message: 'Supply date or start_date, not both.',
      path: ['start_date'],
    }),
  output: z.object({
    group: RegionalGroup.describe('Maps series group and coverage.'),
    rows: z
      .array(
        z
          .object({
            date: z.string().describe('Actual observation period (YYYY-MM-DD).'),
            region: z.string().describe('Region name.'),
            region_code: z.string().describe('Geographic code with leading zeros intact.'),
            series_id: z.string().describe('FRED series for this region.'),
            value: z.number().nullable().describe('Observation in group units, null if missing.'),
          })
          .describe('One regional observation.'),
      )
      .describe(
        'Newest dates first, then descending value (nulls last) and ascending region code.',
      ),
    offset: z.number().describe('Rows skipped.'),
    next_offset: z.number().optional().describe('Use this offset to fetch the next page.'),
    dataset: z
      .object({
        name: z.string().describe('Table name for fedreserve_dataframe_query.'),
        row_count: z.number().describe('Staged row count.'),
        expires_at: z.string().describe('Expiration timestamp in UTC.'),
      })
      .optional()
      .describe('Complete regional result available for SQL.'),
  }),
  enrichment: {
    totalCount: z.number().describe('Total rows before paging.'),
    notice: z
      .string()
      .optional()
      .describe('Date changes, page limits, empty result guidance or staging status.'),
  },
  async handler(input, ctx) {
    return await withRetry(
      async ({ signal }) => {
        const context = { ...ctx, signal };
        const { group, rows, notice } = await readRegionalData(input, context);
        const notices = notice ? [notice] : [];
        const missing = rows.reduce((n, row) => n + Number(row.value === null), 0);
        if (missing)
          notices.push(
            `Maps returned ${missing} missing ${missing === 1 ? 'value' : 'values'} across the full result. Nulls follow numeric values within each date.`,
          );
        const { offset } = input;
        const limit = Math.min(MAX_LIMIT, input.limit ?? (rows.length > 500 ? 20 : 500));
        if (input.limit && input.limit > MAX_LIMIT)
          notices.push(`Requested limit ${input.limit} reduced to ${MAX_LIMIT}.`);
        const page = rows.slice(offset, offset + limit);
        if (!page.length && rows.length)
          notices.push(
            `Offset ${offset} is past the final row. Use an offset below ${rows.length}.`,
          );
        const registered =
          page.length && rows.length > limit
            ? await getCanvasBridge()?.registerDataframe(context, {
                sourceTool: name,
                queryParams: input,
                rows,
                // Inference alone would type an entirely missing period as VARCHAR.
                schema: [
                  { name: 'date', type: 'VARCHAR' },
                  { name: 'region', type: 'VARCHAR' },
                  { name: 'region_code', type: 'VARCHAR' },
                  { name: 'series_id', type: 'VARCHAR' },
                  { name: 'value', type: 'DOUBLE', nullable: true },
                ],
              })
            : undefined;
        signal.throwIfAborted();
        if (page.length && rows.length > limit && !registered)
          notices.push('Dataframe staging unavailable. Use offset to page inline.');
        ctx.enrich.total(rows.length);
        if (notices.length) ctx.enrich.notice(notices.join(' '));
        const next = offset + page.length;
        return {
          group,
          rows: page,
          offset,
          ...(next < rows.length && { next_offset: next }),
          ...(registered && { dataset: toDatasetField(registered) }),
        };
      },
      {
        operation: 'FRED regional data',
        signal: ctx.signal,
        deadlineMs: 50_000,
        maxRetries: 0,
        isTransient: () => false,
      },
    );
  },
  format: ({ group, rows, offset, next_offset, dataset }) => {
    const lines = [
      `**${escapeMarkdownInline(group.title)}** · group ${escapeMarkdownInline(group.series_group)} · ${escapeMarkdownInline(group.region_type)} · ${escapeMarkdownInline(group.units)} · ${escapeMarkdownInline(group.frequency)} · ${escapeMarkdownInline(group.season)} · ${group.min_date} to ${group.max_date}`,
      `Offset ${offset}${next_offset !== undefined ? ` · next_offset=${next_offset}` : ''}`,
    ];
    if (dataset)
      lines.push(
        `Dataframe ${escapeMarkdownInline(dataset.name)} · ${dataset.row_count} rows · expires ${dataset.expires_at}`,
      );
    for (const row of rows)
      lines.push(
        `- ${row.date} · ${escapeMarkdownInline(row.region)} (${escapeMarkdownInline(row.region_code)}) · ${escapeMarkdownInline(row.series_id)} · ${row.value}`,
      );
    return [{ type: 'text', text: lines.join('\n') }];
  },
});
