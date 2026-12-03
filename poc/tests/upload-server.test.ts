import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, request, type Server } from 'node:http';
import { connect } from 'node:net';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createUploadHandler,
  detectUploadType,
  MAX_IMAGE_BYTES,
  MAX_PDF_BYTES,
  MAX_PREVIEW_BYTES,
} from '../src/upload-server.ts';

const ID = 'a'.repeat(32);
const WEBP = Buffer.concat([
  Buffer.from('RIFF'),
  Buffer.alloc(4),
  Buffer.from('WEBPVP8 '),
  Buffer.alloc(16),
]);

let server: Server | undefined;
afterEach(() => server?.close());

async function setup(record: Record<string, unknown> = {}, now = new Date('2026-12-01T10:00:00Z')) {
  const pocDir = await mkdtemp(join(tmpdir(), 'tvb-upload-'));
  await mkdir(join(pocDir, 'uploads'));
  await writeFile(
    join(pocDir, 'uploads', `${ID}.json`),
    JSON.stringify({
      id: ID,
      editor: 'e@example.org',
      expiresAt: '2026-12-01T10:30:00.000Z',
      ...record,
    }),
  );
  server = createServer(createUploadHandler(pocDir, () => now));
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
  return { pocDir, port: (server.address() as AddressInfo).port };
}

function call(
  port: number,
  method: string,
  path: string,
  body?: Buffer,
  headers: Record<string, string> = {},
) {
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method, headers }, (res) => {
      let text = '';
      res.on('data', (chunk) => (text += chunk));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: text }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

/** A multipart body as the upload page sends it: `file` and optionally `preview`. */
async function multipart(file: Buffer, preview?: Buffer) {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(file)]), 'datei');
  if (preview) form.append('preview', new Blob([new Uint8Array(preview)]), 'vorschau.jpg');
  const encoded = new Request('http://localhost/', { method: 'POST', body: form });
  return {
    body: Buffer.from(await encoded.arrayBuffer()),
    headers: { 'content-type': encoded.headers.get('content-type') ?? '' },
  };
}

async function upload(port: number, file: Buffer, preview?: Buffer, id = ID) {
  const { body, headers } = await multipart(file, preview);
  return call(port, 'POST', `/u/${id}`, body, headers);
}

const PDF = Buffer.from('%PDF-1.7\n');
const pdf = (size: number) => Buffer.concat([PDF, Buffer.alloc(size - PDF.length)]);

describe('detectUploadType', () => {
  it('recognises JPEG, PNG, WebP and PDF by magic bytes only', () => {
    expect(detectUploadType(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('jpg');
    expect(detectUploadType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d]))).toBe('png');
    expect(detectUploadType(WEBP)).toBe('webp');
    expect(detectUploadType(Buffer.from('%PDF-1.7'))).toBe('pdf');
    expect(detectUploadType(Buffer.from('hello'))).toBeUndefined();
  });
});

const jpeg = (size: number) =>
  Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(size - 4)]);

async function readRecordOf(pocDir: string) {
  return JSON.parse(await readFile(join(pocDir, 'uploads', `${ID}.json`), 'utf8'));
}

describe('upload server', () => {
  it('shows the upload page for a valid id', async () => {
    const { port } = await setup();
    const page = await call(port, 'GET', `/u/${ID}`);
    expect(page.status).toBe(200);
    expect(page.body).toContain('type="file"');
    expect(page.body).toContain('2000');
    expect(page.body).toContain('application/pdf');
    expect(page.body).toContain('PDF wird hochgeladen');
    expect(page.body).toContain('1024');
    expect(page.body).toContain('new FormData()');
    expect(page.body).toContain("form.append('file', blob");
    expect(page.body).toContain("form.append('preview', preview");
    expect(page.body).not.toContain("'/preview'");
    for (const step of ['[1024, 0.8]', '[1024, 0.6]', '[1024, 0.45]', '[768, 0.6]'])
      expect(page.body).toContain(step);
    expect(page.body).toContain('300 * 1024');
  });

  it('stores a PDF unchanged as <id>.pdf', async () => {
    const { port, pocDir } = await setup();
    expect((await upload(port, PDF)).status).toBe(200);
    expect(await readFile(join(pocDir, 'uploads', `${ID}.pdf`))).toEqual(PDF);
    expect((await readRecordOf(pocDir)).file).toBe(`${ID}.pdf`);
  });

  it('accepts a PDF of exactly 5 MB and rejects 5 MB + 1 byte', async () => {
    expect(MAX_PDF_BYTES).toBe(5_242_880);
    const { port } = await setup();
    expect((await upload(port, pdf(MAX_PDF_BYTES + 1))).status).toBe(413);
    expect((await upload(port, pdf(MAX_PDF_BYTES))).status).toBe(200);
  });

  it('rejects an image over 2 MB with 413 after type detection', async () => {
    const { port } = await setup();
    const big = Buffer.concat([WEBP, Buffer.alloc(MAX_IMAGE_BYTES)]);
    expect((await upload(port, big)).status).toBe(413);
  });

  it('stores the main file alone and records it; a second POST gets 409', async () => {
    const { port, pocDir } = await setup();
    expect((await upload(port, WEBP)).status).toBe(200);
    expect(await readFile(join(pocDir, 'uploads', `${ID}.webp`))).toEqual(WEBP);
    const record = await readRecordOf(pocDir);
    expect(record.file).toBe(`${ID}.webp`);
    expect(record.preview).toBeUndefined();
    expect((await upload(port, WEBP, jpeg(1000))).status).toBe(409);
    await expect(readFile(join(pocDir, 'uploads', `${ID}-preview.jpg`))).rejects.toThrow();
    expect(await readRecordOf(pocDir)).toEqual(record);
  });

  it('accepts only one of two simultaneous uploads to the same link', async () => {
    const { port, pocDir } = await setup();
    const results = await Promise.all([upload(port, WEBP), upload(port, jpeg(1000))]);
    expect(results.map((result) => result.status).toSorted()).toEqual([200, 409]);
    const winner = results[0]?.status === 200 ? 'webp' : 'jpg';
    const loser = winner === 'webp' ? 'jpg' : 'webp';
    expect((await readRecordOf(pocDir)).file).toBe(`${ID}.${winner}`);
    await expect(readFile(join(pocDir, 'uploads', `${ID}.${loser}`))).rejects.toThrow();
  });

  it('rejects wrong types, oversize bodies, unknown and expired ids', async () => {
    const { port } = await setup();
    expect((await upload(port, Buffer.from('plain text'))).status).toBe(415);
    expect((await upload(port, Buffer.alloc(MAX_PDF_BYTES + 1))).status).toBe(413);
    expect((await upload(port, WEBP, undefined, 'b'.repeat(32))).status).toBe(404);
    expect((await call(port, 'GET', '/u/../../etc/passwd')).status).toBe(404);
    server?.close();
    const expired = await setup({}, new Date('2026-12-01T10:31:00Z'));
    expect((await upload(expired.port, WEBP)).status).toBe(410);
  });

  it('refuses a body that is not multipart or cannot be read, without storing anything', async () => {
    const { port, pocDir } = await setup();
    const raw = await call(port, 'POST', `/u/${ID}`, WEBP, { 'content-type': 'image/webp' });
    expect(raw.status).toBe(415);
    expect(raw.body).toContain('Upload-Seite');
    const broken = await call(port, 'POST', `/u/${ID}`, Buffer.from('kaputt'), {
      'content-type': 'multipart/form-data; boundary=xyz',
    });
    expect(broken.status).toBe(400);
    expect(broken.body).toContain('erneut');
    const form = new FormData();
    form.append('other', 'x');
    const encoded = new Request('http://localhost/', { method: 'POST', body: form });
    const missing = await call(port, 'POST', `/u/${ID}`, Buffer.from(await encoded.arrayBuffer()), {
      'content-type': encoded.headers.get('content-type') ?? '',
    });
    expect(missing.status).toBe(400);
    expect((await readRecordOf(pocDir)).file).toBeUndefined();
  });
});

