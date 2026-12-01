import { idSchema, newsSchema } from '@tvb/schema';
import { z } from 'zod';
import type { ToolContext } from '../context.ts';
import { fail, type ToolResult } from '../result.ts';
import { readEntry } from '../content-files.ts';
import { saveEntry } from '../save-entry.ts';
import { resolveMedia, photoInputSchema } from '../media.ts';
import { slugify } from '../slug.ts';
import { markUploadUsed } from '../uploads.ts';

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
  image: photoInputSchema.optional(),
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
  let uploadId: string | undefined;
  if (input.image) {
    const { alt, caption, ...source } = input.image;
    const media = await resolveMedia(ctx, dir, {
      entryId: id,
      field: 'image',
      input: source,
      kinds: ['image'],
      main: true,
    });
    if (!media.ok) return fail(media.message);
    extraFiles.push(...media.extraFiles);
    removeFiles.push(...media.removeFiles);
    uploadId = media.uploadId;
    data.image = { file: media.ref, alt, ...(caption ? { caption } : {}) };
  }

  const result = await saveEntry(ctx, {
    collection: 'news',
    id,
    entry: { data, body: input.text },
    extraFiles,
    removeFiles,
    label: input.title,
  });
  if (!result.isError && uploadId) await markUploadUsed(ctx.config.pocDir, uploadId);
  return result;
}
