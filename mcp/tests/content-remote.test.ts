import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ContentRepo } from '../src/content-repo.ts';
import { git, redactCredentials } from '../src/git.ts';
import { resultText } from '../src/result.ts';
import { statusFile } from '../src/status.ts';
import { getPreview, publishDraft } from '../src/tools/draft.ts';
import { saveNews } from '../src/tools/save-news.ts';
import { createTestPoc, editor } from './helpers.ts';

async function withRemote() {
  const poc = await createTestPoc();
  const remote = join(await mkdtemp(join(tmpdir(), 'tvb-remote-')), 'tvb-content.git');
  await git(poc.contentDir, ['init', '-q', '--bare', '-b', 'main', remote]);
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

const captureStderr = () => {
  const lines: string[] = [];
  vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
    lines.push(String(chunk));
    return true;
  });
  return lines;
};

describe('get_preview with a green build', () => {
  it('does not call the online preview current while a remote deploys it', async () => {
    const { ctx, repo, pocDir } = await withRemote();
    await saveNews(ctx, { title: 'Neu', date: '2026-12-01', text: 'Text' });
    await greenBuild(pocDir, await repo.head());
    const text = resultText(await getPreview(ctx));
    expect(text).toContain(
      `Vorschau lokal gebaut; online in wenigen Minuten: ${ctx.config.previewUrl}`,
    );
    expect(text).not.toContain('Vorschau ist aktuell');
  });
});

describe('get_preview without a remote', () => {
  it('calls the local preview current', async () => {
    const poc = await createTestPoc();
    const repo = new ContentRepo(poc.pocDir, editor);
    const ctx = { config: poc.config, repo };
    await saveNews(ctx, { title: 'Neu', date: '2026-12-01', text: 'Text' });
    await greenBuild(poc.pocDir, await repo.head());
    expect(resultText(await getPreview(ctx))).toContain(
      `Vorschau ist aktuell: ${poc.config.previewUrl}`,
    );
  });
});

describe('pushing never hangs', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('gives up on a remote that does not answer and remembers the failure', async () => {
    // The ext transport runs a command as the remote; `sleep` never speaks the git protocol.
    vi.stubEnv('GIT_ALLOW_PROTOCOL', 'ext');
    const poc = await createTestPoc();
    const remote = 'ext::sleep 5';
    const repo = new ContentRepo(poc.pocDir, editor, { remote, pushTimeoutMs: 300 });
    const ctx = { config: { ...poc.config, contentRemote: remote }, repo };
    const lines = captureStderr();
    const started = Date.now();
    const saved = await saveNews(ctx, { title: 'Neu', date: '2026-12-01', text: 'Text' });
    expect(Date.now() - started).toBeLessThan(4000);
    expect(saved.isError).toBeUndefined();
    expect(repo.syncError).toBeDefined();
    expect(lines.join('')).toContain('abgebrochen');
  });

  it('logs the cause of a failed draft push', async () => {
    const poc = await createTestPoc();
    const remote = join(await mkdtemp(join(tmpdir(), 'tvb-gone-')), 'missing.git');
    const repo = new ContentRepo(poc.pocDir, editor, { remote });
    const ctx = { config: { ...poc.config, contentRemote: remote }, repo };
    const lines = captureStderr();
    await saveNews(ctx, { title: 'Neu', date: '2026-12-01', text: 'Text' });
    expect(lines.join('')).toMatch(/Push \(draft\/erika-muster\) fehlgeschlagen: .*fatal/s);
  });

  it('logs why the publish push failed', async () => {
    const poc = await createTestPoc();
    const remote = join(await mkdtemp(join(tmpdir(), 'tvb-gone-')), 'missing.git');
    const repo = new ContentRepo(poc.pocDir, editor, { remote });
    const ctx = { config: { ...poc.config, contentRemote: remote }, repo };
    await saveNews(ctx, { title: 'Neu', date: '2026-12-01', text: 'Text' });
    await greenBuild(poc.pocDir, await repo.head());
    const lines = captureStderr();
    const result = await publishDraft(ctx);
    expect(result.isError).toBe(true);
    expect(lines.join('')).toContain('Push (main) fehlgeschlagen');
  });

  it('clears the sync error with the next successful push', async () => {
    const poc = await createTestPoc();
    const remote = join(await mkdtemp(join(tmpdir(), 'tvb-late-')), 'tvb-content.git');
    const repo = new ContentRepo(poc.pocDir, editor, { remote });
    const ctx = { config: { ...poc.config, contentRemote: remote }, repo };
    captureStderr();
    await saveNews(ctx, { title: 'Eins', date: '2026-12-01', text: 'Text' });
    expect(repo.syncError).toBeDefined();
    await git(poc.contentDir, ['init', '-q', '--bare', '-b', 'main', remote]);
    await saveNews(ctx, { title: 'Zwei', date: '2026-12-02', text: 'Text' });
    expect(repo.syncError).toBeUndefined();
    expect(await remoteHead(remote, 'draft/erika-muster')).toBe(await repo.head());
  });
});

describe('redactCredentials', () => {
  it('hides the user and secret of URLs', () => {
    expect(redactCredentials('fatal: https://user:pass@example.org/x.git not found')).toBe(
      'fatal: https://***@example.org/x.git not found',
    );
    expect(redactCredentials("ssh://git@github.com/a/b.git and 'https://x@h/'")).toBe(
      "ssh://***@github.com/a/b.git and 'https://***@h/'",
    );
  });
  it('leaves text without credentials alone', () => {
    expect(redactCredentials('git@github.com:a/b.git https://github.com/a')).toBe(
      'git@github.com:a/b.git https://github.com/a',
    );
  });
});
