import { execFile } from 'node:child_process';
import { rename, rm } from 'node:fs/promises';
import { join } from 'node:path';

export interface BuildResult {
  ok: boolean;
  log: string;
}

export type RunBuild = (contentDir: string, outDir: string) => Promise<BuildResult>;

/** Runs `astro build` of the site with the given content directory. */
export function astroBuild(repoRoot: string): RunBuild {
  return (contentDir, outDir) =>
    new Promise((resolve) => {
      execFile(
        join(repoRoot, 'node_modules', '.bin', 'astro'),
        ['build', '--outDir', outDir],
        {
          cwd: join(repoRoot, 'site'),
          env: { ...process.env, CONTENT_DIR: contentDir },
          maxBuffer: 16 * 1024 * 1024,
        },
        (error, stdout, stderr) => resolve({ ok: !error, log: `${stdout}${stderr}`.slice(-4000) }),
      );
    });
}

/** Builds into a temporary directory and swaps it in only on success, so a failed build keeps the old site. */
export async function buildTarget(
  run: RunBuild,
  target: { contentDir: string; outDir: string },
): Promise<BuildResult> {
  const temporary = `${target.outDir}.tmp`;
  await rm(temporary, { recursive: true, force: true });
  const result = await run(target.contentDir, temporary);
  if (result.ok) {
    const previous = `${target.outDir}.old`;
    await rm(previous, { recursive: true, force: true });
    await rename(target.outDir, previous).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
    await rename(temporary, target.outDir);
    await rm(previous, { recursive: true, force: true });
  } else {
    await rm(temporary, { recursive: true, force: true });
  }
  return result;
}
