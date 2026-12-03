import { eventSchema, idSchema } from '@tvb/schema';
import type { ToolContext } from '../context.ts';
import { patchShape } from '../patch-shape.ts';
import type { ToolResult } from '../result.ts';
import { saveMerged } from '../save-merged.ts';

const patch = patchShape(eventSchema);

export const saveEventShape = {
  id: idSchema
    .optional()
    .describe('Zum Ändern eines bestehenden Termins; ohne ID wird ein neuer angelegt'),
  ...patch,
  end: patch['end']!.describe('Letzter Tag (JJJJ-MM-TT), nur bei mehrtägigen Terminen'),
  time: patch['time']!.describe('Beginn HH:MM, am ersten Tag'),
  endTime: patch['endTime']!.describe('Ende HH:MM, am letzten Tag'),
  status: patch['status']!.describe(
    'Abgesagt (cancelled) und Verschoben (postponed) werden als Hinweis angezeigt; Titel nicht ändern',
  ),
};

export type SaveEventInput = { id?: string } & Record<string, unknown>;

export function saveEvent(ctx: ToolContext, input: SaveEventInput): Promise<ToolResult> {
  const { id, ...fields } = input;
  return saveMerged(ctx, {
    collection: 'events',
    id,
    fields,
    nameField: 'title',
    // A one-day event stays one day when only its start moves.
    derive: (stored) =>
      fields['start'] !== undefined &&
      fields['end'] === undefined &&
      stored?.['end'] !== undefined &&
      stored['end'] === stored['start']
        ? { end: null }
        : {},
  });
}
