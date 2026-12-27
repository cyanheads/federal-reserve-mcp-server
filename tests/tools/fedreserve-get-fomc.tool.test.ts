/**
 * @fileoverview Board calendar and document layouts across publication eras.
 * @module tests/tools/fedreserve-get-fomc.tool.test
 */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fedreserveGetFomcTool as tool } from '@/mcp-server/tools/definitions/fedreserve-get-fomc.tool.js';

const origin = 'https://www.federalreserve.gov';
const current = '/monetarypolicy/fomccalendars.htm';
const index = '/monetarypolicy/fomc_historical_year.htm';
const pages = new Map<string, string>();
const requests: string[] = [];
function annual(year: number, html: string) {
  const path = `/monetarypolicy/fomchistorical${year}.htm`;
  pages.set(index, `<a href="${path}">${year}</a>`);
  pages.set(path, html);
}
function row(month: string, days: string, links = '') {
  return `<div class="row fomc-meeting"><div class="fomc-meeting__month"><strong>${month}</strong></div><div class="fomc-meeting__date">${days}</div>${links}</div>`;
}
const minutes = { meeting_date: 'latest', document: 'minutes' };
const statement =
  '<div id="article"><div class="heading"><p class="article__time">March 03, 2020</p><h3>Federal Reserve issues FOMC statement</h3><div class="share">Share</div></div><p>Economic activity expanded.</p><a href="/newsevents/note.htm">Implementation Note issued March 3, 2020</a></div>';
