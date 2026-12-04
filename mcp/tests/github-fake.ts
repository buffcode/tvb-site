import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FetchLike, GitHubRepo } from '../src/github/client.ts';
import { TEMPLATE_DIR } from './helpers.ts';

/**
 * A fake of the GitHub REST API endpoints `GitHubBackend` uses (and GraphQL `updateRefs`), backed by a local bare repo so
 * the semantics (fast-forward checks, renames, merge bases) come from real git. Test helper only.
 */

export interface FakeCheckRun {
  status: 'queued' | 'in_progress' | 'completed';
  conclusion?:
    | 'success'
    | 'failure'
    | 'neutral'
    | 'skipped'
    | 'cancelled'
    | 'timed_out'
    | 'action_required';
  output?: { summary?: string; text?: string };
  /** Check name; defaults to `build`. */
  name?: string;
}

export interface GitHubFake {
  fetch: FetchLike;
  repo: GitHubRepo;
  /** The bare repo; its temporary parent directory holds nothing else. */
  bareDir: string;
  /** The check run GitHub reports for `sha` (replaces an earlier one of the same name). */
  setCheckRun(sha: string, run: FakeCheckRun): void;
  /** Removes the bare repo and its temporary directory. */
  close(): Promise<void>;
  /** Puts a merge commit (side commit + main commit + merge) on main; returns its sha. */
  addMergeCommitToMain(): Promise<string>;
}

const REPO: GitHubRepo = { owner: 'tvb', repo: 'tvb-content' };
/** GraphQL node id of the repository, as `GET /repos/{owner}/{repo}` gives it. */
const NODE_ID = 'R_fakeTvbContent';
const SHA = /^[0-9a-f]{40}$/;
/** Names and shas the fake resolves; keeps options and revision syntax out of git's argv. */
const SAFE_REV = /^[A-Za-z0-9_][A-Za-z0-9._/-]*$/;
const FAKE_IDENTITY = { name: 'GitHub Fake', email: 'fake@localhost' };
const DOCS = 'https://docs.github.com/rest';

class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const notFound = () => new HttpError(404, 'Not Found');
const invalid = (message: string) => new HttpError(422, message);

interface GitResult {
  stdout: Buffer;
  code: number;
}

/** The test process's environment without `GIT_*` variables (GIT_DIR, GIT_INDEX_FILE, …). */
const cleanEnv = (): Record<string, string | undefined> =>
  Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));

/**
 * Runs git in `gitDir` without a shell; never reads the user's or system's git config nor any
 * inherited `GIT_*` variable.
 */
function runGit(
  gitDir: string,
  args: string[],
  options: { input?: Buffer | string; env?: Record<string, string> } = {},
): Promise<GitResult> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      'git',
      ['--git-dir', gitDir, '-c', 'core.autocrlf=false', ...args],
      {
        encoding: 'buffer',
        maxBuffer: 256 * 1024 * 1024,
        env: {
          ...cleanEnv(),
          GIT_CONFIG_NOSYSTEM: '1',
          GIT_CONFIG_GLOBAL: '/dev/null',
          GIT_COMMITTER_NAME: FAKE_IDENTITY.name,
          GIT_COMMITTER_EMAIL: FAKE_IDENTITY.email,
          GIT_AUTHOR_NAME: FAKE_IDENTITY.name,
          GIT_AUTHOR_EMAIL: FAKE_IDENTITY.email,
          ...options.env,
        },
      },
      (error, stdout, stderr) => {
        if (error && typeof error.code !== 'number') {
          reject(new Error(`git ${args[0]}: ${String(stderr)}`));
          return;
        }
        resolve({ stdout, code: error ? Number(error.code) : 0 });
      },
    );
    // git may exit before it reads its input (e.g. on a bad object): the exit code tells.
    child.stdin?.on('error', () => undefined);
    if (options.input === undefined) child.stdin?.end();
    else child.stdin?.end(options.input);
  });
}

/** Git with a zero exit code required; stdout as trimmed text. */
async function gitText(gitDir: string, args: string[], options?: Parameters<typeof runGit>[2]) {
  const result = await runGit(gitDir, args, options);
  if (result.code !== 0) throw new Error(`git ${args[0]} exited with ${result.code}`);
  return result.stdout.toString('utf8').trim();
}

