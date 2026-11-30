# Design: reboot of the TV Biefang 1912 website

Date: 2026-11-30 · Status: design approved in brainstorming, spec under review

## 1. Goal

Replace the hacked Joomla site of TV Biefang 1912 e.V. (`tvbiefang1912.de`, `tvbiefang.de`) with:

- a static website with a completely new design,
- content that non-technical volunteers maintain through their AI client via a remote MCP server,
- a minimal attack surface: no database, no server-side rendering, no public CMS admin.

We do not migrate content. The club supplies current content; the inventory of the old site
(`docs/research/2026-11-30-old-site-inventory.md`) defines structure and content types.

## 2. Decisions

| Topic | Decision | Reason |
|---|---|---|
| Approach | Content in Git as single source of truth; custom remote MCP server with task-shaped tools | Narrow, schema-checked writes; Git history allows revert |
| AI client | Claude (web, desktop, mobile). The MCP server stays standards-compliant for other clients | Claude allows write tools on every plan, Free included. ChatGPT allows them at most on Business/Enterprise/Edu (admin-managed), so it is not an option for volunteers |
| Repositories | Two repos: `tvb-site` (code) and `tvb-content` (content only). The backend can write only to `tvb-content` | A compromised backend can never change code that a build executes |
| Editing paths | v1: MCP only. v2: web editor on the same backend | Smallest initial attack surface; web editor follows after review |
| Lockout fallback in v1 | A maintainer edits Git directly; nightly repo mirror to a second remote | No dependency on one client or one account |
| Authentication | Bought, not built: OAuth 2.1 library plus Cloudflare Access (email one-time code) | Auth, sessions and OAuth are about 80 ASVS L2 requirements; proven components cover them |
| Hosting | H1: Cloudflare Pages + Worker + Access, GitHub + Actions, on club accounts | No server to patch; US provider covered by DPA and privacy notice. Cost v1: 0 € (GitHub Free, Cloudflare free plans); Workers Paid 5 $/month only if the PDF measurement fails (section 6.3) |
| Permissions | Two roles: `editor`, `admin`. Admins maintain the editor list in the Cloudflare dashboard, not through a tool. No four-eyes publishing in v1 | YAGNI; no self-built permission management |
| Static site generator | Astro with content collections and zod schemas | The same schemas validate site build, MCP tools and CI |
| Match schedules | Fetched from nuLiga ICS feeds at build time, never edited by hand | The old site automated them through 8 imported calendar feeds. **Assumption:** the feeds come from nuLiga; verify before sub-project 3 |

## 3. Sub-projects

Each sub-project gets its own plan. This spec details sub-projects 1 and 4 and fixes the frame for the others.

| # | Sub-project | Depends on | Status |
|---|---|---|---|
| 0 | Incident cleanup of the old site | access to IONOS | documented in `docs/runbooks/incident-cleanup.md`, waiting for access |
| 1 | Schemas, content model, site skeleton | – | this spec |
| 2 | Visual design (variants in the browser with the design picker) | 1 | own decision round |
| 3 | Pipeline and hosting (CI, Pages, previews, ICS build, mirror) | 1 | frame in this spec |
| 4 | MCP server, login, upload | 1, 3 | this spec |
| 5 | Content intake with the club, entered through the MCP tools | 2, 3, 4 | first real test of the tools |

## 4. Architecture

```
Volunteer ── Claude ──HTTPS + OAuth 2.1──► MCP server (Cloudflare Worker)
    │                                        │  task-shaped tools, schema checks
    └── browser ── upload page, preview ─────┤  same login (Cloudflare Access)
                                             │
                                             ▼  GitHub App (contents: write on tvb-content only, no workflows)
                          tvb-content (private): data files + media ── draft/<editor> branches
                                             │ push → repository_dispatch
                                             ▼
nuLiga ICS feeds ── nightly ──► tvb-site Actions: code from protected main + content from the pushed branch
                                             │   validate → astro build → checks → deploy (direct upload)
                     preview per draft branch ◄── Cloudflare Pages (behind Access)
                     production on main       ◄── Cloudflare Pages (public, static)
```

