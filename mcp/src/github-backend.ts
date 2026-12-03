import type { SourceEntry } from '@tvb/schema';
import {
  BackendUnavailableError,
  MergeCommitError,
  MergeRefusedError,
  StaleBranchError,
  type BuildState,
  type ChangedFile,
  type CommitInfo,
  type CommitInput,
  type ContentBackend,
  type FileChange,
  type Snapshot,
} from './backend.ts';
import { GitHubConflict, outage, type GitHubClient } from './github/client.ts';

/**
 * `ContentBackend` over the GitHub REST API (git database, commits, compare, check runs). Uses
 * nothing but `fetch` through `GitHubClient`, so it runs in a Worker. Commits are built from a
 * base tree and land with one fast-forward ref update, so a failed save leaves nothing behind.
 */

const DRAFT = /^draft\/[a-z0-9][a-z0-9-]*$/;
const SHA = /^[0-9a-f]{40}$/;
const HEX = /^[0-9a-f]{4,40}$/i;
/** Prefixes `branches` accepts, e.g. `draft/`. */
const PREFIX = /^[a-z0-9][a-z0-9/-]*$/;

/** Snapshots of this many commits stay cached; a tree of the content repo is a few hundred KB. */
const SNAPSHOT_CACHE_ENTRIES = 8;
/** Blobs stay cached up to this many bytes in total (Worker memory is 128 MB). */
const BLOB_CACHE_BYTES = 8 * 1024 * 1024;
const BLOB_CACHE_ENTRIES = 2048;
/** Rename hops `formerPaths` follows at most. */
const MAX_RENAMES = 50;
const PAGE = 100;

const LIVE_CHANGED =
  'Die Live-Seite hat sich inzwischen geändert. Bitte den Entwurf verwerfen und die Änderung neu anlegen.';
const DRAFT_CHANGED =
  'Der Entwurf hat sich während der Prüfung geändert. Bitte erneut veröffentlichen.';

interface GitRef {
  ref: string;
  object: { sha: string };
}

interface TreeEntry {
  path: string;
  mode: string;
  type: string;
  sha: string;
  size?: number;
}

interface GitTree {
  tree: TreeEntry[];
  truncated: boolean;
}

interface GitCommit {
  tree: { sha: string };
}

interface GitBlob {
  content: string;
  encoding: string;
}

interface GitHubFile {
  filename: string;
  status: string;
  previous_filename?: string;
}

interface RestCommit {
  sha: string;
  commit: { author: { name: string; date: string }; message: string };
  parents: { sha: string }[];
  files?: GitHubFile[];
}

interface Comparison {
  ahead_by: number;
  behind_by: number;
  commits: RestCommit[];
  files?: GitHubFile[];
}

interface CheckRuns {
  check_runs: {
    status: string;
    conclusion: string | null;
    output?: { summary?: string | null; text?: string | null };
  }[];
}

/** A small least-recently-used cache, bounded by entries and by total weight. */
class Lru<V> {
  readonly #entries = new Map<string, { value: V; weight: number }>();
  readonly #maxEntries: number;
  readonly #maxWeight: number;
  #weight = 0;

  constructor(maxEntries: number, maxWeight = Number.POSITIVE_INFINITY) {
    this.#maxEntries = maxEntries;
    this.#maxWeight = maxWeight;
  }

  get(key: string): V | undefined {
    const entry = this.#entries.get(key);
    if (!entry) return undefined;
    this.#entries.delete(key);
    this.#entries.set(key, entry);
    return entry.value;
  }

