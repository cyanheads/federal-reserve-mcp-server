/**
 * @fileoverview Tests for the fedreserve_dataframe_query tool.
 * @module tests/tools/fedreserve-dataframe-query.tool.test
 */

import type { HandlerContext, ReasonOf } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fedreserveDataframeQueryTool } from '@/mcp-server/tools/definitions/fedreserve-dataframe-query.tool.js';

const mockQuery = vi.fn();

vi.mock('@/services/canvas-bridge/canvas-bridge.js', () => ({
  getCanvasBridge: () => ({ query: mockQuery }),
}));

describe('fedreserveDataframeQueryTool', () => {
  let ctx: HandlerContext<ReasonOf<typeof fedreserveDataframeQueryTool.errors>>;

  beforeEach(() => {
    ctx = createMockContext({ errors: fedreserveDataframeQueryTool.errors });
    mockQuery.mockReset();
  });

  it('returns query results with columns and rows', async () => {
    mockQuery.mockResolvedValueOnce({
      result: {
        columns: ['date', 'value'],
        rowCount: 2,
        rows: [
          { date: '2020-01-01', value: '3.5' },
          { date: '2020-02-01', value: '3.5' },
        ],
      },
    });

    const input = fedreserveDataframeQueryTool.input.parse({
      sql: 'SELECT date, value FROM df_ABC12_DEF34',
    });
    const result = await fedreserveDataframeQueryTool.handler(input, ctx);

    expect(result.columns).toEqual(['date', 'value']);
    expect(result.row_count).toBe(2);
    expect(result.rows).toHaveLength(2);
    expect(result.registered_as).toBeUndefined();
  });

  it.each([
    { rowCount: 12, rows: [{ value: '1' }, { value: '2' }] },
    { rowCount: 4, rows: [{ value: '1' }] },
    { rowCount: 0, rows: [] },
  ])('mirrors provider rowCount in both final enrichment surfaces: %j', async (providerResult) => {
    mockQuery.mockResolvedValueOnce({ result: { columns: ['value'], ...providerResult } });
    const result = await runToolContract(fedreserveDataframeQueryTool, {
      sql: 'SELECT value FROM df_ABC12_DEF34',
      preview: 2,
      row_limit: 4,
    });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({
      row_count: providerResult.rowCount,
      totalCount: providerResult.rowCount,
      rows: providerResult.rows,
    });
    expect(result.content.at(-1)).toMatchObject({
      text: expect.stringContaining(`${providerResult.rowCount} total`),
    });
  });

  it('returns registered_as and expires_at when register_as provided', async () => {
    mockQuery.mockResolvedValueOnce({
      result: {
        columns: ['date', 'value'],
        rowCount: 10,
        rows: [],
        tableName: 'df_XYZ99_PQR77',
      },
      meta: {
        tableName: 'df_XYZ99_PQR77',
        expiresAt: '2026-05-22T10:00:00.000Z',
      },
    });

    const input = fedreserveDataframeQueryTool.input.parse({
      sql: 'SELECT date, value FROM df_ABC12_DEF34',
      register_as: 'df_XYZ99_PQR77',
    });
    const result = await fedreserveDataframeQueryTool.handler(input, ctx);

    expect(result.registered_as).toBe('df_XYZ99_PQR77');
    expect(result.expires_at).toBe('2026-05-22T10:00:00.000Z');
  });

  it('guides callers to choose a fresh name when registration collides and overrides framework recovery hint', async () => {
    mockQuery.mockRejectedValueOnce(
      new McpError(JsonRpcErrorCode.ValidationError, 'Drop it before reusing the name.', {
        reason: 'register_as_clash',
        tableName: 'dgs10_typed',
        recovery: {
          hint: "A table or view with this name is already staged on the canvas. Use another name for the result, or query the staged one if it holds what you need — list what is staged with this server's dataframe-describe tool.",
        },
      }),
    );
    const result = await runToolContract(fedreserveDataframeQueryTool, {
      sql: 'SELECT 1 AS a',
      register_as: 'dgs10_typed',
    });
    const expectedHint =
      'Choose a different register_as name, or list active tables with fedreserve_dataframe_describe.';
    expect(result.structuredContent).toMatchObject({
      error: {
        data: {
          reason: 'register_as_clash',
          tableName: 'dgs10_typed',
          recovery: { hint: expectedHint },
        },
      },
    });
    const text = JSON.stringify(result.content);
    expect(text).toContain(expectedHint);
    expect(text).not.toContain("this server's dataframe-describe tool");
    expect(text).not.toContain('Drop it');
  });

  it('falls back to input.register_as when provider register_as_clash omits tableName', async () => {
    mockQuery.mockRejectedValueOnce(
      new McpError(JsonRpcErrorCode.ValidationError, 'Already exists.', {
        reason: 'register_as_clash',
        recovery: { hint: 'framework hint' },
      }),
    );
    const result = await runToolContract(fedreserveDataframeQueryTool, {
      sql: 'SELECT 1 AS a',
      register_as: 'fallback_table',
    });
    const expectedHint =
      'Choose a different register_as name, or list active tables with fedreserve_dataframe_describe.';
    expect(result.structuredContent).toMatchObject({
      error: {
        data: {
          reason: 'register_as_clash',
          tableName: 'fallback_table',
          recovery: { hint: expectedHint },
        },
      },
    });
    expect(JSON.stringify(result.content)).not.toContain('framework hint');
  });

  it('documents both df_<id> spills and register_as tables in tool and sql descriptions', () => {
    expect(fedreserveDataframeQueryTool.description).toContain('fedreserve_get_observations');
    expect(fedreserveDataframeQueryTool.description).toContain('fedreserve_dataframe_query');
    expect(fedreserveDataframeQueryTool.description).toContain('register_as');
    expect(fedreserveDataframeQueryTool.description).toContain('df_<id>');
    const sqlDesc = fedreserveDataframeQueryTool.input.shape.sql.description ?? '';
    expect(sqlDesc).toContain('df_<id>');
    expect(sqlDesc).toContain('register_as');
  });

  it('throws canvas_unavailable when bridge not configured', async () => {
    // Test the error contract is declared correctly
    expect(
      fedreserveDataframeQueryTool.errors?.some((e) => e.reason === 'canvas_unavailable'),
    ).toBe(true);
  });

  it('format renders a markdown table of results', () => {
    const output = {
      columns: ['date', 'value'],
      row_count: 2,
      rows: [
        { date: '2020-01-01', value: '3.5' },
        { date: '2020-02-01', value: '3.5' },
      ],
    };
    const blocks = fedreserveDataframeQueryTool.format!(output);
    const text = (blocks[0] as { text: string }).text;
    expect(text).toContain('date');
    expect(text).toContain('value');
    expect(text).toContain('2020-01-01');
    expect(text).toContain('3.5');
  });

  it('format shows capped note when row_count exceeds rows returned', () => {
    const output = {
      columns: ['date', 'value'],
      row_count: 5000,
      rows: [{ date: '2020-01-01', value: '3.5' }],
    };
    const blocks = fedreserveDataframeQueryTool.format!(output);
    const text = (blocks[0] as { text: string }).text;
    expect(text).toContain('5000');
    expect(text).toContain('showing 1');
  });

  it('format shows registered_as when present', () => {
    const output = {
      columns: ['date'],
      row_count: 0,
      rows: [],
      registered_as: 'df_XYZ99_PQR77',
      expires_at: '2026-05-22T10:00:00.000Z',
    };
    const blocks = fedreserveDataframeQueryTool.format!(output);
    const text = (blocks[0] as { text: string }).text;
    expect(text).toContain('df_XYZ99_PQR77');
  });

  it('format preserves SQL NULL in JSON and stringifies other primitives', () => {
    const blocks = fedreserveDataframeQueryTool.format!({
      columns: ['a', 'b', 'c', 'd'],
      row_count: 1,
      rows: [{ a: null, b: undefined, c: 42, d: true }],
    });
    const text = (blocks[0] as { text: string }).text;
    expect(text).toMatch(/^```json\n/);
    expect(JSON.parse(text.slice(8, text.lastIndexOf('```')))).toMatchObject({
      rows: [{ a: null, c: 42, d: true }],
    });
  });

  it('keeps line breaks and NULs in query results that a Markdown table cannot render', () => {
    const column = 'heading\nwith a break';
    const result = {
      columns: [column],
      row_count: 1,
      rows: [{ [column]: 'first\r\nsecond\0' }],
    };
    const [block] = fedreserveDataframeQueryTool.format!(result);
    const text = (block as { text: string }).text;
    expect(text).toMatch(/^```json\n/);
    expect(JSON.parse(text.slice(8, text.lastIndexOf('```')))).toEqual(result);
  });

  it('format says no rows when the result set is empty', () => {
    const blocks = fedreserveDataframeQueryTool.format!({
      columns: ['a'],
      row_count: 0,
      rows: [],
    });
    expect((blocks[0] as { text: string }).text).toContain('_No rows._');
  });

  it('marks truncated Markdown results across both structuredContent and content[]', async () => {
    mockQuery.mockResolvedValueOnce({
      result: {
        columns: ['date', 'value'],
        rowCount: 1,
        truncated: true,
        rows: [{ date: '2020-01-01', value: '3.5' }],
      },
    });
    const result = await runToolContract(fedreserveDataframeQueryTool, {
      sql: 'SELECT date, value FROM df_ABC12_DEF34',
      row_limit: 1,
    });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({
      columns: ['date', 'value'],
      row_count: 1,
      truncated: true,
      rows: [{ date: '2020-01-01', value: '3.5' }],
    });
    const text = (result.content[0] as { text: string }).text;
    expect(text).toContain('Result capped at 1 row (truncated).');
    expect(text).toContain('| 2020-01-01 | 3.5 |');
  });

  it('format renders row entries whose keys are absent from columns', () => {
    const blocks = fedreserveDataframeQueryTool.format!({
      columns: ['date'],
      row_count: 1,
      rows: [{ date: '2020-01-01', extra: 'surplus_val' }],
    });
    const text = (blocks[0] as { text: string }).text;
    expect(text).toContain('| date | extra |');
    expect(text).toContain('| 2020-01-01 | surplus_val |');
  });

  it('format falls back to JSON when a surplus row key contains a line break', () => {
    const result = {
      columns: ['date'],
      row_count: 1,
      rows: [{ date: '2020-01-01', 'extra\nkey': 'surplus_val' }],
    };
    const [block] = fedreserveDataframeQueryTool.format!(result);
    const text = (block as { text: string }).text;
    expect(text).toMatch(/^```json\n/);
    expect(JSON.parse(text.slice(8, text.lastIndexOf('```')))).toEqual(result);
  });

  /**
   * A Markdown table cell is escaped so its rendered text equals the value the
   * query returned. A backslash is itself an escape character, so it has to be
   * doubled before a pipe is escaped — otherwise the value's own backslash is
   * consumed by the renderer and the cell silently loses characters.
   */
  describe('format Markdown cell escaping', () => {
    it('escapes a pipe in a string cell', () => {
      const blocks = fedreserveDataframeQueryTool.format!({
        columns: ['a'],
        row_count: 1,
        rows: [{ a: 'x|y' }],
      });
      expect((blocks[0] as { text: string }).text).toContain(String.raw`| x\|y |`);
    });

    it('escapes a pipe in a serialized-object cell', () => {
      const blocks = fedreserveDataframeQueryTool.format!({
        columns: ['a'],
        row_count: 1,
        rows: [{ a: { note: 'x|y' } }],
      });
      expect((blocks[0] as { text: string }).text).toContain(String.raw`x\|y`);
    });

    it('escapes a backslash in a string cell so the value survives rendering', () => {
      const blocks = fedreserveDataframeQueryTool.format!({
        columns: ['a', 'b'],
        row_count: 1,
        rows: [{ a: String.raw`x\|y`, b: String.raw`a\*b` }],
      });
      const text = (blocks[0] as { text: string }).text;
      expect(text).toContain(String.raw`| x\\\|y | a\\\*b |`);
    });

    it('escapes a backslash in a serialized-object cell', () => {
      const blocks = fedreserveDataframeQueryTool.format!({
        columns: ['a'],
        row_count: 1,
        // One pair decodes to a backslash and the final backslash before t is literal.
        rows: [{ a: { path: String.raw`C:\tmp` } }],
      });
      expect((blocks[0] as { text: string }).text).toContain(String.raw`C:\\\tmp`);
    });

    it('escapes a pipe and a backslash in a column name', () => {
      // A quoted DuckDB identifier can carry either character.
      const column = String.raw`a\|b`;
      const blocks = fedreserveDataframeQueryTool.format!({
        columns: [column],
        row_count: 1,
        rows: [{ [column]: '1' }],
      });
      expect((blocks[0] as { text: string }).text).toContain(String.raw`| a\\\|b |`);
    });

    it('leaves structuredContent rows untouched', async () => {
      mockQuery.mockResolvedValueOnce({
        result: { columns: ['a'], rowCount: 1, rows: [{ a: String.raw`x\|y` }] },
      });
      const input = fedreserveDataframeQueryTool.input.parse({ sql: 'SELECT 1' });
      const result = await fedreserveDataframeQueryTool.handler(input, ctx);
      expect(result.rows).toEqual([{ a: String.raw`x\|y` }]);
    });
  });
});
