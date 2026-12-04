import { describe, expect, it } from 'vitest';
import { loadContentFromDir } from '../src/node.ts';
import {
  AREA_KEYS,
  DEFAULT_NAVIGATION,
  defaultNavigation,
  navigationSchema,
  resolveTarget,
} from '../src/navigation.ts';
import { emptyStore } from '../src/registry.ts';
import { writeTree } from './helpers.ts';

const TEAM =
  'name: Damen 1\ngender: female\nageClass: senior\nseason: 2025/26\nmatchMode: none\ncoaches: []\n';
const PAGE = '---\ntitle: Infos für Eltern\n---\nText.\n';

async function load(navigation: string | undefined, files: Record<string, string> = {}) {
  return loadContentFromDir(
    await writeTree({
      ...(navigation === undefined ? {} : { 'navigation.yaml': navigation }),
      ...files,
    }),
  );
}

async function issues(navigation: string, files: Record<string, string> = {}) {
  const result = await load(navigation, files);
  if (result.ok) throw new Error('expected issues');
  return result.issues;
}

const items = (count: number) =>
  Array.from(
    { length: count },
    (_, i) => `  - { label: P${i}, target: "https://example.org/${i}" }`,
  ).join('\n');

describe('navigation.yaml in loadContent', () => {
  it('loads a valid menu into store.navigation', async () => {
    const result = await load(
      'main:\n  - label: Handball\n    children:\n      - { label: Teams, target: area:mannschaften }\n      - { label: Eltern, target: page:infos }\n  - { label: Shop, target: "https://shop.example.org/" }\nfooter:\n  - { label: Kontakt, target: area:kontakt }\n',
      { 'pages/infos.md': PAGE },
    );
    if (!result.ok) throw new Error(JSON.stringify(result.issues));
    expect(result.store.navigation?.main).toHaveLength(2);
    expect(result.store.navigation?.footer).toEqual([{ label: 'Kontakt', target: 'area:kontakt' }]);
  });

  it('leaves store.navigation undefined without the file', async () => {
    const result = await load(undefined);
    if (!result.ok) throw new Error(JSON.stringify(result.issues));
    expect(result.store.navigation).toBeUndefined();
  });

  it('defaults the footer to an empty list', async () => {
    const result = await load('main:\n  - { label: A, target: area:termine }\n');
    if (!result.ok) throw new Error(JSON.stringify(result.issues));
    expect(result.store.navigation?.footer).toEqual([]);
  });

  it('refuses more than 7 main items', async () => {
    expect(await issues(`main:\n${items(8)}\n`)).toContainEqual({
      file: 'navigation.yaml',
      path: 'main',
      message: 'höchstens 7 Hauptpunkte',
    });
  });

  it('refuses an empty main list', async () => {
    expect(await issues('main: []\n')).toContainEqual(
      expect.objectContaining({ path: 'main', message: 'mindestens 1 Hauptpunkt' }),
    );
  });

  it('refuses more than 12 children', async () => {
    const children = Array.from(
      { length: 13 },
      (_, i) => `      - { label: C${i}, target: "https://example.org/${i}" }`,
    );
    expect(
      await issues(`main:\n  - label: G\n    children:\n${children.join('\n')}\n`),
    ).toContainEqual(
      expect.objectContaining({ path: 'main.0.children', message: 'höchstens 12 Untermenüpunkte' }),
    );
  });

  it('refuses more than 8 footer links', async () => {
    const footer = Array.from(
      { length: 9 },
      (_, i) => `  - { label: F${i}, target: "https://example.org/${i}" }`,
    );
    expect(await issues(`main:\n${items(1)}\nfooter:\n${footer.join('\n')}\n`)).toContainEqual(
      expect.objectContaining({ path: 'footer', message: 'höchstens 8 Links' }),
    );
  });

  it('refuses labels over 40 characters and empty labels', async () => {
    const found = await issues(
      `main:\n  - { label: "${'x'.repeat(41)}", target: area:termine }\n  - { label: "", target: area:kontakt }\n`,
    );
    expect(found).toContainEqual(
      expect.objectContaining({ path: 'main.0.label', message: 'höchstens 40 Zeichen' }),
    );
    expect(found).toContainEqual(
      expect.objectContaining({ path: 'main.1.label', message: 'Beschriftung fehlt' }),
    );
  });

  it('refuses an item with both target and children', async () => {
    const found = await issues(
      'main:\n  - label: X\n    target: area:termine\n    children:\n      - { label: A, target: area:kontakt }\n',
    );
    expect(found).toContainEqual(expect.objectContaining({ path: 'main.0.children' }));
    expect(found.some((i) => i.message.includes('nicht beides'))).toBe(true);
  });

  it('refuses an item with neither target nor children', async () => {
    expect(await issues('main:\n  - label: X\n')).toContainEqual(
      expect.objectContaining({ path: 'main.0', message: expect.stringContaining('braucht') }),
    );
  });

  it('refuses nested children', async () => {
    const found = await issues(
      'main:\n  - label: X\n    children:\n      - label: A\n        children:\n          - { label: B, target: area:kontakt }\n',
    );
    expect(found).toContainEqual(
      expect.objectContaining({
        path: 'main.0.children.0',
        message: 'Untermenüs gibt es nur eine Ebene tief',
      }),
    );
  });

  it('refuses a duplicate target within one level', async () => {
    const found = await issues(
      'main:\n  - { label: A, target: area:termine }\n  - { label: B, target: area:termine }\n',
    );
    expect(found).toContainEqual(
      expect.objectContaining({
        path: 'main.1.target',
        message: expect.stringContaining('mehrfach'),
      }),
    );
  });

  it('allows the same target on different levels', async () => {
    const result = await load(
      'main:\n  - { label: A, target: area:kontakt }\n  - label: G\n    children:\n      - { label: K, target: area:kontakt }\nfooter:\n  - { label: K, target: area:kontakt }\n',
    );
    expect(result.ok).toBe(true);
  });

  it('refuses unknown areas, wrong prefixes and non-https links', async () => {
    const found = await issues(
      'main:\n  - { label: A, target: area:gibt-es-nicht }\n  - { label: B, target: "http://example.org/" }\n  - { label: C, target: "wiki:x" }\n  - { label: D, target: "page:Gross Klein" }\n',
    );
    expect(found).toHaveLength(4);
    expect(found[0]?.message).toContain('Erlaubt:');
  });

  it('refuses the legal pages as extra footer links', async () => {
    expect(
      await issues(
        'main:\n  - { label: A, target: area:termine }\nfooter:\n  - { label: I, target: page:impressum }\n',
      ),
    ).toContainEqual(expect.objectContaining({ path: 'footer.0.target' }));
  });

  it('refuses unknown fields', async () => {
    expect(
      (await issues('main:\n  - { label: A, target: area:termine, icon: x }\n')).length,
    ).toBeGreaterThan(0);
  });

  it('reports a target to a missing entry', async () => {
    expect(await issues('main:\n  - { label: A, target: "page:gibt-es-nicht" }\n')).toContainEqual({
      file: 'navigation.yaml',
      path: 'main.0.target',
      message: 'Verweis ins Leere: Seite "gibt-es-nicht" gibt es nicht',
    });
  });

  it('reports a target to an archived entry, also in children and footer', async () => {
    const found = await issues(
      'main:\n  - label: G\n    children:\n      - { label: T, target: team:damen-1 }\nfooter:\n  - { label: P, target: page:infos }\n',
      {
        'teams/damen-1.yaml': `${TEAM}archived: true\n`,
        'pages/infos.md': '---\ntitle: I\narchived: true\n---\nx\n',
      },
    );
    expect(found).toContainEqual(
      expect.objectContaining({
        path: 'main.0.children.0.target',
        message: 'Mannschaft "damen-1" ist archiviert',
      }),
    );
    expect(found).toContainEqual(
      expect.objectContaining({ path: 'footer.0.target', message: 'Seite "infos" ist archiviert' }),
    );
  });

  it('refuses a file that is not a mapping, broken YAML, and a folder', async () => {
    expect(await issues('- a\n- b\n')).toContainEqual(
      expect.objectContaining({ file: 'navigation.yaml', path: '' }),
    );
    expect(await issues('main: [\n')).toContainEqual(
      expect.objectContaining({ message: expect.stringContaining('YAML-Fehler') }),
    );
    const dir = await writeTree({ 'navigation.yaml/x': 'x' });
    expect((await loadContentFromDir(dir)).ok).toBe(false);
  });
});

