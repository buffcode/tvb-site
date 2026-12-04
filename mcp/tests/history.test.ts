import { describe, expect, it } from 'vitest';
import { directorySource, loadContentFromDir } from '@tvb/schema/node';
import { readEntry } from '../src/content-files.ts';
import { git } from '../src/git.ts';
import { getHistory, revertChange } from '../src/tools/history.ts';
import { archiveContent } from '../src/tools/archive.ts';
import { renameContent } from '../src/tools/rename.ts';
import { saveNews } from '../src/tools/save-news.ts';
import { saveTeam } from '../src/tools/save-team.ts';
import { createTestPoc } from './helpers.ts';
import { resultText } from '../src/result.ts';

const text = resultText;

type Poc = Awaited<ReturnType<typeof createTestPoc>>;

async function publish({ repo }: Poc): Promise<void> {
  await repo.publish(await repo.head());
}

async function shortId(poc: Poc, subject: string): Promise<string> {
  const out = await git(poc.contentDir, ['log', 'main', '--format=%h %s']);
  const line = out.split('\n').find((l) => l.includes(subject));
  if (!line) throw new Error(`no commit ${subject}`);
  return line.split(' ')[0] ?? '';
}

describe('get_history', () => {
  it('lists live commits with date, author, subject, changed entries and a short id', async () => {
    const poc = await createTestPoc();
    await saveTeam(poc.ctx, { id: 'damen-1', league: 'Oberliga' });
    await publish(poc);
    const result = await getHistory(poc.ctx, {});
    expect(result.isError).toBeUndefined();
    const out = text(result);
    const id = await shortId(poc, 'damen-1');
    expect(out).toContain(id);
    expect(out).toMatch(/\d{2}\.\d{2}\.\d{4} \d{2}:\d{2}/);
    expect(out).toContain('Erika Muster');
    expect(out).toContain('Mannschaft damen-1 (geändert)');
    expect(out).toContain('revert_change');
  });

  it('does not show unpublished draft commits', async () => {
    const poc = await createTestPoc();
    await saveTeam(poc.ctx, { id: 'damen-1', league: 'Oberliga' });
    expect(text(await getHistory(poc.ctx, {}))).not.toContain('Mannschaft damen-1');
  });

  it('honours limit and filters by collection and entry, following renames', async () => {
    const poc = await createTestPoc();
    await saveTeam(poc.ctx, { id: 'damen-1', league: 'Oberliga' });
    await saveTeam(poc.ctx, { id: 'kiga', name: 'Kiga neu' });
    await renameContent(poc.ctx, { collection: 'teams', id: 'damen-1', newId: 'damen-eins' });
    await publish(poc);
    const one = text(await getHistory(poc.ctx, { limit: 1 }));
    expect(one.split('\n').filter((l) => l.startsWith('- '))).toHaveLength(1);

    const entry = text(await getHistory(poc.ctx, { collection: 'teams', id: 'damen-eins' }));
    expect(entry).toContain('ID damen-1 → damen-eins');
    expect(entry).toContain('Mannschaft damen-1 (geändert)');
    expect(entry).not.toContain('Kiga neu');

    const teams = text(await getHistory(poc.ctx, { collection: 'teams' }));
    expect(teams).toContain('Kiga neu');
    const pages = text(await getHistory(poc.ctx, { collection: 'pages' }));
    expect(pages).not.toContain('Kiga neu');
  });

  it('refuses an id without a collection', async () => {
    const { ctx } = await createTestPoc();
    const result = await getHistory(ctx, { id: 'damen-1' });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('collection');
  });
});

