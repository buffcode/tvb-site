import { describe, expect, it } from 'vitest';
import { loadContentFromDir } from '../src/node.ts';
import { writeTree } from './helpers.ts';

const team = [
  'name: 1. Damen',
  'gender: female',
  'ageClass: senior',
  'season: 2025/26',
  'matchMode: league',
  'league: Regionalliga',
  'coaches: [trainer-damen-1]',
  'trainingSlots:',
  '  - { weekday: tue, start: "20:30", end: "22:00", venue: halle }',
  'photo: { file: media/damen-1.jpg, alt: Mannschaftsfoto }',
].join('\n');

const feeTable = (extra: string) =>
  `title: Beiträge\nrows:\n  - { category: Erwachsene, amountEur: 10, period: month }\n${extra}`;

async function issuesFor(files: Record<string, string>, options?: { withRequiredPages?: boolean }) {
  const result = await loadContentFromDir(await writeTree(files, options));
  return result.ok ? [] : result.issues;
}

describe('reference integrity', () => {
  it('reports unknown gallery files of news and pages and an unknown page image', async () => {
    const gallery = [
      'gallery:',
      '  - { file: media/turnier-1.webp, alt: Anpfiff }',
      '  - { file: media/turnier-2.webp, alt: Siegerehrung }',
    ].join('\n');
    const issues = await issuesFor({
      'news/2026-11-01-turnier.md': `---\ntitle: Turnier\ndate: 2026-11-01\n${gallery}\n---\nText\n`,
      'pages/geschichte.md': `---\ntitle: Geschichte\nimage: { file: media/heim.webp, alt: Vereinsheim }\n${gallery}\n---\nText\n`,
    });
    expect(issues.map(({ file, path }) => `${file} ${path}`)).toEqual([
      'news/2026-11-01-turnier.md gallery.0.file',
      'news/2026-11-01-turnier.md gallery.1.file',
      'pages/geschichte.md image.file',
      'pages/geschichte.md gallery.0.file',
      'pages/geschichte.md gallery.1.file',
    ]);
    expect(issues[0]?.message).toBe(
      'Verweis ins Leere: Datei "media/turnier-1.webp" gibt es nicht',
    );
  });

  it('reports unknown roles, venues and media of a team', async () => {
    expect(await issuesFor({ 'teams/damen-1.yaml': team })).toEqual([
      {
        file: 'teams/damen-1.yaml',
        path: 'coaches.0',
        message: 'Verweis ins Leere: Rolle "trainer-damen-1" gibt es nicht',
      },
      {
        file: 'teams/damen-1.yaml',
        path: 'trainingSlots.0.venue',
        message: 'Verweis ins Leere: Ort "halle" gibt es nicht',
      },
      {
        file: 'teams/damen-1.yaml',
        path: 'photo.file',
        message: 'Verweis ins Leere: Datei "media/damen-1.jpg" gibt es nicht',
      },
    ]);
  });

  it('accepts a team whose references exist', async () => {
    expect(
      await issuesFor({
        'teams/damen-1.yaml': team,
        'roles/trainer-damen-1.yaml': 'title: Trainer 1. Damen\nkind: trainer\n',
        'venues/halle.yaml':
          'name: Halle\nkind: hall\nstreet: Weg 1\npostalCode: "46149"\ncity: Oberhausen\n',
        'media/damen-1.jpg': 'jpg',
      }),
    ).toEqual([]);
  });

  it('reports unknown people of a role and unknown documents of an event', async () => {
    const issues = await issuesFor({
      'roles/vorsitz.yaml': 'title: Vorsitz\nkind: board\npeople: [niemand]\n',
      'events/turnier.yaml':
        'title: Turnier\nstart: 2026-07-11\nend: 2026-07-12\nvenue: halle\ndocuments: [regeln]\n',
    });
    expect(issues.map((i) => `${i.file} ${i.path}`)).toEqual([
      'roles/vorsitz.yaml people.0',
      'events/turnier.yaml venue',
      'events/turnier.yaml documents.0',
    ]);
  });

  it('rejects page ids that collide with fixed routes', async () => {
    expect(await issuesFor({ 'pages/kontakt.md': '---\ntitle: Kontakt\n---\nText\n' })).toEqual([
      { file: 'pages/kontakt.md', path: '', message: 'Seiten-ID "kontakt" ist reserviert' },
    ]);
  });

  it('requires imprint, privacy and prevention pages', async () => {
    expect(await issuesFor({}, { withRequiredPages: false })).toEqual([
      { file: 'pages/impressum.md', path: '', message: 'Pflichtseite fehlt' },
      { file: 'pages/datenschutz.md', path: '', message: 'Pflichtseite fehlt' },
      { file: 'pages/praevention.md', path: '', message: 'Pflichtseite fehlt' },
    ]);
  });

  it('ignores archived roles when checking for a shared mail alias', async () => {
    const issues = await issuesFor({
      'roles/jugendleitung.yaml': 'title: Jugendleitung\nkind: board\nmailAlias: jugend\n',
      'roles/jugendwart.yaml':
        'title: Jugendwart\nkind: board\nmailAlias: jugend\narchived: true\n',
    });
    expect(issues).toEqual([]);
  });

  it('reports a mail alias that two roles share', async () => {
    const issues = await issuesFor({
      'roles/jugendleitung.yaml': 'title: Jugendleitung\nkind: board\nmailAlias: jugend\n',
      'roles/jugendwart.yaml': 'title: Jugendwart\nkind: board\nmailAlias: jugend\n',
      'roles/vorsitz.yaml': 'title: Vorsitz\nkind: board\nmailAlias: vorstand\n',
    });
    expect(issues).toEqual([
      {
        file: 'roles/jugendwart.yaml',
        path: 'mailAlias',
        message: 'Mailadresse „jugend“ ist schon der Rolle „Jugendleitung“ zugeordnet',
      },
    ]);
  });

  it('checks that a fee table replaces an existing other table', async () => {
    const issues = await issuesFor({
      'fees/beitraege.yaml': feeTable(''),
      'fees/beitraege-2027.yaml': feeTable('validFrom: 2027-01-01\nreplaces: beitraege\n'),
      'fees/neu.yaml': feeTable('validFrom: 2027-01-01\nreplaces: gibt-es-nicht\n'),
      'fees/selbst.yaml': feeTable('validFrom: 2027-01-01\nreplaces: selbst\n'),
    });
    expect(issues).toEqual([
      {
        file: 'fees/neu.yaml',
        path: 'replaces',
        message: 'Verweis ins Leere: Beitragstabelle "gibt-es-nicht" gibt es nicht',
      },
      {
        file: 'fees/selbst.yaml',
        path: 'replaces',
        message:
          'Eine Beitragstabelle kann sich nicht selbst ersetzen; entferne replaces oder gib die ID der bisherigen Tabelle an',
      },
    ]);
  });

  it('refuses replaces without validFrom', async () => {
    const issues = await issuesFor({
      'fees/beitraege.yaml': feeTable(''),
      'fees/neu.yaml': feeTable('replaces: beitraege\n'),
    });
    expect(issues).toEqual([
      {
        file: 'fees/neu.yaml',
        path: 'replaces',
        message:
          'replaces braucht validFrom: gib den ersten Tag an, ab dem diese Tabelle die Tabelle "beitraege" ersetzt, oder entferne replaces',
      },
    ]);
  });

  it('refuses fee tables that replace each other in a circle', async () => {
    const issues = await issuesFor({
      'fees/a.yaml': feeTable('validFrom: 2027-01-01\nreplaces: b\n'),
      'fees/b.yaml': feeTable('validFrom: 2027-01-01\nreplaces: a\n'),
      'fees/c.yaml': feeTable('validFrom: 2027-01-01\nreplaces: d\n'),
      'fees/d.yaml': feeTable('validFrom: 2027-01-01\nreplaces: e\n'),
      'fees/e.yaml': feeTable('validFrom: 2027-01-01\nreplaces: c\n'),
      'fees/f.yaml': feeTable('validFrom: 2027-01-01\nreplaces: a\n'),
    });
    expect(issues.map(({ file, message }) => `${file}: ${message}`)).toEqual([
      'fees/a.yaml: Beitragstabellen ersetzen sich im Kreis (a → b → a); entferne replaces bei einer von ihnen',
      'fees/b.yaml: Beitragstabellen ersetzen sich im Kreis (b → a → b); entferne replaces bei einer von ihnen',
      'fees/c.yaml: Beitragstabellen ersetzen sich im Kreis (c → d → e → c); entferne replaces bei einer von ihnen',
      'fees/d.yaml: Beitragstabellen ersetzen sich im Kreis (d → e → c → d); entferne replaces bei einer von ihnen',
      'fees/e.yaml: Beitragstabellen ersetzen sich im Kreis (e → c → d → e); entferne replaces bei einer von ihnen',
    ]);
  });
});
