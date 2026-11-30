import { resolve } from 'node:path';

/** Content directory: CONTENT_DIR, else the fictional template next to the site. */
export function contentDir(): string {
  return resolve(process.env.CONTENT_DIR ?? resolve(process.cwd(), '../content-template'));
}
