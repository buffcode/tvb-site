import { eventSchema, idSchema } from '@tvb/schema';
import type { ToolContext } from '../context.ts';
import { patchShape } from '../patch-shape.ts';
import type { ToolResult } from '../result.ts';
import { saveMerged } from '../save-merged.ts';

export const saveEventShape = {
  id: idSchema
    .optional()
    .describe('Zum Ändern eines bestehenden Termins; ohne ID wird ein neuer angelegt'),
  ...patchShape(eventSchema),
};

export type SaveEventInput = { id?: string } & Record<string, unknown>;

export function saveEvent(ctx: ToolContext, input: SaveEventInput): Promise<ToolResult> {
  const { id, ...fields } = input;
  return saveMerged(ctx, { collection: 'events', id, fields, nameField: 'title' });
}
