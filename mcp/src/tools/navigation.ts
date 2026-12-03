import {
  NAVIGATION_FILE,
  navigationSchema,
  type NavItem,
  type NavLink,
  type ContentSource,
} from '@tvb/schema';
import { stringify } from 'yaml';
import { draftSnapshot, readSource, type ToolContext } from '../context.ts';
import {
  clubMenuHint,
  currentNavigation,
  describeTarget,
  navigationRemovals,
} from '../root-content.ts';
import { fail, ok, type ToolResult } from '../result.ts';
import { saveChanges } from '../save-entry.ts';

export const saveNavigationShape = {
  main: navigationSchema.shape.main
    .optional()
    .describe(
      'Hauptmenü, 1 bis 7 Punkte. Jeder Punkt hat label und entweder target oder children (Untermenü, eine Ebene, 1 bis 12 Einträge mit label und target). Ohne Angabe bleibt das Hauptmenü, wie es ist. Das Hauptmenü wird ganz ersetzt.',
    ),
  footer: navigationSchema.shape.footer
    .removeDefault()
    .optional()
    .describe(
      'Zusätzliche Links im Fuß, 0 bis 8 mit label und target. Impressum, Datenschutz und Prävention stehen immer dort. Ohne Angabe bleiben die Fußlinks, wie sie sind. Die Liste wird ganz ersetzt.',
    ),
};

export interface SaveNavigationInput {
  main?: NavItem[] | undefined;
  footer?: NavLink[] | undefined;
}

const TARGET_HELP =
  'Ziele (target): area:<Bereich> (aktuelles, termine, mannschaften, trainingszeiten, trainer, altersklassen, abteilungen, vorstand, beitraege, hallen, downloads, sponsoren, kontakt, jugendturnier), page:<id>, team:<id>, department:<id>, event:<id>, news:<id> oder ein https-Link.';

async function line(
  source: ContentSource,
  link: { label: string; target: string },
): Promise<string> {
  return `${link.label}: ${link.target} → ${await describeTarget(source, link.target)}`;
}

/** The menu as it is now, with the address of every target and a mark on broken ones. */
export async function getNavigation(ctx: ToolContext): Promise<ToolResult> {
  const source = await readSource(ctx);
  const current = await currentNavigation(source);
  if (current.problem) {
    return fail(
      `${NAVIGATION_FILE} ist ungültig und muss ersetzt werden (save_navigation):\n${current.problem}`,
    );
  }
  const { main, footer } = current.value;
  const lines: string[] = [];
  lines.push(
    current.isDefault
      ? `Es gibt noch keine ${NAVIGATION_FILE}. Das ist das Standardmenü der Website; mit save_navigation wird es zum eigenen Menü.`
      : `Das Menü aus ${NAVIGATION_FILE}.`,
  );
  lines.push('', 'Hauptmenü:');
  for (const item of main) {
    if (item.target !== undefined)
      lines.push(`- ${await line(source, { ...item, target: item.target })}`);
    else {
      lines.push(`- ${item.label} (Untermenü)`);
      for (const child of item.children ?? []) lines.push(`  - ${await line(source, child)}`);
    }
  }
  lines.push(
    '',
    'Zusätzliche Links im Fuß (Impressum, Datenschutz und Prävention stehen immer dort):',
  );
  if (footer.length === 0) lines.push('- keine');
  for (const link of footer) lines.push(`- ${await line(source, link)}`);
  const hint = current.isDefault ? await clubMenuHint(source) : undefined;
  if (hint) lines.push('', hint);
  lines.push(
    '',
    TARGET_HELP,
    'Zum Ändern die ganze Struktur zurückschicken, nur mit der gewünschten Änderung:',
    stringify({ main, footer }, { lineWidth: 0 }).trimEnd(),
  );
  return ok(lines.join('\n'));
}

/** Replaces the main menu and/or the footer links, validates and commits. */
export async function saveNavigation(
  ctx: ToolContext,
  input: SaveNavigationInput,
): Promise<ToolResult> {
  if (input.main === undefined && input.footer === undefined) {
    return fail('Bitte main (Hauptmenü) und/oder footer (Links im Fuß) angeben.');
  }
  const before = (await currentNavigation(await draftSnapshot(ctx))).value;
  const next = { main: input.main ?? before.main, footer: input.footer ?? before.footer };
  const notes = navigationRemovals(before, { ...before, ...next });
  return saveChanges(ctx, {
    writes: [],
    rootFiles: [{ path: NAVIGATION_FILE, data: next }],
    message: 'Navigation geändert',
    success: [
      'Menü im Entwurf gespeichert.',
      ...notes,
      ...(notes.length > 0 ? ['Sage der Person, was aus dem Menü verschwunden ist.'] : []),
      `Die Vorschau wird jetzt neu gebaut: ${ctx.config.previewUrl}`,
      'Veröffentlichen erst, wenn die Person zustimmt (publish_draft).',
    ].join('\n'),
  });
}
