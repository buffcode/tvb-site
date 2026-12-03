import { idSchema, pageSchema } from '@tvb/schema';
import { z } from 'zod';
import type { ToolContext } from '../context.ts';
import { patchShape } from '../patch-shape.ts';
import type { ToolResult } from '../result.ts';
import { saveMerged } from '../save-merged.ts';

export const savePageShape = {
  id: idSchema
    .optional()
    .describe(
      'Zum Ändern einer bestehenden Seite (siehe list_content pages); ohne ID wird eine neue angelegt',
    ),
  ...patchShape(pageSchema),
  text: z
    .string()
    .min(1)
    .optional()
    .describe(
      'Seitentext in Markdown (## Überschriften, Listen, Links). Beim Ändern optional: ohne text bleibt der Text erhalten.',
    ),
};

export type SavePageInput = { id?: string; text?: string } & Record<string, unknown>;

export function savePage(ctx: ToolContext, input: SavePageInput): Promise<ToolResult> {
  const { id, text, ...fields } = input;
  return saveMerged(ctx, {
    collection: 'pages',
    id,
    fields,
    nameField: 'title',
    body: text,
  });
}
