# Content Backend (Phase 3) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Phase 3 of `docs/superpowers/specs/2026-12-03-hosting-and-remote-mcp-design.md` (section 5.1): the MCP tools read and write content only through an interface (`ContentBackend` with `Snapshot`), implemented here for the local git repo, so phase 4 can add a GitHub implementation without touching the tools.

**Architecture:** `@tvb/schema` validates from a `ContentSource` (list, size, read) instead of a directory path; a directory is one source. In `mcp/`, a `Snapshot` is a `ContentSource` of one branch head. Saving builds an overlay snapshot (base plus the planned writes and deletes), validates it in memory and hands the writes to `ContentBackend.commit`, which refuses with `StaleBranchError` when the branch moved. `LocalGitBackend` keeps today's layout (`.poc/content` on `main`, one worktree per draft under `.poc/drafts/<slug>`), so `poc/` and the tests keep working. After this plan, only `local-backend.ts` and `git.ts` run git, and a guard test keeps it that way.

**Tech Stack:** Node 26 (TS run directly), vitest, git CLI via `execFile`, `@tvb/schema` (zod), `yaml`.

## Global Constraints

- Refactoring only: tool names, inputs, German answers and error texts stay exactly as they are. The existing test suite (685 tests) must pass after every task; tests may change only where they reach into storage (paths, `readEntry(dir, …)`), never their asserted behaviour.
- Naming: the spec calls the interface `ContentStore`, but `@tvb/schema` already exports `type ContentStore` (the loaded content). The interface is therefore `ContentBackend`; the spec is updated in Task 1.
- No build step; TS runs directly; `erasableSyntaxOnly`; `exactOptionalPropertyTypes` is on.
- `mcp/` and `poc/` never import each other; `poc/` is not changed by this plan.
- git only through `mcp/src/git.ts` (`execFile`, never a shell). After Task 6, `mcp/src` imports `./git.ts` only from `local-backend.ts`, and `node:fs` only from `local-backend.ts`, `snapshot-dir.ts`, `uploads.ts`, `status.ts`, `config.ts`, `main.ts` and `tools/view-upload.ts` (uploads and build status move in phase 4).
- English identifiers and comments, German user-facing text. TDD: failing test first.
- Run `npm test`, `npm run typecheck`, `npm run lint`, then `npm run format` (oxfmt) before each commit; never `--no-verify`. Commits end with the session's attribution lines.
- Never touch `.poc/` of the working copy; never stop the service on ports 4410–4412.
- The push-to-remote behaviour of phase 2 (`TVB_CONTENT_REMOTE`: draft push after commit and reset, remote-first publish, 30 s non-interactive pushes, `syncError`) is kept unchanged; it moves into `LocalGitBackend`.

---

### Task 1: `ContentSource` in `@tvb/schema`

**Files:**
- Create: `schema/src/source.ts`
- Modify: `schema/src/loader.ts` (all `readdir`, `stat`, `readFile` go through the source)
- Modify: `schema/src/index.ts` (export `./source.ts`)
- Modify: `docs/superpowers/specs/2026-12-03-hosting-and-remote-mcp-design.md` section 5.1 (`ContentStore` → `ContentBackend`, with the reason)
- Test: `schema/tests/source.test.ts`

**Interfaces:**
- Produces:

```ts
export type SourceEntryKind = 'file' | 'directory' | 'symlink' | 'other';
export interface SourceEntry { name: string; kind: SourceEntryKind }
/** Read access to a content tree; paths are relative, `''` is the root, `/` separates folders. */
export interface ContentSource {
  /** Entries of a folder; undefined when the folder does not exist. Throws when it cannot be read. */
  list(path: string): Promise<SourceEntry[] | undefined>;
  /** Size of a file in bytes; undefined when it does not exist. */
  size(path: string): Promise<number | undefined>;
  /** Text of a file (UTF-8); undefined when it does not exist. */
  readText(path: string): Promise<string | undefined>;
}
export function directorySource(dir: string): ContentSource;
/** Files given as text (or bytes for media); folders are derived from the paths. */
export function memorySource(files: ReadonlyMap<string, string | Uint8Array>): ContentSource;
export function loadContent(source: string | ContentSource): Promise<LoadResult>; // a string is a directory
```

- [ ] **Step 1: Write the failing tests**

```ts
// schema/tests/source.test.ts
import { readFile, readdir } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { directorySource, loadContent, memorySource } from '../src/index.ts';

const TEMPLATE = resolve(import.meta.dirname, '../../content-template');

async function templateFiles(): Promise<Map<string, string | Uint8Array>> {
  const files = new Map<string, string | Uint8Array>();
  for (const entry of await readdir(TEMPLATE, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = relative(TEMPLATE, join(entry.parentPath, entry.name)).split('\\').join('/');
    files.set(path, path.startsWith('media/') ? await readFile(join(TEMPLATE, path)) : await readFile(join(TEMPLATE, path), 'utf8'));
  }
  return files;
}

describe('memorySource', () => {
  it('lists folders derived from paths and reads text and sizes', async () => {
    const source = memorySource(new Map([['teams/a.yaml', 'name: A\n'], ['media/x.webp', new Uint8Array(3)]]));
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

describe('loadContent from a source', () => {
  it('gives the same store for the template from disk and from memory', async () => {
    const fromDisk = await loadContent(directorySource(TEMPLATE));
    const fromMemory = await loadContent(memorySource(await templateFiles()));
    expect(fromDisk.ok).toBe(true);
    expect(fromMemory).toEqual(fromDisk);
    expect(await loadContent(TEMPLATE)).toEqual(fromDisk);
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
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run schema/tests/source.test.ts` → FAIL (`directorySource` not exported).

- [ ] **Step 3: Implement `schema/src/source.ts`**

