import type { BuildResult } from './build.ts';
import type { BuildStatus } from './status.ts';

export interface Target {
  name: string;
  branch: string;
  contentDir: string;
  outDir: string;
}

export interface WatcherDeps {
  listTargets(): Promise<Target[]>;
  head(target: Target): Promise<string>;
  /** Builds exactly `commit`, never the files currently in `target.contentDir`. */
  build(target: Target, commit: string): Promise<BuildResult>;
  writeStatus(target: Target, status: BuildStatus): Promise<void>;
  log?(message: string): void;
}

/** Polls branch heads and builds every changed target, strictly one build at a time. */
export function createWatcher(deps: WatcherDeps) {
  const seen = new Map<string, string>();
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
          if (!commit || seen.get(target.name) === commit) continue;
          await deps.writeStatus(target, {
            commit,
            state: 'building',
            updatedAt: new Date().toISOString(),
          });
          deps.log?.(`Baue ${target.name} (${commit.slice(0, 7)}) …`);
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
            updatedAt: new Date().toISOString(),
          });
          // Only now: a failed status write leaves the commit unseen, so the next tick builds it again.
          seen.set(target.name, commit);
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
