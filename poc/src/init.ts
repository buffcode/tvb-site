import { access, cp, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { git } from './git.ts';
import { defaultPocDir, pocPaths, REPO_ROOT } from './paths.ts';

export async function initPoc(
  pocDir: string,
  templateDir: string,
  options: { reset?: boolean } = {},
): Promise<void> {
  if (options.reset) await rm(pocDir, { recursive: true, force: true });
  const { content } = pocPaths(pocDir);
  const exists = await access(join(content, '.git')).then(
    () => true,
    () => false,
  );
  if (exists)
    throw new Error(`${content} gibt es schon. Neu anlegen mit: npm run poc:init -- --reset`);
  await mkdir(pocDir, { recursive: true });
  await cp(templateDir, content, { recursive: true });
  await git(content, ['init', '-q', '-b', 'main']);
  await git(content, ['add', '-A']);
  await git(content, [
    'commit',
    '-q',
    '-m',
    'Vorlage aus content-template',
    '--author',
    'Vorlage <vorlage@localhost>',
  ]);
}

if (import.meta.main) {
  const pocDir = defaultPocDir();
  try {
    await initPoc(pocDir, join(REPO_ROOT, 'content-template'), {
      reset: process.argv.includes('--reset'),
    });
    console.log(`Inhalts-Repo angelegt: ${pocPaths(pocDir).content}`);
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 1;
  }
}
