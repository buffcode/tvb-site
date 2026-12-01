import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readEntry } from '../src/content-files.ts';
import { saveMerged } from '../src/save-merged.ts';
import { createUpload } from '../src/uploads.ts';
import { createTestPoc, editor } from './helpers.ts';

const text = (result: { content: { text: string }[] }) => result.content[0]?.text ?? '';

const venue = {
  name: 'Sporthalle Nord',
  kind: 'hall',
  street: 'Hallenweg 1',
  postalCode: '12345',
  city: 'Biefang',
};

async function receive(pocDir: string, ext: string): Promise<string> {
  const { id } = await createUpload(pocDir, editor);
  const path = join(pocDir, 'uploads', `${id}.json`);
  const record = JSON.parse(await readFile(path, 'utf8'));
  await writeFile(join(pocDir, 'uploads', `${id}.${ext}`), 'datei');
  await writeFile(path, JSON.stringify({ ...record, file: `${id}.${ext}` }));
  return id;
}

describe('saveMerged', () => {
  it('derives the id from the name and suffixes -2 on collision', async () => {
    const { ctx, repo } = await createTestPoc();
    const request = { collection: 'venues' as const, nameField: 'name' as const, fields: venue };
    expect((await saveMerged(ctx, request)).isError).toBeUndefined();
    expect((await saveMerged(ctx, request)).isError).toBeUndefined();
    expect(await readEntry(repo.draftDir, 'venues', 'sporthalle-nord')).toBeDefined();
    expect(await readEntry(repo.draftDir, 'venues', 'sporthalle-nord-2')).toBeDefined();
  });

  it('refuses a new entry without a name', async () => {
    const { ctx } = await createTestPoc();
    const result = await saveMerged(ctx, { collection: 'venues', nameField: 'name', fields: {} });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('Name');
  });

  it('merges into an existing entry, keeps unsent fields and replaces lists whole', async () => {
    const { ctx, repo } = await createTestPoc();
    const before = await readEntry(await repo.ensureDraft(), 'teams', 'damen-1');
    const trainingSlots = [
      { weekday: 'wed', start: '18:00', end: '19:30', venue: 'sporthalle-beispiel' },
    ];
    const result = await saveMerged(ctx, {
      collection: 'teams',
      id: 'damen-1',
      nameField: 'name',
      fields: { trainingSlots, league: undefined },
    });
    expect(result.isError).toBeUndefined();
    const entry = await readEntry(repo.draftDir, 'teams', 'damen-1');
    expect(entry?.data.trainingSlots).toEqual(trainingSlots);
    expect(entry?.data.league).toBe(before?.data.league);
    expect(entry?.data.name).toBe('1. Damen');
  });

  it('creates an entry with exactly an unknown id', async () => {
    const { ctx, repo } = await createTestPoc();
    const result = await saveMerged(ctx, {
      collection: 'venues',
      id: 'halle-x',
      nameField: 'name',
      fields: venue,
    });
    expect(result.isError).toBeUndefined();
    expect(await readEntry(repo.draftDir, 'venues', 'halle-x')).toBeDefined();
  });

  it('refuses an invalid id before touching any file', async () => {
    const { ctx, repo } = await createTestPoc();
    const result = await saveMerged(ctx, {
      collection: 'venues',
      id: '../x',
      nameField: 'name',
      fields: venue,
    });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('Ungültige ID');
    expect(await repo.hasDraft()).toBe(false);
  });

  it('writes the body for markdown collections and keeps it when omitted on merge', async () => {
    const { ctx, repo } = await createTestPoc();
    await saveMerged(ctx, {
      collection: 'pages',
      id: 'testseite',
      nameField: 'title',
      fields: { title: 'Testseite' },
      body: 'Erster Text',
    });
    await saveMerged(ctx, {
      collection: 'pages',
      id: 'testseite',
      nameField: 'title',
      fields: { title: 'Neue Seite' },
    });
    const entry = await readEntry(repo.draftDir, 'pages', 'testseite');
    expect(entry?.data.title).toBe('Neue Seite');
    expect(entry?.body).toBe('Erster Text\n');
  });

  it('stores photo media as { file, alt } and marks the upload used after success', async () => {
    const { ctx, repo, pocDir } = await createTestPoc();
    const uploadId = await receive(pocDir, 'webp');
    const result = await saveMerged(ctx, {
      collection: 'teams',
      id: 'damen-1',
      nameField: 'name',
      fields: {},
      media: [
        {
          field: 'photo',
          kinds: ['image'],
          main: true,
          photo: true,
          input: { uploadId, alt: 'Team' },
        },
      ],
    });
    expect(result.isError).toBeUndefined();
    const entry = await readEntry(repo.draftDir, 'teams', 'damen-1');
    expect(entry?.data.photo).toEqual({ file: 'media/damen-1.webp', alt: 'Team' });
    const record = JSON.parse(await readFile(join(pocDir, 'uploads', `${uploadId}.json`), 'utf8'));
    expect(record.usedAt).toBeTruthy();
  });

  it('leaves the upload unused when validation fails', async () => {
    const { ctx, pocDir } = await createTestPoc();
    const uploadId = await receive(pocDir, 'webp');
    const result = await saveMerged(ctx, {
      collection: 'teams',
      id: 'neu-team',
      nameField: 'name',
      fields: { name: 'Neu' },
      media: [
        {
          field: 'photo',
          kinds: ['image'],
          main: true,
          photo: true,
          input: { uploadId, alt: 'x' },
        },
      ],
    });
    expect(result.isError).toBe(true);
    const record = JSON.parse(await readFile(join(pocDir, 'uploads', `${uploadId}.json`), 'utf8'));
    expect(record.usedAt).toBeUndefined();
  });
});
