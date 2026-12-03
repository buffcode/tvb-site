import { describe, expect, it } from 'vitest';
import { COLLECTION_NAMES, emptyStore } from '../src/registry.ts';
import {
  eventEnd,
  eventSchema,
  feeTableSchema,
  isScheduled,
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

const photo = (n: number) => ({ file: `media/bild-${n}.webp`, alt: `Bild ${n}` });
const photos = (count: number) => Array.from({ length: count }, (_, index) => photo(index + 1));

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

  it('accepts an optional publication date (publishAt) on news', () => {
    const post = { title: 'Saisonstart', date: '2026-11-01' };
    expect(newsSchema.safeParse({ ...post, publishAt: '2026-12-24' }).success).toBe(true);
    expect(newsSchema.safeParse({ ...post, publishAt: '24.12.2026' }).success).toBe(false);
  });

  it('accepts validFrom and replaces on a fee table', () => {
    const table = {
      title: 'Beiträge 2027',
      rows: [{ category: 'Erwachsene', amountEur: 10, period: 'month' }],
    };
    expect(
      feeTableSchema.safeParse({ ...table, validFrom: '2027-01-01', replaces: 'beitraege' })
        .success,
    ).toBe(true);
    expect(feeTableSchema.safeParse({ ...table, validFrom: '01.01.2027' }).success).toBe(false);
    expect(feeTableSchema.safeParse({ ...table, replaces: 'Beiträge' }).success).toBe(false);
  });

  it('treats a post as scheduled only before its publishAt day', () => {
    expect(isScheduled({ publishAt: '2026-12-24' }, '2026-12-23')).toBe(true);
    expect(isScheduled({ publishAt: '2026-12-24' }, '2026-12-24')).toBe(false);
    expect(isScheduled({ publishAt: '2026-12-24' }, '2026-12-25')).toBe(false);
    expect(isScheduled({}, '2026-12-23')).toBe(false);
  });

  it('accepts an optional calendar date as the page date (updated)', () => {
    expect(pageSchema.safeParse({ title: 'Impressum', updated: '2026-12-03' }).success).toBe(true);
    expect(pageSchema.safeParse({ title: 'Impressum', updated: '03.12.2026' }).success).toBe(false);
    expect(pageSchema.safeParse({ title: 'Impressum', updated: '2026-02-30' }).success).toBe(false);
  });

  it('accepts a gallery of 2 to 30 photos on news and pages', () => {
    const news = { title: 'Turnier', date: '2026-11-01' };
    for (const schema of [newsSchema, pageSchema] as const) {
      const base = schema === newsSchema ? news : { title: 'Geschichte' };
      expect(schema.safeParse(base).success).toBe(true);
      expect(schema.safeParse({ ...base, gallery: photos(2) }).success).toBe(true);
      expect(schema.safeParse({ ...base, gallery: photos(30) }).success).toBe(true);
      const one = schema.safeParse({ ...base, gallery: photos(1) });
      expect(one.error?.issues[0]?.message).toBe('Eine Galerie braucht mindestens 2 Fotos');
      const many = schema.safeParse({ ...base, gallery: photos(31) });
      expect(many.error?.issues[0]?.message).toBe('Eine Galerie hat höchstens 30 Fotos');
      const noAlt = schema.safeParse({ ...base, gallery: [photo(1), { file: 'media/x.webp' }] });
      expect(noAlt.error?.issues[0]?.path).toEqual(['gallery', 1, 'alt']);
      const pdf = schema.safeParse({
        ...base,
        gallery: [photo(1), { file: 'media/x.pdf', alt: 'PDF' }],
      });
      expect(pdf.success).toBe(false);
      const caption = schema.safeParse({
        ...base,
        gallery: [photo(1), { ...photo(2), caption: 'Siegerehrung' }],
      });
      expect(caption.success).toBe(true);
    }
  });

  it('accepts an optional image on pages with an alt text', () => {
    const image = { file: 'media/geschichte.webp', alt: 'Vereinsheim 1912' };
    expect(pageSchema.safeParse({ title: 'Geschichte', image }).success).toBe(true);
    expect(pageSchema.safeParse({ title: 'Geschichte', image: { file: image.file } }).success).toBe(
      false,
    );
  });

  it('requires an image as sponsor logo', () => {
    expect(sponsorSchema.safeParse({ name: 'Firma', logo: 'media/firma.pdf' }).success).toBe(false);
  });

  it('registers every collection with an empty store slot', () => {
    const store = emptyStore();
    for (const name of COLLECTION_NAMES) expect(store[name]).toEqual([]);
    expect(store.media).toEqual([]);
    expect(COLLECTION_NAMES).toHaveLength(12);
  });
});

