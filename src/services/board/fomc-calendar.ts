/**
 * @fileoverview Board meeting calendar and annual historical panels.
 * @module services/board/fomc-calendar
 */
import { z } from '@cyanheads/mcp-ts-core';
import { boardPage, boardUrl, layoutError, words } from './board-page.js';

const calendar = boardUrl('/monetarypolicy/fomccalendars.htm');
const archive = boardUrl('/monetarypolicy/fomc_historical_year.htm');

/** Supported document families, including historical minutes of actions. */
export const documentType = z.enum(['statement', 'minutes', 'implementation_note']);

/** Only published links are evidence. Unlisted fields are unknown. */
export const meetingSchema = z
  .object({
    start_date: z.string().describe('First day (YYYY-MM-DD).'),
    end_date: z.string().describe('Last day (YYYY-MM-DD).'),
    kind: z
      .enum(['regular', 'unscheduled', 'conference_call', 'notation_vote', 'cancelled'])
      .describe('Type of meeting or action.'),
    projections: z
      .boolean()
      .optional()
      .describe('Association with a Summary of Economic Projections, when known.'),
    tentative: z
      .boolean()
      .optional()
      .describe('Subject to confirmation by the preceding meeting, when known.'),
    minutes_release_date: z
      .string()
      .optional()
      .describe('Published date for the minutes, if listed.'),
    minutes_reference: z
      .string()
      .optional()
      .describe('Board reference to minutes shared with another meeting.'),
    documents: z
      .array(
        z
          .object({
            type: documentType.describe('Document family.'),
            title: z.string().describe('Board link label.'),
            url: z.string().describe('Board HTML or PDF link.'),
          })
          .describe('One published document link.'),
      )
      .describe(
        'Published links only. An unlisted implementation note may be linked from the statement.',
      ),
  })
  .describe('Board meeting or intermeeting action.');
type Meeting = z.infer<typeof meetingSchema>;

const months = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
const isoDate = z.iso.date();
function iso(year: number, month: string, day: string) {
  const n = months.indexOf(month.slice(0, 3).toLowerCase()) + 1;
  const value = [year, String(n).padStart(2, '0'), day.padStart(2, '0')].join('-');
  if (!isoDate.safeParse(value).success) throw layoutError('date');
  return value;
}

/** Printed Board date, never the file name or site's last modification. */
export function publishedDate(text: string) {
  const match = /\b([a-z]{3,9}) (\d{1,2}), (\d{4})\b/i.exec(text);
  return match?.[1] && match[2] ? iso(Number(match[3]), match[1], match[2]) : undefined;
}

function dates(label: string, year: number) {
  const match =
    /^([A-Za-z]+)(?:\/([A-Za-z]+))? (\d{1,2})(?: *[-–/] *(?:([A-Za-z]+) )?(\d{1,2}))?$/.exec(label);
  if (!match?.[1] || !match[3]) throw layoutError('meeting date');
  const [, month, next, start, other, end] = match;
  const start_date = iso(year, month, start);
  const end_date = iso(year, other ?? next ?? month, end ?? start);
  if (start_date > end_date) throw layoutError('meeting range');
  return { start_date, end_date };
}

function materials(panel: Element, kind: Meeting['kind'], source: string) {
  const documents: Meeting['documents'] = [];
  let minutes_release_date: string | undefined;
  for (const link of panel.querySelectorAll('a[href]')) {
    const href = link.getAttribute('href');
    if (!href) continue;
    const label = words(link.textContent);
    const group = words(link.parentElement?.textContent ?? '');
    const minutes = /^(?:Historical )?Minutes\b/i.test(label) || /^Minutes\b/i.test(group);
    const note = /^Implementation Note\b/i.test(label);
    const statement =
      label === 'Statement' ||
      /^Statement:/.test(group) ||
      (kind === 'notation_vote' && /^(Statement|Press Release)/.test(label));
    if (!minutes && !note && !statement) continue;
    const type = minutes ? 'minutes' : note ? 'implementation_note' : 'statement';
    const title = /^(?:HTML|(?:[\d.]+ [KM]B )?PDF)$/i.test(label)
      ? minutes
        ? 'Minutes'
        : 'Statement'
      : label;
    documents.push({ type, title, url: boardUrl(href, source) });
    if (minutes && group.includes('Released')) minutes_release_date = publishedDate(group);
  }
  return { documents, ...(minutes_release_date && { minutes_release_date }) };
}

function kindOf(label: string): Meeting['kind'] {
  if (/cancelled/i.test(label)) return 'cancelled';
  if (/notation vote/i.test(label)) return 'notation_vote';
  if (/conference call/i.test(label)) return 'conference_call';
  if (/unscheduled/i.test(label)) return 'unscheduled';
  return 'regular';
}

