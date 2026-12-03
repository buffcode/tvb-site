# CI and Online Delivery (Phases 1 and 2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Phases 1 and 2 of `docs/superpowers/specs/2026-12-03-hosting-and-remote-mcp-design.md`: CI for `tvb-site` on GitHub Actions, and the site online on Cloudflare Pages (production plus one preview per draft) built from a private `tvb-content` repo, with the local PoC pushing its commits there.

**Architecture:** The build rules live in code that is tested here: `@tvb/schema` decides the Pages branch and address of a content ref, the site reads its origin and `noindex` from the build environment. Workflow files for `tvb-content` are kept as a template in `deploy/content-repo/` and copied by a seed script. The MCP server gets an optional git remote and pushes draft commits, discards and publishes to it.

**Tech Stack:** Node 26 (TS run directly, no build step), npm workspaces, vitest, Astro 7, GitHub Actions, Cloudflare Pages via `cloudflare/wrangler-action@v3`, `yaml` for workflow tests.

## Global Constraints

- No build step; TS runs directly; `erasableSyntaxOnly`.
- `mcp/` and `poc/` never import each other; shared rules go into `@tvb/schema`.
- English identifiers, comments and tests; German user-facing text (tool answers, CLI errors shown to editors).
- git only via `execFile` (`mcp/src/git.ts`), never through a shell.
- TDD: failing test first, then the code. Run `npm test`, `npm run typecheck`, `npm run lint` before each commit.
- Format only with `npm run format` (oxfmt). Never `--no-verify`.
- Commits end with the attribution lines of the session.
- Never touch `.poc/` of the working copy and never stop the service on ports 4410–4412.
- `SITE_PREVIEW=1` only for draft builds (existing rule); `SITE_NOINDEX=1` adds `<meta name="robots" content="noindex">` and an `X-Robots-Tag: noindex` header.
- `SITE_URL` default stays `https://www.tvbiefang1912.de`; only `https://` origins are accepted.
- Pages branch of `main` is `main`; of `draft/<slug>` it is `draft-<slug>`, cut to 28 characters without a trailing dash. Production address `https://<host>`, preview `https://<branch>.<host>`.
- Nightly schedules: `15 23 * * *` and `15 0 * * *` (UTC). Mirror schedule: `45 2 * * *`.
- Workflow permissions: `contents: read` only. Secrets: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `MIRROR_URL` (in `tvb-content` only). Variables: `SITE_REPOSITORY`, `PAGES_PROJECT`, `PAGES_HOST`, `SITE_NOINDEX`.
- Out of scope: Worker, OAuth, uploads online, `ContentStore` (phases 3–5), nuLiga feeds, club domains.

---

### Task 1: Site origin and `noindex` from the build environment

**Files:**
- Modify: `site/src/lib/site.ts:1-6`
- Create: `site/src/lib/headers.ts`
- Create: `site/src/integrations/headers-file.ts`
- Modify: `site/astro.config.ts`
- Modify: `site/src/layouts/Base.astro` (head)
- Test: `site/tests/site-env.test.ts`

**Interfaces:**
- Produces: `siteUrl(env): string`, `isNoindexBuild(env = process.env): boolean`, `renderHeaders(noindex: boolean): string`, integration `headersFile()`.

- [ ] **Step 1: Write the failing tests**

```ts
// site/tests/site-env.test.ts
import { describe, expect, it } from 'vitest';
import { renderHeaders } from '../src/lib/headers.ts';
import { isNoindexBuild, siteUrl } from '../src/lib/site.ts';

describe('siteUrl', () => {
  it('defaults to the club domain', () => {
    expect(siteUrl({})).toBe('https://www.tvbiefang1912.de');
    expect(siteUrl({ SITE_URL: '  ' })).toBe('https://www.tvbiefang1912.de');
  });
  it('takes the origin of SITE_URL', () => {
    expect(siteUrl({ SITE_URL: 'https://draft-erika.tvb-site.pages.dev/' })).toBe(
      'https://draft-erika.tvb-site.pages.dev',
    );
  });
  it('refuses anything but an https URL', () => {
    expect(() => siteUrl({ SITE_URL: 'http://tvb-site.pages.dev' })).toThrow('https://');
    expect(() => siteUrl({ SITE_URL: 'kein url' })).toThrow();
  });
});

describe('noindex', () => {
  it('is on only for SITE_NOINDEX=1', () => {
    expect(isNoindexBuild({ SITE_NOINDEX: '1' })).toBe(true);
    expect(isNoindexBuild({ SITE_NOINDEX: '0' })).toBe(false);
    expect(isNoindexBuild({})).toBe(false);
  });
  it('renders a robots header for every path, or nothing', () => {
    expect(renderHeaders(true)).toBe('/*\n  X-Robots-Tag: noindex\n');
    expect(renderHeaders(false)).toBe('');
  });
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run site/tests/site-env.test.ts`
Expected: FAIL (`siteUrl` / `renderHeaders` not exported).

- [ ] **Step 3: Implement**

In `site/src/lib/site.ts` replace the `SITE_URL` line:

```ts
const DEFAULT_SITE_URL = 'https://www.tvbiefang1912.de';

/** Origin of the site: `SITE_URL` of the build (e.g. the Pages address), else the club domain. */
export function siteUrl(env: Record<string, string | undefined>): string {
  const value = env.SITE_URL?.trim();
  if (!value) return DEFAULT_SITE_URL;
  const url = new URL(value);
  if (url.protocol !== 'https:') throw new Error(`SITE_URL muss mit https:// beginnen: ${value}`);
  return url.origin;
}

