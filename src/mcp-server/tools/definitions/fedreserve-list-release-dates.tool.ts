/**
 * @fileoverview Page the FRED calendar across all releases.
 * @module mcp-server/tools/definitions/fedreserve-list-release-dates
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline, withRetry } from '@cyanheads/mcp-ts-core/utils';
import { OptionalIsoDateSchema } from '@/mcp-server/tools/optional-iso-date.js';
import { getFredApiService } from '@/services/fred/fred-service.js';

const dayMs = 86_400_000;
const releaseFields = {
  release_id: z.number().int().positive().describe('Numeric FRED release ID.'),
  release_name: z.string().describe('Name of the FRED release.'),
  last_updated: z
    .string()
    .optional()
    .describe(
      'Most recent FRED update of the release as a whole, with US Central offset. Independent of the scheduled date.',
    ),
};
const groupSchema = z.object({
  ...releaseFields,
  dates: z.array(z.iso.date()).describe('All scheduled dates in this window, earliest first.'),
});

export const fedreserveListReleaseDatesTool = tool('fedreserve_list_release_dates', {
  title: 'List FRED Release Dates',
  description:
    'List scheduled dates across FRED releases, earliest first. Group by release to see each release once with all its dates in the window. Publisher dates can differ from when FRED makes data available. Pass release_id to fedreserve_get_release for details and series.',
  annotations: { readOnlyHint: true, openWorldHint: true },

  errors: [
    {
      reason: 'invalid_date_window',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The window is reversed, exceeds YYYY-MM-DD, or spans more than 366 days when grouped by release.',
      recovery:
        'Supply a valid end_date on or after start_date. For group_by release, include at most 366 days.',
    },
    {
      reason: 'incomplete_calendar',
      code: JsonRpcErrorCode.SerializationError,
      when: 'FRED returned incomplete or inconsistent calendar pages.',
      recovery: 'Retry the calendar lookup or request a shorter window.',
    },
  ],

  input: z.object({
    start_date: OptionalIsoDateSchema.describe(
      'Inclusive first date, YYYY-MM-DD. Defaults to today in UTC.',
    ),
    end_date: OptionalIsoDateSchema.describe(
      'Inclusive last date, YYYY-MM-DD. Defaults to seven calendar days after start_date. FRED may not have posted dates beyond the current UTC year yet.',
    ),
    group_by: z
      .enum(['date', 'release'])
      .default('date')
      .describe(
        'Page by scheduled date row (default) or by release, ordered by first date then name. Release grouping reads the entire window, up to 366 days inclusive.',
      ),
    limit: z
      .number()
      .int()
      .min(1)
      .max(1000)
      .default(50)
      .describe('Maximum date rows or grouped releases per page (default 50, maximum 1000).'),
    offset: z
      .number()
      .int()
      .min(0)
      .default(0)
      .describe('Number of date rows or grouped releases to skip. Defaults to zero.'),
  }),

  output: z.object({
    dates: z
      .array(
        z
          .object({
            date: z.iso.date().describe('Scheduled release date.'),
            ...releaseFields,
          })
          .describe('One scheduled release.'),
      )
      .optional()
      .describe('Scheduled release dates on this page in date mode, earliest first.'),
    releases: z
      .array(groupSchema.describe('One release with all dates in the window.'))
      .optional()
      .describe('Page of releases in release mode.'),
    offset: z.number().int().min(0).describe('Offset applied to this page.'),
  }),

  enrichment: {
    totalCount: z
      .number()
      .describe('Total date rows or grouped releases in the window before paging.'),
    notice: z.string().optional().describe('Calendar coverage or empty page explanation.'),
  },

  async handler(input, ctx) {
    const today = new Date().toISOString().slice(0, 10);
    const startDate = input.start_date ?? today;
    const endDate = input.end_date ?? defaultEndDate(startDate);
    if (!endDate || endDate < startDate) {
      throw ctx.fail(
        'invalid_date_window',
        'Provide a valid date window from start_date through end_date.',
      );
    }

    const window = { start_date: startDate, end_date: endDate };
    const { limit, offset } = input;
    function enrich(total: number, empty: boolean) {
      ctx.enrich.total(total);
      const notices: string[] = [];
      if (empty)
        notices.push(
          total === 0
            ? 'No scheduled releases in this date window.'
            : 'The offset is past the end of this date window.',
        );
      if (window.end_date.slice(0, 4) > today.slice(0, 4))
        notices.push(
          'FRED may not have posted dates beyond the current UTC year yet. A missing date does not rule out a scheduled release.',
        );
      if (notices.length) ctx.enrich.notice(notices.join(' '));
    }
    if (input.group_by === 'date') {
      const page = await getFredApiService().listReleaseDates({ ...window, limit, offset }, ctx);
      enrich(page.count, !page.release_dates.length);
      return {
        dates: page.release_dates.map(({ release_last_updated, ...row }) => ({
          ...row,
          ...(release_last_updated?.trim() && { last_updated: release_last_updated }),
        })),
        offset: page.offset,
      };
    }
    if (Date.parse(endDate) - Date.parse(startDate) >= 366 * dayMs)
      throw ctx.fail(
        'invalid_date_window',
        'Grouping by release supports at most 366 days inclusive.',
      );

    return withRetry(
      async ({ signal }) => {
        type Group = z.infer<typeof groupSchema> & { dates: [string, ...string[]] };
        const groups = new Map<number, Group>();
        const fred = getFredApiService();
        const pageSize = 1000;
        const controller = new AbortController();
        const context = { ...ctx, signal: AbortSignal.any([signal, controller.signal]) };
        const readPage = (cursor: number) =>
          fred.listReleaseDates({ ...window, limit: pageSize, offset: cursor }, context);
        const first = await readPage(0);
        const total = first.count;
        function collect(page: typeof first, cursor: number) {
          signal.throwIfAborted();
          if (
            page.count !== total ||
            page.offset !== cursor ||
            page.limit !== pageSize ||
            page.release_dates.length !== Math.min(pageSize, total - cursor)
          ) {
            throw ctx.fail(
              'incomplete_calendar',
              'FRED returned an incomplete or inconsistent calendar page.',
            );
          }
          for (const {
            release_id,
            release_name,
            date,
            release_last_updated,
          } of page.release_dates) {
            const group = groups.get(release_id);
            if (
              date < startDate ||
              date > window.end_date ||
              (group && (date <= (group.dates.at(-1) ?? '') || group.release_name !== release_name))
            ) {
              throw ctx.fail(
                'incomplete_calendar',
                'FRED returned inconsistent release dates or names.',
              );
            }
            if (group) {
              group.dates.push(date);
              if (release_last_updated?.trim()) group.last_updated = release_last_updated;
            } else {
              groups.set(release_id, {
                release_id,
                release_name,
                dates: [date],
                ...(release_last_updated?.trim() && { last_updated: release_last_updated }),
              });
            }
          }
        }
        collect(first, 0);
        // Fetch bounded batches concurrently, but merge strictly in calendar order.
        const concurrency = 9;
        try {
          for (let cursor = pageSize; cursor < total; cursor += concurrency * pageSize) {
            signal.throwIfAborted();
            const length = Math.min(concurrency, Math.ceil((total - cursor) / pageSize));
            const pages = await Promise.all(
              Array.from({ length }, (_, i) => readPage(cursor + i * pageSize)),
            );
            for (const [i, page] of pages.entries()) collect(page, cursor + i * pageSize);
          }
        } finally {
          controller.abort();
        }
        const releases = [...groups.values()]
          .sort(
            (a, b) =>
              a.dates[0].localeCompare(b.dates[0]) ||
              a.release_name.localeCompare(b.release_name, 'en') ||
              a.release_id - b.release_id,
          )
          .slice(offset, offset + limit);
        enrich(groups.size, !releases.length);
        return { releases, offset };
      },
      {
        operation: 'FRED grouped release calendar',
        signal: ctx.signal,
        deadlineMs: 50_000,
        maxRetries: 0,
        isTransient: () => false,
      },
    );
  },

  format(result) {
    const lines: string[] = [];
    if (result.dates) {
      lines.push(`**Scheduled releases** (${result.dates.length} shown, offset ${result.offset})`);
      for (const { date, ...release } of result.dates) lines.push(`- ${date} · ${label(release)}`);
    }
    if (result.releases) {
      lines.push(
        `**Releases by first date** (${result.releases.length} shown, offset ${result.offset})`,
      );
      for (const release of result.releases)
        lines.push(`- ${dateRanges(release.dates)} · ${label(release)}`);
    }
    return [{ type: 'text', text: lines.join('\n') }];
  },
});

function label(row: Omit<z.infer<typeof groupSchema>, 'dates'>): string {
  return `${escapeMarkdownInline(row.release_name)} (ID: ${row.release_id})${row.last_updated ? ` · release updated ${escapeMarkdownInline(row.last_updated)}` : ''}`;
}

function dateRanges(dates: string[]): string {
  const ranges: string[] = [];
  let start = 0;
  for (const [i, date] of dates.entries()) {
    if (Date.parse(dates[i + 1] ?? '') - Date.parse(date) === dayMs) continue;
    ranges.push(i === start ? date : `${dates[start]} to ${date}`);
    start = i + 1;
  }
  return ranges.join(', ');
}

function defaultEndDate(startDate: string): string | undefined {
  const date = new Date(startDate);
  date.setUTCDate(date.getUTCDate() + 7);
  const iso = date.toISOString();
  return iso.startsWith('+') ? undefined : iso.slice(0, 10);
}
