import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { AstroIntegration } from 'astro';
import { renderHeaders } from '../lib/headers.ts';
import { isNoindexBuild } from '../lib/site.ts';

/** Writes `_headers` into the build output when the build must not be indexed. */
export function headersFile(): AstroIntegration {
  return {
    name: 'tvb-headers-file',
    hooks: {
      'astro:build:done': async ({ dir }) => {
        const text = renderHeaders(isNoindexBuild());
        if (text) await writeFile(fileURLToPath(new URL('_headers', dir)), text);
      },
    },
  };
}
