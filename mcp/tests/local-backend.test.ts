import { access, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MergeRefusedError, RollbackFailedError } from '../src/backend.ts';
import { git } from '../src/git.ts';
import { LocalGitBackend } from '../src/local-backend.ts';
import { statusFile } from '../src/status.ts';
import { describeContentBackend } from './backend-contract.ts';
import { createTestPoc } from './helpers.ts';

describeContentBackend('LocalGitBackend', async () => {
  const { pocDir } = await createTestPoc();
  return new LocalGitBackend(pocDir);
});

const AUTHOR = { name: 'Erika Muster', email: 'erika@example.org' };

async function withDraft(options: { remote?: string; pushTimeoutMs?: number } = {}) {
  const poc = await createTestPoc();
  const backend = new LocalGitBackend(poc.pocDir, options);
  await backend.createBranch('draft/erika', 'main');
  const main = (await backend.head('main'))!;
  return { ...poc, backend, main };
}

async function bareRemote(contentDir: string) {
  const remote = join(await mkdtemp(join(tmpdir(), 'tvb-remote-')), 'tvb-content.git');
  await git(contentDir, ['init', '-q', '--bare', '-b', 'main', remote]);
  await git(contentDir, ['push', '-q', remote, 'main']);
  return remote;
}

const remoteHead = (remote: string, ref: string) =>
  git(remote, ['rev-parse', '--verify', '-q', `refs/heads/${ref}`]).catch(() => '');

const captureStderr = () => {
  const lines: string[] = [];
  vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
    lines.push(String(chunk));
    return true;
  });
  return lines;
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('LocalGitBackend layout', () => {
  it('keeps main in content/ and each draft in its own worktree', async () => {
    const { backend, pocDir } = await withDraft();
    expect(backend.contentDir).toBe(join(pocDir, 'content'));
    expect(backend.draftDir('draft/erika')).toBe(join(pocDir, 'drafts', 'erika'));
    expect(await git(join(pocDir, 'drafts', 'erika'), ['branch', '--show-current'])).toBe(
      'draft/erika',
    );
  });

  it('refuses branch names it has no place for', async () => {
    const { backend } = await withDraft();
    expect(() => backend.draftDir('feature/x')).toThrow('Unbekannter Branch');
    await expect(backend.createBranch('draft/../x', 'main')).rejects.toThrow('Unbekannter Branch');
    expect(await backend.head('draft/nobody')).toBeUndefined();
  });

  it('recreates the worktree of an existing branch', async () => {
    const { backend, main } = await withDraft();
    await git(backend.contentDir, [
      'worktree',
      'remove',
      '--force',
      backend.draftDir('draft/erika'),
    ]);
    expect(await backend.snapshot('draft/erika')).toBeUndefined();
    await backend.createBranch('draft/erika', 'main');
    expect((await backend.snapshot('draft/erika'))?.commit).toBe(main);
  });
});

