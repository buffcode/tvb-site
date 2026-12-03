import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { resultText } from '../src/result.ts';
import { saveNews } from '../src/tools/save-news.ts';
import { requestUpload } from '../src/tools/upload.ts';
import { createTestPoc } from './helpers.ts';

const reads = vi.hoisted(() => ({ count: 0 }));
vi.mock('../src/content-files.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('../src/content-files.ts')>();
  return {
    ...original,
    readEntry: (...args: Parameters<typeof original.readEntry>) => {
      reads.count += 1;
      return original.readEntry(...args);
    },
  };
});

type Ctx = Parameters<typeof requestUpload>[0];

async function receiveUpload(ctx: Ctx, pocDir: string, content: string) {
  const id = /u\/([0-9a-f]{32})/.exec(resultText(await requestUpload(ctx)))?.[1] ?? '';
  const recordPath = join(pocDir, 'uploads', `${id}.json`);
  await writeFile(join(pocDir, 'uploads', `${id}.webp`), content);
  const record = JSON.parse(await readFile(recordPath, 'utf8'));
  await writeFile(recordPath, JSON.stringify({ ...record, file: `${id}.webp` }));
  return id;
}

/** Entries read while saving a new post with a gallery of `photos` uploads. */
async function readsForGallery(photos: number): Promise<number> {
  const { ctx, pocDir } = await createTestPoc();
  const gallery = [];
  for (let n = 1; n <= photos; n += 1)
    gallery.push({ uploadId: await receiveUpload(ctx, pocDir, `foto ${n}`), alt: `Foto ${n}` });
  reads.count = 0;
  const result = await saveNews(ctx, {
    title: `Turnier ${photos}`,
    date: '2026-12-01',
    text: 'Bericht.',
    gallery,
  });
  expect(result.isError, resultText(result)).toBeUndefined();
  return reads.count;
}

describe('gallery save cost', () => {
  it('scans the content once, however many photos the gallery has', async () => {
    const small = await readsForGallery(2);
    const large = await readsForGallery(12);
    expect(large).toBe(small);
  });
});
