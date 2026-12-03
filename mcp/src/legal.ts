import { REQUIRED_PAGE_IDS } from '@tvb/schema';
import { git } from './git.ts';

/** Text of the template's legal pages; it must be replaced before the site goes live. */
export const TEMPLATE_MARKER = 'Musterangaben aus der Vorlage';

/** Required pages that still contain the template marker in the commit `head` of the draft. */
export async function pagesWithPlaceholders(draftDir: string, head: string): Promise<string[]> {
  // Fails (and so refuses the publish) when `head` is not a commit; only a missing page is skipped.
  await git(draftDir, ['cat-file', '-e', `${head}^{commit}`]);
  const found: string[] = [];
  for (const id of REQUIRED_PAGE_IDS) {
    const path = `${head}:pages/${id}.md`;
    if (!(await exists(draftDir, path))) continue; // reported by the content check, not here
    if ((await git(draftDir, ['show', path])).includes(TEMPLATE_MARKER)) found.push(id);
  }
  return found;
}

async function exists(draftDir: string, object: string): Promise<boolean> {
  try {
    await git(draftDir, ['cat-file', '-e', object]);
    return true;
  } catch {
    return false;
  }
}
