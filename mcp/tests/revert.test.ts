import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { git } from '../src/git.ts';
import type { LocalGitBackend } from '../src/local-backend.ts';
import { revertChanges } from '../src/revert.ts';
import { createTestPoc, TEMPLATE_DIR } from './helpers.ts';

const AUTHOR = { name: 'Erika Muster', email: 'erika@example.org' };
const BRANCH = 'draft/erika';
const decode = (bytes: string | Uint8Array) =>
  typeof bytes === 'string' ? bytes : new TextDecoder().decode(bytes);
/** Like `decode`, but keeps a byte order mark. */
const decodeWithBom = (bytes: string | Uint8Array) =>
  typeof bytes === 'string' ? bytes : new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);

/** Commits `writes` on the draft; returns the new head. */
async function commit(backend: LocalGitBackend, writes: { path: string; content: string }[]) {
  const parent = (await backend.head(BRANCH))!;
  return backend.commit({
    branch: BRANCH,
    expectedParent: parent,
    author: AUTHOR,
    message: 'x',
    writes,
    deletes: [],
  });
}

const KIGA = await readFile(join(TEMPLATE_DIR, 'teams/kiga.yaml'), 'utf8');

/** The template's kiga team with `from` replaced by `to`, applied in order. */
function kiga(...edits: [string, string][]): string {
  let text = KIGA;
  for (const [from, to] of edits) {
    if (!text.includes(from)) throw new Error(`${from} fehlt`);
    text = text.replace(from, to);
  }
  return text;
}

/**
 * Publishes commit A (the kiga team with `published`), then changes the draft to `draft` and
 * reverts A on it.
 */
async function revertOnDraft(published: [string, string][], draft: [string, string][]) {
  const { backend } = await createTestPoc();
  await backend.createBranch(BRANCH, 'main');
  const a = await commit(backend, [{ path: 'teams/kiga.yaml', content: kiga(...published) }]);
  await backend.merge(BRANCH, a, 'main');
  await commit(backend, [{ path: 'teams/kiga.yaml', content: kiga(...published, ...draft) }]);
  const result = await revertChanges(backend, (await backend.snapshot(BRANCH))!, a);
  return { result };
}

/** Binary content: a NUL byte, then `values`, then three lines. */
const bytes = (...values: number[]) => new Uint8Array([0, ...values, 10, 1, 10, 2, 10]);

const NAME: [string, string] = ['name: KiGa-Liga', 'name: KiGa-Liga Neu'];

