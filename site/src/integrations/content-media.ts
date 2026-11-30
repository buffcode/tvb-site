import { copyFile, lstat, mkdir, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AstroIntegration } from 'astro';

const MEDIA_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*\.(jpg|jpeg|png|webp|pdf)$/;
const MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  pdf: 'application/pdf',
};

/** Serves content media under /media/ in dev and copies it into the build output. */
export function contentMedia(mediaDir: string): AstroIntegration {
  return {
    name: 'tvb-content-media',
    hooks: {
      'astro:server:setup': ({ server }) => {
        server.middlewares.use((req, res, next) => {
          const url = req.url ?? '';
          if (!url.startsWith('/media/')) return next();
          let name: string;
          try {
            name = decodeURIComponent(url.slice('/media/'.length).split('?')[0] ?? '');
          } catch {
            return next();
          }
          const match = MEDIA_NAME.exec(name);
          if (!match?.[1]) return next();
          const mime = MIME[match[1]] ?? 'application/octet-stream';
          readFile(join(mediaDir, name)).then(
            (data) => {
              res.setHeader('Content-Type', mime);
              res.end(data);
            },
            () => next(),
          );
        });
      },
      'astro:build:done': async ({ dir }) => {
        let names: string[];
        try {
          names = await readdir(mediaDir);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
          throw error;
        }
        const target = new URL('media/', dir);
        await mkdir(target, { recursive: true });
        for (const name of names.toSorted()) {
          if (!MEDIA_NAME.test(name)) continue;
          const source = join(mediaDir, name);
          if (!(await lstat(source)).isFile()) continue; // lstat: symlinks are not regular files
          await copyFile(source, new URL(name, target));
        }
      },
    },
  };
}
