import { directorySource } from '@tvb/schema';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readEntry } from '../src/content-files.ts';
import { assignRole } from '../src/tools/assign-role.ts';
import { saveDepartment } from '../src/tools/save-department.ts';
import { saveDocument } from '../src/tools/save-document.ts';
import { saveFees } from '../src/tools/save-fees.ts';
import { savePage } from '../src/tools/save-page.ts';
import { savePerson } from '../src/tools/save-person.ts';
import { saveSponsor } from '../src/tools/save-sponsor.ts';
import { saveVenue } from '../src/tools/save-venue.ts';
import { requestUpload } from '../src/tools/upload.ts';
import { createTestPoc } from './helpers.ts';
import { resultText } from '../src/result.ts';

const text = resultText;

async function receiveUpload(
  ctx: Parameters<typeof requestUpload>[0],
  pocDir: string,
  ext: string,
  body: Buffer | string,
) {
  const id = /u\/([0-9a-f]{32})/.exec(text(await requestUpload(ctx)))?.[1] ?? '';
  const recordPath = join(pocDir, 'uploads', `${id}.json`);
  await writeFile(join(pocDir, 'uploads', `${id}.${ext}`), body);
  const record = JSON.parse(await readFile(recordPath, 'utf8'));
  await writeFile(recordPath, JSON.stringify({ ...record, file: `${id}.${ext}` }));
  return id;
}

const PDF = '%PDF-1.4\n%%EOF\n';
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

describe('save_department', () => {
  it('creates a department and keeps other fields on change', async () => {
    const { ctx, repo } = await createTestPoc();
    const created = await saveDepartment(ctx, { name: 'Volleyball', description: 'Netz und Ball' });
    expect(created.isError).toBeUndefined();
    const entry = await readEntry(directorySource(repo.draftDir), 'departments', 'volleyball');
    expect(entry?.data.name).toBe('Volleyball');
    await saveDepartment(ctx, { id: 'volleyball', intake: 'full' });
    const changed = await readEntry(directorySource(repo.draftDir), 'departments', 'volleyball');
    expect(changed?.data).toMatchObject({ description: 'Netz und Ball', intake: 'full' });
  });

  it('returns German issues for invalid input', async () => {
    const { ctx } = await createTestPoc();
    const result = await saveDepartment(ctx, { name: 'Volleyball', intake: 'maybe' });
    expect(result.isError).toBe(true);
    expect(text(result)).toMatch(/intake/);
  });
});

describe('save_person', () => {
  it('creates a person', async () => {
    const { ctx, repo } = await createTestPoc();
    await savePerson(ctx, { name: 'Tina Test' });
    expect(
      (await readEntry(directorySource(repo.draftDir), 'people', 'tina-test'))?.data.name,
    ).toBe('Tina Test');
  });

  it('stores an uploaded photo as { file, alt }', async () => {
    const { ctx, repo, pocDir } = await createTestPoc();
    const uploadId = await receiveUpload(ctx, pocDir, 'png', PNG);
    const result = await savePerson(ctx, {
      name: 'Tina Test',
      photo: { uploadId, alt: 'Tina am Netz' },
    });
    expect(result.isError).toBeUndefined();
    const entry = await readEntry(directorySource(repo.draftDir), 'people', 'tina-test');
    expect(entry?.data.photo).toEqual({ file: 'media/tina-test.png', alt: 'Tina am Netz' });
  });

  it('keeps other fields when one changes and rejects invalid ones', async () => {
    const { ctx, repo } = await createTestPoc();
    const before = await readEntry(directorySource(repo.contentDir), 'people', 'erika-mustermann');
    await savePerson(ctx, { id: 'erika-mustermann', archived: true });
    const after = await readEntry(directorySource(repo.draftDir), 'people', 'erika-mustermann');
    expect(after?.data).toEqual({ ...before?.data, archived: true });
    const bad = await savePerson(ctx, { id: 'erika-mustermann', name: '' });
    expect(bad.isError).toBe(true);
  });
  it('removes the phone number when sent as null', async () => {
    const { ctx, repo } = await createTestPoc();
    await savePerson(ctx, { id: 'erika-mustermann', phone: '0261 12345' });
    const result = await savePerson(ctx, { id: 'erika-mustermann', phone: null });
    expect(result.isError).toBeUndefined();
    const entry = await readEntry(directorySource(repo.draftDir), 'people', 'erika-mustermann');
    expect(entry?.data).not.toHaveProperty('phone');
    expect(entry?.data.name).toBeTruthy();
  });
});