describe('revertChanges', () => {
  it('undoes an added file', async () => {
    const { backend } = await createTestPoc();
    const main = (await backend.head('main'))!;
    await backend.createBranch('draft/erika', 'main');
    const added = await backend.commit({
      branch: 'draft/erika',
      expectedParent: main,
      author: AUTHOR,
      message: 'a',
      writes: [{ path: 'teams/neu.yaml', content: 'name: Neu\n' }],
      deletes: [],
    });
    await backend.merge('draft/erika', added, 'main');
    const base = (await backend.snapshot('draft/erika'))!;
    const result = await revertChanges(backend, base, added);
    expect(result).toEqual({ ok: true, writes: [], deletes: ['teams/neu.yaml'] });
  });

  it('reports a conflict when the draft changed the file again', async () => {
    const { backend } = await createTestPoc();
    const main = (await backend.head('main'))!;
    await backend.createBranch('draft/erika', 'main');
    const first = await backend.commit({
      branch: 'draft/erika',
      expectedParent: main,
      author: AUTHOR,
      message: 'a',
      writes: [{ path: 'teams/neu.yaml', content: 'name: Neu\n' }],
      deletes: [],
    });
    await backend.merge('draft/erika', first, 'main');
    await backend.commit({
      branch: 'draft/erika',
      expectedParent: first,
      author: AUTHOR,
      message: 'b',
      writes: [{ path: 'teams/neu.yaml', content: 'name: Neuer\n' }],
      deletes: [],
    });
    const base = (await backend.snapshot('draft/erika'))!;
    expect(await revertChanges(backend, base, first)).toEqual({ ok: false });
  });

  it('leaves a file alone that the draft already put back', async () => {
    const { backend } = await createTestPoc();
    const main = (await backend.head('main'))!;
    await backend.createBranch('draft/erika', 'main');
    const added = await backend.commit({
      branch: 'draft/erika',
      expectedParent: main,
      author: AUTHOR,
      message: 'a',
      writes: [{ path: 'teams/neu.yaml', content: 'name: Neu\n' }],
      deletes: [],
    });
    await backend.merge('draft/erika', added, 'main');
    await backend.commit({
      branch: 'draft/erika',
      expectedParent: added,
      author: AUTHOR,
      message: 'b',
      writes: [],
      deletes: ['teams/neu.yaml'],
    });
    const base = (await backend.snapshot('draft/erika'))!;
    expect(await revertChanges(backend, base, added)).toEqual({
      ok: true,
      writes: [],
      deletes: [],
    });
  });

  it('restores a changed file', async () => {
    const { backend } = await createTestPoc();
    await backend.createBranch(BRANCH, 'main');
    const before = kiga();
    const changed = await commit(backend, [{ path: 'teams/kiga.yaml', content: kiga(NAME) }]);
    await backend.merge(BRANCH, changed, 'main');
    const result = await revertChanges(backend, (await backend.snapshot(BRANCH))!, changed);
    expect(result.ok && result.deletes).toEqual([]);
    expect(result.ok && result.writes.map((w) => [w.path, decode(w.content)])).toEqual([
      ['teams/kiga.yaml', before],
    ]);
  });

  it('merges a revert with later draft changes to other lines of the same file', async () => {
    const order: [string, string] = ['order: 90', 'order: 95'];
    const { result } = await revertOnDraft([NAME], [order]);
    expect(result.ok && result.writes.map((w) => [w.path, decode(w.content)])).toEqual([
      ['teams/kiga.yaml', kiga(order)],
    ]);
  });

  it('merges when the draft changed a line two lines away', async () => {
    const season: [string, string] = ['season: 2025/26', 'season: 2026/27'];
    const { result } = await revertOnDraft([NAME], [season]);
    expect(result.ok && result.writes.map((w) => decode(w.content))).toEqual([kiga(season)]);
  });

  it('merges a training slot change with a later change of the photo text', async () => {
    const start: [string, string] = ["start: '10:00'", "start: '09:30'"];
    const alt: [string, string] = ['alt: Bunte', 'alt: Viele bunte'];
    const { result } = await revertOnDraft([start], [alt]);
    expect(result.ok && result.writes.map((w) => decode(w.content))).toEqual([kiga(alt)]);
  });

  it('reports a conflict when the draft changed the adjacent line', async () => {
    const { result } = await revertOnDraft([NAME], [['gender: mixed', 'gender: female']]);
    expect(result).toEqual({ ok: false });
  });

  it('reports a conflict when the draft appended after the appended lines', async () => {
    const { backend } = await createTestPoc();
    await backend.createBranch(BRANCH, 'main');
    const redirects = 'redirects:\n  - from: /alt\n    to: /pages/geschichte\n';
    await commit(backend, [{ path: 'notes.txt', content: redirects }]);
    const a = await commit(backend, [
      { path: 'notes.txt', content: `${redirects}  - from: /a\n    to: /pages/a\n` },
    ]);
    await backend.merge(BRANCH, a, 'main');
    await commit(backend, [
      {
        path: 'notes.txt',
        content: `${redirects}  - from: /a\n    to: /pages/a\n  - from: /b\n    to: /pages/b\n`,
      },
    ]);
    expect(await revertChanges(backend, (await backend.snapshot(BRANCH))!, a)).toEqual({
      ok: false,
    });
  });

  it('keeps the whole-file rule for binary files', async () => {
    const { backend } = await createTestPoc();
    await backend.createBranch(BRANCH, 'main');
    const write = async (content: Uint8Array) => {
      const parent = (await backend.head(BRANCH))!;
      return backend.commit({
        branch: BRANCH,
        expectedParent: parent,
        author: AUTHOR,
        message: 'x',
        writes: [{ path: 'media/x.bin', content }],
        deletes: [],
      });
    };
    await write(bytes(1));
    const a = await write(bytes(2));
    await backend.merge(BRANCH, a, 'main');
    await write(new Uint8Array([0, 2, 10, 1, 10, 3, 10]));
    expect(await revertChanges(backend, (await backend.snapshot(BRANCH))!, a)).toEqual({
      ok: false,
    });
  });

  it('keeps a UTF-8 byte order mark when it merges', async () => {
    const { backend } = await createTestPoc();
    await backend.createBranch(BRANCH, 'main');
    const bom = '\uFEFF';
    await commit(backend, [{ path: 'teams/bom.yaml', content: `${bom}a\nb\nc\nd\ne\n` }]);
    const a = await commit(backend, [{ path: 'teams/bom.yaml', content: `${bom}a\nB\nc\nd\ne\n` }]);
    await backend.merge(BRANCH, a, 'main');
    await commit(backend, [{ path: 'teams/bom.yaml', content: `${bom}a\nB\nc\nd\nE\n` }]);
    const result = await revertChanges(backend, (await backend.snapshot(BRANCH))!, a);
    expect(result.ok && result.writes.map((w) => [w.path, decodeWithBom(w.content)])).toEqual([
      ['teams/bom.yaml', `${bom}a\nb\nc\nd\nE\n`],
    ]);
  });

  it('reports a conflict for a merge commit', async () => {
    const { backend, contentDir } = await createTestPoc();
    await git(contentDir, ['checkout', '-q', '-b', 'seite']);
    await git(contentDir, [
      'commit',
      '-q',
      '--allow-empty',
      '-m',
      'Seite',
      '--author',
      'X <x@localhost>',
    ]);
    await git(contentDir, ['checkout', '-q', 'main']);
    await git(contentDir, [
      'commit',
      '-q',
      '--allow-empty',
      '-m',
      'Haupt',
      '--author',
      'X <x@localhost>',
    ]);
    await git(contentDir, [
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@localhost',
      'merge',
      '-q',
      '--no-ff',
      '-m',
      'Zusammenführung',
      'seite',
    ]);
    const merge = (await backend.head('main'))!;
    await backend.createBranch(BRANCH, 'main');
    expect(await revertChanges(backend, (await backend.snapshot(BRANCH))!, merge)).toEqual({
      ok: false,
    });
  });
});
