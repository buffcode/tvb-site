import { formatIssues, loadContent, type ContentStore } from '@tvb/schema';
import { contentDir } from './content-dir.ts';

let cached: Promise<ContentStore> | undefined;

/** Loads and validates content once per build; any issue fails the build. */
export function getStore(): Promise<ContentStore> {
  cached ??= loadContent(contentDir()).then((result) => {
    if (!result.ok) throw new Error(`Inhalte ungültig:\n${formatIssues(result.issues)}`);
    return result.store;
  });
  return cached;
}
