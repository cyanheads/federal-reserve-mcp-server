/**
 * @fileoverview Read regional cross sections using Maps dates and group coverage.
 * @module services/fred/regional-data
 */
import { type Context, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode, McpError, serializationError } from '@cyanheads/mcp-ts-core/errors';
import { getFredApiService } from './fred-service.js';

const MAX_ROWS = 100_000;
const text = z.string().min(1);

/** Group metadata comes from Maps, independent of the date-specific response title. */
export const RegionalGroup = z.object({
  title: text.describe('Group title.'),
  region_type: text.describe('Geography such as state or county.'),
  series_group: text.describe('Maps series group identifier.'),
  season: text.describe('Seasonal adjustment code such as SA, NSA or SAAR.'),
  units: text.describe('Measurement units.'),
  frequency: text.describe('Group observation frequency.'),
  min_date: z.iso.date().describe('Earliest group observation date.'),
  max_date: z.iso.date().describe('Latest group observation date.'),
});
type Group = z.infer<typeof RegionalGroup>;

const groupResponse = z.object({ series_group: RegionalGroup });
const observation = z.object({
  region: text,
  code: text,
  series_id: text,
  value: z.number().nullable(),
});
const dataResponse = z.object({
  meta: z.object({
    region: text,
    data: z.record(z.iso.date(), z.array(observation)).optional(),
  }),
});
type Periods = NonNullable<z.infer<typeof dataResponse>['meta']['data']>;

async function request(
  endpoint: 'geofred/series/group' | 'geofred/series/data',
  series_id: string,
  params: Record<string, string>,
  ctx: Context,
) {
  const fred = getFredApiService();
  try {
    return await fred.readData(endpoint, { series_id, ...params }, ctx);
  } catch (error) {
    ctx.signal.throwIfAborted();
    if (!(error instanceof McpError) || error.data?.status !== 500) throw error;
    // Maps returns the same 500 for unknown IDs, unmapped series and server failures.
    const lookup = z
      .object({ seriess: z.array(z.object({ id: text })) })
      .safeParse(await fred.getSeriesById(series_id, ctx));
    if (
      !lookup.success ||
      !lookup.data.seriess.some((item) => item.id.toUpperCase() === series_id.toUpperCase())
    )
      throw serializationError('FRED could not confirm the requested series.');
    throw new McpError(
      JsonRpcErrorCode.NotFound,
      'FRED recognizes this series, but Maps returned HTTP 500. It may lack regional coverage or Maps may be temporarily unavailable.',
      { reason: 'no_regional_data' },
    );
  }
}

function tooLarge(suggested: string, estimate: boolean) {
  return new McpError(
    JsonRpcErrorCode.ValidationError,
    `The ${estimate ? 'estimated' : 'returned'} range exceeds ${MAX_ROWS} rows. Try start_date=${suggested} or later.`,
    { reason: 'range_too_large', suggested_start_date: suggested },
  );
}

const daySteps = new Map([
  ['daily', 1],
  ['weekly', 7],
  ['biweekly', 14],
]);
const monthSteps = new Map([
  ['monthly', 1],
  ['quarterly', 3],
  ['semiannual', 6],
  ['annual', 12],
]);

/** Compare against the first excluded period so a mid-period start excludes that period. */
function checkEstimate(group: Group, start: string, count: number) {
  const [base] = group.frequency.split(',', 1);
  if (!base) throw serializationError('Maps returned an invalid frequency.');
  const frequency = base.trim().toLowerCase().replaceAll('-', '');
  const days = daySteps.get(frequency);
  const months = monthSteps.get(frequency);
  function back(n: number) {
    const d = new Date(group.max_date);
    if (days) d.setUTCDate(d.getUTCDate() - n * days);
    else if (months) d.setUTCMonth(d.getUTCMonth() - n * months, 1);
    else
      throw serializationError(
        'Cannot estimate this Maps frequency. Use date for a single snapshot.',
      );
    return d.toISOString().slice(0, 10);
  }
  const fit = Math.floor(MAX_ROWS / count);
  const excluded = back(fit);
  if (excluded >= group.min_date && start <= excluded) throw tooLarge(back(fit - 1), true);
}

function orderedRows(periods: Periods, ctx: Context) {
  const rows = [];
  let lastDate: string | undefined;
  for (const [date, observations] of Object.entries(periods).sort(([a], [b]) =>
    b.localeCompare(a),
  )) {
    ctx.signal.throwIfAborted();
    if (!observations.length)
      throw serializationError('Maps returned a period without observations.');
    if (rows.length + observations.length > MAX_ROWS) throw tooLarge(lastDate ?? date, false);
    observations.sort(
      (a, b) =>
        (b.value ?? -Infinity) - (a.value ?? -Infinity) ||
        a.code.localeCompare(b.code) ||
        a.series_id.localeCompare(b.series_id) ||
        a.region.localeCompare(b.region),
    );
    for (const { region, code, series_id, value } of observations)
      rows.push({ date, region, region_code: code, series_id, value });
    lastDate = date;
  }
  return rows;
}

/** Check bounds before requesting a complete range, then recheck with observed counts. */
export async function readRegionalData(
  input: { series_id: string; date?: string | undefined; start_date?: string | undefined },
  ctx: Context,
) {
  const { series_id, date, start_date } = input;
  const parsed = groupResponse.safeParse(await request('geofred/series/group', series_id, {}, ctx));
  if (!parsed.success) throw serializationError('Maps returned invalid group metadata.');
  const group = parsed.data.series_group;
  if (group.min_date > group.max_date)
    throw serializationError('Maps returned reversed group dates.');
  async function data(params: Record<string, string>) {
    const result = dataResponse.safeParse(
      await request('geofred/series/data', series_id, params, ctx),
    );
    if (!result.success || result.data.meta.region !== group.region_type)
      throw serializationError('Maps returned invalid or mismatched regional data.');
    return result.data.meta.data;
  }
  if (start_date && start_date <= group.max_date) {
    const latest = await data({});
    const count = latest?.[group.max_date]?.length;
    if (!count)
      throw serializationError(
        'Maps did not return the latest group period for the range estimate. Try a single date.',
      );
    if (count > MAX_ROWS) throw tooLarge(group.max_date, false);
    checkEstimate(group, start_date, count);
  }
  const periods = await data(date ? { date } : start_date ? { start_date } : {});
  if (!periods || Object.keys(periods).length === 0) {
    if (date && date < group.min_date)
      return {
        group,
        rows: [],
        notice: `The requested date precedes the first group period, ${group.min_date}.`,
      };
    if ((date ?? start_date ?? '') > group.max_date)
      return {
        group,
        rows: [],
        notice: `The request starts after the last group period, ${group.max_date}.`,
      };
    throw serializationError(
      'Maps returned no observations within reported group coverage. Retry or select another period.',
    );
  }
  const rows = orderedRows(periods, ctx);
  if (start_date && rows.some((row) => row.date < start_date))
    throw serializationError('Maps returned data before the requested start_date.');
  const changed = date && Object.keys(periods).some((period) => period !== date);
  return {
    group,
    rows,
    notice: changed
      ? `Requested ${date}. Maps returned ${Object.keys(periods).join(', ')}.`
      : undefined,
  };
}
