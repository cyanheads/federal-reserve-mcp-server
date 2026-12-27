/**
 * @fileoverview Release calendar tool contract tests.
 * @module tests/tools/fedreserve-list-release-dates.tool.test
 */

import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fedreserveListReleaseDatesTool } from '@/mcp-server/tools/definitions/fedreserve-list-release-dates.tool.js';

const listReleaseDates = vi.fn();
vi.mock('@/services/fred/fred-service.js', () => ({
  getFredApiService: () => ({ listReleaseDates }),
}));

const run = (input: Record<string, unknown>) =>
  runToolContract(fedreserveListReleaseDatesTool, input);

describe('fedreserve_list_release_dates', () => {
  beforeEach(() => listReleaseDates.mockReset());

  const stamp = '2026-12-10 08:06:06-06';
  const row = { release_id: 10, release_name: 'CPI', date: '2024-02-28' };
  const grouped = { group_by: 'release', start_date: '2024-01-01', end_date: '2024-12-31' };
  const page = {
    count: 1002,
    offset: 0,
    limit: 1000,
    release_dates: [
      { ...row, release_last_updated: stamp },
      ...Array.from({ length: 999 }, (_, i) => ({
        ...row,
        release_id: 11 + i,
        release_name: i === 0 ? 'ABC' : `Feed ${i}`,
      })),
    ],
  };
  const last = {
    count: 1002,
    offset: 1000,
    limit: 1000,
    release_dates: [
      { ...row, date: '2024-02-29' },
      { ...row, date: '2024-03-02' },
    ],
  };

  it('groups before slicing, sorts ties by name and renders only consecutive dates as a range', async () => {
    for (const offset of [0, 1, 999, 1000]) {
      listReleaseDates.mockResolvedValueOnce(page).mockResolvedValueOnce(last);
      const result = await run({ ...grouped, offset, limit: 1 });
      expect(result.structuredContent).toMatchObject({ totalCount: 1000, offset });
      expect(result.structuredContent).not.toHaveProperty('dates');
      const text = JSON.stringify(result.content);
      expect(text).toContain('1000 total');
      expect(text).toContain(`offset ${offset}`);
      expect(listReleaseDates).toHaveBeenLastCalledWith(
        { start_date: grouped.start_date, end_date: grouped.end_date, offset: 1000, limit: 1000 },
        expect.anything(),
      );
      if (offset === 1) {
        expect(result.structuredContent).toMatchObject({
          releases: [
            {
              release_id: 10,
              release_name: 'CPI',
              dates: ['2024-02-28', '2024-02-29', '2024-03-02'],
              last_updated: stamp,
            },
          ],
        });
        expect(text).toContain('2024-02-28 to 2024-02-29, 2024-03-02');
        expect(text).toContain(stamp);
      } else if (offset === 1000) {
        expect(result.structuredContent).toMatchObject({
          releases: [],
          notice: expect.stringContaining('past the end'),
        });
      } else {
        expect(result.structuredContent).toMatchObject({
          releases: [{ release_name: offset === 0 ? 'ABC' : 'Feed 998' }],
        });
        expect(result.structuredContent).not.toHaveProperty('releases.0.last_updated');
      }
    }
  });

  it.each([{ offset: 999 }, { count: 1001 }, { release_dates: [] }, { release_dates: [row] }])(
    'rejects incomplete grouping on a later page %j',
    async (change) => {
      listReleaseDates.mockResolvedValueOnce(page).mockResolvedValueOnce({ ...last, ...change });
      const result = await run(grouped);
      expect(result.structuredContent).toMatchObject({
        error: { data: { reason: 'incomplete_calendar' } },
      });
      expect(result.structuredContent).not.toHaveProperty('totalCount');
      expect(JSON.stringify(result.content)).toContain('Recovery:');
    },
  );

  it('rejects grouped windows over 366 inclusive days', async () => {
    const result = await run({ ...grouped, end_date: '2025-01-01' });
    expect(result.structuredContent).toMatchObject({
      error: { data: { reason: 'invalid_date_window' } },
    });
    expect(JSON.stringify(result.content)).toContain('366');
    expect(listReleaseDates).not.toHaveBeenCalled();
  });

  it('rejects a repeated release date even when the page lengths match', async () => {
    listReleaseDates
      .mockResolvedValueOnce(page)
      .mockResolvedValueOnce({ ...last, release_dates: [row, { ...row, date: '2024-03-03' }] });
    expect((await run(grouped)).structuredContent).toMatchObject({
      error: { data: { reason: 'incomplete_calendar' } },
    });
  });

  it('cancels sibling requests after a later page fails and returns no partial count', async () => {
    const aborted = vi.fn();
    listReleaseDates
      .mockResolvedValueOnce({ ...page, count: 2001 })
      .mockRejectedValueOnce(new McpError(JsonRpcErrorCode.ServiceUnavailable, 'calendar offline'))
      .mockImplementationOnce(
        (_, { signal }: { signal: AbortSignal }) =>
          new Promise((_resolve, reject) => {
            signal.addEventListener(
              'abort',
              () => {
                aborted();
                reject(signal.reason);
              },
              { once: true },
            );
          }),
      );
    const result = await run(grouped);
    expect(result.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.ServiceUnavailable },
    });
    expect(result.structuredContent).not.toHaveProperty('totalCount');
    expect(JSON.stringify(result.content)).toContain('calendar offline');
    expect(aborted).toHaveBeenCalledOnce();
  });

  it('shares one deadline across all calendar pages', async () => {
    vi.useFakeTimers();
    try {
      listReleaseDates
        .mockImplementationOnce(
          () => new Promise((resolve) => setTimeout(() => resolve(page), 30000)),
        )
        .mockImplementationOnce(
          (_, { signal }: { signal: AbortSignal }) =>
            new Promise((_resolve, reject) => {
              signal.addEventListener('abort', () => reject(signal.reason), { once: true });
            }),
        );
      const result = run(grouped);
      await vi.advanceTimersByTimeAsync(50000);
      expect(listReleaseDates).toHaveBeenCalledTimes(2);
      expect((await result).structuredContent).toMatchObject({
        error: { code: JsonRpcErrorCode.Timeout },
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(['date', 'release'])(
    'combines UTC year guidance with empty and past-end notices in %s mode',
    async (group_by) => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-12-27T00:00Z'));
      try {
        const rows = [{ ...row, date: '2026-12-27', release_last_updated: stamp }];
        for (const [count, offset, phrase] of [
          [0, 0, 'No scheduled releases'],
          [1, 1, 'past the end'],
          [1, 0, stamp],
        ] as const) {
          const groupedMode = group_by === 'release';
          listReleaseDates.mockResolvedValueOnce({
            count,
            offset: groupedMode ? 0 : offset,
            limit: groupedMode ? 1000 : 50,
            release_dates: count && (groupedMode || !offset) ? rows : [],
          });
          const result = await run({ group_by, offset });
          expect(result.structuredContent).toMatchObject({
            notice: expect.stringContaining('may not have posted'),
          });
          expect(JSON.stringify(result.content)).toContain('may not have posted');
          expect(JSON.stringify(result.content)).toContain(phrase);
          if (count && !offset)
            expect(result.structuredContent).toMatchObject({
              [groupedMode ? 'releases' : 'dates']: [{ last_updated: stamp }],
            });
        }
        listReleaseDates.mockResolvedValueOnce({
          count: 1,
          offset: 0,
          limit: group_by === 'date' ? 50 : 1000,
          release_dates: rows,
        });
        const result = await run({ group_by, end_date: '2026-12-31' });
        expect(result.structuredContent).not.toHaveProperty('notice');
        expect(JSON.stringify(result.content)).not.toContain('may not have posted');
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it('accepts windows longer than a year in default mode and forwards a single page', async () => {
    listReleaseDates.mockResolvedValueOnce({ count: 0, limit: 50, offset: 0, release_dates: [] });
    const result = await run({ start_date: '2024-01-01', end_date: '2025-01-01' });
    expect(result.structuredContent).toMatchObject({ dates: [], totalCount: 0 });
    expect(listReleaseDates).toHaveBeenCalledTimes(1);
  });

  it('forwards a same-day window and formats a later page with its total', async () => {
    const release = { date: '2026-11-20', release_id: 53, release_name: 'Gross Domestic Product' };
    listReleaseDates.mockResolvedValueOnce({
      count: 2501,
      limit: 1000,
      offset: 2000,
      release_dates: [release],
    });
    const result = await run({
      start_date: release.date,
      end_date: release.date,
      limit: 1000,
      offset: 2000,
    });
    expect(listReleaseDates).toHaveBeenCalledWith(
      { start_date: release.date, end_date: release.date, limit: 1000, offset: 2000 },
      expect.anything(),
    );
    expect(result.structuredContent).toMatchObject({
      dates: [release],
      totalCount: 2501,
      offset: 2000,
    });
    expect(JSON.stringify(result.content)).toContain('1 shown, offset 2000');
    expect(JSON.stringify(result.content).match(/2501/g)).toHaveLength(1);
    expect(JSON.stringify(result.content)).toContain(
      '2026-11-20 · Gross Domestic Product (ID: 53)',
    );
  });

  it('defaults the window in UTC even when it crosses a month boundary', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-28T00:01Z'));
    try {
      listReleaseDates.mockResolvedValueOnce({ count: 0, limit: 50, offset: 0, release_dates: [] });
      const result = await run({});
      expect(listReleaseDates).toHaveBeenCalledWith(
        { start_date: '2026-11-28', end_date: '2026-12-05', limit: 50, offset: 0 },
        expect.anything(),
      );
      expect(result.structuredContent).toMatchObject({ dates: [], totalCount: 0, offset: 0 });
      expect(result.structuredContent).toMatchObject({
        notice: 'No scheduled releases in this date window.',
      });
      expect(JSON.stringify(result.content)).toContain('No scheduled releases');
    } finally {
      vi.useRealTimers();
    }
  });

  it('distinguishes an offset past the end from an empty window', async () => {
    listReleaseDates.mockResolvedValueOnce({
      count: 196,
      limit: 50,
      offset: 250,
      release_dates: [],
    });
    const result = await run({ start_date: '2026-11-16', end_date: '2026-11-20', offset: 250 });
    expect(result.structuredContent).toMatchObject({ dates: [], totalCount: 196, offset: 250 });
    expect(result.structuredContent).toMatchObject({
      notice: 'The offset is past the end of this date window.',
    });
    expect(JSON.stringify(result.content)).toContain('The offset is past the end');
  });

  it('returns the date window recovery and avoids upstream work for reversed dates', async () => {
    const result = await run({ start_date: '2026-11-20', end_date: '2026-11-16' });
    expect(result.structuredContent).toMatchObject({
      error: {
        data: {
          reason: 'invalid_date_window',
          recovery: { hint: expect.stringContaining('end_date') },
        },
      },
    });
    expect(JSON.stringify(result.content)).toContain('Recovery:');
    expect(listReleaseDates).not.toHaveBeenCalled();
  });

  it('accepts valid leap dates', async () => {
    const release = { date: '2024-02-29', release_id: 200, release_name: 'CBOE Market Statistics' };
    listReleaseDates.mockResolvedValueOnce({
      count: 41,
      limit: 1,
      offset: 0,
      release_dates: [release],
    });
    const result = await run({ start_date: '2024-02-29', end_date: '2024-02-29', limit: 1 });
    expect(result.isError).toBeFalsy();
    expect(listReleaseDates).toHaveBeenCalledWith(
      { start_date: '2024-02-29', end_date: '2024-02-29', limit: 1, offset: 0 },
      expect.anything(),
    );
    expect(result.structuredContent).toMatchObject({ dates: [release], totalCount: 41, offset: 0 });
  });

  it.each([
    {
      label: 'both blank',
      input: { start_date: '', end_date: '' },
      expected: ['2026-11-28', '2026-12-05'],
    },
    {
      label: 'blank start_date only',
      input: { start_date: '', end_date: '2026-12-02' },
      expected: ['2026-11-28', '2026-12-02'],
    },
    {
      label: 'blank end_date only',
      input: { start_date: '2026-11-30', end_date: '' },
      expected: ['2026-11-30', '2026-12-07'],
    },
  ])('treats exact empty string date as unset ($label)', async ({ input, expected }) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-28T00:01Z'));
    try {
      listReleaseDates.mockResolvedValueOnce({ count: 0, limit: 50, offset: 0, release_dates: [] });
      const result = await run(input);
      expect(result.isError).toBeFalsy();
      expect(listReleaseDates).toHaveBeenCalledWith(
        { start_date: expected[0], end_date: expected[1], limit: 50, offset: 0 },
        expect.anything(),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([{ start_date: '9999-12-30' }, { start_date: '9999-12-30', end_date: '' }])(
    'fails with invalid_date_window when default end date overflows YYYY-MM-DD: %j',
    async (input) => {
      const result = await run(input);
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({
        error: { data: { reason: 'invalid_date_window' } },
      });
      expect(listReleaseDates).not.toHaveBeenCalled();
    },
  );

  it.each([
    { field: 'start_date', value: '   ' },
    { field: 'end_date', value: '   ' },
    { field: 'start_date', value: 'not-a-date' },
    { field: 'end_date', value: 'not-a-date' },
    { field: 'start_date', value: '2024-02-30' },
    { field: 'end_date', value: '2023-02-29' },
  ])(
    'rejects invalid $field ($value) with calendar-date message before calling FRED',
    async ({ field, value }) => {
      const result = await run({ [field]: value });
      const expected = `Must be a valid calendar date in YYYY-MM-DD format; received ${value}.`;
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({
        error: {
          code: -32602,
          message: expect.stringContaining(expected),
          data: { reason: 'invalid_arguments' },
        },
      });
      expect(JSON.stringify(result.content)).toContain(expected);
      expect(listReleaseDates).not.toHaveBeenCalled();
    },
  );

  it.each([{ start_date: '2026-02-30' }, { limit: 1001 }, { offset: -1 }])(
    'rejects invalid input %j',
    async (input) => {
      expect((await run(input)).isError).toBe(true);
      expect(listReleaseDates).not.toHaveBeenCalled();
    },
  );
});
