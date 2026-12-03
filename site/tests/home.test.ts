import {
  DEFAULT_HOME,
  emptyStore,
  eventSchema,
  newsSchema,
  sponsorSchema,
  teamSchema,
  type ClubEvent,
  type ContentStore,
  type Section,
} from '@tvb/schema';
import { describe, expect, it } from 'vitest';
import {
  eventsForSection,
  highlightCard,
  resolveButton,
  excludedEventIds,
  homeSections,
  needsHiddenHeading,
  isNoticeVisible,
  newsForSection,
  sponsorsForSection,
  teamsForSection,
  visibleSections,
} from '../src/lib/home.ts';

type Of<T extends Section['type']> = Extract<Section, { type: T }>;

const notice = (from?: string, until?: string): Of<'notice'> => ({
  type: 'notice',
  title: 'Halle zu',
  text: 'Kein Training.',
  tone: 'warning',
  ...(from ? { visibleFrom: from } : {}),
  ...(until ? { visibleUntil: until } : {}),
});

describe('isNoticeVisible', () => {
  const window = notice('2026-12-20', '2027-01-06');
  it('hides a notice before its window and after it', () => {
    expect(isNoticeVisible(window, '2026-12-19')).toBe(false);
    expect(isNoticeVisible(window, '2027-01-07')).toBe(false);
  });
  it('shows it on both boundary days and inside', () => {
    expect(isNoticeVisible(window, '2026-12-20')).toBe(true);
    expect(isNoticeVisible(window, '2026-12-31')).toBe(true);
    expect(isNoticeVisible(window, '2027-01-06')).toBe(true);
  });
  it('treats missing ends as open', () => {
    expect(isNoticeVisible(notice('2026-12-20'), '2030-01-01')).toBe(true);
    expect(isNoticeVisible(notice('2026-12-20'), '2026-12-19')).toBe(false);
    expect(isNoticeVisible(notice(undefined, '2026-12-20'), '2020-01-01')).toBe(true);
    expect(isNoticeVisible(notice(undefined, '2026-12-20'), '2026-12-21')).toBe(false);
    expect(isNoticeVisible(notice(), '2026-12-21')).toBe(true);
  });
});

describe('visibleSections', () => {
  it('drops invisible notices and keeps the order of everything else', () => {
    const sections: Section[] = [
      { type: 'teams', group: 'all' },
      notice('2026-12-20'),
      { type: 'sponsors', levels: 'all' },
    ];
    expect(visibleSections(sections, '2026-12-01').map((s) => s.type)).toEqual([
      'teams',
      'sponsors',
    ]);
    expect(visibleSections(sections, '2026-12-20').map((s) => s.type)).toEqual([
      'teams',
      'notice',
      'sponsors',
    ]);
  });
});

describe('homeSections', () => {
  it("uses today's default sections when home.yaml is missing", () => {
    expect(homeSections(emptyStore())).toBe(DEFAULT_HOME.sections);
    expect(DEFAULT_HOME.sections.map((s) => s.type)).toEqual([
      'hero',
      'series',
      'events',
      'news',
      'teams',
      'join',
      'sponsors',
    ]);
  });
  it('uses the file when present', () => {
    const sections: Section[] = [{ type: 'teams', group: 'youth' }];
    const store: ContentStore = { ...emptyStore(), home: { sections } };
    expect(homeSections(store)).toBe(sections);
  });
});

const event = (id: string, data: Record<string, unknown>) => ({
  ...eventSchema.parse({
    title: id,
    venue: 'halle',
    start: '2027-01-10',
    end: '2027-01-10',
    ...data,
  }),
  id,
});
const newsItem = (id: string, data: Record<string, unknown>) => ({
  ...newsSchema.parse({ title: id, date: '2026-11-01', ...data }),
  id,
  body: 'Text',
});
const team = (id: string, data: Record<string, unknown>) => ({
  ...teamSchema.parse({
    name: id,
    gender: 'female',
    ageClass: 'senior',
    season: '2026/27',
    matchMode: 'none',
    coaches: [],
    ...data,
  }),
  id,
});

const eventsSection = (extra: Partial<Of<'events'>> = {}): Of<'events'> => ({
  type: 'events',
  count: 3,
  variant: 'list',
  ...extra,
});
const newsSection = (extra: Partial<Of<'news'>> = {}): Of<'news'> => ({
  type: 'news',
  count: 3,
  variant: 'cards',
  ...extra,
});
const teamIds = (store: ContentStore, group: 'all' | 'youth' | 'seniors') =>
  teamsForSection(store, { type: 'teams', group }).map((t) => t.id);
const sponsor = (id: string, level: string) => ({
  ...sponsorSchema.parse({ name: id, logo: 'media/x.png', level }),
  id,
});

