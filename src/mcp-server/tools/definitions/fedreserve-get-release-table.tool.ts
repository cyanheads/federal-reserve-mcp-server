/**
 * @fileoverview Browse FRED release sections and read published table lines.
 * @module mcp-server/tools/definitions/fedreserve-get-release-table
 */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline, withRetry } from '@cyanheads/mcp-ts-core/utils';
import { readReleaseTable } from '@/services/fred/release-table.js';
import { OptionalIsoDateSchema } from '../optional-iso-date.js';

/** Browse a release or read one table with period labels and values. */
export const fedreserveGetReleaseTableTool = tool('fedreserve_get_release_table', {
  title: 'Get FRED Release Table',
  description:
    'Browse the sections of a FRED release, then pass a section or table element_id to see its children. Read contribution lines and index values in hierarchy order for the latest or a historical period. For example, use release_id 53 and element_id 12914 for quarterly GDP contributions.',
  annotations: { readOnlyHint: true, openWorldHint: true },
  errors: [
    {
      reason: 'release_not_found',
      code: JsonRpcErrorCode.NotFound,
      when: 'FRED does not recognize the release.',
      recovery: 'Find a release_id with fedreserve_get_release using release_search.',
    },
    {
      reason: 'table_not_found',
      code: JsonRpcErrorCode.NotFound,
      when: 'The element is unknown, belongs to another release or has no verifiable children.',
      recovery: 'Use the parent element_id to read a leaf or omit element_id to list top sections.',
    },
  ],
  input: z.object({
    release_id: z.int().positive().describe('Numeric FRED release ID.'),
    element_id: z
      .int()
      .positive()
      .optional()
      .describe('Section or table ID to open. Omit for top sections.'),
    observation_date: OptionalIsoDateSchema.describe(
      'Date in the requested observation period (YYYY-MM-DD). Defaults to latest.',
    ),
  }),
  output: z.object({
    release_id: z.number().describe('FRED release ID.'),
    element_id: z.number().optional().describe('Selected element ID.'),
    name: z.string().optional().describe('Selected section or table name.'),
    elements: z
      .array(
        z
          .object({
            element_id: z
              .number()
              .describe('Element ID. Pass a section or table ID as element_id to drill down.'),
            name: z.string().describe('Element label.'),
            type: z.string().describe('FRED element type, such as section, table or series.'),
            level: z.number().describe('Nesting level in this view.'),
            line: z.string().optional().describe('Published line number.'),
            series_id: z.string().optional().describe('FRED series ID for a data line.'),
            value: z.string().optional().describe('Observation value with published precision.'),
            period: z.string().optional().describe('FRED observation period label.'),
          })
          .describe('One section, table or data line.'),
      )
      .describe('Distinct elements in parent-first order.'),
  }),
  enrichment: {
    notice: z.string().optional().describe('Navigation guidance for empty releases or branches.'),
  },
  async handler(input, ctx) {
    const result = await withRetry(({ signal }) => readReleaseTable(input, { ...ctx, signal }), {
      operation: 'FRED release table',
      signal: ctx.signal,
      deadlineMs: 50_000,
      maxRetries: 0,
      isTransient: () => false,
    });
    if (!result.elements.length)
      ctx.enrich.notice(
        'No tables listed. Use fedreserve_get_release with this release_id to find its series.',
      );
    else if (result.elements.some((e) => e.type === 'section' || e.type === 'table'))
      ctx.enrich.notice(
        'Pass the element_id of a section or table with the same release_id to open it.',
      );
    return result;
  },
  format: ({ release_id, element_id, name, elements }) => {
    const lines = [
      `**Release ${release_id}**${element_id ? ` · element_id=${element_id}` : ''}${name ? ` · ${escapeMarkdownInline(name)}` : ''}`,
    ];
    for (const e of elements) {
      const parts = [
        `${escapeMarkdownInline(e.type)} element_id=${e.element_id} (level ${e.level})`,
      ];
      if (e.line) parts.push(`line ${escapeMarkdownInline(e.line)}`);
      parts.push(escapeMarkdownInline(e.name));
      if (e.series_id) parts.push(escapeMarkdownInline(e.series_id));
      if (e.value) parts.push(escapeMarkdownInline(e.value));
      if (e.period) parts.push(escapeMarkdownInline(e.period));
      lines.push(
        `${'  '.repeat(Math.min(elements.length, Math.max(0, e.level)))}- ${parts.join(' · ')}`,
      );
    }
    return [{ type: 'text', text: lines.join('\n') }];
  },
});
