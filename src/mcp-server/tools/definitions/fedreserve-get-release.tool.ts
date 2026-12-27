/**
 * @fileoverview Return metadata and associated series for a FRED release.
 * Accepts a `release_id` integer or a `release_search` text query.
 * @module mcp-server/tools/definitions/fedreserve-get-release
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline, markdownLink, withRetry } from '@cyanheads/mcp-ts-core/utils';
import { FredDomainError } from '@/services/fred/fred-error.js';
import { getFredApiService } from '@/services/fred/fred-service.js';
import type { FredReleaseResponse } from '@/services/fred/types.js';

const MAX_SEARCH_ALTERNATIVES = 10;

const ReleaseDatesSchema = z.object({
  release_dates: z.array(z.object({ date: z.iso.date() })),
});

function foldName(value: string): string {
  // Strip existing marks before decomposition to avoid reordering long runs of marks.
  return value
    .replace(/\p{M}+/gu, '')
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .replace(/[‘’‚‛ʼ]/gu, "'")
    .replace(/[“”„‟]/gu, '"')
    .replace(/\p{Dash}/gu, '-')
    .replace(/[\s\u0085]+/gu, ' ')
    .trim()
    .toLowerCase();
}

export const fedreserveGetReleaseTool = tool('fedreserve_get_release', {
  title: 'Get FRED Release',
  description:
    'Look up a FRED release such as Employment Situation or Consumer Price Index. Provide exactly one of release_id or release_search (a substring of the release name). Prefer release_id when you know the ID. Returns release name, link, source organizations and upcoming dates when available, and a paginated series list ordered by descending popularity. For FOMC meetings use fedreserve_get_fomc.',
  annotations: { readOnlyHint: true, openWorldHint: true },

  errors: [
    {
      reason: 'missing_input',
      code: JsonRpcErrorCode.ValidationError,
      when: 'Neither release_id nor release_search was provided, or both were provided.',
      recovery:
        'Supply release_id (integer) or release_search (substring) — not both, not neither.',
    },
    {
      reason: 'release_not_found',
      code: JsonRpcErrorCode.NotFound,
      when: 'release_id not found, or release_search matched no releases.',
      recovery:
        'Try release_search with a broader term, or call fedreserve_get_series with include_release: true if you know a series ID.',
    },
    {
      reason: 'ambiguous_release_search',
      code: JsonRpcErrorCode.ValidationError,
      when: 'release_search matched multiple releases with similar names.',
      recovery:
        'Retry with a listed release_id, narrow release_search to refine the matches, or call fedreserve_get_series with include_release: true if you know a series ID.',
    },
  ],

  input: z.object({
    release_id: z
      .number()
      .int()
      .positive()
      .optional()
      .describe('Numeric FRED release ID. Provide this or release_search — not both.'),
    release_search: z
      .string()
      .optional()
      .describe(
        'Release name substring, ignoring case, accents, curly quotes, dash variants and extra whitespace. Other punctuation is literal. A unique exact name takes priority. Provide this or release_id.',
      ),
    series_limit: z
      .number()
      .int()
      .min(1)
      .max(1000)
      .optional()
      .describe('Max series to return for this release (default 20).'),
    series_offset: z
      .number()
      .int()
      .min(0)
      .optional()
      .describe('Pagination offset for the series list.'),
  }),

  output: z.object({
    release: z
      .object({
        id: z.number().describe('FRED release ID.'),
        name: z.string().describe('Release name.'),
        press_release: z.boolean().optional().describe('True when FRED links to a press release.'),
        link: z.string().optional().describe('URL to the release press release when available.'),
        notes: z.string().optional().describe('Release notes when provided.'),
        sources: z
          .array(
            z
              .object({
                name: z.string().describe('Source organization credited by FRED.'),
                link: z.string().optional().describe('Organization URL supplied by FRED.'),
              })
              .describe('One source of this release.'),
          )
          .optional()
          .describe('Source organizations, empty if FRED lists none.'),
        sources_unavailable: z
          .literal(true)
          .optional()
          .describe('True if the source lookup failed.'),
      })
      .describe('Release metadata.'),
    scheduled_dates: z
      .array(z.string())
      .describe(
        'Nearest five scheduled release dates on or after today (UTC, YYYY-MM-DD), ascending. FRED may not have posted upcoming dates yet.',
      ),
    scheduled_dates_unavailable: z
      .literal(true)
      .optional()
      .describe('True when FRED could not supply the release schedule.'),
    series_count: z.number().describe('Total series count for this release.'),
    series_offset: z.number().describe('Pagination offset applied.'),
    series: z
      .array(
        z
          .object({
            id: z.string().describe('Series ID.'),
            title: z.string().describe('Series title.'),
            units: z.string().describe('Units of measurement.'),
            frequency: z.string().describe('Data frequency.'),
            seasonal_adjustment: z.string().describe('Seasonal adjustment status.'),
            last_updated: z
              .string()
              .describe('FRED last update timestamp with a US Central offset.'),
            observation_start: z
              .string()
              .optional()
              .describe('Earliest available observation date.'),
            observation_end: z.string().optional().describe('Latest available observation date.'),
          })
          .describe('One series belonging to this release.'),
      )
      .describe('Series belonging to this release (paginated).'),
  }),

  enrichment: {
    notice: z.string().optional().describe('Schedule coverage and FOMC meeting guidance.'),
    totalCount: z
      .number()
      .describe('Total series count for this release before pagination was applied.'),
  },

  async handler(input, ctx) {
    const hasId = input.release_id !== undefined;
    const searchTerm = foldName(input.release_search ?? '');
    const hasSearch = searchTerm.length > 0;

    if (!hasId && !hasSearch) {
      throw ctx.fail('missing_input', 'Provide either release_id or release_search.');
    }

    if (hasId && input.release_search?.trim()) {
      throw ctx.fail('missing_input', 'Provide release_id or release_search, not both.');
    }

    // Name lookup, release metadata, and the series page share one clock.
    return await withRetry(
      async ({ signal }) => {
        const fred = getFredApiService();
        const fredContext = { ...ctx, signal };
        let releaseId: number;

        if (input.release_id !== undefined) {
          releaseId = input.release_id;
          ctx.log.info('fedreserve_get_release by id', { release_id: releaseId });
        } else if (input.release_search !== undefined) {
          ctx.log.info('fedreserve_get_release by search', { term: searchTerm });

          const allResp = await fred.getAllReleases(fredContext);
          const matches = (allResp.releases ?? []).filter((r) =>
            foldName(r.name).includes(searchTerm),
          );

          const firstMatch = matches[0];
          if (!firstMatch) {
            throw ctx.fail(
              'release_not_found',
              `No FRED releases matched "${input.release_search}".`,
            );
          }

          const exact = matches.filter((r) => foldName(r.name) === searchTerm);

          if (matches.length === 1 || exact.length === 1) {
            releaseId = (exact[0] ?? firstMatch).id;
          } else {
            const truncated = matches.length > MAX_SEARCH_ALTERNATIVES;
            const alternatives = matches
              .slice(0, MAX_SEARCH_ALTERNATIVES)
              .map((r) => ({ id: r.id, name: r.name }));
            const altList = alternatives.map((a) => `- ${a.name} (ID: ${a.id})`).join('\n');
            const listHeading = truncated
              ? `Matching releases (showing first ${MAX_SEARCH_ALTERNATIVES} of ${matches.length}; narrow release_search to see others):`
              : 'Matching releases:';
            throw ctx.fail(
              'ambiguous_release_search',
              `"${input.release_search}" matched ${matches.length} releases. Use release_id for an exact match.\n\n${listHeading}\n${altList}`,
              {
                search_alternatives: alternatives,
                total_matches: matches.length,
                ...(truncated && { truncated: true }),
              },
            );
          }
        } else {
          // Unreachable — the missing_input guards above ensure exactly one of
          // release_id / release_search is present.
          throw ctx.fail('missing_input', 'Provide either release_id or release_search.');
        }

        const limit = input.series_limit ?? 20;
        const offset = input.series_offset ?? 0;

        let releaseResp: FredReleaseResponse;
        try {
          releaseResp = await fred.getRelease(releaseId, fredContext);
        } catch (err) {
          signal.throwIfAborted();
          if (err instanceof FredDomainError && err.reason === 'release_not_found') {
            throw ctx.fail('release_not_found', err.message, undefined, { cause: err });
          }
          throw err;
        }

        const release = releaseResp.releases?.[0];
        if (!release) {
          throw ctx.fail('release_not_found', `Release ${releaseId} not found on FRED.`);
        }

        function unavailable(err: unknown): undefined {
          ctx.signal.throwIfAborted();
          // Keep primary data if only optional requests hit the shared deadline.
          if (signal.aborted && err === signal.reason) return;
          if (
            !(err instanceof McpError) ||
            (err.code !== JsonRpcErrorCode.ServiceUnavailable &&
              err.code !== JsonRpcErrorCode.RateLimited &&
              err.code !== JsonRpcErrorCode.Timeout &&
              err.code !== JsonRpcErrorCode.NotFound &&
              err.code !== JsonRpcErrorCode.Unauthorized &&
              err.code !== JsonRpcErrorCode.Forbidden &&
              err.code !== JsonRpcErrorCode.SerializationError)
          ) {
            throw err;
          }
        }
        const [seriesResp, datesResp, sources] = await Promise.all([
          fred.getReleaseSeries({ release_id: releaseId, limit, offset }, fredContext),
          fred.getReleaseDates({ release_id: releaseId }, fredContext).catch(unavailable),
          fred.getReleaseSources(releaseId, fredContext).catch(unavailable),
        ]);
        ctx.signal.throwIfAborted();
        ctx.enrich.total(seriesResp.count ?? 0);

        const schedule = ReleaseDatesSchema.safeParse(datesResp);
        const scheduledDates = (schedule.data?.release_dates ?? [])
          .map((d) => d.date)
          .filter((d) => d >= new Date().toISOString().slice(0, 10));

        const notices: string[] = [];
        if (schedule.success && !scheduledDates.length)
          notices.push(
            'FRED may not have posted upcoming dates yet, especially for next year. A missing date does not rule out a scheduled release.',
          );
        if (releaseId === 101)
          notices.push(
            'Release 101 lists FRED release dates. Use fedreserve_get_fomc for FOMC meeting dates.',
          );
        if (notices.length) ctx.enrich.notice(notices.join(' '));
        return {
          release: {
            id: release.id,
            name: release.name,
            ...(sources ? { sources } : { sources_unavailable: true as const }),
            ...(typeof release.press_release === 'boolean' && {
              press_release: release.press_release,
            }),
            ...(release.link?.trim() && { link: release.link.trim() }),
            ...(release.notes?.trim() && { notes: release.notes.trim() }),
          },
          scheduled_dates: scheduledDates,
          ...(!schedule.success && { scheduled_dates_unavailable: true as const }),
          series_count: seriesResp.count ?? 0,
          series_offset: offset,
          series: (seriesResp.seriess ?? []).map((s) => ({
            id: s.id,
            title: s.title ?? '',
            units: s.units ?? '',
            frequency: s.frequency ?? '',
            seasonal_adjustment: s.seasonal_adjustment ?? '',
            last_updated: s.last_updated ?? '',
            ...(s.observation_start && { observation_start: s.observation_start }),
            ...(s.observation_end && { observation_end: s.observation_end }),
          })),
        };
      },
      {
        operation: 'FRED release lookup',
        signal: ctx.signal,
        deadlineMs: 50_000,
        maxRetries: 0,
        isTransient: () => false,
      },
    );
  },

  format: (result) => {
    const lines: string[] = [];
    const r = result.release;
    const title = `Release: ${escapeMarkdownInline(r.name)} (ID: ${r.id})`;
    lines.push(title.includes('\n') ? title : `## ${title}`);
    if (r.press_release !== undefined) {
      lines.push(`Press release: ${r.press_release ? 'Yes' : 'No'}`);
    }
    if (r.link) lines.push(`Link: ${markdownLink(r.link, r.link)}`);
    if (r.notes) lines.push(`> ${escapeMarkdownInline(r.notes)}`);
    if (r.sources_unavailable) lines.push('**Sources:** unavailable (request failed)');
    if (r.sources) {
      lines.push(r.sources.length ? '**Sources:**' : '**Sources:** None listed');
      for (const source of r.sources)
        lines.push(
          `- ${source.link ? markdownLink(source.name, source.link) : escapeMarkdownInline(source.name)}`,
        );
    }
    lines.push('');

    if (result.scheduled_dates.length > 0) {
      lines.push(`**Scheduled dates:** ${result.scheduled_dates.join(', ')}`);
    } else if (!result.scheduled_dates_unavailable) {
      lines.push('**Scheduled dates:** None listed');
    }
    if (result.scheduled_dates_unavailable) {
      lines.push('**Scheduled dates:** unavailable (request failed)');
    }
    lines.push('');

    lines.push(
      `**Series** (${result.series.length} of ${result.series_count}, offset ${result.series_offset}):`,
    );
    for (const s of result.series) {
      const details = [
        escapeMarkdownInline(s.units),
        escapeMarkdownInline(s.frequency),
        escapeMarkdownInline(s.seasonal_adjustment),
      ];
      if (s.observation_start || s.observation_end) {
        details.push(
          `range ${escapeMarkdownInline(s.observation_start || '?')} → ${escapeMarkdownInline(s.observation_end || '?')}`,
        );
      }
      details.push(`updated ${escapeMarkdownInline(s.last_updated)}`);
      lines.push(
        `- **${escapeMarkdownInline(s.id)}**: ${escapeMarkdownInline(s.title)} (${details.join(', ')})`,
      );
    }

    return [{ type: 'text', text: lines.join('\n').trimEnd() }];
  },
});
