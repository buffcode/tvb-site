import { mkdir, mkdtemp, readFile, readdir, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { directorySource, loadContentFromDir } from '../src/node.ts';
import { loadContent, memorySource, SourceUnavailableError } from '../src/index.ts';

const TEMPLATE = resolve(import.meta.dirname, '../../content-template');

async function templateFiles(): Promise<Map<string, string | Uint8Array>> {
  const files = new Map<string, string | Uint8Array>();
  for (const entry of await readdir(TEMPLATE, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = relative(TEMPLATE, join(entry.parentPath, entry.name)).split('\\').join('/');
    files.set(
      path,
      path.startsWith('media/')
        ? await readFile(join(TEMPLATE, path))
        : await readFile(join(TEMPLATE, path), 'utf8'),
    );
  }
  return files;
}

describe('memorySource', () => {
  it('lists folders derived from paths and reads text and sizes', async () => {
    const source = memorySource(
      new Map<string, string | Uint8Array>([
        ['teams/a.yaml', 'name: A\n'],
        ['media/x.webp', new Uint8Array(3)],
      ]),
    );
    expect(await source.list('')).toEqual([
      { name: 'media', kind: 'directory' },
      { name: 'teams', kind: 'directory' },
    ]);
    expect(await source.list('teams')).toEqual([{ name: 'a.yaml', kind: 'file' }]);
    expect(await source.list('news')).toBeUndefined();
    expect(await source.readText('teams/a.yaml')).toBe('name: A\n');
    expect(await source.size('media/x.webp')).toBe(3);
    expect(await source.readText('teams/b.yaml')).toBeUndefined();
  });
});

/** A folder with a file, a subfolder and a symbolic link, as a directory source. */
async function tree() {
  const dir = await mkdtemp(join(tmpdir(), 'tvb-source-'));
  await mkdir(join(dir, 'teams'));
  await writeFile(join(dir, 'teams', 'a.yaml'), 'name: Ä\n');
  await symlink('teams/a.yaml', join(dir, 'link.yaml'));
  return directorySource(dir);
}

describe('directorySource', () => {
  it('lists entries with their kinds and reads text and sizes', async () => {
    const source = await tree();
    expect(
      ((await source.list('')) ?? []).toSorted((a, b) => a.name.localeCompare(b.name)),
    ).toEqual([
      { name: 'link.yaml', kind: 'symlink' },
      { name: 'teams', kind: 'directory' },
    ]);
    expect(await source.list('teams')).toEqual([{ name: 'a.yaml', kind: 'file' }]);
    expect(await source.readText('teams/a.yaml')).toBe('name: Ä\n');
    expect(await source.size('teams/a.yaml')).toBe(9);
  });

  it('answers undefined for missing paths, also below a file', async () => {
    const source = await tree();
    for (const path of ['news', 'teams/b.yaml', 'teams/a.yaml/x', 'teams/a.yaml']) {
      if (path !== 'teams/a.yaml') {
        expect(await source.readText(path)).toBeUndefined();
        expect(await source.size(path)).toBeUndefined();
      }
      expect(await source.list(path)).toBeUndefined();
    }
  });
});

describe('loadContent from a source', () => {
  it('gives the same store for the template from disk and from memory', async () => {
    const fromDisk = await loadContent(directorySource(TEMPLATE));
    const fromMemory = await loadContent(memorySource(await templateFiles()));
    expect(fromDisk.ok).toBe(true);
    expect(fromMemory).toEqual(fromDisk);
    expect(await loadContentFromDir(TEMPLATE)).toEqual(fromDisk);
  });

  it('reports an unknown root entry from memory like from disk', async () => {
    const files = await templateFiles();
    files.set('scripts/run.sh', 'echo');
    const result = await loadContent(memorySource(files));
    expect(result.ok).toBe(false);
    expect(!result.ok && result.issues).toContainEqual({
      file: 'scripts',
      path: '',
      message: 'Unbekannte Datei oder unbekannter Ordner',
    });
  });
});

it('rethrows SourceUnavailableError instead of reporting a content issue', async () => {
  const failing = {
    list: async () => {
      throw new SourceUnavailableError('down');
    },
    size: async () => undefined,
    readText: async () => undefined,
  };
  await expect(loadContent(failing)).rejects.toBeInstanceOf(SourceUnavailableError);
});
