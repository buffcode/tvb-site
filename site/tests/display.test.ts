import { emptyStore, eventSchema, teamSchema, type ContentStore } from '@tvb/schema';
import { describe, expect, it } from 'vitest';
import { addHeadingAnchors } from '../src/lib/headings.ts';
import { IMAGE_WIDTHS, imageSrc, imageSrcset, imageVariant } from '../src/lib/images.ts';
import {
  documentTitle,
  formatDateRange,
  formatWeekdayDate,
  telHref,
  today,
} from '../src/lib/site.ts';
import {
  ageGroup,
  ageLabel,
  eventBadge,
  eventMonths,
  eventStatusLabel,
  eventTime,
  eventTimeLabel,
  newsExcerpt,
  trainingDays,
  upcomingEvents,
  updatedLabel,
} from '../src/lib/views.ts';

const event = (
  id: string,
  start: string,
  end: string | undefined = start,
  extra: Record<string, unknown> = {},
) => ({
  ...eventSchema.parse({ title: id, start, ...(end ? { end } : {}), venue: 'halle', ...extra }),
  id,
});
const team = (data: Record<string, unknown>) => ({
  ...teamSchema.parse({
    name: 'T',
    gender: 'mixed',
    season: '2025/26',
    matchMode: 'none',
    ...data,
  }),
  id: 't',
});
const store = (partial: Partial<ContentStore>): ContentStore => ({ ...emptyStore(), ...partial });

describe('date formatting', () => {
  it('prefixes the short weekday', () => {
    expect(formatWeekdayDate('2026-12-05')).toBe('Sa, 05.12.2026');
  });

  it('shortens ranges within one month and keeps single days', () => {
    expect(formatDateRange('2027-06-12', '2027-06-13')).toBe('12.–13.06.2027');
    expect(formatDateRange('2026-12-05', '2026-12-05')).toBe('Sa, 05.12.2026');
    expect(formatDateRange('2026-12-30', '2027-01-02')).toBe('30.12.2026–02.01.2027');
  });
});

describe('upcomingEvents', () => {
  const s = store({
    events: [
      event('vergangen', '2026-11-01'),
      event('laeuft', '2026-11-30', '2026-12-02'),
      event('spaeter', '2027-01-09'),
      event('bald', '2026-12-05'),
      event('archiv', '2026-12-06', '2026-12-06', { archived: true }),
    ],
  });

  it('keeps active events that have not ended, sorted by start', () => {
    expect(upcomingEvents(s, '2026-12-01').map((e) => e.id)).toEqual(['laeuft', 'bald', 'spaeter']);
  });

  it('limits the result', () => {
    expect(upcomingEvents(s, '2026-12-01', 1).map((e) => e.id)).toEqual(['laeuft']);
  });
});

describe('upcomingEvents without end date', () => {
  const s = store({ events: [event('eintag', '2026-12-05', undefined)] });
  it('keeps the event on its start day and drops it the day after', () => {
    expect(upcomingEvents(s, '2026-12-05').map((e) => e.id)).toEqual(['eintag']);
    expect(upcomingEvents(s, '2026-12-06')).toEqual([]);
  });
});

describe('eventMonths', () => {
  it('groups by start month and keeps empty months between filled ones', () => {
    const months = eventMonths([
      event('a', '2026-12-05'),
      event('b', '2026-12-19'),
      event('c', '2027-02-06'),
    ]);
    expect(months.map((m) => [m.key, m.label, m.events.map((e) => e.id)])).toEqual([
      ['2026-12', 'Dezember 2026', ['a', 'b']],
      ['2027-01', 'Januar 2027', []],
      ['2027-02', 'Februar 2027', ['c']],
    ]);
  });

  it('returns no months without events', () => {
    expect(eventMonths([])).toEqual([]);
  });
});

