import { idSchema, venueSchema } from '@tvb/schema';
import type { ToolContext } from '../context.ts';
import { patchShape } from '../patch-shape.ts';
import type { ToolResult } from '../result.ts';
import { saveMerged } from '../save-merged.ts';

export const saveVenueShape = {
  id: idSchema
    .optional()
    .describe(
      'Zum Ändern eines bestehenden Ortes (siehe list_content venues); ohne ID wird ein neuer angelegt',
    ),
  ...patchShape(venueSchema),
};

export type SaveVenueInput = { id?: string } & Record<string, unknown>;

export function saveVenue(ctx: ToolContext, input: SaveVenueInput): Promise<ToolResult> {
  const { id, ...fields } = input;
  return saveMerged(ctx, {
    collection: 'venues',
    id,
    fields,
    nameField: 'name',
  });
}
