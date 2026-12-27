/**
 * @fileoverview Tests for the fedreserve_get_series tool.
 * @module tests/tools/fedreserve-get-series.tool.test
 */

import type { HandlerContext, ReasonOf } from '@cyanheads/mcp-ts-core';
import {
  rateLimited,
  serializationError,
  serviceUnavailable,
  timeout,
  validationError,
} from '@cyanheads/mcp-ts-core/errors';
import { createMockContext, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildFedreserveGetSeriesTool,
  fedreserveGetSeriesTool,
} from '@/mcp-server/tools/definitions/fedreserve-get-series.tool.js';
import { FredDomainError } from '@/services/fred/fred-error.js';

const mockGetSeriesById = vi.fn();
const mockGetSeriesRelease = vi.fn();
const mockGetSeriesTags = vi.fn();
const mockGetSeriesCategories = vi.fn();

vi.mock('@/services/fred/fred-service.js', () => ({
  getFredApiService: () => ({
    getSeriesById: mockGetSeriesById,
    getSeriesRelease: mockGetSeriesRelease,
    getSeriesTags: mockGetSeriesTags,
    getSeriesCategories: mockGetSeriesCategories,
  }),
}));

const UNRATE_RAW = {
  id: 'UNRATE',
  title: 'Unemployment Rate',
  units: 'Percent',
  frequency: 'Monthly',
  seasonal_adjustment: 'Seasonally Adjusted',
  last_updated: '2026-05-01',
  observation_start: '1948-01-01',
  observation_end: '2026-04-01',
  popularity: 95,
};

