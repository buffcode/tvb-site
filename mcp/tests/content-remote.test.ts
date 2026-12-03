import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ContentRepo } from '../src/content-repo.ts';
import { git } from '../src/git.ts';
import { resultText } from '../src/result.ts';
import { statusFile } from '../src/status.ts';
import { getPreview, publishDraft } from '../src/tools/draft.ts';
import { saveNews } from '../src/tools/save-news.ts';
import { createTestPoc, editor } from './helpers.ts';

async function withRemote() {
  const poc = await createTestPoc();
  const remote = join(await mkdtemp(join(tmpdir(), 'tvb-remote-')), 'tvb-content.git');
  await git(poc.contentDir, ['init', '-q', '--bare', remote]);
  await git(poc.contentDir, ['push', '-q', remote, 'main']);
  const repo = new ContentRepo(poc.pocDir, editor, { remote });
  const config = { ...poc.config, contentRemote: remote };
  return { ...poc, remote, repo, ctx: { config, repo } };
}

const remoteHead = (remote: string, ref: string) =>
  git(remote, ['rev-parse', '--verify', '-q', `refs/heads/${ref}`]).catch(() => '');

async function greenBuild(pocDir: string, commit: string) {
  const path = statusFile(pocDir, 'draft/erika-muster');
  await mkdir(dirname(path), { recursive: true });
  await writeFile(
    path,
    JSON.stringify({ updatedAt: new Date().toISOString(), commit, state: 'ok' }),
  );
}

describe('ContentRepo with a remote', () => {
  it('pushes every draft commit to draft/<slug>', async () => {
    const { ctx, remote, repo } = await withRemote();
    await saveNews(ctx, { title: 'Neu', date: '2026-12-01', text: 'Text' });
    expect(await remoteHead(remote, 'draft/erika-muster')).toBe(await repo.head());
    expect(repo.syncError).toBeUndefined();
  });

  it('force-pushes the reset draft after discard', async () => {
    const { ctx, remote, repo } = await withRemote();
    await saveNews(ctx, { title: 'Neu', date: '2026-12-01', text: 'Text' });
    await repo.discard();
    expect(await remoteHead(remote, 'draft/erika-muster')).toBe(await remoteHead(remote, 'main'));
  });

  it('publishes to the remote main before moving the local main', async () => {
    const { ctx, remote, repo, pocDir, contentDir } = await withRemote();
    await saveNews(ctx, { title: 'Neu', date: '2026-12-01', text: 'Text' });
    await greenBuild(pocDir, await repo.head());
    expect(resultText(await publishDraft(ctx))).toContain('Veröffentlicht');
    const head = await repo.head();
    expect(await remoteHead(remote, 'main')).toBe(head);
    expect(await git(contentDir, ['rev-parse', 'main'])).toBe(head);
  });

  it('keeps live untouched when the remote refuses the publish', async () => {
    const { ctx, remote, repo, pocDir, contentDir } = await withRemote();
    const before = await git(contentDir, ['rev-parse', 'main']);
    // Someone else moved the remote main: the push is no fast-forward any more.
    const other = await mkdtemp(join(tmpdir(), 'tvb-other-'));
    await git(other, ['clone', '-q', remote, 'c']);
    await git(join(other, 'c'), [
      'commit',
      '-q',
      '--allow-empty',
      '-m',
      'fremd',
      '--author',
      'X <x@localhost>',
    ]);
    await git(join(other, 'c'), ['push', '-q', 'origin', 'main']);
    await saveNews(ctx, { title: 'Neu', date: '2026-12-01', text: 'Text' });
    await greenBuild(pocDir, await repo.head());
    const result = await publishDraft(ctx);
    expect(result.isError).toBe(true);
    expect(resultText(result)).toContain('GitHub');
    expect(await git(contentDir, ['rev-parse', 'main'])).toBe(before);
  });

  it('remembers a failed draft push and reports it in get_preview', async () => {
    const poc = await createTestPoc();
    const repo = new ContentRepo(poc.pocDir, editor, { remote: '/nonexistent/tvb-content.git' });
    const ctx = { config: { ...poc.config, contentRemote: '/nonexistent/tvb-content.git' }, repo };
    const saved = await saveNews(ctx, { title: 'Neu', date: '2026-12-01', text: 'Text' });
    expect(saved.isError).toBeUndefined();
    expect(repo.syncError).toBeDefined();
    expect(resultText(await getPreview(ctx))).toContain('Online-Vorschau ist nicht aktuell');
  });
});
