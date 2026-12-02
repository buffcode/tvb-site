import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildVersion,
  createStaticHandler,
  parseRedirects,
  RELOAD_PATH,
} from '../src/static-server.ts';

let server: Server | undefined;
afterEach(() => server?.close());

async function serve(root: string | undefined) {
  server = createServer(createStaticHandler(async () => root, 'Noch kein Entwurf'));
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
}

function get(port: number, path: string) {
  return new Promise<{ status: number; body: string; type: string; location: string }>(
    (resolve, reject) => {
      request({ host: '127.0.0.1', port, path }, (res) => {
        let body = '';
        res.on('data', (chunk) => (body += chunk));
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            body,
            type: String(res.headers['content-type']),
            location: String(res.headers.location),
          }),
        );
      })
        .on('error', reject)
        .end();
    },
  );
}

describe('static server', () => {
  it('serves index files, redirects directories and answers 404', async () => {
    const root = await mkdtemp(join(tmpdir(), 'tvb-static-'));
    await mkdir(join(root, 'termine'));
    await writeFile(join(root, 'index.html'), '<h1>Start</h1>');
    await writeFile(join(root, 'termine', 'index.html'), '<h1>Termine</h1>');
    await writeFile(join(root, '404.html'), 'nicht da');
    const port = await serve(root);
    expect(await get(port, '/')).toMatchObject({
      status: 200,
      body: '<h1>Start</h1>',
      type: 'text/html; charset=utf-8',
    });
    expect(await get(port, '/termine/')).toMatchObject({ status: 200, body: '<h1>Termine</h1>' });
    expect(await get(port, '/termine')).toMatchObject({ status: 301, location: '/termine/' });
    expect(await get(port, '/fehlt/')).toMatchObject({ status: 404, body: 'nicht da' });
  });

  it('answers 301 for paths listed in _redirects, with and without trailing slash', async () => {
    const root = await mkdtemp(join(tmpdir(), 'tvb-static-'));
    await writeFile(join(root, 'index.html'), 'Start');
    await writeFile(
      join(root, '_redirects'),
      '/alt/ /neu/ 301\n/index.php/verein https://example.org/v 301\n\n# Kommentar\n',
    );
    const port = await serve(root);
    expect(await get(port, '/alt/')).toMatchObject({ status: 301, location: '/neu/' });
    expect(await get(port, '/alt')).toMatchObject({ status: 301, location: '/neu/' });
    expect(await get(port, '/index.php/verein/')).toMatchObject({
      status: 301,
      location: 'https://example.org/v',
    });
    expect(await get(port, '/alt/?x=1')).toMatchObject({ status: 301, location: '/neu/' });
    expect(await get(port, '/')).toMatchObject({ status: 200, body: 'Start' });
    expect(await get(port, '/anders/')).toMatchObject({ status: 404 });
  });

  it('serves normally when there is no _redirects file', async () => {
    const root = await mkdtemp(join(tmpdir(), 'tvb-static-'));
    await writeFile(join(root, 'index.html'), 'Start');
    const port = await serve(root);
    expect(await get(port, '/')).toMatchObject({ status: 200 });
  });

  it('answers 500 when the root lookup rejects and keeps serving', async () => {
    let fail = true;
    const root = await mkdtemp(join(tmpdir(), 'tvb-static-'));
    await writeFile(join(root, 'index.html'), 'ok');
    server = createServer(
      createStaticHandler(async () => {
        if (fail) throw new Error('kaputt');
        return root;
      }, 'leer'),
    );
    await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    expect(await get(port, '/')).toMatchObject({ status: 500 });
    fail = false;
    expect(await get(port, '/')).toMatchObject({ status: 200, body: 'ok' });
  });

  it('keeps the encoded pathname in directory redirects', async () => {
    const root = await mkdtemp(join(tmpdir(), 'tvb-static-'));
    await mkdir(join(root, 'a b'));
    await writeFile(join(root, 'a b', 'index.html'), 'leer');
    const port = await serve(root);
    expect(await get(port, '/a%20b')).toMatchObject({ status: 301, location: '/a%20b/' });
  });

  it('never serves files outside the root', async () => {
    const parent = await mkdtemp(join(tmpdir(), 'tvb-static-'));
    await writeFile(join(parent, 'geheim.txt'), 'geheim');
    const root = join(parent, 'site');
    await mkdir(root);
    const port = await serve(root);
    const response = await get(port, '/..%2fgeheim.txt');
    expect(response.status).toBe(403);
    expect(response.body).not.toContain('geheim');
  });

  it('shows the empty message when there is nothing built yet', async () => {
    const port = await serve(undefined);
    expect(await get(port, '/')).toMatchObject({
      status: 503,
      body: expect.stringContaining('Noch kein Entwurf'),
    });
  });
});