const isoUtc = (date: string): string => new Date(date).toISOString().replace(/\.\d{3}Z$/, 'Z');

/** Base64 wrapped at 60 characters per line, as GitHub's blob API returns it. */
function wrappedBase64(bytes: Buffer): string {
  const flat = bytes.toString('base64');
  let out = '';
  for (let i = 0; i < flat.length; i += 60) out += `${flat.slice(i, i + 60)}\n`;
  return out;
}

const json = (status: number, body: unknown): Response =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: body === undefined ? {} : { 'content-type': 'application/json; charset=utf-8' },
  });

interface CommitInfo {
  sha: string;
  tree: string;
  parents: string[];
  author: { name: string; email: string; date: string };
  committer: { name: string; email: string; date: string };
  message: string;
}

interface FileChange {
  sha: string;
  filename: string;
  status: 'added' | 'modified' | 'removed' | 'renamed' | 'copied' | 'changed';
  previous_filename?: string;
}

const STATUS: Record<string, FileChange['status']> = {
  A: 'added',
  M: 'modified',
  D: 'removed',
  R: 'renamed',
  C: 'copied',
  T: 'changed',
};

const ZERO = '0'.repeat(40);

/** A relative path without empty, `.`, `..` or `.git` segments and without control characters. */
const validPath = (path: string): boolean =>
  // oxlint-disable-next-line no-control-regex -- control characters are exactly what is refused
  !/[\u0000-\u001f]/.test(path) &&
  path.split('/').every((part) => part !== '' && part !== '.' && part !== '..' && part !== '.git');

const refBody = (ref: string, sha: string) => ({
  ref,
  object: { sha, type: 'commit' },
});

const gitCommitBody = (info: CommitInfo) => ({
  sha: info.sha,
  author: info.author,
  committer: info.committer,
  message: info.message,
  tree: { sha: info.tree },
  parents: info.parents.map((sha) => ({ sha })),
});

const restCommitBody = (info: CommitInfo) => ({
  sha: info.sha,
  commit: {
    author: info.author,
    committer: info.committer,
    message: info.message,
    tree: { sha: info.tree },
  },
  parents: info.parents.map((sha) => ({ sha })),
});

/** A commit author or committer from a request body, the fake identity filling gaps. */
const person = (value: unknown) => {
  const p = (value ?? {}) as { name?: unknown; email?: unknown; date?: unknown };
  return {
    name: typeof p.name === 'string' ? p.name : FAKE_IDENTITY.name,
    email: typeof p.email === 'string' ? p.email : FAKE_IDENTITY.email,
    date: typeof p.date === 'string' ? p.date : undefined,
  };
};

