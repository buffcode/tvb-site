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
import {
  deriveIndex,
  gitBlobSha,
  indexTree,
  type IndexEntry,
  type TreeIndex,
  type WrittenBlob,
} from './github/tree-index.ts';

/**
 * `ContentBackend` over the GitHub REST API (git database, commits, compare, check runs) and the
 * GraphQL mutation `updateRefs` (the compare-and-swap of a save). Uses
 * nothing but `fetch` through `GitHubClient`, so it runs in a Worker. Commits are built from a
 * base tree and land with one compare-and-swap of the ref, so a failed save leaves nothing behind.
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
/** Commit → tree ids stay cached for this many commits (80 bytes each). */
const COMMIT_TREE_ENTRIES = 256;
/** GitHub lists at most this many files of a compare, and this many compared commits. */
const MAX_FILES = 300;
const MAX_COMPARED_COMMITS = 250;
/** A commit's files come in pages of at most 100 (GitHub's documented `per_page` maximum for "Get a commit"). */
const COMMIT_FILES_PAGE = 100;
/** At most this many pages of a commit's files (3000 files) are read. */
const MAX_FILE_PAGES = 30;
/** Rename hops `formerPaths` follows at most. */
const MAX_RENAMES = 50;
const PAGE = 100;

const LIVE_CHANGED =
  'Die Live-Seite hat sich inzwischen geändert. Bitte den Entwurf verwerfen und die Änderung neu anlegen.';
const DRAFT_CHANGED =
  'Der Entwurf hat sich während der Prüfung geändert. Bitte erneut veröffentlichen.';

/** Moves refs only while they point at `beforeOid` (docs.github.com/en/graphql/reference/git). */
const UPDATE_REFS =
  'mutation($input: UpdateRefsInput!) { updateRefs(input: $input) { clientMutationId } }';

interface GitRef {
  ref: string;
  object: { sha: string };
}

interface GitTree {
  tree: IndexEntry[];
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
/** A surrogate that is not part of a pair (`String.prototype.isWellFormed` is ES2024). */
const LONE_SURROGATE = /\p{Surrogate}/u;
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

/**
 * An error for a GitHub refusal that names neither the path nor GitHub's message. Not for users:
 * tools log it and answer with their own German message (`guarded`, `saveFailed`).
 */
const refused = (method: string, status: number): Error =>
  new Error(`GitHub refused ${method} with ${status}`);

/** A success without the expected body: GitHub answered something we cannot use. */
function required<T>(value: T | undefined): T {
  if (value === undefined) throw outage({ reason: 'server', endpoint: 'repo' });
  return value;
}

/** GitHub cuts the files of a compare at 300 (no paging): a full list would be silently wrong. */
function allFiles(files: GitHubFile[] | undefined): GitHubFile[] {
  const list = files ?? [];
  if (list.length >= MAX_FILES) throw new Error('GitHub listed too many changed files to be sure');
  return list;
}

/** The caches every view of one backend shares: commits, trees and blobs never change. */
interface SharedCaches {
  trees: Lru<TreeIndex>;
  commitTrees: Lru<string>;
  blobs: Lru<Uint8Array>;
  repositoryId?: string;
}

/** Network errors and 5xx answers may pass on their own; nothing else does. */
const transient = (error: unknown): boolean =>
  error instanceof BackendUnavailableError &&
  (error.diagnostics?.reason === 'server' || error.diagnostics?.reason === 'network');

export class GitHubBackend implements ContentBackend {
  readonly #client: GitHubClient;
  readonly #checkName: string;
  #caches: SharedCaches = {
    trees: new Lru<TreeIndex>(SNAPSHOT_CACHE_ENTRIES),
    commitTrees: new Lru<string>(COMMIT_TREE_ENTRIES),
    blobs: new Lru<Uint8Array>(BLOB_CACHE_ENTRIES, BLOB_CACHE_BYTES),
  };
  /** Branch heads seen by this view; only a scoped view (one tool call) keeps them. */
  #heads: Map<string, string | undefined> | undefined;
  /** No remote to sync with: GitHub is the store itself. */
  readonly syncError: string | undefined = undefined;

  constructor(options: { client: GitHubClient; checkName?: string }) {
    this.#client = options.client;
    this.#checkName = options.checkName ?? 'build';
  }