describe('eventTime', () => {
  it('takes the first schedule entry on the start day', () => {
    const e = event('t', '2027-06-12', '2027-06-13', {
      schedule: [
        { date: '2027-06-13', time: '08:00', label: 'Tag 2' },
        { date: '2027-06-12', time: '10:00', label: 'Später' },
        { date: '2027-06-12', time: '09:00', label: 'Anpfiff' },
      ],
    });
    expect(eventTime(e)).toBe('09:00');
  });

  it('is undefined without a schedule on the start day', () => {
    expect(eventTime(event('t', '2027-06-12'))).toBeUndefined();
  });

  it('prefers the time of the event over the schedule', () => {
    const e = event('t', '2027-06-12', '2027-06-12', {
      time: '18:00',
      schedule: [{ date: '2027-06-12', time: '09:00', label: 'Anpfiff' }],
    });
    expect(eventTime(e)).toBe('18:00');
  });
});

describe('eventTimeLabel', () => {
  it('shows the start time, optionally with the end time', () => {
    expect(eventTimeLabel(event('t', '2027-06-12', '2027-06-12', { time: '18:00' }))).toBe(
      '18:00 Uhr',
    );
    expect(
      eventTimeLabel(event('t', '2027-06-12', '2027-06-12', { time: '18:00', endTime: '22:00' })),
    ).toBe('18:00–22:00 Uhr');
  });

  it('prefixes "ab" on request, only without an end time', () => {
    const from = { from: true };
    expect(eventTimeLabel(event('t', '2027-06-12', '2027-06-12', { time: '18:00' }), from)).toBe(
      'ab 18:00 Uhr',
    );
    expect(
      eventTimeLabel(
        event('t', '2027-06-12', '2027-06-12', { time: '18:00', endTime: '22:00' }),
        from,
      ),
    ).toBe('18:00–22:00 Uhr');
  });

  it('is undefined without a time', () => {
    expect(eventTimeLabel(event('t', '2027-06-12'))).toBeUndefined();
  });

  it('falls back to the first schedule entry', () => {
    const e = event('t', '2027-06-12', '2027-06-12', {
      schedule: [{ date: '2027-06-12', time: '09:00', label: 'Anpfiff' }],
    });
    expect(eventTimeLabel(e)).toBe('09:00 Uhr');
  });
});

describe('eventStatusLabel and eventBadge', () => {
  it('labels cancelled and postponed events only', () => {
    expect(eventStatusLabel(event('t', '2027-06-12', '2027-06-12', { status: 'cancelled' }))).toBe(
      'Abgesagt',
    );
    expect(eventStatusLabel(event('t', '2027-06-12', '2027-06-12', { status: 'postponed' }))).toBe(
      'Verschoben',
    );
    expect(eventStatusLabel(event('t', '2027-06-12'))).toBeUndefined();
  });

  it('maps the status to a badge tone', () => {
    expect(eventBadge(event('t', '2027-06-12', '2027-06-12', { status: 'cancelled' }))).toEqual({
      label: 'Abgesagt',
      tone: 'danger',
    });
    expect(eventBadge(event('t', '2027-06-12', '2027-06-12', { status: 'postponed' }))).toEqual({
      label: 'Verschoben',
      tone: 'warning',
    });
    expect(eventBadge(event('t', '2027-06-12'))).toBeUndefined();
  });
});

describe('newsExcerpt', () => {
  it('strips Markdown and keeps short text whole', () => {
    expect(newsExcerpt('Die **1. Damen** starten. Mehr auf [nuLiga](https://x.example/).')).toBe(
      'Die 1. Damen starten. Mehr auf nuLiga.',
    );
  });

  it('drops list markers', () => {
    expect(newsExcerpt('Neu:\n\n- eins\n- zwei\n1. drei')).toBe('Neu: eins zwei drei');
  });

  it('drops headings and shortens long text at a word boundary', () => {
    const text = `## Titel\n\n${'Wort '.repeat(60)}`;
    const excerpt = newsExcerpt(text, 40);
    expect(excerpt.startsWith('Wort Wort')).toBe(true);
    expect(excerpt.endsWith('…')).toBe(true);
    expect(excerpt.length).toBeLessThanOrEqual(41);
    expect(excerpt).not.toContain('Titel');
  });
});

const slot = (weekday: string) => ({ weekday, start: '18:00', end: '19:00', venue: 'h' });

describe('trainingDays', () => {
  it('lists distinct short weekdays in week order', () => {
    expect(trainingDays([slot('thu'), slot('tue'), slot('thu')] as never)).toBe('Di, Do');
    expect(trainingDays([])).toBe('');
  });
});

