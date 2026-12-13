/**
 * @fileoverview Tests for the fedreserve_dataframe_describe tool.
 * @module tests/tools/fedreserve-dataframe-describe.tool.test
 */

import type { HandlerContext, ReasonOf } from '@cyanheads/mcp-ts-core';
import { createMockContext, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fedreserveDataframeDescribeTool } from '@/mcp-server/tools/definitions/fedreserve-dataframe-describe.tool.js';

const mockDescribe = vi.fn();

vi.mock('@/services/canvas-bridge/canvas-bridge.js', () => ({
  getCanvasBridge: () => ({ describe: mockDescribe }),
}));

const SAMPLE_META = {
  tableName: 'df_ABC12_DEF34',
  sourceTool: 'fedreserve_get_observations',
  queryParams: { series_ids: ['UNRATE'], observation_start: '2020-01-01' },
  createdAt: '2026-05-21T10:00:00.000Z',
  expiresAt: '2026-05-22T10:00:00.000Z',
  rowCount: 75,
  truncated: false,
  maxRows: undefined,
  columnSchema: [
    { name: 'series_id', type: 'VARCHAR', nullable: true },
    { name: 'date', type: 'VARCHAR', nullable: true },
    { name: 'value', type: 'VARCHAR', nullable: true },
  ],
};

describe('fedreserveDataframeDescribeTool', () => {
  let ctx: HandlerContext<ReasonOf<typeof fedreserveDataframeDescribeTool.errors>>;

  beforeEach(() => {
    ctx = createMockContext({ errors: fedreserveDataframeDescribeTool.errors });
    mockDescribe.mockReset();
  });

  it('lists all dataframes when no name filter provided', async () => {
    mockDescribe.mockResolvedValueOnce([SAMPLE_META]);

    const input = fedreserveDataframeDescribeTool.input.parse({});
    const result = await fedreserveDataframeDescribeTool.handler(input, ctx);

    expect(result.dataframes).toHaveLength(1);
    expect(result.dataframes[0]).toMatchObject({
      name: 'df_ABC12_DEF34',
      source_tool: 'fedreserve_get_observations',
      row_count: 75,
      truncated: false,
    });
    expect(result.dataframes[0]?.column_schema).toHaveLength(3);
  });

  it('returns empty array when no dataframes are active', async () => {
    mockDescribe.mockResolvedValueOnce([]);

    const input = fedreserveDataframeDescribeTool.input.parse({});
    const result = await fedreserveDataframeDescribeTool.handler(input, ctx);

    expect(result.dataframes).toHaveLength(0);
  });

  it('names a missing filtered dataframe and suggests listing active tables', async () => {
    mockDescribe.mockResolvedValueOnce([]);
    const result = await runToolContract(fedreserveDataframeDescribeTool, { name: 'my_table' });
    expect(result.structuredContent).toMatchObject({ dataframes: [], missing_name: 'my_table' });
    expect(JSON.stringify(result.content)).toContain('Omit name');
  });

  it('format shows table name, row count, and columns', () => {
    const output = {
      dataframes: [
        {
          name: 'df_ABC12_DEF34',
          source_tool: 'fedreserve_get_observations',
          query_params: { series_ids: ['UNRATE'] },
          created_at: '2026-05-21T10:00:00.000Z',
          expires_at: '2026-05-22T10:00:00.000Z',
          row_count: 75,
          truncated: false,
          column_schema: [{ name: 'value', type: 'VARCHAR', nullable: true }],
        },
      ],
    };
    const blocks = fedreserveDataframeDescribeTool.format!(output);
    const text = (blocks[0] as { text: string }).text;
    expect(text).toContain('df_ABC12_DEF34');
    expect(text).toContain('75');
    expect(text).toContain('fedreserve_get_observations');
  });

  it('describes custom-named tables created via fedreserve_dataframe_query register_as', async () => {
    mockDescribe.mockResolvedValueOnce([
      {
        tableName: 'dgs10_typed',
        sourceTool: 'fedreserve_dataframe_query',
        queryParams: { sql: 'SELECT 1 AS a' },
        createdAt: '2026-12-13T20:05:53.113Z',
        expiresAt: '2026-12-14T20:05:53.113Z',
        rowCount: 1,
        truncated: false,
        maxRows: undefined,
        columnSchema: [{ name: 'a', type: 'INTEGER', nullable: true }],
      },
    ]);
    const result = await runToolContract(fedreserveDataframeDescribeTool, {});
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({
      dataframes: [{ name: 'dgs10_typed', source_tool: 'fedreserve_dataframe_query' }],
    });
    expect(JSON.stringify(result.content)).toContain('dgs10_typed');
    expect(JSON.stringify(result.content)).toContain('fedreserve_dataframe_query');
  });

  it('documents both fedreserve_get_observations and fedreserve_dataframe_query sources', () => {
    expect(fedreserveDataframeDescribeTool.description).toContain('fedreserve_get_observations');
    expect(fedreserveDataframeDescribeTool.description).toContain('fedreserve_dataframe_query');
    expect(fedreserveDataframeDescribeTool.description).toContain('register_as');
  });

  it('format shows "No active dataframes" for empty result', () => {
    const blocks = fedreserveDataframeDescribeTool.format!({ dataframes: [] });
    const text = (blocks[0] as { text: string }).text;
    expect(text).toContain('No active dataframes');
  });
});

it('has canvas_unavailable declared in errors', () => {
  expect(
    fedreserveDataframeDescribeTool.errors?.some((e) => e.reason === 'canvas_unavailable'),
  ).toBe(true);
});
