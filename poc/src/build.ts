import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { git } from './git.ts';

export interface BuildResult {
  ok: boolean;
  log: string;
}

export interface BuildOptions {
  /** Preview of a draft: the site also shows scheduled posts, with a badge. */
  preview: boolean;
}

export type RunBuild = (
  contentDir: string,
  outDir: string,
  options: BuildOptions,
) => Promise<BuildResult>;

/**
 * Environment of a site build: `CONTENT_DIR`, and `SITE_PREVIEW=1` only for previews; an inherited
 * `SITE_PREVIEW` never reaches a live build.
 */
export function buildEnv(
  contentDir: string,
  preview: boolean,
  base: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const { SITE_PREVIEW: _inherited, ...rest } = base;
  return { ...rest, ...(preview ? { SITE_PREVIEW: '1' } : {}), CONTENT_DIR: contentDir };
}

/** Runs `astro build` of the site with the given content directory. */
export function astroBuild(repoRoot: string): RunBuild {
  return (contentDir, outDir, { preview }) =>
    new Promise((resolve) => {
      execFile(
        join(repoRoot, 'node_modules', '.bin', 'astro'),
        ['build', '--outDir', outDir],
        {
          cwd: join(repoRoot, 'site'),
          env: buildEnv(contentDir, preview),
          maxBuffer: 16 * 1024 * 1024,
        },
        (error, stdout, stderr) => resolve({ ok: !error, log: `${stdout}${stderr}`.slice(-4000) }),
      );
    });
}

/** Builds into a temporary directory and swaps it in only on success, so a failed build keeps the old site. */
export async function buildTarget(
  run: RunBuild,
  target: { contentDir: string; outDir: string; preview?: boolean },
): Promise<BuildResult> {
  const temporary = `${target.outDir}.tmp`;
  await rm(temporary, { recursive: true, force: true });
  const result = await run(target.contentDir, temporary, { preview: target.preview ?? false });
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

/**
 * Builds exactly `commit` of the repo in `target.contentDir`: the commit is exported with
 * `git archive` into a temporary directory, so files the MCP server is still writing (uncommitted)
 * never reach a build. The snapshot is removed afterwards, whatever the outcome.
 */
export async function buildCommit(
  run: RunBuild,
  target: { contentDir: string; outDir: string; preview?: boolean },
  commit: string,
): Promise<BuildResult> {
  const root = await mkdtemp(join(tmpdir(), 'tvb-snapshot-'));
  try {
    const archive = join(root, 'snapshot.tar');
    const contentDir = join(root, 'content');
    await git(target.contentDir, ['archive', '--format=tar', '-o', archive, commit]);
    await mkdir(contentDir);
    await extract(archive, contentDir);
    return await buildTarget(run, { ...target, contentDir });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

function extract(archive: string, into: string): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile('tar', ['-xf', archive, '-C', into], (error) => (error ? reject(error) : resolve()));
  });
}
