/**
 * @fileoverview Extract the Board's article, legacy minutes, or standalone release.
 * @module services/board/fomc-document
 */

import type { z } from '@cyanheads/mcp-ts-core';
import { escapeMarkdownInline, markdownLink } from '@cyanheads/mcp-ts-core/utils';
import { boardPage, boardUrl, layoutError, words } from './board-page.js';
import { type meetingSchema, publishedDate } from './fomc-calendar.js';

type Meeting = z.infer<typeof meetingSchema>;
type Link = Meeting['documents'][number];

function article(page: Document, type: Link['type']) {
  const main = page.querySelector('#article');
  const heading = page.querySelector('.article__time');
  const legacy = words(page.querySelector('title')?.textContent ?? '');
  if (type === 'minutes') {
    const body =
      main ??
      page.querySelector('#leftText') ??
      (/FOMC Minutes/i.test(legacy)
        ? (page.querySelector('#content') ?? page.querySelector('body'))
        : null);
    const title = words(
      main?.querySelector('h3')?.textContent ??
        page.querySelector('h1.border')?.textContent ??
        legacy,
    );
    if (body && /Minutes of the Federal Open Market Committee|FOMC Minutes/i.test(title))
      return { body, title };
  } else {
    const title = words(heading?.parentElement?.querySelector('h3')?.textContent ?? '');
    const date = publishedDate(words(heading?.textContent ?? ''));
    if (type === 'implementation_note') {
      const body = heading?.closest('.row')?.nextElementSibling;
      if (body && /implementation note/i.test(title)) return { body, title, date };
    } else if (main && title) {
      main.querySelector('.heading')?.remove();
      return { body: main, title, date };
    } else if (/Press Release/i.test(legacy) && page.body) {
      return {
        body: page.body,
        title: legacy,
        date: publishedDate(
          words(page.body.textContent).match(/Release Date: [a-z]+ \d{1,2}, \d{4}/i)?.[0] ?? legacy,
        ),
      };
    }
  }
  throw layoutError(type);
}

function sectionLabel(el: Element) {
  if (!el.matches('strong,b,h4,h5,h6')) return;
  if (el.closest('th, td')) return;
  const label = words(
    Array.from(el.childNodes)
      .filter((node) => !(isElement(node) && node.matches('a[href^="#fn"]')))
      .map((node) => node.textContent)
      .join(''),
  );
  if (
    !label ||
    /^(?:Voting |Votes? (?:for|against)|Present\b|Secretary\b)|:$|, \d{4}$/i.test(label)
  )
    return;
  if (el.matches('h4,h5,h6')) return label;
  if (el.previousElementSibling && el.previousElementSibling.localName !== 'br') return;
  const parent = el.parentElement;
  if (
    !parent ||
    parent.matches('.sig, [align="center"], [style*="center"]') ||
    /Secretary/.test(parent.textContent)
  )
    return;
  let next = el.nextElementSibling;
  while (next?.localName === 'a' && (!words(next.textContent) || next.querySelector('sup')))
    next = next.nextElementSibling;
  return next?.localName === 'br' ||
    el.lastElementChild?.localName === 'br' ||
    words(parent.textContent) === label
    ? label
    : undefined;
}