  set(key: string, value: V, weight = 1): void {
    if (weight > this.#maxWeight) return;
    const old = this.#entries.get(key);
    if (old) {
      this.#weight -= old.weight;
      this.#entries.delete(key);
    }
    this.#entries.set(key, { value, weight });
    this.#weight += weight;
    while (this.#entries.size > this.#maxEntries || this.#weight > this.#maxWeight) {
      const [oldest, entry] = this.#entries.entries().next().value!;
      this.#entries.delete(oldest);
      this.#weight -= entry.weight;
    }
  }
}

/** The entries of one commit's tree by path, and the children of each folder. */
interface TreeIndex {
  /** Id of the tree (not of the commit). */
  sha: string;
  entries: Map<string, TreeEntry>;
  children: Map<string, SourceEntry[]>;
}

function indexTree(sha: string, tree: GitTree): TreeIndex {
  const entries = new Map<string, TreeEntry>();
  const children = new Map<string, SourceEntry[]>();
  for (const entry of tree.tree) {
    entries.set(entry.path, entry);
    const slash = entry.path.lastIndexOf('/');
    const folder = slash === -1 ? '' : entry.path.slice(0, slash);
    const kind = entry.mode === '120000' ? 'symlink' : entry.type === 'tree' ? 'directory' : 'file';
    const list = children.get(folder) ?? [];
    list.push({ name: entry.path.slice(slash + 1), kind });
    children.set(folder, list);
  }
  return { sha, entries, children };
}

function fromBase64(text: string): Uint8Array {
  const binary = atob(text.replace(/\s+/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
const encoder = new TextEncoder();

/** Refuses anything but `main` and `draft/<slug>`; branch names go into request paths. */
function checkBranch(branch: string): void {
  if (branch !== 'main' && !DRAFT.test(branch)) throw new Error('Unbekannter Branch');
}

/** Refuses absolute paths, empty, `.` and `..` segments and anything in `.git`. */
function checkPath(path: string): void {
  const segments = path.split('/');
  if (
    segments.some(
      (segment) =>
        segment === '' || segment === '.' || segment === '..' || segment.toLowerCase() === '.git',
    )
  ) {
    // Without the path: tools write errors to the log.
    throw new Error('Ungültiger Pfad');
  }
}

/** A revision for a request path: a branch name or a hex commit id. */
function revision(rev: string): string {
  if (HEX.test(rev)) return rev.toLowerCase();
  checkBranch(rev);
  return rev;
}

/** `path` without a trailing slash (folders arrive as `teams/`). */
const trimSlash = (path: string): string => path.replace(/\/+$/, '');

/** Whether `file` is `path` or lies below it. */
const within = (file: string, path: string): boolean =>
  file === path || file.startsWith(`${path}/`);

const subject = (message: string): string => message.split('\n', 1)[0] ?? '';

const short = (sha: string): string => sha.slice(0, 7);

const byPath = (a: { path: string }, b: { path: string }): number =>
  a.path < b.path ? -1 : a.path > b.path ? 1 : 0;

function changedFile(file: GitHubFile): ChangedFile {
  switch (file.status) {
    case 'added':
    case 'copied':
      return { status: 'A', path: file.filename };
    case 'removed':
      return { status: 'D', path: file.filename };
    case 'renamed':
      return file.previous_filename
        ? { status: 'R', path: file.filename, oldPath: file.previous_filename }
        : { status: 'A', path: file.filename };
    default:
      return { status: 'M', path: file.filename };
  }
}

/**
 * The files of a commit as `git log --name-status -M -- <path>` shows them: only those at or below
 * `path`; a rename from outside it is an addition unless renames are followed.
 */
function filesAt(files: GitHubFile[], path: string | undefined, follow: boolean): ChangedFile[] {
  if (path === undefined) return files.map(changedFile);
  const shown: ChangedFile[] = [];
  for (const file of files) {
    const isNew = within(file.filename, path);
    const isOld = file.previous_filename !== undefined && within(file.previous_filename, path);
    if (file.status === 'renamed' && file.previous_filename !== undefined) {
      if (isNew && (isOld || follow)) shown.push(changedFile(file));
      else if (isNew) shown.push({ status: 'A', path: file.filename });
      else if (isOld) shown.push({ status: 'D', path: file.previous_filename });
    } else if (isNew) {
      shown.push(changedFile(file));
    }
  }
  return shown;
}

/** An error for a GitHub refusal that names neither the path nor GitHub's message. */
const refused = (method: string, status: number): Error =>
  new Error(`GitHub refused ${method} with ${status}`);

/** A 2xx without the expected body: GitHub answered something we cannot use. */
function required<T>(value: T | undefined, status: number): T {
  if (value === undefined) throw outage({ reason: 'server', status, endpoint: 'repo' });
  return value;
}

/** Network errors and 5xx answers may pass on their own; nothing else does. */
const transient = (error: unknown): boolean =>
  error instanceof BackendUnavailableError &&
  (error.diagnostics?.reason === 'server' || error.diagnostics?.reason === 'network');

export class GitHubBackend implements ContentBackend {
  readonly #client: GitHubClient;
  readonly #checkName: string;
  readonly #trees = new Lru<TreeIndex>(SNAPSHOT_CACHE_ENTRIES);
  readonly #blobs = new Lru<Uint8Array>(BLOB_CACHE_ENTRIES, BLOB_CACHE_BYTES);
  /** No remote to sync with: GitHub is the store itself. */
  readonly syncError: string | undefined = undefined;

  constructor(options: { client: GitHubClient; checkName?: string }) {
    this.#client = options.client;
    this.#checkName = options.checkName ?? 'build';
  }

  // ---- requests -------------------------------------------------------------------------

  /**
   * A read, retried once after a network error or a 5xx (it changes nothing). 404 → undefined;
   * with `missingOn422`, a 422 (an unknown commit) → undefined as well.
   */
  async #get<T>(path: string, missingOn422 = false): Promise<T | undefined> {
    try {
      try {
        return await this.#client.request<T>('GET', path);
      } catch (error) {
        if (!transient(error)) throw error;
        return await this.#client.request<T>('GET', path);
      }
    } catch (error) {
      if (!(error instanceof GitHubConflict)) throw error;
      if (missingOn422 && error.status === 422) return undefined;
      throw refused('GET', error.status);
    }
  }

  /** A write, never retried; a 404 is an outage, a refusal becomes `conflict()` or a plain error. */
  async #write<T>(
    method: 'POST' | 'PATCH' | 'DELETE',
    path: string,
    body?: unknown,
    conflict?: () => Error,
  ): Promise<T | undefined> {
    try {
      return await this.#client.write<T>(method, path, body);
    } catch (error) {
      if (!(error instanceof GitHubConflict)) throw error;
      throw conflict ? conflict() : refused(method, error.status);
    }
  }

  /** Full id of a commit named by a branch or a full id; throws when there is none. */
  async #resolve(rev: string): Promise<string> {
    if (SHA.test(rev)) return rev;
    const head = HEX.test(rev)
      ? (await this.#get<RestCommit>(`/commits/${rev.toLowerCase()}`, true))?.sha
      : await this.head(rev);
    if (!head) throw new Error('Unbekannter Stand');
    return head;
  }

  // ---- snapshots ------------------------------------------------------------------------

  async #tree(commit: string): Promise<TreeIndex> {
    const cached = this.#trees.get(commit);
    if (cached) return cached;
    // A tree read by commit id answers with the commit id as `sha`; the tree id comes from the commit.
    const treeSha = (await this.#get<GitCommit>(`/git/commits/${commit}`))?.tree.sha;
    if (!treeSha) throw new Error('Unbekannter Stand');
    const tree = await this.#get<GitTree>(`/git/trees/${treeSha}?recursive=1`);
    if (!tree) throw new Error('Unbekannter Stand');
    if (tree.truncated) throw outage({ reason: 'server', endpoint: 'repo' });
    const index = indexTree(treeSha, tree);
    this.#trees.set(commit, index);
    return index;
  }

  async #blob(sha: string): Promise<Uint8Array> {
    const cached = this.#blobs.get(sha);
    if (cached) return cached.slice();
    const blob = required(await this.#get<GitBlob>(`/git/blobs/${sha}`), 404);
    const bytes =
      blob.encoding === 'base64' ? fromBase64(blob.content) : encoder.encode(blob.content);
    this.#blobs.set(sha, bytes, bytes.length);
    return bytes.slice();
  }

  async #snapshotOf(commit: string, ref: string): Promise<Snapshot> {
    const index = await this.#tree(commit);
    const blobAt = (path: string): TreeEntry | undefined => {
      const entry = index.entries.get(path);
      return entry?.type === 'blob' ? entry : undefined;
    };
    const readBytes = async (path: string): Promise<Uint8Array | undefined> => {
      const entry = blobAt(path);
      return entry && this.#blob(entry.sha);
    };
    return {
      ref,
      commit,
      async list(path) {
        if (path !== '' && index.entries.get(path)?.type !== 'tree') return undefined;
        const entries = index.children.get(path);
        return entries && entries.length > 0 ? entries.map((entry) => ({ ...entry })) : undefined;
      },
      async size(path) {
        return blobAt(path)?.size;
      },
      async readText(path) {
        const bytes = await readBytes(path);
        return bytes && decoder.decode(bytes);
      },
      readBytes,
    };
  }

  async head(branch: string): Promise<string | undefined> {
    checkBranch(branch);
    return (await this.#get<GitRef>(`/git/ref/heads/${branch}`))?.object.sha;
  }

  async snapshot(branch: string): Promise<Snapshot | undefined> {
    const head = await this.head(branch);
    return head === undefined ? undefined : this.#snapshotOf(head, branch);
  }

  async snapshotAt(commit: string): Promise<Snapshot> {
    return this.#snapshotOf(await this.#resolve(commit), commit);
  }

  // ---- branches -------------------------------------------------------------------------

  async createBranch(name: string, from: string): Promise<void> {
    if (!DRAFT.test(name)) throw new Error('Unbekannter Branch');
    const sha = await this.#resolve(from);
    try {
      await this.#client.write('POST', '/git/refs', { ref: `refs/heads/${name}`, sha });
    } catch (error) {
      if (!(error instanceof GitHubConflict)) throw error;
      // The branch exists already (created before, or by a concurrent request): nothing to do.
      if ((await this.head(name)) === undefined) throw refused('POST', error.status);
    }
  }

  async deleteBranch(name: string): Promise<void> {
    if (name === 'main') throw new Error('Der Hauptzweig main kann nicht gelöscht werden');
    if (!DRAFT.test(name)) throw new Error('Unbekannter Branch');
    await this.#write('DELETE', `/git/refs/heads/${name}`);
  }

  async resetBranch(name: string, to: string): Promise<void> {
    if (!DRAFT.test(name)) throw new Error('Unbekannter Branch');
    const sha = await this.#resolve(to);
    await this.#write('PATCH', `/git/refs/heads/${name}`, { sha, force: true });
  }

  // ---- commit and merge -----------------------------------------------------------------

  async commit(input: CommitInput): Promise<string> {
    const { branch, expectedParent } = input;
    checkBranch(branch);
    for (const path of [...input.writes.map((w) => w.path), ...input.deletes]) checkPath(path);
    if ((await this.head(branch)) !== expectedParent) throw new StaleBranchError();
    if (input.writes.length === 0 && input.deletes.length === 0) return expectedParent;

    const base = await this.#tree(expectedParent);
    // The last write of a path wins; a written path is no delete.
    const writes = new Map(input.writes.map((write) => [write.path, write.content]));
    const deletes = [...new Set(input.deletes)].filter(
      (path) => !writes.has(path) && base.entries.get(path)?.type === 'blob',
    );
    if (writes.size === 0 && deletes.length === 0) return expectedParent;

    const entries: Record<string, unknown>[] = [];
    for (const [path, content] of writes) {
      const existing = base.entries.get(path);
      const mode = existing?.type === 'blob' && existing.mode === '100755' ? '100755' : '100644';
      if (typeof content === 'string') {
        entries.push({ path, mode, type: 'blob', content });
      } else {
        const blob = required(
          await this.#write<{ sha: string }>('POST', '/git/blobs', {
            content: toBase64(content),
            encoding: 'base64',
          }),
          201,
        );
        entries.push({ path, mode, type: 'blob', sha: blob.sha });
      }
    }
    for (const path of deletes) entries.push({ path, mode: '100644', type: 'blob', sha: null });

    const tree = required(
      await this.#write<{ sha: string }>('POST', '/git/trees', {
        base_tree: base.sha,
        tree: entries,
      }),
      201,
    );
    if (tree.sha === base.sha) return expectedParent;
    const commit = required(
      await this.#write<{ sha: string }>('POST', '/git/commits', {
        message: input.message,
        tree: tree.sha,
        parents: [expectedParent],
        author: { name: input.author.name, email: input.author.email },
      }),
      201,
    );
    // The only call that changes what anyone sees; it refuses unless it fast-forwards.
    await this.#write(
      'PATCH',
      `/git/refs/heads/${branch}`,
      { sha: commit.sha, force: false },
      () => new StaleBranchError(),
    );
    return commit.sha;
  }

  async merge(source: string, sourceHead: string, target: string): Promise<void> {
    checkBranch(source);
    checkBranch(target);
    if (!SHA.test(sourceHead) || (await this.head(source)) !== sourceHead) {
      throw new MergeRefusedError(DRAFT_CHANGED);
    }
    const comparison = await this.#get<Comparison>(`/compare/${target}...${sourceHead}`);
    if (!comparison) throw new Error('Unbekannter Stand');
    if (comparison.behind_by > 0) throw new MergeRefusedError(LIVE_CHANGED);
    await this.#write(
      'PATCH',
      `/git/refs/heads/${target}`,
      { sha: sourceHead, force: false },
      () => new MergeRefusedError(LIVE_CHANGED),
    );
  }

  // ---- comparisons and history ----------------------------------------------------------

  async #compare(base: string, head: string): Promise<Comparison> {
    const comparison = await this.#get<Comparison>(
      `/compare/${revision(base)}...${revision(head)}`,
    );
    if (!comparison) throw new Error('Unbekannter Stand');
    return comparison;
  }

  async #files(sha: string): Promise<GitHubFile[]> {
    const commit = await this.#get<RestCommit>(`/commits/${sha}`, true);
    if (!commit) throw new Error('Unbekannter Stand');
    return commit.files ?? [];
  }

  async branches(prefix: string, base: string): Promise<{ name: string; ahead: number }[]> {
    if (!PREFIX.test(prefix)) throw new Error('Unbekannter Branch');
    const baseSha = await this.#resolve(base);
    const refs = (await this.#get<GitRef[]>(`/git/matching-refs/heads/${prefix}`)) ?? [];
    const found = refs
      .filter((ref) => ref.ref.startsWith(`refs/heads/${prefix}`))
      .map((ref) => ({ name: ref.ref.slice('refs/heads/'.length), sha: ref.object.sha }))
      .toSorted((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    return Promise.all(
      found.map(async ({ name, sha }) => ({
        name,
        ahead: (await this.#compare(baseSha, sha)).ahead_by,
      })),
    );
  }

  async diff(base: string, head: string): Promise<ChangedFile[]> {
    return ((await this.#compare(base, head)).files ?? []).map(changedFile);
  }

  async log(base: string, head: string, path?: string): Promise<{ id: string; subject: string }[]> {
    const commits = (await this.#compare(base, head)).commits.toReversed();
    const kept: RestCommit[] = [];
    for (const commit of commits) {
      if (path !== undefined) {
        const target = trimSlash(path);
        const files = await this.#files(commit.sha);
        const touches = files.some(
          (file) =>
            within(file.filename, target) ||
            (file.previous_filename !== undefined && within(file.previous_filename, target)),
        );
        if (!touches) continue;
      }
      kept.push(commit);
    }
    return kept.map((commit) => ({ id: commit.sha, subject: subject(commit.commit.message) }));
  }

  /** One page of the commits from `from` (newest first), optionally touching `path`. */
  async #listCommits(
    from: string,
    path: string | undefined,
    perPage: number,
    page: number,
  ): Promise<RestCommit[]> {
    const query = new URLSearchParams({ sha: from, per_page: String(perPage), page: String(page) });
    if (path !== undefined) query.set('path', path);
    return (await this.#get<RestCommit[]>(`/commits?${query.toString()}`)) ?? [];
  }

  async history(
    branch: string,
    options: { limit: number; path?: string; follow?: boolean },
  ): Promise<CommitInfo[]> {
    checkBranch(branch);
    const follow = options.follow === true;
    const found: CommitInfo[] = [];
    let from = branch;
    let path = options.path === undefined ? undefined : trimSlash(options.path);
    // Each pass lists `path` from `from`; a followed rename starts a new pass at its parent.
    walk: while (found.length < options.limit) {
      const perPage = Math.min(PAGE, options.limit - found.length);
      for (let page = 1; ; page += 1) {
        const commits = await this.#listCommits(from, path, perPage, page);
        for (const commit of commits) {
          const files = await this.#files(commit.sha);
          found.push({
            id: commit.sha,
            short: short(commit.sha),
            date: commit.commit.author.date,
            author: commit.commit.author.name,
            subject: subject(commit.commit.message),
            files: filesAt(files, path, follow),
          });
          if (found.length >= options.limit) break walk;
          const rename =
            follow && path !== undefined
              ? files.find((f) => f.status === 'renamed' && f.filename === path)
              : undefined;
          const parent = commit.parents[0]?.sha;
          if (rename?.previous_filename !== undefined) {
            if (!parent) break walk;
            from = parent;
            path = rename.previous_filename;
            continue walk;
          }
        }
        if (commits.length < perPage) break walk;
      }
    }
    return found;
  }

  async findCommit(
    branch: string,
    hex: string,
  ): Promise<{ id: string; short: string; subject: string } | undefined> {
    checkBranch(branch);
    if (!HEX.test(hex)) return undefined;
    const commit = await this.#get<RestCommit>(`/commits/${hex.toLowerCase()}`, true);
    if (!commit) return undefined;
    const comparison = await this.#get<Comparison>(`/compare/${commit.sha}...${branch}`);
    if (!comparison || comparison.behind_by !== 0) return undefined;
    return { id: commit.sha, short: short(commit.sha), subject: subject(commit.commit.message) };
  }

  /**
   * Like `git log --follow --name-only`: the commits touching `path` are listed, and only the
   * oldest of them is read, since a rename into `path` is where its history under that name starts.
   */
  async formerPaths(branch: string, path: string): Promise<string[]> {
    checkBranch(branch);
    const paths: string[] = [];
    let from = branch;
    let current = trimSlash(path);
    for (let hop = 0; hop <= MAX_RENAMES; hop += 1) {
      let oldest: RestCommit | undefined;
      for (let page = 1; ; page += 1) {
        const commits = await this.#listCommits(from, current, PAGE, page);
        oldest = commits.at(-1) ?? oldest;
        if (commits.length < PAGE) break;
      }
      if (!oldest) break;
      if (!paths.includes(current)) paths.push(current);
      const files = await this.#files(oldest.sha);
      const rename = files.find((f) => f.status === 'renamed' && f.filename === current);
      const parent = oldest.parents[0]?.sha;
      if (rename?.previous_filename === undefined || !parent) break;
      from = parent;
      current = rename.previous_filename;
    }
    return paths;
  }

  async changesOf(commit: string): Promise<FileChange[]> {
    if (!HEX.test(commit)) throw new Error('Unbekannter Stand');
    const info = await this.#get<RestCommit>(`/commits/${commit.toLowerCase()}`, true);
    if (!info) throw new Error('Unbekannter Stand');
    if (info.parents.length > 1) throw new MergeCommitError(`${info.sha} hat mehrere Eltern`);
    const at = await this.#snapshotOf(info.sha, info.sha);
    const parentSha = info.parents[0]?.sha;
    const parent = parentSha ? await this.#snapshotOf(parentSha, parentSha) : undefined;
    const before = async (path: string) => parent?.readBytes(path);
    const changes: FileChange[] = [];
    for (const file of info.files ?? []) {
      const path = file.filename;
      switch (file.status) {
        case 'renamed':
          // As two changes, like git's `--no-renames`: the old path goes, the new one comes.
          if (file.previous_filename !== undefined) {
            changes.push({
              path: file.previous_filename,
              before: await before(file.previous_filename),
              after: undefined,
            });
          }
          changes.push({ path, before: undefined, after: await at.readBytes(path) });
          break;
        case 'added':
        case 'copied':
          changes.push({ path, before: undefined, after: await at.readBytes(path) });
          break;
        case 'removed':
          changes.push({ path, before: await before(path), after: undefined });
          break;
        default:
          changes.push({ path, before: await before(path), after: await at.readBytes(path) });
      }
    }
    return changes.toSorted(byPath);
  }

  async buildState(branch: string, commit: string): Promise<BuildState> {
    checkBranch(branch);
    if (!SHA.test(commit)) return { state: 'pending' };
    const query = new URLSearchParams({ check_name: this.#checkName });
    const runs = await this.#get<CheckRuns>(
      `/commits/${commit}/check-runs?${query.toString()}`,
      true,
    );
    const run = runs?.check_runs[0];
    if (!run || run.status !== 'completed') return { state: 'pending' };
    if (run.conclusion === 'success') return { state: 'ok' };
    // Any other conclusion (failure, cancelled, timed_out, …) means the site was not built.
    const log = [run.output?.summary, run.output?.text].filter(Boolean).join('\n');
    return { state: 'failed', log };
  }
}