### 4.1 Repository layout

**`tvb-site`** (code; the backend has no access):

| Path | Job |
|---|---|
| `schema/` | zod schemas of all content types and the security rules. Used by `site/`, `mcp/` and CI |
| `site/` | Astro site. Reads only the checked-out content and the generated match data. The build fails on any schema error |
| `mcp/` | Remote MCP server: Streamable HTTP, OAuth 2.1, tools, upload endpoint. Bundles `schema/` at deploy |
| `.github/` | CI workflows: validate, build, deploy, nightly ICS build, mirror |
| `docs/` | Specs, plans, runbooks, research |
| `content-template/` | Fictional sample content in the `tvb-content` layout, plus its `AGENTS.md`. Used by tests and local development, and as seed when `tvb-content` is created |

`tvb-site` is the monorepo for all code. Live content never lives in it: GitHub App permissions apply per repo,
not per path, and a second copy would create a second writer next to the backend.
The build and local development read content from `CONTENT_DIR` (default `content-template/`; in CI the checkout of `tvb-content`).
There is no Git submodule, because the public repo must not depend on a private one.

**`tvb-content`** (data only): one file per entry, YAML for structured data and Markdown for body text, `media/` for uploads.
It contains no code, no `package.json` and no build configuration. The validator rejects any path outside the known content folders.

Each unit has one job and a defined interface: `schema/` exports types and validators; `mcp/` and `site/`
depend only on `schema/` and on the content repo, never on each other.

**Rule:** every build and every check takes its code from protected `main` of `tvb-site`.
It never executes anything from a content branch; content is only parsed as data.

## 5. Content model (sub-project 1)

### 5.1 Types

| Type | Key fields |
|---|---|
| Team | name, gender (w/m/mixed), age class, season, league and group (optional) or "tournaments only", coach roles, training slots (weekday, start, end, venue), nuLiga team URL and ICS feed, photo (upload ID, alt text, caption) |
| Department | name, description, leader role, training slots, intake status ("open", "full, please ask first") |
| Person | name, optional photo, optional phone |
| Role | title, kind (board, trainer, department, function), term end, mail alias, assigned person(s), may stay empty. The link to a team or department is stored only on the Team (`coaches`) or Department (`leader`), never twice |
| Venue | name, address, type (hall, field, clubhouse), directions, parking, notes |
| News | date, title, Markdown text, image, team or department tags |
| Event | title, date range, venue, age classes, fees and deadlines, schedule rows, participant list per class, documents, sponsors, live-ticker link, helper sign-up link. One entry per year |
| Document | title, group, file (upload ID), year or version |
| Sponsor | name, logo (upload ID), URL, level, tournament-partner flag |
| FeeTable | category, amount, period, extra fees |
| Page | title, Markdown text, menu position. For history, Förderverein, prevention, membership, legal pages |

References use IDs, for example `coaches: [trainer-damen-1]`.

### 5.2 Generated views

The site generates these views from the data. Nobody maintains them by hand:

- board and offices (from Role),
- coach overview (from Team and Role),
- age classes with birth years (from season and age class),
- training times (from Team and Department),
- contact directory (from Role mail aliases),
- match schedules per team (from nuLiga ICS),
- `/jugendturnier` redirects to the Event of the current year; earlier years stay as archive.

### 5.3 Security rules (enforced)

These rules protect the site. The backend enforces them as schema rules, and CI checks them again.

1. Contact emails appear only as role mail aliases (for example `jugend@…`). There is no free-text email field.
2. Links must use `https:`; Markdown text may also link site-relative paths starting with a single `/`. Images and files come only from upload IDs, never from external URLs.
3. Body text is a Markdown subset: headings, lists, links, bold, italic. No HTML, no embeds.

### 5.4 Editorial rules (agent rules, not enforced)

Privacy and child protection are editorial judgement. The editors can waive them, so the schema does not hard-wire them.
They reach the AI client as agent rules:

