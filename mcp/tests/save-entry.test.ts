import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { git } from '../src/git.ts';
import { saveEntry } from '../src/save-entry.ts';
import { createTestPoc } from './helpers.ts';
import { resultText } from '../src/result.ts';

const news = { title: 'Saisonfinale', date: '2026-12-01' };

describe('saveEntry', () => {
  it('commits a valid entry to the draft and points to the preview', async () => {
    const { ctx, repo } = await createTestPoc();
    const result = await saveEntry(ctx, {
      collection: 'news',
      id: '2026-12-01-saisonfinale',
      entry: { data: news, body: 'Ein **toller** Abend.' },
      label: news.title,
    });
    expect(result.isError).toBeUndefined();
    expect(resultText(result)).toContain('http://127.0.0.1:4411/');
    expect(await repo.changes()).toEqual(['Nachricht: Saisonfinale (2026-12-01-saisonfinale)']);
  });

  it('rejects invalid content, leaves no commit and no file, and lists the issues', async () => {
    const { ctx, repo } = await createTestPoc();
    const result = await saveEntry(ctx, {
      collection: 'news',
      id: 'kaputt',
      entry: { data: { title: 'X', date: '1.12.2026' }, body: '<script>x</script>' },
      label: 'X',
    });
    expect(result.isError).toBe(true);
    expect(resultText(result)).toContain('news/kaputt.md');
    expect(await repo.changes()).toEqual([]);
    expect(await git(repo.draftDir, ['status', '--porcelain'])).toBe('');
  });

  it('removes extra files again when the entry is invalid', async () => {
    const { ctx, repo, pocDir } = await createTestPoc();
    const source = join(pocDir, 'bild.webp');
    await writeFile(source, 'RIFF0000WEBP');
    const result = await saveEntry(ctx, {
      collection: 'news',
      id: 'kaputt-mit-bild',
      entry: { data: { title: 'X', date: '1.12.2026' }, body: 'Text' },
      extraFiles: [{ path: 'media/kaputt-mit-bild.webp', source }],
      label: 'X',
    });
    expect(result.isError).toBe(true);
    await expect(readFile(join(repo.draftDir, 'media/kaputt-mit-bild.webp'))).rejects.toThrow();
    expect(await git(repo.draftDir, ['status', '--porcelain'])).toBe('');
  });

  it('copies extra files into the draft and commits them with the entry', async () => {
    const { ctx, repo, pocDir } = await createTestPoc();
    const source = join(pocDir, 'bild.webp');
    await writeFile(source, 'RIFF0000WEBP');
    const result = await saveEntry(ctx, {
      collection: 'news',
      id: 'mit-bild',
      entry: {
        data: { ...news, image: { file: 'media/mit-bild.webp', alt: 'Ein Ball' } },
        body: 'Text',
      },
      extraFiles: [{ path: 'media/mit-bild.webp', source }],
      label: news.title,
    });
    expect(result.isError).toBeUndefined();
    expect(await readFile(join(repo.draftDir, 'media/mit-bild.webp'), 'utf8')).toBe('RIFF0000WEBP');
    expect(await git(repo.draftDir, ['status', '--porcelain'])).toBe('');
  });

  it('reports an unchanged entry without committing', async () => {
    const { ctx, repo } = await createTestPoc();
    const request = {
      collection: 'news' as const,
      id: 'gleich',
      entry: { data: news, body: 'Text' },
      label: 'x',
    };
    await saveEntry(ctx, request);
    const again = await saveEntry(ctx, request);
    expect(resultText(again)).toContain('Keine Änderung');
    expect(await repo.changes()).toHaveLength(1);
  });

  it('tells the editor to discard when restoring fails too', async () => {
    const { ctx } = await createTestPoc();
    const failing = {
      ...ctx,
      repo: Object.assign(Object.create(ctx.repo), {
        commit: () => Promise.reject(new Error('commit kaputt')),
        restore: () => Promise.reject(new Error('restore kaputt')),
      }),
    };
    const result = await saveEntry(failing, {
      collection: 'news',
      id: '2026-12-01-x',
      entry: { data: news, body: 'Text' },
      label: news.title,
    });
    expect(result.isError).toBe(true);
    expect(resultText(result)).toContain('discard_draft');
  });
});
