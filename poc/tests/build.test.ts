import { mkdir, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildTarget, type RunBuild } from '../src/build.ts';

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
