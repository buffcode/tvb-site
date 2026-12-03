import { access, readdir, stat } from 'node:fs/promises';
import { createServer, type RequestListener } from 'node:http';
import { join } from 'node:path';
import { astroBuild, buildCommit } from './build.ts';
import { git } from './git.ts';
import { defaultPocDir, pocPaths, PORTS, REPO_ROOT } from './paths.ts';
import { buildVersion, createStaticHandler } from './static-server.ts';
import { writeStatus } from './status.ts';
import { createUploadHandler } from './upload-server.ts';
import { createWatcher, type Target } from './watcher.ts';

const pocDir = defaultPocDir();
const paths = pocPaths(pocDir);
try {
  await access(join(paths.content, '.git'));
} catch {
  console.error(`Kein Inhalts-Repo in ${pocDir}. Bitte zuerst "npm run poc:init" ausführen.`);
  process.exit(1);
}

async function listTargets(): Promise<Target[]> {
  const targets: Target[] = [
    { name: 'live', branch: 'main', contentDir: paths.content, outDir: join(paths.dist, 'live') },
  ];
  const slugs = await readdir(paths.drafts).catch(() => [] as string[]);
  for (const slug of slugs.toSorted()) {
    targets.push({
      name: `preview-${slug}`,
      branch: `draft/${slug}`,
      contentDir: join(paths.drafts, slug),
      outDir: join(paths.dist, 'preview', slug),
    });
  }
  return targets;
}

/** The preview port shows the most recently built draft (one editor in the PoC). */
async function latestPreview(): Promise<string | undefined> {
  const dir = join(paths.dist, 'preview');
  const slugs = (await readdir(dir).catch(() => [] as string[])).filter(
    (name) => !name.endsWith('.tmp') && !name.endsWith('.old'),
  );
  const dated = await Promise.all(
    slugs.map(async (slug) => {
      const path = join(dir, slug);
      return { path, time: (await stat(path).catch(() => undefined))?.mtimeMs };
    }),
  );
  return dated
    .filter((entry): entry is { path: string; time: number } => entry.time !== undefined)
    .toSorted((a, b) => b.time - a.time)[0]?.path;
}

/** Changes whenever a new preview build is swapped in, which makes open preview pages reload. */
async function previewVersion(): Promise<string> {
  const path = await latestPreview();
  if (!path) return 'none';
  const info = await stat(path).catch(() => undefined);
  return info ? buildVersion(path, info.mtimeMs) : 'none';
}

async function liveRoot(): Promise<string | undefined> {
  const dir = join(paths.dist, 'live');
  return access(dir).then(
    () => dir,
    () => undefined,
  );
}

const run = astroBuild(REPO_ROOT);
const watcher = createWatcher({
  listTargets,
  head: (target) => git(target.contentDir, ['rev-parse', 'HEAD']),
  build: (target, commit) => buildCommit(run, target, commit),
  writeStatus: (target, status) => writeStatus(pocDir, target.branch, status),
  log: (message) => console.log(message),
});

function listen(handler: RequestListener, port: number, label: string): void {
  createServer(handler).listen(port, '127.0.0.1', () =>
    console.log(`${label}: http://127.0.0.1:${port}/`),
  );
}

listen(
  createStaticHandler(liveRoot, 'Die Live-Seite wird gerade gebaut. Bitte gleich neu laden.'),
  PORTS.live,
  'Live',
);
listen(
  createStaticHandler(latestPreview, 'Noch kein Entwurf. Änderungen über Claude anlegen.', {
    version: previewVersion,
  }),
  PORTS.preview,
  'Vorschau',
);
listen(createUploadHandler(pocDir), PORTS.upload, 'Upload');
watcher.start(1000);