/** Origin of this build, as in astro.config.ts. */
export const SITE_URL = siteUrl(process.env);

/** Builds that search engines must not index (`SITE_NOINDEX=1`): drafts, and production until go-live. */
export function isNoindexBuild(env: Record<string, string | undefined> = process.env): boolean {
  return env.SITE_NOINDEX === '1';
}
```

`site/src/lib/headers.ts`:

```ts
/** Content of Cloudflare's `_headers` file; empty when the build needs no extra header. */
export function renderHeaders(noindex: boolean): string {
  return noindex ? '/*\n  X-Robots-Tag: noindex\n' : '';
}
```

`site/src/integrations/headers-file.ts`:

```ts
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { AstroIntegration } from 'astro';
import { renderHeaders } from '../lib/headers.ts';
import { isNoindexBuild } from '../lib/site.ts';

/** Writes `_headers` into the build output when the build must not be indexed. */
export function headersFile(): AstroIntegration {
  return {
    name: 'tvb-headers-file',
    hooks: {
      'astro:build:done': async ({ dir }) => {
        const text = renderHeaders(isNoindexBuild());
        if (text) await writeFile(fileURLToPath(new URL('_headers', dir)), text);
      },
    },
  };
}
```

In `site/astro.config.ts` import `headersFile` and append `headersFile()` to `integrations`.

In `site/src/layouts/Base.astro` import `isNoindexBuild` from `../lib/site.ts` next to `documentTitle`, and add after the description meta:

```astro
    {isNoindexBuild() && <meta name="robots" content="noindex" />}
```

- [ ] **Step 4: Run tests and check a build**

Run: `npx vitest run site/tests/site-env.test.ts` → PASS.
Run: `cd site && SITE_NOINDEX=1 SITE_URL=https://tvb-site.pages.dev SITE_OUT_DIR=/tmp/tvb-noindex npx astro build && grep -c 'name="robots"' /tmp/tvb-noindex/index.html && cat /tmp/tvb-noindex/_headers && rm -rf /tmp/tvb-noindex`
Expected: `1`, then the two header lines.
Run: `npm test && npm run typecheck && npm run lint` → all green.

- [ ] **Step 5: Commit**

```bash
npm run format
git add site/src/lib/site.ts site/src/lib/headers.ts site/src/integrations/headers-file.ts site/astro.config.ts site/src/layouts/Base.astro site/tests/site-env.test.ts
git commit -m "feat(site): read the site origin and noindex from the build environment"
```

---

### Task 2: Pages branch and address of a content ref (`@tvb/schema`)

**Files:**
- Create: `schema/src/pages.ts`
- Create: `schema/src/cli/pages-target.ts`
- Modify: `schema/src/index.ts` (add `export * from './pages.ts';`)
- Test: `schema/tests/pages.test.ts`

**Interfaces:**
- Produces:
  - `PAGES_BRANCH_MAX = 28`
  - `pagesBranch(ref: string): string | undefined`
  - `pagesUrl(host: string, branch: string): string`
  - `pagesTarget(input: { ref: string; host: string; productionNoindex: boolean }): PagesTarget | undefined` with `interface PagesTarget { branch: string; siteUrl: string; preview: boolean; noindex: boolean }`
  - CLI `node schema/src/cli/pages-target.ts <ref> <host> <productionNoindex 0|1>` printing `branch=…`, `site_url=…`, `preview=0|1`, `noindex=0|1`, one per line (for `$GITHUB_OUTPUT`); exit 1 with a message on stderr for any other ref.

- [ ] **Step 1: Write the failing tests**

```ts
// schema/tests/pages.test.ts
import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { pagesBranch, pagesTarget, pagesUrl } from '../src/pages.ts';

const run = promisify(execFile);
const CLI = resolve(import.meta.dirname, '../src/cli/pages-target.ts');

describe('pagesBranch', () => {
  it('maps main and draft branches', () => {
    expect(pagesBranch('main')).toBe('main');
    expect(pagesBranch('draft/erika-muster')).toBe('draft-erika-muster');
  });
  it('cuts long names to 28 characters without a trailing dash', () => {
    const branch = pagesBranch('draft/maximilian-mustermann-von-biefang');
    expect(branch).toBe('draft-maximilian-mustermann');
    expect(branch?.length).toBeLessThanOrEqual(28);
  });
  it('refuses other refs', () => {
    for (const ref of ['feature/x', 'draft/', 'draft/Erika', 'draft/a/b', 'mainline']) {
      expect(pagesBranch(ref), ref).toBeUndefined();
    }
  });
});

describe('pagesUrl and pagesTarget', () => {
  it('builds production and preview addresses', () => {
    expect(pagesUrl('tvb-site.pages.dev', 'main')).toBe('https://tvb-site.pages.dev');
    expect(pagesUrl('tvb-site.pages.dev', 'draft-erika')).toBe(
      'https://draft-erika.tvb-site.pages.dev',
    );
  });
  it('marks drafts as preview and noindex, production as configured', () => {
    expect(
      pagesTarget({ ref: 'draft/erika', host: 'tvb-site.pages.dev', productionNoindex: false }),
    ).toEqual({
      branch: 'draft-erika',
      siteUrl: 'https://draft-erika.tvb-site.pages.dev',
      preview: true,
      noindex: true,
    });
    expect(
      pagesTarget({ ref: 'main', host: 'tvb-site.pages.dev', productionNoindex: true }),
    ).toEqual({ branch: 'main', siteUrl: 'https://tvb-site.pages.dev', preview: false, noindex: true });
    expect(pagesTarget({ ref: 'main', host: 'tvb-site.pages.dev', productionNoindex: false })?.noindex).toBe(false);
    expect(pagesTarget({ ref: 'feature/x', host: 'tvb-site.pages.dev', productionNoindex: false })).toBeUndefined();
  });
});

describe('pages-target CLI', () => {
  it('prints GitHub output lines', async () => {
    const { stdout } = await run('node', [CLI, 'draft/erika', 'tvb-site.pages.dev', '1']);
    expect(stdout).toBe(
      'branch=draft-erika\nsite_url=https://draft-erika.tvb-site.pages.dev\npreview=1\nnoindex=1\n',
    );
  });
  it('fails for a ref that is not deployed', async () => {
    await expect(run('node', [CLI, 'feature/x', 'tvb-site.pages.dev', '0'])).rejects.toThrow(
      'feature/x',
    );
  });
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run schema/tests/pages.test.ts`
Expected: FAIL (module `../src/pages.ts` not found).

