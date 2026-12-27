/**
 * @fileoverview Vintage-aware labels and cadence checks for FRED observations.
 * @module mcp-server/tools/observation-metadata
 */

import { z } from '@cyanheads/mcp-ts-core';
import type { GetObservationsParams } from '@/services/fred/fred-service.js';
import type { RawFredObservation } from '@/services/fred/types.js';

type Observation = Pick<RawFredObservation, 'date' | 'value'>;

const text = z.string().min(1).optional().catch(undefined);
const date = z.iso.date().optional().catch(undefined);
const metadataEnvelope = z.object({
  seriess: z.array(
    z.object({
      title: text,
      frequency: text,
      frequency_short: text,
      last_updated: text,
      observation_end: date,
      realtime_start: date,
      realtime_end: date,
      units: text,
      seasonal_adjustment: text,
      seasonal_adjustment_short: text,
    }),
  ),
});

type Metadata = z.infer<typeof metadataEnvelope>['seriess'][number];
type Label = Pick<Metadata, 'realtime_start' | 'realtime_end' | 'units' | 'seasonal_adjustment'>;
const dayMs = 86_400_000;
const monthlyPeriods = new Map([
  ['m', 1],
  ['q', 3],
  ['sa', 6],
  ['a', 12],
]);

function frequencyRank(frequency: string | undefined) {
  const code = frequency?.toLowerCase();
  if (code === 'd') return 0;
  if (code === 'w' || code?.startsWith('we')) return 1;
  if (code === 'bw' || code?.startsWith('bwe')) return 2;
  const months = code ? monthlyPeriods.get(code) : undefined;
  return months === undefined ? undefined : 2 + months;
}

function history(rows: Metadata[]) {
  const periods: Label[] = [];
  for (const { realtime_start, realtime_end, units, seasonal_adjustment } of rows) {
    const previous = periods.at(-1);
    if (
      previous?.realtime_end &&
      realtime_start &&
      realtime_end &&
      previous.realtime_start &&
      previous.units === units &&
      previous.seasonal_adjustment === seasonal_adjustment &&
      Date.parse(realtime_start) - Date.parse(previous.realtime_end) === dayMs
    ) {
      previous.realtime_end = realtime_end;
    } else {
      periods.push({ realtime_start, realtime_end, units, seasonal_adjustment });
    }
  }
  return periods;
}

/** Weekly labels are inclusive period ends. Longer periods start at the label. */
function incompletePeriod(
  rows: Observation[],
  frequency: string,
  metadata: Metadata,
  nativeRank: number,
) {
  const cutoff = metadata.observation_end;
  if (!cutoff || nativeRank > 2) return;
  const last = Date.parse(cutoff);
  const step = nativeRank === 0 ? 1 : nativeRank * 7;
  const next = new Date(last + step * dayMs);
  if (nativeRank === 0 && metadata.frequency !== 'Daily, 7-Day') {
    while (next.getUTCDay() === 6 || next.getUTCDay() === 0) next.setUTCDate(next.getUTCDate() + 1);
  }
  const months = monthlyPeriods.get(frequency);
  for (const { date: label, value } of rows) {
    if (value === '.' || !Number.isFinite(Number(value)) || !value.trim()) continue;
    const boundary = Date.parse(label);
    if (months) {
      const end = new Date(boundary);
      end.setUTCMonth(end.getUTCMonth() + months);
      if (boundary <= last && next < end) return label;
    } else {
      const width = frequency.startsWith('bw') ? 14 : 7;
      if (boundary - width * dayMs < last && next.getTime() <= boundary) return label;
    }
  }
  return;
}

/** Use only the requested vintage's metadata, preserving gaps and disagreements. */
export function observationMetadata(
  raw: unknown,
  params: GetObservationsParams,
  observations: Observation[],
  notices: string[],
) {
  const rows = metadataEnvelope.safeParse(raw).data?.seriess;
  if (!rows?.length) return {};
  rows.sort((a, b) => (a.realtime_start ?? '').localeCompare(b.realtime_start ?? ''));
  const latest = rows.reduce((a, b) => ((a.realtime_end ?? '') > (b.realtime_end ?? '') ? a : b));
  const { series_id, frequency, aggregation_method, units, realtime_start, realtime_end } = params;
  const changes = (['units', 'seasonal_adjustment'] as const).filter((field) =>
    rows.some((row) => row[field] !== latest[field]),
  );
  if (changes.length)
    notices.push(
      `${series_id}: ${changes.join(' and ')} vary or are missing across vintages. See units_history.`,
    );
  const nativeRank = frequencyRank(latest.frequency_short);
  const requestedRank = frequencyRank(frequency);
  if (
    observations.length &&
    frequency &&
    requestedRank !== undefined &&
    nativeRank !== undefined &&
    requestedRank > nativeRank
  ) {
    if (
      aggregation_method === 'sum' &&
      (!units || units === 'lin') &&
      (latest.seasonal_adjustment_short === 'SAAR' ||
        (latest.units && /\bannual rate\b/i.test(latest.units)))
    ) {
      notices.push(
        `${series_id}: sum adds annualized observations. Use avg to preserve the annual-rate basis.`,
      );
    }
    const period = incompletePeriod(observations, frequency, latest, nativeRank);
    if (period)
      notices.push(
        `${series_id}: the ${frequency} aggregate dated ${period} may be incomplete. Native observations end on ${latest.observation_end} and another observation could fall in this period.`,
      );
  }
  return {
    ...(latest.title && { title: latest.title }),
    ...(latest.frequency && { native_frequency: latest.frequency }),
    ...(!realtime_start &&
      !realtime_end &&
      latest.last_updated && { last_updated: latest.last_updated }),
    ...(latest.units && !changes.includes('units') && { series_units: latest.units }),
    ...(latest.seasonal_adjustment &&
      !changes.includes('seasonal_adjustment') && {
        seasonal_adjustment: latest.seasonal_adjustment,
      }),
    ...(changes.length && { units_history: history(rows) }),
  };
}
