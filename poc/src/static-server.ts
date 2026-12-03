import { createHash } from 'node:crypto';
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

/** Version string of a build: a short hash of path and mtime, so the local path never reaches the page. */
export function buildVersion(path: string, mtimeMs: number): string {
  return createHash('sha256').update(`${path}:${mtimeMs}`).digest('hex').slice(0, 12);
}

/** Polled by the reload script; answers `{ version }` of the site currently served. */
export const RELOAD_PATH = '/__poc/version';

/**
 * Reloads the page as soon as the served build changes. Polls every 5 s and keeps polling
 * while the service is unreachable, so a restart of `npm run poc` does not break it.
 */
function reloadScript(version: string): string {
  return `<script>(() => {
  const current = ${JSON.stringify(version)};
  const check = async () => {
    try {
      const response = await fetch(${JSON.stringify(RELOAD_PATH)}, { cache: 'no-store' });
      const { version } = await response.json();
      if (version !== current) return location.reload();
    } catch {}
    setTimeout(check, 5000);
  };
  setTimeout(check, 5000);
})();</script>`;
}

function withReload(html: string, version: string): string {
  const script = reloadScript(version);
  const end = html.lastIndexOf('</body>');
  return end === -1 ? `${html}${script}` : `${html.slice(0, end)}${script}${html.slice(end)}`;
}

export interface StaticOptions {
  /** Identifies the build being served; when set, HTML pages reload once it changes. */
  version?: () => Promise<string>;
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

/** Redirect targets of a Cloudflare-style `_redirects` file, keyed by the path without trailing slash. */
/** Only site paths (single leading slash) and https URLs; never protocol-relative or other schemes. */
function isSafeTarget(to: string): boolean {
  if (to.startsWith('https://')) return true;
  return to.startsWith('/') && !to.startsWith('//') && !to.startsWith('/\\');
}

export function parseRedirects(text: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const line of text.split('\n')) {
    const [from, to] = line.trim().split(/\s+/);
    if (!from?.startsWith('/') || !to || from.startsWith('//') || !isSafeTarget(to)) continue;
    map.set(from.length > 1 ? from.replace(/\/$/, '') : from, to);
  }
  return map;
}

async function readRedirects(base: string): Promise<Map<string, string>> {
  try {
    return parseRedirects(await readFile(join(base, '_redirects'), 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return new Map();
    throw error;
  }
}

/** Serves the directory `root()` returns; `undefined` means nothing is built yet. */
export function createStaticHandler(
  root: () => Promise<string | undefined>,
  emptyMessage: string,
  options: StaticOptions = {},
) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    let base: string | undefined;
    let version: string | undefined;
    try {
      version = await options.version?.();
      base = await root();
    } catch {
      return send(res, 500, messagePage('Fehler beim Laden'));
    }
    const html = (status: number, body: string | Buffer): void =>
      send(res, status, version === undefined ? body : withReload(String(body), version));
    if (version !== undefined && req.url?.split('?')[0] === RELOAD_PATH) {
      return send(res, 200, JSON.stringify({ version }), 'application/json');
    }
    if (!base) return html(503, messagePage(emptyMessage));
    let path: string;
    let rawPath: string;
    try {
      rawPath = new URL(req.url ?? '/', 'http://localhost').pathname;
      path = decodeURIComponent(rawPath);
    } catch {
      return send(res, 400, messagePage('Ungültige Adresse'));
    }
    let target: string | undefined;
    try {
      target = (await readRedirects(base)).get(
        rawPath.length > 1 ? rawPath.replace(/\/$/, '') : rawPath,
      );
    } catch {
      return send(res, 500, messagePage('Fehler beim Laden'));
    }
    if (target) {
      res.writeHead(301, { location: target, 'cache-control': 'no-store' });
      return void res.end();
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
        return html(200, await readFile(join(file, 'index.html')));
      }
      const type = TYPES[extname(file)] ?? 'application/octet-stream';
      if (type.startsWith('text/html')) return html(200, await readFile(file));
      return send(res, 200, await readFile(file), type);
    } catch {
      try {
        return html(404, await readFile(join(base, '404.html')));
      } catch {
        return html(404, messagePage('Seite nicht gefunden'));
      }
    }
  };
}