describe('assign_role', () => {
  it('replaces the people of a role', async () => {
    const { ctx, repo } = await createTestPoc();
    const result = await assignRole(ctx, { id: 'jugendleitung', people: ['max-mustermann'] });
    expect(result.isError).toBeUndefined();
    const entry = await readEntry(directorySource(repo.draftDir), 'roles', 'jugendleitung');
    expect(entry?.data.people).toEqual(['max-mustermann']);
    expect(entry?.data.title).toBeTruthy();
  });

  it('fails with the reference issue for an unknown person', async () => {
    const { ctx } = await createTestPoc();
    const result = await assignRole(ctx, { id: 'jugendleitung', people: ['gibt-es-nicht'] });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('gibt-es-nicht');
  });

  it('creates a role with title and kind', async () => {
    const { ctx, repo } = await createTestPoc();
    const result = await assignRole(ctx, {
      title: 'Kassenwart',
      kind: 'board',
      people: ['erika-mustermann'],
    });
    expect(result.isError).toBeUndefined();
    expect(
      (await readEntry(directorySource(repo.draftDir), 'roles', 'kassenwart'))?.data.kind,
    ).toBe('board');
  });
});

describe('save_venue', () => {
  it('creates a venue', async () => {
    const { ctx, repo } = await createTestPoc();
    const result = await saveVenue(ctx, {
      name: 'Platz am Fluss',
      kind: 'field',
      street: 'Flussweg 1',
      postalCode: '12345',
      city: 'Beispielstadt',
    });
    expect(result.isError).toBeUndefined();
    expect(
      await readEntry(directorySource(repo.draftDir), 'venues', 'platz-am-fluss'),
    ).toBeTruthy();
  });

  it('keeps street and city when renaming', async () => {
    const { ctx, repo } = await createTestPoc();
    const before = await readEntry(
      directorySource(repo.contentDir),
      'venues',
      'sporthalle-beispiel',
    );
    await saveVenue(ctx, { id: 'sporthalle-beispiel', name: 'Neue Halle' });
    const after = await readEntry(directorySource(repo.draftDir), 'venues', 'sporthalle-beispiel');
    expect(after?.data).toEqual({ ...before?.data, name: 'Neue Halle' });
  });

  it('returns issues for an invalid postal code', async () => {
    const { ctx } = await createTestPoc();
    const result = await saveVenue(ctx, { id: 'sporthalle-beispiel', postalCode: '12' });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('Postleitzahl');
  });
});

describe('save_document', () => {
  it('stores an uploaded PDF as media/<id>.pdf', async () => {
    const { ctx, repo, pocDir } = await createTestPoc();
    const uploadId = await receiveUpload(ctx, pocDir, 'pdf', PDF);
    const result = await saveDocument(ctx, {
      title: 'Satzung',
      group: 'Verein',
      file: { uploadId },
    });
    expect(result.isError).toBeUndefined();
    const entry = await readEntry(directorySource(repo.draftDir), 'documents', 'satzung');
    expect(entry?.data.file).toBe('media/satzung.pdf');
    expect(await readFile(join(repo.draftDir, 'media/satzung.pdf'), 'utf8')).toBe(PDF);
  });

  it('keeps the file when only the title changes', async () => {
    const { ctx, repo } = await createTestPoc();
    await saveDocument(ctx, { id: 'eintrittserklaerung', title: 'Beitrittserklärung' });
    const entry = await readEntry(
      directorySource(repo.draftDir),
      'documents',
      'eintrittserklaerung',
    );
    expect(entry?.data).toMatchObject({
      title: 'Beitrittserklärung',
      file: 'media/eintrittserklaerung.pdf',
    });
  });

  it('refuses a new document without a file', async () => {
    const { ctx } = await createTestPoc();
    const result = await saveDocument(ctx, { title: 'Ohne Datei', group: 'Verein' });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('file');
  });
});

