/**
 * @fileoverview Secondary rejection of a FRED-confirmed ID must preserve primary records.
 * @module tests/tools/verified-id-lookups.test
 */
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { describe, expect, it } from 'vitest';
import { fedreserveGetReleaseTool } from '@/mcp-server/tools/definitions/fedreserve-get-release.tool.js';
import { fedreserveGetSeriesTool } from '@/mcp-server/tools/definitions/fedreserve-get-series.tool.js';
import { useFredFixtures } from './fred-data-fixtures.js';

describe('FRED-confirmed IDs', () => {
  const { reply, requests } = useFredFixtures();

  it.each([400, 422])('keeps the release and schedule after sources return %i', async (status) => {
    reply({ releases: [{ id: 53, name: 'GDP' }] });
    reply({ count: 0, seriess: [] });
    reply({ release_dates: [{ date: '9999-12-31' }] });
    reply({}, status);
    const result = await runToolContract(fedreserveGetReleaseTool, { release_id: 53 });
    expect(requests.at(-1)?.pathname).toBe('/v1/fred/release/sources');
    expect(result.structuredContent).toMatchObject({
      release: { id: 53, sources_unavailable: true },
      scheduled_dates: ['9999-12-31'],
    });
    expect(JSON.stringify(result.content)).toContain('Sources:** unavailable');
  });

  it.each([400, 422])('isolates a category HTTP %i to its own series', async (status) => {
    reply({ seriess: [{ id: 'A' }] });
    reply({ seriess: [{ id: 'B' }] });
    reply({ categories: [{ id: 115, name: 'Rates' }] });
    reply({}, status);
    const result = await runToolContract(fedreserveGetSeriesTool, {
      series_ids: 'A,B',
      include_categories: true,
    });
    expect(requests.at(-1)?.pathname).toBe('/v1/fred/series/categories');
    expect(result.structuredContent).toMatchObject({
      series: [{ id: 'A', categories: [{ id: 115 }] }, { id: 'B' }],
      notice: 'Categories unavailable for B.',
    });
    expect(JSON.stringify(result.content)).toContain('Categories unavailable for B.');
  });
});