describe('fedreserveGetSeriesTool', () => {
  let ctx: HandlerContext<ReasonOf<typeof fedreserveGetSeriesTool.errors>>;

  beforeEach(() => {
    ctx = createMockContext({ errors: fedreserveGetSeriesTool.errors });
    mockGetSeriesById.mockReset();
    mockGetSeriesRelease.mockReset();
    mockGetSeriesTags.mockReset();
    mockGetSeriesCategories.mockReset();
  });

  it('returns metadata for a single series ID string', async () => {
    mockGetSeriesById.mockResolvedValueOnce({ seriess: [UNRATE_RAW] });

    const input = fedreserveGetSeriesTool.input.parse({ series_ids: 'UNRATE' });
    const result = await fedreserveGetSeriesTool.handler(input, ctx);

    expect(result.series).toHaveLength(1);
    expect(result.failed).toHaveLength(0);
    expect(result.series[0]).toMatchObject({
      id: 'UNRATE',
      title: 'Unemployment Rate',
      units: 'Percent',
      frequency: 'Monthly',
      seasonal_adjustment: 'Seasonally Adjusted',
      last_updated: '2026-05-01',
      observation_start: '1948-01-01',
      observation_end: '2026-04-01',
      popularity: 95,
    });
  });

  it('normalizes comma-separated IDs and fetches each canonical ID once', async () => {
    mockGetSeriesById.mockImplementation(async (id: string) => ({
      seriess: [{ ...UNRATE_RAW, id }],
    }));
    const result = await runToolContract(fedreserveGetSeriesTool, {
      series_ids: [' unrate, GDP ', 'UNRATE', ',', ''],
    });
    expect(result.isError).toBeFalsy();
    expect(mockGetSeriesById.mock.calls.map(([id]) => id)).toEqual(['UNRATE', 'GDP']);
    expect(result.structuredContent).toMatchObject({ series: [{ id: 'UNRATE' }, { id: 'GDP' }] });
  });

  it('defers a metadata batch beyond 50 without fetching deferred IDs', async () => {
    mockGetSeriesById.mockImplementation(async (id: string) => ({
      seriess: [{ ...UNRATE_RAW, id }],
    }));
    const result = await runToolContract(fedreserveGetSeriesTool, {
      series_ids: Array.from({ length: 51 }, (_, i) => `ID${i}`),
    });
    expect(result.isError).toBeFalsy();
    expect(mockGetSeriesById).toHaveBeenCalledTimes(50);
    expect(result.structuredContent).toMatchObject({ deferred_ids: ['ID50'] });
    expect(JSON.stringify(result.content)).toContain('ID50');
  });

  it.each([
    rateLimited('FRED is rate limited.'),
    serviceUnavailable('FRED is unavailable.'),
    timeout('FRED timed out.'),
  ])('preserves a single-series upstream error', async (error) => {
    mockGetSeriesById.mockRejectedValueOnce(error);
    const result = await runToolContract(fedreserveGetSeriesTool, { series_ids: 'UNRATE' });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({ error: { code: error.code } });
    expect(JSON.stringify(result.content)).not.toContain('Verify the series ID');
  });

  it('adds release mapping only when requested and renders its ID and name', async () => {
    mockGetSeriesById.mockResolvedValue({ seriess: [UNRATE_RAW] });
    mockGetSeriesRelease.mockResolvedValue({
      releases: [{ id: 50, name: 'Employment Situation' }],
    });
    await runToolContract(fedreserveGetSeriesTool, { series_ids: 'UNRATE' });
    expect(mockGetSeriesRelease).not.toHaveBeenCalled();
    const result = await runToolContract(fedreserveGetSeriesTool, {
      series_ids: 'UNRATE',
      include_release: true,
    } as never);
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({
      series: [{ release: { id: 50, name: 'Employment Situation' } }],
    });
    expect(JSON.stringify(result.content)).toContain('Employment Situation');
    expect(JSON.stringify(result.content)).toContain('50');
  });

  it('retains multiline notes on both output surfaces', async () => {
    const notes = ' Methodology\nCopyright and citation terms.\n';
    mockGetSeriesById.mockResolvedValueOnce({ seriess: [{ ...UNRATE_RAW, notes }] });
    const result = await runToolContract(fedreserveGetSeriesTool, {
      series_ids: 'UNRATE',
      include_notes: true,
    });
    expect(result.structuredContent).toMatchObject({ series: [{ notes }] });
    expect(result.content[0]).toMatchObject({
      text: expect.stringContaining('> &#32;Methodology\\\nCopyright and citation terms.&#10;'),
    });
    expect(mockGetSeriesById).toHaveBeenCalledTimes(1);
  });

  it('omits absent or blank notes when requested', async () => {
    mockGetSeriesById
      .mockResolvedValueOnce({ seriess: [UNRATE_RAW] })
      .mockResolvedValueOnce({ seriess: [{ ...UNRATE_RAW, id: 'GDP', notes: '  \n' }] });
    const result = await runToolContract(fedreserveGetSeriesTool, {
      series_ids: ['UNRATE', 'GDP'],
      include_notes: true,
    });
    const { series } = fedreserveGetSeriesTool.output.parse(result.structuredContent);
    expect(series).toHaveLength(2);
    for (const entry of series) expect(entry).not.toHaveProperty('notes');
  });

  it.each(['\r\n', '\r', '\0'])(
    'preserves notes containing %j through JSON rendering',
    async (separator) => {
      const notes = `  Méthodologie ${separator} Copyright ©  `;
      mockGetSeriesById.mockResolvedValueOnce({ seriess: [{ ...UNRATE_RAW, notes }] });
      const result = await runToolContract(fedreserveGetSeriesTool, {
        series_ids: 'UNRATE',
        include_notes: true,
      });
      expect(result.structuredContent).toMatchObject({ series: [{ notes }] });
      const block = result.content[0];
      const text = block?.type === 'text' ? block.text : '';
      const json = text.match(/^```json\n(.+)\n```$/m)?.[1];
      expect(JSON.parse(json ?? 'null')).toBe(notes);
      expect(text).toContain('**Units:** Percent');
    },
  );

  it.each([{}, { include_notes: false }])('omits notes with %j', async (flags) => {
    const notes = 'Methodology and copyright terms.';
    mockGetSeriesById.mockResolvedValueOnce({ seriess: [{ ...UNRATE_RAW, notes }] });
    const result = await runToolContract(fedreserveGetSeriesTool, {
      series_ids: 'UNRATE',
      ...flags,
    });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({ series: [UNRATE_RAW] });
    expect(
      fedreserveGetSeriesTool.output.parse(result.structuredContent).series[0],
    ).not.toHaveProperty('notes');
    expect(JSON.stringify(result.content)).not.toContain(notes);
  });

  it.each([
    serviceUnavailable('FRED is unavailable.'),
    serializationError('FRED returned invalid JSON.'),
  ])('keeps metadata and discloses an unavailable release lookup', async (error) => {
    mockGetSeriesById.mockResolvedValue({ seriess: [UNRATE_RAW] });
    mockGetSeriesRelease.mockRejectedValue(error);
    const result = await runToolContract(fedreserveGetSeriesTool, {
      series_ids: 'UNRATE',
      include_release: true,
    } as never);
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({
      series: [{ id: 'UNRATE' }],
      notice: expect.stringContaining('UNRATE'),
    });
    const output = fedreserveGetSeriesTool.output.parse(result.structuredContent);
    expect(output.series[0]).not.toHaveProperty('release');
    expect(JSON.stringify(result.content)).toContain('unavailable');
  });

  it('propagates caller cancellation after batch settlement', async () => {
    const controller = new AbortController();
    const aborted = createMockContext({
      errors: fedreserveGetSeriesTool.errors,
      signal: controller.signal,
    });
    mockGetSeriesById.mockImplementation(async () => {
      controller.abort();
      throw controller.signal.reason;
    });
    const input = fedreserveGetSeriesTool.input.parse({ series_ids: ['UNRATE', 'GDP'] });
    await expect(fedreserveGetSeriesTool.handler(input, aborted)).rejects.toBe(
      controller.signal.reason,
    );
  });

  it('maps an exact missing series error to the declared recovery', async () => {
    mockGetSeriesById.mockRejectedValue(
      new FredDomainError('series_not_found', 'The series does not exist.'),
    );
    const result = await runToolContract(fedreserveGetSeriesTool, { series_ids: 'MISSING' });
    expect(result.structuredContent).toMatchObject({
      error: { data: { reason: 'series_not_found' } },
    });
    expect(JSON.stringify(result.content)).toContain('Verify the series ID');
  });

  it.each(['', ' , , ', Array.from({ length: 101 }, (_, i) => `ID${i}`).join(',')])(
    'rejects an empty or over-cap normalized batch without fetching',
    async (series_ids) => {
      const result = await runToolContract(fedreserveGetSeriesTool, { series_ids });
      expect(result.isError).toBe(true);
      expect(mockGetSeriesById).not.toHaveBeenCalled();
    },
  );

  it('restores both array and comma-string bounds with deferral disabled', async () => {
    const strict = buildFedreserveGetSeriesTool(false);
    const ids = Array.from({ length: 51 }, (_, i) => `ID${i}`);
    for (const series_ids of [ids, ids.join(',')]) {
      const result = await runToolContract(strict, { series_ids });
      expect(result.isError).toBe(true);
    }
    expect(mockGetSeriesById).not.toHaveBeenCalled();
    expect(strict.input.safeParse({ series_ids: ids.slice(0, 50) }).success).toBe(true);
  });

  it('accepts 100 IDs and enriches only successful processed IDs', async () => {
    mockGetSeriesById.mockImplementation(async (id: string) => {
      if (id === 'ID1') throw new FredDomainError('series_not_found', 'The series does not exist.');
      return { seriess: [{ ...UNRATE_RAW, id }] };
    });
    mockGetSeriesRelease.mockResolvedValue({ releases: [] });
    mockGetSeriesTags.mockResolvedValue([]);
    const result = await runToolContract(fedreserveGetSeriesTool, {
      series_ids: Array.from({ length: 100 }, (_, i) => `ID${i}`),
      include_release: true,
      include_tags: true,
    });
    expect(result.isError).toBeFalsy();
    expect(mockGetSeriesById).toHaveBeenCalledTimes(25);
    expect(mockGetSeriesRelease).toHaveBeenCalledTimes(24);
    expect(result.structuredContent).toMatchObject({
      deferred_ids: Array.from({ length: 75 }, (_, i) => `ID${i + 25}`),
    });
    expect(mockGetSeriesRelease.mock.calls.map(([id]) => id)).not.toContain('ID1');
    expect(mockGetSeriesRelease.mock.calls.map(([id]) => id)).not.toContain('ID50');
    expect(mockGetSeriesTags.mock.calls.map(([id]) => id)).toEqual(
      mockGetSeriesRelease.mock.calls.map(([id]) => id),
    );
    expect(result.structuredContent).toMatchObject({
      failed: [{ id: 'ID1', error: 'The series does not exist.' }],
      notice: expect.stringContaining('ID0'),
    });
    expect(JSON.stringify(result.content)).toContain('The series does not exist.');
  });

  it.each(['include_categories', 'include_release', 'include_tags'] as const)(
    'defers after 25 for %s even with strict input limits',
    async (flag) => {
      mockGetSeriesById.mockImplementation(async (id: string) => ({
        seriess: [{ ...UNRATE_RAW, id }],
      }));
      mockGetSeriesRelease.mockResolvedValue({ releases: [] });
      mockGetSeriesTags.mockResolvedValue([]);
      mockGetSeriesCategories.mockResolvedValue([]);
      const ids = Array.from({ length: 50 }, (_, i) => `ID${i}`);
      const response = await runToolContract(buildFedreserveGetSeriesTool(false), {
        series_ids: ids,
        [flag]: true,
      });
      expect(response.structuredContent).toMatchObject({ deferred_ids: ids.slice(25) });
      expect(mockGetSeriesById).toHaveBeenCalledTimes(25);
      expect(mockGetSeriesCategories).toHaveBeenCalledTimes(flag === 'include_categories' ? 25 : 0);
      expect(JSON.stringify(response.content)).toContain('ID25');
    },
  );

  it('preserves a common upstream block across an entire failed batch', async () => {
    mockGetSeriesById.mockRejectedValue(
      rateLimited('FRED temporarily blocked requests.', {
        reason: 'upstream_blocked',
        retryAfter: 600,
      }),
    );
    const response = await runToolContract(fedreserveGetSeriesTool, { series_ids: 'UNRATE,GDP' });
    expect(response.structuredContent).toMatchObject({
      error: { data: { reason: 'upstream_blocked', retryAfter: 600 } },
    });
    expect(JSON.stringify(response.content)).toContain('600');
  });

  it('distinguishes categories, no categories and failed category lookups alongside tags', async () => {
    mockGetSeriesById.mockImplementation(async (id: string) => ({
      seriess: [{ ...UNRATE_RAW, id }],
    }));
    mockGetSeriesTags.mockResolvedValue(['usa']);
    const category = { id: 115, name: 'Treasury Constant Maturity', parent_id: 22 };
    mockGetSeriesCategories
      .mockResolvedValueOnce([category])
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(timeout('Unavailable.'));
    const response = await runToolContract(fedreserveGetSeriesTool, {
      series_ids: 'DGS10,GDP,UNRATE',
      include_tags: true,
      include_categories: true,
    });
    expect(response.structuredContent).toMatchObject({
      series: [{ categories: [category] }, { categories: [] }, { id: 'UNRATE', tags: ['usa'] }],
      notice: expect.stringContaining('UNRATE'),
    });
    expect(
      fedreserveGetSeriesTool.output.parse(response.structuredContent).series[2],
    ).not.toHaveProperty('categories');
    const text = JSON.stringify(response.content);
    for (const field of [
      '115',
      '22',
      category.name,
      'fedreserve_browse_categories',
      'Categories unavailable for UNRATE',
    ])
      expect(text).toContain(field);
  });

  it.each([{}, { include_tags: false, include_categories: false }])(
    'skips tag requests with %j',
    async (flags) => {
      mockGetSeriesById.mockResolvedValueOnce({ seriess: [UNRATE_RAW] });
      const result = await runToolContract(fedreserveGetSeriesTool, {
        series_ids: 'UNRATE',
        ...flags,
      });
      expect(result.isError).toBeFalsy();
      expect(mockGetSeriesTags).not.toHaveBeenCalled();
      expect(mockGetSeriesCategories).not.toHaveBeenCalled();
      expect(
        fedreserveGetSeriesTool.output.parse(result.structuredContent).series[0],
      ).not.toHaveProperty('tags');
    },
  );

  it('renders exact and empty tag lists while retaining independent lookup failures', async () => {
    mockGetSeriesById.mockImplementation(async (id: string) => ({
      seriess: [{ ...UNRATE_RAW, id }],
    }));
    const tags = ['public domain: citation requested', 'source, inc.'];
    mockGetSeriesTags
      .mockResolvedValueOnce(tags)
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(timeout('Tags were unavailable.'));
    mockGetSeriesRelease
      .mockResolvedValueOnce({ releases: [{ id: 50, name: 'Employment Situation' }] })
      .mockResolvedValueOnce({ releases: [] })
      .mockResolvedValueOnce({ releases: [{ id: 54, name: 'Federal Funds' }] });
    const result = await runToolContract(fedreserveGetSeriesTool, {
      series_ids: 'UNRATE,GDP,FEDFUNDS',
      include_tags: true,
      include_release: true,
    });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({
      series: [
        { id: 'UNRATE', tags, release: { id: 50 } },
        { id: 'GDP', tags: [] },
        { id: 'FEDFUNDS', release: { id: 54 } },
      ],
      notice:
        'Release mapping unavailable for GDP; series metadata is complete. Tags unavailable for FEDFUNDS; series metadata is complete.',
    });
    const { series } = fedreserveGetSeriesTool.output.parse(result.structuredContent);
    expect(series[2]).not.toHaveProperty('tags');
    const content = JSON.stringify(result.content);
    for (const tag of tags) expect(content).toContain(tag);
    expect(content).toContain('Tags:** None.');
    expect(content).toContain('Release mapping unavailable for GDP');
    expect(content).toContain('Tags unavailable for FEDFUNDS');
  });

  it.each(['include_tags', 'include_notes'] as const)(
    'rejects a nonboolean %s before fetching',
    async (field) => {
      const result = await runToolContract(fedreserveGetSeriesTool, {
        series_ids: 'UNRATE',
        [field]: 'yes',
      } as never);
      expect(result.isError).toBe(true);
      expect(mockGetSeriesById).not.toHaveBeenCalled();
      expect(mockGetSeriesTags).not.toHaveBeenCalled();
    },
  );

  it('does not turn secondary validation failures into a success', async () => {
    mockGetSeriesById.mockResolvedValue({ seriess: [UNRATE_RAW] });
    mockGetSeriesRelease.mockRejectedValue(validationError('Invalid release parameter.'));
    const result = await runToolContract(fedreserveGetSeriesTool, {
      series_ids: 'UNRATE',
      include_release: true,
    });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain('Invalid release parameter.');
  });

  it.each([{}, { releases: [{}] }, { releases: null }])(
    'marks malformed optional release envelopes unavailable',
    async (releaseResponse) => {
      mockGetSeriesById.mockResolvedValue({ seriess: [UNRATE_RAW] });
      mockGetSeriesRelease.mockResolvedValue(releaseResponse);
      const result = await runToolContract(fedreserveGetSeriesTool, {
        series_ids: 'UNRATE',
        include_release: true,
      });
      expect(result.isError).toBeFalsy();
      expect(result.structuredContent).toMatchObject({
        series: [{ id: 'UNRATE' }],
        notice: expect.stringContaining('UNRATE'),
      });
      expect(
        fedreserveGetSeriesTool.output.parse(result.structuredContent).series[0],
      ).not.toHaveProperty('release');
      expect(JSON.stringify(result.content)).toContain('unavailable');
    },
  );

  it('retains deferred IDs and individual errors on both all-failed surfaces', async () => {
    mockGetSeriesById.mockRejectedValue(
      new FredDomainError('series_not_found', 'The series does not exist.'),
    );
    const result = await runToolContract(fedreserveGetSeriesTool, {
      series_ids: Array.from({ length: 51 }, (_, i) => `ID${i}`),
    });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      error: {
        data: {
          reason: 'partial_failure',
          deferred_ids: ['ID50'],
          failed: expect.arrayContaining([{ id: 'ID0', error: 'The series does not exist.' }]),
        },
      },
    });
    expect(JSON.stringify(result.content)).toContain('ID50');
    expect(JSON.stringify(result.content)).toContain('The series does not exist.');
  });

  it.each(['include_release', 'include_tags', 'include_categories'] as const)(
    'propagates cancellation during %s',
    async (flag) => {
      const controller = new AbortController();
      const reason = new DOMException('Caller cancelled', 'AbortError');
      mockGetSeriesById.mockResolvedValue({ seriess: [UNRATE_RAW] });
      const lookup = {
        include_release: mockGetSeriesRelease,
        include_tags: mockGetSeriesTags,
        include_categories: mockGetSeriesCategories,
      }[flag];
      lookup.mockImplementation(async () => {
        controller.abort(reason);
        throw reason;
      });
      const context = createMockContext({
        errors: fedreserveGetSeriesTool.errors,
        signal: controller.signal,
      });
      const input = fedreserveGetSeriesTool.input.parse({
        series_ids: 'UNRATE',
        [flag]: true,
      });
      await expect(fedreserveGetSeriesTool.handler(input, context)).rejects.toBe(reason);
    },
  );

  it('returns partial success for a batch with one failure', async () => {
    mockGetSeriesById
      .mockResolvedValueOnce({ seriess: [UNRATE_RAW] })
      .mockRejectedValueOnce(new Error('Network timeout'));

    const input = fedreserveGetSeriesTool.input.parse({ series_ids: ['UNRATE', 'BOGUS'] });
    const result = await fedreserveGetSeriesTool.handler(input, ctx);

    expect(result.series).toHaveLength(1);
    expect(result.series[0]?.id).toBe('UNRATE');
    expect(result.failed).toHaveLength(1);
    expect(result.failed[0]?.id).toBe('BOGUS');
    expect(result.failed[0]?.error).toContain('Network timeout');
  });

  it('throws series_not_found for a single series that returns empty seriess', async () => {
    mockGetSeriesById.mockResolvedValueOnce({ seriess: [] });

    const input = fedreserveGetSeriesTool.input.parse({ series_ids: 'DOESNOTEXIST' });
    await expect(fedreserveGetSeriesTool.handler(input, ctx)).rejects.toMatchObject({
      data: { reason: 'series_not_found' },
    });
  });

  it('throws partial_failure when all IDs fail', async () => {
    mockGetSeriesById
      .mockRejectedValueOnce(new Error('404'))
      .mockRejectedValueOnce(new Error('404'));

    const input = fedreserveGetSeriesTool.input.parse({ series_ids: ['BAD1', 'BAD2'] });
    await expect(fedreserveGetSeriesTool.handler(input, ctx)).rejects.toMatchObject({
      data: { reason: 'partial_failure' },
    });
  });

  it('omits optional fields absent from sparse upstream payload', async () => {
    const sparse = { id: 'SPARSE', title: 'Sparse Series' };
    mockGetSeriesById.mockResolvedValueOnce({ seriess: [sparse] });

    const input = fedreserveGetSeriesTool.input.parse({ series_ids: 'SPARSE' });
    const result = await fedreserveGetSeriesTool.handler(input, ctx);

    expect(result.series[0]?.popularity).toBeUndefined();
    expect(result.series[0]?.notes).toBeUndefined();
    expect(result.series[0]?.observation_start).toBeUndefined();
  });

  it('format renders series ID, title, and units', () => {
    const output = {
      series: [
        {
          id: 'UNRATE',
          title: 'Unemployment Rate',
          units: 'Percent',
          frequency: 'Monthly',
          seasonal_adjustment: 'Seasonally Adjusted',
          last_updated: '2026-05-01',
        },
      ],
      failed: [],
    };
    const blocks = fedreserveGetSeriesTool.format!(output);
    const text = (blocks[0] as { text: string }).text;
    expect(text).toContain('UNRATE');
    expect(text).toContain('Unemployment Rate');
    expect(text).toContain('Percent');
    expect(text).toContain('Monthly');
  });

  it('format renders failed entries', () => {
    const output = {
      series: [],
      failed: [{ id: 'BOGUS', error: 'not found' }],
    };
    const blocks = fedreserveGetSeriesTool.format!(output);
    const text = (blocks[0] as { text: string }).text;
    expect(text).toContain('BOGUS');
    expect(text).toContain('not found');
  });

  /**
   * The alias rewrite runs inside `parseToolArguments`, so it is only reachable
   * through the contract boundary — a direct `handler()` call skips it.
   */
  describe('input aliases', () => {
    it('accepts FRED’s singular series_id under the declared series_ids', async () => {
      mockGetSeriesById.mockResolvedValueOnce({ seriess: [UNRATE_RAW] });

      const result = await runToolContract(fedreserveGetSeriesTool, {
        series_id: 'UNRATE',
      } as never);

      expect(result.isError).toBeFalsy();
      expect(result.structuredContent).toMatchObject({ series: [{ id: 'UNRATE' }] });
      expect(mockGetSeriesById).toHaveBeenCalledWith('UNRATE', expect.anything());
    });

    it('does not advertise the alias on inputSchema', () => {
      const shape = Object.keys(fedreserveGetSeriesTool.input.shape);
      expect(shape).toEqual([
        'series_ids',
        'include_categories',
        'include_release',
        'include_notes',
        'include_tags',
      ]);
    });

    it('rejects an undeclared key that is not an alias', async () => {
      const result = await runToolContract(fedreserveGetSeriesTool, {
        series_ids: 'UNRATE',
        seriesID_typo: 'UNRATE',
      } as never);

      expect(result.isError).toBe(true);
      expect(JSON.stringify(result.content)).toContain('seriesID_typo');
    });
  });
});
