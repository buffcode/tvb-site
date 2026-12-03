import { directorySource } from '@tvb/schema/node';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readEntry } from '../src/content-files.ts';
import { saveMerged } from '../src/save-merged.ts';
import { createUpload } from '../src/uploads.ts';
import { createTestPoc, editor } from './helpers.ts';
import { resultText } from '../src/result.ts';

const text = resultText;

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
  it('derives the id from the name and refuses a duplicate instead of suffixing', async () => {
    const { ctx, repo, draftDir } = await createTestPoc();
    const request = { collection: 'venues' as const, nameField: 'name' as const, fields: venue };
    expect((await saveMerged(ctx, request)).isError).toBeUndefined();
    const again = await saveMerged(ctx, request);
    expect(again.isError).toBe(true);
    expect(text(again)).toBe(
      '„Sporthalle Nord“ gibt es schon (ID sporthalle-nord). Zum Ändern die id angeben; für einen zweiten Eintrag eine eigene id wählen.',
    );
    expect(
      await readEntry(directorySource(draftDir), 'venues', 'sporthalle-nord-2'),
    ).toBeUndefined();
    expect(await repo.changes()).toHaveLength(1);
    const chosen = await saveMerged(ctx, { ...request, id: 'sporthalle-nord-zwei' });
    expect(chosen.isError).toBeUndefined();
  });

  it('says so when a merge empties a list', async () => {
    const { ctx, draftDir } = await createTestPoc();
    const result = await saveMerged(ctx, {
      collection: 'teams',
      id: 'damen-1',
      nameField: 'name',
      fields: { trainingSlots: [], coaches: ['trainer-damen-1'] },
    });
    expect(result.isError).toBeUndefined();
    expect(text(result)).toContain('Hinweis: trainingSlots ist jetzt leer.');
    expect(text(result)).not.toContain('coaches ist jetzt leer');
    const again = await saveMerged(ctx, {
      collection: 'teams',
      id: 'damen-1',
      nameField: 'name',
      fields: { trainingSlots: [] },
    });
    expect(text(again)).not.toContain('Hinweis');
    expect(
      (await readEntry(directorySource(draftDir), 'teams', 'damen-1'))?.data.trainingSlots,
    ).toEqual([]);
  });

  it('refuses a new entry without a name', async () => {
    const { ctx } = await createTestPoc();
    const result = await saveMerged(ctx, { collection: 'venues', nameField: 'name', fields: {} });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('Name');
  });

  it('merges into an existing entry, keeps unsent fields and replaces lists whole', async () => {
    const { ctx, draftDir, ensureDraft } = await createTestPoc();
    const before = await readEntry(directorySource(await ensureDraft()), 'teams', 'damen-1');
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
    const entry = await readEntry(directorySource(draftDir), 'teams', 'damen-1');
    expect(entry?.data.trainingSlots).toEqual(trainingSlots);
    expect(entry?.data.league).toBe(before?.data.league);
    expect(entry?.data.name).toBe('1. Damen');
  });

  it('creates an entry with exactly an unknown id', async () => {
    const { ctx, draftDir } = await createTestPoc();
    const result = await saveMerged(ctx, {
      collection: 'venues',
      id: 'halle-x',
      nameField: 'name',
      fields: venue,
    });
    expect(result.isError).toBeUndefined();
    expect(await readEntry(directorySource(draftDir), 'venues', 'halle-x')).toBeDefined();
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
    const { ctx, draftDir } = await createTestPoc();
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
    const entry = await readEntry(directorySource(draftDir), 'pages', 'testseite');
    expect(entry?.data.title).toBe('Neue Seite');
    expect(entry?.body).toBe('Erster Text\n');
  });

  it('stores photo media as { file, alt } and marks the upload used after success', async () => {
    const { ctx, pocDir, draftDir } = await createTestPoc();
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
    const entry = await readEntry(directorySource(draftDir), 'teams', 'damen-1');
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

  it('points to the file already in the draft when an upload id is used twice', async () => {
    const { ctx, repo } = await createTestPoc();
    const { pocDir } = { pocDir: ctx.config.pocDir };
    const uploadId = await receive(pocDir, 'webp');
    const media = [
      {
        field: 'photo',
        kinds: ['image' as const],
        main: true,
        photo: true,
        input: { uploadId, alt: 'Team' },
      },
    ];
    const request = { collection: 'teams' as const, id: 'damen-1', nameField: 'name' as const };
    expect((await saveMerged(ctx, { ...request, fields: {}, media })).isError).toBeUndefined();
    const again = await saveMerged(ctx, { ...request, fields: { league: 'Liga' }, media });
    expect(again.isError).toBe(true);
    expect(text(again)).toContain('schon verwendet');
    expect(text(again)).toContain(
      'Die Datei liegt schon im Entwurf als media/damen-1.webp; verwende file: "media/damen-1.webp".',
    );
    expect(await repo.changes()).toHaveLength(1);
  });
});
