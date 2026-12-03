import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { git } from './git.ts';
import type { pocPaths } from './paths.ts';
import type { Target } from './watcher.ts';

type Paths = ReturnType<typeof pocPaths>;
/** Time (ms) of the head commit of a content directory; undefined without one. */
export type HeadTime = (dir: string) => Promise<number | undefined>;

export const gitHeadTime: HeadTime = async (dir) => {
  try {
    const seconds = Number(await git(dir, ['log', '-1', '--format=%ct']));
    return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : undefined;
  } catch {
    return undefined;
  }
};

/** Draft slugs with the time of their head commit, oldest first (unknown times first). */
async function draftsByHead(paths: Paths, headTime: HeadTime) {
  const slugs = await readdir(paths.drafts).catch(() => [] as string[]);
  const dated = await Promise.all(
    slugs.map(async (slug) => ({ slug, time: (await headTime(join(paths.drafts, slug))) ?? 0 })),
  );
  return dated.toSorted((a, b) => a.time - b.time || a.slug.localeCompare(b.slug));
}

/**
 * Live first, then every draft with the oldest head first: a rebuild of all targets (new day)
 * ends with the last edited draft.
 */
export async function listTargets(paths: Paths, headTime = gitHeadTime): Promise<Target[]> {
  const drafts = await draftsByHead(paths, headTime);
  return [
    {
      name: 'live',
      branch: 'main',
      contentDir: paths.content,
      outDir: join(paths.dist, 'live'),
      preview: false,
    },
    ...drafts.map(({ slug }) => ({
      name: `preview-${slug}`,
      branch: `draft/${slug}`,
      contentDir: join(paths.drafts, slug),
      outDir: join(paths.dist, 'preview', slug),
      preview: true,
    })),
  ];
}

/**
 * The preview port shows the built preview of the last edited draft (newest head commit; one
 * editor in the PoC), not the last built one: the nightly rebuild touches every preview.
 */
export async function latestPreview(
  paths: Paths,
  headTime = gitHeadTime,
): Promise<string | undefined> {
  const dir = join(paths.dist, 'preview');
  const built = new Set(
    (await readdir(dir).catch(() => [] as string[])).filter(
      (name) => !name.endsWith('.tmp') && !name.endsWith('.old'),
    ),
  );
  const drafts = (await draftsByHead(paths, headTime)).filter(({ slug }) => built.has(slug));
  const slug = drafts.at(-1)?.slug;
  if (slug === undefined) return undefined;
  const path = join(dir, slug);
  return (await stat(path).catch(() => undefined)) ? path : undefined;
}
