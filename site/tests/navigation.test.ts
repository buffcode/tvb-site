import { emptyStore, navigationSchema, pageSchema, type ContentStore } from '@tvb/schema';
import { describe, expect, it } from 'vitest';
import { clubMenu, isCurrent, relatedLinks, siteMenu } from '../src/lib/navigation.ts';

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
    page('praevention', { title: 'Prävention', section: 'prevention' }),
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

  it('marks external links of the submenu, as the menu does', () => {
    const withShop: ContentStore = {
      ...store(),
      navigation: navigationSchema.parse({
        main: [
          {
            label: 'Verein',
            children: [
              { label: 'Geschichte', target: 'page:geschichte' },
              { label: 'Vereinsshop', target: 'https://shop.example.org/' },
              { label: 'Mitglied werden', target: 'page:mitglied-werden' },
            ],
          },
        ],
      }),
    };
    expect(
      relatedLinks(withShop, '/geschichte/').map(({ href, external }) => ({ href, external })),
    ).toEqual([
      { href: 'https://shop.example.org/', external: true },
      { href: '/mitglied-werden/', external: false },
    ]);
    expect(relatedLinks(store(), '/impressum/').every((link) => !link.external)).toBe(true);
  });

  it('returns nothing for pages outside every group', () => {
    expect(relatedLinks(store(), '/unbekannt/')).toEqual([]);
  });
});

describe('siteMenu', () => {
  it('without navigation.yaml reproduces the menu and footer of today', () => {
    const menu = siteMenu(store());
    expect(menu.main.map((item) => item.label)).toEqual([
      'Verein',
      'Abteilungen',
      'Mannschaften',
      'Training',
      'Termine',
      'Aktuelles',
      'Kontakt',
    ]);
    const club = menu.main[0];
    expect(club?.children?.map((child) => child.href)).toEqual(
      clubMenu(store()).map((item) => item.href),
    );
    expect(menu.main[3]?.href).toBe('/trainingszeiten/');
    expect(menu.footer.map((link) => [link.label, link.href])).toEqual([['Kontakt', '/kontakt/']]);
  });

  it('renders a custom navigation with pages, anchors and external links', () => {
    const custom: ContentStore = {
      ...store(),
      navigation: navigationSchema.parse({
        main: [
          {
            label: 'Handball',
            children: [
              { label: 'Training', target: 'area:trainingszeiten#probetraining' },
              { label: 'Geschichte', target: 'page:geschichte' },
            ],
          },
          { label: 'Shop', target: 'https://shop.example.org/' },
        ],
        footer: [{ label: 'Presse', target: 'page:mitglied-werden' }],
      }),
    };
    const menu = siteMenu(custom);
    expect(menu.main).toEqual([
      {
        label: 'Handball',
        external: false,
        children: [
          { label: 'Training', href: '/trainingszeiten/#probetraining', external: false },
          { label: 'Geschichte', href: '/geschichte/', external: false },
        ],
      },
      { label: 'Shop', href: 'https://shop.example.org/', external: true },
    ]);
    expect(menu.footer).toEqual([{ label: 'Presse', href: '/mitglied-werden/', external: false }]);
  });

  it('skips targets that do not resolve', () => {
    const broken: ContentStore = {
      ...store(),
      navigation: navigationSchema.parse({
        main: [
          { label: 'Weg', target: 'page:gibt-es-nicht' },
          { label: 'Da', target: 'area:termine' },
        ],
      }),
    };
    expect(siteMenu(broken).main.map((item) => item.label)).toEqual(['Da']);
  });
});

describe('isCurrent', () => {
  it('matches by path prefix, ignoring anchors, never for external links', () => {
    expect(isCurrent('/trainingszeiten/#probetraining', '/trainingszeiten/')).toBe(true);
    expect(isCurrent('/termine/', '/termine/2026-x/')).toBe(true);
    expect(isCurrent('/termine/', '/aktuelles/')).toBe(false);
    expect(isCurrent('https://example.org/', '/')).toBe(false);
  });
});

describe('relatedLinks with a custom navigation', () => {
  const custom: ContentStore = {
    ...store(),
    navigation: navigationSchema.parse({
      main: [
        {
          label: 'Mitmachen',
          children: [
            { label: 'Eltern', target: 'page:geschichte' },
            { label: 'Beitrag', target: 'area:beitraege' },
            { label: 'Shop', target: 'https://shop.example.org/' },
          ],
        },
        { label: 'Termine', target: 'area:termine' },
      ],
    }),
  };

  it('uses the submenu that contains the current page', () => {
    const links = relatedLinks(custom, '/geschichte/');
    expect(links.map((link) => link.href)).toEqual([
      '/verein/beitraege/',
      'https://shop.example.org/',
    ]);
    expect(links[0]?.text).toBe('Mitgliedsbeiträge je Gruppe');
  });

  it('falls back to the fixed groups outside every submenu', () => {
    expect(relatedLinks(custom, '/impressum/').map((link) => link.href)).toContain('/datenschutz/');
  });
});
