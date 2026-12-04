import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { draftSnapshot } from '../src/context.ts';
import { resolveMedia } from '../src/media.ts';
import { createTestPoc, createUpload, editor } from './helpers.ts';

async function receive(pocDir: string, ext: string): Promise<string> {
  const { id } = await createUpload(pocDir, editor);
  const path = join(pocDir, 'uploads', `${id}.json`);
  const record = JSON.parse(await readFile(path, 'utf8'));
  await writeFile(join(pocDir, 'uploads', `${id}.${ext}`), 'datei');
  await writeFile(path, JSON.stringify({ ...record, file: `${id}.${ext}` }));
  return id;
}

const base = {
  owner: 'teams/damen-1',
  entryId: 'damen-1',
  field: 'photo',
  main: true,
  kinds: ['image' as const],
};

describe('resolveMedia', () => {
  it('requires exactly one of uploadId and file', async () => {
    const { ctx } = await createTestPoc();
    const draft = await draftSnapshot(ctx);
    for (const input of [{}, { uploadId: 'a'.repeat(32), file: 'media/x.webp' }]) {
      const result = await resolveMedia(ctx, draft, { ...base, input });
      expect(result).toMatchObject({ ok: false, message: expect.stringContaining('genau eines') });
    }
  });

  it('passes an existing file through unchanged', async () => {
    const { ctx } = await createTestPoc();
    const draft = await draftSnapshot(ctx);
    const result = await resolveMedia(ctx, draft, {
      ...base,
      input: { file: 'media/zweikampf.webp' },
    });
    expect(result).toEqual({
      ok: true,
      ref: 'media/zweikampf.webp',
      extraFiles: [],
      removeFiles: [],
    });
  });

  it('copies an upload to media/<id>.<ext> and lists other extensions for removal', async () => {
    const { ctx, pocDir, draftDir } = await createTestPoc();
    const draft = await draftSnapshot(ctx);
    await writeFile(join(draftDir, 'media', 'damen-1.png'), 'alt');
    const uploadId = await receive(pocDir, 'webp');
    const result = await resolveMedia(ctx, draft, { ...base, input: { uploadId } });
    expect(result).toEqual({
      ok: true,
      ref: 'media/damen-1.webp',
      extraFiles: [{ path: 'media/damen-1.webp', content: new TextEncoder().encode('datei') }],
      removeFiles: ['media/damen-1.png'],
      uploadId,
    });
  });

  it('names a non-main field media/<id>-<field>.<ext>', async () => {
    const { ctx, pocDir } = await createTestPoc();
    const draft = await draftSnapshot(ctx);
    const uploadId = await receive(pocDir, 'png');
    const result = await resolveMedia(ctx, draft, {
      owner: 'sponsors/beispiel',
      entryId: 'beispiel',
      field: 'logo',
      kinds: ['image'],
      input: { uploadId },
    });
    expect(result).toMatchObject({ ok: true, ref: 'media/beispiel-logo.png' });
  });

  it('refuses a PDF where only images are allowed, in German', async () => {
    const { ctx, pocDir } = await createTestPoc();
    const draft = await draftSnapshot(ctx);
    const uploadId = await receive(pocDir, 'pdf');
    const result = await resolveMedia(ctx, draft, { ...base, input: { uploadId } });
    expect(result).toMatchObject({ ok: false, message: expect.stringContaining('Bild') });
    const accepted = await resolveMedia(ctx, draft, {
      ...base,
      kinds: ['pdf'],
      input: { uploadId },
    });
    expect(accepted).toMatchObject({ ok: true, ref: 'media/damen-1.pdf' });
  });

  it('passes the upload message through for unknown or used uploads', async () => {
    const { ctx } = await createTestPoc();
    const draft = await draftSnapshot(ctx);
    const result = await resolveMedia(ctx, draft, { ...base, input: { uploadId: 'b'.repeat(32) } });
    expect(result).toEqual({ ok: false, message: 'Unbekannte Upload-ID.' });
  });

  it('refuses an upload whose file is gone, in German', async () => {
    const { ctx, pocDir } = await createTestPoc();
    const draft = await draftSnapshot(ctx);
    const uploadId = await receive(pocDir, 'webp');
    await rm(join(pocDir, 'uploads', `${uploadId}.webp`));
    const result = await resolveMedia(ctx, draft, { ...base, input: { uploadId } });
    expect(result).toEqual({
      ok: false,
      message:
        'Die hochgeladene Datei fehlt. Bitte request_upload erneut aufrufen und die Datei noch einmal hochladen.',
    });
  });
});
