import {
  emptyStore,
  eventSchema,
  feeTableSchema,
  newsSchema,
  personSchema,
  roleSchema,
  teamSchema,
  venueSchema,
  type ContentStore,
} from '@tvb/schema';
import { describe, expect, it } from 'vitest';
import {
  birthYears,
  boardRoles,
  coachOverview,
  contactDirectory,
  currentEvent,
  currentSeason,
  feeTables,
  latestNews,
  teamGroups,
  trainingTimes,
} from '../src/lib/views.ts';

const team = (id: string, data: Record<string, unknown>) => ({
  ...teamSchema.parse({ season: '2025/26', matchMode: 'none', ...data }),
  id,
});
const role = (id: string, data: Record<string, unknown>) => ({ ...roleSchema.parse(data), id });
const person = (id: string, name: string, archived = false) => ({
  ...personSchema.parse({ name, archived }),
  id,
});

const event = (id: string, start: string, archived = false) => ({
  ...eventSchema.parse({
    title: id,
    series: 'jugendturnier',
    start,
    end: start,
    venue: 'halle',
    archived,
  }),
  id,
});
const news = (id: string, date: string) => ({
  ...newsSchema.parse({ title: id, date }),
  id,
  body: '',
});

const feeTable = (id: string, data: Record<string, unknown> = {}) => ({
  ...feeTableSchema.parse({
    title: id,
    rows: [{ category: 'Erwachsene', amountEur: 10, period: 'month' }],
    ...data,
  }),
  id,
});

function store(partial: Partial<ContentStore>): ContentStore {
  return { ...emptyStore(), ...partial };
}

describe('birthYears', () => {
  it('derives youth birth years from the season start', () => {
    expect(birthYears('2025/26', 'A')).toEqual([2007, 2008]);
    expect(birthYears('2025/26', 'D')).toEqual([2013, 2014]);
    expect(birthYears('2025/26', 'F')).toEqual([2017, 2018]);
    expect(birthYears('2025/26', 'pre-group')).toEqual([2019, 2020]);
    expect(birthYears('2025/26', 'kiga')).toEqual([2021, 2022]);
  });

  it('returns null for senior teams', () => {
    expect(birthYears('2025/26', 'senior')).toBeNull();
  });
});

describe('currentSeason', () => {
  it('picks the latest season of active teams', () => {
    const s = store({
      teams: [
        team('a', { name: 'A', gender: 'male', ageClass: 'senior', season: '2024/25' }),
        team('b', { name: 'B', gender: 'male', ageClass: 'senior', season: '2025/26' }),
        team('c', {
          name: 'C',
          gender: 'male',
          ageClass: 'senior',
          season: '2026/27',
          archived: true,
        }),
      ],
    });
    expect(currentSeason(s)).toBe('2025/26');
  });
});

describe('roles', () => {
  const s = store({
    people: [person('erika', 'Erika'), person('alt', 'Ehemalig', true)],
    roles: [
      role('kasse', { title: 'Kasse', kind: 'board', people: ['alt'], order: 2 }),
      role('vorsitz', {
        title: 'Vorsitz',
        kind: 'board',
        people: ['erika'],
        mailAlias: 'vorstand',
        order: 1,
      }),
      role('trainer', { title: 'Trainer', kind: 'trainer', mailAlias: 'damen' }),
      role('jugend', { title: 'Jugendleitung', kind: 'function', mailAlias: 'jugend' }),
      role('alt-rolle', { title: 'Alt', kind: 'board', archived: true }),
    ],
  });

  it('lists active board roles by order without archived people', () => {
    expect(boardRoles(s).map((r) => [r.role.id, r.people.map((p) => p.id)])).toEqual([
      ['vorsitz', ['erika']],
      ['kasse', []],
    ]);
  });

  it('lists roles with a mail alias: board, functions, departments, trainers', () => {
    expect(contactDirectory(s).map((r) => r.role.id)).toEqual(['vorsitz', 'jugend', 'trainer']);
  });
});

