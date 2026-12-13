/**
 * @fileoverview Release calendar tool contract tests.
 * @module tests/tools/fedreserve-list-release-dates.tool.test
 */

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
