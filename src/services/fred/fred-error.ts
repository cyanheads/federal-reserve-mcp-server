/** @fileoverview Classifies FRED error responses without exposing upstream bodies or URLs. */

import { z } from '@cyanheads/mcp-ts-core';
import { type ErrorData, JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
import { httpErrorFromResponse, httpStatusToErrorCode } from '@cyanheads/mcp-ts-core/utils';

type FredDomainReason =
  | 'category_not_found'
  | 'frequency_too_high'
  | 'invalid_tag'
  | 'release_not_found'
  | 'series_not_found'
  | 'too_many_vintages';

const entityReasons = new Map<string, FredDomainReason>([
  ['The category does not exist.', 'category_not_found'],
  ['The release does not exist.', 'release_not_found'],
  ['The series does not exist.', 'series_not_found'],
]);

const badRequestEnvelope = z.object({
  error_code: z.literal(400),
  error_message: z.string().min(1),
});

const statusPrefix = 'Bad Request.  ';
const frequencyPrefix = 'Value of frequency is not one of: ';
const frequencyCodes = new Set([
  "'d'",
  "'w'",
  "'bw'",
  "'m'",
  "'q'",
  "'sa'",
  "'a'",
  "'wef'",
  "'weth'",
  "'wew'",
  "'wetu'",
  "'wem'",
  "'wesu'",
  "'wesa'",
  "'bwew'",
  "'bwem'",
]);

/** A recognized FRED rejection that tool handlers can route by reason. */
export class FredDomainError extends McpError {
  readonly reason: FredDomainReason;

  constructor(reason: FredDomainReason, message: string, data: ErrorData = {}) {
    const code =
      reason === 'frequency_too_high' || reason === 'invalid_tag' || reason === 'too_many_vintages'
        ? JsonRpcErrorCode.ValidationError
        : JsonRpcErrorCode.NotFound;
    super(code, message, { ...data, reason });
    this.reason = reason;
  }
}

/** A FRED CDN block covers the API and Maps, including requests still in the queue. */
export function upstreamBlocked(retryAfter: number): McpError {
  return new McpError(
    JsonRpcErrorCode.RateLimited,
    'FRED temporarily blocked requests (HTTP 403).',
    {
      status: 403,
      statusCode: 403,
      reason: 'upstream_blocked',
      retryAfter,
      recovery: { hint: 'Wait for the indicated cooldown before sending more FRED requests.' },
    },
  );
}

/** Converts an HTTP error and, for HTTP 400, its parsed FRED diagnostic into a safe error. */
export async function fredHttpError(
  response: Response,
  body: string | undefined,
  apiKey: string,
  maps: boolean,
): Promise<McpError> {
  const { status } = response;
  const data = { status, statusCode: status };
  const fallback = `FRED returned HTTP ${status}.`;
  if (status === 400) {
    const message = body === undefined ? undefined : readBadRequest(body, apiKey);
    if (message) {
      if (
        maps &&
        message ===
          'Invalid value for variable series_id.  Series IDs should be 25 or less alphanumeric characters.'
      ) {
        return new FredDomainError('series_not_found', message, data);
      }
      if (
        /^There are \d+ vintage dates in the specified real-time period: \d{4}-\d{2}-\d{2} to \d{4}-\d{2}-\d{2}\. +This exceeds the maximum number of vintage dates allowed for this file type \(\d+\)\.$/.test(
          message,
        )
      ) {
        return new FredDomainError('too_many_vintages', message, {
          ...data,
          recovery: {
            hint: 'Move realtime_start later or split the real-time window. Changing observation dates or page size does not reduce the vintage count.',
          },
        });
      }
      const reason = entityReasons.get(message);
      if (reason) return new FredDomainError(reason, message, data);
      if (/^Value ".+" for variable tag_names does not exist\.$/.test(message)) {
        return new FredDomainError('invalid_tag', message, data);
      }
      if (
        message.startsWith(frequencyPrefix) &&
        message.endsWith('.') &&
        message
          .slice(frequencyPrefix.length, -1)
          .split(', ')
          .every((code) => frequencyCodes.has(code))
      ) {
        return new FredDomainError('frequency_too_high', message, data);
      }
    }
    return new McpError(JsonRpcErrorCode.ValidationError, message ?? fallback, data);
  }

  // Only forward parsed seconds. Neither status text nor raw headers are safe to expose.
  const retryAfter = (
    await httpErrorFromResponse(response, { captureBody: false, service: 'FRED' })
  ).data?.retryAfter;
  const nonTransient = status === 425 || (status >= 500 && ![500, 502, 503, 504].includes(status));
  return new McpError(httpStatusToErrorCode(status) ?? JsonRpcErrorCode.InternalError, fallback, {
    ...data,
    ...(nonTransient && { retryable: false }),
    ...(typeof retryAfter === 'number' && { retryAfter }),
  });
}

function readBadRequest(body: string, apiKey: string): string | undefined {
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch (error) {
    if (error instanceof SyntaxError) return;
    throw error;
  }
  const parsed = badRequestEnvelope.safeParse(json);
  if (!parsed.success) return;

  const raw = parsed.data.error_message;
  const message = raw.startsWith(statusPrefix) ? raw.slice(statusPrefix.length) : raw;
  const lower = message.toLowerCase();
  const encodedKey = new URLSearchParams({ key: apiKey }).toString().slice('key='.length);
  if (
    (apiKey &&
      (lower.includes(apiKey.toLowerCase()) || lower.includes(encodedKey.toLowerCase()))) ||
    lower.includes('api_key') ||
    lower.includes('authorization') ||
    lower.includes('//') ||
    lower.includes('%') ||
    message.includes('\n') ||
    message.includes('\r')
  )
    return;
  return message;
}