describe('trainingTimes', () => {
  it('merges team and department slots sorted by weekday and start', () => {
    const halle = {
      ...venueSchema.parse({
        name: 'Halle',
        kind: 'hall',
        street: 'Weg 1',
        postalCode: '46149',
        city: 'Oberhausen',
      }),
      id: 'halle',
    };
    const s = store({
      venues: [halle],
      teams: [
        team('damen', {
          name: '1. Damen',
          gender: 'female',
          ageClass: 'senior',
          trainingSlots: [
            { weekday: 'thu', start: '19:00', end: '20:30', venue: 'halle' },
            { weekday: 'tue', start: '20:30', end: '22:00', venue: 'halle' },
          ],
        }),
      ],
      departments: [
        {
          id: 'tt',
          name: 'Tischtennis',
          description: '',
          trainingSlots: [{ weekday: 'tue', start: '19:00', end: '21:00', venue: 'halle' }],
          intake: 'open',
          order: 100,
          archived: false,
        },
      ],
    });
    expect(
      trainingTimes(s).map(
        (r) => `${r.slot.weekday} ${r.slot.start} ${r.ownerName} ${r.venue?.name}`,
      ),
    ).toEqual([
      'tue 19:00 Tischtennis Halle',
      'tue 20:30 1. Damen Halle',
      'thu 19:00 1. Damen Halle',
    ]);
  });
});

describe('teams', () => {
  const s = store({
    people: [person('max', 'Max')],
    roles: [role('trainer-wd', { title: 'Trainer wD', kind: 'trainer', people: ['max'] })],
    teams: [
      team('wd', {
        name: 'wD',
        gender: 'female',
        ageClass: 'D',
        coaches: ['trainer-wd'],
        order: 40,
      }),
      team('damen-2', { name: '2. Damen', gender: 'female', ageClass: 'senior', order: 20 }),
      team('damen-1', { name: '1. Damen', gender: 'female', ageClass: 'senior', order: 10 }),
      team('kiga', { name: 'KiGa', gender: 'mixed', ageClass: 'kiga' }),
    ],
  });

  it('groups teams for the overview and drops empty groups', () => {
    expect(teamGroups(s).map((g) => [g.label, g.teams.map((t) => t.id)])).toEqual([
      ['Damen', ['damen-1', 'damen-2']],
      ['Weibliche Jugend', ['wd']],
      ['Gemischte Jugend', ['kiga']],
    ]);
  });

  it('resolves coaches per team', () => {
    const wd = coachOverview(s).find((row) => row.team.id === 'wd');
    expect(wd?.coaches.map((c) => c.people.map((p) => p.name))).toEqual([['Max']]);
  });
});

describe('events and news', () => {
  it('returns the latest active event of a series', () => {
    const s = store({
      events: [
        event('t2025', '2025-07-12'),
        event('t2026', '2026-07-11'),
        event('t2027', '2027-07-10', true),
      ],
    });
    expect(currentEvent(s, 'jugendturnier')?.id).toBe('t2026');
    expect(currentEvent(s, 'sommerfest')).toBeUndefined();
  });

  it('returns active news, newest first, limited', () => {
    const s = store({
      news: [news('a', '2026-01-01'), news('b', '2026-03-01'), news('c', '2026-02-01')],
    });
    expect(latestNews(s, 2).map((n) => n.id)).toEqual(['b', 'c']);
  });
});

describe('feeTables', () => {
  const fees = [
    feeTable('neu', { validFrom: '2027-01-01', replaces: 'alt', order: 1 }),
    feeTable('alt', { order: 2 }),
    feeTable('familie', { order: 3 }),
    feeTable('archiv', { archived: true }),
  ];
  const view = (today: string) =>
    feeTables(store({ fees }), today).map(({ table, heading }) => `${table.id}: ${heading}`);

  it('shows an upcoming table after the current ones with its start date', () => {
    expect(view('2026-12-31')).toEqual(['alt: alt', 'familie: familie', 'neu: neu ab 01.01.2027']);
  });

  it('hides the replaced table from validFrom on', () => {
    expect(view('2027-01-01')).toEqual(['neu: neu', 'familie: familie']);
    expect(view('2027-06-01')).toEqual(['neu: neu', 'familie: familie']);
  });

  it('keeps tables without the new fields in their order', () => {
    const plain = [feeTable('b', { order: 2 }), feeTable('a', { order: 1 })];
    expect(feeTables(store({ fees: plain }), '2026-12-03').map((v) => v.heading)).toEqual([
      'a',
      'b',
    ]);
  });

  it('drops an upcoming table that a table in effect replaces', () => {
    const tables = [
      feeTable('plan', { validFrom: '2027-06-01' }),
      feeTable('ersatz', { validFrom: '2027-01-01', replaces: 'plan' }),
    ];
    expect(feeTables(store({ fees: tables }), '2027-02-01').map((v) => v.table.id)).toEqual([
      'ersatz',
    ]);
  });

  it('does not hide anything for an archived replacing table', () => {
    const archived = [feeTable('neu', { replaces: 'alt', archived: true }), feeTable('alt')];
    expect(feeTables(store({ fees: archived }), '2027-01-01').map((v) => v.table.id)).toEqual([
      'alt',
    ]);
  });
});
