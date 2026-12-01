import type { ToolContext } from '../context.ts';
import { ok, type ToolResult } from '../result.ts';
import { createUpload } from '../uploads.ts';

export async function requestUpload(ctx: ToolContext): Promise<ToolResult> {
  const { id } = await createUpload(ctx.config.pocDir, ctx.config.editor);
  return ok(
    `Bitte diesen Link öffnen und das Foto auswählen: ${ctx.config.uploadUrl}${id}\n` +
      `Danach save_news mit image.uploadId "${id}" und einer Bildbeschreibung (alt) aufrufen. Der Link gilt 30 Minuten.`,
  );
}
