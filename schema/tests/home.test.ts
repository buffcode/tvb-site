import { describe, expect, it } from 'vitest';
import { DEFAULT_HOME, checkHome, homeSchema } from '../src/home.ts';
import { loadContentFromDir } from '../src/node.ts';
import { resolveTarget } from '../src/navigation.ts';
import { writeTree } from './helpers.ts';

const TEAM =
  'name: Damen 1\ngender: female\nageClass: senior\nseason: 2025/26\nmatchMode: none\ncoaches: []\n';
const NEWS = '---\ntitle: Derby\ndate: 2026-12-01\n---\nText.\n';
const IMAGE = '{ file: media/hero.webp, alt: Halle }';

async function load(home: string | undefined, files: Record<string, string | Uint8Array> = {}) {
  return loadContentFromDir(
    await writeTree({ ...(home === undefined ? {} : { 'home.yaml': home }), ...files }),
  );
}

async function issues(home: string, files: Record<string, string | Uint8Array> = {}) {
  const result = await load(home, files);
  if (result.ok) throw new Error('expected issues');
  return result.issues;
}

const sections = (...lines: string[]) => `sections:\n${lines.map((l) => `  - ${l}`).join('\n')}\n`;

const VENUE = 'name: Halle\nkind: hall\nstreet: Weg 1\npostalCode: "12345"\ncity: Ort\n';
const event = (extra = '') =>
  `title: Turnier\nseries: turnier\nstart: 2026-07-11\nvenue: halle\n${extra}`;

const SERIES_MESSAGE =
  'Reihe „turnier“ hat keinen Termin. Den Abschnitt mit save_home ändern oder einen Termin der Reihe anlegen';

