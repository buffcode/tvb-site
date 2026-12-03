import { mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { git } from '../src/git.ts';
import { pocPaths } from '../src/paths.ts';
import { gitHeadTime, latestPreview, listTargets } from '../src/targets.ts';
import { createWatcher } from '../src/watcher.ts';

/** Commits in `dir` with the committer date `date` (ISO). */
async function commitAt(dir: string, message: string, date: string): Promise<void> {
  process.env.GIT_COMMITTER_DATE = date;
  try {
    await git(dir, ['commit', '-q', '--allow-empty', '-m', message, '--author', 'T <t@x>']);
  } finally {
    delete process.env.GIT_COMMITTER_DATE;
  }
}

async function draft(pocDir: string, slug: string): Promise<string> {
  const dir = join(pocPaths(pocDir).drafts, slug);
  await mkdir(dir, { recursive: true });
  await git(dir, ['init', '-q', '-b', `draft/${slug}`]);
  return dir;
}

afterEach(() => {
  delete process.env.GIT_COMMITTER_DATE;
});

describe('preview targets', () => {
  it('serves the last edited draft after the nightly rebuild, not the alphabetically last', async () => {
    const pocDir = await mkdtemp(join(tmpdir(), 'tvb-targets-'));
    const paths = pocPaths(pocDir);
    const anna = await draft(pocDir, 'anna');
    const zora = await draft(pocDir, 'zora');
    await commitAt(anna, 'Anna 1', '2026-12-03T10:00:00Z');
    await commitAt(zora, 'Zora 1', '2026-12-03T11:00:00Z');
    await commitAt(anna, 'Anna 2', '2026-12-03T12:00:00Z');

    const built: string[] = [];
    let now = new Date('2026-12-03T20:00:00Z');
    const watcher = createWatcher({
      listTargets: () => listTargets(paths),
      head: (target) => git(target.contentDir, ['rev-parse', 'HEAD']),
      build: async (target) => {
        await mkdir(target.outDir, { recursive: true });
        built.push(target.name);
        return { ok: true, log: '' };
      },
      writeStatus: async () => {},
      now: () => now,
    });
    await mkdir(paths.content, { recursive: true });
    await git(paths.content, ['init', '-q', '-b', 'main']);
    await commitAt(paths.content, 'Live', '2026-12-01T10:00:00Z');

    await watcher.tick();
    now = new Date('2026-12-03T23:30:00Z'); // the next day in Berlin
    await watcher.tick();

    // Oldest head first, so the last edited draft is also the last one built.
    expect(built).toEqual([
      'live',
      'preview-zora',
      'preview-anna',
      'live',
      'preview-zora',
      'preview-anna',
    ]);
    expect(await latestPreview(paths)).toBe(join(paths.dist, 'preview', 'anna'));

    await commitAt(zora, 'Zora 2', '2026-12-04T08:00:00Z');
    expect(await latestPreview(paths)).toBe(join(paths.dist, 'preview', 'zora'));
  });

  it('marks drafts as preview targets and live as not', async () => {
    const pocDir = await mkdtemp(join(tmpdir(), 'tvb-targets-'));
    await draft(pocDir, 'anna');
    const targets = await listTargets(pocPaths(pocDir), async () => 1);
    expect(targets.map(({ name, preview }) => [name, preview])).toEqual([
      ['live', false],
      ['preview-anna', true],
    ]);
  });

  it('reads the head time of a draft and gives undefined without one', async () => {
    const pocDir = await mkdtemp(join(tmpdir(), 'tvb-targets-'));
    const anna = await draft(pocDir, 'anna');
    expect(await gitHeadTime(anna)).toBeUndefined();
    await commitAt(anna, 'Anna 1', '2026-12-03T10:00:00Z');
    expect(await gitHeadTime(anna)).toBe(Date.parse('2026-12-03T10:00:00Z'));
  });

  it('serves nothing before a preview is built', async () => {
    const pocDir = await mkdtemp(join(tmpdir(), 'tvb-targets-'));
    await draft(pocDir, 'anna');
    expect(await latestPreview(pocPaths(pocDir))).toBeUndefined();
  });
});