```ts
import type { Dirent } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';

export type SourceEntryKind = 'file' | 'directory' | 'symlink' | 'other';
export interface SourceEntry {
  name: string;
  kind: SourceEntryKind;
}
export interface ContentSource {
  list(path: string): Promise<SourceEntry[] | undefined>;
  size(path: string): Promise<number | undefined>;
  readText(path: string): Promise<string | undefined>;
}

const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';

function kindOf(entry: Dirent): SourceEntryKind {
  if (entry.isSymbolicLink()) return 'symlink';
  if (entry.isDirectory()) return 'directory';
  return entry.isFile() ? 'file' : 'other';
}

/** A content tree on disk; symbolic links are reported as such and never followed. */
export function directorySource(dir: string): ContentSource {
  return {
    async list(path) {
      try {
        const entries = await readdir(join(dir, path), { withFileTypes: true });
        return entries.map((entry) => ({ name: entry.name, kind: kindOf(entry) }));
      } catch (error) {
        if (missing(error)) return undefined;
        throw error;
      }
    },
    async size(path) {
      try {
        return (await stat(join(dir, path))).size;
      } catch (error) {
        if (missing(error)) return undefined;
        throw error;
      }
    },
    async readText(path) {
      try {
        return await readFile(join(dir, path), 'utf8');
      } catch (error) {
        if (missing(error)) return undefined;
        throw error;
      }
    },
  };
}

/** A content tree held in memory: text files as strings, media as bytes. */
export function memorySource(files: ReadonlyMap<string, string | Uint8Array>): ContentSource {
  const decoder = new TextDecoder();
  return {
    async list(path) {
      const prefix = path === '' ? '' : `${path}/`;
      const names = new Map<string, SourceEntryKind>();
      for (const file of files.keys()) {
        if (!file.startsWith(prefix)) continue;
        const [name, ...rest] = file.slice(prefix.length).split('/');
        if (name) names.set(name, rest.length > 0 ? 'directory' : 'file');
      }
      if (names.size === 0) return undefined;
      return [...names]
        .toSorted(([a], [b]) => a.localeCompare(b))
        .map(([name, kind]) => ({ name, kind }));
    },
    async size(path) {
      const value = files.get(path);
      if (value === undefined) return undefined;
      return typeof value === 'string' ? new TextEncoder().encode(value).byteLength : value.byteLength;
    },
    async readText(path) {
      const value = files.get(path);
      if (value === undefined) return undefined;
      return typeof value === 'string' ? value : decoder.decode(value);
    },
  };
}
```

- [ ] **Step 4: Move `loader.ts` onto the source**

Rules for `schema/src/loader.ts`:
- `loadContent(source: string | ContentSource)`: `const src = typeof source === 'string' ? directorySource(source) : source;` and pass `src` instead of `dir`/`root` to every helper (`loadCollection`, `loadMedia`, `loadRedirects`, `loadNavigation`, `loadHome`, `readRootYaml`, `listFolder`).
- Root listing: `const rootEntries = await src.list('')` inside the existing `try`; `undefined` → the existing „Inhaltsordner nicht gefunden“ result (for a string source keep `file: dir`; for a `ContentSource` use `file: '.'`).
- `entry.isSymbolicLink()` → `entry.kind === 'symlink'`, `entry.isDirectory()` → `entry.kind === 'directory'`, `entry.isFile()` → `entry.kind === 'file'`. Replace the `Dirent` type with `SourceEntry`.
- `stat(join(root, file)).size` → `await src.size(file)`; `readFile(join(root, file), 'utf8')` → `await src.readText(file)`. Where the old code relied on `ENOENT` from `stat`/`readFile`, treat `undefined` the same way (e.g. `readRootYaml`: `undefined` size → optional file absent). Where a file was listed but `readText` returns `undefined` (race), report `Datei nicht lesbar`.
- Remove the `node:fs/promises` import from `loader.ts`.
- Export `./source.ts` from `schema/src/index.ts`.

- [ ] **Step 5: Update the spec naming**

In `docs/superpowers/specs/2026-12-03-hosting-and-remote-mcp-design.md` section 2 („Storage layer“) and 5.1 replace `ContentStore` with `ContentBackend` and add one sentence: „Named `ContentBackend` because `@tvb/schema` already exports `ContentStore` for the loaded content.“

- [ ] **Step 6: Verify and commit**

Run: `npx vitest run schema` → all pass (the existing loader tests use directory strings and must stay green unchanged). Then `npm test && npm run typecheck && npm run lint`.

```bash
npm run format
git add schema docs/superpowers/specs/2026-12-03-hosting-and-remote-mcp-design.md
git commit -m "refactor(schema): load content from a source instead of a directory"
```

---

### Task 2: Readers in `mcp/` take a `ContentSource`

**Files:**
- Modify: `mcp/src/content-files.ts` (readers), `mcp/src/media.ts`, `mcp/src/references.ts`, `mcp/src/root-content.ts`, `mcp/src/redirects.ts`, `mcp/src/scheduled-links.ts`, `mcp/src/changes.ts`, `mcp/src/gallery.ts`, `mcp/src/save-merged.ts`, `mcp/src/instructions.ts`, every file under `mcp/src/tools/` that calls a reader
- Modify: `mcp/src/context.ts` (`readSource`)
- Modify: tests under `mcp/tests/` that call readers with a directory
- Test: `mcp/tests/content-files.test.ts` (extend)

**Interfaces:**
- Consumes: `ContentSource`, `directorySource`, `memorySource` from `@tvb/schema` (Task 1).
- Produces (signatures after this task):

```ts
// mcp/src/content-files.ts
export async function readEntry(source: ContentSource, collection: CollectionName, id: string): Promise<RawEntry | undefined>;
export async function listIds(source: ContentSource, collection: CollectionName): Promise<string[]>;
export async function readRedirects(source: ContentSource): Promise<Redirect[]>;
export async function readRootFile(source: ContentSource, file: string): Promise<unknown>;
// writers keep `dir: string` until Task 4 removes them:
export async function writeEntry(dir: string, …), writeRootFile(dir: string, …), writeRedirects(dir: string, …)
// mcp/src/media.ts
export async function mediaOwners(source: ContentSource): Promise<Map<string, Set<string>>>;
export function ownersLookup(source: ContentSource): OwnersLookup;
export async function unusedMedia(source: ContentSource, owner, candidates, kept, owners?): Promise<string[]>;
// mcp/src/context.ts
/** Where reads happen: the editor's draft if it exists, else live. */
export async function readSource(ctx: ToolContext): Promise<ContentSource>;
```

- [ ] **Step 1: Write the failing test** — append to `mcp/tests/content-files.test.ts`:

