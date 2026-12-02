import { readFile, rm, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { messagePage } from './static-server.ts';

export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
export const MAX_PDF_BYTES = 5 * 1024 * 1024;
/** JPEG preview the page sends before the main file, so Claude can look at the photo. */
export const MAX_PREVIEW_BYTES = 300 * 1024;
const PATH = /^\/u\/([0-9a-f]{32})(\/preview)?$/;

interface UploadRecord {
  id: string;
  editor: string;
  expiresAt: string;
  file?: string;
  preview?: string;
  usedAt?: string;
}

export function detectUploadType(bytes: Uint8Array): 'jpg' | 'png' | 'webp' | 'pdf' | undefined {
  const b = Buffer.from(bytes);
  if (b.length >= 5 && b.toString('latin1', 0, 5) === '%PDF-') return 'pdf';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.length >= 4 && b.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) return 'png';
  if (
    b.length >= 12 &&
    b.toString('latin1', 0, 4) === 'RIFF' &&
    b.toString('latin1', 8, 12) === 'WEBP'
  )
    return 'webp';
  return undefined;
}

const UPLOAD_PAGE = `<!doctype html>
<html lang="de">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Datei hochladen · TV Biefang</title>
<body style="font-family:system-ui;max-width:32rem;margin:2rem auto;padding:0 1rem;line-height:1.5">
<h1>Foto oder PDF hochladen</h1>
<p>Wähle ein Foto oder ein PDF-Dokument (höchstens 5 MB). Ein Foto wird auf deinem Gerät verkleinert (höchstens 2000 Pixel) und ohne Standort- und Kameradaten hochgeladen.</p>
<label for="photo">Datei auswählen</label><br>
<input id="photo" type="file" accept="image/jpeg,image/png,image/webp,application/pdf">
<p id="status" role="status"></p>
<script>
const input = document.getElementById('photo');
const status = document.getElementById('status');
input.addEventListener('change', async () => {
  const file = input.files[0];
  if (!file) return;
  try {
    if (file.type === 'application/pdf' || /\\.pdf$/i.test(file.name)) {
      status.textContent = 'PDF wird hochgeladen …';
      const response = await fetch(location.pathname, { method: 'POST', headers: { 'content-type': 'application/pdf' }, body: file });
      status.textContent = response.ok ? 'Fertig. Du kannst zu Claude zurückkehren.' : 'Fehler: ' + (await response.text());
      input.disabled = response.ok;
      return;
    }
    status.textContent = 'Foto wird verkleinert …';
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    let blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 0.85));
    if (!blob || blob.type !== 'image/webp') {
      blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
    }
    status.textContent = 'Foto wird hochgeladen …';
    try {
      let preview = null;
      for (const [size, quality] of [[1024, 0.8], [1024, 0.6], [1024, 0.45], [768, 0.6]]) {
        const previewScale = Math.min(1, size / Math.max(bitmap.width, bitmap.height));
        const previewCanvas = document.createElement('canvas');
        previewCanvas.width = Math.round(bitmap.width * previewScale);
        previewCanvas.height = Math.round(bitmap.height * previewScale);
        previewCanvas.getContext('2d').drawImage(bitmap, 0, 0, previewCanvas.width, previewCanvas.height);
        const candidate = await new Promise((resolve) => previewCanvas.toBlob(resolve, 'image/jpeg', quality));
        if (candidate && candidate.size <= 300 * 1024) {
          preview = candidate;
          break;
        }
      }
      if (preview) {
        await fetch(location.pathname + '/preview', { method: 'POST', headers: { 'content-type': 'image/jpeg' }, body: preview });
      }
    } catch (error) {
      // Without a preview Claude looks at the main file instead.
    }
    const response = await fetch(location.pathname, { method: 'POST', headers: { 'content-type': blob.type }, body: blob });
    status.textContent = response.ok ? 'Fertig. Du kannst zu Claude zurückkehren.' : 'Fehler: ' + (await response.text());
    input.disabled = response.ok;
  } catch (error) {
    status.textContent = 'Die Datei konnte nicht verarbeitet werden.';
  }
});
</script>
</body>
</html>`;