describe('ageLabel', () => {
  it('uses birth years for youth and a label for seniors', () => {
    expect(ageLabel(team({ ageClass: 'D' }))).toBe('Jahrgänge 2013 und 2014');
    expect(ageLabel(team({ ageClass: 'senior' }))).toBe('Erwachsene');
  });
});

describe('addHeadingAnchors', () => {
  it('adds unique ids to h2 headings and returns the outline', () => {
    const { html, outline } = addHeadingAnchors(
      '<h2>Aufgaben &amp; Ämter</h2>\n<p>x</p>\n<h3>Unter</h3>\n<h2>Aufgaben &amp; Ämter</h2>',
    );
    expect(outline).toEqual([
      { id: 'aufgaben-aemter', text: 'Aufgaben & Ämter' },
      { id: 'aufgaben-aemter-2', text: 'Aufgaben & Ämter' },
    ]);
    expect(html).toContain('<h2 id="aufgaben-aemter">Aufgaben &amp; Ämter</h2>');
    expect(html).toContain('<h2 id="aufgaben-aemter-2">');
    expect(html).toContain('<h3>Unter</h3>');
  });

  it('strips inline markup from the outline text', () => {
    expect(addHeadingAnchors('<h2>Der <strong>Verein</strong></h2>').outline).toEqual([
      { id: 'der-verein', text: 'Der Verein' },
    ]);
  });
});

describe('images', () => {
  it('maps a media file to width variants as WebP', () => {
    expect(IMAGE_WIDTHS).toEqual([800, 1200]);
    expect(imageVariant('media/sprungwurf.jpg', 800)).toBe('/media/w800/sprungwurf.webp');
    expect(imageSrc('media/sprungwurf.webp')).toBe('/media/w800/sprungwurf.webp');
    expect(imageSrcset('media/sprungwurf.webp')).toBe(
      '/media/w800/sprungwurf.webp 800w, /media/w1200/sprungwurf.webp 1200w',
    );
  });
});

describe('ageGroup', () => {
  it('sorts age classes into the training filter groups', () => {
    expect(ageGroup('kiga')).toBe('kinder');
    expect(ageGroup('E')).toBe('kinder');
    expect(ageGroup('D')).toBe('jugend');
    expect(ageGroup('A')).toBe('jugend');
    expect(ageGroup('senior')).toBe('erwachsene');
  });
});

describe('today', () => {
  it('uses the calendar date in Berlin, not in UTC', () => {
    expect(today(new Date('2026-12-31T23:30:00Z'))).toBe('2027-01-01');
    expect(today(new Date('2026-07-10T22:30:00Z'))).toBe('2026-07-11');
    expect(today(new Date('2026-07-10T12:00:00Z'))).toBe('2026-07-10');
  });
});

describe('telHref', () => {
  it('keeps only digits and a leading plus', () => {
    expect(telHref('0261 123 45-6')).toBe('tel:0261123456');
    expect(telHref('+49 (261) 12/34')).toBe('tel:+492611234');
  });

  it('drops the (0) after a country code', () => {
    expect(telHref('+49 (0)2234 12')).toBe('tel:+49223412');
    expect(telHref('+49(0) 261 12')).toBe('tel:+4926112');
  });
});

describe('updatedLabel', () => {
  it('shows the page date as "Stand" in German date format', () => {
    expect(updatedLabel('2026-12-03')).toBe('Stand: 03.12.2026');
  });

  it('shows nothing for a page without date', () => {
    expect(updatedLabel(undefined)).toBeUndefined();
  });
});

describe('documentTitle', () => {
  it('adds the site name to the visible title, except on the home page', () => {
    expect(documentTitle('Geschichte')).toBe('Geschichte – TV Biefang 1912 e.V.');
    expect(documentTitle('TV Biefang 1912 e.V.')).toBe('TV Biefang 1912 e.V.');
  });

  it('uses the SEO title instead of the visible title when it is set', () => {
    expect(documentTitle('Geschichte', 'Vereinsgeschichte seit 1912')).toBe(
      'Vereinsgeschichte seit 1912 – TV Biefang 1912 e.V.',
    );
    expect(documentTitle('Geschichte', undefined)).toBe('Geschichte – TV Biefang 1912 e.V.');
  });
});