describe('save_sponsor', () => {
  it('stores an uploaded image as the logo', async () => {
    const { ctx, repo, pocDir } = await createTestPoc();
    const uploadId = await receiveUpload(ctx, pocDir, 'png', PNG);
    const result = await saveSponsor(ctx, { name: 'Bäckerei Korn', logo: { uploadId } });
    expect(result.isError).toBeUndefined();
    const entry = await readEntry(directorySource(repo.draftDir), 'sponsors', 'baeckerei-korn');
    expect(entry?.data.logo).toBe('media/baeckerei-korn.png');
  });

  it('keeps other fields on change and rejects a non-https url', async () => {
    const { ctx, repo } = await createTestPoc();
    await saveSponsor(ctx, { id: 'beispiel-sponsor', level: 'partner' });
    const entry = await readEntry(directorySource(repo.draftDir), 'sponsors', 'beispiel-sponsor');
    expect(entry?.data).toMatchObject({ level: 'partner', logo: 'media/beispiel-sponsor.png' });
    const bad = await saveSponsor(ctx, { id: 'beispiel-sponsor', url: 'http://example.org' });
    expect(bad.isError).toBe(true);
  });
});

describe('save_fees', () => {
  it('creates a fee table', async () => {
    const { ctx, repo } = await createTestPoc();
    const result = await saveFees(ctx, {
      title: 'Kursgebühren',
      rows: [{ category: 'Kurs', amountEur: 30, period: 'once' }],
    });
    expect(result.isError).toBeUndefined();
    expect(await readEntry(directorySource(repo.draftDir), 'fees', 'kursgebuehren')).toBeTruthy();
  });

  it('keeps rows on a title change and rejects empty rows', async () => {
    const { ctx, repo } = await createTestPoc();
    const before = await readEntry(directorySource(repo.contentDir), 'fees', 'beitraege');
    await saveFees(ctx, { id: 'beitraege', title: 'Mitgliedsbeiträge' });
    const after = await readEntry(directorySource(repo.draftDir), 'fees', 'beitraege');
    expect(after?.data).toEqual({ ...before?.data, title: 'Mitgliedsbeiträge' });
    const bad = await saveFees(ctx, { id: 'beitraege', rows: [] });
    expect(bad.isError).toBe(true);
    expect(text(bad)).toContain('Mindestens eine Zeile');
  });
});

describe('save_page', () => {
  it('creates a page with its text', async () => {
    const { ctx, repo } = await createTestPoc();
    const result = await savePage(ctx, { title: 'Hallenordnung', text: 'Bitte sauber halten.' });
    expect(result.isError).toBeUndefined();
    const entry = await readEntry(directorySource(repo.draftDir), 'pages', 'hallenordnung');
    expect(entry?.body).toContain('Bitte sauber halten.');
  });

  it('keeps the body when only the title changes', async () => {
    const { ctx, repo } = await createTestPoc();
    const before = await readEntry(directorySource(repo.contentDir), 'pages', 'geschichte');
    await savePage(ctx, { id: 'geschichte', title: 'Unsere Geschichte' });
    const after = await readEntry(directorySource(repo.draftDir), 'pages', 'geschichte');
    expect(after?.data.title).toBe('Unsere Geschichte');
    expect(after?.body).toBe(before?.body);
  });

  it('refuses a reserved page id', async () => {
    const { ctx } = await createTestPoc();
    const result = await savePage(ctx, { id: 'termine', title: 'Termine', text: 'x' });
    expect(result.isError).toBe(true);
  });
});