- [ ] **Step 3: Implement**

`schema/src/pages.ts`:

```ts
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
```

`schema/src/cli/pages-target.ts`:

```ts
import { pagesTarget } from '../pages.ts';

const [ref = '', host = '', productionNoindex = '0'] = process.argv.slice(2);
const target = pagesTarget({ ref, host, productionNoindex: productionNoindex === '1' });

if (!target || !host) {
  console.error(`Kein Deploy-Ziel für ${ref || '(leer)'}: nur main und draft/<name> werden gebaut.`);
  process.exitCode = 1;
} else {
  const flag = (value: boolean) => (value ? '1' : '0');
  process.stdout.write(
    `branch=${target.branch}\nsite_url=${target.siteUrl}\npreview=${flag(target.preview)}\nnoindex=${flag(target.noindex)}\n`,
  );
}
```

Add `export * from './pages.ts';` to `schema/src/index.ts`.

- [ ] **Step 4: Run tests**

Run: `npx vitest run schema/tests/pages.test.ts` → PASS. Then `npm test && npm run typecheck && npm run lint`.

- [ ] **Step 5: Commit**

```bash
npm run format
git add schema/src/pages.ts schema/src/cli/pages-target.ts schema/src/index.ts schema/tests/pages.test.ts
git commit -m "feat(schema): derive the Pages branch and address of a content ref"
```

---

### Task 3: CI workflow for `tvb-site`

**Files:**
- Create: `.github/workflows/ci.yml`
- Create: `deploy/tests/workflows.test.ts`
- Modify: `vitest.config.ts` (add `'deploy/tests/**/*.test.ts'` to `include`)

**Interfaces:**
- Produces: helper `loadWorkflow(path: string): Workflow` inside `deploy/tests/workflows.test.ts` (Task 4 appends its own tests to the same file and reuses it).

- [ ] **Step 1: Write the failing test**

```ts
// deploy/tests/workflows.test.ts
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const ROOT = resolve(import.meta.dirname, '../..');

interface Step {
  name?: string;
  uses?: string;
  run?: string;
  with?: Record<string, unknown>;
  env?: Record<string, string>;
  'working-directory'?: string;
}
interface Job {
  'runs-on': string;
  needs?: string | string[];
  steps: Step[];
}
interface Workflow {
  on: Record<string, unknown>;
  permissions: Record<string, string>;
  jobs: Record<string, Job>;
}

export function loadWorkflow(path: string): Workflow {
  return parse(readFileSync(resolve(ROOT, path), 'utf8')) as Workflow;
}

const runs = (job: Job) => job.steps.flatMap((step) => (step.run ? [step.run] : []));

describe('tvb-site CI', () => {
  const ci = loadWorkflow('.github/workflows/ci.yml');

  it('runs on pull requests and on pushes to main, read-only', () => {
    expect(Object.keys(ci.on).toSorted()).toEqual(['pull_request', 'push']);
    expect(ci.on.push).toEqual({ branches: ['main'] });
    expect(ci.permissions).toEqual({ contents: 'read' });
  });

  it('checks format, lint, types, unit tests and the build', () => {
    const commands = runs(ci.jobs.check!);
    for (const command of [
      'npm ci --ignore-scripts',
      'npm run format:check',
      'npm run lint',
      'npm run typecheck',
      'npm test',
      'npm run build',
    ]) {
      expect(commands).toContain(command);
    }
  });

  it('runs the e2e suite with Chromium after the checks', () => {
    const e2e = ci.jobs.e2e!;
    expect(e2e.needs).toBe('check');
    expect(runs(e2e)).toEqual(
      expect.arrayContaining([
        'npm ci --ignore-scripts',
        'npx playwright install --with-deps chromium',
        'npm run e2e',
      ]),
    );
  });

  it('takes the Node version from .nvmrc', () => {
    for (const job of Object.values(ci.jobs)) {
      const setup = job.steps.find((step) => step.uses?.startsWith('actions/setup-node@'));
      expect(setup?.with?.['node-version-file']).toBe('.nvmrc');
    }
  });
});
```

- [ ] **Step 2: Add the include and run the test to see it fail**

