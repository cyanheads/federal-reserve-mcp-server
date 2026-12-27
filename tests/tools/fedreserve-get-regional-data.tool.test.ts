/**
 * @fileoverview Maps coverage, ranking, SQL staging and upstream recovery contracts.
 * @module tests/tools/fedreserve-get-regional-data.tool.test
 */
import {
  CanvasRegistry,
  DataCanvas,
  DEFAULT_CANVAS_REGISTRY_OPTIONS,
  DuckdbProvider,
} from '@cyanheads/mcp-ts-core/canvas';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { fedreserveGetRegionalDataTool as tool } from '@/mcp-server/tools/definitions/fedreserve-get-regional-data.tool.js';
import {
  CanvasBridge,
  getCanvasBridge,
  initCanvasBridge,
} from '@/services/canvas-bridge/canvas-bridge.js';
import { getFredApiService } from '@/services/fred/fred-service.js';
import { useFredFixtures } from './fred-data-fixtures.js';

const input = { series_id: 'WAUR' };
const date = '2026-11-01';
const group = {
  series_group: '1224',
  title: 'Unemployment Rate',
  region_type: 'state',
  frequency: 'Monthly',
  season: 'SA',
  units: 'Percent',
  min_date: '1976-01-01',
  max_date: date,
};
const alabama = { region: 'Alabama', code: '01', series_id: 'ALUR', value: 3.6 };
const rows = [
  { ...alabama, code: '02', region: 'Alaska', series_id: 'AKUR' },
  alabama,
  { region: 'Washington', code: '53', value: 5, series_id: 'WAUR' },
];
const data = (observations = rows) => ({
  meta: { region: 'state', data: { [date]: observations } },
});
const run = (args: Record<string, unknown> = {}) => runToolContract(tool, { ...input, ...args });