function text(res: ServerResponse, status: number, body: string): void {
  res.writeHead(status, {
    'content-type': 'text/plain; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(body);
}

function readBody(req: IncomingMessage, limit: number): Promise<Buffer | 'too-large'> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let tooLarge = false;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) tooLarge = true;
      else chunks.push(chunk);
    });
    req.on('end', () => resolve(tooLarge ? 'too-large' : Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readRecord(path: string): Promise<UploadRecord | undefined> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as UploadRecord;
  } catch {
    return undefined;
  }
}

/** Upload page and endpoint for records created by the MCP tool request_upload. */
export function createUploadHandler(pocDir: string, now: () => Date = () => new Date()) {
  const handle = createUploadRoutes(pocDir, now);
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    try {
      await handle(req, res);
    } catch (error) {
      process.stderr.write(`Upload: ${String(error)}\n`);
      if (!res.headersSent) text(res, 500, 'Upload fehlgeschlagen.');
      else res.end();
    }
  };
}

function createUploadRoutes(pocDir: string, now: () => Date) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const match = PATH.exec(new URL(req.url ?? '/', 'http://localhost').pathname);
    const id = match?.[1];
    const isPreview = Boolean(match?.[2]);
    const recordPath = id ? join(pocDir, 'uploads', `${id}.json`) : '';
    const record = id ? await readRecord(recordPath) : undefined;
    const isPost = req.method === 'POST';
    if (!id || !record) {
      req.resume();
      return isPost
        ? text(res, 404, 'Unbekannter Upload-Link')
        : void res
            .writeHead(404, { 'content-type': 'text/html; charset=utf-8' })
            .end(messagePage('Unbekannter Upload-Link.'));
    }
    if (new Date(record.expiresAt) < now()) {
      req.resume();
      return text(res, 410, 'Der Upload-Link ist abgelaufen. Bitte Claude um einen neuen.');
    }
    if (record.file) {
      req.resume();
      return text(res, 409, 'Für diesen Link wurde schon eine Datei hochgeladen.');
    }
    if (isPreview) {
      if (!isPost) {
        req.resume();
        return text(res, 405, 'Die Vorschau wird nur von der Upload-Seite gesendet.');
      }
      return storePreview(req, res, join(pocDir, 'uploads'), id, record);
    }
    if (!isPost) {
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
      });
      return void res.end(UPLOAD_PAGE);
    }
    const body = await readBody(req, MAX_PDF_BYTES);
    if (body === 'too-large')
      return text(res, 413, 'Die Datei ist zu groß (Fotos höchstens 2 MB, PDFs höchstens 5 MB).');
    const type = detectUploadType(body);
    if (!type) return text(res, 415, 'Nur JPEG-, PNG- oder WebP-Bilder oder PDF-Dokumente.');
    if (type !== 'pdf' && body.length > MAX_IMAGE_BYTES)
      return text(res, 413, 'Das Foto ist zu groß (höchstens 2 MB).');
    const file = `${id}.${type}`;
    await writeFile(join(pocDir, 'uploads', file), body);
    // Re-read right before writing: a preview may have been stored while the body arrived.
    const current = (await readRecord(recordPath)) ?? record;
    await writeFile(recordPath, JSON.stringify({ ...current, file }, null, 2));
    return text(res, 200, 'ok');
  };
}

async function storePreview(
  req: IncomingMessage,
  res: ServerResponse,
  uploadsDir: string,
  id: string,
  record: UploadRecord,
): Promise<void> {
  const body = await readBody(req, MAX_PREVIEW_BYTES);
  if (body === 'too-large') return text(res, 413, 'Die Vorschau ist zu groß (höchstens 300 KB).');
  if (detectUploadType(body) !== 'jpg') return text(res, 415, 'Die Vorschau muss ein JPEG sein.');
  const preview = `${id}-preview.jpg`;
  await writeFile(join(uploadsDir, preview), body);
  // Re-read right before writing: the main file may have arrived while the preview was sent.
  const recordPath = join(uploadsDir, `${id}.json`);
  const current = (await readRecord(recordPath)) ?? record;
  if (current.file) {
    await rm(join(uploadsDir, preview), { force: true });
    return text(res, 409, 'Für diesen Link wurde schon eine Datei hochgeladen.');
  }
  await writeFile(recordPath, JSON.stringify({ ...current, preview }, null, 2));
  return text(res, 200, 'ok');
}