In `vitest.config.ts` add `'deploy/tests/**/*.test.ts',` to `include`.
Run: `npx vitest run deploy/tests/workflows.test.ts`
Expected: FAIL (`ENOENT … .github/workflows/ci.yml`).

- [ ] **Step 3: Write the workflow**

```yaml
# .github/workflows/ci.yml
name: ci

on:
  pull_request:
  push:
    branches: [main]

permissions:
  contents: read

concurrency:
  group: ci-${{ github.ref }}
  cancel-in-progress: true

jobs:
  check:
    runs-on: ubuntu-latest
    timeout-minutes: 15
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version-file: .nvmrc
          cache: npm
      - run: npm ci --ignore-scripts
      - run: npm run format:check
      - run: npm run lint
      - run: npm run typecheck
      - run: npm test
      - run: npm run build

  e2e:
    needs: check
    runs-on: ubuntu-latest
    timeout-minutes: 30
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version-file: .nvmrc
          cache: npm
      - run: npm ci --ignore-scripts
      - run: npx playwright install --with-deps chromium
        working-directory: site
      - run: npm run e2e
```

Note: the e2e config builds four sites one after another; 30 minutes leaves room for the measured ~10 minutes.

- [ ] **Step 4: Run tests**

Run: `npx vitest run deploy/tests/workflows.test.ts` → PASS. Then `npm test && npm run typecheck && npm run lint`.

- [ ] **Step 5: Commit**

```bash
npm run format
git add .github/workflows/ci.yml deploy/tests/workflows.test.ts vitest.config.ts
git commit -m "ci: check, test, build and run e2e on GitHub Actions"
```

---

### Task 4: `tvb-content` template: build, nightly and mirror workflows, seed script

**Files:**
- Create: `deploy/content-repo/.github/workflows/build.yml`
- Create: `deploy/content-repo/.github/workflows/mirror.yml`
- Create: `deploy/content-repo/README.md`
- Create: `deploy/seed-content-repo.ts`
- Modify: `deploy/tests/workflows.test.ts` (append)
- Create: `deploy/tests/seed-content-repo.test.ts`
- Modify: `package.json` (script `"seed:content": "node deploy/seed-content-repo.ts"`)

**Interfaces:**
- Consumes: CLI `schema/src/cli/pages-target.ts` (Task 2), `npm run validate -- <dir>` (exists), `SITE_URL`/`SITE_NOINDEX` (Task 1), `loadWorkflow` (Task 3).
- Produces: `seedContentRepo(target: string): Promise<void>` — copies `content-template/` and `deploy/content-repo/` into an empty `target`, `git init -b main`, one commit.

- [ ] **Step 1: Write the failing tests**

Append to `deploy/tests/workflows.test.ts`:

```ts
describe('tvb-content build workflow', () => {
  const build = loadWorkflow('deploy/content-repo/.github/workflows/build.yml');
  const steps = build.jobs.build!.steps;
  const index = (match: (step: Step) => boolean) => steps.findIndex(match);

  it('builds main and drafts on push, nightly and on demand, read-only', () => {
    expect(build.on.push).toEqual({ branches: ['main', 'draft/**'] });
    expect(build.on.schedule).toEqual([{ cron: '15 23 * * *' }, { cron: '15 0 * * *' }]);
    expect(build.on).toHaveProperty('workflow_dispatch');
    expect(build.permissions).toEqual({ contents: 'read' });
  });

  it('checks out the site code from main of SITE_REPOSITORY', () => {
    const site = steps.find((step) => step.with?.path === 'site-repo');
    expect(site?.with).toMatchObject({ repository: '${{ vars.SITE_REPOSITORY }}', ref: 'main' });
  });

  it('validates before it builds and builds before it deploys', () => {
    const target = index((step) => step.run?.includes('pages-target.ts') === true);
    const validate = index((step) => step.run?.startsWith('npm run validate') === true);
    const buildStep = index((step) => step.run === 'npm run build');
    const deploy = index((step) => step.uses?.startsWith('cloudflare/wrangler-action@') === true);
    expect(target).toBeGreaterThan(-1);
    expect(validate).toBeGreaterThan(target);
    expect(buildStep).toBeGreaterThan(validate);
    expect(deploy).toBeGreaterThan(buildStep);
  });

  it('passes the target to the build and the deploy', () => {
    const buildStep = steps.find((step) => step.run === 'npm run build');
    expect(buildStep?.env).toMatchObject({
      SITE_URL: '${{ steps.target.outputs.site_url }}',
      SITE_PREVIEW: '${{ steps.target.outputs.preview }}',
      SITE_NOINDEX: '${{ steps.target.outputs.noindex }}',
    });
    const deploy = steps.find((step) => step.uses?.startsWith('cloudflare/wrangler-action@'));
    expect(String(deploy?.with?.command)).toContain('--branch=${{ steps.target.outputs.branch }}');
    expect(deploy?.with?.apiToken).toBe('${{ secrets.CLOUDFLARE_API_TOKEN }}');
  });
});

describe('tvb-content mirror workflow', () => {
  const mirror = loadWorkflow('deploy/content-repo/.github/workflows/mirror.yml');

  it('runs nightly and on demand, read-only, with the mirror URL as a secret', () => {
    expect(mirror.on.schedule).toEqual([{ cron: '45 2 * * *' }]);
    expect(mirror.on).toHaveProperty('workflow_dispatch');
    expect(mirror.permissions).toEqual({ contents: 'read' });
    const push = mirror.jobs.mirror!.steps.find((step) => step.run?.includes('git push'));
    expect(push?.env).toEqual({ MIRROR_URL: '${{ secrets.MIRROR_URL }}' });
    expect(push?.run).toContain('refs/remotes/origin/*:refs/heads/*');
  });
});
```

