/**
 * @fileoverview Preserve per-series diagnostics and common validation or throttling failures.
 * @module mcp-server/tools/series-batch-failure
 */
import { type HandlerContext, z } from '@cyanheads/mcp-ts-core';
import {
  JsonRpcErrorCode,
  McpError,
  rateLimited,
  validationError,
} from '@cyanheads/mcp-ts-core/errors';

/** Safe recovery field shared by individual and batch observation failures. */
export const SeriesRecoverySchema = z.object({
  hint: z.string().describe('How to adjust this request.'),
});
type Failure = ({ id: string } | { series_id: string }) & {
  error: string;
  reason?: string | undefined;
  recovery?: z.infer<typeof SeriesRecoverySchema> | undefined;
  retryAfter?: number | undefined;
};

/** Called only when every processed ID failed. Fulfilled empty lookups count as misses. */
export function throwBatchFailure(
  failed: Failure[],
  results: PromiseSettledResult<unknown>[],
  deferredIds: string[],
  ctx: HandlerContext<'partial_failure'>,
): never {
  const details = failed
    .map((f) => {
      const info = [
        f.error,
        f.reason,
        f.recovery?.hint,
        f.retryAfter === undefined ? undefined : `Retry after ${f.retryAfter} seconds.`,
      ];
      return `${'id' in f ? f.id : f.series_id}: ${info.filter(Boolean).join(' ')}`;
    })
    .join('\n');
  const deferredDetails =
    deferredIds.length > 0 ? `\nDeferred IDs: ${deferredIds.join(', ')}.` : '';
  const message = `All ${failed.length} processed series failed.\n${details}${deferredDetails}`;
  const data = { failed, ...(deferredIds.length > 0 && { deferred_ids: deferredIds }) };
  const errors = results.flatMap((r) =>
    r.status === 'rejected' && r.reason instanceof McpError ? [r.reason] : [],
  );
  const first = errors[0];
  if (first && errors.length === failed.length && errors.every((e) => e.code === first.code)) {
    const reason = first.data?.reason;
    const recoveries = errors.map(
      (error, i) =>
        failed[i]?.recovery ?? SeriesRecoverySchema.safeParse(error.data?.recovery).data,
    );
    const recovery = recoveries[0];
    const shared = {
      ...data,
      ...(typeof reason === 'string' &&
        errors.every((e) => e.data?.reason === reason) && { reason }),
      ...(recovery && recoveries.every((entry) => entry?.hint === recovery.hint) && { recovery }),
    };
    if (first.code === JsonRpcErrorCode.ValidationError) throw validationError(message, shared);
    if (first.code === JsonRpcErrorCode.RateLimited) {
      const delays = errors.flatMap((e) =>
        typeof e.data?.retryAfter === 'number' ? [e.data.retryAfter] : [],
      );
      throw rateLimited(message, {
        ...shared,
        ...(delays.length > 0 && { retryAfter: Math.max(...delays) }),
      });
    }
  }
  throw ctx.fail('partial_failure', message, data);
}
