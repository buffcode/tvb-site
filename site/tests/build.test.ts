import { spawnSync } from 'node:child_process';
import { cp, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('site build', () => {
  it('fails with the validation issues when content is invalid', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'tvb-invalid-'));
    await cp('content-template', dir, { recursive: true });
    await writeFile(
      join(dir, 'news', 'kaputt.md'),
      '---\ntitle: Kaputt\ndate: 2026-11-01\n---\n[x](http://example.org)\n',
    );
    const run = spawnSync('npm', ['run', 'build', '-w', 'site'], {
      encoding: 'utf8',
      env: { ...process.env, CONTENT_DIR: dir },
    });
    expect(run.status).not.toBe(0);
    expect(`${run.stdout}${run.stderr}`).toContain(
      'news/kaputt.md → body: Link nicht erlaubt: http://example.org',
    );
  }, 180_000);
});