describe('resolveTarget', () => {
  const store = emptyStore();
  store.teams.push({ id: 'damen-1', name: 'Damen 1' } as never);
  store.pages.push({ id: 'infos', title: 'Infos' } as never);
  store.news.push({ id: '2026-12-01-derby' } as never);

  it('resolves areas', () => {
    expect(resolveTarget('area:termine', store)).toBe('/termine/');
    expect(resolveTarget('area:altersklassen', store)).toBe('/jugend/altersklassen/');
    expect(resolveTarget('area:vorstand', store)).toBe('/verein/vorstand/');
  });

  it('resolves entries', () => {
    expect(resolveTarget('team:damen-1', store)).toBe('/mannschaften/damen-1/');
    expect(resolveTarget('page:infos', store)).toBe('/infos/');
    expect(resolveTarget('news:2026-12-01-derby', store)).toBe('/aktuelles/2026-12-01-derby/');
  });

  it('appends an anchor to area and entry targets', () => {
    expect(resolveTarget('area:trainingszeiten#probetraining', store)).toBe(
      '/trainingszeiten/#probetraining',
    );
    expect(resolveTarget('page:infos#anfahrt', store)).toBe('/infos/#anfahrt');
    expect(resolveTarget('page:gibt-es-nicht#anfahrt', store)).toBeUndefined();
  });

  it('refuses malformed anchors', () => {
    expect(resolveTarget('area:termine#', store)).toBeUndefined();
    expect(resolveTarget('area:termine#Gross', store)).toBeUndefined();
    expect(resolveTarget('area:termine#a#b', store)).toBeUndefined();
    expect(resolveTarget('area:nope#x', store)).toBeUndefined();
  });

  it('keeps external links unchanged', () => {
    expect(resolveTarget('https://example.org/a?b=1', store)).toBe('https://example.org/a?b=1');
  });

  it('returns undefined for unknown targets', () => {
    expect(resolveTarget('page:gibt-es-nicht', store)).toBeUndefined();
    expect(resolveTarget('area:nope', store)).toBeUndefined();
    expect(resolveTarget('http://example.org/', store)).toBeUndefined();
    expect(resolveTarget('quatsch', store)).toBeUndefined();
  });
});