```ts
import { memorySource } from '@tvb/schema';

describe('readers on a memory source', () => {
  it('read entries, ids, redirects and root files without a directory', async () => {
    const source = memorySource(
      new Map([
        ['teams/damen-1.yaml', 'name: 1. Damen\n'],
        ['pages/geschichte.md', '---\ntitle: Geschichte\n---\n\nText\n'],
        ['redirects.yaml', '- from: /alt/\n  to: /neu/\n'],
        ['home.yaml', 'sections: []\n'],
      ]),
    );
    expect(await readEntry(source, 'teams', 'damen-1')).toEqual({ data: { name: '1. Damen' }, body: '' });
    expect(await readEntry(source, 'pages', 'geschichte')).toEqual({ data: { title: 'Geschichte' }, body: 'Text\n' });
    expect(await readEntry(source, 'teams', 'fehlt')).toBeUndefined();
    expect(await listIds(source, 'teams')).toEqual(['damen-1']);
    expect(await listIds(source, 'news')).toEqual([]);
    expect(await readRedirects(source)).toEqual([{ from: '/alt/', to: '/neu/' }]);
    expect(await readRootFile(source, 'home.yaml')).toEqual({ sections: [] });
    expect(await readRootFile(source, 'navigation.yaml')).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run it to see it fail** — `npx vitest run mcp/tests/content-files.test.ts` → FAIL (readers expect a string).

- [ ] **Step 3: Change the readers**

In `mcp/src/content-files.ts`, readers use `source.readText(path)` / `source.list(collection)`; `undefined` replaces the `ENOENT` branches:

```ts
export async function readEntry(source: ContentSource, collection: CollectionName, id: string): Promise<RawEntry | undefined> {
  const text = await source.readText(entryPath(collection, id));
  if (text === undefined) return undefined;
  if (collections[collection].format === 'yaml') return { data: parseData(text), body: '' };
  const parts = splitFrontmatter(text);
  if (!parts) return { data: {}, body: text };
  return { data: parseData(parts.frontmatter), body: parts.body.replace(/^(\r?\n)+/, '') };
}

export async function listIds(source: ContentSource, collection: CollectionName): Promise<string[]> {
  const ext = extension(collection);
  const entries = (await source.list(collection)) ?? [];
  return entries
    .filter((entry) => entry.kind === 'file' && entry.name.endsWith(ext))
    .map((entry) => entry.name.slice(0, -ext.length))
    .toSorted();
}

export async function readRedirects(source: ContentSource): Promise<Redirect[]> {
  const text = await source.readText(REDIRECTS_FILE);
  if (text === undefined) return [];
  const value: unknown = parse(text);
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): Redirect[] => {
    const { from, to } = (item ?? {}) as Record<string, unknown>;
    return typeof from === 'string' && typeof to === 'string' ? [{ from, to }] : [];
  });
}

export async function readRootFile(source: ContentSource, file: string): Promise<unknown> {
  const text = await source.readText(file);
  return text === undefined ? undefined : parse(text);
}
```

Note: `listIds` now skips symbolic links and folders named like entries (old code listed names only). This matches what the validator accepts; mention it in the report.

- [ ] **Step 4: Migrate the callers**

Mechanical rules for all of `mcp/src`:
- `readDir(ctx)` → `readSource(ctx)`; implement in `context.ts`: `return directorySource((await ctx.repo.hasDraft()) ? ctx.repo.draftDir : ctx.repo.contentDir);` and delete `readDir`.
- Where a function has `dir: string` only to read (e.g. `mediaOwners(dir)`, `formerIds`' `readEntry(dir, …)`, `scheduledPosts(dir)`, `loadContent(dir)` in `root-content.ts`), change the parameter to `source: ContentSource` and pass a source. Where it also writes, stats or runs git with `dir` (e.g. `save-merged.ts`, `tools/home.ts`, `media.ts` `exists`/`existsOnLive`, `tools/discard-entry.ts`, `tools/archive.ts`), keep `dir` and add `const source = directorySource(dir)` for the reads; Tasks 4 and 5 remove the rest.
- `media.ts` `exists(join(dir, path))` for files in the draft → `(await source.size(path)) !== undefined` where a `source` is at hand.
- `tools/read.ts`: `readFile(join(await readDir(ctx), entryPath(…)), 'utf8')` → `(await (await readSource(ctx)).readText(entryPath(…))) ?? ''` with the same handling as today for a missing file.
- `instructions.ts`: `buildInstructions(contentDir)` keeps its signature; read `AGENTS.md` via `directorySource(contentDir).readText('AGENTS.md')` (missing → same fallback as today) and drop its `node:fs` import.

Tests: replace `readEntry(<dir>, …)`, `listIds(<dir>, …)`, `readRedirects(<dir>)`, `readRootFile(<dir>, …)` and `mediaOwners(<dir>)` with the same call on `directorySource(<dir>)` (import from `@tvb/schema`). Do not change any assertion.

- [ ] **Step 5: Verify and commit**

Run: `npm test && npm run typecheck && npm run lint` → 686 tests pass.

```bash
npm run format
git add mcp
git commit -m "refactor(mcp): read content through a ContentSource"
```

---

### Task 3: `ContentBackend` and `LocalGitBackend`

**Files:**
- Create: `mcp/src/backend.ts` (interface, types, errors)
- Create: `mcp/src/local-backend.ts`
- Create: `mcp/src/snapshot-dir.ts` (snapshot of a directory at a known commit; the only `node:fs` user besides the backend)
- Create: `mcp/tests/backend-contract.ts` (reusable contract suite, not picked up by vitest's `*.test.ts` glob)
- Create: `mcp/tests/local-backend.test.ts`

**Interfaces:**
- Produces:

```ts
// mcp/src/backend.ts
import type { ContentSource } from '@tvb/schema';

/** The content of one branch at one commit. */
export interface Snapshot extends ContentSource {
  readonly ref: string;
  readonly commit: string;
  /** Bytes of a file (media); undefined when it does not exist. */
  readBytes(path: string): Promise<Uint8Array | undefined>;
}
export interface Author { name: string; email: string }
export interface FileWrite { path: string; content: string | Uint8Array }
export interface CommitInput {
  branch: string;
  expectedParent: string;
  author: Author;
  message: string;
  writes: FileWrite[];
  deletes: string[];
}
export interface ChangedFile { status: 'A' | 'M' | 'D' | 'R'; path: string; oldPath?: string }
export interface CommitInfo { id: string; short: string; date: string; author: string; subject: string; files: ChangedFile[] }
export interface FileChange { path: string; before: Uint8Array | undefined; after: Uint8Array | undefined }
export type BuildState = { state: 'pending' } | { state: 'ok' } | { state: 'failed'; log: string };

