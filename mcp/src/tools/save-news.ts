import { idSchema, newsSchema } from '@tvb/schema';
import { z } from 'zod';
import type { ToolContext } from '../context.ts';
import { galleryInputSchema, photoInputSchema } from '../media.ts';
import type { ToolResult } from '../result.ts';
import { saveMerged } from '../save-merged.ts';
import { seoShape } from '../seo.ts';
import { slugify } from '../slug.ts';

export const saveNewsShape = {
  id: idSchema
    .optional()
    .describe(
      'Zum Ändern eines bestehenden Beitrags (siehe list_content news); neue Beiträge bekommen die ID aus Datum und Titel',
    ),
  title: newsSchema.shape.title.optional(),
  date: newsSchema.shape.date.optional().describe('Datum im Format JJJJ-MM-TT'),
  text: z
    .string()
    .min(1)
    .optional()
    .describe(
      'Beitragstext in Markdown: ## Überschriften, Listen, Links, **fett**, *kursiv*. Kein HTML.',
    ),
  teams: z.array(idSchema).optional().describe('IDs der Mannschaften, siehe list_content teams'),
  departments: z.array(idSchema).optional().describe('IDs der Abteilungen'),
  image: photoInputSchema
    .nullable()
    .optional()
    .describe(
      'Bild als { uploadId, alt } nach request_upload oder { file, alt } für eine vorhandene Datei; null entfernt das Bild',
    ),
  gallery: galleryInputSchema,
  publishAt: newsSchema.shape.publishAt
    .unwrap()
    .nullable()
    .optional()
    .describe(
      'Geplante Veröffentlichung im Format JJJJ-MM-TT: die Live-Seite zeigt den Beitrag erst ab diesem Tag, die Vorschau schon vorher mit dem Hinweis „Geplant für …“. Der Entwurf muss trotzdem vorher mit publish_draft veröffentlicht werden. null entfernt die Planung.',
    ),
  ...seoShape,
};

export type SaveNewsInput = z.infer<z.ZodObject<typeof saveNewsShape>>;

/** Creates a post (title, date and text are needed) or merges the given fields into an existing one. */
export function saveNews(ctx: ToolContext, input: SaveNewsInput): Promise<ToolResult> {
  const { id, text, image, gallery, ...fields } = input;
  return saveMerged(ctx, {
    collection: 'news',
    id,
    fields,
    nameField: 'title',
    body: text,
    noun: 'Beitrag',
    requiredOnCreate: [
      { field: 'title', label: 'einen Titel' },
      { field: 'date', label: 'ein Datum' },
      { field: 'body', label: 'einen Text' },
    ],
    deriveId: ({ title, date }) =>
      typeof title === 'string' && typeof date === 'string'
        ? `${date}-${slugify(title, 50)}`
        : undefined,
    media: [
      { field: 'image', input: image, kinds: ['image'], main: true, photo: true },
      { field: 'gallery', input: gallery, kinds: ['image'], gallery: true },
    ],
  });
}