const calendar =
  '<div class="panel"><h4>2026 FOMC Meetings</h4>' +
  row('June', '16-17*') +
  row(
    'October',
    '27-28',
    '<div>Minutes:<a href="/monetarypolicy/minutes.pdf">PDF</a> | <a href="/monetarypolicy/minutes.htm">HTML</a> (Released November 18, 2026)</div>',
  ) +
  row(
    'December',
    '8-9*',
    '<div>Statement:<a href="/newsevents/s.htm">HTML</a><a href="/newsevents/note.htm">Implementation Note</a></div>',
  ) +
  '</div><div class="panel"><h4>2027 FOMC Meetings</h4>' +
  row('January', '26-27') +
  row('Apr/May', '30-1') +
  '</div><p>Note: A two-day meeting is scheduled for January 25-26, 2028.</p>';

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-27T18:00:00Z'));
  requests.length = 0;
  pages.clear();
  pages.set(current, calendar);
  pages.set(
    '/monetarypolicy/minutes.htm',
    '<div id="article"><h3>Minutes of the Federal Open Market Committee</h3><p><strong>October 27–28, 2026</strong><br>A joint meeting.</p><p><strong>Committee Policy Actions</strong><br>Approved.</p><p><strong>Voting for this action:</strong> members</p><p><strong>Voting against this action:</strong> none</p><p><strong>Attendance</strong><br>Participants</p><p><strong>Joshua Gallin</strong><br><strong>Secretary</strong></p></div><footer>Contacts</footer>',
  );
  pages.set('/newsevents/s.htm', statement.replaceAll('March 03, 2020', 'December 09, 2026'));
  pages.set(
    '/newsevents/note.htm',
    '<div class="row"><div><p class="article__time">March 03, 2020</p><h3>Implementation Note issued March 3, 2020</h3></div></div><div class="row"><ul><li>Open market operations<ul><li>Reserve balances</li></ul></li></ul></div><div>Last update</div>',
  );
  vi.stubGlobal(
    'fetch',
    vi.fn((path: string, init: RequestInit) => {
      expect(init.redirect).toBe('manual');
      expect(init.signal).toBeInstanceOf(AbortSignal);
      const url = new URL(path);
      expect(url.origin).toBe(origin);
      expect(url.search).toBe('');
      requests.push(url.pathname);
      const body = pages.get(url.pathname);
      return Promise.resolve(
        body
          ? new Response(`<html><head></head><body>${body}</body></html>`)
          : new Response(null, { status: 404 }),
      );
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function read(input: Record<string, unknown>) {
  const result = await runToolContract(tool, input);
  expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
  const data = tool.output.parse(result.structuredContent);
  const text = result.content
    .flatMap((block) => (block.type === 'text' ? [block.text] : []))
    .join('\n');
  expect(text).toContain(data.source_url);
  expect(text).toContain('Board of Governors');
  if (data.document) {
    expect(text).toContain(data.document.url);
    if (data.document.markdown) expect(text).toContain(data.document.markdown);
  }
  return { ...data, text };
}

async function fails(input: Record<string, unknown>, reason: string) {
  const result = await runToolContract(tool, input);
  expect(result.isError).toBe(true);
  expect(result.structuredContent).toMatchObject({ error: { data: { reason } } });
  expect(JSON.stringify(result.content)).toContain(reason);
}

it('includes two recent meetings, upcoming panels and the partial year in the note', async () => {
  const { meetings, text } = await read({});
  expect(meetings?.map((m) => m.start_date)).toEqual([
    '2026-10-27',
    '2026-12-08',
    '2027-01-26',
    '2027-04-30',
    '2028-01-25',
  ]);
  expect(meetings?.[1]).toMatchObject({ projections: true, tentative: false });
  expect(meetings?.[3]).toMatchObject({ end_date: '2027-05-01', tentative: true });
  expect(text).toContain('2028-01-26');
  expect((await read({ year: 2028 })).meetings).toHaveLength(1);
  expect(requests).toEqual([current, current]);
});

it('selects latest by document, outlines true headings and keeps votes in the selected section', async () => {
  const outline = await read(minutes);
  expect(outline.document).toMatchObject({
    sections: ['Committee Policy Actions', 'Attendance'],
    release_date: '2026-11-18',
  });
  expect(outline.text).toContain('Committee Policy Actions');
  expect(outline.document).not.toHaveProperty('markdown');
  const section = await read({
    ...minutes,
    meeting_date: '2026-10-27',
    section: ' committee   policy actions ',
  });
  expect(section.text).toContain('Voting against this action: none');
  expect(section.text).not.toContain('Attendance');
  const full = await read({ ...minutes, meeting_date: '2026-10-28', full: true });
  expect(full.text).toContain('Joshua Gallin');
  expect(full.text).not.toContain('Contacts');
  const latest = await read({ ...minutes, document: 'statement' });
  expect(latest.document?.release_date).toBe('2026-12-09');
  expect(latest.text).toContain('Economic activity');
  expect(latest.text).not.toContain('Share');
});

it('follows a note linked from the next-day statement and references shared minutes', async () => {
  annual(
    2020,
    '<div class="panel"><h5>March 2 (unscheduled) Meeting - 2020</h5><p><a href="/newsevents/march.htm">Statement</a> (Released March 3, 2020)</p><p>Minutes: <em>See end of minutes of March 15 meeting</em></p></div><div class="panel"><h5>March 15 (unscheduled) Meeting - 2020</h5><p>Minutes (Released April 08, 2020):<a href="/monetarypolicy/minutes.htm">HTML</a></p></div><div class="panel"><h5>March 17-18 (cancelled) Meeting - 2020</h5></div><div class="panel"><h5>March 19 (notation vote) - 2020</h5></div>',
  );
  pages.set('/newsevents/march.htm', statement);
  const note = await read({ document: 'implementation_note', meeting_date: '2020-03-02' });
  expect(note.meeting).toMatchObject({
    start_date: '2020-03-02',
    kind: 'unscheduled',
    minutes_release_date: '2020-04-08',
  });
  expect(note.document?.release_date).toBe('2020-03-03');
  expect(note.text).toContain('Reserve balances');
  expect(note.text).not.toContain('Last update');
  expect((await read({ year: 2020 })).meetings?.map((m) => m.kind)).toEqual([
    'unscheduled',
    'unscheduled',
    'cancelled',
    'notation_vote',
  ]);
});

it('keeps separated calls separate and returns PDF-only minutes without requesting the PDF', async () => {
  annual(
    1992,
    '<div class="panel"><h5>June 30-July 1 Meeting - 1992</h5><p><a href="/monetarypolicy/files/fomcmoa19920701.pdf">Minutes of Actions (840 KB PDF)</a></p></div>',
  );
  const pdf = await read({ ...minutes, meeting_date: '1992-07-01' });
  expect(pdf.meeting?.start_date).toBe('1992-06-30');
  expect(pdf.document?.text_available).toBe(false);
  expect(pdf.text).toContain('Text available: false');
  expect(requests).toHaveLength(3);
  annual(
    1987,
    '<div class="panel"><h5>October 21, 22, 23, 26, 27, 28, 29, and 30 Conference Calls - 1987</h5></div>',
  );
  expect((await read({ year: 1987 })).meetings?.map((m) => m.start_date)).toEqual(
    [21, 22, 23, 26, 27, 28, 29, 30].map((d) => `1987-10-${d}`),
  );
});

it('associates one set of referenced minutes with each call in a shared panel', async () => {
  annual(
    1987,
    '<div class="panel"><h5>October 21, 22, and 23 Conference Calls - 1987</h5><p>See November 3 meeting</p></div><div class="panel"><h5>November 3 Meeting - 1987</h5><p><a href="/monetarypolicy/files/fomcmoa19871103.pdf">Minutes of Actions (840 KB PDF)</a></p></div>',
  );
  const { meetings } = await read({ year: 1987 });
  expect(meetings?.map((m) => m.documents.map((d) => d.type))).toEqual([
    ['minutes'],
    ['minutes'],
    ['minutes'],
    ['minutes'],
  ]);
});

it.each([1993, 2000])(
  'round-trips headingless %i minutes through continuation and full text',
  async (year) => {
    annual(
      year,
      `<div class="panel"><div class="panel-heading"><h5>February 2-3 Meeting - ${year}</h5></div><p><a href="/fomc/minutes/old.htm">Minutes</a> (Released March 26, ${year})</p></div>`,
    );
    const middle = `<p>${'A Committee member. '.repeat(470)}</p>`.repeat(3);
    const end = '<p>The meeting adjourned.</p>';
    const body =
      year === 1993
        ? `<div id="content"><h1>Minutes of the Federal Open Market Committee</h1>${middle}${end}<div id="footer">Home</div></div>`
        : `<table><tr><td>Present:</td></tr></table><table><tr><td>${middle}${end}</td></tr></table><hr>Last update`;
    pages.set(
      '/fomc/minutes/old.htm',
      `<title>FRB: FOMC Minutes - February 2-3, ${year}</title>${body}`,
    );
    const args = { ...minutes, meeting_date: `${year}-02-02` };
    const first = (await read(args)).document;
    expect(first?.next_offset).toBeGreaterThan(0);
    const second = (await read({ ...args, offset: first?.next_offset })).document;
    expect(second?.next_offset).toBeGreaterThan(10000);
    const last = (await read({ ...args, offset: second?.next_offset })).document;
    expect(last?.next_offset).toBeUndefined();
    expect(last?.markdown).toMatch(/The meeting adjourned\.$/);
    expect([first?.markdown, second?.markdown, last?.markdown].join('')).toBe(
      (await read({ ...args, full: true })).document?.markdown,
    );
    await fails({ ...args, offset: first?.total_length }, 'invalid_selection');
  },
);

it('keeps table headers and footnote numbers out of section names', async () => {
  pages.set(
    '/monetarypolicy/minutes.htm',
    '<div id="article"><h3>Minutes of the Federal Open Market Committee</h3><p><strong>Annual Organizational Matters<a href="#fn5"><sup>5</sup></a></strong><br>Business</p><table><tr><th><strong>Foreign bank</strong></th></tr></table><p><strong>Committee Policy Action</strong><a name="f2">&nbsp;</a><br>Decision</p></div>',
  );
  expect((await read(minutes)).document?.sections).toEqual([
    'Annual Organizational Matters',
    'Committee Policy Action',
  ]);
  const section = await read({ ...minutes, section: 'Annual Organizational Matters' });
  expect(section.text).toContain('Foreign bank');
  expect(section.text).toContain('#fn5');
  expect(section.text).not.toContain('Decision');
});

it('starts at an archive fragment and fails closed when the anchor disappears', async () => {
  annual(
    1994,
    '<div class="panel"><h5>April 18 Conference Call - 1994</h5><p><a href="/fomc/min.htm#phone">Minutes</a></p></div>',
  );
  const args = { ...minutes, meeting_date: '1994-04-18' };
  pages.set(
    '/fomc/min.htm',
    '<title>FRB: FOMC Minutes--March 22, 1994</title><div id="content">Earlier discussion<p><a Name="phone"></a>At a telephone conference on April 18</p></div>',
  );
  const call = await read(args);
  expect(call.meeting?.kind).toBe('conference_call');
  expect(call.document?.markdown).toBe('At a telephone conference on April 18');
  pages.set(
    '/fomc/min.htm',
    '<title>FRB: FOMC Minutes--March 22, 1994</title><div id="content">Other content</div>',
  );
  await fails(args, 'board_layout');
});

it('separates absent documents, unknown meetings, invalid options, layout changes and outages', async () => {
  await fails({ year: 2026, ...minutes }, 'invalid_selection');
  await fails({ ...minutes, section: 'Attendance', full: true }, 'invalid_selection');
  await fails({ meeting_date: 'latest' }, 'invalid_selection');
  expect(requests).toHaveLength(0);
  await fails({ ...minutes, section: 'Made up' }, 'section_not_found');
  await fails({ ...minutes, meeting_date: '2026-12-08' }, 'document_not_found');
  await fails({ year: 2029 }, 'meeting_not_found');
  pages.set('/monetarypolicy/minutes.htm', '<div id="article">Moved</div>');
  await fails(minutes, 'board_layout');
  pages.set(current, '<h4>Changed</h4>');
  await fails({}, 'board_layout');
  pages.delete(current);
  expect((await runToolContract(tool, {})).structuredContent).toMatchObject({
    error: { code: JsonRpcErrorCode.ServiceUnavailable },
  });
});

// The retry consumes the entire wait named by the absolute HTTP date.
it.each([
  ['2', 2],
  ['Sun, 27 Dec 2026 18:00:03 GMT', 0],
  ['unknown', undefined],
] as const)(
  'reports only numeric retry guidance for a Board response (%s)',
  async (header, seconds) => {
    vi.mocked(fetch).mockImplementation(
      async () => new Response(null, { status: 503, headers: { 'Retry-After': header } }),
    );
    const pending = runToolContract(tool, {});
    await vi.advanceTimersByTimeAsync(5000);
    const result = await pending;
    expect(result.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.ServiceUnavailable },
    });
    if (seconds === undefined)
      expect(result.structuredContent).not.toHaveProperty('error.data.retryAfter');
    else expect(result.structuredContent).toHaveProperty('error.data.retryAfter', seconds);
    expect(fetch).toHaveBeenCalledTimes(2);
  },
);

it('retries a transient HTTP status and upgrades Board redirects to HTTPS', async () => {
  vi.mocked(fetch)
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(
      Response.redirect('http://www.federalreserve.gov/monetarypolicy/fomccalendars.htm'),
    );
  const pending = read({ year: 2027 });
  await vi.advanceTimersByTimeAsync(4000);
  expect((await pending).meetings).toHaveLength(2);
  expect(fetch).toHaveBeenCalledTimes(3);
});

it('honors cancellation and rejects a redirect away from the Board', async () => {
  const controller = new AbortController();
  controller.abort();
  const ctx = createMockContext({ errors: tool.errors, signal: controller.signal });
  await expect(tool.handler({}, ctx)).rejects.toThrow();
  expect(requests).toHaveLength(0);
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(Response.redirect('https://example.org/'))),
  );
  await fails({}, 'board_layout');
  expect(fetch).toHaveBeenCalledTimes(1);
});
