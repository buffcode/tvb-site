import { describe, expect, it } from 'vitest';
import { loadContentFromDir } from '../src/node.ts';
import { entryAddress, redirectSchema } from '../src/redirects.ts';
import { writeTree } from './helpers.ts';

const TEAM =
  'name: Damen 1\ngender: female\nageClass: senior\nseason: 2025/26\nmatchMode: none\ncoaches: []\n';

async function load(redirects: string | undefined, files: Record<string, string> = {}) {
  const dir = await writeTree({
    ...(redirects === undefined ? {} : { 'redirects.yaml': redirects }),
    ...files,
  });
  return loadContentFromDir(dir);
}

async function issues(redirects: string, files: Record<string, string> = {}) {
  const result = await load(redirects, files);
  if (result.ok) throw new Error('expected issues');
  return result.issues;
}

describe('redirectSchema', () => {
  it('accepts site paths and https targets', () => {
    expect(redirectSchema.safeParse({ from: '/alt/', to: '/neu/' }).success).toBe(true);
    expect(redirectSchema.safeParse({ from: '/index.php/verein', to: '/verein/' }).success).toBe(
      true,
    );
    expect(redirectSchema.safeParse({ from: '/alt/', to: 'https://example.org/x' }).success).toBe(
      true,
    );
  });

  it.each([
    ['alt', '/neu/'],
    ['//alt/', '/neu/'],
    ['/a//b/', '/neu/'],
    ['/alt/?x=1', '/neu/'],
    ['/alt/#a', '/neu/'],
    ['/alt neu/', '/neu/'],
    ['/', '/neu/'],
  ])('refuses the source %s', (from, to) => {
    expect(redirectSchema.safeParse({ from, to }).success).toBe(false);
  });

  it.each(['neu', '//evil.example/', 'http://example.org/', 'javascript:alert(1)', '/a b/'])(
    'refuses the target %s',
    (to) => {
      expect(redirectSchema.safeParse({ from: '/alt/', to }).success).toBe(false);
    },
  );

  it('refuses unknown fields', () => {
    expect(redirectSchema.safeParse({ from: '/a/', to: '/b/', status: 302 }).success).toBe(false);
  });
});

describe('entryAddress', () => {
  it('maps entries to their public address', () => {
    expect(entryAddress('teams', 'damen-1')).toBe('/mannschaften/damen-1/');
    expect(entryAddress('departments', 'tischtennis')).toBe('/abteilungen/tischtennis/');
    expect(entryAddress('news', '2026-11-01-x')).toBe('/aktuelles/2026-11-01-x/');
    expect(entryAddress('events', 'turnier')).toBe('/termine/turnier/');
    expect(entryAddress('pages', 'ueber-uns')).toBe('/ueber-uns/');
    expect(entryAddress('venues', 'halle')).toBeUndefined();
  });
});

describe('redirects.yaml', () => {
  it('is optional', async () => {
    const result = await load(undefined);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.store.redirects).toEqual([]);
  });

  it('loads a list; an empty file means no redirects', async () => {
    const result = await load(
      '- from: /alt/\n  to: /neu/\n- from: /a/\n  to: https://example.org/\n',
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.store.redirects).toEqual([
        { from: '/alt/', to: '/neu/' },
        { from: '/a/', to: 'https://example.org/' },
      ]);
    }
    const empty = await load('');
    expect(empty.ok).toBe(true);
    const list = await load('[]\n');
    expect(list.ok).toBe(true);
  });

  it('reports a file that is not a list', async () => {
    expect(await issues('from: /a/\nto: /b/\n')).toEqual([
      expect.objectContaining({
        file: 'redirects.yaml',
        message: expect.stringContaining('Liste'),
      }),
    ]);
  });

  it('reports field problems with the item index', async () => {
    const found = await issues('- from: /ok/\n  to: /b/\n- from: kaputt\n  to: /b/\n');
    expect(found).toEqual([expect.objectContaining({ file: 'redirects.yaml', path: '1.from' })]);
  });

  it('refuses a duplicate source, also with a trailing slash', async () => {
    const found = await issues('- from: /a/\n  to: /x/\n- from: /a\n  to: /y/\n');
    expect(found).toEqual([
      expect.objectContaining({
        file: 'redirects.yaml',
        path: '1.from',
        message: expect.stringContaining('schon'),
      }),
    ]);
  });

  it('refuses chains and loops', async () => {
    const chain = await issues('- from: /a/\n  to: /b/\n- from: /b/\n  to: /c/\n');
    expect(chain).toEqual([
      expect.objectContaining({
        path: '0.to',
        message: expect.stringContaining('Kette'),
      }),
    ]);
    const loop = await issues('- from: /a/\n  to: /a/\n');
    expect(loop).toEqual([expect.objectContaining({ path: '0.to' })]);
  });

  it('refuses a source that is the address of a live entry or a fixed page', async () => {
    const team = TEAM;
    const found = await issues(
      '- from: /mannschaften/damen-1/\n  to: /\n- from: /aktuelles/\n  to: /\n- from: /impressum/\n  to: /\n',
      { 'teams/damen-1.yaml': team },
    );
    expect(found.map((issue) => issue.path)).toEqual(['0.from', '1.from', '2.from']);
  });

  it('allows the address of an archived entry (the archive redirect)', async () => {
    const team = `${TEAM}archived: true\n`;
    const result = await load('- from: /mannschaften/damen-1/\n  to: /mannschaften/\n', {
      'teams/damen-1.yaml': team,
    });
    if (!result.ok) throw new Error(JSON.stringify(result.issues));
    expect(result.ok).toBe(true);
  });

  it('refuses a symlink or folder named redirects.yaml', async () => {
    const dir = await writeTree({ 'redirects.yaml/x': 'x' });
    const result = await loadContentFromDir(dir);
    expect(result.ok).toBe(false);
  });
});