`deploy/tests/seed-content-repo.test.ts`:

```ts
import { execFile } from 'node:child_process';
import { access, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { seedContentRepo } from '../seed-content-repo.ts';

const run = promisify(execFile);
const exists = (path: string) =>
  access(path).then(
    () => true,
    () => false,
  );

describe('seedContentRepo', () => {
  it('creates a valid content repo with the workflows on main', async () => {
    const target = join(await mkdtemp(join(tmpdir(), 'tvb-seed-')), 'tvb-content');
    await seedContentRepo(target);
    expect(await exists(join(target, 'pages/impressum.md'))).toBe(true);
    expect(await exists(join(target, '.github/workflows/build.yml'))).toBe(true);
    const { stdout: branch } = await run('git', ['branch', '--show-current'], { cwd: target });
    expect(branch.trim()).toBe('main');
    const { stdout: status } = await run('git', ['status', '--porcelain'], { cwd: target });
    expect(status).toBe('');
    const { stdout } = await run('node', ['schema/src/cli/validate.ts', target], {
      cwd: join(import.meta.dirname, '../..'),
    });
    expect(stdout).toContain('OK:');
  });

  it('refuses a target that is not empty', async () => {
    const target = await mkdtemp(join(tmpdir(), 'tvb-seed-'));
    await writeFile(join(target, 'x'), 'x');
    await expect(seedContentRepo(target)).rejects.toThrow('nicht leer');
  });
});
```

The validator already accepts `README.md` and `.github` at the content root (`ALLOWED_ROOT_ENTRIES` in `schema/src/registry.ts`); unknown entries stay refused.

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run deploy/tests`
Expected: FAIL (`ENOENT … build.yml`, module `../seed-content-repo.ts` not found).

- [ ] **Step 3: Write the workflows**

`deploy/content-repo/.github/workflows/build.yml`:

```yaml
name: build

on:
  push:
    branches: [main, 'draft/**']
  schedule:
    # After midnight in Berlin in winter (23:15 UTC = 00:15 CET) and summer (00:15 UTC = 02:15 CEST).
    - cron: '15 23 * * *'
    - cron: '15 0 * * *'
  workflow_dispatch:

permissions:
  contents: read

concurrency:
  group: build-${{ github.ref }}
  cancel-in-progress: true

jobs:
  build:
    runs-on: ubuntu-latest
    timeout-minutes: 20
    steps:
      - uses: actions/checkout@v4
        with:
          path: content
      - uses: actions/checkout@v4
        with:
          repository: ${{ vars.SITE_REPOSITORY }}
          ref: main
          path: site-repo
      - uses: actions/setup-node@v4
        with:
          node-version-file: site-repo/.nvmrc
          cache: npm
          cache-dependency-path: site-repo/package-lock.json
      - run: npm ci --ignore-scripts
        working-directory: site-repo
      - id: target
        run: node site-repo/schema/src/cli/pages-target.ts "$GITHUB_REF_NAME" "${{ vars.PAGES_HOST }}" "${{ vars.SITE_NOINDEX }}" >> "$GITHUB_OUTPUT"
      - run: npm run validate -- "$GITHUB_WORKSPACE/content"
        working-directory: site-repo
      - run: npm run build
        working-directory: site-repo
        env:
          CONTENT_DIR: ${{ github.workspace }}/content
          SITE_URL: ${{ steps.target.outputs.site_url }}
          SITE_PREVIEW: ${{ steps.target.outputs.preview }}
          SITE_NOINDEX: ${{ steps.target.outputs.noindex }}
      - uses: cloudflare/wrangler-action@v3
        with:
          apiToken: ${{ secrets.CLOUDFLARE_API_TOKEN }}
          accountId: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
          workingDirectory: site-repo/site
          command: pages deploy dist --project-name=${{ vars.PAGES_PROJECT }} --branch=${{ steps.target.outputs.branch }} --commit-hash=${{ github.sha }}
```

`deploy/content-repo/.github/workflows/mirror.yml`:

```yaml
name: mirror

on:
  schedule:
    - cron: '45 2 * * *'
  workflow_dispatch:

permissions:
  contents: read

jobs:
  mirror:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - run: git fetch --prune origin '+refs/heads/*:refs/remotes/origin/*'
      - run: git push --force --prune "$MIRROR_URL" 'refs/remotes/origin/*:refs/heads/*'
        env:
          MIRROR_URL: ${{ secrets.MIRROR_URL }}
```

`deploy/content-repo/README.md` (German, for maintainers):

```markdown
# tvb-content

Inhalte der Website des TV Biefang 1912 e.V. Bearbeitet wird über Claude (MCP-Server), nicht von Hand.

