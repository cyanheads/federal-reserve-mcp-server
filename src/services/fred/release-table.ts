/**
 * @fileoverview Parse FRED release tables and reconcile the flat map with its nested copies.
 * @module services/fred/release-table
 */

import { type Context, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode, McpError, serializationError } from '@cyanheads/mcp-ts-core/errors';
import { getFredApiService } from './fred-service.js';

const id = z.int().positive();
const optionalField = z
  .string()
  .nullish()
  .transform((value) => (value && value !== '.' ? value : undefined));
const envelope = z.object({
  name: optionalField,
  element_id: id.optional(),
  elements: z.union([z.record(z.string(), z.unknown()), z.array(z.unknown())]),
});
const row = z.object({
  element_id: id,
  release_id: id,
  parent_id: id.nullish(),
  name: z.string().min(1),
  type: z.string().min(1),
  level: z
    .union([z.int(), z.string().regex(/^\d+$/).transform(Number)])
    .pipe(z.int().nonnegative()),
  line: optionalField,
  series_id: optionalField,
  observation_value: optionalField,
  observation_date: optionalField,
  children: z.array(z.unknown()).optional(),
});
type Row = z.infer<typeof row>;

function order(a: Row, b: Row) {
  const left = Number(a.line);
  const right = Number(b.line);
  return (
    (Number.isFinite(left) ? left : Infinity) - (Number.isFinite(right) ? right : Infinity) ||
    a.element_id - b.element_id
  );
}

function flatten(rows: Map<number, Row>, root: number | undefined) {
  const branches = Map.groupBy(rows.values(), (row) => row.parent_id ?? undefined);
  const pending = (branches.get(root) ?? []).sort(order).reverse();
  const elements = [];
  for (let current = pending.pop(); current; current = pending.pop()) {
    const {
      element_id,
      name,
      type,
      level,
      line,
      series_id,
      observation_value: value,
      observation_date: period,
    } = current;
    if (level > rows.size || element_id === root)
      throw serializationError('FRED returned an inconsistent table hierarchy.');
    elements.push({
      element_id,
      name,
      type,
      level,
      ...(line && { line }),
      ...(series_id && { series_id }),
      ...(value && { value }),
      ...(period && { period }),
    });
    const children = branches.get(element_id);
    if (children) for (const child of children.sort(order).reverse()) pending.push(child);
  }
  if (elements.length !== rows.size)
    throw serializationError('FRED returned disconnected table elements.');
  return elements;
}

/** Confirm empty or foreign tables independently. FRED echoes release_id even for another release's element. */
export async function readReleaseTable(
  input: {
    release_id: number;
    element_id?: number | undefined;
    observation_date?: string | undefined;
  },
  ctx: Context,
) {
  const { release_id, element_id, observation_date } = input;
  const fred = getFredApiService();
  const response = envelope.safeParse(
    await fred.readData(
      'release/tables',
      {
        release_id: String(release_id),
        include_observation_values: 'true',
        ...(element_id && { element_id: String(element_id) }),
        ...(observation_date && { observation_date }),
      },
      ctx,
    ),
  );
  if (!response.success) throw serializationError('FRED returned an invalid release table.');
  const rows = new Map<number, Row>();
  const pending = Object.values(response.data.elements);
  let mismatch = response.data.element_id !== element_id;
  while (pending.length) {
    ctx.signal.throwIfAborted();
    const parsed = row.safeParse(pending.pop());
    if (!parsed.success) throw serializationError('FRED returned an invalid table row.');
    const item = parsed.data;
    mismatch ||= item.release_id !== release_id;
    rows.set(item.element_id, item);
    if (item.children) for (const child of item.children) pending.push(child);
  }
  if (!rows.size || mismatch) {
    const check = z
      .object({ releases: z.array(z.object({ id })) })
      .safeParse(await fred.getRelease(release_id, ctx));
    if (!check.success || !check.data.releases.some((release) => release.id === release_id))
      throw serializationError('FRED could not confirm the requested release.');
    if (element_id || mismatch)
      throw new McpError(
        JsonRpcErrorCode.NotFound,
        'FRED could not verify a table with children for this release and element.',
        { reason: 'table_not_found' },
      );
  }
  const name = response.data.name;
  return {
    release_id,
    ...(element_id && { element_id }),
    ...(name && { name }),
    elements: flatten(rows, element_id),
  };
}
