/**
 * @fileoverview Tests for the fedreserve_search_series tool.
 * @module tests/tools/fedreserve-search-series.tool.test
 */

import type { HandlerContext, ReasonOf } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import type { AnyToolDefinition } from '@cyanheads/mcp-ts-core/tools';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fedreserveSearchSeriesTool } from '@/mcp-server/tools/definitions/fedreserve-search-series.tool.js';
import { FredDomainError } from '@/services/fred/fred-error.js';

const mockSearchSeries = vi.fn();
const SEARCH_RESPONSE = {
  count: 2,
  offset: 0,
  limit: 1000,
  seriess: [
    {
      id: 'UNRATE',
      title: 'Unemployment Rate',
      units: 'Percent',
      frequency: 'Monthly',
      seasonal_adjustment: 'Seasonally Adjusted',
      last_updated: '2026-05-01',
      popularity: 95,
    },
    {
      id: 'U6RATE',
      title: 'Total Unemployed',
      units: 'Percent',
      frequency: 'Monthly',
      seasonal_adjustment: 'Seasonally Adjusted',
      last_updated: '2026-05-01',
      // popularity omitted — sparse upstream field
    },
  ],
};

vi.mock('@/services/fred/fred-service.js', () => ({
  getFredApiService: () => ({ searchSeries: mockSearchSeries }),
}));