/** The branch head is not the expected parent: someone else committed meanwhile. */
export class StaleBranchError extends Error {}
/** `merge` refused; the message is German and safe to show. */
export class MergeRefusedError extends Error {}

export interface ContentBackend {
  /** Current head of a branch; undefined when the branch does not exist. */
  head(branch: string): Promise<string | undefined>;
  /** Content of a branch at its head; undefined when the branch does not exist. */
  snapshot(branch: string): Promise<Snapshot | undefined>;
  /** Content at any commit (history, revert); slower, read few files. */
  snapshotAt(commit: string): Promise<Snapshot>;
  createBranch(name: string, from: string): Promise<void>;
  /** Moves `name` to `to` (discarding its own commits). */
  resetBranch(name: string, to: string): Promise<void>;
  /** One commit on `branch`; returns its id, or `expectedParent` when nothing changed. */
  commit(input: CommitInput): Promise<string>;
  /** Fast-forwards `target` to `sourceHead`; refuses when `source` moved or `target` is not an ancestor. */
  merge(source: string, sourceHead: string, target: string): Promise<void>;
  /** Branches below `prefix` (e.g. `draft/`) with the number of commits `base` lacks. */
  branches(prefix: string, base: string): Promise<{ name: string; ahead: number }[]>;
  /** Files changed by the commits of `head` that `base` lacks (renames detected). */
  diff(base: string, head: string): Promise<ChangedFile[]>;
  /** Subjects (newest first) of the commits of `head` that `base` lacks, optionally touching `path`. */
  log(base: string, head: string, path?: string): Promise<{ id: string; subject: string }[]>;
  /** Commits of `branch`, newest first; `path` limits to one file or folder, `follow` follows renames. */
  history(branch: string, options: { limit: number; path?: string; follow?: boolean }): Promise<CommitInfo[]>;
  /** A commit of `branch` for a hex prefix; undefined when unknown or not on the branch. */
  findCommit(branch: string, hex: string): Promise<{ id: string; short: string; subject: string } | undefined>;
  /** Paths a file had over its history (renames), newest first. */
  formerPaths(branch: string, path: string): Promise<string[]>;
  /** File contents before and after one commit (for revert). */
  changesOf(commit: string): Promise<FileChange[]>;
  /** Build state of a branch head. */
  buildState(branch: string, commit: string): Promise<BuildState>;
  /** Message of the last failed push to the remote; undefined when the last push worked or there is none. */
  readonly syncError: string | undefined;
}
```

```ts
// mcp/src/local-backend.ts
export class LocalGitBackend implements ContentBackend {
  constructor(pocDir: string, options?: { remote?: string | undefined; pushTimeoutMs?: number });
  readonly contentDir: string;            // `<pocDir>/content`, branch main
  draftDir(branch: string): string;        // `<pocDir>/drafts/<slug>` for `draft/<slug>`
  // … all ContentBackend methods
}
```

- [ ] **Step 1: Write the contract suite and its local run**

```ts
// mcp/tests/backend-contract.ts
import { describe, expect, it } from 'vitest';
import { StaleBranchError, type ContentBackend } from '../src/backend.ts';

const AUTHOR = { name: 'Erika Muster', email: 'erika@example.org' };

/** Behaviour every ContentBackend must show; `create` returns a backend whose main holds the content template. */
export function describeContentBackend(name: string, create: () => Promise<ContentBackend>) {
  describe(`ContentBackend contract: ${name}`, () => {
    it('creates a draft from main, commits to it and leaves main alone', async () => {
      const backend = await create();
      const main = await backend.head('main');
      expect(main).toMatch(/^[0-9a-f]{40}$/);
      expect(await backend.snapshot('draft/erika')).toBeUndefined();
      await backend.createBranch('draft/erika', 'main');
      const head = await backend.commit({
        branch: 'draft/erika',
        expectedParent: main!,
        author: AUTHOR,
        message: 'Mannschaft: Test (test)',
        writes: [{ path: 'teams/test.yaml', content: 'name: Test\n' }],
        deletes: [],
      });
      const draft = await backend.snapshot('draft/erika');
      expect(draft?.commit).toBe(head);
      expect(await draft?.readText('teams/test.yaml')).toBe('name: Test\n');
      expect(await (await backend.snapshot('main'))?.readText('teams/test.yaml')).toBeUndefined();
      expect(await backend.diff('main', 'draft/erika')).toEqual([{ status: 'A', path: 'teams/test.yaml' }]);
      expect((await backend.log('main', 'draft/erika')).map((c) => c.subject)).toEqual(['Mannschaft: Test (test)']);
      expect(await backend.branches('draft/', 'main')).toEqual([{ name: 'draft/erika', ahead: 1 }]);
    });

    it('refuses a commit on a moved branch', async () => {
      const backend = await create();
      const main = (await backend.head('main'))!;
      await backend.createBranch('draft/erika', 'main');
      const write = { path: 'teams/a.yaml', content: 'name: A\n' };
      await backend.commit({ branch: 'draft/erika', expectedParent: main, author: AUTHOR, message: 'a', writes: [write], deletes: [] });
      await expect(
        backend.commit({ branch: 'draft/erika', expectedParent: main, author: AUTHOR, message: 'b', writes: [{ path: 'teams/b.yaml', content: 'name: B\n' }], deletes: [] }),
      ).rejects.toBeInstanceOf(StaleBranchError);
    });

    it('returns the parent when a commit changes nothing, and deletes files', async () => {
      const backend = await create();
      const main = (await backend.head('main'))!;
      await backend.createBranch('draft/erika', 'main');
      const same = await backend.commit({ branch: 'draft/erika', expectedParent: main, author: AUTHOR, message: 'x', writes: [], deletes: [] });
      expect(same).toBe(main);
      const snapshot = (await backend.snapshot('draft/erika'))!;
      const [firstTeam] = (await snapshot.list('teams')) ?? [];
      const head = await backend.commit({ branch: 'draft/erika', expectedParent: main, author: AUTHOR, message: 'weg', writes: [], deletes: [`teams/${firstTeam!.name}`] });
      expect(await (await backend.snapshot('draft/erika'))?.readText(`teams/${firstTeam!.name}`)).toBeUndefined();
      expect(head).not.toBe(main);
    });

    it('merges a checked draft head into main and resets a draft', async () => {
      const backend = await create();
      const main = (await backend.head('main'))!;
      await backend.createBranch('draft/erika', 'main');
      const head = await backend.commit({ branch: 'draft/erika', expectedParent: main, author: AUTHOR, message: 'neu', writes: [{ path: 'teams/neu.yaml', content: 'name: Neu\n' }], deletes: [] });
      await backend.merge('draft/erika', head, 'main');
      expect(await backend.head('main')).toBe(head);
      expect((await backend.history('main', { limit: 1 }))[0]).toMatchObject({ id: head, subject: 'neu', files: ['teams/neu.yaml'] });
      expect(await backend.findCommit('main', head.slice(0, 7))).toMatchObject({ id: head, subject: 'neu' });
      const changes = await backend.changesOf(head);
      expect(changes.map((c) => [c.path, c.before, new TextDecoder().decode(c.after)])).toEqual([['teams/neu.yaml', undefined, 'name: Neu\n']]);
      expect(await (await backend.snapshotAt(main)).readText('teams/neu.yaml')).toBeUndefined();
      await backend.resetBranch('draft/erika', main);
      expect(await backend.head('draft/erika')).toBe(main);
    });

    it('refuses to merge a draft that moved after the check', async () => {
      const backend = await create();
      const main = (await backend.head('main'))!;
      await backend.createBranch('draft/erika', 'main');
      const first = await backend.commit({ branch: 'draft/erika', expectedParent: main, author: AUTHOR, message: 'a', writes: [{ path: 'teams/a.yaml', content: 'name: A\n' }], deletes: [] });
      await backend.commit({ branch: 'draft/erika', expectedParent: first, author: AUTHOR, message: 'b', writes: [{ path: 'teams/b.yaml', content: 'name: B\n' }], deletes: [] });
      await expect(backend.merge('draft/erika', first, 'main')).rejects.toThrow('während der Prüfung');
      expect(await backend.head('main')).toBe(main);
    });
  });
}
```

```ts
// mcp/tests/local-backend.test.ts
import { LocalGitBackend } from '../src/local-backend.ts';
import { describeContentBackend } from './backend-contract.ts';
import { createTestPoc } from './helpers.ts';