describe('LocalGitBackend.commit', () => {
  it('writes bytes as they are and reads them back from any commit', async () => {
    const { backend, main } = await withDraft();
    const bytes = new Uint8Array([0, 255, 10, 13, 128, 10]);
    const head = await backend.commit({
      branch: 'draft/erika',
      expectedParent: main,
      author: AUTHOR,
      message: 'Bild',
      writes: [{ path: 'media/neu/bild.bin', content: bytes }],
      deletes: [],
    });
    expect(await (await backend.snapshot('draft/erika'))?.readBytes('media/neu/bild.bin')).toEqual(
      bytes,
    );
    const atHead = await backend.snapshotAt(head);
    expect(atHead.commit).toBe(head);
    expect(await atHead.readBytes('media/neu/bild.bin')).toEqual(bytes);
    expect(await atHead.size('media/neu/bild.bin')).toBe(6);
    expect(await atHead.list('media/neu')).toEqual([{ name: 'bild.bin', kind: 'file' }]);
    expect(await atHead.list('media/fehlt')).toBeUndefined();
    expect(await atHead.readBytes('media/fehlt.bin')).toBeUndefined();
    expect(await atHead.size('media/fehlt.bin')).toBeUndefined();
    expect(await atHead.readText('media/neu')).toBeUndefined();
    expect(await atHead.readBytes('media/neu')).toBeUndefined();
    expect(await atHead.size('media/neu')).toBeUndefined();
    expect((await atHead.list(''))?.find((entry) => entry.name === 'teams')).toEqual({
      name: 'teams',
      kind: 'directory',
    });
  });

  it('records the author and keeps the text exactly', async () => {
    const { backend, main } = await withDraft();
    const head = await backend.commit({
      branch: 'draft/erika',
      expectedParent: main,
      author: AUTHOR,
      message: 'Text',
      writes: [{ path: 'teams/text.yaml', content: 'name: Ä\n\n' }],
      deletes: [],
    });
    expect(await git(backend.contentDir, ['log', '-1', '--format=%an <%ae>', head])).toBe(
      'Erika Muster <erika@example.org>',
    );
    expect(await (await backend.snapshotAt(head)).readText('teams/text.yaml')).toBe('name: Ä\n\n');
  });

  it('puts the worktree back to its head when a step fails', async () => {
    const { backend, main } = await withDraft();
    const dir = backend.draftDir('draft/erika');
    const [team] = (await (await backend.snapshot('draft/erika'))!.list('teams')) ?? [];
    const before = await readFile(join(dir, 'teams', team!.name), 'utf8');
    await expect(
      backend.commit({
        branch: 'draft/erika',
        expectedParent: main,
        author: AUTHOR,
        message: 'kaputt',
        writes: [
          { path: `teams/${team!.name}`, content: 'name: Geändert\n' },
          { path: 'teams/neu.yaml', content: 'name: Neu\n' },
          { path: 'teams/neuer-ordner/tief/a.yaml', content: 'name: A\n' },
          // A folder below an existing file cannot be created.
          { path: `teams/${team!.name}/darunter.yaml`, content: 'x' },
        ],
        deletes: [],
      }),
    ).rejects.toThrow();
    expect(await git(dir, ['status', '--porcelain'])).toBe('');
    expect(await readFile(join(dir, 'teams', team!.name), 'utf8')).toBe(before);
    await expect(access(join(dir, 'teams', 'neuer-ordner'))).rejects.toThrow();
    await expect(access(join(dir, 'teams'))).resolves.toBeUndefined();
    expect(await backend.head('draft/erika')).toBe(main);
  });

  it('logs a failing rollback and rethrows the original error', async () => {
    const { backend, main } = await withDraft();
    const dir = backend.draftDir('draft/erika');
    const [team] = (await (await backend.snapshot('draft/erika'))!.list('teams')) ?? [];
    const lines = captureStderr();
    // A lock file makes both `git add` and the rollback's `git reset` fail.
    const gitDir = await git(dir, ['rev-parse', '--git-dir']);
    await writeFile(join(gitDir, 'index.lock'), '');
    const error = await backend
      .commit({
        branch: 'draft/erika',
        expectedParent: main,
        author: AUTHOR,
        message: 'gesperrt',
        writes: [{ path: `teams/${team!.name}`, content: 'name: X\n' }],
        deletes: [],
      })
      .catch((e: unknown) => e);
    expect((error as Error).message).toBe('git add fehlgeschlagen');
    expect(lines.join('')).toContain('Zurücksetzen');
  });

  it('throws RollbackFailedError with the original error as cause when the rollback fails', async () => {
    const { backend, main } = await withDraft();
    const dir = backend.draftDir('draft/erika');
    const [team] = (await (await backend.snapshot('draft/erika'))!.list('teams')) ?? [];
    captureStderr();
    const gitDir = await git(dir, ['rev-parse', '--git-dir']);
    await writeFile(join(gitDir, 'index.lock'), '');
    const error = await backend
      .commit({
        branch: 'draft/erika',
        expectedParent: main,
        author: AUTHOR,
        message: 'gesperrt',
        writes: [{ path: `teams/${team!.name}`, content: 'name: X\n' }],
        deletes: [],
      })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RollbackFailedError);
    expect(((error as Error).cause as Error).message).toBe('git add fehlgeschlagen');
  });

  it('removes folders that a delete leaves empty', async () => {
    const { backend, main } = await withDraft();
    const input = { branch: 'draft/erika', author: AUTHOR, message: 'x' };
    const added = await backend.commit({
      ...input,
      expectedParent: main,
      writes: [{ path: 'teams/ordner/tief/x.yaml', content: 'name: X\n' }],
      deletes: [],
    });
    await backend.commit({
      ...input,
      expectedParent: added,
      writes: [],
      deletes: ['teams/ordner/tief/x.yaml'],
    });
    const snapshot = (await backend.snapshot('draft/erika'))!;
    expect(await snapshot.list('teams/ordner')).toBeUndefined();
    expect(await snapshot.list('teams')).toBeDefined();
  });

  it.each([
    { writes: [{ path: '.git', content: 'gitdir: /tmp/x\n' }], deletes: [] },
    { writes: [{ path: '.GIT/config', content: 'x' }], deletes: [] },
    { writes: [{ path: 'teams/.git/x', content: 'x' }], deletes: [] },
    { writes: [], deletes: ['.git'] },
    { writes: [], deletes: ['teams/.Git/x'] },
  ])('refuses to touch .git (case %#)', async ({ writes, deletes }) => {
    const { backend, main } = await withDraft();
    const dir = backend.draftDir('draft/erika');
    const before = await readFile(join(dir, '.git'), 'utf8');
    await expect(
      backend.commit({
        branch: 'draft/erika',
        expectedParent: main,
        author: AUTHOR,
        message: 'git',
        writes,
        deletes,
      }),
    ).rejects.toThrow('Ungültiger Pfad');
    expect(await readFile(join(dir, '.git'), 'utf8')).toBe(before);
    expect(await git(dir, ['status', '--porcelain'])).toBe('');
    expect(await backend.head('draft/erika')).toBe(main);
  });

  it('ignores deletes of files that do not exist', async () => {
    const { backend, main } = await withDraft();
    const gone = 'teams/gibt-es-nicht.yaml';
    const input = { branch: 'draft/erika', author: AUTHOR, message: 'weg' };
    expect(
      await backend.commit({ ...input, expectedParent: main, writes: [], deletes: [gone] }),
    ).toBe(main);
    const head = await backend.commit({
      ...input,
      expectedParent: main,
      writes: [{ path: 'teams/da.yaml', content: 'name: Da\n' }],
      deletes: [gone],
    });
    expect(await backend.diff('main', 'draft/erika')).toEqual([
      { status: 'A', path: 'teams/da.yaml' },
    ]);
    expect(head).not.toBe(main);
  });

  it('refuses to commit to a draft whose worktree is missing', async () => {
    const { backend, main } = await withDraft();
    const dir = backend.draftDir('draft/erika');
    await git(backend.contentDir, ['worktree', 'remove', '--force', dir]);
    await expect(
      backend.commit({
        branch: 'draft/erika',
        expectedParent: main,
        author: AUTHOR,
        message: 'x',
        writes: [{ path: 'teams/x.yaml', content: 'name: X\n' }],
        deletes: [],
      }),
    ).rejects.toThrow();
    await backend.createBranch('draft/erika', 'main');
    expect((await backend.snapshot('draft/erika'))?.commit).toBe(main);
  });

  it('refuses paths outside the content tree', async () => {
    const { backend, main } = await withDraft();
    await expect(
      backend.commit({
        branch: 'draft/erika',
        expectedParent: main,
        author: AUTHOR,
        message: 'raus',
        writes: [{ path: '../draußen.yaml', content: 'x' }],
        deletes: [],
      }),
    ).rejects.toThrow();
    expect(await backend.head('draft/erika')).toBe(main);
  });
});

