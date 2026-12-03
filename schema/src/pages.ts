/** Cloudflare Pages uses at most 28 characters of a branch name for its alias address. */
export const PAGES_BRANCH_MAX = 28;

const DRAFT = /^draft\/([a-z0-9]+(?:-[a-z0-9]+)*)$/;

/** Pages branch of a content ref: `main`, or `draft-<slug>` for `draft/<slug>`; undefined for anything else. */
export function pagesBranch(ref: string): string | undefined {
  if (ref === 'main') return 'main';
  const slug = DRAFT.exec(ref)?.[1];
  if (!slug) return undefined;
  return `draft-${slug}`.slice(0, PAGES_BRANCH_MAX).replace(/-+$/, '');
}

/** Address of a Pages branch: the host itself for production, `<branch>.<host>` for previews. */
export function pagesUrl(host: string, branch: string): string {
  return branch === 'main' ? `https://${host}` : `https://${branch}.${host}`;
}

export interface PagesTarget {
  branch: string;
  siteUrl: string;
  /** Show scheduled posts (`SITE_PREVIEW=1`). */
  preview: boolean;
  /** Keep search engines out (`SITE_NOINDEX=1`). */
  noindex: boolean;
}

/** How to build and deploy a content ref; drafts are always previews and never indexed. */
export function pagesTarget(input: {
  ref: string;
  host: string;
  productionNoindex: boolean;
}): PagesTarget | undefined {
  const branch = pagesBranch(input.ref);
  if (!branch) return undefined;
  const preview = branch !== 'main';
  return {
    branch,
    siteUrl: pagesUrl(input.host, branch),
    preview,
    noindex: preview || input.productionNoindex,
  };
}