describeContentBackend('LocalGitBackend', async () => {
  const { pocDir } = await createTestPoc();
  return new LocalGitBackend(pocDir);
});
```

- [ ] **Step 2: Run it to see it fail** — `npx vitest run mcp/tests/local-backend.test.ts` → FAIL (modules missing).

- [ ] **Step 3: Implement `backend.ts`** exactly as in the Interfaces block (types, two error classes, interface).

- [ ] **Step 4: Implement `snapshot-dir.ts`**

```ts
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { directorySource } from '@tvb/schema';
import type { Snapshot } from './backend.ts';

/** A working tree whose files equal `commit` of `ref` (a clean worktree or the main checkout). */
export function directorySnapshot(dir: string, ref: string, commit: string): Snapshot {
  return {
    ...directorySource(dir),
    ref,
    commit,
    async readBytes(path) {
      try {
        return new Uint8Array(await readFile(join(dir, path)));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
        throw error;
      }
    },
  };
}
```

- [ ] **Step 5: Implement `LocalGitBackend`** in `mcp/src/local-backend.ts`. Move the git code from `content-repo.ts` (it stays there unchanged until Task 5 switches the callers) and follow these rules:
  - Layout: `contentDir = join(pocDir, 'content')` (branch `main`, checked out); `draftDir('draft/<slug>') = join(pocDir, 'drafts', slug)` (one worktree per draft, exactly as `ContentRepo` creates it today). Any other branch name → throw `Error('Unbekannter Branch')`.
  - `head(branch)`: `git rev-parse --verify -q refs/heads/<branch>` in `contentDir`; failure → `undefined`.
  - `snapshot('main')` → `directorySnapshot(contentDir, 'main', head)`; `snapshot('draft/<slug>')` → `undefined` when the branch or the worktree (`<draftDir>/.git`) is missing, else `directorySnapshot(draftDir, branch, head)`.
  - `snapshotAt(commit)`: a `Snapshot` whose `list(path)` runs `git ls-tree <commit> -- <path>/` (root: `git ls-tree <commit>`; mode `040000` → directory, `120000` → symlink, else file), `size` runs `git cat-file -s <commit>:<path>`, `readText`/`readBytes` run `git show <commit>:<path>` (bytes via an `execFile` call with `encoding: 'buffer'`; add that option to `git.ts` as `{ binary: true }` returning `Buffer`), missing object → `undefined`.
  - `createBranch(name, from)`: today's `ensureDraft` (`git worktree add -q -b <name> <draftDir> <from>`, or without `-b` when the branch exists but the worktree is missing).
  - `resetBranch(name, to)`: `git reset --hard -q <to>` and `git clean -fdq` in the draft worktree, then the phase-2 draft push.
  - `commit(input)`: if `head(branch) !== expectedParent` → `throw new StaleBranchError()`. Write each `FileWrite` into the worktree (create folders; strings as UTF-8, bytes as is), `rm -f` each delete, `git add -A -- <all paths>`, `git diff --cached --quiet` → nothing staged returns `expectedParent`; else `git commit -q -m <message> --author "<name> <email>"`, then the draft push, return the new head. If any step after the first write fails, run `git reset --hard -q <expectedParent>` and `git clean -fdq -- <paths>` in the worktree before rethrowing, so the worktree always equals its head.
  - `merge(source, sourceHead, 'main')`: today's `publish(head)` logic, with `head(source) !== sourceHead` → `MergeRefusedError('Der Entwurf hat sich während der Prüfung geändert. Bitte erneut veröffentlichen.')`, the `merge-base --is-ancestor` refusal and the remote-first push failure as `MergeRefusedError` with today's German texts, then `git merge --ff-only -q <sourceHead>` in `contentDir`.
  - `branches`, `diff`, `log`, `history`, `findCommit`: today's `listDrafts`, `changedFiles`, `git log --format=%H%x1f%s <base>..<head> [-- path]`, `liveHistory`, `liveCommit`, generalised to the given branch.
  - `formerPaths(branch, path)`: `git log --follow --name-only --format= <branch> -- <path>` (the command `tools/archive.ts` runs today), unique lines, newest first.
  - `changesOf(commit)`: `git diff-tree --no-commit-id -r --name-status --no-renames <commit>`; for each path `before` = bytes at `<commit>^` (undefined for `A`), `after` = bytes at `<commit>` (undefined for `D`).
  - `buildState(branch, commit)`: today's `buildState` from `tools/draft.ts` (reads the poc status file through `status.ts`): no status, other commit or `building` → `pending`.
  - Remote: keep `pushDraft`, `syncError`, `logPushFailure`, the 30 s non-interactive push options and redaction exactly as `content-repo.ts` has them.

- [ ] **Step 6: Run the contract and the suite**

Run: `npx vitest run mcp/tests/local-backend.test.ts` → PASS. Then `npm test && npm run typecheck && npm run lint` (nothing else uses the backend yet).

- [ ] **Step 7: Commit**

```bash
npm run format
git add mcp/src/backend.ts mcp/src/local-backend.ts mcp/src/snapshot-dir.ts mcp/src/git.ts mcp/tests/backend-contract.ts mcp/tests/local-backend.test.ts
git commit -m "feat(mcp): add the ContentBackend interface and its local git implementation"
```

---

### Task 4: Saving through the backend (overlay, validation in memory, stale retry)

**Files:**
- Create: `mcp/src/overlay.ts`
- Modify: `mcp/src/save-entry.ts` (`saveChanges`), `mcp/src/save-merged.ts`, `mcp/src/tools/home.ts`, `mcp/src/tools/navigation.ts`, `mcp/src/media.ts` (`extraFiles` sources), `mcp/src/content-files.ts` (writers become serializers)
- Modify: `mcp/src/context.ts` (`ToolContext` gains `backend` and `author`)
- Test: `mcp/tests/overlay.test.ts`, `mcp/tests/save-entry.test.ts` (extend)

**Interfaces:**
- Consumes: `ContentBackend`, `Snapshot`, `FileWrite`, `StaleBranchError` (Task 3); readers on `ContentSource` (Task 2).
- Produces:

```ts
// mcp/src/overlay.ts
/** `base` with planned writes and deletes applied; what the content will be after the commit. */
export function overlaySnapshot(base: Snapshot, writes: readonly FileWrite[], deletes: readonly string[]): Snapshot;
// mcp/src/context.ts
export interface ToolContext { config: Config; repo: ContentRepo; backend: ContentBackend; author: Author }
// mcp/src/content-files.ts (writers replaced by pure serializers)
export function entryWrite(collection: CollectionName, id: string, entry: RawEntry): FileWrite;
export function rootFileWrite(file: string, data: unknown): FileWrite;
export function redirectsWrite(list: readonly Redirect[]): FileWrite;
// extraFiles become FileWrite sources:
// SaveRequest/ChangeRequest.extraFiles: { path: string; content: Uint8Array }[]
```

- [ ] **Step 1: Write the failing tests**

```ts
// mcp/tests/overlay.test.ts
import { memorySource } from '@tvb/schema';
import { describe, expect, it } from 'vitest';
import type { Snapshot } from '../src/backend.ts';
import { overlaySnapshot } from '../src/overlay.ts';

