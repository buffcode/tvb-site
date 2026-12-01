import { readFile, stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.xml': 'application/xml',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.pdf': 'application/pdf',
};

export function messagePage(message: string): string {
  return `<!doctype html><html lang="de"><meta charset="utf-8"><title>TV Biefang</title><body style="font-family:system-ui;padding:2rem"><p>${message}</p></body></html>`;
}

function send(
  res: ServerResponse,
  status: number,
  body: string | Buffer,
  type = 'text/html; charset=utf-8',
): void {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(body);
}

/** Serves the directory `root()` returns; `undefined` means nothing is built yet. */
export function createStaticHandler(root: () => Promise<string | undefined>, emptyMessage: string) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    let base: string | undefined;
    try {
      base = await root();
    } catch {
      return send(res, 500, messagePage('Fehler beim Laden'));
    }
    if (!base) return send(res, 503, messagePage(emptyMessage));
    let path: string;
    let rawPath: string;
    try {
      rawPath = new URL(req.url ?? '/', 'http://localhost').pathname;
      path = decodeURIComponent(rawPath);
    } catch {
      return send(res, 400, messagePage('Ungültige Adresse'));
    }
    const file = resolve(base, `.${path}`);
    if (file !== base && !file.startsWith(base + sep))
      return send(res, 403, messagePage('Verboten'));
    try {
      const info = await stat(file);
      if (info.isDirectory()) {
        if (!path.endsWith('/')) {
          res.writeHead(301, { location: `${rawPath}/` });
          return void res.end();
        }
        return send(res, 200, await readFile(join(file, 'index.html')));
      }
      return send(
        res,
        200,
        await readFile(file),
        TYPES[extname(file)] ?? 'application/octet-stream',
      );
    } catch {
      try {
        return send(res, 404, await readFile(join(base, '404.html')));
      } catch {
        return send(res, 404, messagePage('Seite nicht gefunden'));
      }
    }
  };
}
