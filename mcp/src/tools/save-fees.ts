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
  validFrom: feeTableSchema.shape.validFrom
    .unwrap()
    .nullable()
    .optional()
    .describe(
      'Erster gültiger Tag (JJJJ-MM-TT) einer Tabelle, die erst später gilt; vorher zeigt die Website sie mit „ab <Datum>“ nach den aktuellen. null entfernt das Datum.',
    ),
  replaces: feeTableSchema.shape.replaces
    .unwrap()
    .nullable()
    .optional()
    .describe(
      'ID der Beitragstabelle, die diese ab validFrom ersetzt (siehe list_content fees); die alte verschwindet dann von der Website. null entfernt den Verweis.',
    ),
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