describe('LocalGitBackend revisions', () => {
  it('never reads a revision as an option', async () => {
    const { backend } = await withDraft();
    const out = join(await mkdtemp(join(tmpdir(), 'tvb-opt-')), 'x');
    await expect(backend.changesOf(`--output=${out}`)).rejects.toThrow();
    await expect(backend.diff(`--output=${out}`, 'main')).rejects.toThrow();
    await expect(backend.log('main', `--output=${out}`)).rejects.toThrow();
    await expect(backend.snapshotAt(`--output=${out}`)).rejects.toThrow();
    await expect(backend.resetBranch('draft/erika', `--output=${out}`)).rejects.toThrow();
    await expect(backend.createBranch('draft/neu', `--output=${out}`)).rejects.toThrow();
    await expect(access(out)).rejects.toThrow();
  });
});

describe('LocalGitBackend history', () => {
  it('lists the former paths of a renamed file and the changes of a deletion', async () => {
    const { backend, main } = await withDraft();
    const added = await backend.commit({
      branch: 'draft/erika',
      expectedParent: main,
      author: AUTHOR,
      message: 'neu',
      writes: [{ path: 'teams/alt.yaml', content: 'name: Eine Mannschaft mit Namen\n' }],
      deletes: [],
    });
    const renamed = await backend.commit({
      branch: 'draft/erika',
      expectedParent: added,
      author: AUTHOR,
      message: 'umbenannt',
      writes: [{ path: 'teams/neu.yaml', content: 'name: Eine Mannschaft mit Namen\n' }],
      deletes: ['teams/alt.yaml'],
    });
    expect(await backend.formerPaths('draft/erika', 'teams/neu.yaml')).toEqual([
      'teams/neu.yaml',
      'teams/alt.yaml',
    ]);
    expect(await backend.diff('main', 'draft/erika')).toEqual([
      { status: 'A', path: 'teams/neu.yaml' },
    ]);
    const changes = await backend.changesOf(renamed);
    expect(
      changes.map((c) => [
        c.path,
        c.before && new TextDecoder().decode(c.before),
        c.after && new TextDecoder().decode(c.after),
      ]),
    ).toEqual([
      ['teams/alt.yaml', 'name: Eine Mannschaft mit Namen\n', undefined],
      ['teams/neu.yaml', undefined, 'name: Eine Mannschaft mit Namen\n'],
    ]);
    const history = await backend.history('draft/erika', {
      limit: 5,
      path: 'teams/neu.yaml',
      follow: true,
    });
    expect(history.map((c) => c.subject)).toEqual(['umbenannt', 'neu']);
    expect(history[0]).toMatchObject({
      id: renamed,
      author: 'Erika Muster',
      files: [{ status: 'R', path: 'teams/neu.yaml', oldPath: 'teams/alt.yaml' }],
    });
    expect(history[1]?.files).toEqual([{ status: 'A', path: 'teams/alt.yaml' }]);
    expect((await backend.history('draft/erika', { limit: 1 }))[0]?.files).toEqual([
      { status: 'R', path: 'teams/neu.yaml', oldPath: 'teams/alt.yaml' },
    ]);
    expect(history[0]?.short).toBe(renamed.slice(0, history[0]!.short.length));
    expect(history[0]?.date).toMatch(/^\d\d\.\d\d\.\d{4} \d\d:\d\d$/);
    expect((await backend.log('main', 'draft/erika', 'teams/alt.yaml')).map((c) => c.id)).toEqual([
      renamed,
      added,
    ]);
  });

  it('finds only commits of the given branch', async () => {
    const { backend, main } = await withDraft();
    const head = await backend.commit({
      branch: 'draft/erika',
      expectedParent: main,
      author: AUTHOR,
      message: 'nur im Entwurf',
      writes: [{ path: 'teams/x.yaml', content: 'name: X\n' }],
      deletes: [],
    });
    expect(await backend.findCommit('main', head.slice(0, 8))).toBeUndefined();
    expect(await backend.findCommit('draft/erika', head.slice(0, 8))).toMatchObject({ id: head });
    expect(await backend.findCommit('main', 'zz')).toBeUndefined();
  });
});

