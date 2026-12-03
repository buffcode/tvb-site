import { spawnSync } from 'node:child_process';
import { cp, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

function build(dir: string, env: Record<string, string> = {}) {
  const { SITE_PREVIEW: _inherited, ...base } = process.env;
  return spawnSync('npm', ['run', 'build', '-w', 'site'], {
    encoding: 'utf8',
    env: { ...base, CONTENT_DIR: dir, ...env },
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

  it('leaves a scheduled post and its media out of a live build, not out of a preview', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'tvb-scheduled-media-'));
    const media = join(process.cwd(), 'site', 'dist', 'media');
    try {
      await cp('content-template', dir, { recursive: true });
      await cp(join(dir, 'media', 'sprungwurf.webp'), join(dir, 'media', 'geheim-weihnacht.webp'));
      await writeFile(
        join(dir, 'news', '2099-12-24-weihnachten.md'),
        '---\ntitle: Weihnachten\ndate: 2099-12-24\npublishAt: 2099-12-24\nimage: { file: media/geheim-weihnacht.webp, alt: Baum }\n---\nText\n',
      );
      const run = build(dir);
      expect(run.status, `${run.stdout}${run.stderr}`).toBe(0);
      await expect(readFile(join(media, 'geheim-weihnacht.webp'))).rejects.toThrow();
      await expect(readFile(join(media, 'w480', 'geheim-weihnacht.webp'))).rejects.toThrow();
      expect((await readFile(join(media, 'sprungwurf.webp'))).length).toBeGreaterThan(0);
      const page = join(
        process.cwd(),
        'site',
        'dist',
        'aktuelles',
        '2099-12-24-weihnachten',
        'index.html',
      );
      await expect(readFile(page)).rejects.toThrow();

      const preview = build(dir, { SITE_PREVIEW: '1' });
      expect(preview.status, `${preview.stdout}${preview.stderr}`).toBe(0);
      expect(await readFile(page, 'utf8')).toContain('Geplant für 24.12.2099');
      expect((await readFile(join(media, 'geheim-weihnacht.webp'))).length).toBeGreaterThan(0);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 180_000);

  it('lists the coaches of a team on /kontakt/ with their phone numbers', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'tvb-coach-phone-'));
    try {
      await cp('content-template', dir, { recursive: true });
      const person = join(dir, 'people', 'max-mustermann.yaml');
      await writeFile(person, `${await readFile(person, 'utf8')}phone: '0170 1234567'\n`);
      const run = build(dir);
      expect(run.status, `${run.stdout}${run.stderr}`).toBe(0);
      const html = await readFile(
        join(process.cwd(), 'site', 'dist', 'kontakt', 'index.html'),
        'utf8',
      );
      const teams = html.slice(html.indexOf('id="trainerteams"'));
      expect(teams).toContain(
        'Max Mustermann Tel. <a class="dp-link" href="tel:01701234567">0170 1234567</a>',
      );
      expect(teams).not.toMatch(/<p class="dp-content-item__text"[^>]*><\/p>/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 180_000);
});
