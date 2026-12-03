# GitHub Backend (Phase 4a) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A `GitHubBackend` that implements `ContentBackend` (`mcp/src/backend.ts`) over the GitHub REST API, authenticated as a GitHub App, runtime-neutral (only `fetch` and WebCrypto), passing the shared contract suite against a local fake of the GitHub API — plus the phase-4 notes of the spec that the Worker needs from `@tvb/schema` and the backend interface.

**Architecture:** A small REST client (`mcp/src/github/client.ts`) takes a token provider and a `fetch` function. `githubAppAuth` mints an RS256 app JWT with WebCrypto and caches the installation token. `GitHubBackend` reads a branch head as one recursive tree request and loads blobs lazily; snapshots are immutable per commit and cached. A commit is blobs → tree (with `base_tree`) → commit → ref update with `force: false`, so a moved branch fails like `StaleBranchError`. Tests run the existing contract suite against `githubFake`, an HTTP-level fake backed by a local bare git repo, so semantics come from real git.

**Tech Stack:** TypeScript on Node 26 (tests) with code that also runs in Cloudflare Workers; WebCrypto (`crypto.subtle`), `fetch`; vitest; git CLI only inside the test fake.

## Global Constraints

- Spec: `docs/superpowers/specs/2026-12-03-hosting-and-remote-mcp-design.md` sections 5.1, 5.2 and „Phase 4 notes“.
- Code under `mcp/src/github/` and `mcp/src/github-backend.ts` must not import `node:*`, `./git.ts` or anything that does; extend `mcp/tests/boundary.test.ts` to enforce it. The fake (`mcp/tests/github-fake.ts`) may use Node and git.
- No new runtime dependency: REST calls with `fetch`, JWT with WebCrypto. A dev dependency only after `meeva-core:dependency-vetting` and with an exact version that `.npmrc` (`min-release-age=7`) accepts.
- GitHub App permissions assumed: `contents: write`, `checks: read`, `metadata: read` on `tvb-content` only. Never request or use more.
- API version header `X-GitHub-Api-Version: 2022-11-28`, `Accept: application/vnd.github+json`, a `User-Agent` of `tvb-mcp` (no personal data).
- Rate limit: a save must use at most 8 requests when the snapshot of the head is cached and 10 when it is not (tree + changed blobs + commit + ref). Errors: 401/403/5xx/network → `BackendUnavailableError` (German message `GitHub ist gerade nicht erreichbar. Bitte in einer Minute erneut versuchen.`); 403/429 with rate-limit headers → same error with `Bitte in einer Minute erneut versuchen.`; never put a token into an error message or log.
- Existing behaviour of `LocalGitBackend`, all tools and all German answers stays unchanged. TDD. `npm test`, `npm run typecheck`, `npm run lint`, `npm run format` before each commit; attribution lines in commits; never `--no-verify`; never touch `.poc/`.
- Phase 4b (MCP SDK v2, uploads) runs in parallel on other files: do not edit `mcp/src/tools/index.ts`, `mcp/src/main.ts`, `mcp/src/server.ts`, `mcp/src/uploads.ts`, `mcp/src/tools/view-upload.ts`, `mcp/src/tools/upload.ts` or `mcp/package.json` dependencies of the SDK.

---

### Task 1: `@tvb/schema` without Node in its main entry; read failures throw

**Files:**
- Create: `schema/src/node.ts` (exports `directorySource`, and `loadContentFromDir(dir: string)`)
- Modify: `schema/src/source.ts` (only the interface, `memorySource`, `SourceUnavailableError`), `schema/src/loader.ts`, `schema/src/index.ts`, `schema/package.json` (`exports`: `"."` and `"./node"`)
- Modify: every caller of `directorySource` or `loadContent(<string>)`: `schema/src/cli/validate.ts`, `site/src/lib/content.ts`, `site/src/integrations/published-content.ts`, `mcp/src/snapshot-dir.ts`, tests
- Test: `schema/tests/source.test.ts` (extend), new `schema/tests/neutral-entry.test.ts`

**Interfaces:**
- Produces: `import { loadContent, memorySource, type ContentSource, SourceUnavailableError } from '@tvb/schema'` (no `node:*` reachable from this entry); `import { directorySource, loadContentFromDir } from '@tvb/schema/node'`; `loadContent(source: ContentSource)` (no string overload any more).

- [ ] **Step 1: Failing tests**

