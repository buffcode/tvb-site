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
