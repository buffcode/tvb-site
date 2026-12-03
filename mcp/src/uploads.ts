import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Editor } from './config.ts';

export const UPLOAD_ID = /^[0-9a-f]{32}$/;
const UPLOAD_FILE = /^[0-9a-f]{32}\.(jpg|png|webp|pdf)$/;
const LIFETIME_MS = 30 * 60_000;

/**
 * `.poc/uploads/<id>.json`; `file` and `preview` (`<id>-preview.jpg`, a small JPEG of a photo, sent in the same request)
 * are set by the upload page, `usedAt` and `usedAs` (the media file it became) by the save tools.
 */
export interface UploadRecord {
  id: string;
  editor: string;
  expiresAt: string;
  file?: string;
  preview?: string;
  usedAt?: string;
  usedAs?: string;
}

export type ResolvedUpload =
  | { ok: true; path: string; ext: string }
  | { ok: false; message: string; usedAs?: string };

/** An upload to look at: the file, its preview if the page sent one, and whether a save tool used it. */
export type ViewableUpload =
  | { ok: true; path: string; ext: string; previewPath?: string; usedAs?: string; used: boolean }
  | { ok: false; message: string };

function recordPath(pocDir: string, id: string): string {
  return join(pocDir, 'uploads', `${id}.json`);
}

export async function createUpload(
  pocDir: string,
  editor: Editor,
  now = new Date(),
): Promise<UploadRecord> {
  const record: UploadRecord = {
    id: randomBytes(16).toString('hex'),
    editor: editor.email,
    expiresAt: new Date(now.getTime() + LIFETIME_MS).toISOString(),
  };
  await mkdir(join(pocDir, 'uploads'), { recursive: true });
  await writeFile(recordPath(pocDir, record.id), JSON.stringify(record, null, 2));
  return record;
}

async function readRecord(pocDir: string, id: string): Promise<UploadRecord | undefined> {
  if (!UPLOAD_ID.test(id)) return undefined;
  try {
    return JSON.parse(await readFile(recordPath(pocDir, id), 'utf8')) as UploadRecord;
  } catch {
    return undefined;
  }
}

async function ownRecord(
  pocDir: string,
  id: string,
  editor: Editor,
): Promise<UploadRecord | undefined> {
  const record = await readRecord(pocDir, id);
  return record && record.editor === editor.email ? record : undefined;
}

/** Checks expiry and the received file; the upload page sets `file`. */
function receivedFile(
  pocDir: string,
  record: UploadRecord,
  now: Date,
): { ok: true; path: string; ext: string } | { ok: false; message: string } {
  if (!record.file && new Date(record.expiresAt) < now) {
    return {
      ok: false,
      message: 'Der Upload-Link ist abgelaufen. Bitte request_upload erneut aufrufen.',
    };
  }
  const match = record.file ? UPLOAD_FILE.exec(record.file) : null;
  if (!record.file || !match?.[1]) {
    return {
      ok: false,
      message: 'Die Datei ist noch nicht hochgeladen. Bitte zuerst die Upload-Seite nutzen.',
    };
  }
  return { ok: true, path: join(pocDir, 'uploads', record.file), ext: match[1] };
}

export async function resolveUpload(
  pocDir: string,
  id: string,
  editor: Editor,
  now = new Date(),
): Promise<ResolvedUpload> {
  const record = await ownRecord(pocDir, id, editor);
  if (!record) return { ok: false, message: 'Unbekannte Upload-ID.' };
  if (record.usedAt) {
    return {
      ok: false,
      message: 'Diese Datei wurde schon verwendet. Bitte request_upload erneut aufrufen.',
      usedAs: record.usedAs,
    };
  }
  return receivedFile(pocDir, record, now);
}

/** Like resolveUpload, but an upload already used stays viewable. */
export async function findViewableUpload(
  pocDir: string,
  id: string,
  editor: Editor,
  now = new Date(),
): Promise<ViewableUpload> {
  const record = await ownRecord(pocDir, id, editor);
  if (!record) return { ok: false, message: 'Unbekannte Upload-ID.' };
  const file = receivedFile(pocDir, record, now);
  if (!file.ok) return file;
  const previewPath =
    record.preview === `${id}-preview.jpg` ? join(pocDir, 'uploads', record.preview) : undefined;
  return {
    ...file,
    ...(previewPath ? { previewPath } : {}),
    ...(record.usedAs ? { usedAs: record.usedAs } : {}),
    used: Boolean(record.usedAt),
  };
}

/** Bytes of a received upload file (a `path` from resolveUpload). */
export async function readUpload(path: string): Promise<Uint8Array> {
  return new Uint8Array(await readFile(path));
}

/** Marks the upload as used; `usedAs` is the media file it became in the draft. */
export async function markUploadUsed(
  pocDir: string,
  id: string,
  usedAs?: string,
  now = new Date(),
): Promise<void> {
  const record = await readRecord(pocDir, id);
  if (!record) return;
  await writeFile(
    recordPath(pocDir, id),
    JSON.stringify({ ...record, usedAt: now.toISOString(), usedAs }, null, 2),
  );
}
