import { describe, expect, it } from 'vitest';
import type { BuildStatus } from '../src/status.ts';
import { createWatcher, type Target } from '../src/watcher.ts';

const live: Target = { name: 'live', branch: 'main', contentDir: '/c', outDir: '/d/live' };
const preview: Target = {
  name: 'preview-erika',
  branch: 'draft/erika',
  contentDir: '/w',
  outDir: '/d/p',
};

function setup(heads: Record<string, string>, ok = true) {
  const builds: string[] = [];
  const statuses: [string, BuildStatus][] = [];
  let active = 0;
  let maxActive = 0;
  const watcher = createWatcher({
    listTargets: async () => [live, preview],
    head: async (target) => heads[target.name] ?? '',
    build: async (target) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      builds.push(`${target.name}@${heads[target.name]}`);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active -= 1;
      return { ok, log: ok ? '' : 'Fehler' };
    },
    writeStatus: async (target, status) => {
      statuses.push([target.branch, status]);
    },
  });
  return { watcher, builds, statuses, maxActive: () => maxActive };
}

describe('watcher', () => {
  it('builds each changed head once, one build at a time', async () => {
    const heads = { live: 'a1', 'preview-erika': 'b1' };
    const { watcher, builds, maxActive } = setup(heads);
    await Promise.all([watcher.tick(), watcher.tick()]);
    await watcher.tick();
    expect(builds).toEqual(['live@a1', 'preview-erika@b1']);
    heads['preview-erika'] = 'b2';
    await watcher.tick();
    expect(builds).toEqual(['live@a1', 'preview-erika@b1', 'preview-erika@b2']);
    expect(maxActive()).toBe(1);
  });

  it('writes building, then ok or failed with the log', async () => {
    const { watcher, statuses } = setup({ live: 'a1', 'preview-erika': 'b1' }, false);
    await watcher.tick();
    const forPreview = statuses
      .filter(([branch]) => branch === 'draft/erika')
      .map(([, status]) => status);
    expect(forPreview.map((status) => status.state)).toEqual(['building', 'failed']);
    expect(forPreview[1]).toMatchObject({ commit: 'b1', log: 'Fehler' });
  });
});
