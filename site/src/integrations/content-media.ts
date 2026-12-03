import { copyFile, lstat, mkdir, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AstroIntegration } from 'astro';
import sharp from 'sharp';
import { IMAGE_WIDTHS, type ImageWidth } from '../lib/images.ts';

const MEDIA_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*\.(jpg|jpeg|png|webp|pdf)$/;
const IMAGE_NAME = /^([a-z0-9]+(?:-[a-z0-9]+)*)\.(?:jpg|jpeg|png|webp)$/;
const VARIANT_PATH = /^w(\d+)\/([a-z0-9]+(?:-[a-z0-9]+)*)\.webp$/;
const MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  pdf: 'application/pdf',
};

/**
 * Scales an image to `width` (never up) and encodes it as WebP. sharp drops EXIF, GPS and other
 * metadata unless asked to keep it, so published variants carry none.
 */
function renderVariant(source: string | Buffer, width: ImageWidth) {
  return sharp(source).rotate().resize({ width, withoutEnlargement: true }).webp({ quality: 78 });
}

async function findSource(mediaDir: string, base: string): Promise<string | undefined> {
  for (const ext of ['webp', 'jpg', 'jpeg', 'png']) {
    const path = join(mediaDir, `${base}.${ext}`);
    try {
      if ((await lstat(path)).isFile()) return path;
    } catch {
      // try the next extension
    }
  }
  return undefined;
}

/**
 * Serves content media under /media/ in dev and copies it into the build output. Every image
 * also gets WebP variants under /media/w<width>/<name>.webp for srcset. Files that `withheld`
 * names (`media/<name>`, e.g. used only by scheduled posts) stay out of the build.
 */
export function contentMedia(
  mediaDir: string,
  withheld: () => Promise<ReadonlySet<string>> = async () => new Set(),
): AstroIntegration {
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
          const variant = VARIANT_PATH.exec(name);
          if (variant?.[1] && variant[2]) {
            const width = Number(variant[1]) as ImageWidth;
            if (!IMAGE_WIDTHS.includes(width)) return next();
            findSource(mediaDir, variant[2])
              .then((source) => (source ? renderVariant(source, width).toBuffer() : undefined))
              .then(
                (data) => {
                  if (!data) return next();
                  res.setHeader('Content-Type', 'image/webp');
                  res.end(data);
                },
                () => next(),
              );
            return;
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
        const skip = await withheld();
        const target = new URL('media/', dir);
        await mkdir(target, { recursive: true });
        for (const width of IMAGE_WIDTHS)
          await mkdir(new URL(`w${width}/`, target), { recursive: true });
        for (const name of names.toSorted()) {
          if (!MEDIA_NAME.test(name) || skip.has(`media/${name}`)) continue;
          const source = join(mediaDir, name);
          if (!(await lstat(source)).isFile()) continue; // lstat: symlinks are not regular files
          await copyFile(source, new URL(name, target));
          const image = IMAGE_NAME.exec(name);
          if (!image?.[1]) continue;
          const data = await readFile(source);
          for (const width of IMAGE_WIDTHS) {
            await renderVariant(data, width).toFile(
              fileURLToPath(new URL(`w${width}/${image[1]}.webp`, target)),
            );
          }
        }
      },
    },
  };
}
