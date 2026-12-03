import { idSchema, teamSchema } from '@tvb/schema';
import type { ToolContext } from '../context.ts';
import { photoInputSchema } from '../media.ts';
import { patchShape } from '../patch-shape.ts';
import type { ToolResult } from '../result.ts';
import { saveMerged } from '../save-merged.ts';
import { seoShape } from '../seo.ts';

export const saveTeamShape = {
  id: idSchema
    .optional()
    .describe(
      'Zum Ändern einer bestehenden Mannschaft (siehe list_content teams); ohne ID wird eine neue angelegt',
    ),
  ...patchShape(teamSchema),
  ...seoShape,
  photo: photoInputSchema
    .nullable()
    .optional()
    .describe(
      'Foto als { uploadId, alt } nach request_upload oder { file, alt } für eine vorhandene Datei; null entfernt das Foto',
    ),
};

export type SaveTeamInput = { id?: string; photo?: unknown } & Record<string, unknown>;

export function saveTeam(ctx: ToolContext, input: SaveTeamInput): Promise<ToolResult> {
  const { id, photo, ...fields } = input;
  return saveMerged(ctx, {
    collection: 'teams',
    id,
    fields,
    nameField: 'name',
    media: [{ field: 'photo', input: photo, kinds: ['image'], main: true, photo: true }],
  });
}