function snapshotOf(files: Record<string, string>): Snapshot {
  const map = new Map(Object.entries(files));
  return { ...memorySource(map), ref: 'draft/erika', commit: 'a'.repeat(40), readBytes: async (path) => (map.has(path) ? new TextEncoder().encode(map.get(path)) : undefined) };
}

describe('overlaySnapshot', () => {
  it('shows writes, hides deletes and keeps the rest', async () => {
    const base = snapshotOf({ 'teams/a.yaml': 'name: A\n', 'teams/b.yaml': 'name: B\n' });
    const next = overlaySnapshot(base, [{ path: 'teams/c.yaml', content: 'name: C\n' }, { path: 'media/c.webp', content: new Uint8Array(2) }], ['teams/b.yaml']);
    expect((await next.list('teams'))?.map((e) => e.name)).toEqual(['a.yaml', 'c.yaml']);
    expect((await next.list(''))?.map((e) => e.name)).toEqual(['media', 'teams']);
    expect(await next.readText('teams/b.yaml')).toBeUndefined();
    expect(await next.readText('teams/c.yaml')).toBe('name: C\n');
    expect(await next.size('media/c.webp')).toBe(2);
    expect(next.commit).toBe(base.commit);
  });

  it('drops a folder whose last file is deleted', async () => {
    const next = overlaySnapshot(snapshotOf({ 'teams/a.yaml': 'name: A\n', 'pages/x.md': 'x' }), [], ['teams/a.yaml']);
    expect(await next.list('teams')).toBeUndefined();
    expect((await next.list(''))?.map((e) => e.name)).toEqual(['pages']);
  });
});
```

Append to `mcp/tests/save-entry.test.ts` (use the file's existing helpers):

```ts
it('retries once when the draft moved between reading and committing', async () => {
  const { ctx } = await createTestPoc();
  const realCommit = ctx.backend.commit.bind(ctx.backend);
  let calls = 0;
  ctx.backend.commit = async (input) => {
    calls += 1;
    if (calls === 1) throw new StaleBranchError();
    return realCommit(input);
  };
  const result = await saveTeam(ctx, { name: 'Neu', group: 'seniors' });
  expect(result.isError, resultText(result)).toBeUndefined();
  expect(calls).toBe(2);
});

