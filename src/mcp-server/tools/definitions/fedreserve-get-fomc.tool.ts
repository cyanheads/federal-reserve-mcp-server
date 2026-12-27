/**
 * @fileoverview Board FOMC meetings and published materials.
 * @module mcp-server/tools/definitions/fedreserve-get-fomc
 */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline, markdownLink, withRetry } from '@cyanheads/mcp-ts-core/utils';
import { documentType, fomcCalendar, meetingSchema } from '@/services/board/fomc-calendar.js';
import { fomcDocument } from '@/services/board/fomc-document.js';

const source = 'Board of Governors of the Federal Reserve System';
const pageLength = 10000;
const output = z.object({
  source: z.string().describe('Publisher.'),
  source_url: z.string().describe('Board calendar or historical year page.'),
  meetings: z
    .array(meetingSchema)
    .optional()
    .describe('Published meeting dates in the requested window, including partial years.'),
  meeting: meetingSchema.optional().describe('Meeting associated with the requested document.'),
  document: z
    .object({
      type: documentType.describe('Requested material.'),
      title: z.string().describe('Published title or PDF link label.'),
      url: z.string().describe('Board source document.'),
      release_date: z
        .string()
        .optional()
        .describe('Published release date (YYYY-MM-DD), if given.'),
      text_available: z.boolean().describe('False for PDF-only materials.'),
      sections: z.array(z.string()).optional().describe('Minutes headings accepted by section.'),
      markdown: z
        .string()
        .optional()
        .describe('Full document, requested section, or page of headingless minutes.'),
      offset: z.number().optional().describe('Start of the returned page in UTF-16 code units.'),
      next_offset: z
        .number()
        .optional()
        .describe('Pass as offset for the next page. Omitted at the end.'),
      total_length: z
        .number()
        .optional()
        .describe('Length of the complete paged text in UTF-16 code units.'),
    })
    .optional()
    .describe('One Board document or its minutes outline.'),
});

function displayMeeting(m: z.infer<typeof meetingSchema>) {
  const details = [`${m.start_date} to ${m.end_date}`, m.kind];
  if (m.projections !== undefined) details.push(`projections ${m.projections}`);
  if (m.tentative !== undefined) details.push(`tentative ${m.tentative}`);
  if (m.minutes_release_date) details.push(`minutes released ${m.minutes_release_date}`);
  if (m.minutes_reference) details.push(escapeMarkdownInline(m.minutes_reference));
  for (const d of m.documents) details.push(`${d.type} ${markdownLink(d.title, d.url)}`);
  return `- ${details.join(' · ')}`;
}

