import { z } from 'zod';
import { toBase64 } from '../bytes.ts';
import type { ToolContext } from '../context.ts';
import { fail, type ToolResult } from '../result.ts';
import { findViewableUpload } from '../uploads.ts';

export const viewUploadShape = {
  uploadId: z.string().describe('ID aus request_upload'),
};

export interface ViewUploadInput {
  uploadId: string;
}

const MISSING_FILE =
  'Die hochgeladene Datei fehlt. Bitte request_upload erneut aufrufen und die Datei noch einmal hochladen.';

const MIME_TYPES: Record<string, string> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

/** Shows Claude an uploaded photo (its small preview, else the file itself) before it writes the alt text. */
export async function viewUpload(ctx: ToolContext, input: ViewUploadInput): Promise<ToolResult> {
  const { uploadId } = input;
  const upload = await findViewableUpload(ctx.uploads, uploadId, ctx.config.editor);
  if (!upload.ok) return fail(upload.message);
  const usedNote = !upload.used
    ? ''
    : upload.usedAs
      ? `Diese Datei wurde schon als ${upload.usedAs} gespeichert; zum erneuten Verwenden file: "${upload.usedAs}" angeben. `
      : 'Diese Datei wurde schon verwendet; für ein weiteres Foto request_upload erneut aufrufen. ';
  if (upload.ext === 'pdf') {
    if (!(await ctx.uploads.bytes(uploadId, 'file'))) return fail(MISSING_FILE);
    return {
      content: [
        {
          type: 'text',
          text:
            `${usedNote}Die Datei (uploadId "${uploadId}") ist ein PDF-Dokument; seinen Inhalt kannst du nicht sehen. ` +
            'Frage die Person nach Titel und Inhalt und speichere es mit save_document.',
        },
      ],
    };
  }
  const preview = await ctx.uploads.bytes(uploadId, 'preview');
  const image = preview ?? (await ctx.uploads.bytes(uploadId, 'file'));
  if (!image) return fail(MISSING_FILE);
  const mimeType = preview ? 'image/jpeg' : (MIME_TYPES[upload.ext] ?? 'image/jpeg');
  return {
    content: [
      {
        type: 'text',
        text:
          `${usedNote}Das ist das hochgeladene Foto (uploadId "${uploadId}"). ` +
          'Beschreibe der Person kurz, was du siehst, und schreibe daraus die Bildbeschreibung (alt) für das save_*-Werkzeug. ' +
          'Sind Kinder oder Jugendliche erkennbar, frage die Person, ob die Einwilligung vorliegt (Regel 2), bevor du das Foto speicherst.',
      },
      { type: 'image', mimeType, data: toBase64(image) },
    ],
  };
}
