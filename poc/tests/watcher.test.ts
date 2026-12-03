import { describe, expect, it } from 'vitest';
import type { BuildStatus } from '../src/status.ts';
import { berlinDate, createWatcher, type Target } from '../src/watcher.ts';

const live: Target = {
  name: 'live',
  branch: 'main',
  contentDir: '/c',
  outDir: '/d/live',
  preview: false,
};
const preview: Target = {
  name: 'preview-erika',
  branch: 'draft/erika',
  contentDir: '/w',
  outDir: '/d/p',
  preview: true,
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

  it('survives a failing listTargets and builds on the next tick', async () => {
    const builds: string[] = [];
    const logs: string[] = [];
    let calls = 0;
    const watcher = createWatcher({
      listTargets: async () => {
        calls += 1;
        if (calls === 1) throw new Error('Liste kaputt');
        return [live];
      },
      head: async () => 'a1',
      build: async (target) => {
        builds.push(target.name);
        return { ok: true, log: '' };
      },
      writeStatus: async () => {},
      log: (message) => logs.push(message),
    });
    await expect(watcher.tick()).resolves.toBeUndefined();
    expect(logs.join('\n')).toContain('Liste kaputt');
    await watcher.tick();
    expect(builds).toEqual(['live']);
  });

  it('writes a failed status when the build throws', async () => {
    const statuses: [string, BuildStatus][] = [];
    const watcher = createWatcher({
      listTargets: async () => [preview],
      head: async () => 'b1',
      build: async () => {
        throw new Error('Platte voll');
      },
      writeStatus: async (target, status) => {
        statuses.push([target.branch, status]);
      },
    });
    await watcher.tick();
    const states = statuses.map(([, status]) => status);
    expect(states.map((status) => status.state)).toEqual(['building', 'failed']);
    expect(states[1]).toMatchObject({ commit: 'b1', log: 'Platte voll' });
  });

  it('passes the commit it saw to the build', async () => {
    const seenCommits: string[] = [];
    const watcher = createWatcher({
      listTargets: async () => [preview],
      head: async () => 'b1',
      build: async (_target, commit) => {
        seenCommits.push(commit);
        return { ok: true, log: '' };
      },
      writeStatus: async () => {},
    });
    await watcher.tick();
    expect(seenCommits).toEqual(['b1']);
  });

  it('builds a commit again when its final status could not be written', async () => {
    const builds: string[] = [];
    let failNextFinal = true;
    const watcher = createWatcher({
      listTargets: async () => [preview],
      head: async () => 'b1',
      build: async (_target, commit) => {
        builds.push(commit);
        return { ok: true, log: '' };
      },
      writeStatus: async (_target, status) => {
        if (status.state !== 'building' && failNextFinal) {
          failNextFinal = false;
          throw new Error('Platte voll');
        }
      },
    });
    await watcher.tick();
    await watcher.tick();
    await watcher.tick();
    expect(builds).toEqual(['b1', 'b1']);
  });

  it('builds a commit later when its building status could not be written', async () => {
    const builds: string[] = [];
    let failNext = true;
    const watcher = createWatcher({
      listTargets: async () => [preview],
      head: async () => 'b1',
      build: async (_target, commit) => {
        builds.push(commit);
        return { ok: true, log: '' };
      },
      writeStatus: async () => {
        if (failNext) {
          failNext = false;
          throw new Error('Platte voll');
        }
      },
    });
    await watcher.tick();
    expect(builds).toEqual([]);
    await watcher.tick();
    await watcher.tick();
    expect(builds).toEqual(['b1']);
  });

  it('rebuilds every target once when the Berlin date changes', async () => {
    const builds: string[] = [];
    let now = new Date('2026-12-03T22:00:00Z'); // 23:00 in Berlin
    const watcher = createWatcher({
      listTargets: async () => [live, preview],
      head: async (target) => (target.name === 'live' ? 'a1' : 'b1'),
      build: async (target, commit) => {
        builds.push(`${target.name}@${commit}`);
        return { ok: true, log: '' };
      },
      writeStatus: async () => {},
      now: () => now,
    });
    await watcher.tick();
    now = new Date('2026-12-03T22:59:00Z'); // still 3 December in Berlin
    await watcher.tick();
    expect(builds).toEqual(['live@a1', 'preview-erika@b1']);
    now = new Date('2026-12-03T23:00:00Z'); // midnight in Berlin
    await watcher.tick();
    await watcher.tick();
    expect(builds).toEqual(['live@a1', 'preview-erika@b1', 'live@a1', 'preview-erika@b1']);
  });

  it('tries a failing build only once per day', async () => {
    const builds: string[] = [];
    let now = new Date('2026-12-03T12:00:00Z');
    const watcher = createWatcher({
      listTargets: async () => [preview],
      head: async () => 'b1',
      build: async (_target, commit) => {
        builds.push(commit);
        return { ok: false, log: 'Fehler' };
      },
      writeStatus: async () => {},
      now: () => now,
    });
    await watcher.tick();
    await watcher.tick();
    now = new Date('2026-12-04T12:00:00Z');
    await watcher.tick();
    await watcher.tick();
    expect(builds).toEqual(['b1', 'b1']);
  });

  it('builds again when midnight passes during a build', async () => {
    const builds: string[] = [];
    let now = new Date('2026-12-03T22:59:00Z');
    const watcher = createWatcher({
      listTargets: async () => [preview],
      head: async () => 'b1',
      build: async (_target, commit) => {
        builds.push(commit);
        now = new Date('2026-12-03T23:01:00Z');
        return { ok: true, log: '' };
      },
      writeStatus: async () => {},
      now: () => now,
    });
    await watcher.tick();
    await watcher.tick();
    await watcher.tick();
    expect(builds).toEqual(['b1', 'b1']);
  });
});

describe('berlinDate', () => {
  it('gives the calendar day in Berlin, also across daylight saving time', () => {
    expect(berlinDate(new Date('2026-12-03T22:59:59Z'))).toBe('2026-12-03');
    expect(berlinDate(new Date('2026-12-03T23:00:00Z'))).toBe('2026-12-04');
    expect(berlinDate(new Date('2026-07-01T21:59:59Z'))).toBe('2026-07-01');
    expect(berlinDate(new Date('2026-07-01T22:00:00Z'))).toBe('2026-07-02');
  });
});