- `main` ist die Live-Seite, `draft/<name>` die Entwürfe.
- `.github/workflows/build.yml` prüft und baut jeden Stand mit dem Code von `tvb-site` (main) und lädt ihn zu Cloudflare Pages hoch.
- `.github/workflows/mirror.yml` spiegelt das Repo jede Nacht auf einen zweiten Server.
- Einrichtung und Zugänge: `docs/runbooks/hosting-setup.md` in `tvb-site`.
```

- [ ] **Step 4: Write the seed script**

`deploy/seed-content-repo.ts`:

```ts
import { execFile } from 'node:child_process';
import { cp, mkdir, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const ROOT = resolve(import.meta.dirname, '..');

/** Creates `target` as a new content repo: the template content plus the workflows, one commit on main. */
export async function seedContentRepo(target: string): Promise<void> {
  await mkdir(target, { recursive: true });
  if ((await readdir(target)).length > 0) throw new Error(`Zielordner ist nicht leer: ${target}`);
  await cp(resolve(ROOT, 'content-template'), target, { recursive: true });
  await cp(resolve(ROOT, 'deploy/content-repo'), target, { recursive: true });
  const git = (args: string[]) => run('git', args, { cwd: target });
  await git(['init', '-q', '-b', 'main']);
  await git(['add', '-A']);
  await git([
    '-c',
    'commit.gpgsign=false',
    'commit',
    '-q',
    '-m',
    'Inhalte aus der Vorlage',
    '--author',
    'Vorlage <vorlage@localhost>',
  ]);
}

if (import.meta.main) {
  const target = process.argv[2];
  if (!target) {
    console.error('Aufruf: npm run seed:content -- <zielordner>');
    process.exitCode = 1;
  } else {
    await seedContentRepo(resolve(target));
    console.log(`Inhalts-Repo angelegt: ${resolve(target)}`);
  }
}
```

The commit needs a committer identity; in the test environment set it through the environment if `git commit` fails with "Please tell me who you are": pass `env: { ...process.env, GIT_COMMITTER_NAME: 'TVB Seed', GIT_COMMITTER_EMAIL: 'seed@localhost' }` to `run`.

Add `"seed:content": "node deploy/seed-content-repo.ts"` to the root `package.json` scripts.

- [ ] **Step 5: Run tests**

Run: `npx vitest run deploy/tests` → PASS. Then `npm test && npm run typecheck && npm run lint`.
`npm run typecheck` does not cover `deploy/` yet: add `deploy/tsconfig.json` (copy `poc/tsconfig.json`, set `"include": ["**/*.ts"]`) and append `&& tsc -p deploy/tsconfig.json` to the root `typecheck` script.

- [ ] **Step 6: Commit**

```bash
npm run format
git add deploy package.json schema
git commit -m "feat(deploy): add the content repo template with build, nightly and mirror workflows"
```

---

### Task 5: PoC pushes to `tvb-content` and links to the Pages addresses

**Files:**
- Modify: `mcp/src/config.ts`
- Modify: `mcp/src/content-repo.ts`
- Modify: `mcp/src/server.ts:10`
- Modify: `mcp/src/tools/draft.ts` (`getPreview`)
- Test: `mcp/tests/config.test.ts` (append), `mcp/tests/content-remote.test.ts` (new)

**Interfaces:**
- Consumes: `pagesBranch`, `pagesUrl` from `@tvb/schema` (Task 2).
- Produces:
  - `Config.contentRemote?: string`
  - `new ContentRepo(pocDir, editor, { remote?: string })`
  - `ContentRepo.syncError: string | undefined` — message of the last failed draft push, cleared by the next successful push.
  - Env: `TVB_CONTENT_REMOTE` (git URL), `TVB_PAGES_HOST` (e.g. `tvb-site.pages.dev`).

- [ ] **Step 1: Write the failing tests**

Append to `mcp/tests/config.test.ts`:

```ts
describe('loadConfig with Pages', () => {
  it('links to the Pages production and the editor preview', () => {
    const config = loadConfig({
      TVB_EDITOR: 'Erika Muster <e@example.org>',
      TVB_PAGES_HOST: 'tvb-site.pages.dev',
      TVB_CONTENT_REMOTE: 'git@github.com:example/tvb-content.git',
    });
    expect(config.liveUrl).toBe('https://tvb-site.pages.dev/');
    expect(config.previewUrl).toBe('https://draft-erika-muster.tvb-site.pages.dev/');
    expect(config.contentRemote).toBe('git@github.com:example/tvb-content.git');
    expect(config.uploadUrl).toBe('http://127.0.0.1:4412/u/');
  });
  it('keeps the local addresses without TVB_PAGES_HOST', () => {
    const config = loadConfig({ TVB_EDITOR: 'Erika <e@example.org>' });
    expect(config.liveUrl).toBe('http://127.0.0.1:4410/');
    expect(config.contentRemote).toBeUndefined();
  });
});
```

`mcp/tests/content-remote.test.ts`:

```ts
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ContentRepo } from '../src/content-repo.ts';
import { git } from '../src/git.ts';
import { getPreview, publishDraft } from '../src/tools/draft.ts';
import { saveNews } from '../src/tools/save-news.ts';
import { statusFile } from '../src/status.ts';
import { createTestPoc, editor } from './helpers.ts';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { resultText } from '../src/result.ts';

async function withRemote() {
  const poc = await createTestPoc();
  const remote = join(await mkdtemp(join(tmpdir(), 'tvb-remote-')), 'tvb-content.git');
  await git(poc.contentDir, ['init', '-q', '--bare', remote]);
  await git(poc.contentDir, ['push', '-q', remote, 'main']);
  const repo = new ContentRepo(poc.pocDir, editor, { remote });
  const config = { ...poc.config, contentRemote: remote };
  return { ...poc, remote, repo, ctx: { config, repo } };
}