- in the MCP server's `instructions`, which the client receives at connection,
- in the descriptions of the affected tools (`save_team`, `save_news`, `save_person`, `request_upload`),
- in `AGENTS.md` of `tvb-content` for maintainers who edit the repo directly.

The rules, in German in the server text:

1. Do not name minors in photo captions or texts. No player profiles for youth teams.
2. Publish photos of minors only if the volunteer confirms that consent exists.
3. Publish private phone numbers only on explicit request of the person concerned; prefer role mail aliases.
4. Do not publish names in helper lists; show fill status only.
5. When a rule applies, the assistant asks once and then follows the volunteer's decision.

### 5.5 Legal pages

- One Impressum page with two blocks: the main club and the Förderverein Jugendhandball (a separate legal entity).
  Legal basis: DDG and §18 MStV.
- A new website privacy notice. It covers hosting at Cloudflare, absence of tracking, external links (nuLiga, social media).
- The club's internal data-protection policy stays available as a Document.
- Prevention contacts and the "Kummerkasten" are linked from every page.

## 6. MCP server (sub-project 4)

### 6.1 Tools

| Tool | Hint | Purpose |
|---|---|---|
| `list_content`, `get_content` | `readOnlyHint` | Read published and draft content |
| `list_drafts`, `get_preview` | `readOnlyHint` | Show open changes and the preview URL |
| `save_team`, `save_department`, `save_person`, `assign_role`, `save_venue`, `save_news`, `save_event`, `save_document`, `save_sponsor`, `save_fees`, `save_page` | write | Create or update one entry; each tool has its own narrow input schema |
| `request_upload` | write | Return a short-lived upload link; the upload returns an upload ID |
| `publish_draft` | `destructiveHint` | Merge the editor's draft branch into `main` |
| `discard_draft` | `destructiveHint` | Delete the editor's draft branch |
| `archive_content` | `destructiveHint` | Set `archived: true`; history stays in Git |

- Every `save_*` call validates against `schema/`, writes a commit on `draft/<editor>` and returns the preview URL.
- Tool responses and error messages are German, because the club works in German.
- There is no tool for arbitrary files, paths, HTML or Git operations.

### 6.2 Login and authorization

- The Worker acts as OAuth 2.1 authorization server and resource server toward Claude:
  PKCE S256, protected resource metadata (RFC 9728), `resource` indicator (RFC 8707), CIMD with DCR as fallback,
  rotating refresh tokens. An established library provides this (candidate: `workers-oauth-provider`).
- The person logs in at Cloudflare Access with an email one-time code.
- Our own code checks: valid token, email on the allowlist, role.
- The allowlist is configuration, not code: the Cloudflare Access policy admits the editors' emails,
  and a Worker secret lists the emails with role `admin`. The two club admins change both by hand in the Cloudflare dashboard.
  Cloudflare's own audit log records these changes. There is no tool for managing editors.
- Each request authorizes again; there is no implicit trust from an earlier call.

### 6.3 Upload

- The upload page uses the same login.
- **In the browser:** the upload page scales images to at most 2000 px and re-encodes them (canvas).
  This removes EXIF and GPS data and reduces a phone photo to about 300–500 KB.
- **In the Worker:** only login, file type by magic bytes (JPEG, PNG, WebP, PDF) and size limit
  (images 2 MB after browser processing, PDFs 5 MB). The Worker does no image processing, so it stays on the free plan (10 ms CPU).
  **Assumption to measure in sub-project 4:** base64 encoding of a 5 MB PDF for the GitHub API fits into 10 ms CPU.
  Fallback: Workers Paid (5 $/month).
- **In the build:** Astro/sharp creates the responsive sizes and drops metadata again.
  Published images therefore contain no EXIF data, even if the browser step was skipped.
- PDFs are stored unchanged and never rendered by our code.
- The upload commits the file to `media/` in `tvb-content` on the editor's draft branch and returns the upload ID.

## 7. Pipeline and hosting (frame for sub-project 3)

- **Repo visibility, all on GitHub Free:**
  - `tvb-site` is **public**. It holds code only, no personal data. Branch rulesets are free on public repos and protect `main`.
  - `tvb-content` is **private**. Git history and commit authors (editor emails) must not be public,
    and personal data removed from the site must be erasable (GDPR Art. 17). Drafts stay unpublished.
