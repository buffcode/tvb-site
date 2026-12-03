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

  it('deploys with a pinned action and the wrangler version installed by the site workspace', () => {
    const deploy = steps.find((step) => step.uses?.startsWith('cloudflare/wrangler-action@'));
    expect(deploy?.uses).toMatch(/^cloudflare\/wrangler-action@[0-9a-f]{40}$/);
    const pkg = JSON.parse(readFileSync(resolve(ROOT, 'site/package.json'), 'utf8')) as {
      devDependencies: Record<string, string>;
    };
    const version = pkg.devDependencies.wrangler;
    expect(version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(deploy?.with?.wranglerVersion).toBe(version);
  });
});