describe(tool.name, () => {
  const { requests, reply } = useFredFixtures();
  afterEach(() => {
    initCanvasBridge(undefined);
    vi.restoreAllMocks();
  });
  it('ranks by actual date and value, breaks ties by string code and discloses substitutions', async () => {
    reply({ series_group: group });
    reply(data());
    const r = await run({ date: '2030-01-01' });
    expect(requests.map((u) => u.pathname)).toEqual([
      '/v1/geofred/series/group',
      '/v1/geofred/series/data',
    ]);
    expect(requests[1]?.searchParams.get('date')).toBe('2030-01-01');
    expect(r.structuredContent).toMatchObject({
      group,
      rows: [
        { date, region_code: '53', value: 5 },
        { date, region_code: '01', value: 3.6 },
        { date, region_code: '02' },
      ],
      totalCount: 3,
      notice: expect.stringContaining('2030-01-01'),
    });
    for (const s of [
      '2030-01-01',
      date,
      '(01)',
      '3.6',
      'ALUR',
      '1976-01-01',
      'Percent',
      'SA',
      'Monthly',
      '1224',
    ])
      expect(JSON.stringify(r.content)).toContain(s);
  });
  it.each([
    [0, 2, 2],
    [2, 2, 4],
    [4, 1, undefined],
    [5, 0, undefined],
  ])('pages the complete range at offset %i', async (offset, count, next) => {
    reply({ series_group: group });
    reply(data());
    reply({ meta: { region: 'state', data: { '2026-10-01': rows.slice(1), [date]: rows } } });
    const r = await run({ start_date: '2026-09-15', limit: 2, offset });
    expect(requests[1]?.searchParams.has('start_date')).toBe(false);
    expect(requests[2]?.searchParams.get('start_date')).toBe('2026-09-15');
    const result = tool.output.parse(r.structuredContent);
    expect(result.rows).toHaveLength(count);
    expect(result.next_offset).toBe(next);
    expect(r.structuredContent).toMatchObject({ totalCount: 5, offset });
    if (offset === 0) expect(result.rows[0]?.date).toBe(date);
    if (next) expect(JSON.stringify(r.content)).toContain(`next_offset=${next}`);
    if (!count) expect(JSON.stringify(r.content)).toContain('past the final row');
  });
  it('ranks zero and negative values ahead of missing observations on each date', async () => {
    reply({ series_group: group });
    reply(data());
    reply({
      meta: {
        region: 'state',
        data: {
          [date]: [
            { ...alabama, value: null },
            { ...rows[0], value: -1.5 },
            { ...rows[2], value: 0 },
          ],
          '2025-10-01': [{ ...alabama, value: null }],
        },
      },
    });
    const result = await run({ start_date: '2025-10-01' });
    expect(result.structuredContent).toMatchObject({
      totalCount: 4,
      rows: [
        { date, value: 0 },
        { date, value: -1.5 },
        { date, region_code: '01', value: null },
        { date: '2025-10-01', region_code: '01', value: null },
      ],
      notice: expect.stringContaining('2 missing'),
    });
    const text = JSON.stringify(result.content);
    expect(text).toContain('2 missing');
    expect(text).toContain('2025-10-01 · Alabama (01) · ALUR · null');
  });
  describe('DataCanvas', () => {
    const provider = new DuckdbProvider({
      defaultRowLimit: 1000,
      memoryLimitMb: 64,
      schemaSniffRows: 100,
      exportRootPath: '.cache/canvas-test-exports',
    });
    const canvas = new DataCanvas(
      provider,
      new CanvasRegistry(provider, { ...DEFAULT_CANVAS_REGISTRY_OPTIONS, sweeperIntervalMs: 0 }),
    );
    const ctx = createMockContext({ errors: tool.errors });
    beforeAll(async () => {
      await canvas.acquireShared(ctx);
    });
    afterAll(async () => {
      await canvas.shutdown(ctx);
    });
    it.each([
      [500, undefined, 500],
      [501, undefined, 20],
      [501, 499, 499],
      [10001, 10001, 10000],
    ])(
      'retains the effective page on staging failure for %i rows and limit %s',
      async (count, limit, shown) => {
        initCanvasBridge(canvas);
        const stage = vi
          .spyOn(CanvasBridge.prototype, 'registerDataframe')
          .mockResolvedValue(undefined);
        reply({ series_group: group });
        reply(data(Array(count).fill(alabama)));
        const r = await run({ limit, date: '', start_date: '' });
        const result = tool.output.parse(r.structuredContent);
        expect(result.rows).toHaveLength(shown);
        expect(result.next_offset).toBe(count > shown ? shown : undefined);
        expect(stage).toHaveBeenCalledTimes(count > shown ? 1 : 0);
        if (count > shown) expect(JSON.stringify(r.content)).toContain('staging unavailable');
        if (count > 10000) expect(JSON.stringify(r.content)).toContain('reduced to 10000');
      },
    );
    it('keeps an all-null period numeric in SQL', async () => {
      initCanvasBridge(canvas);
      reply({ series_group: group });
      reply({
        meta: { region: 'state', data: { [date]: rows.map((r) => ({ ...r, value: null })) } },
      });
      const result = await tool.handler(tool.input.parse({ ...input, limit: 1 }), ctx);
      const table = result.dataset?.name;
      if (!table) throw new Error('No staged table');
      const query = await getCanvasBridge()?.query(
        ctx,
        `SELECT region_code, value, typeof(value) AS kind FROM ${table} ORDER BY region_code`,
      );
      expect(query?.result.rows).toEqual([
        { region_code: '01', value: null, kind: 'DOUBLE' },
        { region_code: '02', value: null, kind: 'DOUBLE' },
        { region_code: '53', value: null, kind: 'DOUBLE' },
      ]);
    });
    it('stages all rows and preserves regional codes through SQL', async () => {
      initCanvasBridge(canvas);
      reply({ series_group: group });
      reply(data());
      const result = await tool.handler(tool.input.parse({ ...input, limit: 1 }), ctx);
      expect(result.dataset?.row_count).toBe(3);
      const table = result.dataset?.name;
      if (!table) throw new Error('No staged table');
      expect(JSON.stringify(tool.format?.(result))).toContain(table);
      const query = await getCanvasBridge()?.query(
        ctx,
        `SELECT region_code, value FROM ${table} WHERE region_code = '01'`,
      );
      expect(query?.result.rows).toEqual([{ region_code: '01', value: 3.6 }]);
    });
  });
  it.each([
    [{ date: '1975-12-31' }, '1976-01-01'],
    [{ start_date: '2026-11-02' }, date],
  ] as const)('confirms an empty snapshot against group bounds', async (args, bound) => {
    reply({ series_group: group });
    reply({ meta: { region: 'state' } });
    const r = await run(args);
    expect(r.structuredContent).toMatchObject({
      rows: [],
      totalCount: 0,
      notice: expect.stringContaining(bound),
    });
    expect(JSON.stringify(r.content)).toContain(bound);
  });
  it.each([
    {},
    { meta: { region: 'state' } },
    data([]),
    data([{ ...alabama, code: '' }]),
    { meta: { region: 'state', data: { [date]: [{ ...alabama, value: 'unknown' }] } } },
  ])('rejects malformed or unconfirmed in-range empties', async (body) => {
    reply({ series_group: group });
    reply(body);
    expect((await run()).structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.SerializationError },
    });
  });
  it.each([
    ['Daily', '2026-10-22', '2026-10-23'],
    ['Weekly, Ending Sunday', '2026-08-23', '2026-08-30'],
    ['Biweekly', '2026-06-14', '2026-06-28'],
    ['Monthly', '2026-01-01', '2026-02-01'],
    ['Quarterly', '2024-04-01', '2024-07-01'],
    ['Semiannual', '2021-07-01', '2022-01-01'],
    ['Annual', '2016-01-01', '2017-01-01'],
  ])('estimates %s spans before fetching a range', async (frequency, start_date, suggested) => {
    const max_date =
      frequency === 'Quarterly'
        ? '2026-10-01'
        : frequency === 'Semiannual'
          ? '2026-07-01'
          : frequency === 'Annual'
            ? '2026-01-01'
            : date;
    reply({ series_group: { ...group, frequency, max_date } });
    reply({ meta: { region: 'state', data: { [max_date]: Array(10000).fill(alabama) } } });
    const r = await run({ start_date });
    expect(requests).toHaveLength(2);
    expect(r.structuredContent).toMatchObject({
      error: {
        code: JsonRpcErrorCode.ValidationError,
        data: { reason: 'range_too_large', suggested_start_date: suggested },
      },
    });
    expect(JSON.stringify(r.content)).toContain(suggested);
  });
  it.each([
    ['2024-03-01', true],
    ['2024-03-02', false],
    ['2024-04-01', false],
  ] as const)(
    'uses the latest county count and inclusive period boundaries for %s',
    async (start_date, oversize) => {
      const latest = '2026-10-01';
      const county = {
        region: 'Autauga County, AL',
        code: '01001',
        series_id: 'ALAUTA1URN',
        value: 3.4,
      };
      reply({ series_group: { ...group, region_type: 'county', season: 'NSA', max_date: latest } });
      reply({ meta: { region: 'county', data: { [latest]: Array(3131).fill(county) } } });
      if (!oversize)
        reply({ meta: { region: 'county', data: { '2024-04-01': [county], [latest]: [county] } } });
      const result = await run({ series_id: 'WAKING5URN', start_date });
      if (oversize)
        expect(result.structuredContent).toMatchObject({
          error: { data: { reason: 'range_too_large', suggested_start_date: '2024-04-01' } },
        });
      else
        expect(result.structuredContent).toMatchObject({
          rows: [{ date: latest, region_code: '01001' }, { date: '2024-04-01' }],
        });
      expect(requests).toHaveLength(oversize ? 2 : 3);
    },
  );
  it.each([100000, 100001])(
    'checks actual historical counts at %i rows even when the estimate fits',
    async (count) => {
      vi.spyOn(getFredApiService(), 'readData')
        .mockResolvedValueOnce({ series_group: group })
        .mockResolvedValueOnce(data())
        .mockResolvedValueOnce({
          meta: {
            region: 'state',
            data: { [date]: rows, '2026-10-01': Array(count - 3).fill(alabama) },
          },
        });
      const r = await run({ start_date: '2026-09-30' });
      if (count === 100000)
        expect(r.structuredContent).toMatchObject({ totalCount: 100000, next_offset: 20 });
      else
        expect(r.structuredContent).toMatchObject({
          error: { data: { reason: 'range_too_large', suggested_start_date: date } },
        });
    },
  );
  it.each([true, false])('checks Maps 500 once against FRED, known=%s', async (known) => {
    reply({}, 500);
    if (known) reply({ seriess: [{ id: 'WAUR' }] });
    else reply({ error_code: 400, error_message: 'Bad Request.  The series does not exist.' }, 400);
    const r = await run();
    expect(requests.map((u) => u.pathname)).toEqual([
      '/v1/geofred/series/group',
      '/v1/fred/series',
    ]);
    expect(r.structuredContent).toMatchObject({
      error: {
        code: JsonRpcErrorCode.NotFound,
        data: { reason: known ? 'no_regional_data' : 'series_not_found' },
      },
    });
    expect(JSON.stringify(r.content)).toContain(
      known ? 'temporarily unavailable' : 'fedreserve_search_series',
    );
  });
  it('propagates confirmation failures and only translates specific malformed series diagnostics', async () => {
    reply(
      {
        error_code: 400,
        error_message:
          'Bad Request.  Invalid value for variable series_id.  Series IDs should be 25 or less alphanumeric characters.',
      },
      400,
    );
    expect((await run({ series_id: 'WA!' })).structuredContent).toMatchObject({
      error: { data: { reason: 'series_not_found' } },
    });
    reply(
      { error_code: 400, error_message: 'Bad Request.  Invalid value for variable date.' },
      400,
    );
    expect((await run()).structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.ValidationError },
    });
    reply({ series_group: group });
    reply({}, 500);
    reply({}, 401);
    expect((await run()).structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.Unauthorized },
    });
  });
  it('rejects conflicting, invalid and cancelled input before I/O', async () => {
    for (const args of [
      { date, start_date: date },
      { date: '2025-02-29' },
      { limit: 0 },
      { offset: -1 },
      { series_id: ' ' },
    ])
      expect((await run(args)).isError).toBe(true);
    const context = createMockContext({ errors: tool.errors, signal: AbortSignal.abort() });
    await expect(tool.handler(tool.input.parse(input), context)).rejects.toThrow();
    expect(requests).toHaveLength(0);
  });
});
