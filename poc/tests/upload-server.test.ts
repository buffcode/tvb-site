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

function call(port: number, method: string, path: string, body?: Buffer) {
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method }, (res) => {
      let text = '';
      res.on('data', (chunk) => (text += chunk));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: text }));
    });
    req.on('error', reject);
    req.end(body);
  });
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
    expect(page.body).toContain("location.pathname + '/preview'");
    for (const step of ['[1024, 0.8]', '[1024, 0.6]', '[1024, 0.45]', '[768, 0.6]'])
      expect(page.body).toContain(step);
    expect(page.body).toContain('300 * 1024');
  });

  it('stores a PDF unchanged as <id>.pdf', async () => {
    const { port, pocDir } = await setup();
    expect((await call(port, 'POST', `/u/${ID}`, PDF)).status).toBe(200);
    expect(await readFile(join(pocDir, 'uploads', `${ID}.pdf`))).toEqual(PDF);
    const record = JSON.parse(await readFile(join(pocDir, 'uploads', `${ID}.json`), 'utf8'));
    expect(record.file).toBe(`${ID}.pdf`);
  });

  it('accepts a PDF of exactly 5 MB and rejects 5 MB + 1 byte', async () => {
    expect(MAX_PDF_BYTES).toBe(5_242_880);
    const { port } = await setup();
    expect((await call(port, 'POST', `/u/${ID}`, pdf(MAX_PDF_BYTES + 1))).status).toBe(413);
    expect((await call(port, 'POST', `/u/${ID}`, pdf(MAX_PDF_BYTES))).status).toBe(200);
  });

  it('rejects an image over 2 MB with 413 after type detection', async () => {
    const { port } = await setup();
    const big = Buffer.concat([WEBP, Buffer.alloc(MAX_IMAGE_BYTES)]);
    expect((await call(port, 'POST', `/u/${ID}`, big)).status).toBe(413);
  });

  it('stores a valid image once and records it', async () => {
    const { port, pocDir } = await setup();
    expect((await call(port, 'POST', `/u/${ID}`, WEBP)).status).toBe(200);
    expect(await readFile(join(pocDir, 'uploads', `${ID}.webp`))).toEqual(WEBP);
    const record = JSON.parse(await readFile(join(pocDir, 'uploads', `${ID}.json`), 'utf8'));
    expect(record.file).toBe(`${ID}.webp`);
    expect((await call(port, 'POST', `/u/${ID}`, WEBP)).status).toBe(409);
  });

  it('rejects wrong types, oversize bodies, unknown and expired ids', async () => {
    const { port } = await setup();
    expect((await call(port, 'POST', `/u/${ID}`, Buffer.from('plain text'))).status).toBe(415);
    expect((await call(port, 'POST', `/u/${ID}`, Buffer.alloc(MAX_PDF_BYTES + 1))).status).toBe(
      413,
    );
    expect((await call(port, 'POST', `/u/${'b'.repeat(32)}`, WEBP)).status).toBe(404);
    expect((await call(port, 'GET', '/u/../../etc/passwd')).status).toBe(404);
    server?.close();
    const expired = await setup({}, new Date('2026-12-01T10:31:00Z'));
    expect((await call(expired.port, 'POST', `/u/${ID}`, WEBP)).status).toBe(410);
  });
});

const jpeg = (size: number) =>
  Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(size - 4)]);

