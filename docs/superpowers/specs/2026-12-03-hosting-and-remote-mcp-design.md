# Design: hosting, pipeline and remote MCP server (sub-projects 3 and 4)

Date: 2026-12-03 · Status: design approved in brainstorming

Builds on: `2026-11-30-website-reboot-design.md` (sections 4, 6, 7, 8, 9), the local proof of concept of
`2026-12-01-mcp-poc-design.md` and the roadmap of `2026-12-02-navigation-home-and-roadmap-design.md`.
This spec replaces the frame of sections 6 and 7 of the reboot spec where it differs; the differences are named.

## 1. Goal

Put the site online and let volunteers edit it with their own Claude account, without a server that
anyone has to patch. Editors need a Claude account and an allowed email address; they never need a
GitHub or Cloudflare account.

## 2. Decisions

| Topic | Decision | Reason |
|---|---|---|
| Accounts | GitHub and Cloudflare under the maintainer's (meeva) account for now; transfer to club accounts later | Start now; the club has no accounts yet |
| Repositories | `tvb-site` (this monorepo, public) and `tvb-content` (private, seeded from `content-template/`) on GitHub | As in the reboot spec |
| Production address | `tvb-site.pages.dev` with `noindex` until go-live; club domains untouched | No DNS change before the IONOS cleanup and the finished legal pages |
| MCP runtime | Cloudflare Worker, stateless MCP (`createMcpHandler` from `agents`, MCP SDK v2) | No server to maintain, smallest attack surface |
| Storage layer | Interface `ContentBackend` with a local (git CLI) and a GitHub (Git Data API) implementation | The tools keep their logic and tests; only the layer below changes |
| Build location | GitHub Actions in `tvb-content`, code checked out from `tvb-site@main` | **Differs from the reboot spec** (build in `tvb-site`): a cross-repo `repository_dispatch` needs write access to `tvb-site`, which the backend must never have |
| Build status | GitHub check runs of the content commit | Replaces the status files of the PoC |
| Login | `workers-oauth-provider` as OAuth 2.1 server toward Claude; Cloudflare Access (OIDC, email one-time code) as identity provider | Bought, not built (reboot spec 6.2) |
| Uploads | Upload page on the Worker, files in R2 for one day, written into the draft by `save_*` | Keeps the PoC flow, including `view_upload` |
| Extras | Nightly build in; nightly mirror postponed (user decision 2026-12-03); nuLiga ICS feeds out | Feed source is unverified (open point for the club, related to R12) |
| Plan | Workers Paid (5 $/month) until the CPU measurement of phase 5 | Validating the whole store on each save likely exceeds 10 ms CPU |

## 3. Architecture

```
Volunteer ── Claude ──HTTPS + OAuth──► Worker "tvb-mcp"
   │                                   ├─ OAuth 2.1 (workers-oauth-provider, KV)
   │                                   ├─ login: Cloudflare Access, email one-time code
   └─ browser: upload page, help ─────►├─ MCP, stateless (createMcpHandler, SDK v2)
                                       ├─ uploads in R2 (expire after 1 day)
                                       └─ GitHub API (App on tvb-content only: contents:write, checks:read)
                                                │
                     tvb-content (private): content + media, branches draft/<handle>, main
                                                │ push, nightly schedule
                                                ▼
                     Actions in tvb-content: check out tvb-site@main → validate → build
                                                │ wrangler pages deploy
                         ┌──────────────────────┴──────────────────────┐
              draft-<handle>.tvb-site.pages.dev              tvb-site.pages.dev
              (preview, behind Access)                       (public, noindex until go-live)
```

## 4. Pipeline and hosting (sub-project 3)

- **`tvb-site` CI:** on every push and pull request: format check, lint, typecheck, unit tests, build, e2e.
  Branch ruleset on `main`: pull request and green CI required.
- **`tvb-content` workflow `build.yml`**, on push to `main` and `draft/**`, on schedule and on manual dispatch:
  1. check out `tvb-content` at the pushed commit and `tvb-site` at `main` (read only, public);
  2. `npm ci` in `tvb-site`, then `npm run validate -- <content>`; the validator never runs code from the content repo
     and fails on unknown files or folders, schema errors and rule violations;
  3. build the site: `CONTENT_DIR=<content>`, `SITE_URL` of the target, `SITE_PREVIEW=1` and `SITE_NOINDEX=1` for drafts,
     `SITE_NOINDEX=1` for production until go-live;
  4. deploy with `wrangler pages deploy dist --project-name=tvb-site --branch=<main | draft-<handle>>`.
  A failed step stops before the deploy, so the last good version stays online.
- **Nightly:** a schedule after midnight Europe/Berlin rebuilds `main` (notices and scheduled posts change with the date).
  GitHub cron is UTC, so the schedule runs at 23:15 and 00:15 UTC; one of them is after Berlin midnight in winter and summer,
  and a second build of the same day is harmless.
