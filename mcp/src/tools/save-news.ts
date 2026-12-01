import { access } from 'node:fs/promises';
import { join } from 'node:path';
import { idSchema, newsSchema } from '@tvb/schema';
import { z } from 'zod';
import type { ToolContext } from '../context.ts';
import { fail, type ToolResult } from '../result.ts';
import { readEntry } from '../content-files.ts';
import { saveEntry } from '../save-entry.ts';
import { slugify } from '../slug.ts';
import { markUploadUsed, resolveUpload } from '../uploads.ts';

const MEDIA_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp'];

const exists = (path: string) =>
  access(path).then(
    () => true,
    () => false,
  );

export const saveNewsShape = {
  id: idSchema
    .optional()
    .describe(
      'Nur zum Ersetzen eines bestehenden Beitrags; neue Beiträge bekommen die ID aus Datum und Titel',
    ),
  title: newsSchema.shape.title,
  date: newsSchema.shape.date.describe('Datum im Format JJJJ-MM-TT'),
  text: z
    .string()
    .min(1)
    .describe(
      'Beitragstext in Markdown: ## Überschriften, Listen, Links, **fett**, *kursiv*. Kein HTML.',
    ),
  teams: z.array(idSchema).optional().describe('IDs der Mannschaften, siehe list_content teams'),
  departments: z.array(idSchema).optional().describe('IDs der Abteilungen'),
  image: z
    .strictObject({
      uploadId: z.string().optional().describe('ID aus request_upload'),
      file: z.string().optional().describe('Vorhandenes Bild, z. B. media/sprungwurf.webp'),
      alt: z.string().min(1).describe('Bildbeschreibung für Menschen, die das Bild nicht sehen'),
      caption: z.string().optional(),
    })
    .optional(),
};

export type SaveNewsInput = z.infer<z.ZodObject<typeof saveNewsShape>>;

export async function saveNews(ctx: ToolContext, input: SaveNewsInput): Promise<ToolResult> {
  const id = input.id ?? `${input.date}-${slugify(input.title, 50)}`;
  const dir = await ctx.repo.ensureDraft();
  if (!input.id && (await readEntry(dir, 'news', id))) {
    return fail(
      `Ein Beitrag mit der ID "${id}" gibt es schon. Zum Ändern die id mitgeben, sonst einen anderen Titel wählen.`,
    );
  }
  const data: Record<string, unknown> = { title: input.title, date: input.date };
  if (input.teams?.length) data.teams = input.teams;
  if (input.departments?.length) data.departments = input.departments;

  const extraFiles: { path: string; source: string }[] = [];
  const removeFiles: string[] = [];
  if (input.image) {
    const { uploadId, file, alt, caption } = input.image;
    if (Boolean(uploadId) === Boolean(file))
      return fail('Bild: bitte genau eines von uploadId oder file angeben.');
    let ref = file;
    if (uploadId) {
      const upload = await resolveUpload(ctx.config.pocDir, uploadId, ctx.config.editor);
      if (!upload.ok) return fail(upload.message);
      ref = `media/${id}.${upload.ext}`;
      extraFiles.push({ path: ref, source: upload.path });
      for (const ext of MEDIA_EXTENSIONS) {
        const other = `media/${id}.${ext}`;
        if (other !== ref && (await exists(join(dir, other)))) removeFiles.push(other);
      }
    }
    data.image = { file: ref, alt, ...(caption ? { caption } : {}) };
  }

  const result = await saveEntry(ctx, {
    collection: 'news',
    id,
    entry: { data, body: input.text },
    extraFiles,
    removeFiles,
    label: input.title,
  });
  if (!result.isError && input.image?.uploadId)
    await markUploadUsed(ctx.config.pocDir, input.image.uploadId);
  return result;
}
