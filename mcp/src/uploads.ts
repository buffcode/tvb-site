import type { Editor } from './tool-config.ts';
import { UPLOAD_FILE, type UploadRecord, type UploadStore } from './upload-store.ts';

/** The record names a file, but its bytes are gone. */
export const MISSING_UPLOAD_FILE =
  'Die hochgeladene Datei fehlt. Bitte request_upload erneut aufrufen und die Datei noch einmal hochladen.';

export type ResolvedUpload =
  | { ok: true; ext: string }
  | { ok: false; message: string; usedAs?: string };

/** An upload to look at: the file's type, and whether a save tool used it (and as what). */
export type ViewableUpload =
  | { ok: true; ext: string; usedAs?: string; used: boolean }
  | { ok: false; message: string };

async function ownRecord(
  uploads: UploadStore,
  id: string,
  editor: Editor,
): Promise<UploadRecord | undefined> {
  const record = await uploads.record(id);
  return record && record.editor === editor.email ? record : undefined;
}

/** Checks expiry and the received file; the upload page sets `file`. */
function receivedFile(
  record: UploadRecord,
  now: Date,
): { ok: true; ext: string } | { ok: false; message: string } {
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
  return { ok: true, ext: match[1] };
}

export async function resolveUpload(
  uploads: UploadStore,
  id: string,
  editor: Editor,
  now = new Date(),
): Promise<ResolvedUpload> {
  const record = await ownRecord(uploads, id, editor);
  if (!record) return { ok: false, message: 'Unbekannte Upload-ID.' };
  if (record.usedAt) {
    return {
      ok: false,
      message: 'Diese Datei wurde schon verwendet. Bitte request_upload erneut aufrufen.',
      usedAs: record.usedAs,
    };
  }
  return receivedFile(record, now);
}

/** Like resolveUpload, but an upload already used stays viewable. */
export async function findViewableUpload(
  uploads: UploadStore,
  id: string,
  editor: Editor,
  now = new Date(),
): Promise<ViewableUpload> {
  const record = await ownRecord(uploads, id, editor);
  if (!record) return { ok: false, message: 'Unbekannte Upload-ID.' };
  const file = receivedFile(record, now);
  if (!file.ok) return file;
  return {
    ...file,
    ...(record.usedAs ? { usedAs: record.usedAs } : {}),
    used: Boolean(record.usedAt),
  };
}