```ts
// schema/tests/neutral-entry.test.ts
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = resolve(import.meta.dirname, '../src');

/** Files reachable through static imports from `entry` inside schema/src. */
function reachable(entry: string, seen = new Set<string>()): Set<string> {
  if (seen.has(entry)) return seen;
  seen.add(entry);
  const text = readFileSync(entry, 'utf8');
  for (const [, spec] of text.matchAll(/from '(\.[^']+)'/g)) reachable(resolve(entry, '..', spec!), seen);
  return seen;
}

describe('neutral schema entry', () => {
  it('reaches no node: module from src/index.ts', () => {
    const offenders = [...reachable(resolve(SRC, 'index.ts'))].filter((file) =>
      /from 'node:/.test(readFileSync(file, 'utf8')),
    );
    expect(offenders).toEqual([]);
  });
});
```

Append to `schema/tests/source.test.ts`:

```ts
import { SourceUnavailableError } from '../src/index.ts';

it('rethrows SourceUnavailableError instead of reporting a content issue', async () => {
  const failing = {
    list: async () => { throw new SourceUnavailableError('down'); },
    size: async () => undefined,
    readText: async () => undefined,
  };
  await expect(loadContent(failing)).rejects.toBeInstanceOf(SourceUnavailableError);
});
```

- [ ] **Step 2: Run** `npx vitest run schema` → the two new tests fail.

