import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { writeTree } from './helpers.ts';

const cli = 'schema/src/cli/validate.ts';

describe('validate command', () => {
  it('exits 0 and counts entries for valid content', async () => {
    const dir = await writeTree({});
    const run = spawnSync(process.execPath, [cli, dir], { encoding: 'utf8' });
    expect(run.status).toBe(0);
    expect(run.stdout).toContain(`OK: 3 Einträge in ${dir}`);
  });

  it('exits 1 and prints issues for invalid content', async () => {
    const dir = await writeTree({ 'scripts/x.js': '' });
    const run = spawnSync(process.execPath, [cli, dir], { encoding: 'utf8' });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('scripts: Unbekannte Datei oder unbekannter Ordner');
  });
});
