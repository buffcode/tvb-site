import { ID_PATTERN, idSchema, teamSchema } from '@tvb/schema';
import { listIds, readEntry } from '../content-files.ts';
import type { ToolContext } from '../context.ts';
import { patchShape } from '../patch-shape.ts';
import { fail, type ToolResult } from '../result.ts';
import { saveEntry } from '../save-entry.ts';

export const saveTeamShape = {
  id: idSchema.describe('ID der Mannschaft, siehe list_content teams'),
  ...patchShape(teamSchema),
};

export type SaveTeamInput = { id: string } & Record<string, unknown>;

export async function saveTeam(ctx: ToolContext, input: SaveTeamInput): Promise<ToolResult> {
  const { id, ...fields } = input;
  if (!ID_PATTERN.test(id)) return fail('Ungültige ID.');
  const dir = await ctx.repo.ensureDraft();
  const existing = await readEntry(dir, 'teams', id);
  if (!existing) {
    const known = (await listIds(dir, 'teams')).join(', ');
    return fail(`Mannschaft "${id}" gibt es nicht. Vorhanden: ${known}`);
  }
  const changes = Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined),
  );
  const data = { ...existing.data, ...changes };
  return saveEntry(ctx, {
    collection: 'teams',
    id,
    entry: { data, body: '' },
    label: String(data.name ?? id),
  });
}