const remoteHead = (remote: string, ref: string) =>
  git(remote, ['rev-parse', '--verify', '-q', `refs/heads/${ref}`]).catch(() => '');

async function greenBuild(pocDir: string, commit: string) {
  const path = statusFile(pocDir, 'draft/erika-muster');
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify({ updatedAt: new Date().toISOString(), commit, state: 'ok' }));
}

describe('ContentRepo with a remote', () => {
  it('pushes every draft commit to draft/<slug>', async () => {
    const { ctx, remote, repo } = await withRemote();
    await saveNews(ctx, { title: 'Neu', date: '2026-12-01', text: 'Text' });
    expect(await remoteHead(remote, 'draft/erika-muster')).toBe(await repo.head());
    expect(repo.syncError).toBeUndefined();
  });

  it('force-pushes the reset draft after discard', async () => {
    const { ctx, remote, repo } = await withRemote();
    await saveNews(ctx, { title: 'Neu', date: '2026-12-01', text: 'Text' });
    await repo.discard();
    expect(await remoteHead(remote, 'draft/erika-muster')).toBe(await remoteHead(remote, 'main'));
  });

  it('publishes to the remote main before moving the local main', async () => {
    const { ctx, remote, repo, pocDir, contentDir } = await withRemote();
    await saveNews(ctx, { title: 'Neu', date: '2026-12-01', text: 'Text' });
    await greenBuild(pocDir, await repo.head());
    expect(resultText(await publishDraft(ctx))).toContain('Veröffentlicht');
    const head = await repo.head();
    expect(await remoteHead(remote, 'main')).toBe(head);
    expect(await git(contentDir, ['rev-parse', 'main'])).toBe(head);
  });

  it('keeps live untouched when the remote refuses the publish', async () => {
    const { ctx, remote, repo, pocDir, contentDir } = await withRemote();
    const before = await git(contentDir, ['rev-parse', 'main']);
    // Someone else moved the remote main: the push is no fast-forward any more.
    const other = await mkdtemp(join(tmpdir(), 'tvb-other-'));
    await git(other, ['clone', '-q', remote, 'c']);
    await git(join(other, 'c'), ['commit', '-q', '--allow-empty', '-m', 'fremd', '--author', 'X <x@localhost>']);
    await git(join(other, 'c'), ['push', '-q', 'origin', 'main']);
    await saveNews(ctx, { title: 'Neu', date: '2026-12-01', text: 'Text' });
    await greenBuild(pocDir, await repo.head());
    const result = await publishDraft(ctx);
    expect(result.isError).toBe(true);
    expect(resultText(result)).toContain('GitHub');
    expect(await git(contentDir, ['rev-parse', 'main'])).toBe(before);
  });

  it('remembers a failed draft push and reports it in get_preview', async () => {
    const poc = await createTestPoc();
    const repo = new ContentRepo(poc.pocDir, editor, { remote: '/nonexistent/tvb-content.git' });
    const ctx = { config: { ...poc.config, contentRemote: '/nonexistent/tvb-content.git' }, repo };
    const saved = await saveNews(ctx, { title: 'Neu', date: '2026-12-01', text: 'Text' });
    expect(saved.isError).toBeUndefined();
    expect(repo.syncError).toBeDefined();
    expect(resultText(await getPreview(ctx))).toContain('Online-Vorschau ist nicht aktuell');
  });
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run mcp/tests/config.test.ts mcp/tests/content-remote.test.ts`
Expected: FAIL (`contentRemote` undefined, `ContentRepo` takes no options).

- [ ] **Step 3: Implement the config**

In `mcp/src/config.ts`:

```ts
import { pagesBranch, pagesUrl } from '@tvb/schema';
```

Add `contentRemote?: string;` to `Config`, and replace the URL lines of `loadConfig`:

```ts
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const repoRoot = resolve(import.meta.dirname, '../..');
  const editor = parseEditor(env.TVB_EDITOR);
  const host = env.TVB_PAGES_HOST?.trim();
  const draftBranch = pagesBranch(`draft/${editor.slug}`);
  return {
    editor,
    pocDir: resolve(env.TVB_POC_DIR ?? resolve(repoRoot, '.poc')),
    previewUrl:
      host && draftBranch ? `${pagesUrl(host, draftBranch)}/` : 'http://127.0.0.1:4411/',
    liveUrl: host ? `${pagesUrl(host, 'main')}/` : 'http://127.0.0.1:4410/',
    uploadUrl: 'http://127.0.0.1:4412/u/',
    ...(env.TVB_CONTENT_REMOTE?.trim() ? { contentRemote: env.TVB_CONTENT_REMOTE.trim() } : {}),
  };
}
```

If `@tvb/schema` is not yet a dependency of `mcp/package.json`, it already is (other modules import it); verify with `grep '@tvb/schema' mcp/package.json`.

- [ ] **Step 4: Implement the pushes**

In `mcp/src/content-repo.ts`:

```ts
  private readonly remote: string | undefined;
  /** Message of the last failed draft push; the next successful push clears it. */
  syncError: string | undefined;

  constructor(pocDir: string, editor: Editor, options: { remote?: string } = {}) {
    this.editor = editor;
    this.contentDir = join(pocDir, 'content');
    this.draftDir = join(pocDir, 'drafts', editor.slug);
    this.branch = `draft/${editor.slug}`;
    this.remote = options.remote;
  }

  /** Pushes the draft branch to the remote; a failure is remembered, the next push catches up (force). */
  private async pushDraft(): Promise<void> {
    if (!this.remote) return;
    try {
      await git(this.contentDir, ['push', '-q', '--force', this.remote, `${this.branch}:refs/heads/${this.branch}`]);
      this.syncError = undefined;
    } catch (error) {
      this.syncError = error instanceof Error ? error.message : String(error);
      process.stderr.write(`Push von ${this.branch} fehlgeschlagen: ${this.syncError}\n`);
    }
  }
```

Call `await this.pushDraft();` at the end of `commit` (before `return this.head()`, only when a commit was made) and at the end of `discard`.

In `publish`, after the `merge-base` check and before the local `merge --ff-only`:

```ts
    if (this.remote) {
      try {
        await git(this.contentDir, ['push', '-q', this.remote, `${head}:refs/heads/main`]);
      } catch {
        throw new PublishError(
          'Die Live-Seite auf GitHub hat sich geändert oder ist nicht erreichbar. Nichts wurde veröffentlicht; bitte später erneut versuchen.',
        );
      }
    }
```

In `mcp/src/server.ts` construct the repo with the remote:

```ts
  const repo = new ContentRepo(config.pocDir, config.editor, { remote: config.contentRemote });
```

In `mcp/src/tools/draft.ts` `getPreview`, append to the returned text when `ctx.repo.syncError` is set:

```ts
  const sync = ctx.repo.syncError
    ? '\n\nHinweis: Die Online-Vorschau ist nicht aktuell, die Übertragung zu GitHub ist fehlgeschlagen. Sie wird bei der nächsten Änderung nachgeholt.'
    : '';
```

and include `${sync}` in both `ok(...)` returns of `getPreview` that have a draft.

- [ ] **Step 5: Run tests**

Run: `npx vitest run mcp/tests` → PASS. Then `npm test && npm run typecheck && npm run lint`.

- [ ] **Step 6: Commit**

```bash
npm run format
git add mcp/src/config.ts mcp/src/content-repo.ts mcp/src/server.ts mcp/src/tools/draft.ts mcp/tests/config.test.ts mcp/tests/content-remote.test.ts
git commit -m "feat(mcp): push drafts and publishes to the content remote and link to Pages"
```

---

### Task 6: Accounts, setup runbook and online check (controller with the user)

This task changes outside systems. The controller does it together with the user and asks before every outward step (repo creation, push, secrets, Cloudflare settings). No subagent.

**Files:**
- Create: `docs/runbooks/hosting-setup.md`
- Modify: `docs/runbooks/poc-demo.md` (section „Online-Vorschau“ with `TVB_CONTENT_REMOTE` and `TVB_PAGES_HOST`)

- [ ] **Step 1: Write the runbook** with these sections, each a numbered list of exact commands or dashboard clicks:
  1. GitHub: `gh repo create <owner>/tvb-site --public --source . --remote github --push`; ruleset on `main` (pull request required, status check `check` and `e2e` required).
  2. Content repo: `npm run seed:content -- ../tvb-content`; `gh repo create <owner>/tvb-content --private --source ../tvb-content --push`.
  3. Cloudflare Pages: `npx wrangler pages project create tvb-site --production-branch main`; note the assigned host (`tvb-site.pages.dev` or with suffix).
  4. API token: Cloudflare dashboard → My Profile → API Tokens → custom token with only „Account · Cloudflare Pages · Edit“.
  5. Secrets and variables in `tvb-content`: `gh secret set CLOUDFLARE_API_TOKEN`, `gh secret set CLOUDFLARE_ACCOUNT_ID`, `gh secret set MIRROR_URL`; `gh variable set SITE_REPOSITORY --body <owner>/tvb-site`, `PAGES_PROJECT`, `PAGES_HOST`, `SITE_NOINDEX --body 1`.
  6. Access on previews: Pages project → Settings → General → „Enable access policy“ for preview deployments; edit the generated Access application: policy „Include · Emails“ with the editor list, login method „One-time PIN“, session 30 days.
  7. Mirror: Codeberg account, private repo `tvb-content`, access token with repo write; `MIRROR_URL=https://<user>:<token>@codeberg.org/<user>/tvb-content.git`.
  8. PoC online: add `TVB_CONTENT_REMOTE=git@github.com:<owner>/tvb-content.git` and `TVB_PAGES_HOST=<host>` to the MCP server config; push the existing `.poc/content` main once to the remote (`git -C .poc/content push <remote> main`) or re-init the PoC from the seeded repo.
  9. Admin task „Person freischalten/sperren“: the Access policy email list (screenshots added after the setup).

- [ ] **Step 2: Do the setup with the user**, step by step from the runbook, asking before each outward step.

- [ ] **Step 3: Online check**
  - CI on GitHub green for the pull request of this branch.
  - `build` workflow green for `main` of `tvb-content`; `https://<host>/` answers 200 with `noindex` meta and `X-Robots-Tag: noindex` (`curl -sI https://<host>/ | grep -i x-robots-tag`).
  - Through the PoC: `save_news` → `draft/<slug>` on GitHub → preview `https://draft-<slug>.<host>/` asks for the Access login and then shows the post; `publish_draft` → production shows it.
  - `mirror` workflow run by hand → Codeberg shows the branches.

- [ ] **Step 4: Commit the runbooks**

```bash
npm run format
git add docs/runbooks/hosting-setup.md docs/runbooks/poc-demo.md
git commit -m "docs(runbook): describe the hosting setup and the online PoC"
```
