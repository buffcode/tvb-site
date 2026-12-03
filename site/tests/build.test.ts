import { spawnSync } from 'node:child_process';
import { cp, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

function build(dir: string) {
  return spawnSync('npm', ['run', 'build', '-w', 'site'], {
    encoding: 'utf8',
    env: { ...process.env, CONTENT_DIR: dir },
  });
}

describe('site build', () => {
  it('fails with the validation issues when content is invalid', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'tvb-invalid-'));
    try {
      await cp('content-template', dir, { recursive: true });
      await writeFile(
        join(dir, 'news', 'kaputt.md'),
        '---\ntitle: Kaputt\ndate: 2026-11-01\n---\n[x](http://example.org)\n',
      );
      const run = build(dir);
      expect(run.status).not.toBe(0);
      expect(`${run.stdout}${run.stderr}`).toContain(
        'news/kaputt.md → body: Link nicht erlaubt: http://example.org',
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 180_000);

  it('fails when media contains a symlink pointing outside the content folder', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'tvb-symlink-'));
    try {
      await cp('content-template', dir, { recursive: true });
      await symlink('/etc/hostname', join(dir, 'media', 'geheim.png'));
      const run = build(dir);
      expect(run.status).not.toBe(0);
      expect(`${run.stdout}${run.stderr}`).toContain('Symbolische Links sind nicht erlaubt');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 180_000);

  it('writes dist/_redirects when the content has redirects', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'tvb-redirects-'));
    const distFile = join(process.cwd(), 'site', 'dist', '_redirects');
    try {
      await cp('content-template', dir, { recursive: true });
      await writeFile(join(dir, 'redirects.yaml'), '- from: /alt/\n  to: /kontakt/\n');
      const run = build(dir);
      expect(run.status, `${run.stdout}${run.stderr}`).toBe(0);
      expect(await readFile(distFile, 'utf8')).toBe('/alt/ /kontakt/ 301\n');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 180_000);

  it('builds without redirects.yaml and writes no _redirects', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'tvb-noredirects-'));
    try {
      await cp('content-template', dir, { recursive: true });
      const run = build(dir);
      expect(run.status, `${run.stdout}${run.stderr}`).toBe(0);
      await expect(readFile(join(process.cwd(), 'site', 'dist', '_redirects'))).rejects.toThrow();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 180_000);
});
