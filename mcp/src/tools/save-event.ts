import { eventSchema, ID_PATTERN, idSchema } from '@tvb/schema';
import { readEntry } from '../content-files.ts';
import type { ToolContext } from '../context.ts';
import { patchShape } from '../patch-shape.ts';
import { fail, type ToolResult } from '../result.ts';
import { saveEntry } from '../save-entry.ts';
import { slugify } from '../slug.ts';

export const saveEventShape = {
  id: idSchema
    .optional()
    .describe('Zum Ändern eines bestehenden Termins; ohne ID wird ein neuer angelegt'),
  ...patchShape(eventSchema),
};

export type SaveEventInput = { id?: string; title?: string } & Record<string, unknown>;

function defined(fields: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
}

async function freeId(dir: string, base: string): Promise<string> {
  for (let n = 1; ; n += 1) {
    const id = n === 1 ? base : `${base}-${n}`;
    if (!(await readEntry(dir, 'events', id))) return id;
  }
}

export async function saveEvent(ctx: ToolContext, input: SaveEventInput): Promise<ToolResult> {
  const { id: givenId, ...fields } = input;
  if (givenId !== undefined && !ID_PATTERN.test(givenId)) return fail('Ungültige ID.');
  const dir = await ctx.repo.ensureDraft();
  let id = givenId;
  let existing;
  if (id) {
    existing = await readEntry(dir, 'events', id);
  } else {
    const base = typeof fields.title === 'string' ? slugify(fields.title) : '';
    if (!base) return fail('Ein neuer Termin braucht einen Titel.');
    id = await freeId(dir, base);
  }
  const data = { ...existing?.data, ...defined(fields) };
  return saveEntry(ctx, {
    collection: 'events',
    id,
    entry: { data, body: '' },
    label: String(data.title ?? id),
  });
}