- **Mirror (postponed):** a nightly job pushes all branches of `tvb-content` to a second remote (Codeberg). Its credentials are a repo secret. Not built in phase 2.
- **Previews:** Pages preview deployments are protected by Cloudflare Access (same allowlist as the Worker).
  The branch alias `draft-<handle>` gives each editor a stable preview address.
- **Site changes:** `SITE_URL` comes from the environment (default `https://www.tvbiefang1912.de`);
  `SITE_NOINDEX=1` adds `<meta name="robots" content="noindex">` and an `X-Robots-Tag` header in `_headers`.
- **Secrets:** `CLOUDFLARE_API_TOKEN` (Pages edit only) and `CLOUDFLARE_ACCOUNT_ID` in `tvb-content`; nothing in `tvb-site`.
  The GitHub App has no `workflows` permission, so the backend can never change `build.yml`.

## 5. Remote MCP server (sub-project 4)

### 5.1 Storage layer

Named `ContentBackend` because `@tvb/schema` already exports `ContentStore` for the loaded content.

The interface as implemented in `mcp/src/backend.ts` (short form; doc comments there):

```ts
interface Snapshot extends ContentSource {        // list(path), size(path), readText(path)
  readonly ref: string;
  readonly commit: string;
  readBytes(path: string): Promise<Uint8Array | undefined>;
}

interface ContentBackend {
  head(branch: string): Promise<string | undefined>;
  snapshot(branch: string): Promise<Snapshot | undefined>;
  snapshotAt(commit: string): Promise<Snapshot>;
  createBranch(name: string, from: string): Promise<void>;          // no-op for an existing branch
  resetBranch(name: string, to: string): Promise<void>;
  commit(input: CommitInput): Promise<string>;                       // StaleBranchError; expectedParent when nothing changed
  merge(source: string, sourceHead: string, target: string): Promise<void>; // fast-forward; MergeRefusedError
  branches(prefix: string, base: string): Promise<{ name: string; ahead: number }[]>;
  diff(base: string, head: string): Promise<ChangedFile[]>;          // base...head, renames as R + oldPath
  log(base: string, head: string, path?: string): Promise<{ id: string; subject: string }[]>;
  history(branch: string, options: { limit: number; path?: string; follow?: boolean }): Promise<CommitInfo[]>;
  findCommit(branch: string, hex: string): Promise<{ id: string; short: string; subject: string } | undefined>;
  formerPaths(branch: string, path: string): Promise<string[]>;
  changesOf(commit: string): Promise<FileChange[]>;                  // MergeCommitError for a merge commit
  buildState(branch: string, commit: string): Promise<BuildState>;
  readonly syncError: string | undefined;
}

interface CommitInput { branch: string; expectedParent: string; author: Author; message: string;
                        writes: FileWrite[]; deletes: string[] }
```

- `Snapshot` reads the text files (`readText`, `list`, `size`) and the bytes of media (`readBytes`).
- The local implementation (`LocalGitBackend`) wraps the git CLI and keeps `poc/` and the existing tests working.
- The GitHub implementation uses the Git Data API (trees, blobs, commits, refs) and the check-runs API.
  A commit is created only after all blobs exist, so a failed save leaves no partial commit.
- The tools work against `Snapshot` and `ContentBackend` instead of directories; their messages and rules stay unchanged.
- `mcp/tests/backend-contract.ts` is the behaviour every implementation must pass; the GitHub backend runs it too.

#### Phase 4 notes

Found while moving the local server onto the interface; to settle when the GitHub backend is built.

- **Read amplification.** One tool call reads many files (loading and validating the whole content).
  A GitHub snapshot should be immutable per commit: one recursive tree request, blobs fetched lazily
  and cached, and one snapshot per tool call.
- **Read errors must throw.** A failed backend read must not turn into a validation issue. The loader's
  `listFolder`, the root listing and `readRootYaml` currently map an unreadable folder or file to an
  issue; with a network backend that would report broken content instead of an outage.
- **`@tvb/schema` is not Worker-clean.** `directorySource` and its `node:` imports sit in the main entry;
  they need a node-only entry so a Worker can import the schema.
- **History needs a commit walk.** `history` with `follow` and `formerPaths` follow renames; the GitHub
  API has no `--follow`, so the backend walks commits and compares trees.
- **Dates.** `CommitInfo.date` is formatted by git today (`DD.MM.YYYY HH:MM`); it should become ISO 8601,
  with the Berlin formatting done in the tool.
- **Phase-2 specifics.** `syncError` and the content remote (`TVB_CONTENT_REMOTE`) belong to the local
  backend with a push remote; a GitHub backend has no separate push.
- **`deleteBranch`.** Needed for an admin to discard other editors' drafts; not in the interface yet.
- **Uploads and build status stay local** for now (`uploads.ts`, `status.ts`); phase 4 moves them to R2
  and to check runs.