describe('upload preview', () => {
  it('stores main file and preview from one request and updates the record once', async () => {
    const { port, pocDir } = await setup();
    const preview = jpeg(1000);
    expect((await upload(port, WEBP, preview)).status).toBe(200);
    expect(await readFile(join(pocDir, 'uploads', `${ID}.webp`))).toEqual(WEBP);
    expect(await readFile(join(pocDir, 'uploads', `${ID}-preview.jpg`))).toEqual(preview);
    expect(await readRecordOf(pocDir)).toMatchObject({
      file: `${ID}.webp`,
      preview: `${ID}-preview.jpg`,
    });
  });

  it('accepts a preview of exactly 300 KB', async () => {
    expect(MAX_PREVIEW_BYTES).toBe(300 * 1024);
    const { port, pocDir } = await setup();
    expect((await upload(port, WEBP, jpeg(MAX_PREVIEW_BYTES))).status).toBe(200);
    expect((await readRecordOf(pocDir)).preview).toBe(`${ID}-preview.jpg`);
  });

  for (const [name, bad] of [
    ['larger than 300 KB', jpeg(MAX_PREVIEW_BYTES + 1)],
    ['a WebP', WEBP],
    ['a PDF', PDF],
  ] as const) {
    it(`drops a preview that is ${name} and keeps the main file`, async () => {
      const { port, pocDir } = await setup();
      expect((await upload(port, WEBP, bad)).status).toBe(200);
      const record = await readRecordOf(pocDir);
      expect(record.file).toBe(`${ID}.webp`);
      expect(record.preview).toBeUndefined();
      await expect(readFile(join(pocDir, 'uploads', `${ID}-preview.jpg`))).rejects.toThrow();
    });
  }

  it('keeps the main file of the largest size with a preview a little over its limit', async () => {
    const { port, pocDir } = await setup();
    expect((await upload(port, pdf(MAX_PDF_BYTES), jpeg(MAX_PREVIEW_BYTES + 1))).status).toBe(200);
    expect((await readRecordOf(pocDir)).file).toBe(`${ID}.pdf`);
  });

  it('has no separate preview route any more', async () => {
    const { port } = await setup();
    expect((await call(port, 'POST', `/u/${ID}/preview`, jpeg(100))).status).toBe(404);
  });
});

describe('upload handler robustness', () => {
  it('keeps serving after a client aborts mid-body', async () => {
    const { port } = await setup();
    await new Promise<void>((resolve) => {
      const socket = connect(port, '127.0.0.1', () => {
        socket.write(
          `POST /u/${ID} HTTP/1.1\r\nHost: x\r\nContent-Length: 1000\r\nContent-Type: image/webp\r\n\r\npartial`,
        );
        setTimeout(() => {
          socket.destroy();
          setTimeout(resolve, 50);
        }, 20);
      });
      socket.on('error', () => undefined);
    });
    expect((await call(port, 'GET', `/u/${ID}`)).status).toBe(200);
  });

  it('answers 500 when the file cannot be written', async () => {
    const { port, pocDir } = await setup();
    await rm(join(pocDir, 'uploads', `${ID}.webp`), { force: true });
    await mkdir(join(pocDir, 'uploads', `${ID}.webp`));
    expect(await upload(port, WEBP)).toMatchObject({
      status: 500,
      body: 'Upload fehlgeschlagen.',
    });
    expect((await call(port, 'GET', `/u/${ID}`)).status).toBe(200);
  });
});
