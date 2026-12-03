import { describe, expect, it } from 'vitest';
import { loadContentFromDir } from '../src/node.ts';
import { noticeSchema } from '../src/types.ts';
import { writeTree } from './helpers.ts';

const base = { title: 'Halle gesperrt', text: 'Kein Training.', scope: { global: true } };

const issues = (data: Record<string, unknown>) => {
  const result = noticeSchema.safeParse(data);
  return result.success ? [] : result.error.issues.map((issue) => issue.message);
};

describe('noticeSchema', () => {
  it('fills the defaults of tone, scope and archived', () => {
    const result = noticeSchema.parse({ ...base, scope: { venues: ['halle'] } });
    expect(result).toEqual({
      title: 'Halle gesperrt',
      text: 'Kein Training.',
      tone: 'info',
      scope: { global: false, teams: [], departments: [], venues: ['halle'] },
      archived: false,
    });
  });

  it('accepts a global notice without lists and open ends', () => {
    expect(issues(base)).toEqual([]);
    expect(issues({ ...base, from: '2026-12-20' })).toEqual([]);
    expect(issues({ ...base, to: '2026-12-20' })).toEqual([]);
  });

  it('needs at least one scope and says which ones exist', () => {
    expect(issues({ ...base, scope: {} })).toEqual([
      'Bereich fehlt: global true oder mindestens eine Mannschaft (teams), Abteilung (departments) oder einen Ort (venues) angeben',
    ]);
    expect(issues({ title: 'X', text: 'Y' })).toEqual([
      'Bereich (scope) fehlt: global true oder Listen teams, departments, venues angeben',
    ]);
  });

  it('refuses an end before the start', () => {
    expect(issues({ ...base, from: '2026-12-20', to: '2026-12-19' })).toEqual([
      'Ende (to) liegt vor dem Beginn (from)',
    ]);
    expect(issues({ ...base, from: '2026-12-20', to: '2026-12-20' })).toEqual([]);
  });

  it('checks title, text, tone and Markdown', () => {
    expect(issues({ ...base, title: '' })).toEqual(['Titel fehlt']);
    expect(issues({ ...base, title: 'x'.repeat(121) })).toEqual(['höchstens 120 Zeichen']);
    expect(issues({ ...base, text: '' })).toEqual(['Text fehlt']);
    expect(issues({ ...base, tone: 'danger' })).toHaveLength(1);
    expect(issues({ ...base, text: 'Zeile<br>zwei' })[0]).toMatch(/HTML ist nicht erlaubt/);
  });

  it('rejects unknown fields', () => {
    expect(issues({ ...base, color: 'red' })).toHaveLength(1);
    expect(issues({ ...base, scope: { global: true, rooms: [] } })).toHaveLength(1);
  });
});

const venue = 'name: Halle\nkind: hall\nstreet: Weg 1\npostalCode: "46149"\ncity: Oberhausen\n';
const team = [
  'name: 1. Damen',
  'gender: female',
  'ageClass: senior',
  'season: 2025/26',
  'matchMode: none',
].join('\n');
const department = 'name: Tischtennis\ndescription: Platte und Ball\n';

async function issuesFor(files: Record<string, string>) {
  const result = await loadContentFromDir(await writeTree(files));
  return result.ok ? [] : result.issues;
}

const notice = (scope: string, extra = '') =>
  `title: Halle gesperrt\ntext: Kein Training.\nscope: ${scope}\n${extra}`;

describe('notice references', () => {
  it('accepts existing teams, departments and venues', async () => {
    expect(
      await issuesFor({
        'venues/halle.yaml': venue,
        'teams/damen-1.yaml': team,
        'departments/tischtennis.yaml': department,
        'notices/halle-gesperrt.yaml': notice(
          '{ teams: [damen-1], departments: [tischtennis], venues: [halle] }',
        ),
      }),
    ).toEqual([]);
  });

  it('reports unknown ids', async () => {
    expect(
      await issuesFor({
        'notices/halle-gesperrt.yaml': notice(
          '{ teams: [damen-1], departments: [tischtennis], venues: [halle] }',
        ),
      }),
    ).toEqual([
      {
        file: 'notices/halle-gesperrt.yaml',
        path: 'scope.teams.0',
        message: 'Verweis ins Leere: Mannschaft "damen-1" gibt es nicht',
      },
      {
        file: 'notices/halle-gesperrt.yaml',
        path: 'scope.departments.0',
        message: 'Verweis ins Leere: Abteilung "tischtennis" gibt es nicht',
      },
      {
        file: 'notices/halle-gesperrt.yaml',
        path: 'scope.venues.0',
        message: 'Verweis ins Leere: Ort "halle" gibt es nicht',
      },
    ]);
  });

  it('reports archived ids of an active notice', async () => {
    expect(
      await issuesFor({
        'venues/halle.yaml': `${venue}archived: true\n`,
        'teams/damen-1.yaml': `${team}\narchived: true\n`,
        'notices/halle-gesperrt.yaml': notice('{ teams: [damen-1], venues: [halle] }'),
      }),
    ).toEqual([
      {
        file: 'notices/halle-gesperrt.yaml',
        path: 'scope.teams.0',
        message: 'Verweis ins Leere: Mannschaft "damen-1" ist archiviert',
      },
      {
        file: 'notices/halle-gesperrt.yaml',
        path: 'scope.venues.0',
        message: 'Verweis ins Leere: Ort "halle" ist archiviert',
      },
    ]);
  });

  it('lets an archived notice keep archived ids', async () => {
    expect(
      await issuesFor({
        'venues/halle.yaml': `${venue}archived: true\n`,
        'notices/halle-gesperrt.yaml': notice('{ venues: [halle] }', 'archived: true\n'),
      }),
    ).toEqual([]);
  });

  it('loads notices into the store', async () => {
    const result = await loadContentFromDir(
      await writeTree({ 'notices/ferien.yaml': notice('{ global: true }', 'tone: warning\n') }),
    );
    expect(result.ok && result.store.notices).toEqual([
      expect.objectContaining({ id: 'ferien', tone: 'warning', scope: expect.anything() }),
    ]);
  });
});