describe('eventSchema times and status', () => {
  const base = { title: 'Turnier', start: '2026-07-12', venue: 'halle' };
  const issue = (data: Record<string, unknown>) => {
    const result = eventSchema.safeParse({ ...base, ...data });
    return result.success ? undefined : result.error.issues[0];
  };

  it('accepts an event without end and eventEnd falls back to start', () => {
    const result = eventSchema.safeParse(base);
    expect(result.success).toBe(true);
    expect(eventEnd({ start: '2026-07-12' })).toBe('2026-07-12');
    expect(eventEnd({ start: '2026-07-12', end: '2026-07-13' })).toBe('2026-07-13');
  });

  it('defaults status to scheduled and refuses unknown statuses', () => {
    expect(eventSchema.parse(base).status).toBe('scheduled');
    expect(eventSchema.parse({ ...base, status: 'cancelled' }).status).toBe('cancelled');
    expect(eventSchema.safeParse({ ...base, status: 'maybe' }).success).toBe(false);
  });

  it('refuses endTime without time', () => {
    expect(issue({ endTime: '20:00' })).toMatchObject({
      message: 'Endzeit nur zusammen mit Beginn (time) angeben',
      path: ['endTime'],
    });
  });

  it('refuses a one-day endTime that is not after time', () => {
    for (const endTime of ['18:00', '17:00']) {
      expect(issue({ time: '18:00', endTime })).toMatchObject({
        message: 'Endzeit liegt vor dem Beginn',
        path: ['endTime'],
      });
    }
    expect(issue({ time: '18:00', endTime: '22:00' })).toBeUndefined();
  });

  it('allows an earlier endTime on a multi-day event', () => {
    expect(issue({ end: '2026-07-13', time: '18:00', endTime: '10:00' })).toBeUndefined();
  });

  it('still refuses an end before the start', () => {
    expect(issue({ end: '2026-07-11' })).toMatchObject({
      message: 'Ende liegt vor dem Beginn',
      path: ['end'],
    });
  });
});

const seoPage = { title: 'Geschichte' };
const seoMessages = (data: Record<string, unknown>) => {
  const result = pageSchema.safeParse({ ...seoPage, ...data });
  return result.success ? [] : result.error.issues.map((issue) => issue.message);
};

describe('SEO fields', () => {
  const post = { title: 'Saisonstart', date: '2026-11-01' };
  const description =
    'Die Geschichte des TV Biefang 1912 von der Gründung bis heute, kurz erzählt.';

  it('accepts seoTitle and seoDescription on pages, news and teams and keeps them optional', () => {
    for (const [schema, data] of [
      [pageSchema, seoPage],
      [newsSchema, post],
      [teamSchema, team],
    ] as const) {
      expect(schema.safeParse(data).success).toBe(true);
      const parsed = schema.parse({
        ...data,
        seoTitle: 'Kurzer Titel',
        seoDescription: description,
      });
      expect(parsed).toMatchObject({ seoTitle: 'Kurzer Titel', seoDescription: description });
    }
  });

  it('limits seoTitle to 1–60 and seoDescription to 50–160 characters with German messages', () => {
    expect(seoMessages({ seoTitle: 'x'.repeat(60) })).toEqual([]);
    expect(seoMessages({ seoTitle: '' })).toEqual(['SEO-Titel fehlt']);
    expect(seoMessages({ seoTitle: 'x'.repeat(61) })).toEqual(['SEO-Titel: höchstens 60 Zeichen']);
    expect(seoMessages({ seoDescription: 'x'.repeat(50) })).toEqual([]);
    expect(seoMessages({ seoDescription: 'x'.repeat(160) })).toEqual([]);
    expect(seoMessages({ seoDescription: 'x'.repeat(49) })).toEqual([
      'SEO-Beschreibung: mindestens 50 Zeichen',
    ]);
    expect(seoMessages({ seoDescription: 'x'.repeat(161) })).toEqual([
      'SEO-Beschreibung: höchstens 160 Zeichen',
    ]);
  });
});
