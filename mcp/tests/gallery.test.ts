import { directorySource } from '@tvb/schema/node';
import { access, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { readEntry } from '../src/content-files.ts';
import { git } from '../src/git.ts';
import { resultText } from '../src/result.ts';
import { createServer } from '../src/server.ts';
import { discardEntry } from '../src/tools/discard-entry.ts';
import { renameContent } from '../src/tools/rename.ts';
import { saveNews } from '../src/tools/save-news.ts';
import { savePage } from '../src/tools/save-page.ts';
import { requestUpload } from '../src/tools/upload.ts';
import { createTestPoc } from './helpers.ts';

const text = resultText;
type Ctx = Parameters<typeof requestUpload>[0];

async function receiveUpload(ctx: Ctx, pocDir: string, content: string, ext = 'webp') {
  const id = /u\/([0-9a-f]{32})/.exec(text(await requestUpload(ctx)))?.[1] ?? '';
  const recordPath = join(pocDir, 'uploads', `${id}.json`);
  await writeFile(join(pocDir, 'uploads', `${id}.${ext}`), content);
  const record = JSON.parse(await readFile(recordPath, 'utf8'));
  await writeFile(recordPath, JSON.stringify({ ...record, file: `${id}.${ext}` }));
  return id;
}

const exists = (path: string) =>
  access(path).then(
    () => true,
    () => false,
  );

const ID = '2026-12-01-turnier';
const NEWS = { title: 'Turnier', date: '2026-12-01', text: 'Bericht vom Turnier.' };

type Photo = { file: string; alt: string; caption?: string };
const galleryOf = async (dir: string, collection: 'news' | 'pages', id: string) =>
  (await readEntry(directorySource(dir), collection, id))?.data.gallery as Photo[] | undefined;
const lastCommitFiles = (dir: string) =>
  git(dir, ['show', '--no-renames', '--name-only', '--format=', 'HEAD']);

describe('save_news gallery', () => {
  it('stores two uploads in list order, reorders by file and removes the gallery with null', async () => {
    const { ctx, pocDir, draftDir } = await createTestPoc();
    const dir = draftDir;
    const first = await receiveUpload(ctx, pocDir, 'eins');
    const second = await receiveUpload(ctx, pocDir, 'zwei', 'jpg');
    const created = await saveNews(ctx, {
      ...NEWS,
      gallery: [
        { uploadId: first, alt: 'Anpfiff' },
        { uploadId: second, alt: 'Siegerehrung', caption: 'Die Sieger' },
      ],
    });
    expect(created.isError, text(created)).toBeUndefined();
    expect(await galleryOf(dir, 'news', ID)).toEqual([
      { file: `media/${ID}-gallery-1.webp`, alt: 'Anpfiff' },
      { file: `media/${ID}-gallery-2.jpg`, alt: 'Siegerehrung', caption: 'Die Sieger' },
    ]);
    expect(await readFile(join(dir, `media/${ID}-gallery-1.webp`), 'utf8')).toBe('eins');
    expect(await readFile(join(dir, `media/${ID}-gallery-2.jpg`), 'utf8')).toBe('zwei');
    const record = JSON.parse(await readFile(join(pocDir, 'uploads', `${first}.json`), 'utf8'));
    expect(record.usedAs).toBe(`media/${ID}-gallery-1.webp`);

    const reordered = await saveNews(ctx, {
      id: ID,
      gallery: [
        { file: `media/${ID}-gallery-2.jpg`, alt: 'Siegerehrung' },
        { file: `media/${ID}-gallery-1.webp`, alt: 'Anpfiff' },
      ],
    });
    expect(reordered.isError, text(reordered)).toBeUndefined();
    expect((await galleryOf(dir, 'news', ID))?.map((photo) => photo.file)).toEqual([
      `media/${ID}-gallery-2.jpg`,
      `media/${ID}-gallery-1.webp`,
    ]);
    expect(await readFile(join(dir, `media/${ID}-gallery-1.webp`), 'utf8')).toBe('eins');
    expect(await lastCommitFiles(dir)).toBe(`news/${ID}.md`);

    const removed = await saveNews(ctx, { id: ID, gallery: null });
    expect(removed.isError, text(removed)).toBeUndefined();
    expect(await galleryOf(dir, 'news', ID)).toBeUndefined();
    expect(await exists(join(dir, `media/${ID}-gallery-1.webp`))).toBe(false);
    expect(await exists(join(dir, `media/${ID}-gallery-2.jpg`))).toBe(false);
    expect((await lastCommitFiles(dir)).split('\n').toSorted()).toEqual([
      `media/${ID}-gallery-1.webp`,
      `media/${ID}-gallery-2.jpg`,
      `news/${ID}.md`,
    ]);
    expect(await git(dir, ['status', '--porcelain'])).toBe('');
  });

  it('gives a new upload a free number instead of overwriting a kept photo', async () => {
    const { ctx, pocDir, draftDir } = await createTestPoc();
    const dir = draftDir;
    const uploads = [
      await receiveUpload(ctx, pocDir, 'eins'),
      await receiveUpload(ctx, pocDir, 'zwei'),
      await receiveUpload(ctx, pocDir, 'drei'),
    ];
    await saveNews(ctx, {
      ...NEWS,
      gallery: [
        { uploadId: uploads[0]!, alt: 'Eins' },
        { uploadId: uploads[1]!, alt: 'Zwei' },
      ],
    });
    const result = await saveNews(ctx, {
      id: ID,
      gallery: [
        { file: `media/${ID}-gallery-2.webp`, alt: 'Zwei' },
        { uploadId: uploads[2]!, alt: 'Drei' },
      ],
    });
    expect(result.isError, text(result)).toBeUndefined();
    expect((await galleryOf(dir, 'news', ID))?.map((photo) => photo.file)).toEqual([
      `media/${ID}-gallery-2.webp`,
      `media/${ID}-gallery-3.webp`,
    ]);
    expect(await readFile(join(dir, `media/${ID}-gallery-2.webp`), 'utf8')).toBe('zwei');
    expect(await readFile(join(dir, `media/${ID}-gallery-3.webp`), 'utf8')).toBe('drei');
    // The first photo is no longer used and goes in the same commit.
    expect(await exists(join(dir, `media/${ID}-gallery-1.webp`))).toBe(false);
    expect((await lastCommitFiles(dir)).split('\n').toSorted()).toEqual([
      `media/${ID}-gallery-1.webp`,
      `media/${ID}-gallery-3.webp`,
      `news/${ID}.md`,
    ]);
  });

  it('replaces a photo with a new number, deletes the dropped file and keeps the others', async () => {
    const { ctx, pocDir, draftDir } = await createTestPoc();
    const dir = draftDir;
    const jpg = await receiveUpload(ctx, pocDir, 'alt', 'jpg');
    const other = await receiveUpload(ctx, pocDir, 'zwei');
    await saveNews(ctx, {
      ...NEWS,
      gallery: [
        { uploadId: jpg, alt: 'Alt' },
        { uploadId: other, alt: 'Zwei' },
      ],
    });
    const replacement = await receiveUpload(ctx, pocDir, 'neu');
    const result = await saveNews(ctx, {
      id: ID,
      gallery: [
        { uploadId: replacement, alt: 'Neu' },
        { file: `media/${ID}-gallery-2.webp`, alt: 'Zwei' },
      ],
    });
    expect(result.isError, text(result)).toBeUndefined();
    expect((await galleryOf(dir, 'news', ID))?.map((photo) => photo.file)).toEqual([
      `media/${ID}-gallery-3.webp`,
      `media/${ID}-gallery-2.webp`,
    ]);
    expect(await exists(join(dir, `media/${ID}-gallery-1.jpg`))).toBe(false);
    expect(await readFile(join(dir, `media/${ID}-gallery-3.webp`), 'utf8')).toBe('neu');
    expect(await readFile(join(dir, `media/${ID}-gallery-2.webp`), 'utf8')).toBe('zwei');
    expect(await git(dir, ['status', '--porcelain'])).toBe('');
  });

  it('accepts existing media and deletes on removal only files no other entry uses', async () => {
    const { ctx, draftDir } = await createTestPoc();
    const dir = draftDir;
    await saveNews(ctx, {
      ...NEWS,
      gallery: [
        { file: 'media/zweikampf.webp', alt: 'Zweikampf' },
        { file: 'media/sprungwurf.webp', alt: 'Sprungwurf' },
      ],
    });
    expect((await galleryOf(dir, 'news', ID))?.map((photo) => photo.file)).toEqual([
      'media/zweikampf.webp',
      'media/sprungwurf.webp',
    ]);
    await saveNews(ctx, { id: ID, gallery: null });
    // The youth team still uses this photo; the other one is no longer used anywhere.
    expect(await exists(join(dir, 'media/sprungwurf.webp'))).toBe(true);
    expect(await exists(join(dir, 'media/zweikampf.webp'))).toBe(false);
  });

  it('names the photo in the error and leaves nothing behind', async () => {
    const { ctx, pocDir, draftDir, ensureDraft } = await createTestPoc();
    const dir = draftDir;
    const upload = await receiveUpload(ctx, pocDir, 'eins');
    const pdf = await receiveUpload(ctx, pocDir, 'pdf', 'pdf');
    await ensureDraft();
    const before = await git(dir, ['rev-parse', 'HEAD']);
    const result = await saveNews(ctx, {
      ...NEWS,
      gallery: [
        { uploadId: upload, alt: 'Eins' },
        { uploadId: pdf, alt: 'Zwei' },
      ],
    });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('gallery, Foto 2:');
    expect(await git(dir, ['rev-parse', 'HEAD'])).toBe(before);
    expect(await git(dir, ['status', '--porcelain'])).toBe('');
  });

  it('refuses the same upload or file twice in one gallery, naming the photos', async () => {
    const { ctx, pocDir } = await createTestPoc();
    const upload = await receiveUpload(ctx, pocDir, 'eins');
    const twiceUpload = await saveNews(ctx, {
      ...NEWS,
      gallery: [
        { uploadId: upload, alt: 'Eins' },
        { file: 'media/sprungwurf.webp', alt: 'Zwei' },
        { uploadId: upload, alt: 'Drei' },
      ],
    });
    expect(twiceUpload.isError).toBe(true);
    expect(text(twiceUpload)).toContain(
      'gallery: Foto 1 und Foto 3 sind derselbe Upload. Jedes Foto nur einmal angeben.',
    );
    const twiceFile = await saveNews(ctx, {
      ...NEWS,
      gallery: [
        { file: 'media/sprungwurf.webp', alt: 'Eins' },
        { file: 'media/sprungwurf.webp', alt: 'Zwei' },
      ],
    });
    expect(twiceFile.isError).toBe(true);
    expect(text(twiceFile)).toContain(
      'gallery: Foto 1 und Foto 2 sind dieselbe Datei. Jedes Foto nur einmal angeben.',
    );
  });

  it('refuses a gallery with a single photo with the schema message', async () => {
    const { ctx, pocDir } = await createTestPoc();
    const upload = await receiveUpload(ctx, pocDir, 'eins');
    const result = await saveNews(ctx, { ...NEWS, gallery: [{ uploadId: upload, alt: 'Eins' }] });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('Eine Galerie braucht mindestens 2 Fotos');
  });

  it('moves gallery files on rename and drops them on discard_entry', async () => {
    const { ctx, pocDir, draftDir } = await createTestPoc();
    const dir = draftDir;
    await saveNews(ctx, {
      ...NEWS,
      gallery: [
        { uploadId: await receiveUpload(ctx, pocDir, 'eins'), alt: 'Eins' },
        { uploadId: await receiveUpload(ctx, pocDir, 'zwei'), alt: 'Zwei' },
      ],
    });
    const renamed = await renameContent(ctx, { collection: 'news', id: ID, newId: 'turnier' });
    expect(renamed.isError, text(renamed)).toBeUndefined();
    expect((await galleryOf(dir, 'news', 'turnier'))?.map((photo) => photo.file)).toEqual([
      'media/turnier-gallery-1.webp',
      'media/turnier-gallery-2.webp',
    ]);
    expect(await readFile(join(dir, 'media/turnier-gallery-2.webp'), 'utf8')).toBe('zwei');
    expect(await exists(join(dir, `media/${ID}-gallery-1.webp`))).toBe(false);

    const discarded = await discardEntry(ctx, { collection: 'news', id: 'turnier' });
    expect(discarded.isError, text(discarded)).toBeUndefined();
    expect(await exists(join(dir, 'media/turnier-gallery-1.webp'))).toBe(false);
    expect(await exists(join(dir, 'media/turnier-gallery-2.webp'))).toBe(false);
    expect(await git(dir, ['status', '--porcelain'])).toBe('');
  });
});

describe('save_page image and gallery', () => {
  it('stores an image and a gallery, and null removes both with their files', async () => {
    const { ctx, pocDir, draftDir } = await createTestPoc();
    const dir = draftDir;
    const result = await savePage(ctx, {
      id: 'geschichte',
      image: { uploadId: await receiveUpload(ctx, pocDir, 'heim'), alt: 'Vereinsheim' },
      gallery: [
        { uploadId: await receiveUpload(ctx, pocDir, 'eins'), alt: 'Eins' },
        { file: 'media/sprungwurf.webp', alt: 'Sprungwurf', caption: 'Derby' },
      ],
    });
    expect(result.isError, text(result)).toBeUndefined();
    const page = (await readEntry(directorySource(dir), 'pages', 'geschichte'))?.data;
    expect(page?.image).toEqual({ file: 'media/geschichte.webp', alt: 'Vereinsheim' });
    expect(page?.gallery).toEqual([
      { file: 'media/geschichte-gallery-1.webp', alt: 'Eins' },
      { file: 'media/sprungwurf.webp', alt: 'Sprungwurf', caption: 'Derby' },
    ]);
    expect(page?.title).toBe('Geschichte');

    const removed = await savePage(ctx, { id: 'geschichte', image: null, gallery: null });
    expect(removed.isError, text(removed)).toBeUndefined();
    const after = (await readEntry(directorySource(dir), 'pages', 'geschichte'))?.data;
    expect(after).not.toHaveProperty('image');
    expect(after).not.toHaveProperty('gallery');
    expect(await exists(join(dir, 'media/geschichte.webp'))).toBe(false);
    expect(await exists(join(dir, 'media/geschichte-gallery-1.webp'))).toBe(false);
    // The youth team still uses this photo.
    expect(await exists(join(dir, 'media/sprungwurf.webp'))).toBe(true);
  });

  it('accepts uploads, files and null for image and gallery in the tool input', async () => {
    const poc = await createTestPoc();
    const server = await createServer(poc.config);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: 'test', version: '0' });
    await client.connect(clientTransport);
    const gallery = [
      { uploadId: await receiveUpload(poc.ctx, poc.pocDir, 'eins'), alt: 'Eins' },
      { file: 'media/zweikampf.webp', alt: 'Zweikampf' },
    ];
    for (const [name, args] of [
      [
        'save_page',
        {
          id: 'geschichte',
          image: { file: 'media/sprungwurf.webp', alt: 'Sprungwurf' },
          gallery,
        },
      ],
      ['save_page', { id: 'geschichte', image: null, gallery: null }],
      [
        'save_news',
        {
          id: '2026-11-01-saisonstart',
          gallery: [
            { file: 'media/zweikampf.webp', alt: 'Zweikampf' },
            { file: 'media/sprungwurf.webp', alt: 'Sprungwurf', caption: 'Tor' },
          ],
        },
      ],
      ['save_news', { id: '2026-11-01-saisonstart', gallery: null }],
    ] as const) {
      const result = await client.callTool({ name, arguments: args });
      expect(result.isError, `${name}: ${JSON.stringify(result.content)}`).toBeFalsy();
    }
    const refused = await client.callTool({
      name: 'save_page',
      arguments: { id: 'geschichte', gallery: [{ file: 'media/zweikampf.webp' }] },
    });
    expect(refused.isError).toBe(true);
    await client.close();
  });
});