function historical(page: Document, year: number, source: string) {
  const meetings: Meeting[] = [];
  const shared = new Map<Meeting, string>();
  for (const title of page.querySelectorAll('.panel h5')) {
    const heading = words(title.textContent);
    const panel = title.closest('.panel');
    const label = heading.match(
      /^(.+?) (?:\((?:cancelled|notation vote|unscheduled)\) ?)?(?:Meeting|Conference Calls?)? *- (\d{4})$/,
    );
    if (!label?.[1] || Number(label[2]) !== year || !panel) throw layoutError('historical meeting');
    const kind = kindOf(heading);
    const body = words(panel.textContent);
    const reference = body.match(
      /See (?:end of minutes of )?([A-Za-z]+ \d{1,2}(?:[-/]\d{1,2})?)(?:, \d{4})? (?:meeting|minutes)/i,
    );
    const docs = materials(panel, kind, source);
    // The 1987 archive groups several separate conference calls in one panel.
    const dateLabel = label[1];
    const labels = dateLabel.includes(',')
      ? dateLabel.match(/\d+/g)?.map((day) => `${dateLabel.split(' ')[0]} ${day}`)
      : [dateLabel];
    if (!labels) throw layoutError('conference call dates');
    for (const when of labels) {
      const meeting: Meeting = {
        ...dates(when, year),
        kind,
        ...docs,
        ...(/Individual Projections|Summary of Economic Projections/i.test(body) && {
          projections: true,
        }),
      };
      if (reference?.[1]) {
        meeting.minutes_reference = reference[0];
        shared.set(meeting, dates(reference[1], year).end_date);
      }
      meetings.push(meeting);
    }
  }
  if (!meetings.length) throw layoutError('historical calendar');
  for (const [meeting, end] of shared) {
    const target = meetings.find((m) => m.end_date === end);
    if (!target) continue;
    meeting.documents = [
      ...meeting.documents,
      ...target.documents.filter((d) => d.type === 'minutes'),
    ];
    if (target.minutes_release_date) meeting.minutes_release_date = target.minutes_release_date;
  }
  return meetings;
}

function current(page: Document, today: string) {
  const meetings: Meeting[] = [];
  for (const row of page.querySelectorAll('.fomc-meeting')) {
    const heading = words(row.closest('.panel')?.querySelector('h4')?.textContent ?? '');
    const year = heading.match(/^(\d{4}) FOMC Meetings/);
    const month = words(row.querySelector('.fomc-meeting__month')?.textContent ?? '');
    const days = words(row.querySelector('.fomc-meeting__date')?.textContent ?? '');
    if (!year || !month || !days) throw layoutError('calendar row');
    const kind = kindOf(days);
    const range = dates(
      month +
        ' ' +
        days.replace(/\*| \((?:notation vote|unscheduled|conference call|cancelled)\)/gi, ''),
      Number(year[1]),
    );
    meetings.push({
      ...range,
      kind,
      ...(kind === 'regular' && { projections: days.includes('*') }),
      ...materials(row, kind, calendar),
    });
  }
  if (!meetings.length) throw layoutError('calendar');
  for (const paragraph of page.querySelectorAll('p')) {
    const text = words(paragraph.textContent);
    if (!/meeting is scheduled for/i.test(text)) continue;
    const note = text.match(/scheduled for ([a-z]+ \d{1,2}[-–]\d{1,2}), (\d{4})/i);
    if (!note?.[1]) throw layoutError('calendar note');
    const range = dates(note[1], Number(note[2]));
    if (!meetings.some((m) => m.start_date === range.start_date))
      meetings.push({ ...range, kind: 'regular', documents: [] });
  }
  meetings.sort((a, b) => a.start_date.localeCompare(b.start_date));
  let preceding: string | undefined;
  for (const meeting of meetings) {
    if (meeting.kind !== 'regular') continue;
    if (meeting.end_date < today) meeting.tentative = false;
    else if (preceding && preceding >= today) meeting.tentative = true;
    // A prior date alone does not establish that confirmation actually occurred.
    preceding = meeting.end_date;
  }
  return meetings;
}

/** Resolve live coverage before looking up an archive year. */
export async function fomcCalendar(year: number | undefined, today: string, signal: AbortSignal) {
  const list = current(await boardPage(calendar, signal), today);
  if (year === undefined) return { source_url: calendar, meetings: list };
  const meetings = list.filter((m) => m.start_date.startsWith(`${String(year)}-`));
  if (meetings.length || year > Number(list[0]?.start_date.slice(0, 4)))
    return { source_url: calendar, meetings };
  const index = await boardPage(archive, signal);
  const links = index.querySelectorAll('a[href*="fomchistorical"]');
  if (!links.length) throw layoutError('archive index');
  const href = Array.from(links)
    .find((a) => words(a.textContent) === String(year))
    ?.getAttribute('href');
  if (!href) return { source_url: archive, meetings: [] };
  const source_url = boardUrl(href, archive);
  return {
    source_url,
    meetings: historical(await boardPage(source_url, signal), year, source_url),
  };
}