describe('revert_change', () => {
  it('reverts a live commit in the draft with the editor as author and leaves live alone', async () => {
    const poc = await createTestPoc();
    const { ctx, repo, draftDir } = poc;
    await saveTeam(ctx, { id: 'kiga', name: 'Kiga neu' });
    await publish(poc);
    const id = await shortId(poc, 'Kiga neu');
    const liveBefore = await git(poc.contentDir, ['rev-parse', 'main']);
    const result = await revertChange(ctx, { commit: id });
    expect(result.isError).toBeUndefined();
    expect(text(result)).toContain('publish_draft');
    expect((await readEntry(directorySource(draftDir), 'teams', 'kiga'))?.data.name).toBe(
      'KiGa-Liga',
    );
    expect(await git(poc.contentDir, ['rev-parse', 'main'])).toBe(liveBefore);
    expect(await git(draftDir, ['log', '-1', '--format=%an <%ae>'])).toBe(
      'Erika Muster <erika@example.org>',
    );
    expect(await git(draftDir, ['status', '--porcelain'])).toBe('');
    expect(await repo.changes()).toHaveLength(1);
    expect((await loadContentFromDir(draftDir)).ok).toBe(true);
  });

  it('reverts a rename together with its redirect', async () => {
    const poc = await createTestPoc();
    await renameContent(poc.ctx, { collection: 'pages', id: 'geschichte', newId: 'chronik' });
    await publish(poc);
    const id = await shortId(poc, 'ID geschichte');
    const result = await revertChange(poc.ctx, { commit: id });
    expect(result.isError).toBeUndefined();
    expect(await readEntry(directorySource(poc.draftDir), 'pages', 'geschichte')).toBeDefined();
    expect(await readEntry(directorySource(poc.draftDir), 'pages', 'chronik')).toBeUndefined();
    expect((await loadContentFromDir(poc.draftDir)).ok).toBe(true);
  });

  it('aborts cleanly on a conflict', async () => {
    const poc = await createTestPoc();
    await saveTeam(poc.ctx, { id: 'kiga', name: 'Eins' });
    await publish(poc);
    const id = await shortId(poc, 'Eins');
    await saveTeam(poc.ctx, { id: 'kiga', name: 'Zwei' });
    await publish(poc);
    const before = await poc.repo.head();
    const result = await revertChange(poc.ctx, { commit: id });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('Konflikt');
    expect(await poc.repo.head()).toBe(before);
    expect(await git(poc.draftDir, ['status', '--porcelain'])).toBe('');
    expect((await readEntry(directorySource(poc.draftDir), 'teams', 'kiga'))?.data.name).toBe(
      'Zwei',
    );
  });

  it('aborts cleanly when the result is invalid', async () => {
    const poc = await createTestPoc();
    await saveNews(poc.ctx, { title: 'Neu', date: '2026-12-01', text: 'Text' });
    await publish(poc);
    // the template commit itself: reverting it removes the required pages
    const root = await git(poc.contentDir, ['rev-list', '--max-parents=0', 'main']);
    const before = await poc.repo.head();
    const result = await revertChange(poc.ctx, { commit: root });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('ungültig');
    expect(await poc.repo.head()).toBe(before);
    expect(await git(poc.draftDir, ['status', '--porcelain'])).toBe('');
  });

  it('refuses malformed ids, unknown commits and commits that are not on main', async () => {
    const poc = await createTestPoc();
    await saveTeam(poc.ctx, { id: 'kiga', name: 'Nur Entwurf' });
    for (const commit of ['--abort', 'xyz', '', 'HEAD', 'deadbeefdeadbeef']) {
      const result = await revertChange(poc.ctx, { commit });
      expect(result.isError, commit).toBe(true);
    }
    const head = (await poc.repo.head()).slice(0, 8);
    const result = await revertChange(poc.ctx, { commit: head });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('Live');
    expect(await git(poc.draftDir, ['status', '--porcelain'])).toBe('');
  });

  it('keeps archive redirects consistent when an archive commit is reverted', async () => {
    const poc = await createTestPoc();
    await archiveContent(poc.ctx, { collection: 'teams', id: 'kiga' });
    await publish(poc);
    const id = await shortId(poc, 'KiGa-Liga');
    const result = await revertChange(poc.ctx, { commit: id });
    expect(result.isError).toBeUndefined();
    expect((await loadContentFromDir(poc.draftDir)).ok).toBe(true);
  });

  it('merges a revert with a later draft change to another line of the same entry', async () => {
    const poc = await createTestPoc();
    await saveTeam(poc.ctx, { id: 'kiga', name: 'Kiga neu' });
    await publish(poc);
    const id = await shortId(poc, 'Kiga neu');
    await saveTeam(poc.ctx, { id: 'kiga', order: 95 });
    const result = await revertChange(poc.ctx, { commit: id });
    expect(result.isError).toBeUndefined();
    expect(text(result)).toContain('im Entwurf zurückgenommen');
    const data = (await readEntry(directorySource(poc.draftDir), 'teams', 'kiga'))?.data;
    expect(data?.name).toBe('KiGa-Liga');
    expect(data?.order).toBe(95);
  });

  it('refuses with the conflict text when the draft changed the adjacent line', async () => {
    const poc = await createTestPoc();
    await saveTeam(poc.ctx, { id: 'kiga', name: 'Kiga neu' });
    await publish(poc);
    const id = await shortId(poc, 'Kiga neu');
    await saveTeam(poc.ctx, { id: 'kiga', gender: 'female' });
    const before = await poc.repo.head();
    const result = await revertChange(poc.ctx, { commit: id });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('Konflikt mit späteren Änderungen');
    expect(await poc.repo.head()).toBe(before);
  });

  it('refuses a merge commit with the conflict text', async () => {
    const poc = await createTestPoc();
    const dir = poc.contentDir;
    await git(dir, ['checkout', '-q', '-b', 'seite']);
    await git(dir, ['commit', '-q', '--allow-empty', '-m', 'Seite', '--author', 'X <x@localhost>']);
    await git(dir, ['checkout', '-q', 'main']);
    await git(dir, ['commit', '-q', '--allow-empty', '-m', 'Haupt', '--author', 'X <x@localhost>']);
    await git(dir, [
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
    const merge = await git(dir, ['rev-parse', 'main']);
    const result = await revertChange(poc.ctx, { commit: merge.slice(0, 8) });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('Konflikt mit späteren Änderungen');
  });
});