- [ ] **Step 3: Implement**
  - Move `directorySource` (and its `node:fs`/`node:path` imports) from `source.ts` into `node.ts`; add `export const loadContentFromDir = (dir: string) => loadContent(directorySource(dir)).then(…)` keeping today's „Inhaltsordner nicht gefunden“ result with `file: dir` when the root is missing.
  - `source.ts`: add `export class SourceUnavailableError extends Error {}` (a remote source could not be read; not the content's fault).
  - `loader.ts`: in every place that turns a thrown read error into an issue (`listFolder`, the root listing, `readRootYaml`, the size/readText race branches), rethrow when `error instanceof SourceUnavailableError`. `loadContent` accepts only a `ContentSource`.
  - `schema/package.json`: `"exports": { ".": "./src/index.ts", "./node": "./src/node.ts" }`.
  - Callers: `loadContent(dir)` → `loadContentFromDir(dir)`; `directorySource` imports from `@tvb/schema/node`. In `mcp/`, only `snapshot-dir.ts` may import `@tvb/schema/node` (update the boundary test's `directorySource` rule to the new import path).

- [ ] **Step 4: Verify and commit** — `npm test && npm run typecheck && npm run lint && npm run build` (the site build must still work).

```bash
npm run format
git add schema site mcp
git commit -m "refactor(schema): keep the main entry free of Node and let source outages throw"
```

---

### Task 2: Interface additions for the Worker: ISO dates, `deleteBranch`, outages

**Files:**
- Modify: `mcp/src/backend.ts`, `mcp/src/local-backend.ts`, `mcp/src/tools/history.ts` (date formatting), `mcp/src/save-entry.ts` (outage answer), `mcp/tests/backend-contract.ts`, `mcp/tests/local-backend.test.ts`
- Test: contract cases; `mcp/tests/history.test.ts` stays unchanged and green

**Interfaces:**
- Produces:

```ts
// backend.ts
export interface CommitInfo { id: string; short: string; /** ISO 8601 with offset */ date: string; author: string; subject: string; files: ChangedFile[] }
/** The storage could not be reached; the message is German and safe to show. */
export class BackendUnavailableError extends Error {}
export interface ContentBackend {
  // … existing members
  /** Removes a draft branch (admin discard of someone else's draft). */
  deleteBranch(name: string): Promise<void>;
}
```

- [ ] **Step 1: Failing contract cases** in `backend-contract.ts`: `history('main', { limit: 1 })[0].date` matches `/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(Z|[+-]\d{2}:\d{2})$/`; `deleteBranch('draft/erika')` after `createBranch` → `head('draft/erika')` is undefined and `branches('draft/', 'main')` no longer lists it; `deleteBranch('main')` throws.

- [ ] **Step 2: Implement**
  - `LocalGitBackend.history`: return `%aI` (ISO) instead of the preformatted German date; `deleteBranch`: refuse `main`, `git worktree remove --force <draftDir>` when present, then `git branch -D <name>`, then (when a remote is set) push the deletion like the draft push (`:refs/heads/<name>`), recording `syncError` the same way.
  - `tools/history.ts`: format the ISO date exactly as the tool shows it today (find today's format in `ContentRepo.liveHistory`'s git `--date` option or in `history.test.ts` expectations; format with `Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', … })` to reproduce it).
  - `saveFailed` in `save-entry.ts`: an error that is `BackendUnavailableError` answers with its own message (German, from the backend) instead of the generic text. The same mapping in `guarded` (`mcp/src/tools/index.ts`) is added by the controller after 4a and 4b are merged, because 4b owns that file.

- [ ] **Step 3: Verify and commit** — all tests green, `history.test.ts` unchanged.

```bash
git commit -m "feat(mcp): ISO commit dates, deleteBranch and a backend outage error"
```

---

### Task 3: GitHub REST client and GitHub App authentication

**Files:**
- Create: `mcp/src/github/client.ts`, `mcp/src/github/app-auth.ts`
- Test: `mcp/tests/github-client.test.ts`, `mcp/tests/github-app-auth.test.ts`

**Interfaces:**
- Produces:

```ts
// client.ts
export type FetchLike = (input: Request) => Promise<Response>;
export interface GitHubRepo { owner: string; repo: string }
export class GitHubClient {
  constructor(options: { repo: GitHubRepo; token: () => Promise<string>; fetch?: FetchLike; baseUrl?: string });
  /** JSON request to `/repos/{owner}/{repo}{path}`; 404 → undefined; 409/422 → GitHubConflict; outage → BackendUnavailableError. */
  request<T>(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T | undefined>;
  /** Number of requests sent (for the request budget tests). */
  readonly requests: number;
}
export class GitHubConflict extends Error { constructor(readonly status: 409 | 422, message: string) }
// app-auth.ts
export function githubAppAuth(options: { appId: string; privateKeyPem: string; installationId: string; fetch?: FetchLike; baseUrl?: string; now?: () => number }): () => Promise<string>;
```

- [ ] **Step 1: Failing tests**
  - Client: sends `Authorization: Bearer <token>`, `Accept`, `X-GitHub-Api-Version: 2022-11-28`, `User-Agent: tvb-mcp`; 404 → `undefined`; 422 → `GitHubConflict`; 500 and a network error → `BackendUnavailableError` with the German text; 403 with `x-ratelimit-remaining: 0` → `BackendUnavailableError` mentioning „in einer Minute“; the token never appears in any thrown message (assert on `String(error)`).
  - App auth: with a test RSA key generated in the test (`crypto.subtle.generateKey` RSASSA-PKCS1-v1_5, export PKCS#8 → PEM), the provider POSTs to `/app/installations/<id>/access_tokens` with a JWT whose header is `{"alg":"RS256","typ":"JWT"}`, whose payload has `iss` = appId, `iat` = now − 60, `exp` = now + 540, and whose signature verifies with the public key; the returned token is cached until 5 minutes before its `expires_at`, then refreshed (control time with `now`).

- [ ] **Step 2: Implement** with `crypto.subtle.importKey('pkcs8', …, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' })`, base64url without padding, `TextEncoder`. Accept PKCS#1 PEM (`BEGIN RSA PRIVATE KEY`, which GitHub hands out) by wrapping it into PKCS#8 (prepend the fixed ASN.1 header for rsaEncryption) — test both PEM forms.

- [ ] **Step 3: Verify and commit**

```bash
git commit -m "feat(mcp): add a GitHub REST client and GitHub App authentication"
```

---

### Task 4: `githubFake` — the GitHub API over a local bare repo (test helper)

**Files:**
- Create: `mcp/tests/github-fake.ts`
- Test: `mcp/tests/github-fake.test.ts`

**Interfaces:**
- Produces: `export async function githubFake(options?: { template?: string }): Promise<{ fetch: FetchLike; repo: GitHubRepo; bareDir: string; setCheckRun(sha: string, run: { status: 'queued' | 'in_progress' | 'completed'; conclusion?: 'success' | 'failure'; output?: { summary?: string; text?: string } }): void; addMergeCommitToMain(): Promise<void> }>` — creates a bare repo whose `main` holds `content-template/` and answers these endpoints with real git semantics (each implemented with `git` commands in the bare repo):
  - `GET /repos/{o}/{r}/git/ref/heads/{branch}`, `GET /git/matching-refs/heads/{prefix}`, `POST /git/refs`, `PATCH /git/refs/heads/{branch}` (`force` false → 422 unless fast-forward), `DELETE /git/refs/heads/{branch}`
  - `GET /git/trees/{sha}?recursive=1` (entries with `path`, `mode`, `type`, `sha`, `size`), `GET /git/blobs/{sha}` (base64), `POST /git/blobs`, `POST /git/trees` (`base_tree`, entries with `sha` null for deletes, `content` for UTF-8 text), `POST /git/commits` (`message`, `tree`, `parents`, `author`), `GET /git/commits/{sha}`
  - `GET /compare/{base}...{head}` (`ahead_by`, `behind_by`, `status`, `merge_base_commit`, `files` with `status` added/modified/removed/renamed and `previous_filename`, `commits`)
  - `GET /commits?sha=&path=&per_page=` and `GET /commits/{sha}` (with `files`, `parents`, `commit.author.date` ISO)
  - `GET /commits/{sha}/check-runs` (from `setCheckRun`, empty list otherwise)
  - `POST /app/installations/{id}/access_tokens` (returns a fixed token, `expires_at` in one hour)
  Anything else → 404. Every request must carry `Authorization: Bearer …` (else 401).

- [ ] **Step 1: Failing test** — a smoke test of the fake: create a ref, a blob, a tree, a commit, update the ref, read the tree back, and a `force: false` update to a non-descendant returns 422.
- [ ] **Step 2: Implement** with `execFile('git', …)` against the bare repo (`git cat-file`, `git ls-tree -r -l`, `git hash-object -w --stdin`, `git mktree`, `git commit-tree`, `git update-ref <ref> <new> <old>` for the atomic check, `git merge-base --is-ancestor`, `git diff --name-status -M -z`, `git log`). Keep each endpoint small; responses only carry the fields `GitHubBackend` reads.
- [ ] **Step 3: Verify and commit**

```bash
git commit -m "test(mcp): add a fake of the GitHub API backed by a local bare repo"
```

---

### Task 5: `GitHubBackend`

**Files:**
- Create: `mcp/src/github-backend.ts`
- Modify: `mcp/tests/boundary.test.ts` (no `node:*`/git in `mcp/src/github/**` and `github-backend.ts`)
- Test: `mcp/tests/github-backend.test.ts`

**Interfaces:**
- Consumes: `GitHubClient`, `githubFake`, `ContentBackend`/`Snapshot`/errors (Tasks 2–4).
- Produces: `export class GitHubBackend implements ContentBackend { constructor(options: { client: GitHubClient; checkName?: string /* default 'build' */ }); }`

- [ ] **Step 1: Failing tests**

```ts
// mcp/tests/github-backend.test.ts
import { GitHubClient } from '../src/github/client.ts';
import { GitHubBackend } from '../src/github-backend.ts';
import { describeContentBackend } from './backend-contract.ts';
import { githubFake } from './github-fake.ts';

describeContentBackend('GitHubBackend', async () => {
  const fake = await githubFake();
  const client = new GitHubClient({ repo: fake.repo, token: async () => 'test-token', fetch: fake.fetch });
  return { backend: new GitHubBackend({ client }), addMergeCommitToMain: fake.addMergeCommitToMain };
});
```

(Adapt to the harness shape `describeContentBackend` takes today.) Plus focused tests: request budget (a commit of one text file on a cached head ≤ 8 requests, uncached ≤ 10, via `client.requests`); `snapshot()` of the same commit twice sends the tree request once; `buildState` maps check runs: none or queued/in_progress → `pending`, completed+success → `ok`, completed+failure → `failed` with `log` = `output.summary` + `output.text` (missing → empty); `syncError` is always `undefined`.

- [ ] **Step 2: Implement** following these rules:
  - `head(branch)`: `GET /git/ref/heads/<branch>` → `object.sha`; undefined on 404. Branch names: `main` or `^draft\/[a-z0-9][a-z0-9-]*$`, else `Error('Unbekannter Branch')` (same rule as local).
  - Snapshot of a commit: one `GET /git/trees/<commit>?recursive=1` (if `truncated`, throw `BackendUnavailableError`), held in a per-backend cache keyed by commit sha (immutable); `list`/`size` answer from the tree (`mode 120000` → symlink, `040000`/`tree` → directory; only blobs have size/text: folders give `undefined`, per the contract); `readText`/`readBytes` fetch `GET /git/blobs/<sha>` once per blob sha (cached), decode base64 (`atob` → bytes; UTF-8 via `TextDecoder` with `ignoreBOM: true`). `snapshot(branch)` = snapshot of `head(branch)`; `snapshotAt(commit)` resolves the commit (404 → throw as local does).
  - `commit(input)`: validate paths like `LocalGitBackend` (no absolute, no `..`, no `.git` segment); `head(branch) !== expectedParent` → `StaleBranchError`; no writes and no deletes → `expectedParent`. Text writes go inline as tree entries with `content`; byte writes are uploaded as blobs (`encoding: base64`). Deletes of paths not in the base tree are dropped. `POST /git/trees` with `base_tree` = the parent's tree; if the new tree sha equals the parent's tree sha → return `expectedParent`. Then `POST /git/commits` (`parents: [expectedParent]`, author name/email, the message) and `PATCH /git/refs/heads/<branch>` with `force: false`; a `GitHubConflict` → `StaleBranchError`. No partial state is possible: the ref only moves in the last call.
  - `createBranch(name, from)`: resolve `from` (branch or sha) → `POST /git/refs`; a 422 "Reference already exists" is fine (idempotent). `resetBranch(name, to)`: `PATCH` with `force: true`. `deleteBranch`: refuse `main`, `DELETE` ref.
  - `merge(source, sourceHead, 'main')`: `head(source) !== sourceHead` → `MergeRefusedError('Der Entwurf hat sich während der Prüfung geändert. Bitte erneut veröffentlichen.')`; `GET /compare/main...<sourceHead>`: `behind_by > 0` → `MergeRefusedError('Die Live-Seite hat sich inzwischen geändert. Bitte den Entwurf verwerfen und die Änderung neu anlegen.')`; then `PATCH /git/refs/heads/main` `force: false` (422 → the same „hat sich inzwischen geändert“ error).
  - `branches(prefix, base)`: `GET /git/matching-refs/heads/<prefix>` then `ahead_by` from `GET /compare/<base>...<ref>` per branch.
  - `diff(base, head)`: `GET /compare/<base>...<head>` `files` → `ChangedFile` (`added`→A, `modified`/`changed`→M, `removed`→D, `renamed`→R with `oldPath` = `previous_filename`).
  - `log(base, head, path?)`: commits of `compare base...head` newest first; with `path`, keep commits whose `GET /commits/<sha>` `files` touch the path (path or `previous_filename`).
  - `history(branch, { limit, path, follow })`: `GET /commits?sha=<branch>&per_page=<limit>[&path=<path>]`, then `GET /commits/<sha>` per commit for `files`; with `follow`, when a commit renames `path` from `previous_filename`, continue the listing with the old path (stop at `limit`). Dates are `commit.author.date` (ISO).
  - `findCommit(branch, hex)`: validate hex like local; `GET /commits/<hex>`; on 404/422 undefined; must be an ancestor of the branch head (`compare <sha>...<branch>` `behind_by === 0`).
  - `formerPaths(branch, path)`: the follow walk of `history`, returning the distinct paths newest first.
  - `changesOf(commit)`: `GET /commits/<commit>`; more than one parent → `MergeCommitError`; per file: `after` from the commit's tree, `before` from the parent's tree (renames: before = old path's blob at the parent, after = new path's blob) — same shape `LocalGitBackend` returns.
  - `buildState(branch, commit)`: `GET /commits/<commit>/check-runs?check_name=<checkName>` → mapping above. `syncError`: always `undefined`.
- [ ] **Step 3: Run the contract suite against both backends** — all green; fix differences in `GitHubBackend`, never by weakening the contract.
- [ ] **Step 4: Verify and commit**

```bash
git commit -m "feat(mcp): add a GitHubBackend over the GitHub REST API"
```

---

### Task 6: Tools end to end on `GitHubBackend`

**Files:**
- Create: `mcp/tests/github-tools.test.ts`
- Modify: `mcp/tests/helpers.ts` (`createTestGitHub()` returning a `ToolContext` whose backend is a `GitHubBackend` over `githubFake`, with `repo = new ContentRepo(backend, editor)`)

- [ ] **Step 1: Write the test** — through the real tool functions (not the MCP layer): `saveNews` (new post) → `getPreview` lists it and says the preview is being built (`setCheckRun` none) → `setCheckRun(head, success)` → `publishDraft` answers `Veröffentlicht…` and `main` on the fake equals the draft head → `getHistory` shows the commit with today's German format → `revertChange` restores the previous state in a new draft commit → `discardDraft` resets the draft → `saveTeam` with a validation error answers `Nicht gespeichert. Bitte korrigieren:` and sends no commit request (check `client.requests` before/after). Also: a fetch that throws for every request makes `saveNews` answer `GitHub ist gerade nicht erreichbar. Bitte in einer Minute erneut versuchen.`
- [ ] **Step 2: Fix what fails** in `GitHubBackend` or in tool code that still assumes local behaviour (report each such place).
- [ ] **Step 3: Verify and commit**

```bash
git commit -m "test(mcp): run the main tool flows on the GitHub backend"
```
