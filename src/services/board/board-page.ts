/**
 * @fileoverview Read public Board pages, including redirects from legacy press links.
 * @module services/board/board-page
 */
/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
import { serializationError, serviceUnavailable, timeout } from '@cyanheads/mcp-ts-core/errors';
import { httpErrorFromResponse, withRetry } from '@cyanheads/mcp-ts-core/utils';
import { parseHTML } from 'linkedom';

const origin = 'https://www.federalreserve.gov';

/** A published link or layout changed. Never treat that as an empty result. */
export function layoutError(page: string) {
  return serializationError(
    `Cannot identify the expected Federal Reserve Board ${page}. Check the source page.`,
    { reason: 'board_layout' },
  );
}

/** Some archive redirects still advertise HTTP. Upgrade only after checking the destination. */
export function boardUrl(path: string, base = origin) {
  const url = URL.parse(path, base);
  if (
    url?.hostname !== 'www.federalreserve.gov' ||
    url.port ||
    url.username ||
    url.password ||
    !['https:', 'http:'].includes(url.protocol) ||
    !/^\/(?:fomc|monetarypolicy|boarddocs|newsevents)\//i.test(url.pathname)
  )
    throw layoutError('link');
  url.protocol = 'https:';
  return url.href;
}

/** Retries include the body read. The caller shares a deadline across every linked page. */
export async function boardPage(path: string, signal: AbortSignal) {
  let url = boardUrl(path);
  for (let hop = 0; hop <= 3; hop++) {
    const page = await withRetry(
      async ({ signal: attempt }) => {
        attempt.throwIfAborted();
        const clock = AbortSignal.timeout(8000);
        try {
          const response = await fetch(url, {
            signal: AbortSignal.any([attempt, clock]),
            redirect: 'manual',
          });
          if (response.ok) {
            const bytes = await response.arrayBuffer();
            const utf8 = new TextDecoder().decode(bytes);
            return {
              html: utf8.includes('\uFFFD') ? new TextDecoder('windows-1252').decode(bytes) : utf8,
            };
          }
          await response.body?.cancel();
          const location = response.headers.get('location');
          if (location && [301, 302, 303, 307, 308].includes(response.status)) return { location };
          const status = response.status;
          const retryAfter = (
            await httpErrorFromResponse(response, { captureBody: false, service: 'Board' })
          ).data?.retryAfter;
          throw serviceUnavailable(
            `Federal Reserve Board returned HTTP ${status}. Try again later.`,
            {
              statusCode: status,
              retryable: [408, 429, 500, 502, 503, 504].includes(status),
              ...(typeof retryAfter === 'number' && { retryAfter }),
            },
          );
        } catch (error) {
          attempt.throwIfAborted();
          if (clock.aborted) throw timeout('Board request timed out.');
          if (error instanceof TypeError)
            throw serviceUnavailable(
              'Could not read the Board page. Try again later.',
              {},
              { cause: error },
            );
          throw error;
        }
      },
      { operation: 'Board page', signal, maxRetries: 1, deadlineMs: 18_000 },
    );
    signal.throwIfAborted();
    if (page.html !== undefined) return parseHTML(page.html).document;
    url = boardUrl(page.location, url);
  }
  throw layoutError('redirect');
}

/** Collapse formatting whitespace between words. */
export function words(value: string) {
  return value.replace(/\s+/g, ' ').trim();
}
