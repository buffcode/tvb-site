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