describe('fedreserveSearchSeriesTool', () => {
  let ctx: HandlerContext<ReasonOf<typeof fedreserveSearchSeriesTool.errors>>;

  beforeEach(() => {
    ctx = createMockContext({ errors: fedreserveSearchSeriesTool.errors });
    mockSearchSeries.mockReset().mockResolvedValue(SEARCH_RESPONSE);
  });

  it('returns matching series with all required fields', async () => {
    const input = fedreserveSearchSeriesTool.input.parse({ query: 'unemployment' });
    const result = await fedreserveSearchSeriesTool.handler(input, ctx);

    expect(result.count).toBe(2);
    expect(result.series).toHaveLength(2);
    expect(result.series[0]).toMatchObject({
      id: 'UNRATE',
      title: 'Unemployment Rate',
      units: 'Percent',
      frequency: 'Monthly',
      popularity: 95,
    });
  });

  it('uses a 20-result default page', async () => {
    mockSearchSeries.mockResolvedValueOnce({ ...SEARCH_RESPONSE, limit: 20 });
    const result = await runToolContract(fedreserveSearchSeriesTool, { query: 'unemployment' });
    expect(mockSearchSeries).toHaveBeenCalledWith(
      { query: 'unemployment', limit: 20 },
      expect.anything(),
    );
    expect(result.structuredContent).toMatchObject({ limit: 20 });
    expect(JSON.stringify(result.content)).toContain('limit 20');
  });

  it('allows the last reachable page at maximum limit and discloses the search window', async () => {
    mockSearchSeries.mockResolvedValueOnce({
      ...SEARCH_RESPONSE,
      count: 5001,
      offset: 4000,
      seriess: Array.from({ length: 1000 }, (_, index) => ({
        id: `SERIES${4000 + index}`,
        title: `Series ${4000 + index}`,
      })),
    });
    const result = await runToolContract(fedreserveSearchSeriesTool, {
      query: 'unemployment',
      offset: 4000,
      limit: 1000,
    });
    expect(mockSearchSeries).toHaveBeenCalledWith(
      { query: 'unemployment', offset: 4000, limit: 1000 },
      expect.anything(),
    );
    expect(result.structuredContent).toMatchObject({
      count: 5001,
      notice: expect.stringContaining('4000'),
    });
    const page = fedreserveSearchSeriesTool.output.parse(result.structuredContent);
    expect(page.series).toHaveLength(1000);
    expect(JSON.stringify(result.content)).toContain('4000');
    expect(JSON.stringify(result.content)).toContain('SERIES4999');
    expect(JSON.stringify(result.content)).toContain('narrow');
  });

  it.each([4001, 4999])('rejects unreachable offset %i before fetching', async (offset) => {
    const result = await runToolContract(fedreserveSearchSeriesTool, {
      query: 'unemployment',
      offset,
      limit: 1,
    });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      error: {
        code: JsonRpcErrorCode.ValidationError,
        data: {
          reason: 'search_offset_exceeded',
          recovery: { hint: expect.stringContaining('4000') },
        },
      },
    });
    expect(JSON.stringify(result.content)).toContain('Recovery:');
    expect(mockSearchSeries).not.toHaveBeenCalled();
  });

  it.each([
    ['frequency', 'quarterly', 'Quarterly'],
    ['frequency', 'QUARTERLY', 'Quarterly'],
    ['frequency', '  Quarterly  ', 'Quarterly'],
    ['frequency', '  Monthly  ', 'Monthly'],
    ['frequency', 'Quarterly, End of Period', 'Quarterly'],
    ['frequency', 'Weekly, Ending Saturday', 'Weekly'],
    ['frequency', 'd', 'Daily'],
    ['frequency', ' w ', 'Weekly'],
    ['frequency', 'bw', 'Biweekly'],
    ['frequency', 'M', 'Monthly'],
    ['frequency', 'q', 'Quarterly'],
    ['frequency', 'sa', 'Semiannual'],
    ['frequency', 'a', 'Annual'],
    ['frequency', 'na', 'Not Applicable'],
    ['frequency', 'M, future frequency', 'M, future frequency'],
    ['frequency', ' future frequency ', 'future frequency'],
    ['seasonal_adjustment', 'not seasonally adjusted', 'Not Seasonally Adjusted'],
    ['seasonal_adjustment', 'SA', 'Seasonally Adjusted'],
    ['seasonal_adjustment', 'nsa', 'Not Seasonally Adjusted'],
    ['seasonal_adjustment', 'SaAr', 'Seasonally Adjusted Annual Rate'],
    ['units', ' Percent ', 'Percent'],
    ['units', 'percent', 'percent'],
  ] as const)(
    'normalizes %s %j to %j and echoes the sent value',
    async (filter_variable, filter_value, expected) => {
      const result = await runToolContract(fedreserveSearchSeriesTool, {
        query: 'unemployment',
        filter_variable,
        filter_value,
        limit: 1,
      });
      expect(mockSearchSeries).toHaveBeenCalledWith(
        { query: 'unemployment', filter_variable, filter_value: expected, limit: 1 },
        expect.anything(),
      );
      expect(result.structuredContent).toMatchObject({
        active_filters: { [filter_variable]: expected },
      });
      expect(JSON.stringify(result.content)).toContain(`${filter_variable}=${expected}`);
    },
  );

  it.each([
    ['frequency', 'W (Weekly)'],
    ['seasonal_adjustment', 'NSA (Not Seasonally Adjusted)'],
  ] as const)(
    'lists recognized %s values when no matches exist',
    async (filter_variable, guidance) => {
      mockSearchSeries.mockResolvedValueOnce({ count: 0, offset: 0, limit: 1, seriess: [] });
      const result = await runToolContract(fedreserveSearchSeriesTool, {
        query: 'unemployment',
        filter_variable,
        filter_value: 'unknown',
      });
      expect(result.structuredContent).toMatchObject({ notice: expect.stringContaining(guidance) });
      expect(JSON.stringify(result.content)).toContain(guidance);
    },
  );

  it.each([
    { count: 0, offset: 0, guidance: 'exact' },
    { count: 77, offset: 100, guidance: 'lower offset' },
    { count: 5001, offset: 4000, guidance: 'lower offset' },
  ])(
    'provides the relevant empty page notice on both surfaces: %j',
    async ({ count, offset, guidance }) => {
      mockSearchSeries.mockResolvedValueOnce({ count, offset, limit: 1, seriess: [] });
      const result = await runToolContract(fedreserveSearchSeriesTool, {
        query: 'unemployment',
        filter_variable: 'units',
        filter_value: 'Percent',
        limit: 1,
        offset,
      });
      expect(result.structuredContent).toMatchObject({ notice: expect.stringContaining(guidance) });
      expect(JSON.stringify(result.content)).toContain(guidance);
      if (count > 5000) {
        expect(result.structuredContent).toMatchObject({ notice: expect.stringContaining('5000') });
      }
    },
  );

  it.each(['Monthly', 'Annual'])('preserves the canonical filter value %s', async (value) => {
    const result = await runToolContract(fedreserveSearchSeriesTool, {
      query: 'unemployment',
      filter_variable: 'frequency',
      filter_value: value,
    });
    expect(result.isError).toBeFalsy();
    expect(mockSearchSeries).toHaveBeenCalledWith(
      { query: 'unemployment', filter_variable: 'frequency', filter_value: value, limit: 20 },
      expect.anything(),
    );
    expect(result.structuredContent).toMatchObject({ active_filters: { frequency: value } });
    expect(JSON.stringify(result.content)).toContain(`frequency=${value}`);
  });

  it.each([
    { count: 77, offset: 1, returned: true },
    { count: 0, offset: 0, returned: false },
    { count: 77, offset: 100, returned: false },
  ])('renders the upstream total in final enrichment: %j', async ({ count, offset, returned }) => {
    mockSearchSeries.mockResolvedValueOnce({
      ...SEARCH_RESPONSE,
      count,
      offset,
      limit: 1,
      seriess: returned ? SEARCH_RESPONSE.seriess.slice(0, 1) : [],
    });
    const result = await runToolContract(fedreserveSearchSeriesTool, {
      query: 'unemployment',
      limit: 1,
      offset,
    });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({ count, totalCount: count, offset });
    if (count === 0) {
      expect(result.structuredContent).toMatchObject({
        notice: expect.stringContaining('Try broadening'),
      });
      expect(JSON.stringify(result.content)).toContain('Try broadening');
    }
    expect(result.content.at(-1)).toMatchObject({
      text: expect.stringContaining(`${count} total`),
    });
    expect(mockSearchSeries).toHaveBeenCalledWith(
      { query: 'unemployment', limit: 1, offset },
      expect.anything(),
    );
  });

  it.each([
    { filter_variable: 'frequency' },
    { filter_value: 'Monthly' },
    { filter_variable: 'frequency', filter_value: '' },
    { filter_variable: 'frequency', filter_value: '   ' },
    { filter_value: '\t\n' },
  ])('rejects an incomplete or blank filter pair before fetching: %j', async (filter) => {
    const result = await runToolContract(fedreserveSearchSeriesTool, {
      query: 'unemployment',
      ...filter,
    } as never);
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      error: {
        code: JsonRpcErrorCode.ValidationError,
        data: {
          reason: 'invalid_filter',
          recovery: { hint: expect.stringContaining('filter_variable') },
        },
      },
    });
    expect(JSON.stringify(result.content)).toContain('filter_value');
    expect(JSON.stringify(result.content)).toContain('Recovery:');
    expect(mockSearchSeries).not.toHaveBeenCalled();
  });

  it.each([
    { filter_value: '' },
    { filter_variable: '', filter_value: '', search_type: '', tag_names: '  ' },
  ])('treats empty form fields as absent: %j', async (fields) => {
    const result = await runToolContract<AnyToolDefinition>(fedreserveSearchSeriesTool, {
      query: 'unemployment',
      ...fields,
    });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).not.toHaveProperty('active_filters');
    expect(mockSearchSeries).toHaveBeenCalledWith(
      { query: 'unemployment', limit: 20 },
      expect.anything(),
    );
  });

  it('normalizes semicolon tags with comma and accented names alongside filters', async () => {
    const result = await runToolContract(fedreserveSearchSeriesTool, {
      query: 'x',
      tag_names: ' ; USA ; San Germán;;University of California, Davis; ',
      filter_variable: 'frequency',
      filter_value: 'M',
    });
    const tag_names = 'usa;san germán;university of california, davis';
    expect(mockSearchSeries).toHaveBeenCalledWith(
      expect.objectContaining({ tag_names, filter_value: 'Monthly' }),
      expect.anything(),
    );
    expect(result.structuredContent).toMatchObject({
      active_filters: { tag_names, frequency: 'Monthly' },
    });
    expect(JSON.stringify(result.content)).toContain(tag_names);
  });

  it('rejects a separator-only tag list without sending an unfiltered request', async () => {
    const result = await runToolContract(fedreserveSearchSeriesTool, {
      query: 'x',
      tag_names: ' ; ; ',
    });
    expect(result.structuredContent).toMatchObject({ error: { data: { reason: 'invalid_tag' } } });
    expect(JSON.stringify(result.content)).toContain('include_tags');
    expect(mockSearchSeries).not.toHaveBeenCalled();
  });

  it('preserves optional popularity field from sparse upstream', async () => {
    const input = fedreserveSearchSeriesTool.input.parse({ query: 'unemployment' });
    const result = await fedreserveSearchSeriesTool.handler(input, ctx);

    // U6RATE has no popularity in the fixture
    expect(result.series[1]?.popularity).toBeUndefined();
    // UNRATE has popularity
    expect(result.series[0]?.popularity).toBe(95);
  });

  it('exposes the unknown-tag reason and discovery hint on both output surfaces', async () => {
    mockSearchSeries.mockRejectedValueOnce(
      new FredDomainError(
        'invalid_tag',
        'Value "not a tag" for variable tag_names does not exist.',
      ),
    );
    const result = await runToolContract(fedreserveSearchSeriesTool, {
      query: 'unemployment',
      tag_names: 'state;not a tag',
    });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      error: {
        code: JsonRpcErrorCode.ValidationError,
        data: {
          reason: 'invalid_tag',
          recovery: { hint: expect.stringContaining('include_tags') },
        },
      },
    });
    expect(JSON.stringify(result.content)).toContain('include_tags');
  });

  it('format renders all series fields', () => {
    const output = {
      count: 1,
      offset: 0,
      limit: 1000,
      query: 'unemployment',
      series: [
        {
          id: 'UNRATE',
          title: 'Unemployment Rate',
          units: 'Percent',
          frequency: 'Monthly',
          seasonal_adjustment: 'Seasonally Adjusted',
          last_updated: '2026-05-01',
          popularity: 95,
        },
      ],
    };
    const blocks = fedreserveSearchSeriesTool.format!(output);
    const text = (blocks[0] as { text: string }).text;
    expect(text).toContain('UNRATE');
    expect(text).toContain('Unemployment Rate');
    expect(text).toContain('Percent');
    expect(text).toContain('Monthly');
    expect(text).toContain('2026-05-01');
    expect(text).toContain('95');
  });

  it('format shows empty message when no results', () => {
    const blocks = fedreserveSearchSeriesTool.format!({
      count: 0,
      offset: 0,
      limit: 1000,
      query: 'unemployment',
      series: [],
    });
    const text = (blocks[0] as { text: string }).text;
    expect(text).toContain('No series found');
  });

  it('preserves optional observation range across both surfaces and omits absent or empty bounds', async () => {
    mockSearchSeries.mockResolvedValueOnce({
      count: 5,
      offset: 0,
      limit: 20,
      seriess: [
        {
          id: 'DTWEXBGS',
          title: 'Nominal Broad U.S. Dollar Index',
          units: 'Index Jan 2006=100',
          frequency: 'Daily',
          seasonal_adjustment: 'Not Seasonally Adjusted',
          observation_start: '2006-01-02',
          observation_end: '2026-12-04',
          last_updated: '2026-12-07 15:16:47-06',
          popularity: 81,
        },
        {
          id: 'STARTONLY',
          title: 'Start Only Series',
          units: 'Index',
          frequency: 'Monthly',
          seasonal_adjustment: 'Not Seasonally Adjusted',
          observation_start: '2006-01-01',
          observation_end: '',
          last_updated: '2026-12-01',
        },
        {
          id: 'ENDONLY',
          title: 'End Only Series',
          units: 'Index',
          frequency: 'Annual',
          seasonal_adjustment: 'Not Seasonally Adjusted',
          observation_start: '',
          observation_end: '2025-01-01',
          last_updated: '2026-06-08',
        },
        {
          id: 'NORANGE',
          title: 'No Range Series',
          units: 'Index',
          frequency: 'Annual',
          seasonal_adjustment: 'Not Seasonally Adjusted',
          last_updated: '2026-06-08',
        },
        {
          id: 'MARKDOWNRANGE',
          title: 'Special Range Series',
          units: 'Index',
          frequency: 'Daily',
          seasonal_adjustment: 'Not Seasonally Adjusted',
          observation_start: '2006*01*01',
          observation_end: '2026_12_04',
          last_updated: '2026-12-07',
        },
      ],
    });
    const result = await runToolContract(fedreserveSearchSeriesTool, {
      query: 'trade weighted dollar index',
    });
    expect(result.isError).toBeFalsy();
    const parsed = fedreserveSearchSeriesTool.output.parse(result.structuredContent);
    expect(parsed.series[0]).toMatchObject({
      id: 'DTWEXBGS',
      observation_start: '2006-01-02',
      observation_end: '2026-12-04',
    });
    expect(parsed.series[1]?.observation_start).toBe('2006-01-01');
    expect(parsed.series[1]).not.toHaveProperty('observation_end');
    expect(parsed.series[2]).not.toHaveProperty('observation_start');
    expect(parsed.series[2]?.observation_end).toBe('2025-01-01');
    expect(parsed.series[3]).not.toHaveProperty('observation_start');
    expect(parsed.series[3]).not.toHaveProperty('observation_end');
    expect(parsed.series[4]).toMatchObject({
      observation_start: '2006*01*01',
      observation_end: '2026_12_04',
    });

    const text = (result.content[0] as { text: string }).text;
    expect(text).toContain('**Range:** 2006-01-02 → 2026-12-04');
    expect(text).toContain('**Range:** 2006-01-01 → ?');
    expect(text).toContain('**Range:** ? → 2025-01-01');
    expect(text).not.toContain('? → ?');
    expect(text).toContain(String.raw`**Range:** 2006\*01\*01 → 2026_12_04`);
    expect(fedreserveSearchSeriesTool.description).toContain('observation ranges');
  });

  /**
   * The alias rewrite runs inside `parseToolArguments`, so it is only reachable
   * through the contract boundary — a direct `handler()` call skips it.
   */
  it('accepts FRED’s search_text under the declared query', async () => {
    const result = await runToolContract(fedreserveSearchSeriesTool, {
      search_text: 'unemployment',
    } as never);

    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({ query: 'unemployment', count: 2 });
    expect(JSON.stringify(result.content)).toContain('UNRATE');
  });
});