describe('DEFAULT_NAVIGATION', () => {
  it('validates against the schema unchanged', () => {
    expect(navigationSchema.parse(DEFAULT_NAVIGATION)).toEqual(DEFAULT_NAVIGATION);
  });

  it("mirrors today's header menu", () => {
    expect(DEFAULT_NAVIGATION.main.map((item) => item.label)).toEqual([
      'Verein',
      'Abteilungen',
      'Mannschaften',
      'Training',
      'Termine',
      'Aktuelles',
      'Kontakt',
    ]);
    expect(DEFAULT_NAVIGATION.footer).toEqual([{ label: 'Kontakt', target: 'area:kontakt' }]);
  });

  it('resolves completely for content-template, also with club pages', async () => {
    const result = await loadContentFromDir('content-template');
    if (!result.ok) throw new Error(JSON.stringify(result.issues));
    for (const navigation of [DEFAULT_NAVIGATION, defaultNavigation(result.store)]) {
      expect(navigationSchema.safeParse(navigation).success).toBe(true);
      const targets = [
        ...navigation.main.flatMap((item) => [
          item.target,
          ...(item.children ?? []).map((c) => c.target),
        ]),
        ...navigation.footer.map((l) => l.target),
      ].filter((t): t is string => t !== undefined);
      for (const target of targets)
        expect(resolveTarget(target, result.store), target).toBeDefined();
    }
  });

  it('puts club pages between Beiträge and Hallen like clubMenu does', () => {
    const store = emptyStore();
    store.pages.push(
      {
        id: 'geschichte',
        title: 'Geschichte',
        section: 'club',
        order: 20,
        archived: false,
        body: '',
      },
      {
        id: 'mitglied-werden',
        title: 'Mitglied werden',
        section: 'club',
        order: 10,
        archived: false,
        body: '',
      },
      { id: 'alt', title: 'Alt', section: 'club', order: 1, archived: true, body: '' },
      {
        id: 'impressum',
        title: 'Impressum',
        section: 'legal',
        order: 100,
        archived: false,
        body: '',
      },
    );
    const club = defaultNavigation(store).main[0]?.children?.map((c) => c.target);
    expect(club).toEqual([
      'area:vorstand',
      'area:beitraege',
      'page:mitglied-werden',
      'page:geschichte',
      'area:hallen',
      'area:downloads',
      'area:sponsoren',
      'page:praevention',
    ]);
  });

  it('covers every area key in the schema', () => {
    expect(AREA_KEYS).toHaveLength(14);
  });

  it('caps the club pages, not the fixed entries, when there are many', () => {
    const store = emptyStore();
    for (let n = 0; n < 15; n++) {
      store.pages.push({
        id: `seite-${String(n).padStart(2, '0')}`,
        title: `Seite ${n}`,
        section: 'club',
        order: n,
        archived: false,
        body: '',
      } as never);
    }
    const club = defaultNavigation(store).main[0]?.children?.map((c) => c.target) ?? [];
    expect(club).toHaveLength(12);
    expect(club.slice(0, 2)).toEqual(['area:vorstand', 'area:beitraege']);
    expect(club.slice(-4)).toEqual([
      'area:hallen',
      'area:downloads',
      'area:sponsoren',
      'page:praevention',
    ]);
    expect(club).toContain('page:seite-05');
    expect(club).not.toContain('page:seite-06');
    expect(navigationSchema.safeParse(defaultNavigation(store)).success).toBe(true);
  });
});
