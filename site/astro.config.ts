import { resolve } from 'node:path';
import { defineConfig } from 'astro/config';
import { contentMedia } from './src/integrations/content-media.ts';
import { loadValidContent } from './src/integrations/published-content.ts';
import { redirectsFile } from './src/integrations/redirects-file.ts';
import { contentDir } from './src/lib/content-dir.ts';
import { isPreviewBuild, scheduledOnlyMedia } from './src/lib/schedule.ts';
import { today } from './src/lib/site.ts';

/** Media files a live build leaves out because only scheduled posts use them. */
const withheldMedia = async () =>
  scheduledOnlyMedia(await loadValidContent(contentDir()), today(), isPreviewBuild());

export default defineConfig({
  site: 'https://www.tvbiefang1912.de',
  outDir: process.env.SITE_OUT_DIR ?? './dist',
  trailingSlash: 'always',
  build: { format: 'directory' },
  integrations: [
    contentMedia(resolve(contentDir(), 'media'), withheldMedia),
    redirectsFile(contentDir()),
  ],
});
