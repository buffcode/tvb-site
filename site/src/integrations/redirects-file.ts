import { writeFile } from 'node:fs/promises';
import { formatIssues, loadContent } from '@tvb/schema';
import type { AstroIntegration } from 'astro';
import { fileURLToPath } from 'node:url';
import { renderRedirects } from '../lib/redirects.ts';
import { isPreviewBuild, publishedStore } from '../lib/schedule.ts';
import { today } from '../lib/site.ts';

/** Writes `_redirects` into the build output from the content's `redirects.yaml`; a live build skips redirects to scheduled posts. */
export function redirectsFile(contentDir: string): AstroIntegration {
  return {
    name: 'tvb-redirects-file',
    hooks: {
      'astro:build:done': async ({ dir }) => {
        const result = await loadContent(contentDir);
        if (!result.ok) throw new Error(`Inhalte ungültig:\n${formatIssues(result.issues)}`);
        const store = publishedStore(result.store, today(), isPreviewBuild());
        const text = renderRedirects(store.redirects);
        if (text) await writeFile(fileURLToPath(new URL('_redirects', dir)), text);
      },
    },
  };
}
