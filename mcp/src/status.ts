import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

/** Written by the preview service (poc/) after each build. */
export interface BuildStatus {
  commit: string;
  state: 'building' | 'ok' | 'failed';
  log?: string;
  updatedAt: string;
}

export function statusFile(pocDir: string, branch: string): string {
  return join(pocDir, 'status', `${branch.replaceAll('/', '-')}.json`);
}

export async function readStatus(pocDir: string, branch: string): Promise<BuildStatus | undefined> {
  try {
    return JSON.parse(await readFile(statusFile(pocDir, branch), 'utf8')) as BuildStatus;
  } catch {
    return undefined;
  }
}
