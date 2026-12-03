import { directorySource, idSchema, pageSchema } from '@tvb/schema';
import { z } from 'zod';
import type { ToolContext } from '../context.ts';
import { galleryInputSchema, photoInputSchema } from '../media.ts';
import { patchShape } from '../patch-shape.ts';
import { withNote, type ToolResult } from '../result.ts';
import { clubMenuHint } from '../root-content.ts';
import { saveMerged } from '../save-merged.ts';
import { seoShape } from '../seo.ts';
import { slugify } from '../slug.ts';

export const savePageShape = {
  id: idSchema
    .optional()
    .describe(
      'Zum Ändern einer bestehenden Seite (siehe list_content pages); ohne ID wird eine neue angelegt',
    ),
  ...patchShape(pageSchema),
  ...seoShape,
  image: photoInputSchema
    .nullable()
    .optional()
    .describe(
      'Bild unter dem Titel als { uploadId, alt } nach request_upload oder { file, alt } für eine vorhandene Datei; null entfernt das Bild',
    ),
  gallery: galleryInputSchema,
  text: z
    .string()
    .min(1)
    .optional()
    .describe(
      'Seitentext in Markdown (## Überschriften, Listen, Links). Beim Ändern optional: ohne text bleibt der Text erhalten.',
    ),
};

export type SavePageInput = { id?: string; text?: string } & Record<string, unknown>;

export async function savePage(ctx: ToolContext, input: SavePageInput): Promise<ToolResult> {
  const { id, text, image, gallery, ...fields } = input;
  const result = await saveMerged(ctx, {
    collection: 'pages',
    id,
    fields,
    nameField: 'title',
    body: text,
    media: [
      { field: 'image', input: image, kinds: ['image'], main: true, photo: true },
      { field: 'gallery', input: gallery, kinds: ['image'], gallery: true },
    ],
  });
  if (result.isError) return result;
  const pageId = id ?? (typeof fields.title === 'string' ? slugify(fields.title) : '');
  // Only a page in the "Verein" section can be one the default menu leaves out.
  return withNote(
    result,
    pageId ? await clubMenuHint(directorySource(ctx.repo.draftDir), pageId) : undefined,
  );
}