it('answers in German when the draft keeps moving', async () => {
  const { ctx } = await createTestPoc();
  ctx.backend.commit = async () => { throw new StaleBranchError(); };
  const result = await saveTeam(ctx, { name: 'Neu', group: 'seniors' });
  expect(result.isError).toBe(true);
  expect(resultText(result)).toBe('Der Entwurf wurde gerade geändert, bitte noch einmal.');
});
```

(Adjust the `saveTeam` input to the fields that tool requires; check `mcp/tests/tools-content.test.ts` for a valid example.)

- [ ] **Step 2: Run them to see them fail** — `npx vitest run mcp/tests/overlay.test.ts mcp/tests/save-entry.test.ts` → FAIL.

- [ ] **Step 3: Implement `overlay.ts`** — `list` merges `base.list(path)` with the folders and files implied by write paths below `path`, removes deleted files and folders that end up empty, sorts by name; `size`/`readText`/`readBytes` answer from the writes first, `undefined` for deletes, else from `base`; `ref` and `commit` come from `base`.

- [ ] **Step 4: Rewrite `saveChanges`**

```ts
export async function saveChanges(ctx: ToolContext, request: ChangeRequest): Promise<ToolResult> {
  try {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const base = await draftSnapshot(ctx); // creates the draft from main if needed
      const current = await readRedirects(base);
      const next = request.updateRedirects?.(current);
      const writes: FileWrite[] = [
        ...(request.extraFiles ?? []).map((file) => ({ path: file.path, content: file.content })),
        ...request.writes.map((write) => entryWrite(write.collection, write.id, write.entry)),
        ...(request.rootFiles ?? []).map((file) => rootFileWrite(file.path, file.data)),
        ...(next && JSON.stringify(next) !== JSON.stringify(current) ? [redirectsWrite(next)] : []),
      ];
      const deletes = request.removeFiles ?? [];
      const result = await loadContent(overlaySnapshot(base, writes, deletes));
      if (!result.ok) return fail(`Nicht gespeichert. Bitte korrigieren:\n${formatIssues(result.issues)}`);
      try {
        const head = await ctx.backend.commit({ branch: ctx.repo.branch, expectedParent: base.commit, author: ctx.author, message: request.message, writes, deletes });
        if (head === base.commit) return ok('Keine Änderung: Der Inhalt war schon so gespeichert.');
        return ok(request.success);
      } catch (error) {
        if (!(error instanceof StaleBranchError)) throw error;
      }
    }
    return fail('Der Entwurf wurde gerade geändert, bitte noch einmal.');
  } catch (error) {
    process.stderr.write(`saveChanges: ${String(error)}\n`);
    return fail('Speichern fehlgeschlagen. Es wurde nichts geändert.');
  }
}
```

with `draftSnapshot(ctx)` in `context.ts`: `ensure the branch exists (backend.createBranch(ctx.repo.branch, 'main') when backend.head(branch) is undefined or the snapshot is undefined), then return backend.snapshot(branch)`.

Important: the `updateRedirects` callback now runs on every attempt against the fresh base, so it must stay a pure function of the list (it is today).

- [ ] **Step 5: Move the callers onto snapshots**
  - `save-merged.ts` and `tools/home.ts`, `tools/navigation.ts`: `const dir = await ctx.repo.ensureDraft()` → `const source = await draftSnapshot(ctx)`; all reads use `source`.
  - `extraFiles: { path, source: string }` (a file path) becomes `{ path, content: Uint8Array }`: uploads are read with `readFile(upload.path)` inside `uploads.ts` (allowed `node:fs` user) and passed as bytes; restoring a live file in `media.ts` reads `(await ctx.backend.snapshot('main'))!.readBytes(file)` instead of `join(ctx.repo.contentDir, file)`.
  - `media.ts` `existsOnLive(dir, path)` → `(await (await ctx.backend.snapshot('main'))?.size(path)) !== undefined`; `exists(join(dir, path))` → `source.size(path)`.
  - Delete `writeEntry`, `writeRootFile`, `writeRedirects` and `ContentRepo.restore`.
  - `createTestPoc` (`mcp/tests/helpers.ts`) builds `backend = new LocalGitBackend(pocDir)` and `author = { name: editor.name, email: editor.email }` and returns `ctx: { config, repo, backend, author }`. `mcp/src/server.ts` does the same with `config.contentRemote` passed to the backend.

- [ ] **Step 6: Verify and commit**

Run: `npm test && npm run typecheck && npm run lint` → all green (≥ 690 tests).

```bash
npm run format
git add mcp
git commit -m "refactor(mcp): validate saves in memory and commit them through the backend"
```

---

### Task 5: Draft lifecycle, history and the git-based tools on the backend

**Files:**
- Modify: `mcp/src/content-repo.ts` (becomes a small editor session on top of the backend), `mcp/src/tools/draft.ts`, `mcp/src/changes.ts`, `mcp/src/tools/history.ts`, `mcp/src/tools/discard-entry.ts`, `mcp/src/tools/archive.ts`, `mcp/src/tools/rename.ts` (if it reads via dirs), `mcp/src/media.ts` (`planMediaRename`)
- Test: existing tests; add `mcp/tests/revert.test.ts` for the new revert logic

**Interfaces:**
- Consumes: everything from Tasks 3–4.
- Produces:

```ts
// mcp/src/content-repo.ts — no git, no paths
export class ContentRepo {
  constructor(backend: ContentBackend, editor: Editor);
  readonly branch: string;                       // draft/<slug>
  hasDraft(): Promise<boolean>;                   // backend.head(branch) !== undefined
  head(): Promise<string>;                        // draft head; throws without a draft
  changes(): Promise<string[]>;                   // subjects of main..draft
  changedFiles(): Promise<ChangedFile[]>;         // backend.diff('main', branch)
  listDrafts(): Promise<{ branch: string; ahead: number }[]>;
  publish(head: string): Promise<void>;           // backend.merge(branch, head, 'main'); MergeRefusedError → PublishError (same text)
  discard(): Promise<void>;                       // backend.resetBranch(branch, main head)
  get syncError(): string | undefined;            // backend.syncError
}
// mcp/src/revert.ts
/** Inverse of `commit` applied to `base`: writes and deletes, or a conflict when the draft changed the same file since. */
export async function revertChanges(backend: ContentBackend, base: Snapshot, commit: string): Promise<{ ok: true; writes: FileWrite[]; deletes: string[] } | { ok: false }>;
```

- [ ] **Step 1: Write the failing revert test**

```ts
// mcp/tests/revert.test.ts
import { describe, expect, it } from 'vitest';
import { revertChanges } from '../src/revert.ts';
import { createTestPoc } from './helpers.ts';

const AUTHOR = { name: 'Erika Muster', email: 'erika@example.org' };