/** Creates a bare repo whose main holds `template` and returns a fetch answering for it. */
export async function githubFake(options: { template?: string } = {}): Promise<GitHubFake> {
  const root = await mkdtemp(join(tmpdir(), 'tvb-github-fake-'));
  const bareDir = join(root, 'tvb-content.git');
  const git = (args: string[], opts?: Parameters<typeof runGit>[2]) => gitText(bareDir, args, opts);
  await gitText(bareDir, ['init', '-q', '--bare', '-b', 'main', bareDir]);

  /** Runs `body` with a temporary index file; the file is removed afterwards. */
  const withIndex = async <T>(body: (env: Record<string, string>) => Promise<T>): Promise<T> => {
    const dir = await mkdtemp(join(root, 'index-'));
    try {
      return await body({ GIT_INDEX_FILE: join(dir, 'index') });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };

  const close = () => rm(root, { recursive: true, force: true });
  try {
    const seedTree = await withIndex(async (env) => {
      const workTree = options.template ?? TEMPLATE_DIR;
      await git(['--work-tree', workTree, 'add', '-A'], { env });
      return git(['write-tree'], { env });
    });
    const seed = await git(['commit-tree', seedTree, '-m', 'Vorlage'], {
      env: { GIT_AUTHOR_NAME: 'Vorlage', GIT_AUTHOR_EMAIL: 'vorlage@localhost' },
    });
    await git(['update-ref', 'refs/heads/main', seed, '']);
  } catch (error) {
    await close();
    throw error;
  }

  const checkRuns = new Map<string, Map<string, FakeCheckRun>>();

  // ---- git primitives -------------------------------------------------------------------

  /** The object `rev` names peeled to `type`, or undefined. */
  async function resolve(rev: string, type: 'commit' | 'tree'): Promise<string | undefined> {
    if (!SAFE_REV.test(rev) || rev.includes('..')) return undefined;
    const result = await runGit(bareDir, ['rev-parse', '--verify', '-q', `${rev}^{${type}}`]);
    return result.code === 0 ? result.stdout.toString('utf8').trim() : undefined;
  }

  async function objectType(sha: string): Promise<string | undefined> {
    if (!SHA.test(sha)) return undefined;
    const result = await runGit(bareDir, ['cat-file', '-t', sha]);
    return result.code === 0 ? result.stdout.toString('utf8').trim() : undefined;
  }

  async function refSha(ref: string): Promise<string | undefined> {
    const result = await runGit(bareDir, ['rev-parse', '--verify', '-q', ref]);
    return result.code === 0 ? result.stdout.toString('utf8').trim() : undefined;
  }

  async function validRef(ref: string): Promise<boolean> {
    return (
      ref.startsWith('refs/heads/') && (await runGit(bareDir, ['check-ref-format', ref])).code === 0
    );
  }

  async function isAncestor(ancestor: string, descendant: string): Promise<boolean> {
    return (
      (await runGit(bareDir, ['merge-base', '--is-ancestor', ancestor, descendant])).code === 0
    );
  }

  /** The commit as stored: headers parsed, the message byte for byte. */
  async function commitInfo(sha: string): Promise<CommitInfo> {
    const raw = (await runGit(bareDir, ['cat-file', 'commit', sha])).stdout.toString('utf8');
    const split = raw.indexOf('\n\n');
    const headers = (split === -1 ? raw : raw.slice(0, split)).split('\n');
    const message = split === -1 ? '' : raw.slice(split + 2);
    const header = (name: string) =>
      headers
        .filter((line) => line.startsWith(`${name} `))
        .map((line) => line.slice(name.length + 1));
    const signature = (name: string) => {
      const match = /^(.*) <(.*)> (\d+) [+-]\d{4}$/.exec(header(name)[0] ?? '');
      if (!match) throw new Error(`commit ${sha} has no ${name}`);
      return {
        name: match[1]!,
        email: match[2]!,
        date: isoUtc(new Date(Number(match[3]) * 1000).toISOString()),
      };
    };
    return {
      sha,
      tree: header('tree')[0]!,
      parents: header('parent'),
      author: signature('author'),
      committer: signature('committer'),
      message,
    };
  }

  /** Changed files between two trees (`from` undefined: against the empty tree), renames found. */
  async function changes(from: string | undefined, to: string): Promise<FileChange[]> {
    const args = from
      ? ['diff-tree', '-r', '-M', '--raw', '-z', '--no-abbrev', from, to]
      : ['diff-tree', '-r', '-M', '--raw', '-z', '--no-abbrev', '--root', to];
    const fields = (await runGit(bareDir, args)).stdout.toString('utf8').split('\0');
    const files: FileChange[] = [];
    let i = 0;
    // With `--root` and a single commit, diff-tree prints the commit id first.
    if (!from && SHA.test(fields[0] ?? '')) i = 1;
    while (i < fields.length && fields[i]) {
      const [, , oldSha, newSha, code] = fields[i]!.slice(1).split(' ');
      const letter = code!.charAt(0);
      const status = STATUS[letter] ?? 'changed';
      if (letter === 'R' || letter === 'C') {
        files.push({
          sha: newSha!,
          filename: fields[i + 2]!,
          status,
          previous_filename: fields[i + 1]!,
        });
        i += 3;
      } else {
        files.push({ sha: newSha === ZERO ? oldSha! : newSha!, filename: fields[i + 1]!, status });
        i += 2;
      }
    }
    return files;
  }

  async function treeEntries(treeish: string, recursive: boolean) {
    const args = recursive
      ? ['ls-tree', '-r', '-t', '-l', '-z', treeish]
      : ['ls-tree', '-l', '-z', treeish];
    const out = (await runGit(bareDir, args)).stdout.toString('utf8');
    return out
      .split('\0')
      .filter(Boolean)
      .map((line) => {
        const tab = line.indexOf('\t');
        const [mode, type, sha, size] = line.slice(0, tab).split(/ +/);
        const path = line.slice(tab + 1);
        return type === 'blob'
          ? { path, mode: mode!, type, sha: sha!, size: Number(size) }
          : { path, mode: mode!, type: type!, sha: sha! };
      });
  }

  // ---- endpoints ------------------------------------------------------------------------

  async function getRef(branch: string): Promise<Response> {
    const ref = `refs/heads/${branch}`;
    const sha = (await validRef(ref)) ? await refSha(ref) : undefined;
    if (!sha) throw notFound();
    return json(200, refBody(ref, sha));
  }

  async function matchingRefs(prefix: string): Promise<Response> {
    const out = await git(['for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads/']);
    const refs = out
      .split('\n')
      .filter(Boolean)
      .map((line) => line.split(' ') as [string, string])
      .filter(([ref]) => ref.startsWith(`refs/${prefix}`))
      .map(([ref, sha]) => refBody(ref, sha));
    return json(200, refs);
  }

  async function createRef(body: { ref?: unknown; sha?: unknown }): Promise<Response> {
    const { ref, sha } = body;
    if (typeof ref !== 'string' || !(await validRef(ref))) {
      throw invalid('Reference name is not valid');
    }
    if (typeof sha !== 'string' || (await objectType(sha)) !== 'commit') {
      throw invalid('Object does not exist');
    }
    // An empty old value makes git refuse when the ref exists, atomically.
    const result = await runGit(bareDir, ['update-ref', ref, sha, '']);
    if (result.code !== 0) throw invalid('Reference already exists');
    return json(201, refBody(ref, sha));
  }

  async function updateRef(
    branch: string,
    body: { sha?: unknown; force?: unknown },
  ): Promise<Response> {
    const ref = `refs/heads/${branch}`;
    const old = (await validRef(ref)) ? await refSha(ref) : undefined;
    if (!old) throw invalid('Reference does not exist');
    const { sha } = body;
    if (typeof sha !== 'string' || (await objectType(sha)) !== 'commit') {
      throw invalid('Object does not exist');
    }
    if (body.force !== true && !(await isAncestor(old, sha))) {
      throw invalid('Update is not a fast forward');
    }
    const result = await runGit(bareDir, ['update-ref', ref, sha, old]);
    if (result.code !== 0) throw invalid('Update is not a fast forward');
    return json(200, refBody(ref, sha));
  }

  async function deleteRef(branch: string): Promise<Response> {
    const ref = `refs/heads/${branch}`;
    const old = (await validRef(ref)) ? await refSha(ref) : undefined;
    if (!old) throw invalid('Reference does not exist');
    if (branch === 'main') throw invalid('Cannot delete the default branch');
    await git(['update-ref', '-d', ref, old]);
    return json(204, undefined);
  }

  async function getTree(rev: string, recursive: boolean): Promise<Response> {
    const tree = await resolve(rev, 'tree');
    if (!tree) throw notFound();
    // GitHub echoes the id it was asked for: a commit id gives the commit id, not the tree's.
    const sha = SHA.test(rev) ? rev : tree;
    return json(200, { sha, tree: await treeEntries(tree, recursive), truncated: false });
  }

  async function getBlob(sha: string): Promise<Response> {
    if ((await objectType(sha)) !== 'blob') throw notFound();
    const bytes = (await runGit(bareDir, ['cat-file', 'blob', sha])).stdout;
    return json(200, {
      sha,
      size: bytes.length,
      content: wrappedBase64(bytes),
      encoding: 'base64',
    });
  }

  async function writeBlob(bytes: Buffer): Promise<string> {
    return git(['hash-object', '-w', '--no-filters', '--stdin'], { input: bytes });
  }

  async function createBlob(body: { content?: unknown; encoding?: unknown }): Promise<Response> {
    if (typeof body.content !== 'string') throw invalid('Invalid request.');
    const encoding = body.encoding ?? 'utf-8';
    if (encoding !== 'utf-8' && encoding !== 'base64') throw invalid('Invalid request.');
    const bytes = Buffer.from(body.content, encoding === 'base64' ? 'base64' : 'utf8');
    return json(201, { sha: await writeBlob(bytes) });
  }

  async function createTree(body: { base_tree?: unknown; tree?: unknown }): Promise<Response> {
    if (!Array.isArray(body.tree)) throw invalid('Invalid tree info');
    const base = body.base_tree;
    if (base !== undefined && (typeof base !== 'string' || (await objectType(base)) !== 'tree')) {
      throw invalid('base_tree is not a valid tree oid');
    }
    const sha = await withIndex(async (env) => {
      if (typeof base === 'string') await git(['read-tree', base], { env });
      const indexed = new Set(
        (await runGit(bareDir, ['ls-files', '-z'], { env })).stdout
          .toString('utf8')
          .split('\0')
          .filter(Boolean),
      );
      const lines: string[] = [];
      for (const entry of body.tree as Record<string, unknown>[]) {
        const { path, mode, type } = entry;
        if (typeof path !== 'string' || !validPath(path)) {
          throw invalid('tree.path contains a malformed path component');
        }
        if ('sha' in entry && entry.content !== undefined) {
          throw invalid('tree.sha and tree.content cannot both be given');
        }
        if (entry.sha === null) {
          // GitHub documents deleting files only; a folder or a missing path is refused.
          if (!indexed.has(path)) throw invalid(`tree.path ${path} is not a file in base_tree`);
          lines.push(`0 ${ZERO}\t${path}`);
          indexed.delete(path);
          continue;
        }
        if (type !== 'blob' || (mode !== '100644' && mode !== '100755' && mode !== '120000')) {
          throw invalid('Must supply a valid tree.mode and tree.type');
        }
        let blob: string;
        if (typeof entry.content === 'string') {
          blob = await writeBlob(Buffer.from(entry.content, 'utf8'));
        } else if (typeof entry.sha === 'string' && (await objectType(entry.sha)) === 'blob') {
          blob = entry.sha;
        } else {
          throw invalid('tree.sha is not a valid blob');
        }
        lines.push(`${mode} ${blob}\t${path}`);
        indexed.add(path);
      }
      if (lines.length > 0) {
        const updated = await runGit(bareDir, ['update-index', '--add', '--index-info'], {
          env,
          input: `${lines.join('\n')}\n`,
        });
        // E.g. a file below a path that is a file: GitHub refuses such a tree as well.
        if (updated.code !== 0) throw invalid('tree.path conflicts with an existing entry');
      }
      return git(['write-tree'], { env });
    });
    return json(201, { sha, tree: await treeEntries(sha, false), truncated: false });
  }

  async function createCommit(body: {
    message?: unknown;
    tree?: unknown;
    parents?: unknown;
    author?: unknown;
    committer?: unknown;
  }): Promise<Response> {
    const { message, tree, parents } = body;
    if (typeof message !== 'string') throw invalid('Invalid request.');
    if (typeof tree !== 'string' || (await objectType(tree)) !== 'tree') {
      throw invalid('Tree SHA does not exist');
    }
    const parentList = parents ?? [];
    if (!Array.isArray(parentList)) throw invalid('Invalid request.');
    for (const parent of parentList) {
      if (typeof parent !== 'string' || (await objectType(parent)) !== 'commit') {
        throw invalid('Parent SHA does not exist or is not a commit object');
      }
    }
    const author = person(body.author);
    const committer = body.committer === undefined ? author : person(body.committer);
    const env: Record<string, string> = {
      GIT_AUTHOR_NAME: author.name,
      GIT_AUTHOR_EMAIL: author.email,
      GIT_COMMITTER_NAME: committer.name,
      GIT_COMMITTER_EMAIL: committer.email,
    };
    if (author.date) env.GIT_AUTHOR_DATE = author.date;
    if (committer.date) env.GIT_COMMITTER_DATE = committer.date;
    const sha = await git(
      ['commit-tree', tree, ...parentList.flatMap((p: string) => ['-p', p]), '-F', '-'],
      { env, input: message },
    );
    return json(201, gitCommitBody(await commitInfo(sha)));
  }

  async function getGitCommit(sha: string): Promise<Response> {
    if ((await objectType(sha)) !== 'commit') throw notFound();
    return json(200, gitCommitBody(await commitInfo(sha)));
  }

  async function compare(basehead: string): Promise<Response> {
    const [baseName, headName, extra] = basehead.split('...');
    if (!baseName || !headName || extra !== undefined) throw notFound();
    const [base, head] = await Promise.all([
      resolve(baseName, 'commit'),
      resolve(headName, 'commit'),
    ]);
    if (!base || !head) throw notFound();
    const mergeBase = await runGit(bareDir, ['merge-base', base, head]);
    if (mergeBase.code !== 0) throw notFound();
    const baseSha = mergeBase.stdout.toString('utf8').trim();
    const count = async (range: string) => Number(await git(['rev-list', '--count', range]));
    const [aheadBy, behindBy] = await Promise.all([
      count(`${base}..${head}`),
      count(`${head}..${base}`),
    ]);
    const status =
      aheadBy === 0 && behindBy === 0
        ? 'identical'
        : behindBy === 0
          ? 'ahead'
          : aheadBy === 0
            ? 'behind'
            : 'diverged';
    const shas = (await git(['rev-list', '--reverse', `${base}..${head}`]))
      .split('\n')
      .filter(Boolean);
    const commits = await Promise.all(
      shas.map(async (sha) => restCommitBody(await commitInfo(sha))),
    );
    return json(200, {
      status,
      ahead_by: aheadBy,
      behind_by: behindBy,
      total_commits: aheadBy,
      base_commit: restCommitBody(await commitInfo(base)),
      merge_base_commit: restCommitBody(await commitInfo(baseSha)),
      commits,
      files: await changes(baseSha, head),
    });
  }

  async function listCommits(params: URLSearchParams): Promise<Response> {
    const head = await resolve(params.get('sha') ?? 'main', 'commit');
    if (!head) throw notFound();
    const perPage = Math.min(Math.max(Number(params.get('per_page') ?? 30) || 30, 1), 100);
    const page = Math.max(Number(params.get('page') ?? 1) || 1, 1);
    const path = params.get('path');
    const args = [
      'log',
      '--format=%H',
      `--max-count=${perPage}`,
      `--skip=${(page - 1) * perPage}`,
      head,
    ];
    if (path) args.push('--', path);
    const shas = (await git(args)).split('\n').filter(Boolean);
    return json(
      200,
      await Promise.all(shas.map(async (sha) => restCommitBody(await commitInfo(sha)))),
    );
  }

  /** One commit with one page of its files: 30 per page by default, at most 100, as GitHub documents it. */
  async function getCommit(rev: string, params: URLSearchParams): Promise<Response> {
    const sha = await resolve(rev, 'commit');
    if (!sha) throw invalid(`No commit found for SHA: ${rev}`);
    const info = await commitInfo(sha);
    const perPage = Math.min(Math.max(Number(params.get('per_page') ?? 30) || 30, 1), 100);
    const page = Math.max(Number(params.get('page') ?? 1) || 1, 1);
    const files = (await changes(info.parents[0], sha)).slice((page - 1) * perPage, page * perPage);
    return json(200, { ...restCommitBody(info), files });
  }

  async function listCheckRuns(rev: string, params: URLSearchParams): Promise<Response> {
    const sha = await resolve(rev, 'commit');
    if (!sha) throw invalid(`No commit found for SHA: ${rev}`);
    const name = params.get('check_name');
    const runs = [...(checkRuns.get(sha)?.values() ?? [])]
      .filter((run) => !name || (run.name ?? 'build') === name)
      .map((run, index) => ({
        id: index + 1,
        name: run.name ?? 'build',
        head_sha: sha,
        status: run.status,
        conclusion: run.status === 'completed' ? (run.conclusion ?? null) : null,
        output: {
          title: null,
          summary: run.output?.summary ?? null,
          text: run.output?.text ?? null,
        },
      }));
    return json(200, { total_count: runs.length, check_runs: runs });
  }

  /**
   * The GraphQL mutation `updateRefs`, the only one the fake knows: every update needs the ref at
   * `beforeOid` (when given) and a fast-forward (unless `force`); all or nothing. A refused
   * mutation answers 200 with `errors`, as GitHub does.
   */
  async function graphql(body: Record<string, unknown>): Promise<Response> {
    const refusedWith = (type: string, message: string) =>
      json(200, { data: { updateRefs: null }, errors: [{ type, message }] });
    if (typeof body.query !== 'string' || !/\bupdateRefs\s*\(/.test(body.query)) {
      return json(200, {
        errors: [{ type: 'UNSUPPORTED', message: 'The fake knows only updateRefs' }],
      });
    }
    const variables = (body.variables ?? {}) as { input?: Record<string, unknown> };
    const input = variables.input ?? {};
    if (input.repositoryId !== NODE_ID) {
      return refusedWith('NOT_FOUND', 'Could not resolve to a node with the global id');
    }
    if (!Array.isArray(input.refUpdates)) return refusedWith('INVALID', 'refUpdates is required');
    const lines: string[] = [];
    for (const update of input.refUpdates as Record<string, unknown>[]) {
      const { name, beforeOid, afterOid, force } = update;
      if (typeof name !== 'string' || !(await validRef(name))) {
        return refusedWith('UNPROCESSABLE', 'Invalid reference name');
      }
      if (typeof afterOid !== 'string' || !SHA.test(afterOid)) {
        return refusedWith('INVALID', 'afterOid is not a valid object id');
      }
      const current = await refSha(name);
      if (beforeOid !== undefined && beforeOid !== null) {
        if (typeof beforeOid !== 'string' || !SHA.test(beforeOid)) {
          return refusedWith('INVALID', 'beforeOid is not a valid object id');
        }
        if ((beforeOid === ZERO ? undefined : beforeOid) !== current) {
          return refusedWith('STALE_DATA', 'A reference was updated since it was read');
        }
      }
      if (afterOid === ZERO) {
        if (!current) return refusedWith('UNPROCESSABLE', 'Reference does not exist');
        if (name === 'refs/heads/main') {
          return refusedWith('UNPROCESSABLE', 'Cannot delete the default branch');
        }
        lines.push(`delete ${name} ${current}`);
        continue;
      }
      if ((await objectType(afterOid)) !== 'commit') {
        return refusedWith('UNPROCESSABLE', 'Object does not exist');
      }
      if (current && force !== true && !(await isAncestor(current, afterOid))) {
        return refusedWith('UNPROCESSABLE', 'Update is not a fast forward');
      }
      lines.push(`update ${name} ${afterOid} ${current ?? ZERO}`);
    }
    // One transaction with the old values: all refs move or none.
    const result = await runGit(bareDir, ['update-ref', '--stdin'], {
      input: `${lines.join('\n')}\n`,
    });
    if (result.code !== 0)
      return refusedWith('STALE_DATA', 'A reference was updated since it was read');
    return json(200, {
      data: { updateRefs: { clientMutationId: input.clientMutationId ?? null } },
    });
  }

  // ---- routing --------------------------------------------------------------------------

  async function route(request: Request): Promise<Response> {
    if (!/^Bearer \S+/.test(request.headers.get('authorization') ?? '')) {
      throw new HttpError(401, 'Requires authentication');
    }
    // The headers GitHubClient must send; checked so the fake proves them end to end.
    if (!(request.headers.get('accept') ?? '').includes('application/vnd.github+json')) {
      throw new HttpError(400, 'Accept must be application/vnd.github+json');
    }
    if (request.headers.get('x-github-api-version') !== '2022-11-28') {
      throw new HttpError(400, 'X-GitHub-Api-Version must be 2022-11-28');
    }
    if (!request.headers.get('user-agent')) {
      throw new HttpError(
        400,
        'Request forbidden by administrative rules. Please make sure your request has a User-Agent header',
      );
    }
    const url = new URL(request.url);
    const method = request.method;
    const body = async (): Promise<Record<string, unknown>> => {
      const text = await request.text();
      if (!text) return {};
      try {
        const parsed: unknown = JSON.parse(text);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed as Record<string, unknown>;
        }
      } catch {
        // Falls through to the 400 below.
      }
      throw new HttpError(400, 'Problems parsing JSON');
    };

    if (method === 'POST' && /^\/app\/installations\/\d+\/access_tokens$/.test(url.pathname)) {
      return json(201, {
        token: 'ghs_fakeinstallationtoken',
        expires_at: isoUtc(new Date(Date.now() + 60 * 60_000).toISOString()),
        permissions: { contents: 'write', checks: 'read', metadata: 'read' },
        repository_selection: 'selected',
      });
    }

    if (method === 'POST' && url.pathname === '/graphql') return graphql(await body());
    const prefix = `/repos/${REPO.owner}/${REPO.repo}`;
    if (method === 'GET' && url.pathname === prefix) {
      return json(200, {
        node_id: NODE_ID,
        name: REPO.repo,
        full_name: `${REPO.owner}/${REPO.repo}`,
        default_branch: 'main',
      });
    }
    if (!url.pathname.startsWith(`${prefix}/`)) throw notFound();
    let path: string;
    try {
      path = decodeURIComponent(url.pathname.slice(prefix.length));
    } catch {
      throw notFound();
    }
    const params = url.searchParams;
    let m: RegExpMatchArray | null;

    if (method === 'GET' && (m = path.match(/^\/git\/ref\/heads\/(.+)$/))) return getRef(m[1]!);
    if (method === 'GET' && (m = path.match(/^\/git\/matching-refs\/(heads\/.*)$/))) {
      return matchingRefs(m[1]!);
    }
    if (method === 'POST' && path === '/git/refs') return createRef(await body());
    if (method === 'PATCH' && (m = path.match(/^\/git\/refs\/heads\/(.+)$/))) {
      return updateRef(m[1]!, await body());
    }
    if (method === 'DELETE' && (m = path.match(/^\/git\/refs\/heads\/(.+)$/)))
      return deleteRef(m[1]!);
    if (method === 'GET' && (m = path.match(/^\/git\/trees\/([^/]+)$/))) {
      return getTree(m[1]!, params.has('recursive'));
    }
    if (method === 'POST' && path === '/git/trees') return createTree(await body());
    if (method === 'GET' && (m = path.match(/^\/git\/blobs\/([^/]+)$/))) return getBlob(m[1]!);
    if (method === 'POST' && path === '/git/blobs') return createBlob(await body());
    if (method === 'POST' && path === '/git/commits') return createCommit(await body());
    if (method === 'GET' && (m = path.match(/^\/git\/commits\/([^/]+)$/)))
      return getGitCommit(m[1]!);
    if (method === 'GET' && (m = path.match(/^\/compare\/(.+)$/))) return compare(m[1]!);
    if (method === 'GET' && path === '/commits') return listCommits(params);
    if (method === 'GET' && (m = path.match(/^\/commits\/(.+)\/check-runs$/))) {
      return listCheckRuns(m[1]!, params);
    }
    if (method === 'GET' && (m = path.match(/^\/commits\/(.+)$/))) return getCommit(m[1]!, params);
    throw notFound();
  }

  // One request at a time, like a single GitHub replica would order them: the check and the
  // update of a ref can never interleave with another request.
  let queue: Promise<unknown> = Promise.resolve();
  const serialised = <T>(task: () => Promise<T>): Promise<T> => {
    const next = queue.then(task, task);
    queue = next.catch(() => undefined);
    return next;
  };

  const fetch: FetchLike = (request) =>
    serialised(async () => {
      try {
        return await route(request);
      } catch (error) {
        if (error instanceof HttpError) {
          return json(error.status, { message: error.message, documentation_url: DOCS });
        }
        throw error;
      }
    });

  return {
    fetch,
    repo: { ...REPO },
    bareDir,
    close,
    setCheckRun(sha, run) {
      const runs = checkRuns.get(sha) ?? new Map<string, FakeCheckRun>();
      runs.set(run.name ?? 'build', { ...run });
      checkRuns.set(sha, runs);
    },
    addMergeCommitToMain: () =>
      serialised(async () => {
        const main = (await refSha('refs/heads/main'))!;
        const tree = (await commitInfo(main)).tree;
        const empty = (message: string, parents: string[]) =>
          git(['commit-tree', tree, ...parents.flatMap((p) => ['-p', p]), '-m', message]);
        const side = await empty('Seite', [main]);
        const ours = await empty('Haupt', [main]);
        const merge = await empty('Zusammenführung', [ours, side]);
        await git(['update-ref', 'refs/heads/main', merge, main]);
        return merge;
      }),
  };
}
