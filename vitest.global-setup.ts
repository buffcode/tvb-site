import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Gives each test run its own temporary directory and removes it afterwards.
 * Tests create their fixtures with `mkdtemp(join(tmpdir(), …))`; `os.tmpdir()` reads TMPDIR,
 * which the test workers inherit, so every fixture lands below this run directory.
 */
export default async function setup(): Promise<() => Promise<void>> {
  const previous = process.env.TMPDIR;
  const runDir = await mkdtemp(join(tmpdir(), 'tvb-test-run-'));
  process.env.TMPDIR = runDir;
  return async () => {
    if (previous === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = previous;
    await rm(runDir, { recursive: true, force: true });
  };
}
