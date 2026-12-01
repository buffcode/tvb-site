import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, request, type Server } from 'node:http';
import { connect } from 'node:net';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createUploadHandler, detectImageType, MAX_UPLOAD_BYTES } from '../src/upload-server.ts';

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

describe('detectImageType', () => {
  it('recognises JPEG, PNG and WebP by magic bytes only', () => {
    expect(detectImageType(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('jpg');
    expect(detectImageType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d]))).toBe('png');
    expect(detectImageType(WEBP)).toBe('webp');
    expect(detectImageType(Buffer.from('%PDF-1.7'))).toBeUndefined();
  });
});

describe('upload server', () => {
  it('shows the upload page for a valid id', async () => {
    const { port } = await setup();
    const page = await call(port, 'GET', `/u/${ID}`);
    expect(page.status).toBe(200);
    expect(page.body).toContain('type="file"');
    expect(page.body).toContain('2000');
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
    expect((await call(port, 'POST', `/u/${ID}`, Buffer.from('%PDF-1.7 x'))).status).toBe(415);
    expect((await call(port, 'POST', `/u/${ID}`, Buffer.alloc(MAX_UPLOAD_BYTES + 1))).status).toBe(
      413,
    );
    expect((await call(port, 'POST', `/u/${'b'.repeat(32)}`, WEBP)).status).toBe(404);
    expect((await call(port, 'GET', '/u/../../etc/passwd')).status).toBe(404);
    server?.close();
    const expired = await setup({}, new Date('2026-12-01T10:31:00Z'));
    expect((await call(expired.port, 'POST', `/u/${ID}`, WEBP)).status).toBe(410);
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
