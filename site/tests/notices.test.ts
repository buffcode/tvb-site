import { emptyStore, noticeSchema, type ContentStore, type Entry, type Notice } from '@tvb/schema';
import { describe, expect, it } from 'vitest';
import { slotVenueIds, visibleNotices } from '../src/lib/notices.ts';

const notice = (id: string, data: Record<string, unknown>): Entry<Notice> => ({
  ...noticeSchema.parse({ title: id, text: 'Text', ...data }),
  id,
});

function storeWith(...notices: Entry<Notice>[]): ContentStore {
  return { ...emptyStore(), notices };
}

const ids = (list: Entry<Notice>[]) => list.map((item) => item.id);

describe('visibleNotices', () => {
  it('shows a notice from its first to its last day, open ends included', () => {
    const store = storeWith(
      notice('window', { scope: { global: true }, from: '2026-12-20', to: '2027-01-06' }),
      notice('open-start', { scope: { global: true }, to: '2026-12-20' }),
      notice('open-end', { scope: { global: true }, from: '2026-12-20' }),
      notice('always', { scope: { global: true } }),
    );
    const at = (day: string) => ids(visibleNotices(store, day, { global: true }));
    expect(at('2026-12-19')).toEqual(['always', 'open-start']);
    expect(at('2026-12-20')).toEqual(['always', 'open-end', 'open-start', 'window']);
    expect(at('2027-01-06')).toEqual(['always', 'open-end', 'window']);
    expect(at('2027-01-07')).toEqual(['always', 'open-end']);
  });

  it('leaves out archived notices', () => {
    const store = storeWith(
      notice('old', { scope: { global: true }, archived: true }),
      notice('new', { scope: { global: true } }),
    );
    expect(ids(visibleNotices(store, '2026-12-03', { global: true }))).toEqual(['new']);
  });

  it('matches by scope: global only where asked, lists by any shared id', () => {
    const store = storeWith(
      notice('all', { scope: { global: true } }),
      notice('team', { scope: { teams: ['damen-1'] } }),
      notice('other-team', { scope: { teams: ['herren-1'] } }),
      notice('department', { scope: { departments: ['tischtennis'] } }),
      notice('hall', { scope: { venues: ['halle', 'schule'] } }),
    );
    const day = '2026-12-03';
    expect(ids(visibleNotices(store, day, { global: true }))).toEqual(['all']);
    expect(
      ids(visibleNotices(store, day, { global: true, teams: ['damen-1'], venues: ['halle'] })),
    ).toEqual(['all', 'hall', 'team']);
    expect(ids(visibleNotices(store, day, { departments: ['tischtennis'] }))).toEqual([
      'department',
    ]);
    expect(ids(visibleNotices(store, day, { venues: ['schule'] }))).toEqual(['hall']);
    expect(ids(visibleNotices(store, day, {}))).toEqual([]);
  });

  it('lists a notice once even when several venues match', () => {
    const store = storeWith(notice('hall', { scope: { venues: ['halle', 'schule'] } }));
    expect(ids(visibleNotices(store, '2026-12-03', { venues: ['halle', 'schule'] }))).toEqual([
      'hall',
    ]);
  });

  it('puts warnings first, then sorts by title', () => {
    const store = storeWith(
      notice('b', { scope: { global: true }, from: '2026-12-01' }),
      notice('a', { scope: { global: true }, from: '2026-12-02' }),
      notice('c', { scope: { global: true }, tone: 'warning', from: '2026-12-02' }),
    );
    expect(ids(visibleNotices(store, '2026-12-03', { global: true }))).toEqual(['c', 'a', 'b']);
  });
});

describe('slotVenueIds', () => {
  it('lists the venues of the training slots once each', () => {
    const slots = [
      { weekday: 'tue', start: '18:00', end: '19:00', venue: 'halle' },
      { weekday: 'thu', start: '18:00', end: '19:00', venue: 'schule' },
      { weekday: 'fri', start: '18:00', end: '19:00', venue: 'halle' },
    ] as const;
    expect(slotVenueIds({ trainingSlots: [...slots] })).toEqual(['halle', 'schule']);
  });
});