describe('home.yaml in loadContent', () => {
  it('loads a full home page into store.home', async () => {
    const result = await load(
      sections(
        `{ type: hero, title: Hallo, text: "Mit **Text**", image: ${IMAGE}, button: { label: Los, target: area:trainingszeiten }, variant: text }`,
        '{ type: notice, title: Halle zu, text: Kein Training., tone: warning, visibleFrom: 2026-12-20, visibleUntil: 2027-01-06 }',
        '{ type: highlight, target: "news:2026-12-01-derby", variant: compact }',
        '{ type: events, count: 2, variant: cards, series: jugendturnier }',
        '{ type: news, count: 6 }',
        '{ type: teams, group: youth }',
        `{ type: text-image, title: T, text: X, image: ${IMAGE}, imagePosition: left, button: { label: Mehr, target: "https://example.org/" } }`,
        '{ type: join, title: Mitmachen, text: Komm., button: { label: Los, target: area:kontakt } }',
        '{ type: series, series: jugendturnier }',
        '{ type: sponsors, levels: main }',
      ),
      {
        'teams/damen-1.yaml': TEAM,
        'news/2026-12-01-derby.md': NEWS,
        'media/hero.webp': 'x',
        'venues/halle.yaml':
          'name: Halle\nkind: hall\nstreet: Weg 1\npostalCode: "12345"\ncity: Ort\n',
        'events/turnier.yaml':
          'title: Turnier\nseries: jugendturnier\nstart: 2026-07-11\nvenue: halle\n',
      },
    );
    if (!result.ok) throw new Error(JSON.stringify(result.issues));
    expect(result.store.home?.sections.map((s) => s.type)).toEqual([
      'hero',
      'notice',
      'highlight',
      'events',
      'news',
      'teams',
      'text-image',
      'join',
      'series',
      'sponsors',
    ]);
  });

  it('leaves store.home undefined without the file', async () => {
    const result = await load(undefined);
    if (!result.ok) throw new Error(JSON.stringify(result.issues));
    expect(result.store.home).toBeUndefined();
  });

  it('fills the display defaults', async () => {
    const result = await load(
      sections('{ type: events }', '{ type: news }', '{ type: teams }', '{ type: sponsors }'),
    );
    if (!result.ok) throw new Error(JSON.stringify(result.issues));
    expect(result.store.home?.sections).toEqual([
      { type: 'events', count: 3, variant: 'list' },
      { type: 'news', count: 3, variant: 'cards' },
      { type: 'teams', group: 'all' },
      { type: 'sponsors', levels: 'all' },
    ]);
  });

  it('refuses 0 and more than 12 sections', async () => {
    expect(await issues('sections: []\n')).toContainEqual(
      expect.objectContaining({ path: 'sections', message: 'mindestens 1 Abschnitt' }),
    );
    const twelvePlusOne = sections(
      ...Array.from({ length: 13 }, () => '{ type: notice, title: A, text: B }'),
    );
    expect(await issues(twelvePlusOne)).toContainEqual(
      expect.objectContaining({ path: 'sections', message: 'höchstens 12 Abschnitte' }),
    );
  });

  it('accepts exactly 12 sections', async () => {
    const result = await load(
      sections(...Array.from({ length: 12 }, () => '{ type: notice, title: A, text: B }')),
    );
    expect(result.ok).toBe(true);
  });

  it.each([0, 7, 1.5])('refuses count %s', async (count) => {
    expect(await issues(sections(`{ type: events, count: ${count} }`))).toContainEqual(
      expect.objectContaining({ path: 'sections.0.count' }),
    );
  });

  it.each([
    ['hero', 'variant', 'wide'],
    ['notice', 'tone', 'error'],
    ['highlight', 'variant', 'big'],
    ['events', 'variant', 'grid'],
    ['news', 'variant', 'grid'],
    ['teams', 'group', 'kids'],
    ['sponsors', 'levels', 'some'],
  ])('refuses an unknown %s %s', async (type, field, value) => {
    const base: Record<string, string> = {
      hero: 'title: T',
      notice: 'title: T, text: X',
      highlight: 'target: "news:2026-12-01-derby"',
    };
    const found = await issues(
      sections(`{ type: ${type}, ${base[type] ? `${base[type]}, ` : ''}${field}: ${value} }`),
      {
        'news/2026-12-01-derby.md': NEWS,
      },
    );
    expect(found).toContainEqual(expect.objectContaining({ path: `sections.0.${field}` }));
  });

  it('refuses an unknown text-image position', async () => {
    expect(
      await issues(
        sections(`{ type: text-image, title: T, text: X, image: ${IMAGE}, imagePosition: top }`),
        { 'media/hero.webp': 'x' },
      ),
    ).toContainEqual(expect.objectContaining({ path: 'sections.0.imagePosition' }));
  });

  it('refuses unknown section types and unknown fields, naming the allowed types', async () => {
    const found = await issues(sections('{ type: slider }'));
    expect(found).toContainEqual(
      expect.objectContaining({
        message: expect.stringContaining('Erlaubt: hero, notice, highlight'),
      }),
    );
    expect((await issues(sections('{ type: teams, color: red }'))).length).toBeGreaterThan(0);
  });

  it('refuses a repeated events section but allows repeated notices', async () => {
    expect(await issues(sections('{ type: events }', '{ type: events }'))).toContainEqual(
      expect.objectContaining({
        path: 'sections.1.type',
        message: expect.stringContaining('nur einmal'),
      }),
    );
    const ok = await load(
      sections('{ type: notice, title: A, text: B }', '{ type: notice, title: C, text: D }'),
    );
    expect(ok.ok).toBe(true);
  });

  it.each(['hero', 'news', 'teams', 'join', 'series', 'sponsors'])(
    'refuses a repeated %s section',
    async (type) => {
      const line: Record<string, string> = {
        hero: '{ type: hero, title: T }',
        join: '{ type: join, title: T, text: X, button: { label: L, target: area:kontakt } }',
        series: '{ type: series, series: jugendturnier }',
      };
      const one = line[type] ?? `{ type: ${type} }`;
      expect((await issues(sections(one, one))).some((i) => i.path === 'sections.1.type')).toBe(
        true,
      );
    },
  );

  it('applies the markdown rules to text fields (HTML refused)', async () => {
    expect(
      await issues(sections('{ type: notice, title: A, text: "<b>fett</b>" }')),
    ).toContainEqual(
      expect.objectContaining({
        path: 'sections.0.text',
        message: expect.stringContaining('HTML'),
      }),
    );
    expect(
      (await issues(sections('{ type: hero, title: A, text: "<script>x</script>" }'))).length,
    ).toBeGreaterThan(0);
  });

  it('requires alt text on images', async () => {
    expect(
      await issues(sections('{ type: hero, title: T, image: { file: media/hero.webp } }'), {
        'media/hero.webp': 'x',
      }),
    ).toContainEqual(expect.objectContaining({ path: 'sections.0.image.alt' }));
  });

  it('refuses team and department together on news, and a team on events', async () => {
    expect(
      (await issues(sections('{ type: news, team: a, department: b }'))).map((i) => i.path),
    ).toEqual(expect.arrayContaining(['sections.0.department']));
    expect((await issues(sections('{ type: events, team: damen-1 }'))).length).toBeGreaterThan(0);
  });

  it('refuses a notice that ends before it starts and invalid dates', async () => {
    expect(
      await issues(
        sections(
          '{ type: notice, title: A, text: B, visibleFrom: 2027-01-06, visibleUntil: 2026-12-20 }',
        ),
      ),
    ).toContainEqual(expect.objectContaining({ path: 'sections.0.visibleUntil' }));
    expect(
      (await issues(sections('{ type: notice, title: A, text: B, visibleFrom: 2026-02-30 }')))
        .length,
    ).toBeGreaterThan(0);
  });

  it('refuses a highlight without an entry target', async () => {
    expect(await issues(sections('{ type: highlight, target: area:termine }'))).toContainEqual(
      expect.objectContaining({ path: 'sections.0.target' }),
    );
  });

  it('reports missing and archived targets as in the menu', async () => {
    const found = await issues(
      sections(
        '{ type: highlight, target: "news:gibt-es-nicht" }',
        '{ type: join, title: T, text: X, button: { label: L, target: "page:alt" } }',
        '{ type: hero, title: T, button: { label: L, target: "team:alt" } }',
      ),
      {
        'pages/alt.md': '---\ntitle: Alt\narchived: true\n---\nx\n',
        'teams/alt.yaml': `${TEAM}archived: true\n`,
      },
    );
    expect(found).toContainEqual({
      file: 'home.yaml',
      path: 'sections.0.target',
      message: 'Verweis ins Leere: Nachricht "gibt-es-nicht" gibt es nicht',
    });
    expect(found).toContainEqual(
      expect.objectContaining({
        path: 'sections.1.button.target',
        message: 'Seite "alt" ist archiviert',
      }),
    );
    expect(found).toContainEqual(
      expect.objectContaining({
        path: 'sections.2.button.target',
        message: 'Mannschaft "alt" ist archiviert',
      }),
    );
  });

  it('reports an archived team or department used as a news filter', async () => {
    const found = await issues(sections('{ type: news, team: alt }'), {
      'teams/alt.yaml': `${TEAM}archived: true\n`,
    });
    expect(found).toContainEqual({
      file: 'home.yaml',
      path: 'sections.0.team',
      message: 'Mannschaft "alt" ist archiviert',
    });
    const dept = await issues(sections('{ type: news, department: alt }'), {
      'departments/alt.yaml': 'name: Alt\ndescription: x\narchived: true\n',
    });
    expect(dept).toContainEqual(
      expect.objectContaining({
        path: 'sections.0.department',
        message: 'Abteilung "alt" ist archiviert',
      }),
    );
  });

  it('reports a missing team, department or image file', async () => {
    const image = `{ type: text-image, title: T, text: X, image: ${IMAGE} }`;
    const team = await issues(sections('{ type: news, team: weg }', image));
    expect(team.map((i) => i.path)).toEqual(
      expect.arrayContaining(['sections.0.team', 'sections.1.image.file']),
    );
    const department = await issues(sections('{ type: news, department: weg }'));
    expect(department.map((i) => i.path)).toContain('sections.0.department');
  });

  it('reports a series of series and events sections that no active event uses', async () => {
    const found = await issues(
      sections('{ type: series, series: turnier }', '{ type: events, series: turnier }'),
      { 'venues/halle.yaml': VENUE, 'events/turnier.yaml': event('archived: true\n') },
    );
    expect(found).toEqual([
      {
        file: 'home.yaml',
        path: 'sections.0.series',
        message: SERIES_MESSAGE,
      },
      {
        file: 'home.yaml',
        path: 'sections.1.series',
        message: SERIES_MESSAGE,
      },
    ]);
    const fine = await load(
      sections('{ type: series, series: turnier }', '{ type: events, series: turnier }'),
      { 'venues/halle.yaml': VENUE, 'events/turnier.yaml': event() },
    );
    expect(fine.ok).toBe(true);
  });

  it('refuses a file that is not a mapping or has no sections', async () => {
    expect(await issues('- a\n')).toContainEqual(
      expect.objectContaining({ file: 'home.yaml', path: '' }),
    );
    expect(await issues('')).toContainEqual(expect.objectContaining({ path: 'sections' }));
  });
});

describe('DEFAULT_HOME', () => {
  it('validates against the schema unchanged', () => {
    expect(homeSchema.parse(DEFAULT_HOME)).toEqual(DEFAULT_HOME);
  });

  it("keeps today's section order", () => {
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

  it('is accepted by loadContent for content-template and resolves completely', async () => {
    const result = await loadContentFromDir('content-template');
    if (!result.ok) throw new Error(JSON.stringify(result.issues));
    const store = { ...result.store, home: DEFAULT_HOME };
    expect(checkHome(store)).toEqual([]);
    for (const section of DEFAULT_HOME.sections) {
      if (section.type === 'hero' || section.type === 'join') {
        for (const button of [section.button, section.secondaryButton]) {
          if (button) expect(resolveTarget(button.target, store), button.target).toBeDefined();
        }
      }
    }
  });
});