### 5.2 Login and authorization

- The Worker is the OAuth 2.1 server toward Claude (`workers-oauth-provider`): PKCE S256, protected resource
  metadata, resource indicator, CIMD with DCR as fallback, rotating refresh tokens, grants in KV.
- Its authorize handler sends the person to Cloudflare Access (Access for SaaS, OIDC) with email one-time codes.
  The Access policy is the allowlist: one email list that the admins maintain in the Cloudflare dashboard.
- The token carries email and role; `ADMIN_EMAILS` (Worker secret) names the admins.
  Every request validates token, audience and allowlist again.
- The draft branch is `draft/<handle>`; the handle is derived from the email (hash prefix), so branch names show no address.
- Roles: an admin may additionally list and discard the drafts of others. Nothing else differs.
- The editor list is never stored in `tvb-content` or managed through a tool: a compromised backend cannot admit new people.

### 5.3 Upload

- `request_upload` creates a KV record (editor, expiry 30 minutes) and returns the upload page link on the Worker,
  behind the same login.
- The page is the PoC page: images are scaled and re-encoded in the browser, a JPEG preview goes in the same request.
- The Worker checks login, magic bytes and size and writes to R2 with a condition that the object does not exist yet,
  so only one of two simultaneous uploads wins. R2 deletes uploads after one day.
- `save_*` writes the file as a blob into `media/` of the draft; `view_upload` reads the preview from R2.

### 5.4 Help page for editors

The Worker serves a German help page at `/`: add the connector in Claude, first login, what Claude can do,
whom to ask. The admin links it in the invitation email.

Editor onboarding: admin adds the email to the list and sends the invitation; the editor adds the connector
in Claude (Settings → Connectors → custom connector, URL from the help page) and logs in once with the code
from the email. The session lasts 30 days. Removing the email locks the person out on the next request.

**To verify in phase 4:** the custom-connector limits of the Claude Free plan, and that one Access login
covers connector, previews and upload page.

## 6. Error handling

| Situation | Behaviour |
|---|---|
| Two saves on the same draft at once | `commit` fails with `StaleBranchError`; the Worker reads again and retries once, then answers „Der Entwurf wurde gerade geändert, bitte noch einmal.“ Never overwrites silently |
| GitHub API error | One idempotent retry, then a clear German message; no partial commit |
| GitHub rate limit | „Bitte in einer Minute erneut versuchen.“ (5000 requests/hour for the App, a save needs about 3–6) |
| Preview build fails | Check run red; `get_preview` shows the end of the log, `publish_draft` refuses, the old preview stays online |
| Production build fails | Last good version stays online; GitHub mails the maintainers |
| Invalid token or email no longer allowed | 401 with `WWW-Authenticate` and resource metadata, no reason given |
| Upload: wrong type, too large, expired, already used | The PoC messages, unchanged |

Logs contain no tokens and no content. The only personal data in logs is the acting editor's email.

## 7. Testing

- `ContentBackend`: one contract test suite runs against both implementations; the GitHub implementation runs
  against an in-memory fake of the Git Data API. The existing tests keep running against the local implementation.
- Worker: resource-server checks (missing token, wrong audience, email not allowed, wrong role) and the upload flow,
  in `@cloudflare/vitest-pool-workers`.
- Pipeline: a content branch with an unknown path, a schema error or a rule violation fails the validation step
  without running code from the branch.
- End to end, once per phase against the real environment: connector in Claude, login, save, preview, publish, upload.
- OWASP ASVS 5.0 L2: chapters V4, V5, V8, V10, V13 and V16 mapped to tests, complete in phase 5.

## 8. Phases

Each phase gets its own plan and merge request.

1. **CI for `tvb-site`** on GitHub Actions; repository moved to GitHub.
2. **Content repo and delivery:** `tvb-content`, build workflow, Pages production and previews, Access on previews,
   nightly build, `SITE_URL`/`SITE_NOINDEX` (mirror postponed). After this phase the site is online and can be shown;
   editing still runs through the local PoC: with `TVB_CONTENT_REMOTE` set, the PoC pushes each draft commit and each
   publish to `tvb-content`, and the preview link points to the Pages preview.
3. **`ContentBackend`** with the local implementation; a refactoring, all tests stay green.
4. **Worker:** GitHub implementation, MCP SDK v2, OAuth with Access, upload with R2, help page.
5. **Hardening:** ASVS mapping, CPU measurement (free plan or Workers Paid), runbooks for the admins
   (editor list) and the maintainers (accounts, secrets, transfer to the club).

## 9. Out of scope

- Web editor, four-eyes publishing, per-team permissions (reboot spec section 10).
- nuLiga ICS feeds and results (R12).
- Club domains and DNS; they follow the IONOS cleanup (sub-project 0).
