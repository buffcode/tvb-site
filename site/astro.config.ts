import { resolve } from 'node:path';
import { defineConfig } from 'astro/config';
import { contentMedia } from './src/integrations/content-media.ts';
import { redirectsFile } from './src/integrations/redirects-file.ts';
import { contentDir } from './src/lib/content-dir.ts';

export default defineConfig({
  site: 'https://www.tvbiefang1912.de',
  outDir: process.env.SITE_OUT_DIR ?? './dist',
  trailingSlash: 'always',
  build: { format: 'directory' },
  integrations: [contentMedia(resolve(contentDir(), 'media')), redirectsFile(contentDir())],
});