describe('eventsForSection', () => {
  const store: ContentStore = {
    ...emptyStore(),
    events: [
      event('a', { start: '2027-01-12', end: '2027-01-12' }),
      event('b', { start: '2027-01-10', end: '2027-01-10', series: 'turnier' }),
      event('c', { start: '2027-01-11', end: '2027-01-11' }),
      event('d', { start: '2027-01-13', end: '2027-01-13' }),
      event('old', { start: '2026-01-01', end: '2026-01-01' }),
      event('gone', { start: '2027-01-14', end: '2027-01-14', archived: true }),
    ] as (ClubEvent & { id: string; archived: boolean })[],
  };

  it('returns the next upcoming events up to count, earliest first', () => {
    expect(eventsForSection(store, eventsSection(), '2026-12-01').map((e) => e.id)).toEqual([
      'b',
      'c',
      'a',
    ]);
    expect(
      eventsForSection(store, eventsSection({ count: 1 }), '2026-12-01').map((e) => e.id),
    ).toEqual(['b']);
  });
  it('excludes events shown elsewhere on the page', () => {
    expect(
      eventsForSection(store, eventsSection(), '2026-12-01', new Set(['b'])).map((e) => e.id),
    ).toEqual(['c', 'a', 'd']);
  });
  it('filters by series', () => {
    expect(
      eventsForSection(store, eventsSection({ series: 'turnier' }), '2026-12-01').map((e) => e.id),
    ).toEqual(['b']);
  });
});

describe('excludedEventIds', () => {
  it('collects the current event of every series section', () => {
    const store: ContentStore = {
      ...emptyStore(),
      events: [
        event('t-2026', { series: 'turnier', start: '2026-06-01', end: '2026-06-01' }),
        event('t-2027', { series: 'turnier', start: '2027-06-01', end: '2027-06-01' }),
      ] as never,
    };
    const ids = excludedEventIds(store, [
      { type: 'series', series: 'turnier' },
      { type: 'teams', group: 'all' },
    ]);
    expect([...ids]).toEqual(['t-2027']);
  });
});

describe('newsForSection', () => {
  const store: ContentStore = {
    ...emptyStore(),
    news: [
      newsItem('n1', { date: '2026-11-01', teams: ['damen-1'] }),
      newsItem('n2', { date: '2026-11-03', departments: ['tischtennis'] }),
      newsItem('n3', { date: '2026-11-02' }),
      newsItem('n4', { date: '2026-11-04', teams: ['damen-1'], archived: true }),
    ] as never,
  };
  it('returns the newest items up to count', () => {
    expect(newsForSection(store, newsSection()).map((n) => n.id)).toEqual(['n2', 'n3', 'n1']);
    expect(newsForSection(store, newsSection({ count: 2 })).map((n) => n.id)).toEqual(['n2', 'n3']);
  });
  it('filters by team and by department', () => {
    expect(newsForSection(store, newsSection({ team: 'damen-1' })).map((n) => n.id)).toEqual([
      'n1',
    ]);
    expect(
      newsForSection(store, newsSection({ department: 'tischtennis' })).map((n) => n.id),
    ).toEqual(['n2']);
  });
});

describe('teamsForSection', () => {
  const store: ContentStore = {
    ...emptyStore(),
    teams: [
      team('damen-1', {}),
      team('herren-1', { gender: 'male' }),
      team('c-jugend', { ageClass: 'C' }),
    ] as never,
  };
  it('filters by group', () => {
    expect(teamIds(store, 'all')).toEqual(['damen-1', 'herren-1', 'c-jugend']);
    expect(teamIds(store, 'seniors')).toEqual(['damen-1', 'herren-1']);
    expect(teamIds(store, 'youth')).toEqual(['c-jugend']);
  });
});

describe('sponsorsForSection', () => {
  const store: ContentStore = {
    ...emptyStore(),
    sponsors: [sponsor('b', 'partner'), sponsor('a', 'main'), sponsor('c', 'supporter')] as never,
  };
  it('lists all by level or only the main sponsors', () => {
    expect(sponsorsForSection(store, { type: 'sponsors', levels: 'all' }).map((s) => s.id)).toEqual(
      ['a', 'b', 'c'],
    );
    expect(
      sponsorsForSection(store, { type: 'sponsors', levels: 'main' }).map((s) => s.id),
    ).toEqual(['a']);
  });
});

describe('highlightCard and resolveButton', () => {
  const store: ContentStore = {
    ...emptyStore(),
    news: [
      newsItem('derby', { title: 'Derby gewonnen' }),
      newsItem('alt', { archived: true }),
    ] as never,
  };
  it('builds a card for a news entry and nothing for archived or missing ones', () => {
    expect(highlightCard(store, 'news:derby')).toMatchObject({
      type: 'post',
      title: 'Derby gewonnen',
      href: '/aktuelles/derby/',
    });
    expect(highlightCard(store, 'news:alt')).toBeUndefined();
    expect(highlightCard(store, 'news:fehlt')).toBeUndefined();
    expect(highlightCard(store, 'area:termine')).toBeUndefined();
  });
  it('resolves buttons, marks external ones and drops broken ones', () => {
    expect(resolveButton(store, { label: 'Los', target: 'area:termine' })).toEqual({
      label: 'Los',
      href: '/termine/',
      external: false,
    });
    expect(
      resolveButton(store, { label: 'Shop', target: 'https://shop.example.org/' })?.external,
    ).toBe(true);
    expect(resolveButton(store, { label: 'x', target: 'news:fehlt' })).toBeUndefined();
    expect(resolveButton(store, undefined)).toBeUndefined();
  });
});

describe('needsHiddenHeading', () => {
  it('is needed when no hero section is shown, since the hero carries the h1', () => {
    expect(needsHiddenHeading([{ type: 'teams', group: 'all' }])).toBe(true);
    expect(needsHiddenHeading([])).toBe(true);
  });
  it('is not needed with a hero section', () => {
    expect(needsHiddenHeading(DEFAULT_HOME.sections)).toBe(false);
  });
});
