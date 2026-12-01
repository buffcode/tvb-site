import { idSchema, departmentSchema } from '@tvb/schema';
import type { ToolContext } from '../context.ts';
import { patchShape } from '../patch-shape.ts';
import type { ToolResult } from '../result.ts';
import { saveMerged } from '../save-merged.ts';

export const saveDepartmentShape = {
  id: idSchema
    .optional()
    .describe(
      'Zum Ändern einer bestehenden Abteilung (siehe list_content departments); ohne ID wird eine neue angelegt',
    ),
  ...patchShape(departmentSchema),
};

export type SaveDepartmentInput = { id?: string } & Record<string, unknown>;

export function saveDepartment(ctx: ToolContext, input: SaveDepartmentInput): Promise<ToolResult> {
  const { id, ...fields } = input;
  return saveMerged(ctx, {
    collection: 'departments',
    id,
    fields,
    nameField: 'name',
  });
}
