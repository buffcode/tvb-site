import { documentSchema, idSchema } from '@tvb/schema';
import type { ToolContext } from '../context.ts';
import { mediaInputSchema } from '../media.ts';
import { patchShape } from '../patch-shape.ts';
import type { ToolResult } from '../result.ts';
import { saveMerged } from '../save-merged.ts';

export const saveDocumentShape = {
  id: idSchema
    .optional()
    .describe(
      'Zum Ändern eines bestehenden Dokuments (siehe list_content documents); ohne ID wird ein neues angelegt',
    ),
  ...patchShape(documentSchema),
  file: mediaInputSchema
    .optional()
    .describe('PDF oder Bild: { uploadId } aus request_upload oder { file: "media/..." }'),
};

export type SaveDocumentInput = { id?: string; file?: unknown } & Record<string, unknown>;

export function saveDocument(ctx: ToolContext, input: SaveDocumentInput): Promise<ToolResult> {
  const { id, file, ...fields } = input;
  return saveMerged(ctx, {
    collection: 'documents',
    id,
    fields,
    nameField: 'title',
    media: [{ field: 'file', input: file, kinds: ['pdf', 'image'], main: true }],
  });
}
