import { formatIssues, type ContentStore } from '@tvb/schema';
import { loadContentFromDir } from '@tvb/schema/node';
import { contentDir } from './content-dir.ts';
import { isPreviewBuild, publishedStore } from './schedule.ts';
import { today } from './site.ts';

let cached: Promise<ContentStore> | undefined;

/**
 * Loads and validates content once per build; any issue fails the build. A live build leaves out
 * scheduled posts (see publishedStore).
 */
export function getStore(): Promise<ContentStore> {
  cached ??= loadContentFromDir(contentDir()).then((result) => {
    if (!result.ok) throw new Error(`Inhalte ungültig:\n${formatIssues(result.issues)}`);
    return publishedStore(result.store, today(), isPreviewBuild());
  });
  return cached;
}