describe('upload preview', () => {
  it('stores a JPEG preview before the main file and records both', async () => {
    const { port, pocDir } = await setup();
    const preview = jpeg(1000);
    expect((await call(port, 'POST', `/u/${ID}/preview`, preview)).status).toBe(200);
    expect(await readFile(join(pocDir, 'uploads', `${ID}-preview.jpg`))).toEqual(preview);
    const recordPath = join(pocDir, 'uploads', `${ID}.json`);
    expect(JSON.parse(await readFile(recordPath, 'utf8')).preview).toBe(`${ID}-preview.jpg`);
    expect((await call(port, 'POST', `/u/${ID}`, WEBP)).status).toBe(200);
    const record = JSON.parse(await readFile(recordPath, 'utf8'));
    expect(record).toMatchObject({ preview: `${ID}-preview.jpg`, file: `${ID}.webp` });
  });

  it('accepts a preview of exactly 300 KB and rejects larger ones and other types', async () => {
    expect(MAX_PREVIEW_BYTES).toBe(300 * 1024);
    const { port } = await setup();
    expect((await call(port, 'POST', `/u/${ID}/preview`, jpeg(MAX_PREVIEW_BYTES + 1))).status).toBe(
      413,
    );
    expect((await call(port, 'POST', `/u/${ID}/preview`, WEBP)).status).toBe(415);
    expect((await call(port, 'POST', `/u/${ID}/preview`, PDF)).status).toBe(415);
    expect((await call(port, 'POST', `/u/${ID}/preview`, jpeg(MAX_PREVIEW_BYTES))).status).toBe(
      200,
    );
  });

  it('refuses a preview after the main file, for unknown and expired ids, and on GET', async () => {
    const { port } = await setup();
    expect((await call(port, 'GET', `/u/${ID}/preview`)).status).toBe(405);
    expect((await call(port, 'POST', `/u/${'b'.repeat(32)}/preview`, jpeg(100))).status).toBe(404);
    expect((await call(port, 'POST', `/u/${ID}`, WEBP)).status).toBe(200);
    expect((await call(port, 'POST', `/u/${ID}/preview`, jpeg(100))).status).toBe(409);
    server?.close();
    const expired = await setup({}, new Date('2026-12-01T10:31:00Z'));
    expect((await call(expired.port, 'POST', `/u/${ID}/preview`, jpeg(100))).status).toBe(410);
  });
});

/** Starts a POST, sends the first chunk and returns a function that finishes it. */
function startCall(port: number, path: string, first: Buffer, rest: Buffer) {
  let finish: (() => Promise<{ status: number; body: string }>) | undefined;
  const done = new Promise<{ status: number; body: string }>((resolve, reject) => {
    const req = request(
      {
        host: '127.0.0.1',
        port,
        path,
        method: 'POST',
        headers: { 'content-length': first.length + rest.length },
      },
      (res) => {
        let text = '';
        res.on('data', (chunk) => (text += chunk));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: text }));
      },
    );
    req.on('error', reject);
    req.write(first);
    finish = () => {
      req.end(rest);
      return done;
    };
  });
  return async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
    return finish?.() ?? done;
  };
}

describe('upload preview races', () => {
  it('refuses a preview with 409 when the main file arrived while it was sent', async () => {
    const { port, pocDir } = await setup();
    const preview = jpeg(1000);
    const finishPreview = startCall(
      port,
      `/u/${ID}/preview`,
      preview.subarray(0, 10),
      preview.subarray(10),
    );
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect((await call(port, 'POST', `/u/${ID}`, WEBP)).status).toBe(200);
    expect((await finishPreview()).status).toBe(409);
    const record = JSON.parse(await readFile(join(pocDir, 'uploads', `${ID}.json`), 'utf8'));
    expect(record.file).toBe(`${ID}.webp`);
    expect(record.preview).toBeUndefined();
    await expect(readFile(join(pocDir, 'uploads', `${ID}-preview.jpg`))).rejects.toThrow();
  });

  it('keeps a preview stored while the main file was being sent', async () => {
    const { port, pocDir } = await setup();
    const finishMain = startCall(port, `/u/${ID}`, WEBP.subarray(0, 12), WEBP.subarray(12));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect((await call(port, 'POST', `/u/${ID}/preview`, jpeg(1000))).status).toBe(200);
    expect((await finishMain()).status).toBe(200);
    const record = JSON.parse(await readFile(join(pocDir, 'uploads', `${ID}.json`), 'utf8'));
    expect(record).toMatchObject({ file: `${ID}.webp`, preview: `${ID}-preview.jpg` });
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
    expect(await call(port, 'POST', `/u/${ID}`, WEBP)).toMatchObject({
      status: 500,
      body: 'Upload fehlgeschlagen.',
    });
    expect((await call(port, 'GET', `/u/${ID}`)).status).toBe(200);
  });
});
