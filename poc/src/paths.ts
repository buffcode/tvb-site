import { join, resolve } from 'node:path';

export const REPO_ROOT = resolve(import.meta.dirname, '../..');
export const PORTS = { live: 4410, preview: 4411, upload: 4412 } as const;

export function pocPaths(pocDir: string) {
  return {
    content: join(pocDir, 'content'),
    drafts: join(pocDir, 'drafts'),
    uploads: join(pocDir, 'uploads'),
    status: join(pocDir, 'status'),
    dist: join(pocDir, 'dist'),
  };
}

export function defaultPocDir(env: NodeJS.ProcessEnv = process.env): string {
  return resolve(env.TVB_POC_DIR ?? join(REPO_ROOT, '.poc'));
}
