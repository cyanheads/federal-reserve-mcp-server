/**
 * @fileoverview Shared optional calendar-date input schema for FRED tools.
 * @module mcp-server/tools/optional-iso-date
 */

import { z } from '@cyanheads/mcp-ts-core';

/**
 * Optional YYYY-MM-DD calendar date; form clients may send an unset date as `""`.
 * Only exact `""` normalizes to `undefined`; whitespace-only and invalid dates fail.
 */
export const OptionalIsoDateSchema = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z.iso
    .date({
      error: (issue) =>
        `Must be a valid calendar date in YYYY-MM-DD format; received ${String(issue.input)}.`,
    })
    .optional(),
);
