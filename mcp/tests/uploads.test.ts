import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LocalUploadStore } from '../src/local-uploads.ts';
import { UPLOAD_ID } from '../src/upload-store.ts';
import { resolveUpload } from '../src/uploads.ts';
import { createTestPoc, createUpload, editor } from './helpers.ts';

async function receive(pocDir: string, id: string, ext = 'webp') {
  const path = join(pocDir, 'uploads', `${id}.json`);
  const record = JSON.parse(await readFile(path, 'utf8'));
  await writeFile(join(pocDir, 'uploads', `${id}.${ext}`), 'RIFF0000WEBP');
  await writeFile(path, JSON.stringify({ ...record, file: `${id}.${ext}` }));
}

describe('uploads', () => {
  it('creates a record with a random id that expires after 30 minutes', async () => {
    const { pocDir } = await createTestPoc();
    const now = new Date('2026-12-01T10:00:00Z');
    const { id } = await createUpload(pocDir, editor, now);
    expect(id).toMatch(UPLOAD_ID);
    const record = await new LocalUploadStore(pocDir).record(id);
    expect(record?.expiresAt).toBe('2026-12-01T10:30:00.000Z');
    expect(record?.editor).toBe('erika@example.org');
  });

  it('resolves a received upload once', async () => {
    const { pocDir } = await createTestPoc();
    const { id } = await createUpload(pocDir, editor);
    expect(await resolveUpload(new LocalUploadStore(pocDir), id, editor)).toMatchObject({
      ok: false,
      message: expect.stringContaining('noch nicht hochgeladen'),
    });
    await receive(pocDir, id);
    expect(await resolveUpload(new LocalUploadStore(pocDir), id, editor)).toEqual({
      ok: true,
      ext: 'webp',
    });
    await new LocalUploadStore(pocDir).markUsed(id, 'media/x.webp');
    expect(await resolveUpload(new LocalUploadStore(pocDir), id, editor)).toMatchObject({
      ok: false,
      message: expect.stringContaining('schon verwendet'),
    });
  });

  it('accepts a received PDF', async () => {
    const { pocDir } = await createTestPoc();
    const { id } = await createUpload(pocDir, editor);
    await receive(pocDir, id, 'pdf');
    expect(await resolveUpload(new LocalUploadStore(pocDir), id, editor)).toEqual({
      ok: true,
      ext: 'pdf',
    });
  });

  it('rejects unknown, foreign and expired uploads', async () => {
    const { pocDir } = await createTestPoc();
    expect(
      await resolveUpload(new LocalUploadStore(pocDir), '../../etc/passwd', editor),
    ).toMatchObject({ ok: false });
    expect(await resolveUpload(new LocalUploadStore(pocDir), 'a'.repeat(32), editor)).toMatchObject(
      {
        ok: false,
        message: 'Unbekannte Upload-ID.',
      },
    );
    const { id } = await createUpload(pocDir, editor, new Date('2026-12-01T10:00:00Z'));
    await receive(pocDir, id);
    const other = { ...editor, email: 'max@example.org' };
    expect(await resolveUpload(new LocalUploadStore(pocDir), id, other)).toMatchObject({
      message: 'Unbekannte Upload-ID.',
    });
    const later = new Date('2026-12-01T10:31:00Z');
    expect(await resolveUpload(new LocalUploadStore(pocDir), id, editor, later)).toMatchObject({
      ok: true,
    });
    const pending = await createUpload(pocDir, editor, new Date('2026-12-01T10:00:00Z'));
    expect(
      await resolveUpload(new LocalUploadStore(pocDir), pending.id, editor, later),
    ).toMatchObject({
      ok: false,
      message: expect.stringContaining('abgelaufen'),
    });
  });
});