describe('static server with live reload', () => {
  let version = 'v1';
  async function serveWithReload(root: string | undefined) {
    server = createServer(
      createStaticHandler(async () => root, 'Noch kein Entwurf', { version: async () => version }),
    );
    await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
    return (server.address() as AddressInfo).port;
  }

  it('injects the reload script with the current version into HTML pages only', async () => {
    version = 'v1';
    const root = await mkdtemp(join(tmpdir(), 'tvb-static-'));
    await writeFile(join(root, 'index.html'), '<html><body><h1>Start</h1></body></html>');
    await writeFile(join(root, 'style.css'), 'body{}');
    const port = await serveWithReload(root);
    const page = await get(port, '/');
    expect(page.body).toContain(RELOAD_PATH);
    expect(page.body).toContain('"v1"');
    expect(page.body.indexOf(RELOAD_PATH)).toBeLessThan(page.body.indexOf('</body>'));
    expect((await get(port, '/style.css')).body).toBe('body{}');
  });

  it('answers the version endpoint with the current version', async () => {
    version = 'v1';
    const port = await serveWithReload(await mkdtemp(join(tmpdir(), 'tvb-static-')));
    expect(JSON.parse((await get(port, RELOAD_PATH)).body)).toEqual({ version: 'v1' });
    version = 'v2';
    const next = await get(port, RELOAD_PATH);
    expect(next.type).toContain('application/json');
    expect(JSON.parse(next.body)).toEqual({ version: 'v2' });
  });

  it('also reloads the waiting page once the first build exists', async () => {
    version = 'none';
    const port = await serveWithReload(undefined);
    const page = await get(port, '/');
    expect(page.status).toBe(503);
    expect(page.body).toContain(RELOAD_PATH);
  });

  it('injects nothing without the version option', async () => {
    const root = await mkdtemp(join(tmpdir(), 'tvb-static-'));
    await writeFile(join(root, 'index.html'), '<html><body>x</body></html>');
    const port = await serve(root);
    expect((await get(port, '/')).body).not.toContain(RELOAD_PATH);
  });
});

describe('buildVersion', () => {
  it('is a short hash that changes with the mtime and never contains the path', () => {
    const path = '/home/erika/.poc/dist/preview/erika-muster';
    const first = buildVersion(path, 1000);
    expect(first).toMatch(/^[0-9a-f]{12}$/);
    expect(first).not.toContain('erika');
    expect(buildVersion(path, 1000)).toBe(first);
    expect(buildVersion(path, 2000)).not.toBe(first);
    expect(buildVersion(`${path}-2`, 1000)).not.toBe(first);
  });
});

describe('parseRedirects', () => {
  it('keeps only site paths and https targets, never open redirects', () => {
    const map = parseRedirects(
      [
        '/alt /neu/ 301',
        '/joomla https://www.tvbiefang1912.de/ 301',
        '/evil1 //evil.example/ 301',
        '/evil2 /\\evil.example/ 301',
        '/evil3 http://evil.example/ 301',
        '/evil4 javascript:alert(1) 301',
      ].join('\n'),
    );
    expect([...map.entries()]).toEqual([
      ['/alt', '/neu/'],
      ['/joomla', 'https://www.tvbiefang1912.de/'],
    ]);
  });
});