describe('revertChanges', () => {
  it('undoes an added file and restores a changed one', async () => {
    const { backend } = await createTestPoc();
    const main = (await backend.head('main'))!;
    await backend.createBranch('draft/erika', 'main');
    const added = await backend.commit({ branch: 'draft/erika', expectedParent: main, author: AUTHOR, message: 'a', writes: [{ path: 'teams/neu.yaml', content: 'name: Neu\n' }], deletes: [] });
    await backend.merge('draft/erika', added, 'main');
    const base = (await backend.snapshot('draft/erika'))!;
    const result = await revertChanges(backend, base, added);
    expect(result).toEqual({ ok: true, writes: [], deletes: ['teams/neu.yaml'] });
  });

  it('reports a conflict when the draft changed the file again', async () => {
    const { backend } = await createTestPoc();
    const main = (await backend.head('main'))!;
    await backend.createBranch('draft/erika', 'main');
    const first = await backend.commit({ branch: 'draft/erika', expectedParent: main, author: AUTHOR, message: 'a', writes: [{ path: 'teams/neu.yaml', content: 'name: Neu\n' }], deletes: [] });
    await backend.merge('draft/erika', first, 'main');
    await backend.commit({ branch: 'draft/erika', expectedParent: first, author: AUTHOR, message: 'b', writes: [{ path: 'teams/neu.yaml', content: 'name: Neuer\n' }], deletes: [] });
    const base = (await backend.snapshot('draft/erika'))!;
    expect(await revertChanges(backend, base, first)).toEqual({ ok: false });
  });
});
```

- [ ] **Step 2: Run it to see it fail** — module missing.

- [ ] **Step 3: Implement `revert.ts`**: for each `FileChange` of `backend.changesOf(commit)`, the draft's current bytes (`base.readBytes(path)`) must equal `after` (both undefined counts as equal); otherwise return `{ ok: false }`. Then `before === undefined` → delete, else write `before`. This reproduces `git revert --no-commit` for the cases the tool supports (it already refuses when the revert conflicts).

- [ ] **Step 4: Switch the tools**
  - `tools/history.ts`: `liveHistory` → `ctx.backend.history('main', …)`, `liveCommit` → `ctx.backend.findCommit('main', hex)`; the revert path uses `revertChanges` on `draftSnapshot(ctx)` and then `saveChanges` with the resulting writes/deletes and today's commit message and answers (conflict → today's conflict text). `applyRevert`/`abortRevert` disappear.
  - `tools/draft.ts`: `buildState` → `ctx.backend.buildState(ctx.repo.branch, head)`; `scheduledPosts` reads from `draftSnapshot`/`backend.snapshot('main')`.
  - `changes.ts`: reads old and new versions from `backend.snapshot('main')` and the draft snapshot instead of `contentDir`/`draftDir`.
  - `tools/discard-entry.ts`: `git ls-tree`/`rev-parse`/`show` on `main` → `backend.snapshot('main')` (`size`, `readBytes`); `git log main..HEAD -- <entry>` → `backend.log('main', branch, entry)`; restoring files → `saveChanges` writes with bytes from main, deletes for files main does not have.
  - `tools/archive.ts` `formerIds`: `git log --follow` → `backend.formerPaths('main', path)` (same parsing of the returned paths).
  - `media.ts` `planMediaRename` and any remaining `exists(join(dir, …))` → snapshot `size`.
  - `ContentRepo` shrinks to the class in the Interfaces block; it no longer imports `git.ts` or `node:fs`. `createTestPoc` still returns `contentDir` and adds `draftDir` (`join(pocDir, 'drafts', editor.slug)`) so tests that inspect files keep working: replace `repo.draftDir` → `draftDir` and `repo.contentDir` → `contentDir` (destructured from `createTestPoc()`) in the tests; no assertion changes.

- [ ] **Step 5: Verify and commit**

Run: `npm test && npm run typecheck && npm run lint` → all green.
Run the local PoC smoke by hand in a temporary dir (never `.poc` of the working copy): `TVB_POC_DIR=$(mktemp -d)/poc npm run poc:init` then a short script that creates the server with `createServer` and calls `save_news`, `get_preview`, `discard_draft` through an in-memory MCP client (see `mcp/tests/server.test.ts` for the pattern); all answers as before.

```bash
npm run format
git add mcp
git commit -m "refactor(mcp): run the draft lifecycle, history and git-based tools on the backend"
```

---

### Task 6: Guard the boundary

**Files:**
- Create: `mcp/tests/boundary.test.ts`

- [ ] **Step 1: Write the test**

```ts
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = resolve(import.meta.dirname, '../src');
const GIT_ALLOWED = new Set(['local-backend.ts']);
const FS_ALLOWED = new Set(['local-backend.ts', 'snapshot-dir.ts', 'uploads.ts', 'status.ts', 'config.ts', 'main.ts', 'git.ts', 'tools/view-upload.ts']);

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? sources(join(dir, entry.name)) : entry.name.endsWith('.ts') ? [join(dir, entry.name)] : [],
  );
}

describe('storage boundary', () => {
  const files = sources(SRC).map((path) => ({ name: relative(SRC, path).split('\\').join('/'), text: readFileSync(path, 'utf8') }));

  it('runs git only in the local backend', () => {
    const offenders = files.filter((f) => /from '\.{1,2}\/(?:\.\.\/)*git\.ts'/.test(f.text) && !GIT_ALLOWED.has(f.name)).map((f) => f.name);
    expect(offenders).toEqual([]);
  });

  it('touches the file system only where the plan allows it', () => {
    const offenders = files.filter((f) => /from 'node:(?:fs|fs\/promises|child_process)'/.test(f.text) && !FS_ALLOWED.has(f.name)).map((f) => f.name);
    expect(offenders).toEqual([]);
  });
});
```

- [ ] **Step 2: Run it** — `npx vitest run mcp/tests/boundary.test.ts`. If it lists offenders, move the remaining reads/writes behind the backend or a snapshot as in Tasks 2–5 (do not widen the allow-lists without writing down why in the report).

- [ ] **Step 3: Verify and commit**

Run: `npm test && npm run typecheck && npm run lint`.

```bash
npm run format
git add mcp/tests/boundary.test.ts mcp/src
git commit -m "test(mcp): keep git and the file system behind the content backend"
```
