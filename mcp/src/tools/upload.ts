import type { ToolContext } from '../context.ts';
import { ok, type ToolResult } from '../result.ts';
import { createUpload } from '../uploads.ts';

export async function requestUpload(ctx: ToolContext): Promise<ToolResult> {
  const { id } = await createUpload(ctx.config.pocDir, ctx.config.editor);
  return ok(
    `Bitte diesen Link öffnen und ein Foto (höchstens 2 MB) oder ein PDF-Dokument (höchstens 5 MB) auswählen: ${ctx.config.uploadUrl}${id}\n` +
      `Danach das Werkzeug mit uploadId "${id}" aufrufen: Fotos für save_news, save_person, save_team und save_sponsor (mit Bildbeschreibung alt) sowie für Bilder in Abschnitten der Startseite mit save_home (mit alt), für save_document ein PDF oder ein Bild. Der Link gilt 30 Minuten.\n` +
      `Bei einem Foto nach dem Hochladen und vor dem Speichern view_upload mit dieser uploadId aufrufen: es zeigt dir das Foto, daraus schreibst du die Bildbeschreibung alt.`,
  );
}
