import { REQUIRED_PAGE_IDS } from '@tvb/schema';
import { git } from './git.ts';

/** Text of the template's legal pages; it must be replaced before the site goes live. */
export const TEMPLATE_MARKER = 'Musterangaben aus der Vorlage';

/** Required pages that still contain the template marker in the commit `head` of the draft. */
export async function pagesWithPlaceholders(draftDir: string, head: string): Promise<string[]> {
  const found: string[] = [];
  for (const id of REQUIRED_PAGE_IDS) {
    let text: string;
    try {
      text = await git(draftDir, ['show', `${head}:pages/${id}.md`]);
    } catch {
      continue; // a missing required page is reported by the content check, not here
    }
    if (text.includes(TEMPLATE_MARKER)) found.push(id);
  }
  return found;
}
