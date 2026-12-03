import type { BuildResult } from './build.ts';
import type { BuildStatus } from './status.ts';

export interface Target {
  name: string;
  branch: string;
  contentDir: string;
  outDir: string;
  /** Draft preview: the build gets `SITE_PREVIEW=1` and shows scheduled posts. */
  preview: boolean;
}

export interface WatcherDeps {
  listTargets(): Promise<Target[]>;
  head(target: Target): Promise<string>;
  /** Builds exactly `commit`, never the files currently in `target.contentDir`. */
  build(target: Target, commit: string): Promise<BuildResult>;
  writeStatus(target: Target, status: BuildStatus): Promise<void>;
  log?(message: string): void;
  /** Clock; the site decides notices and other dated content by the Berlin date of the build. */
  now?(): Date;
}

const berlinFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Berlin',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * Calendar day in Berlin as JJJJ-MM-TT. Twin of `berlinToday` in @tvb/schema, which the site uses
 * (`today()`) to decide what a build shows; poc does not depend on @tvb/schema, so keep both in step.
 */
export const berlinDate = (now: Date): string => berlinFormat.format(now);

/**
 * Polls branch heads and builds every changed target, strictly one build at a time. A target is
 * built again when the Berlin date changes, so dated content (notices) appears and disappears.
 */
export function createWatcher(deps: WatcherDeps) {
  const now = deps.now ?? (() => new Date());
  /** Commit and Berlin date of the last build of each target. */
  const seen = new Map<string, { commit: string; date: string }>();
  let running = false;

  async function tick(): Promise<void> {
    if (running) return;
    running = true;
    try {
      let targets: Target[];
      try {
        targets = await deps.listTargets();
      } catch (error) {
        deps.log?.(`Ziele konnten nicht ermittelt werden: ${String(error)}`);
        return;
      }
      for (const target of targets) {
        try {
          const commit = await deps.head(target);
          if (!commit) continue;
          // Read before the build: a build that runs across midnight is followed by one more.
          const date = berlinDate(now());
          const last = seen.get(target.name);
          if (last?.commit === commit && last.date === date) continue;
          await deps.writeStatus(target, {
            commit,
            state: 'building',
            updatedAt: now().toISOString(),
          });
          const reason = last?.commit === commit ? ', neuer Tag' : '';
          deps.log?.(`Baue ${target.name} (${commit.slice(0, 7)}${reason}) …`);
          let result: BuildResult;
          try {
            result = await deps.build(target, commit);
          } catch (error) {
            result = { ok: false, log: error instanceof Error ? error.message : String(error) };
          }
          await deps.writeStatus(target, {
            commit,
            state: result.ok ? 'ok' : 'failed',
            ...(result.ok ? {} : { log: result.log }),
            updatedAt: now().toISOString(),
          });
          // Only now: a failed status write leaves the commit unseen, so the next tick builds it again.
          // A failed build counts as seen too, so it is tried once per commit and day, not every tick.
          seen.set(target.name, { commit, date });
          deps.log?.(`${target.name}: ${result.ok ? 'fertig' : 'fehlgeschlagen'}`);
        } catch (error) {
          deps.log?.(`${target.name}: ${String(error)}`);
        }
      }
    } finally {
      running = false;
    }
  }

  return {
    tick,
    start(intervalMs = 1000): () => void {
      void tick();
      const timer = setInterval(() => void tick(), intervalMs);
      return () => clearInterval(timer);
    },
  };
}
