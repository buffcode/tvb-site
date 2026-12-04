import { readdirSync, readFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(import.meta.dirname, '../..');
const SRC = join(ROOT, 'mcp/src');
const GIT_ALLOWED = new Set(['local-backend.ts']);
const FS_ALLOWED = new Set([
  'local-backend.ts',
  'snapshot-dir.ts',
  'local-uploads.ts',
  'status.ts',
  'config.ts',
  'main.ts',
  'git.ts',
]);
// `main.ts` reports a fatal start error and exits, `config.ts` and `git.ts` read `process.env`;
// everything else logs through `log()`.
const PROCESS_ALLOWED = new Set(['main.ts', 'config.ts', 'git.ts']);
// Node built-ins of any kind (`node:crypto`, `node:module`, …): the same files as the file system.
const NODE_ALLOWED = new Set(FS_ALLOWED);
const DIRECTORY_SOURCE_ALLOWED = new Set(['snapshot-dir.ts']);

/** Module specifiers a text imports: static and dynamic imports, re-exports and `require`. */
function specifiers(text: string): string[] {
  const found: string[] = [];
  const patterns = [
    /\bfrom\s*(['"])([^'"]+)\1/g,
    /\bimport\s*(['"])([^'"]+)\1/g,
    /\bimport\s*\(\s*(['"`])([^'"`]+)\1/g,
    /\brequire\s*\(\s*(['"`])([^'"`]+)\1/g,
  ];
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) found.push(match[2]!);
  }
  return found;
}

/** Imports `git.ts` of the same package, by any relative path. */
const importsGit = (text: string): boolean =>
  specifiers(text).some((spec) => /^\.{1,2}\/(?:\.\.\/)*(?:[\w-]+\/)*git\.ts$/.test(spec));

/** Reaches the file system or runs processes, with or without the `node:` prefix. */
const touchesFileSystem = (text: string): boolean =>
  specifiers(text).some((spec) => /^(?:node:)?(?:fs|fs\/promises|child_process)$/.test(spec));

/** Imports a Node built-in, with or without the `node:` prefix. */
const importsNodeBuiltin = (text: string): boolean =>
  specifiers(text).some(
    (spec) => spec.startsWith('node:') || builtinModules.includes(spec.split('/')[0]!),
  );

/** Code that must run in a Worker: no Node built-ins and no git, also through its imports. */
const isWorkerCode = (name: string): boolean =>
  name.startsWith('github/') || name === 'github-backend.ts';

/** Worker code that `build-server.ts` does not import: the backend and upload logic it is given. */
const WORKER_ENTRIES = [
  'github-backend.ts',
  'upload-store.ts',
  'uploads.ts',
  'instructions.ts',
  'log.ts',
  'tool-config.ts',
];

/** Uses the Node-only `process` global, which a Worker lacks: `process.`, `process?.`, `= process`. */
const usesProcess = (text: string): boolean =>
  /\bprocess\s*\??\.|=\s*process\b(?!\s*\()/.test(text);

/** Loads modules around the import graph: `require` and `createRequire`. */
const usesRequire = (text: string): boolean => /\b(?:require|createRequire)\s*\(/.test(text);

/** Loads content from a path instead of a snapshot: a string literal or `join(…)` argument. */
const loadsContentFromPath = (text: string): boolean =>
  /\bloadContent\s*\(\s*(?:['"`]|join\s*\()/.test(text);

/** Imports the other package: `poc` from `mcp` or the reverse. */
const importsPackage = (text: string, other: 'mcp' | 'poc'): boolean =>
  specifiers(text).some(
    (spec) =>
      spec === `@tvb/${other}` ||
      spec.startsWith(`@tvb/${other}/`) ||
      new RegExp(`^(?:\\.\\.\\/)+${other}(?:\\/|$)`).test(spec),
  );

/** Specifiers that load code at run time: `import type` and `export type` lines are erased. */
const runtimeSpecifiers = (text: string): string[] =>
  specifiers(
    text
      .split('\n')
      .filter((line) => !/^\s*(?:import|export)\s+type\b/.test(line))
      .join('\n'),
  );

/** What a Worker cannot load: Node built-ins, `git.ts`, the schema's Node entry, or `process`. */
function nodeOnlyReasons(text: string): string[] {
  const reasons = runtimeSpecifiers(text).filter(
    (spec) =>
      spec.startsWith('node:') ||
      builtinModules.includes(spec.split('/')[0]!) ||
      spec === '@tvb/schema/node' ||
      /^\.{1,2}\/(?:\.\.\/)*(?:[\w-]+\/)*git\.ts$/.test(spec),
  );
  return usesProcess(text) ? [...reasons, 'process.'] : reasons;
}

/** Every file reachable from `entry` through relative runtime imports, with what makes it Node-only. */
function nodeOnlyReachable(entry: string): string[] {
  const seen = new Set<string>();
  const offenders: string[] = [];
  const visit = (path: string) => {
    if (seen.has(path)) return;
    seen.add(path);
    const text = readFileSync(path, 'utf8');
    for (const reason of nodeOnlyReasons(text)) offenders.push(`${relative(SRC, path)}: ${reason}`);
    for (const spec of runtimeSpecifiers(text)) {
      if (spec.startsWith('.')) visit(resolve(dirname(path), spec));
    }
  };
  visit(entry);
  return offenders;
}

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.name === 'node_modules'
      ? []
      : entry.isDirectory()
        ? sources(join(dir, entry.name))
        : entry.name.endsWith('.ts')
          ? [join(dir, entry.name)]
          : [],
  );
}

const filesOf = (dir: string) =>
  sources(dir).map((path) => ({
    name: relative(dir, path).split('\\').join('/'),
    text: readFileSync(path, 'utf8'),
  }));

describe('storage boundary matchers', () => {
  it('see every way to import a module', () => {
    expect(
      specifiers(
        [
          `import { readFile } from "node:fs/promises";`,
          `import 'node:fs';`,
          `export { git } from './git.ts';`,
          `const fs = await import('node:fs');`,
          'const cp = await import(`child_process`);',
          `const x = require("fs");`,
        ].join('\n'),
      ),
    ).toEqual(['node:fs/promises', './git.ts', 'node:fs', 'node:fs', 'child_process', 'fs']);
  });

  it.each([
    `import { git } from './git.ts';`,
    `import { git } from "../git.ts";`,
    `const { git } = await import('./git.ts');`,
    `export * from '../../git.ts';`,
  ])('find git: %s', (text) => {
    expect(importsGit(text)).toBe(true);
  });

  it.each([`import { x } from 'node:crypto';`, `import { Buffer } from 'buffer';`])(
    'find a Node built-in: %s',
    (text) => {
      expect(importsNodeBuiltin(text)).toBe(true);
    },
  );

  it('do not take a package for a Node built-in', () => {
    expect(importsNodeBuiltin(`import { z } from 'zod';`)).toBe(false);
    expect(importsNodeBuiltin(`import { x } from '../backend.ts';`)).toBe(false);
  });

  it('do not take another module ending in git for git.ts', () => {
    expect(importsGit(`import { x } from './digit.ts';`)).toBe(false);
  });

  it.each([
    `import { readFile } from 'node:fs/promises';`,
    `import { readFile } from "fs/promises";`,
    `import { existsSync } from 'fs';`,
    `import { execFile } from 'child_process';`,
    `const { readFile } = await import('node:fs/promises');`,
    `const fs = require('fs');`,
  ])('find the file system: %s', (text) => {
    expect(touchesFileSystem(text)).toBe(true);
  });

  it('find the process global', () => {
    expect(usesProcess(`process.stderr.write('x');`)).toBe(true);
    expect(usesProcess(`const { env } = process.env;`)).toBe(true);
    expect(usesProcess(`const env = process?.env;`)).toBe(true);
    expect(usesProcess(`const { env } = process;`)).toBe(true);
    expect(usesProcess(`const p = process`)).toBe(true);
    expect(usesProcess(`await processEntry(x);`)).toBe(false);
    expect(usesProcess(`const done = processed;`)).toBe(false);
    expect(usesProcess(`const result = process(x);`)).toBe(false);
  });

  it('find require and createRequire', () => {
    expect(usesRequire(`const fs = require('fs');`)).toBe(true);
    expect(usesRequire(`const load = createRequire(import.meta.url);`)).toBe(true);
    expect(usesRequire(`// requires a draft`)).toBe(false);
  });

  it.each([
    `await loadContent('/srv/content');`,
    `await loadContent("content");`,
    'await loadContent(`${dir}/content`);',
    `await loadContent(join(pocDir, 'content'));`,
  ])('find content loaded from a path: %s', (text) => {
    expect(loadsContentFromPath(text)).toBe(true);
  });

  it('accept content loaded from a snapshot', () => {
    expect(loadsContentFromPath(`await loadContent(overlaySnapshot(base, writes, []));`)).toBe(
      false,
    );
  });

  it('ignore type-only imports, which are erased', () => {
    expect(runtimeSpecifiers(`import type { Config } from './config.ts';`)).toEqual([]);
    expect(runtimeSpecifiers(`import { type Config, load } from './config.ts';`)).toEqual([
      './config.ts',
    ]);
  });

  it('name what only Node can load', () => {
    expect(nodeOnlyReasons(`import { join } from 'node:path';`)).toEqual(['node:path']);
    expect(nodeOnlyReasons(`import { directorySource } from '@tvb/schema/node';`)).toEqual([
      '@tvb/schema/node',
    ]);
    expect(nodeOnlyReasons(`import { git } from '../git.ts';`)).toEqual(['../git.ts']);
    expect(nodeOnlyReasons(`const home = process.env.HOME;`)).toEqual(['process.']);
    expect(nodeOnlyReasons(`import { Buffer } from 'buffer';`)).toEqual(['buffer']);
    expect(nodeOnlyReasons(`import { z } from 'zod';`)).toEqual([]);
  });

  it('find imports between mcp and poc', () => {
    expect(importsPackage(`import { x } from '../../poc/src/git.ts';`, 'poc')).toBe(true);
    expect(importsPackage(`import { x } from "@tvb/poc";`, 'poc')).toBe(true);
    expect(importsPackage(`import { x } from '@tvb/mcp/src/status.ts';`, 'mcp')).toBe(true);
    expect(importsPackage(`import { x } from '../status.ts';`, 'poc')).toBe(false);
  });
});

describe('storage boundary', () => {
  const files = filesOf(SRC);

  it('runs git only in the local backend', () => {
    const offenders = files
      .filter((f) => importsGit(f.text) && !GIT_ALLOWED.has(f.name))
      .map((f) => f.name);
    expect(offenders).toEqual([]);
  });

  it('touches the file system only where the plan allows it', () => {
    const offenders = files
      .filter((f) => touchesFileSystem(f.text) && !FS_ALLOWED.has(f.name))
      .map((f) => f.name);
    expect(offenders).toEqual([]);
  });

  it('imports Node built-ins only where the plan allows it', () => {
    const offenders = files
      .filter((f) => importsNodeBuiltin(f.text) && !NODE_ALLOWED.has(f.name))
      .map((f) => f.name);
    expect(offenders).toEqual([]);
  });

  it('keeps the GitHub backend free of Node and git, also through its imports', () => {
    const byName = new Map(files.map((f) => [f.name, f.text]));
    const offenders = new Set<string>();
    for (const start of files.filter((f) => isWorkerCode(f.name))) {
      const seen = new Set<string>();
      const queue = [start.name];
      while (queue.length > 0) {
        const name = queue.pop()!;
        if (seen.has(name)) continue;
        seen.add(name);
        const text = byName.get(name) ?? '';
        if (importsNodeBuiltin(text) || importsGit(text)) offenders.add(`${start.name} → ${name}`);
        for (const spec of specifiers(text).filter((s) => s.startsWith('.'))) {
          queue.push(
            relative(SRC, resolve(SRC, dirname(name), spec))
              .split('\\')
              .join('/'),
          );
        }
      }
    }
    expect([...offenders]).toEqual([]);
  });

  it('uses process only where the plan allows it', () => {
    const offenders = files
      .filter((f) => usesProcess(f.text) && !PROCESS_ALLOWED.has(f.name))
      .map((f) => f.name);
    expect(offenders).toEqual([]);
  });

  it('never loads modules with require', () => {
    expect(files.filter((f) => usesRequire(f.text)).map((f) => f.name)).toEqual([]);
  });

  it('builds directory sources only in snapshot-dir.ts', () => {
    const offenders = files
      .filter((f) => /\bdirectorySource\b/.test(f.text) && !DIRECTORY_SOURCE_ALLOWED.has(f.name))
      .map((f) => f.name);
    expect(offenders).toEqual([]);
  });

  it('imports @tvb/schema/node only in snapshot-dir.ts', () => {
    const offenders = files
      .filter((f) => /@tvb\/schema\/node/.test(f.text) && !DIRECTORY_SOURCE_ALLOWED.has(f.name))
      .map((f) => f.name);
    expect(offenders).toEqual([]);
  });

  it('loads content only from snapshots, never from a path', () => {
    expect(files.filter((f) => loadsContentFromPath(f.text)).map((f) => f.name)).toEqual([]);
  });

  it('builds the server without anything only Node can load', () => {
    expect(nodeOnlyReachable(join(SRC, 'build-server.ts'))).toEqual([]);
  });

  it('keeps the GitHub backend and the upload logic free of anything only Node can load', () => {
    const entries = [
      ...WORKER_ENTRIES,
      ...files.filter((f) => f.name.startsWith('github/')).map((f) => f.name),
    ];
    expect(entries).toContain('github/client.ts');
    expect(entries.flatMap((entry) => nodeOnlyReachable(join(SRC, entry)))).toEqual([]);
  });

  it('keeps mcp and poc apart', () => {
    expect(
      filesOf(join(ROOT, 'mcp'))
        // This file quotes such imports as samples for the matchers.
        .filter((f) => f.name !== 'tests/boundary.test.ts' && importsPackage(f.text, 'poc'))
        .map((f) => f.name),
    ).toEqual([]);
    expect(
      filesOf(join(ROOT, 'poc'))
        .filter((f) => importsPackage(f.text, 'mcp'))
        .map((f) => f.name),
    ).toEqual([]);
  });
});
