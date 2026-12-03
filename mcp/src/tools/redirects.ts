import { normalizeAddress } from '@tvb/schema';
import { z } from 'zod';
import { readRedirects } from '../content-files.ts';
import { readSource, type ToolContext } from '../context.ts';
import { withRedirect, withoutRedirect } from '../redirects.ts';
import { fail, ok, type ToolResult } from '../result.ts';
import { saveChanges } from '../save-entry.ts';

export const saveRedirectShape = {
  from: z
    .string()
    .describe('Alte Adresse als Pfad mit / am Anfang, z. B. /index.php/verein (ohne Domain)'),
  to: z
    .string()
    .describe(
      'Neue Adresse als Pfad mit / am Anfang, z. B. /verein/vorstand/, oder ein https-Link',
    ),
};
export const removeRedirectShape = {
  from: z.string().describe('Alte Adresse der Weiterleitung (siehe list_redirects)'),
};

export interface SaveRedirectInput {
  from: string;
  to: string;
}
export interface RemoveRedirectInput {
  from: string;
}

export async function listRedirects(ctx: ToolContext): Promise<ToolResult> {
  const list = await readRedirects(await readSource(ctx));
  if (list.length === 0) return ok('Keine Weiterleitungen angelegt.');
  return ok(
    `${list.length} Weiterleitung${list.length === 1 ? '' : 'en'} (alte Adresse → neue Adresse):\n` +
      list.map((item) => `- ${item.from} → ${item.to}`).join('\n'),
  );
}

/** Redirects an old address to a new one; an existing redirect for the old address is replaced. */
export async function saveRedirect(
  ctx: ToolContext,
  input: SaveRedirectInput,
): Promise<ToolResult> {
  const { from, to } = input;
  if (normalizeAddress(from) === normalizeAddress(to)) {
    return fail('Alte und neue Adresse sind gleich. Eine Weiterleitung braucht ein anderes Ziel.');
  }
  return saveChanges(ctx, {
    writes: [],
    updateRedirects: (list) => withRedirect(list, { from, to }),
    message: `Weiterleitung: ${from} → ${to}`,
    success:
      `Weiterleitung gespeichert: ${from} → ${to}. ` +
      `Die Vorschau wird jetzt neu gebaut: ${ctx.config.previewUrl}\n` +
      'Veröffentlichen erst, wenn die Person zustimmt (publish_draft).',
  });
}

export async function removeRedirect(
  ctx: ToolContext,
  input: RemoveRedirectInput,
): Promise<ToolResult> {
  const { from } = input;
  const list = await readRedirects(await readSource(ctx));
  const found = list.find((item) => normalizeAddress(item.from) === normalizeAddress(from));
  if (!found) {
    return fail(`Für ${from} gibt es keine Weiterleitung. Mit list_redirects siehst du alle.`);
  }
  return saveChanges(ctx, {
    writes: [],
    updateRedirects: (current) => withoutRedirect(current, from),
    message: `Weiterleitung entfernt: ${found.from}`,
    success:
      `Weiterleitung entfernt: ${found.from} → ${found.to}. ` +
      `Die Vorschau wird jetzt neu gebaut: ${ctx.config.previewUrl}\n` +
      'Veröffentlichen erst, wenn die Person zustimmt (publish_draft).',
  });
}
