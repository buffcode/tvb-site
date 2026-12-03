import { formatIssues, loadContent, type ContentStore } from '@tvb/schema';

/** Loads and validates the content for a build hook; invalid content fails the build. */
export async function loadValidContent(contentDir: string): Promise<ContentStore> {
  const result = await loadContent(contentDir);
  if (!result.ok) throw new Error(`Inhalte ungültig:\n${formatIssues(result.issues)}`);
  return result.store;
}
