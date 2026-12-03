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
  const git = (args: string[]) =>
    run('git', args, {
      cwd: target,
      env: {
        ...process.env,
        GIT_COMMITTER_NAME: process.env.GIT_COMMITTER_NAME ?? 'TVB Seed',
        GIT_COMMITTER_EMAIL: process.env.GIT_COMMITTER_EMAIL ?? 'seed@localhost',
      },
    });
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