describe('LocalGitBackend.merge', () => {
  it('refuses when main is no ancestor of the draft head', async () => {
    const { backend, main } = await withDraft();
    const head = await backend.commit({
      branch: 'draft/erika',
      expectedParent: main,
      author: AUTHOR,
      message: 'Entwurf',
      writes: [{ path: 'teams/x.yaml', content: 'name: X\n' }],
      deletes: [],
    });
    await git(backend.contentDir, [
      'commit',
      '-q',
      '--allow-empty',
      '-m',
      'live',
      '--author',
      'X <x@localhost>',
    ]);
    const error = await backend.merge('draft/erika', head, 'main').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(MergeRefusedError);
    expect((error as Error).message).toContain('Live-Seite hat sich inzwischen geändert');
  });
});

async function writeStatus(pocDir: string, branch: string, status: object) {
  const path = statusFile(pocDir, branch);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify({ updatedAt: new Date().toISOString(), ...status }));
}

describe('LocalGitBackend.buildState', () => {
  it('reports pending, ok and failed builds of a head', async () => {
    const { backend, pocDir, main } = await withDraft();
    expect(await backend.buildState('draft/erika', main)).toEqual({ state: 'pending' });
    await writeStatus(pocDir, 'draft/erika', { commit: main, state: 'building' });
    expect(await backend.buildState('draft/erika', main)).toEqual({ state: 'pending' });
    await writeStatus(pocDir, 'draft/erika', { commit: 'other', state: 'ok' });
    expect(await backend.buildState('draft/erika', main)).toEqual({ state: 'pending' });
    await writeStatus(pocDir, 'draft/erika', { commit: main, state: 'ok' });
    expect(await backend.buildState('draft/erika', main)).toEqual({ state: 'ok' });
    await writeStatus(pocDir, 'draft/erika', { commit: main, state: 'failed', log: 'kaputt' });
    expect(await backend.buildState('draft/erika', main)).toEqual({
      state: 'failed',
      log: 'kaputt',
    });
  });
});