function render(body: Element, url: string, minutes: boolean) {
  const fragment = new URL(url).hash.slice(1);
  let collecting = !fragment;
  const parts: string[] = [];
  const sections = new Map<string, number>();
  function visit(node: Node) {
    if (node.nodeType === 3) {
      if (collecting) parts.push((node.textContent ?? '').replace(/\s+/g, ' '));
      return;
    }
    if (!isElement(node)) return;
    const el = node;
    if (
      el.matches(
        'script,style,nav,footer,.footer,#footer,#lastUpdate,.share,h1,h3,iframe,noscript,.contentNav',
      )
    )
      return;
    // Legacy pages mix NAME, Name and name, preserved by the parser.
    if (
      fragment &&
      (el.id === fragment ||
        (el.localName === 'a' &&
          Array.from(el.attributes).some(
            (a) => a.name.toLowerCase() === 'name' && a.value === fragment,
          )))
    )
      collecting = true;
    const tag = el.localName;
    if (collecting && tag === 'a') {
      const text = words(el.textContent);
      if (/^(?:Return to (?:top|text)|FOMC|Home|\d{4} Monetary policy)$/i.test(text)) return;
      const href = el.getAttribute('href');
      const target = href ? URL.parse(href, url) : null;
      if (
        text &&
        target &&
        ['https:', 'http:'].includes(target.protocol) &&
        !target.pathname.includes('/cdn-cgi/')
      ) {
        parts.push(markdownLink(text, target.href));
        return;
      }
    }
    if (collecting && minutes && body.matches('#article,#leftText')) {
      const label = sectionLabel(el);
      if (label) {
        let name = label;
        for (let i = 2; sections.has(name); i++) name = `${label} (${i})`;
        sections.set(name, parts.length);
        parts.push(`\n\n## ${escapeMarkdownInline(label)}\n\n`);
        for (const footnote of el.querySelectorAll('a[href^="#fn"]')) visit(footnote);
        return;
      }
    }
    const block = el.matches('p,div,tr,ul,ol,blockquote,li');
    if (collecting) {
      if (block) parts.push('\n\n');
      if (tag === 'li') parts.push('- ');
      if (tag === 'br') parts.push('\n');
      if (tag === 'td' || tag === 'th') parts.push(' ');
    }
    for (const child of el.childNodes) visit(child);
    if (block && collecting) parts.push('\n\n');
  }
  if (body.localName === 'body') {
    // Legacy articles span several tables with navigation after the last horizontal rule.
    const end = Array.from(body.querySelectorAll('hr')).at(-1);
    if (end) {
      let node: Element | null = end;
      while (node && node !== body) {
        while (node.nextSibling) node.nextSibling.remove();
        node = node.parentElement;
      }
    }
  }
  visit(body);
  if (!collecting) throw layoutError('minutes fragment');
  return { parts, sections };
}

function isElement(node: Node): node is Element {
  return node.nodeType === 1;
}

function markdown(parts: string[]) {
  return parts
    .join('')
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Read the linked document, preferring HTML over alternative PDF links. */
export async function fomcDocument(meeting: Meeting, type: Link['type'], signal: AbortSignal) {
  const links = meeting.documents.filter((d) => d.type === type);
  let link = links.find((d) => !isPdf(d.url)) ?? links[0];
  if (!link && type === 'implementation_note') {
    const statement = meeting.documents.find((d) => d.type === 'statement' && !isPdf(d.url));
    if (statement) {
      const body = article(await boardPage(statement.url, signal), 'statement').body;
      const anchor = Array.from(body.querySelectorAll('a[href]')).find((a) =>
        /implementation note/i.test(a.textContent),
      );
      const href = anchor?.getAttribute('href');
      if (anchor && href) {
        link = { type, title: words(anchor.textContent), url: boardUrl(href, statement.url) };
        meeting.documents.push(link);
      }
    }
  }
  if (!link) return;
  const { url } = link;
  const minutes = type === 'minutes';
  const date = minutes ? meeting.minutes_release_date : undefined;
  if (isPdf(url))
    return { info: { ...link, text_available: false, ...(date && { release_date: date }) } };
  const page = await boardPage(url, signal);
  const result = article(page, type);
  const { parts, sections } = render(result.body, url, minutes);
  const text = markdown(parts);
  if (!text || text === result.title) throw layoutError(type);
  const release_date = date ?? result.date;
  return {
    info: {
      type,
      title: result.title,
      url,
      text_available: true,
      ...(release_date && { release_date }),
    },
    text,
    names: Array.from(sections.keys()),
    section(label: string) {
      const requested = fold(label);
      const section = Array.from(sections).find(([name]) => fold(name) === requested);
      if (!section) return;
      const end = Array.from(sections.values()).find((i) => i > section[1]);
      return markdown(parts.slice(section[1], end));
    },
  };
}

function fold(text: string) {
  return words(text).replaceAll('’', "'").toLowerCase();
}

function isPdf(url: string) {
  return new URL(url).pathname.toLowerCase().endsWith('.pdf');
}
