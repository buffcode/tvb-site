import { describe, expect, it } from 'vitest';
import { COLLECTION_NAMES, emptyStore } from '../src/registry.ts';
import {
  eventSchema,
  newsSchema,
  pageSchema,
  roleSchema,
  sponsorSchema,
  teamSchema,
} from '../src/types.ts';

const team = {
  name: '1. Damen',
  gender: 'female',
  ageClass: 'senior',
  season: '2025/26',
  matchMode: 'league',
  league: 'Regionalliga',
};

describe('content types', () => {
  it('fills defaults for a minimal team', () => {
    const parsed = teamSchema.parse(team);
    expect(parsed.coaches).toEqual([]);
    expect(parsed.trainingSlots).toEqual([]);
    expect(parsed.archived).toBe(false);
    expect(parsed.order).toBe(100);
  });

  it('requires a league when the team plays in a league', () => {
    const result = teamSchema.safeParse({ ...team, league: undefined });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['league']);
  });

  it('allows teams without match operation', () => {
    expect(
      teamSchema.safeParse({
        ...team,
        ageClass: 'kiga',
        gender: 'mixed',
        matchMode: 'none',
        league: undefined,
      }).success,
    ).toBe(true);
  });

  it('rejects unknown fields such as raw email addresses', () => {
    expect(
      roleSchema.safeParse({ title: 'Jugendleitung', kind: 'function', email: 'a@b.de' }).success,
    ).toBe(false);
  });

  it('rejects an event that ends before it starts', () => {
    const result = eventSchema.safeParse({
      title: 'Turnier',
      start: '2026-07-12',
      end: '2026-07-11',
      venue: 'halle',
    });
    expect(result.success).toBe(false);
  });

  it('accepts news and page frontmatter', () => {
    expect(
      newsSchema.safeParse({ title: 'Saisonstart', date: '2026-11-01', teams: ['damen-1'] })
        .success,
    ).toBe(true);
    expect(pageSchema.safeParse({ title: 'Impressum', section: 'legal' }).success).toBe(true);
  });

  it('requires an image as sponsor logo', () => {
    expect(sponsorSchema.safeParse({ name: 'Firma', logo: 'media/firma.pdf' }).success).toBe(false);
  });

  it('registers every collection with an empty store slot', () => {
    const store = emptyStore();
    for (const name of COLLECTION_NAMES) expect(store[name]).toEqual([]);
    expect(store.media).toEqual([]);
    expect(COLLECTION_NAMES).toHaveLength(11);
  });
});
