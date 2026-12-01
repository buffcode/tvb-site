import { emptyStore, pageSchema, type ContentStore } from '@tvb/schema';
import { describe, expect, it } from 'vitest';
import { clubMenu, relatedLinks } from '../src/lib/navigation.ts';

const page = (id: string, data: Record<string, unknown>) => ({
  ...pageSchema.parse(data),
  id,
  body: '',
});

const store = (): ContentStore => ({
  ...emptyStore(),
  pages: [
    page('mitglied-werden', { title: 'Mitglied werden', section: 'club', order: 30 }),
    page('geschichte', { title: 'Geschichte', section: 'club', order: 20 }),
    page('alt', { title: 'Alt', section: 'club', archived: true }),
    page('impressum', { title: 'Impressum', section: 'legal' }),
  ],
});

describe('clubMenu', () => {
  it('lists fixed club pages, active club content pages by order, then the rest', () => {
    expect(clubMenu(store()).map((item) => item.href)).toEqual([
      '/verein/vorstand/',
      '/verein/beitraege/',
      '/geschichte/',
      '/mitglied-werden/',
      '/hallen/',
      '/downloads/',
      '/sponsoren/',
      '/praevention/',
    ]);
  });
});

describe('relatedLinks', () => {
  it('returns the other pages of the group the current page belongs to', () => {
    const links = relatedLinks(store(), '/geschichte/');
    expect(links.map((link) => link.href)).toEqual([
      '/verein/vorstand/',
      '/verein/beitraege/',
      '/mitglied-werden/',
      '/hallen/',
    ]);
    expect(links.every((link) => link.text.length > 0)).toBe(true);
  });

  it('links the legal pages with each other and the contact page', () => {
    expect(relatedLinks(store(), '/impressum/').map((link) => link.href)).toEqual([
      '/datenschutz/',
      '/kontakt/',
      '/praevention/',
    ]);
  });

  it('groups the handball pages', () => {
    expect(relatedLinks(store(), '/trainer/').map((link) => link.href)).toContain('/mannschaften/');
  });

  it('returns nothing for pages outside every group', () => {
    expect(relatedLinks(store(), '/unbekannt/')).toEqual([]);
  });
});
