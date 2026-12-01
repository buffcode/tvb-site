import { idSchema, roleSchema } from '@tvb/schema';
import type { ToolContext } from '../context.ts';
import { patchShape } from '../patch-shape.ts';
import type { ToolResult } from '../result.ts';
import { saveMerged } from '../save-merged.ts';

export const assignRoleShape = {
  id: idSchema
    .optional()
    .describe(
      'Zum Ändern einer bestehenden Rolle (siehe list_content roles); ohne ID wird eine neue angelegt',
    ),
  ...patchShape(roleSchema),
};

export type AssignRoleInput = { id?: string } & Record<string, unknown>;

export function assignRole(ctx: ToolContext, input: AssignRoleInput): Promise<ToolResult> {
  const { id, ...fields } = input;
  return saveMerged(ctx, {
    collection: 'roles',
    id,
    fields,
    nameField: 'title',
  });
}
