/**
 * @fileoverview List active canvas dataframes created by fedreserve_get_observations
 * spills or registered via fedreserve_dataframe_query (register_as), with provenance,
 * TTL, column schema, and row count. Lazy-sweeps expired tables before responding.
 * @module mcp-server/tools/definitions/fedreserve-dataframe-describe
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline } from '@cyanheads/mcp-ts-core/utils';
import { getCanvasBridge } from '@/services/canvas-bridge/canvas-bridge.js';

export const fedreserveDataframeDescribeTool = tool('fedreserve_dataframe_describe', {
  title: 'Describe FRED Dataframes',
  description:
    'List active canvas dataframes staged by fedreserve_get_observations or fedreserve_get_regional_data (df_<id> handles), or registered via fedreserve_dataframe_query register_as (caller-selected names), with provenance, TTL, column schema, and row count. Optionally filter to a single dataframe by name. Unavailable when the server sets CANVAS_PROVIDER_TYPE=none.',
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },

  errors: [
    {
      reason: 'canvas_unavailable',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'The DataCanvas service is not configured for this deployment.',
      recovery:
        'Set CANVAS_PROVIDER_TYPE=duckdb in the server environment and restart to enable dataframes.',
    },
  ],

  input: z.object({
    name: z
      .string()
      .optional()
      .describe('Table name, trimmed and matched without regard to case. Omit to list all.'),
  }),

  output: z.object({
    dataframes: z
      .array(
        z
          .object({
            name: z.string().describe('Canvas table name.'),
            source_tool: z.string().describe('Tool that produced this dataframe.'),
            query_params: z
              .record(z.string(), z.unknown())
              .describe('Input parameters the source tool was called with.'),
            created_at: z.string().describe('ISO 8601 creation timestamp.'),
            expires_at: z
              .string()
              .describe('ISO 8601 expiry timestamp set when the dataframe was created.'),
            row_count: z.number().describe('Rows materialized in the dataframe.'),
            truncated: z
              .boolean()
              .describe('True when the upstream source had more rows than were materialized.'),
            max_rows: z
              .number()
              .optional()
              .describe('Materialization cap that produced truncated, when applicable.'),
            column_schema: z
              .array(
                z
                  .object({
                    name: z.string().describe('Column name.'),
                    type: z.string().describe('Canvas column type (VARCHAR, BIGINT, DOUBLE, ...).'),
                    nullable: z.boolean().describe('Whether the column permits NULL.'),
                  })
                  .describe('One column declaration in the dataframe schema.'),
              )
              .describe('Resolved column schema. All FRED dataframe columns are nullable.'),
          })
          .describe('Provenance and schema for one dataframe.'),
      )
      .describe('Matching active dataframes for this tenant, newest first.'),
    missing_name: z
      .string()
      .optional()
      .describe('Requested name when no active dataframe matches.'),
  }),

  async handler(input, ctx) {
    const bridge = getCanvasBridge();
    if (!bridge) {
      throw ctx.fail('canvas_unavailable', 'DataCanvas is not configured on this server.');
    }

    const entries = await bridge.describe(ctx, input.name);
    return {
      dataframes: entries.map((meta) => ({
        name: meta.tableName,
        source_tool: meta.sourceTool,
        query_params: meta.queryParams,
        created_at: meta.createdAt,
        expires_at: meta.expiresAt,
        row_count: meta.rowCount,
        truncated: meta.truncated,
        max_rows: meta.maxRows,
        column_schema: meta.columnSchema.map((c) => ({
          name: c.name,
          type: c.type,
          nullable: c.nullable ?? true,
        })),
      })),
      ...(input.name !== undefined && entries.length === 0 && { missing_name: input.name }),
    };
  },

  format: (result) => {
    const lines: string[] = [];
    if (result.missing_name !== undefined) {
      lines.push(
        `No active dataframe named ${escapeMarkdownInline(result.missing_name)}. Omit name to list active dataframes.`,
      );
    }
    if (result.dataframes.length === 0) {
      return [{ type: 'text', text: lines[0] ?? 'No active dataframes.' }];
    }
    lines.push(`**${result.dataframes.length} active dataframe(s):**\n`);
    for (const df of result.dataframes) {
      const truncated = df.truncated
        ? ` (truncated${df.max_rows ? ` at ${df.max_rows}` : ''})`
        : '';
      const title = `${escapeMarkdownInline(df.name)}`;
      lines.push(title.includes('\n') ? title : `### ${title}`);
      lines.push(`- Source: ${escapeMarkdownInline(df.source_tool)}`);
      lines.push(`- Rows: ${df.row_count}${truncated}`);
      lines.push(
        `- Created: ${escapeMarkdownInline(df.created_at)} — Expires: ${escapeMarkdownInline(df.expires_at)}`,
      );
      const params = Object.entries(df.query_params)
        .map(([k, v]) => `${k}=${JSON.stringify(v)}`)
        .join(', ');
      if (params) lines.push(`- Params: ${escapeMarkdownInline(params)}`);
      const cols = df.column_schema
        .map((c) => `${c.name}:${c.type} (nullable=${c.nullable})`)
        .join(', ');
      lines.push(`- Columns: ${escapeMarkdownInline(cols)}`);
      lines.push('');
    }
    return [{ type: 'text', text: lines.join('\n').trimEnd() }];
  },
});
