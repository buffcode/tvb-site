import { writeFile } from 'node:fs/promises';
import type { AstroIntegration } from 'astro';
import { fileURLToPath } from 'node:url';
import { renderRedirects } from '../lib/redirects.ts';
import { loadValidContent } from './published-content.ts';
import { isPreviewBuild, publishedStore } from '../lib/schedule.ts';
import { today } from '../lib/site.ts';

/** Writes `_redirects` into the build output from the content's `redirects.yaml`; a live build skips redirects to scheduled posts. */
export function redirectsFile(contentDir: string): AstroIntegration {
  return {
    name: 'tvb-redirects-file',
    hooks: {
      'astro:build:done': async ({ dir }) => {
        const store = publishedStore(await loadValidContent(contentDir), today(), isPreviewBuild());
        const text = renderRedirects(store.redirects);
        if (text) await writeFile(fileURLToPath(new URL('_redirects', dir)), text);
      },
    },
  };
}
