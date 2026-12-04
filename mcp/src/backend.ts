import { SourceUnavailableError, type ContentSource } from '@tvb/schema';

/**
 * The content of one branch at one commit. A draft snapshot of `LocalGitBackend` reads the draft's
 * worktree, which equals the head while the worktree is clean (between commits); a snapshot from
 * `snapshotAt` reads the commit itself.
 */
export interface Snapshot extends ContentSource {
  readonly ref: string;
  readonly commit: string;
  /** Bytes of a file (media); undefined when it does not exist. */
  readBytes(path: string): Promise<Uint8Array | undefined>;
}

export interface Author {
  name: string;
  email: string;
}

export interface FileWrite {
  path: string;
  content: string | Uint8Array;
}

export interface CommitInput {
  branch: string;
  expectedParent: string;
  author: Author;
  message: string;
  writes: FileWrite[];
  deletes: string[];
}

export interface ChangedFile {
  status: 'A' | 'M' | 'D' | 'R';
  path: string;
  oldPath?: string;
}

export interface CommitInfo {
  id: string;
  short: string;
  /** ISO 8601 with offset */
  date: string;
  author: string;
  subject: string;
  files: ChangedFile[];
}

export interface FileChange {
  path: string;
  before: Uint8Array | undefined;
  after: Uint8Array | undefined;
}

export type BuildState = { state: 'pending' } | { state: 'ok' } | { state: 'failed'; log: string };

/** The branch head is not the expected parent: someone else committed meanwhile. */
export class StaleBranchError extends Error {}

/**
 * A failed commit could not be rolled back: the branch's working state may hold part of the
 * changes. `cause` is the error that made the commit fail.
 */
export class RollbackFailedError extends Error {}

/** A commit with more than one parent; its changes have no single inverse. */
export class MergeCommitError extends Error {}

/** `merge` refused; the message is German and safe to show. */
export class MergeRefusedError extends Error {}

/**
 * Why a backend was unavailable, for operators: never a secret, a path or a remote message.
 * `auth`: credentials refused; `forbidden`: a permission is missing; `server`: an error or
 * malformed answer of the server; `network`: no answer; `rate-limit`: too many requests.
 */
export interface BackendDiagnostics {
  reason: 'auth' | 'forbidden' | 'server' | 'network' | 'rate-limit';
  status?: number;
  endpoint?: 'access_tokens' | 'repo';
  /** `name` of a network error (its message may quote the request). */
  errorName?: string;
}

/**
 * The storage could not be reached; the message is German and safe to show. A
 * `SourceUnavailableError`, so `loadContent` passes it on instead of reporting unreadable files.
 */
export class BackendUnavailableError extends SourceUnavailableError {
  readonly diagnostics: BackendDiagnostics | undefined;
  constructor(message: string, diagnostics?: BackendDiagnostics) {
    super(message);
    this.name = 'BackendUnavailableError';
    this.diagnostics = diagnostics;
  }
}

export interface ContentBackend {
  /** Current head of a branch; undefined when the branch does not exist. */
  head(branch: string): Promise<string | undefined>;
  /** Content of a branch at its head; undefined when the branch does not exist. */
  snapshot(branch: string): Promise<Snapshot | undefined>;
  /** Content at any commit (history, revert); slower, read few files. */
  snapshotAt(commit: string): Promise<Snapshot>;
  createBranch(name: string, from: string): Promise<void>;
  /** Removes a draft branch (admin discard of someone else's draft). */
  deleteBranch(name: string): Promise<void>;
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
  history(
    branch: string,
    options: { limit: number; path?: string; follow?: boolean },
  ): Promise<CommitInfo[]>;
  /** A commit of `branch` for a hex prefix; undefined when unknown or not on the branch. */
  findCommit(
    branch: string,
    hex: string,
  ): Promise<{ id: string; short: string; subject: string } | undefined>;
  /** Paths a file had over its history (renames), newest first. */
  formerPaths(branch: string, path: string): Promise<string[]>;
  /** File contents before and after one commit (for revert); throws `MergeCommitError` for a merge commit. */
  changesOf(commit: string): Promise<FileChange[]>;
  /** Build state of a branch head. */
  buildState(branch: string, commit: string): Promise<BuildState>;
  /** Message of the last failed push to the remote; undefined when the last push worked or there is none. */
  readonly syncError: string | undefined;
}
