import { idSchema, feeTableSchema } from '@tvb/schema';
import type { ToolContext } from '../context.ts';
import { patchShape } from '../patch-shape.ts';
import type { ToolResult } from '../result.ts';
import { saveMerged } from '../save-merged.ts';

export const saveFeesShape = {
  id: idSchema
    .optional()
    .describe(
      'Zum Ändern einer bestehenden Beitragstabelle (siehe list_content fees); ohne ID wird eine neue angelegt',
    ),
  ...patchShape(feeTableSchema),
};

export type SaveFeesInput = { id?: string } & Record<string, unknown>;

export function saveFees(ctx: ToolContext, input: SaveFeesInput): Promise<ToolResult> {
  const { id, ...fields } = input;
  return saveMerged(ctx, {
    collection: 'fees',
    id,
    fields,
    nameField: 'title',
  });
}
