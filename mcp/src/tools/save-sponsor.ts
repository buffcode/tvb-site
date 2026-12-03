import { idSchema, sponsorSchema } from '@tvb/schema';
import type { ToolContext } from '../context.ts';
import { mediaInputSchema } from '../media.ts';
import { patchShape } from '../patch-shape.ts';
import type { ToolResult } from '../result.ts';
import { saveMerged } from '../save-merged.ts';

export const saveSponsorShape = {
  id: idSchema
    .optional()
    .describe(
      'Zum Ändern eines bestehenden Sponsors (siehe list_content sponsors); ohne ID wird ein neuer angelegt',
    ),
  ...patchShape(sponsorSchema),
  logo: mediaInputSchema
    .optional()
    .describe('Logo als Bild: { uploadId } aus request_upload oder { file: "media/..." }'),
};

export type SaveSponsorInput = { id?: string; logo?: unknown } & Record<string, unknown>;

export function saveSponsor(ctx: ToolContext, input: SaveSponsorInput): Promise<ToolResult> {
  const { id, logo, ...fields } = input;
  return saveMerged(ctx, {
    collection: 'sponsors',
    id,
    fields,
    nameField: 'name',
    media: [{ field: 'logo', input: logo, kinds: ['image'], main: true }],
  });
}