/** Board dates and documents, independent of the daily FRED release calendar. */
export const fedreserveGetFomcTool = tool('fedreserve_get_fomc', {
  title: 'Get FOMC Meetings and Documents',
  description:
    'List the last two FOMC meetings and upcoming dates, or all Board entries for a year from 1936. For a document, send meeting_date and document together. Minutes return section names by default. Request a section or full text, or continue headingless minutes with next_offset. Published links and dates can be incomplete, especially in the archives.',
  annotations: { readOnlyHint: true, openWorldHint: true },
  input: z.object({
    year: z
      .number()
      .int()
      .min(1936)
      .max(9999)
      .optional()
      .describe('Calendar year to list, without meeting_date or document.'),
    meeting_date: z
      .union([
        z.iso.date().describe('Meeting day.'),
        z.literal('latest').describe('Newest linked document.'),
      ])
      .optional()
      .describe('Any meeting day (YYYY-MM-DD) or latest meeting with the requested document.'),
    document: documentType.optional().describe('Document to read for meeting_date.'),
    section: z.string().trim().min(1).optional().describe('One heading from a minutes outline.'),
    full: z.boolean().optional().describe('Return complete minutes instead of an outline or page.'),
    offset: z
      .number()
      .int()
      .nonnegative()
      .optional()
      .describe('Use the prior next_offset to continue headingless minutes.'),
  }),
  output,
  errors: [
    {
      reason: 'invalid_selection',
      code: JsonRpcErrorCode.ValidationError,
      when: 'Conflicting or incomplete calendar or document options.',
      recovery:
        'Send year alone or pair meeting_date with document. For minutes choose at most one of section, full: true or offset.',
    },
    {
      reason: 'meeting_not_found',
      code: JsonRpcErrorCode.NotFound,
      when: 'No published meeting matches the year or day.',
      recovery: 'List the calendar without arguments or supply a published year from 1936.',
    },
    {
      reason: 'document_not_found',
      code: JsonRpcErrorCode.NotFound,
      when: 'No link for the requested document is listed.',
      recovery: 'List the year to check published links, or request meeting_date latest.',
    },
    {
      reason: 'section_not_found',
      code: JsonRpcErrorCode.NotFound,
      when: 'No minutes heading matches the requested section.',
      recovery: 'Request minutes without section for the outline or set full to true.',
    },
    {
      reason: 'board_layout',
      code: JsonRpcErrorCode.SerializationError,
      thrownBy: 'service',
      when: 'A Board page or link could not be interpreted.',
      recovery:
        'Check the Board calendar at https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm.',
    },
  ],
  handler({ year, meeting_date, document, section, full, offset }, ctx) {
    const options = Number(!!full) + Number(!!section) + Number(offset !== undefined);
    if (
      (meeting_date === undefined) !== (document === undefined) ||
      (year !== undefined && meeting_date) ||
      options > 1 ||
      (options && document !== 'minutes')
    ) {
      throw ctx.fail(
        'invalid_selection',
        'Choose a calendar or one document and a single reading mode.',
      );
    }
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York' }).format(
      new Date(),
    );
    const date = meeting_date === 'latest' ? undefined : meeting_date;
    return withRetry(
      async ({ signal }) => {
        const { meetings, source_url } = await fomcCalendar(
          date ? Number(date.slice(0, 4)) : year,
          today,
          signal,
        );
        const meta = { source, source_url };
        if (!meetings.length)
          throw ctx.fail('meeting_not_found', 'The Board does not list that year.');
        if (!document) {
          const past = meetings.filter(
            (m) => m.end_date < today && m.kind !== 'cancelled' && m.kind !== 'notation_vote',
          );
          return {
            ...meta,
            meetings: year
              ? meetings
              : [...past.slice(-2), ...meetings.filter((m) => m.end_date >= today)],
          };
        }
        const candidates = date
          ? meetings.filter((m) => m.start_date <= date && date <= m.end_date)
          : meetings.filter((m) => m.end_date <= today).reverse();
        if (!candidates.length)
          throw ctx.fail('meeting_not_found', 'No meeting is listed for that date.');
        for (const meeting of candidates) {
          const read = await fomcDocument(meeting, document, signal);
          if (!read) continue;
          const base = { ...meta, meeting };
          const { info, text, names } = read;
          if (!text) {
            if (section || offset !== undefined)
              throw ctx.fail(
                'invalid_selection',
                'The Board lists only PDF material. Omit section and offset.',
              );
            return { ...base, document: info };
          }
          if (document !== 'minutes' || full)
            return { ...base, document: { ...info, markdown: text } };
          if (section) {
            const markdown = read.section(section);
            if (!markdown)
              throw ctx.fail('section_not_found', 'No matching section in these minutes.');
            return { ...base, document: { ...info, markdown } };
          }
          if (names.length) {
            if (offset !== undefined)
              throw ctx.fail(
                'invalid_selection',
                'These minutes have headings. Choose section or full.',
              );
            return { ...base, document: { ...info, sections: names } };
          }
          const start = offset ?? 0;
          if (start >= text.length)
            throw ctx.fail(
              'invalid_selection',
              'The offset is past the end of these minutes. Omit offset for page one.',
            );
          let end = Math.min(start + pageLength, text.length);
          if (end < text.length) {
            const paragraph = text.lastIndexOf('\n\n', end - 2);
            if (paragraph >= start) end = paragraph + 2;
            else if (!text.slice(start, end).isWellFormed()) end--;
          }
          return {
            ...base,
            document: {
              ...info,
              markdown: text.slice(start, end),
              offset: start,
              total_length: text.length,
              ...(end < text.length && { next_offset: end }),
            },
          };
        }
        throw ctx.fail(
          'document_not_found',
          'The Board does not list the requested document for this selection.',
        );
      },
      { operation: 'Board FOMC lookup', signal: ctx.signal, deadlineMs: 50000, maxRetries: 0 },
    );
  },
  format(result) {
    const lines = [markdownLink(result.source, result.source_url)];
    if (result.meetings) lines.push(...result.meetings.map(displayMeeting));
    if (result.meeting) lines.push(displayMeeting(result.meeting));
    const d = result.document;
    if (d) {
      lines.push(
        `${d.type} ${markdownLink(d.title, d.url)}`,
        `Text available: ${d.text_available}`,
      );
      if (d.release_date) lines.push(`Released ${d.release_date}`);
      if (d.sections) lines.push(...d.sections.map((name) => `- ${escapeMarkdownInline(name)}`));
      if (d.offset !== undefined) lines.push(`Offset: ${d.offset}`);
      if (d.total_length !== undefined) lines.push(`Total length: ${d.total_length}`);
      if (d.next_offset !== undefined) lines.push(`Next offset: ${d.next_offset}`);
      if (d.markdown) lines.push(d.markdown);
    }
    return [{ type: 'text', text: lines.join('\n\n') }];
  },
});