- **GitHub App** for the backend: installed on `tvb-content` only, permission `contents: write`, no `workflows` permission.
  GitHub therefore rejects every change to workflow files from the backend.
- **No rulesets on `tvb-content`.** The backend may publish legitimately through `publish_draft`,
  so a ruleset on content `main` would not stop a compromised backend. The real boundaries are:
  1. repo separation: the backend cannot change code,
  2. validation in the build: invalid content never deploys, the last good version stays online,
  3. the nightly mirror: a backup if history is force-pushed away.
- **Content check:** the build validates content with the validator from `tvb-site` `main` before every deploy.
  It fails on schema errors, security-rule violations and paths outside the known content folders.
  `publish_draft` merges only branches whose last preview build passed.
- **Audit trail:** every commit has the editor as author and the app as committer.
- **Build and deploy:** GitHub Actions in `tvb-site` build and upload to Cloudflare Pages (direct upload),
  every draft branch as preview behind Access, `main` as production. Pages never builds from a content branch on its own.
- **Nightly build:** fetches the nuLiga ICS feeds. If a feed fails, the build uses the last good data or shows a link to nuLiga.
  A deploy never fails because of nuLiga.
- **Mirror:** a nightly job mirrors the repo to a second remote (for example Codeberg).
- **Accounts:** all accounts belong to the club, with two admins and documented access.

## 8. Error handling

| Situation | Behavior |
|---|---|
| Schema violation | Tool returns a German list: field and broken rule, for example `links[0]: Nur https-Links erlaubt` |
| Git API error | Idempotent retry; after that a clear error message, no partial commits |
| Publish conflict | `publish_draft` stops with a message; it never merges automatically |
| Token invalid or email not on allowlist | 401 with `WWW-Authenticate` and resource metadata; no details about the reason |
| Upload rejected | Message with the reason (type, size) |
| nuLiga feed down | Build continues with last good data |

Logs never contain tokens or content data. The only personal data in logs is the acting editor's email. Git commits carry the editor as author.

## 9. Testing

Development follows TDD: red, green, refactor.

| Area | Tests |
|---|---|
| `schema/` | Unit tests per type; every security rule starts as a failing test |
| Agent rules | Test that the server `instructions` and the affected tool descriptions contain the editorial rules |
| `mcp/` tools | Tests against a Git test double; contract tests against the MCP SDK |
| Auth | Resource-server checks: missing token, wrong audience, email not on allowlist, wrong role |
| Upload | Wrong magic bytes, oversize, EXIF removed after re-encoding |
| Content check | A content branch with a path outside the content folders, a schema error or a rule violation fails; the check runs no code from the branch |
| `site/` | Playwright end-to-end tests and axe accessibility checks on the built pages |
| Security | The relevant OWASP ASVS 5.0 L2 requirements, mainly chapters V4, V5, V8, V10, V13 and V16, mapped to tests. The plan of sub-project 4 takes the IDs from the ASVS script |

## 10. Out of scope for v1

- Web editor (v2, same backend).
- Four-eyes publishing and per-team permissions.
- Newsletter with double opt-in.
- Online forms; the only candidate later is an anonymous "Kummerkasten".
- Helper sign-ups (the Event links to an external tool).
- Content migration from the old site.

## 11. Open points for the club

- Current status of Capoeira, Alte Herren, hobby football.
- Is the Förderverein still active, and who is its board?
- Status of the "Qualitätsbündnis Sport NRW".
- Who receives which role mail alias? Where are the mailboxes hosted after the IONOS cleanup?
- Which of the 8 calendar feeds belong to which team?
- Which volunteers edit, and do they have Claude accounts?
- The club board accepts Cloudflare as a US provider (DPA, privacy notice).
- This repository (`tv-biefang-website`) is the monorepo and becomes `tvb-site` on GitHub (remote `origin`).
  `tvb-content` is created in sub-project 3, seeded from `content-template/`.
