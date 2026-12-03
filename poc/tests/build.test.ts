import { mkdir, mkdtemp, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildCommit, buildEnv, buildTarget, type RunBuild } from '../src/build.ts';
import { git } from '../src/git.ts';

function fakeBuild(ok: boolean, content: string): RunBuild {
  return async (_contentDir, outDir) => {
    await mkdir(outDir, { recursive: true });
    await writeFile(join(outDir, 'index.html'), content);
    return { ok, log: ok ? '' : 'kaputt' };
  };
}

describe('buildTarget', () => {
  it('replaces the output only when the build succeeds', async () => {
    const root = await mkdtemp(join(tmpdir(), 'tvb-build-'));
    const target = { contentDir: root, outDir: join(root, 'dist') };
    expect(await buildTarget(fakeBuild(true, 'v1'), target)).toEqual({ ok: true, log: '' });
    expect(await readFile(join(target.outDir, 'index.html'), 'utf8')).toBe('v1');
    expect(await buildTarget(fakeBuild(false, 'v2'), target)).toEqual({ ok: false, log: 'kaputt' });
    expect(await readFile(join(target.outDir, 'index.html'), 'utf8')).toBe('v1');
    await buildTarget(fakeBuild(true, 'v3'), target);
    expect(await readFile(join(target.outDir, 'index.html'), 'utf8')).toBe('v3');
  });

  it('leaves no temporary or old directory behind', async () => {
    const root = await mkdtemp(join(tmpdir(), 'tvb-build-'));
    const target = { contentDir: root, outDir: join(root, 'dist') };
    await buildTarget(fakeBuild(true, 'v1'), target);
    await buildTarget(fakeBuild(true, 'v2'), target);
    expect(await readFile(join(target.outDir, 'index.html'), 'utf8')).toBe('v2');
    await expect(stat(`${target.outDir}.old`)).rejects.toThrow();
    await expect(stat(`${target.outDir}.tmp`)).rejects.toThrow();
  });
});

/** A content repo with one commit and uncommitted changes on top, as the MCP server leaves it mid-save. */
async function dirtyRepo(): Promise<{ repo: string; commit: string }> {
  const repo = await mkdtemp(join(tmpdir(), 'tvb-snapshot-repo-'));
  await git(repo, ['init', '-q', '-b', 'main']);
  await mkdir(join(repo, 'media'));
  await writeFile(join(repo, 'seite.md'), 'committet');
  await writeFile(join(repo, 'media', 'bild.webp'), Buffer.from([0, 255, 10, 13, 0]));
  await git(repo, ['add', '-A']);
  await git(repo, [
    '-c',
    'user.name=Test',
    '-c',
    'user.email=t@localhost',
    'commit',
    '-q',
    '-m',
    'eins',
  ]);
  const commit = await git(repo, ['rev-parse', 'HEAD']);
  await writeFile(join(repo, 'seite.md'), 'halb gespeichert');
  await writeFile(join(repo, 'neu.md'), 'nicht committet');
  return { repo, commit };
}

describe('buildEnv', () => {
  it('sets SITE_PREVIEW only for preview builds, never inherited into live', () => {
    const base = { PATH: '/bin', SITE_PREVIEW: '1' };
    expect(buildEnv('/content', true, base)).toEqual({
      PATH: '/bin',
      SITE_PREVIEW: '1',
      CONTENT_DIR: '/content',
    });
    expect(buildEnv('/content', false, base)).toEqual({ PATH: '/bin', CONTENT_DIR: '/content' });
  });
});

describe('buildCommit', () => {
  it('passes the preview flag of the target to the build', async () => {
    const { repo, commit } = await dirtyRepo();
    const out = await mkdtemp(join(tmpdir(), 'tvb-snapshot-out-'));
    const flags: boolean[] = [];
    const run: RunBuild = async (_contentDir, outDir, options) => {
      flags.push(options.preview);
      await mkdir(outDir, { recursive: true });
      return { ok: true, log: '' };
    };
    await buildCommit(run, { contentDir: repo, outDir: join(out, 'p'), preview: true }, commit);
    await buildCommit(run, { contentDir: repo, outDir: join(out, 'l'), preview: false }, commit);
    await buildCommit(run, { contentDir: repo, outDir: join(out, 'x') }, commit);
    expect(flags).toEqual([true, false, false]);
  });

  it('builds the committed files only, from a snapshot that is removed afterwards', async () => {
    const { repo, commit } = await dirtyRepo();
    const out = await mkdtemp(join(tmpdir(), 'tvb-snapshot-out-'));
    let seen: { dir: string; files: string[]; page: string; image: Buffer } | undefined;
    const run: RunBuild = async (contentDir, outDir) => {
      seen = {
        dir: contentDir,
        files: (await readdir(contentDir)).toSorted(),
        page: await readFile(join(contentDir, 'seite.md'), 'utf8'),
        image: await readFile(join(contentDir, 'media', 'bild.webp')),
      };
      await mkdir(outDir, { recursive: true });
      return { ok: true, log: '' };
    };
    const result = await buildCommit(run, { contentDir: repo, outDir: join(out, 'live') }, commit);
    expect(result.ok).toBe(true);
    expect(seen?.dir).not.toBe(repo);
    expect(seen?.files).toEqual(['media', 'seite.md']);
    expect(seen?.page).toBe('committet');
    expect([...(seen?.image ?? [])]).toEqual([0, 255, 10, 13, 0]);
    await expect(stat(seen?.dir ?? '')).rejects.toThrow();
    await expect(stat(dirname(seen?.dir ?? ''))).rejects.toThrow();
  });

  it('removes the snapshot when the build fails or throws', async () => {
    const { repo, commit } = await dirtyRepo();
    const out = await mkdtemp(join(tmpdir(), 'tvb-snapshot-out-'));
    const dirs: string[] = [];
    const failing: RunBuild = async (contentDir) => {
      dirs.push(contentDir);
      return { ok: false, log: 'kaputt' };
    };
    const throwing: RunBuild = async (contentDir) => {
      dirs.push(contentDir);
      throw new Error('Platte voll');
    };
    const target = { contentDir: repo, outDir: join(out, 'p') };
    expect(await buildCommit(failing, target, commit)).toEqual({ ok: false, log: 'kaputt' });
    await expect(buildCommit(throwing, target, commit)).rejects.toThrow('Platte voll');
    expect(dirs).toHaveLength(2);
    for (const dir of dirs) await expect(stat(dirname(dir))).rejects.toThrow();
  });
});