describe('photos shared between image and gallery of one entry', () => {
  it('never overwrites the title image with a new gallery upload, nor reuses a dropped number', async () => {
    const { ctx, pocDir, draftDir } = await createTestPoc();
    const dir = draftDir;
    const first = await receiveUpload(ctx, pocDir, 'eins');
    const second = await receiveUpload(ctx, pocDir, 'zwei');
    await saveNews(ctx, {
      ...NEWS,
      gallery: [
        { uploadId: first, alt: 'Eins' },
        { uploadId: second, alt: 'Zwei' },
      ],
    });
    const one = `media/${ID}-gallery-1.webp`;
    const two = `media/${ID}-gallery-2.webp`;
    await saveNews(ctx, { id: ID, image: { file: one, alt: 'Titel' } });

    const third = await receiveUpload(ctx, pocDir, 'drei');
    const saved = await saveNews(ctx, {
      id: ID,
      gallery: [
        { uploadId: third, alt: 'Drei' },
        { file: two, alt: 'Zwei' },
      ],
    });
    expect(saved.isError, text(saved)).toBeUndefined();
    expect(await readFile(join(dir, one), 'utf8')).toBe('eins');
    const gallery = await galleryOf(dir, 'news', ID);
    expect(gallery?.[0]?.file).not.toBe(one);
    expect(await readFile(join(dir, gallery?.[0]?.file ?? ''), 'utf8')).toBe('drei');
  });

  it('gives a new title image its own file while the gallery still shows the old one', async () => {
    const { ctx, pocDir, draftDir } = await createTestPoc();
    const dir = draftDir;
    const title = await receiveUpload(ctx, pocDir, 'alt');
    await saveNews(ctx, { ...NEWS, image: { uploadId: title, alt: 'Titel' } });
    const main = `media/${ID}.webp`;
    const other = await receiveUpload(ctx, pocDir, 'anderes');
    await saveNews(ctx, {
      id: ID,
      gallery: [
        { file: main, alt: 'Titel in der Galerie' },
        { uploadId: other, alt: 'Anderes' },
      ],
    });

    const replacement = await receiveUpload(ctx, pocDir, 'neu');
    const saved = await saveNews(ctx, { id: ID, image: { uploadId: replacement, alt: 'Neu' } });
    expect(saved.isError, text(saved)).toBeUndefined();
    expect(await readFile(join(dir, main), 'utf8')).toBe('alt');
    const image = (await readEntry(directorySource(dir), 'news', ID))?.data.image as Photo;
    expect(image.file).not.toBe(main);
    expect(await readFile(join(dir, image.file), 'utf8')).toBe('neu');
    expect((await galleryOf(dir, 'news', ID))?.[0]?.file).toBe(main);
  });
});
