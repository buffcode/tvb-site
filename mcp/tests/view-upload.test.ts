import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { resultText, type ToolResult } from '../src/result.ts';
import { saveNews } from '../src/tools/save-news.ts';
import { requestUpload } from '../src/tools/upload.ts';
import { viewUpload } from '../src/tools/view-upload.ts';
import { createUpload } from '../src/uploads.ts';
import { createTestPoc, editor } from './helpers.ts';

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 4, 5]);
const PDF = Buffer.from('%PDF-1.4\n%%EOF\n');

type Ctx = Parameters<typeof requestUpload>[0];

async function receive(ctx: Ctx, ext: string, body: Buffer, preview?: Buffer) {
  const id = /u\/([0-9a-f]{32})/.exec(resultText(await requestUpload(ctx)))?.[1] ?? '';
  const uploads = join(ctx.config.pocDir, 'uploads');
  const recordPath = join(uploads, `${id}.json`);
  const record = JSON.parse(await readFile(recordPath, 'utf8'));
  await writeFile(join(uploads, `${id}.${ext}`), body);
  if (preview) await writeFile(join(uploads, `${id}-preview.jpg`), preview);
  await writeFile(
    recordPath,
    JSON.stringify({
      ...record,
      file: `${id}.${ext}`,
      ...(preview ? { preview: `${id}-preview.jpg` } : {}),
    }),
  );
  return id;
}

function images(result: ToolResult) {
  return result.content.filter((part) => part.type === 'image');
}

describe('view_upload', () => {
  it('returns the JPEG preview as image content with instructions for the alt text', async () => {
    const { ctx } = await createTestPoc();
    const id = await receive(ctx, 'png', PNG, JPEG);
    const result = await viewUpload(ctx, { uploadId: id });
    expect(result.isError).toBeUndefined();
    expect(result.content[0]?.type).toBe('text');
    expect(images(result)).toEqual([
      { type: 'image', mimeType: 'image/jpeg', data: JPEG.toString('base64') },
    ]);
    const message = resultText(result);
    expect(message).toContain('Beschreibe');
    expect(message).toContain('alt');
    expect(message).toContain('Kinder oder Jugendliche');
    expect(message).toContain('Einwilligung');
  });

  it('falls back to the uploaded image itself when there is no preview', async () => {
    const { ctx } = await createTestPoc();
    const id = await receive(ctx, 'png', PNG);
    expect(images(await viewUpload(ctx, { uploadId: id }))).toEqual([
      { type: 'image', mimeType: 'image/png', data: PNG.toString('base64') },
    ]);
  });

  it('falls back to the uploaded image when the recorded preview is not its own', async () => {
    const { ctx } = await createTestPoc();
    const id = await receive(ctx, 'png', PNG);
    const recordPath = join(ctx.config.pocDir, 'uploads', `${id}.json`);
    const record = JSON.parse(await readFile(recordPath, 'utf8'));
    await writeFile(recordPath, JSON.stringify({ ...record, preview: '../../secret.jpg' }));
    expect(images(await viewUpload(ctx, { uploadId: id }))).toEqual([
      { type: 'image', mimeType: 'image/png', data: PNG.toString('base64') },
    ]);
  });

  it('falls back to the uploaded image when the preview file is missing', async () => {
    const { ctx } = await createTestPoc();
    const id = await receive(ctx, 'png', PNG, JPEG);
    await rm(join(ctx.config.pocDir, 'uploads', `${id}-preview.jpg`));
    expect(images(await viewUpload(ctx, { uploadId: id }))).toEqual([
      { type: 'image', mimeType: 'image/png', data: PNG.toString('base64') },
    ]);
  });

  it('asks for a new upload when the uploaded file is missing', async () => {
    const { ctx } = await createTestPoc();
    const id = await receive(ctx, 'png', PNG);
    await rm(join(ctx.config.pocDir, 'uploads', `${id}.png`));
    const result = await viewUpload(ctx, { uploadId: id });
    expect(result.isError).toBe(true);
    expect(resultText(result)).toBe(
      'Die hochgeladene Datei fehlt. Bitte request_upload erneut aufrufen und die Datei noch einmal hochladen.',
    );
  });

  it('says that a PDF cannot be seen and returns text only', async () => {
    const { ctx } = await createTestPoc();
    const id = await receive(ctx, 'pdf', PDF);
    const result = await viewUpload(ctx, { uploadId: id });
    expect(result.isError).toBeUndefined();
    expect(images(result)).toHaveLength(0);
    expect(resultText(result)).toContain('PDF');
    expect(resultText(result)).toContain('nicht sehen');
  });

  it('gives the errors of resolveUpload for pending, unknown and foreign uploads', async () => {
    const { ctx, pocDir } = await createTestPoc();
    const pending = await createUpload(pocDir, editor);
    const notYet = await viewUpload(ctx, { uploadId: pending.id });
    expect(notYet.isError).toBe(true);
    expect(resultText(notYet)).toBe(
      'Die Datei ist noch nicht hochgeladen. Bitte zuerst die Upload-Seite nutzen.',
    );
    const unknown = await viewUpload(ctx, { uploadId: 'a'.repeat(32) });
    expect(unknown).toMatchObject({ isError: true });
    expect(resultText(unknown)).toBe('Unbekannte Upload-ID.');
    expect(resultText(await viewUpload(ctx, { uploadId: '../x' }))).toBe('Unbekannte Upload-ID.');
    const foreign = await createUpload(pocDir, { ...editor, email: 'max@example.org' });
    expect(resultText(await viewUpload(ctx, { uploadId: foreign.id }))).toBe(
      'Unbekannte Upload-ID.',
    );
    const expired = await createUpload(pocDir, editor, new Date('2026-01-01T10:00:00Z'));
    expect(resultText(await viewUpload(ctx, { uploadId: expired.id }))).toContain('abgelaufen');
  });

  it('still shows an upload that was already used, with the media file it became', async () => {
    const { ctx } = await createTestPoc();
    const id = await receive(ctx, 'png', PNG, JPEG);
    const saved = await saveNews(ctx, {
      title: 'Foto',
      date: '2026-12-01',
      text: 'Text',
      image: { uploadId: id, alt: 'Sprungwurf' },
    });
    expect(saved.isError).toBeUndefined();
    const result = await viewUpload(ctx, { uploadId: id });
    expect(result.isError).toBeUndefined();
    expect(images(result)).toHaveLength(1);
    expect(resultText(result)).toContain('media/2026-12-01-foto.png');
  });
});

describe('request_upload', () => {
  it('asks Claude to look at a photo with view_upload before saving', async () => {
    const { ctx } = await createTestPoc();
    const answer = resultText(await requestUpload(ctx));
    expect(answer).toContain('view_upload');
    expect(answer).toContain('vor dem Speichern');
  });
});
