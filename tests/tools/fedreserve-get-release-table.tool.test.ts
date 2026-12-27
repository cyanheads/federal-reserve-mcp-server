/**
 * @fileoverview Hierarchy, precision and release membership through both MCP surfaces.
 * @module tests/tools/fedreserve-get-release-table.tool.test
 */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { describe, expect, it } from 'vitest';
import { fedreserveGetReleaseTableTool as tool } from '@/mcp-server/tools/definitions/fedreserve-get-release-table.tool.js';
import { useFredFixtures } from './fred-data-fixtures.js';

const table = { release_id: 53, element_id: 12914 };
const first = {
  release_id: 53,
  element_id: 12915,
  parent_id: 12914,
  type: 'series',
  name: 'GDP',
  series_id: 'A191RL1Q225SBEA',
  line: '1',
  level: '1',
};
describe(tool.name, () => {
  const { requests, reply } = useFredFixtures();
  it.each([
    ['2025-06-30', 'Q2 2025', '4.0'],
    ['2025-07-01', 'Q3 2025', '3.9'],
  ])(
    'walks repeated and nested-only elements in numeric line order on %s',
    async (observation_date, period, value) => {
      const grandchild = {
        ...first,
        element_id: 4,
        parent_id: 7,
        level: '3',
        line: null,
        observation_value: '.',
        observation_date: '.',
      };
      const second = {
        ...first,
        element_id: 7,
        parent_id: 12915,
        line: '2',
        level: '2',
        children: [grandchild],
      };
      const tenth = { ...first, element_id: 3, parent_id: 12915, line: '10', level: '2' };
      reply({
        ...table,
        name: 'Quarterly',
        elements: {
          12915: {
            ...first,
            children: [tenth, second],
            observation_value: value,
            observation_date: period,
          },
          7: second,
        },
      });
      const r = await runToolContract(tool, { ...table, observation_date });
      expect(requests[0]?.pathname).toBe('/v1/fred/release/tables');
      expect(requests[0]?.searchParams.get('include_observation_values')).toBe('true');
      expect(requests[0]?.searchParams.get('observation_date')).toBe(observation_date);
      expect(r.structuredContent).toMatchObject({
        ...table,
        name: 'Quarterly',
        elements: [
          { element_id: 12915, period, value },
          { element_id: 7 },
          { element_id: 4 },
          { element_id: 3 },
        ],
      });
      const result = tool.output.parse(r.structuredContent);
      expect(result.elements[2]).not.toHaveProperty('value');
      expect(result.elements[2]).not.toHaveProperty('period');
      expect(result.elements[2]).not.toHaveProperty('line');
      const text = JSON.stringify(r.content);
      for (const s of [
        period,
        value,
        'Quarterly',
        'A191RL1Q225SBEA',
        '      - series element_id=4',
        'line 10',
      ])
        expect(text).toContain(s);
    },
  );
  it('orders sections by ID and points to the next call', async () => {
    const section = { release_id: 53, level: '0', type: 'section', name: 'Prices' };
    reply({
      elements: [
        { ...section, element_id: 20 },
        { ...section, element_id: 3 },
      ],
    });
    const form: Record<string, string> = { observation_date: '', element_id: '' };
    const r = await runToolContract(tool, { release_id: 53, ...form });
    expect(requests[0]?.searchParams.has('observation_date')).toBe(false);
    expect(r.structuredContent).toMatchObject({
      elements: [{ element_id: 3 }, { element_id: 20 }],
      notice: expect.stringContaining('element_id'),
    });
    expect(JSON.stringify(r.content)).toContain('section element_id=3');
  });
  it('distinguishes a valid release with no tables', async () => {
    reply({ elements: [] });
    reply({ releases: [{ id: 101 }] });
    const r = await runToolContract(tool, { release_id: 101 });
    expect(r.structuredContent).toMatchObject({
      elements: [],
      notice: expect.stringContaining('fedreserve_get_release'),
    });
    expect(JSON.stringify(r.content)).toContain('fedreserve_get_release');
  });
  it.each([
    { elements: [] },
    { name: 'Leaf', elements: [] },
    { elements: [first] },
    { elements: [{ ...first, release_id: 10, children: [first] }] },
  ])('checks unknown, leaf and foreign rows against the release', async (body) => {
    reply({ ...table, release_id: '10', ...body });
    reply({ releases: [{ id: 10 }] });
    const r = await runToolContract(tool, { ...table, release_id: 10 });
    expect(requests[1]?.pathname).toBe('/v1/fred/release');
    expect(r.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.NotFound, data: { reason: 'table_not_found' } },
    });
    expect(JSON.stringify(r.content)).toContain('parent element_id');
  });
  it('routes explicit missing releases and propagates failed confirmations', async () => {
    reply({ elements: [] });
    reply({ error_code: 400, error_message: 'Bad Request.  The release does not exist.' }, 400);
    const r = await runToolContract(tool, { release_id: 9999 });
    expect(r.structuredContent).toMatchObject({ error: { data: { reason: 'release_not_found' } } });
    expect(JSON.stringify(r.content)).toContain('release_search');
    reply({ elements: [] });
    reply({}, 403);
    expect((await runToolContract(tool, table)).structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.RateLimited, data: { reason: 'upstream_blocked' } },
    });
  });
  it.each([{}, { elements: [{}] }, { elements: [{ ...first, parent_id: 12915 }] }])(
    'does not interpret malformed data as an empty release',
    async (body) => {
      reply({ ...table, ...body });
      expect((await runToolContract(tool, table)).structuredContent).toMatchObject({
        error: { code: JsonRpcErrorCode.SerializationError },
      });
    },
  );
  it('rejects impossible dates before opening a table', async () => {
    expect(
      (await runToolContract(tool, { ...table, observation_date: '2025-02-29' })).isError,
    ).toBe(true);
    expect(requests).toHaveLength(0);
  });
});