  /**
   * A view for one tool call: shares the caches of commits, trees and blobs, and also remembers
   * branch heads it read. Every call that moves a ref forgets them (and learns the new head when
   * it succeeds); `commit` always reads the head itself before it builds on it. `client` gives the
   * view its own client (a Worker request with its own `fetch` and token function); the caches
   * hold nothing but immutable git objects, so sharing them across clients is safe.
   */
  scoped(options: { client?: GitHubClient } = {}): GitHubBackend {
    const client = options.client ?? this.#client;
    const view = new GitHubBackend({ client, checkName: this.#checkName });
    view.#caches = this.#caches;
    view.#heads = new Map();
    return view;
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
    const { trees, commitTrees } = this.#caches;
    const cached = trees.get(commit);
    if (cached) return cached;
    // A tree read by commit id answers with the commit id as `sha`; the tree id comes from the commit.
    const treeSha =
      commitTrees.get(commit) ?? (await this.#get<GitCommit>(`/git/commits/${commit}`))?.tree.sha;
    if (!treeSha) throw new Error('Unbekannter Stand');
    commitTrees.set(commit, treeSha);
    const tree = await this.#get<GitTree>(`/git/trees/${treeSha}?recursive=1`);
    if (!tree) throw new Error('Unbekannter Stand');
    if (tree.truncated) throw outage({ reason: 'server', endpoint: 'repo' });
    const index = indexTree(treeSha, tree.tree);
    trees.set(commit, index);
    return index;
  }

  async #blob(sha: string): Promise<Uint8Array> {
    const cached = this.#caches.blobs.get(sha);
    if (cached) return cached.slice();
    const blob = required(await this.#get<GitBlob>(`/git/blobs/${sha}`));
    const bytes =
      blob.encoding === 'base64' ? fromBase64(blob.content) : encoder.encode(blob.content);
    this.#caches.blobs.set(sha, bytes, bytes.length);
    return bytes.slice();
  }

  /** The repository's GraphQL node id (asked once, it never changes). */
  async #repositoryId(): Promise<string> {
    this.#caches.repositoryId ??= required(await this.#get<{ node_id: string }>('')).node_id;
    return this.#caches.repositoryId;
  }

  async #snapshotOf(commit: string, ref: string): Promise<Snapshot> {
    const index = await this.#tree(commit);
    const blobAt = (path: string): IndexEntry | undefined => {
      const entry = index.entries.get(path);
      return entry?.type === 'blob' ? entry : undefined;
    };
    const readBytes = async (path: string): Promise<Uint8Array | undefined> => {
      const entry = blobAt(path);
      return entry?.sha === undefined ? undefined : this.#blob(entry.sha);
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

  /** The head as GitHub has it now, never from the view's memory; remembered for later reads. */
  async #fetchHead(branch: string): Promise<string | undefined> {
    checkBranch(branch);
    const head = (await this.#get<GitRef>(`/git/ref/heads/${branch}`))?.object.sha;
    this.#heads?.set(branch, head);
    return head;
  }

  /** Runs a call that moves refs: the view forgets every head first and on any error. */
  async #movingRefs<T>(run: () => Promise<T>): Promise<T> {
    this.#heads?.clear();
    try {
      return await run();
    } catch (error) {
      this.#heads?.clear();
      throw error;
    }
  }

  async head(branch: string): Promise<string | undefined> {
    checkBranch(branch);
    if (this.#heads?.has(branch)) return this.#heads.get(branch);
    return this.#fetchHead(branch);
  }

  async snapshot(branch: string): Promise<Snapshot | undefined> {
    const head = await this.head(branch);
    return head === undefined ? undefined : this.#snapshotOf(head, branch);
  }

  async snapshotAt(commit: string): Promise<Snapshot> {
    return this.#snapshotOf(await this.#resolve(commit), commit);
  }

  // ---- branches -------------------------------------------------------------------------

  createBranch(name: string, from: string): Promise<void> {
    return this.#movingRefs(async () => {
      if (!DRAFT.test(name)) throw new Error('Unbekannter Branch');
      const sha = await this.#resolve(from);
      try {
        await this.#client.write('POST', '/git/refs', { ref: `refs/heads/${name}`, sha });
        this.#heads?.set(name, sha);
      } catch (error) {
        if (!(error instanceof GitHubConflict)) throw error;
        // The branch exists already (created before, or by a concurrent request): nothing to do.
        if ((await this.#fetchHead(name)) === undefined) throw refused('POST', error.status);
      }
    });
  }

  deleteBranch(name: string): Promise<void> {
    return this.#movingRefs(async () => {
      if (name === 'main') throw new Error('Der Hauptzweig main kann nicht gelöscht werden');
      if (!DRAFT.test(name)) throw new Error('Unbekannter Branch');
      try {
        await this.#client.write('DELETE', `/git/refs/heads/${name}`);
      } catch (error) {
        if (!(error instanceof GitHubConflict)) throw error;
        // GitHub answers 422 for a ref that does not exist: already deleted, nothing to do.
        if ((await this.#fetchHead(name)) !== undefined) throw refused('DELETE', error.status);
      }
      this.#heads?.set(name, undefined);
    });
  }

  resetBranch(name: string, to: string): Promise<void> {
    return this.#movingRefs(async () => {
      if (!DRAFT.test(name)) throw new Error('Unbekannter Branch');
      const sha = await this.#resolve(to);
      await this.#write('PATCH', `/git/refs/heads/${name}`, { sha, force: true });
      this.#heads?.set(name, sha);
    });
  }

  // ---- commit and merge -----------------------------------------------------------------

  commit(input: CommitInput): Promise<string> {
    return this.#movingRefs(() => this.#commit(input));
  }

  async #commit(input: CommitInput): Promise<string> {
    const { branch, expectedParent } = input;
    checkBranch(branch);
    for (const path of [...input.writes.map((w) => w.path), ...input.deletes]) checkPath(path);
    if ((await this.#fetchHead(branch)) !== expectedParent) throw new StaleBranchError();
    if (input.writes.length === 0 && input.deletes.length === 0) return expectedParent;

    const base = await this.#tree(expectedParent);
    // The last write of a path wins; a written path is no delete.
    const writes = new Map(input.writes.map((write) => [write.path, write.content]));
    const deletes = [...new Set(input.deletes)].filter(
      (path) => !writes.has(path) && base.entries.get(path)?.type === 'blob',
    );
    if (writes.size === 0 && deletes.length === 0) return expectedParent;

    const entries: Record<string, unknown>[] = [];
    const written: WrittenBlob[] = [];
    const seedable = [...writes.values()].every(
      (content) => typeof content !== 'string' || !LONE_SURROGATE.test(content),
    );
    for (const [path, content] of writes) {
      const existing = base.entries.get(path);
      const mode = existing?.type === 'blob' && existing.mode === '100755' ? '100755' : '100644';
      const bytes = typeof content === 'string' ? encoder.encode(content) : content;
      let sha: string;
      if (typeof content === 'string') {
        // Sent inline; its id is git's blob id, so the saved text needs no request to read back.
        sha = await gitBlobSha(bytes);
        entries.push({ path, mode, type: 'blob', content });
      } else {
        sha = required(
          await this.#write<{ sha: string }>('POST', '/git/blobs', {
            content: toBase64(content),
            encoding: 'base64',
          }),
        ).sha;
        entries.push({ path, mode, type: 'blob', sha });
      }
      if (seedable) this.#caches.blobs.set(sha, bytes.slice(), bytes.length);
      written.push({ path, mode, sha, size: bytes.length });
    }
    for (const path of deletes) entries.push({ path, mode: '100644', type: 'blob', sha: null });

    const tree = required(
      await this.#write<{ sha: string }>('POST', '/git/trees', {
        base_tree: base.sha,
        tree: entries,
      }),
    );
    if (tree.sha === base.sha) return expectedParent;
    const commit = required(
      await this.#write<{ sha: string; tree: { sha: string } }>('POST', '/git/commits', {
        message: input.message,
        tree: tree.sha,
        parents: [expectedParent],
        author: { name: input.author.name, email: input.author.email },
      }),
    );
    await this.#swapRef(branch, expectedParent, commit.sha);
    this.#heads?.set(branch, commit.sha);
    this.#caches.commitTrees.set(commit.sha, commit.tree.sha);
    // Only when every text is well-formed UTF-16: a lone surrogate cannot be sent as UTF-8 as it
    // is, so the blob GitHub stores may differ from the one computed here.
    if (seedable) {
      const derived = deriveIndex(base, commit.tree.sha, written, deletes);
      if (derived) this.#caches.trees.set(commit.sha, derived);
    }
    return commit.sha;
  }

  /**
   * The only call of a save that changes what anyone sees: GraphQL `updateRefs` moves the branch
   * from `expectedParent` to `commit` only while it still points at `expectedParent` (a real
   * compare-and-swap). A REST fast-forward would also accept a branch that was reset backwards
   * (discarded) meanwhile and bring the discarded commits back.
   *
   * A network error here may hide a successful update; a retry then finds the branch moved
   * (StaleBranchError) or its content unchanged, so nothing is lost.
   */
  async #swapRef(branch: string, expectedParent: string, commit: string): Promise<void> {
    let result: Awaited<ReturnType<GitHubClient['graphql']>>;
    try {
      result = await this.#client.graphql(UPDATE_REFS, {
        input: {
          repositoryId: await this.#repositoryId(),
          refUpdates: [
            {
              name: `refs/heads/${branch}`,
              beforeOid: expectedParent,
              afterOid: commit,
              force: false,
            },
          ],
        },
      });
    } catch (error) {
      if (!(error instanceof GitHubConflict)) throw error;
      // Like a refused write: GitHub's message stays out; the head tells what happened.
      if (await this.#checkSwap(branch, expectedParent, commit)) return;
      throw refused('POST', error.status);
    }
    if (!result.errors?.length) return;
    // GitHub's error names the ref; it stays out of ours. Why it refused shows in the head.
    if (await this.#checkSwap(branch, expectedParent, commit)) return;
    // The head did not move: GitHub refused us, not the update. Only the type is passed on.
    const types = result.errors.map((error) => error.type);
    if (types.includes('RATE_LIMITED')) throw outage({ reason: 'rate-limit', endpoint: 'repo' });
    if (types.includes('FORBIDDEN')) throw outage({ reason: 'forbidden', endpoint: 'repo' });
    throw new Error('GitHub refused the ref update');
  }

  /**
   * After a refused ref update: true when the branch is at `commit` after all; StaleBranchError
   * when it moved elsewhere; false when it still points at `expectedParent`.
   */
  async #checkSwap(branch: string, expectedParent: string, commit: string): Promise<boolean> {
    const now = await this.#fetchHead(branch);
    if (now === commit) return true;
    if (now !== expectedParent) throw new StaleBranchError();
    return false;
  }

  merge(source: string, sourceHead: string, target: string): Promise<void> {
    return this.#movingRefs(async () => {
      checkBranch(source);
      if (target !== 'main') throw new Error('Veröffentlicht wird nur nach main');
      if (!SHA.test(sourceHead) || (await this.#fetchHead(source)) !== sourceHead) {
        throw new MergeRefusedError(DRAFT_CHANGED);
      }
      const comparison = await this.#get<Comparison>(`/compare/${target}...${sourceHead}`);
      if (!comparison) throw new Error('Unbekannter Stand');
      if (comparison.behind_by > 0) throw new MergeRefusedError(LIVE_CHANGED);
      // main only ever moves forward, so a fast-forward check is enough here.
      await this.#write(
        'PATCH',
        `/git/refs/heads/${target}`,
        { sha: sourceHead, force: false },
        () => new MergeRefusedError(LIVE_CHANGED),
      );
      this.#heads?.set(target, sourceHead);
    });
  }

  // ---- comparisons and history ----------------------------------------------------------

  async #compare(base: string, head: string): Promise<Comparison> {
    const comparison = await this.#get<Comparison>(
      `/compare/${revision(base)}...${revision(head)}`,
    );
    if (!comparison) throw new Error('Unbekannter Stand');
    return comparison;
  }

  /** A commit with all its files: GitHub pages them by 100, read up to 3000. Unknown → undefined. */
  async #commitWithFiles(rev: string): Promise<RestCommit | undefined> {
    const pageOf = (sha: string, page: number) =>
      this.#get<RestCommit>(`/commits/${sha}?per_page=${COMMIT_FILES_PAGE}&page=${page}`, true);
    const first = await pageOf(rev, 1);
    if (!first) return undefined;
    let last = first.files ?? [];
    const files = [...last];
    // A full page may be followed by more; a short one is the last.
    for (let page = 2; last.length >= COMMIT_FILES_PAGE; page += 1) {
      if (page > MAX_FILE_PAGES) throw new Error('GitHub listed too many changed files to be sure');
      last = (await pageOf(first.sha, page))?.files ?? [];
      files.push(...last);
    }
    return { ...first, files };
  }

  async #files(sha: string): Promise<GitHubFile[]> {
    const commit = await this.#commitWithFiles(sha);
    if (!commit) throw new Error('Unbekannter Stand');
    return commit.files ?? [];
  }

  async branches(prefix: string, base: string): Promise<{ name: string; ahead: number }[]> {
    if (!PREFIX.test(prefix)) throw new Error('Unbekannter Branch');
    const baseSha = await this.#resolve(base);
    // Asked without the trailing slash (`heads/draft`), filtered to the prefix below.
    const refs = (await this.#get<GitRef[]>(`/git/matching-refs/heads/${trimSlash(prefix)}`)) ?? [];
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
    return allFiles((await this.#compare(base, head)).files).map(changedFile);
  }

  async log(base: string, head: string, path?: string): Promise<{ id: string; subject: string }[]> {
    const compared = (await this.#compare(base, head)).commits;
    if (compared.length >= MAX_COMPARED_COMMITS) {
      throw new Error('GitHub listed too many commits to be sure');
    }
    const commits = compared.toReversed();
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
    const info = await this.#commitWithFiles(commit.toLowerCase());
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
    // success, neutral and skipped let the check pass (GitHub shows them green); failure,
    // cancelled, timed_out, action_required and anything else mean the site was not built.
    if (
      run.conclusion === 'success' ||
      run.conclusion === 'neutral' ||
      run.conclusion === 'skipped'
    ) {
      return { state: 'ok' };
    }
    const log = [run.output?.summary, run.output?.text].filter(Boolean).join('\n');
    return { state: 'failed', log };
  }
}