describe('LocalGitBackend with a remote', () => {
  it('pushes draft commits and resets, and publishes to the remote main first', async () => {
    const poc = await createTestPoc();
    const remote = await bareRemote(poc.contentDir);
    const backend = new LocalGitBackend(poc.pocDir, { remote });
    await backend.createBranch('draft/erika', 'main');
    const main = (await backend.head('main'))!;
    const head = await backend.commit({
      branch: 'draft/erika',
      expectedParent: main,
      author: AUTHOR,
      message: 'neu',
      writes: [{ path: 'teams/neu.yaml', content: 'name: Neu\n' }],
      deletes: [],
    });
    expect(await remoteHead(remote, 'draft/erika')).toBe(head);
    expect(backend.syncError).toBeUndefined();
    await backend.merge('draft/erika', head, 'main');
    expect(await remoteHead(remote, 'main')).toBe(head);
    await backend.resetBranch('draft/erika', main);
    expect(await remoteHead(remote, 'draft/erika')).toBe(main);
  });

  it('keeps main untouched when the remote refuses the publish', async () => {
    const poc = await createTestPoc();
    const remote = await bareRemote(poc.contentDir);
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
    const backend = new LocalGitBackend(poc.pocDir, { remote });
    await backend.createBranch('draft/erika', 'main');
    const main = (await backend.head('main'))!;
    const head = await backend.commit({
      branch: 'draft/erika',
      expectedParent: main,
      author: AUTHOR,
      message: 'neu',
      writes: [{ path: 'teams/neu.yaml', content: 'name: Neu\n' }],
      deletes: [],
    });
    const lines = captureStderr();
    const error = await backend.merge('draft/erika', head, 'main').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(MergeRefusedError);
    expect((error as Error).message).toContain('GitHub');
    expect(lines.join('')).toContain('Push (main) fehlgeschlagen');
    expect(await backend.head('main')).toBe(main);
  });

  it('remembers a failed draft push and clears it with the next push', async () => {
    const poc = await createTestPoc();
    const remote = join(await mkdtemp(join(tmpdir(), 'tvb-late-')), 'tvb-content.git');
    const backend = new LocalGitBackend(poc.pocDir, { remote });
    await backend.createBranch('draft/erika', 'main');
    const main = (await backend.head('main'))!;
    const lines = captureStderr();
    const first = await backend.commit({
      branch: 'draft/erika',
      expectedParent: main,
      author: AUTHOR,
      message: 'eins',
      writes: [{ path: 'teams/eins.yaml', content: 'name: Eins\n' }],
      deletes: [],
    });
    expect(backend.syncError).toBeDefined();
    expect(lines.join('')).toMatch(/Push \(draft\/erika\) fehlgeschlagen: .*fatal/s);
    await git(poc.contentDir, ['init', '-q', '--bare', '-b', 'main', remote]);
    const second = await backend.commit({
      branch: 'draft/erika',
      expectedParent: first,
      author: AUTHOR,
      message: 'zwei',
      writes: [{ path: 'teams/zwei.yaml', content: 'name: Zwei\n' }],
      deletes: [],
    });
    expect(backend.syncError).toBeUndefined();
    expect(await remoteHead(remote, 'draft/erika')).toBe(second);
  });

  it('gives up on a remote that does not answer', async () => {
    vi.stubEnv('GIT_ALLOW_PROTOCOL', 'ext');
    try {
      const { backend, main } = await withDraft({ remote: 'ext::sleep 5', pushTimeoutMs: 300 });
      const lines = captureStderr();
      const started = Date.now();
      await backend.commit({
        branch: 'draft/erika',
        expectedParent: main,
        author: AUTHOR,
        message: 'neu',
        writes: [{ path: 'teams/neu.yaml', content: 'name: Neu\n' }],
        deletes: [],
      });
      expect(Date.now() - started).toBeLessThan(4000);
      expect(backend.syncError).toBeDefined();
      expect(lines.join('')).toContain('abgebrochen');
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
