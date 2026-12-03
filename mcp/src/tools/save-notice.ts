import { idSchema, noticeSchema } from '@tvb/schema';
import type { ToolContext } from '../context.ts';
import { patchShape } from '../patch-shape.ts';
import type { ToolResult } from '../result.ts';
import { saveMerged } from '../save-merged.ts';

const patch = patchShape(noticeSchema);

export const saveNoticeShape = {
  id: idSchema
    .optional()
    .describe(
      'Zum Ändern eines bestehenden Hinweises (siehe list_content notices); ohne ID wird ein neuer angelegt, die ID kommt aus dem Titel',
    ),
  ...patch,
  text: patch['text']!.describe(
    'Hinweistext in Markdown: Listen, Links, **fett**, *kursiv*. Kein HTML.',
  ),
  tone: patch['tone']!.describe('info (Standard) oder warning für Sperrungen und Ausfälle'),
  from: patch['from']!.describe(
    'Erster sichtbarer Tag (JJJJ-MM-TT); ohne Angabe sofort sichtbar; null entfernt ihn',
  ),
  to: patch['to']!.describe(
    'Letzter sichtbarer Tag (JJJJ-MM-TT); danach verschwindet der Hinweis von selbst; null entfernt ihn',
  ),
  scope: patch['scope']!.describe(
    'Wo der Hinweis erscheint: { global: true } für die Startseite und alle Mannschafts- und Abteilungsseiten, oder Listen teams, departments, venues mit IDs. Wird beim Ändern ganz ersetzt: alle gewünschten Listen mitschicken.',
  ),
};

export type SaveNoticeInput = { id?: string } & Record<string, unknown>;

/** Creates a notice (title, text and scope are needed) or merges the given fields into an existing one. */
export function saveNotice(ctx: ToolContext, input: SaveNoticeInput): Promise<ToolResult> {
  const { id, ...fields } = input;
  return saveMerged(ctx, {
    collection: 'notices',
    id,
    fields,
    nameField: 'title',
    noun: 'Hinweis',
    requiredOnCreate: [
      { field: 'title', label: 'einen Titel' },
      { field: 'text', label: 'einen Text' },
      { field: 'scope', label: 'einen Bereich (scope)' },
    ],
  });
}
