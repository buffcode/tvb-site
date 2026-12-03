# Design: local MCP proof of concept

Date: 2026-12-01 · Status: design approved in brainstorming

## 1. Goal

Demonstrate the editing process of the reboot end to end on one machine, before the go/no-go decision
on MCP, Cloudflare and GitHub (sub-projects 3 and 4 of `2026-11-30-website-reboot-design.md`):

1. A person asks Claude to change the website (post, event, training time, photo).
2. A local MCP server validates the change and commits it to the person's draft branch.
3. A local preview shows the draft within seconds.
4. The person publishes the draft; the local "live" site shows it.

Clients: Claude Code for prototyping, Claude Desktop for the demo. Both start the server over stdio.

Success criteria:

- All four demo scenarios work from Claude Desktop: create a post, create or change an event,
  change a team's training slots, add an uploaded photo to a post. The full tool set (section 4,
  added later) additionally covers every other content type, PDF uploads, `archive_content` and `list_drafts`.
- Invalid input never reaches a commit; Claude gets a German list of field errors.
- Live changes only through `publish_draft`, and only after a green preview build of the current draft.
- The whole setup runs offline except for the Claude client itself.

## 2. Decisions

| Topic | Decision | Reason |
|---|---|---|
| Shape | Two processes: MCP server (`mcp/`) and local preview service (`poc/`) | Mirrors the target split: Worker writes Git, Actions build, Pages serves |
| Transport | stdio only | Works in Claude Code and Claude Desktop without a public URL or login |
| Content store | Local Git repo in `.poc/content`, seeded from `content-template/` | Same layout as the future `tvb-content`; Git history shows every change |
| Draft model | Branch `draft/<editor>` in a worktree `.poc/drafts/<editor>`; `main` is live | Same model as spec 6.1; the editor sees own changes, live stays untouched |
| Publish | Fast-forward only, and only if the preview build of the draft head passed | Spec 7: merge only branches whose last preview build passed; no automatic merges |
| Photo upload | Local upload page; the browser scales and re-encodes; the server checks magic bytes and size | Same flow as spec 6.3; Claude cannot pass a pasted chat image to an MCP server |
| Git access | `git` command line through `child_process.execFile` | No extra dependency; arguments are passed as an array, never through a shell |
| New dependency | `@modelcontextprotocol/sdk`, vetted per `meeva-core:dependency-vetting` | Official SDK; the server stays standards-compliant |
| Scope of `poc/` | Throwaway: replaced by GitHub Actions, Cloudflare Pages and the upload Worker in sub-projects 3 and 4 | Keeps the go/no-go cheap; `mcp/` tool logic is meant to survive |

## 3. Architecture

```
Claude Code / Claude Desktop ──stdio──► mcp/  (MCP server)
                                          │ validates with @tvb/schema, commits as the editor
                                          ▼
.poc/content           Git repo, branch main        = live
.poc/drafts/<editor>   worktree, branch draft/<editor> = draft
.poc/uploads/          pending and received uploads
.poc/status/           build status per branch
                                          │ polls branch heads every second
                                          ▼
poc/  (npm run poc)    astro build --outDir .poc/dist/<target>
   127.0.0.1:4410  Live      (from main)
   127.0.0.1:4411  Preview   (from draft/<editor>)
   127.0.0.1:4412  Upload page
```

`mcp/` and `poc/` never import each other. Their only contract is the `.poc/` directory:

| Path | Written by | Read by | Content |
|---|---|---|---|
| `.poc/content/` | `poc:init`, `mcp` (publish) | `poc` (live build) | Git repo, `main` checked out |
| `.poc/drafts/<editor>/` | `mcp` | `poc` (preview build) | worktree of `draft/<editor>` |
| `.poc/uploads/<id>.json` | `mcp` (`request_upload`), `poc` (upload received) | both | `{ id, editor, expiresAt, file?, preview?, usedAt?, usedAs? }`; `preview` is `<id>-preview.jpg` |
| `.poc/uploads/<id>.<ext>` | `poc` | `mcp` (`save_news`) | the processed image |
| `.poc/status/<branch>.json` | `poc` | `mcp` (`get_preview`, `publish_draft`) | `{ commit, state: building\|ok\|failed, log? }` |

`.poc/` is gitignored. `<editor>` is a slug derived from the editor's name.

### 3.1 Units

**`mcp/`** (workspace `@tvb/mcp`)

| File | Job |
|---|---|
| `src/server.ts` | stdio entry: reads config from the environment, registers tools and `instructions` |
| `src/config.ts` | `TVB_EDITOR` (`Name <email>`), `TVB_POC_DIR` (default `<repo>/.poc`), preview URL |
| `src/content-repo.ts` | Git operations: ensure draft worktree, write file, commit, restore, diff against `main`, fast-forward `main` |
| `src/content-files.ts` | Serialize entries to YAML or Markdown with frontmatter, by collection format |
| `src/save-entry.ts` | Shared save flow: write, validate with `loadContent`, commit or restore |
| `src/uploads.ts` | Create pending uploads, resolve a received upload into `media/` |
| `src/tools/*.ts` | One file per tool with its input schema, German description and handler |
| `src/instructions.ts` | Server `instructions`, built from `content-template/AGENTS.md` |

**`poc/`** (workspace `@tvb/poc`)

| File | Job |
|---|---|
| `src/init.ts` | `npm run poc:init`: create `.poc/content` from `content-template/`, commit as "Vorlage" |
| `src/watcher.ts` | Poll branch heads; on change, queue one build per target; never two builds of one target at once; rebuild every target once when the Berlin date changes (dated content such as notices) |
| `src/build.ts` | Run `astro build` with `CONTENT_DIR` and `--outDir`; write the status file |
| `src/static-server.ts` | Serve a built site directory on 127.0.0.1 |
| `src/upload-server.ts` | Upload page and endpoint |
| `src/targets.ts` | Build targets (live, then drafts with the oldest head commit first) and the preview the port serves: the built draft with the newest head commit, so the nightly rebuild does not switch it |
| `src/main.ts` | `npm run poc`: start watcher and the three servers |

## 4. Tools

Descriptions, responses and error messages are German. Every tool reads and writes the caller's draft worktree.

| Tool | Hint | Input | Behavior |
|---|---|---|---|
| `list_content` | `readOnlyHint` | `collection` | IDs and titles or names of the entries |
| `get_content` | `readOnlyHint` | `collection`, `id` | The entry as data (Markdown body as text) |
| `list_drafts` | `readOnlyHint` | – | Every `draft/*` branch with the number of commits not yet on `main`; the caller's own draft is marked |
| `save_news` | write | `id?`, `title?`, `date?`, `text?`, `teams?`, `departments?`, `image?: { uploadId \| file, alt }`, `gallery?`, `publishAt?`, `seoTitle?`, `seoDescription?` | Create a post (`title`, `date` and `text` required) or merge the given fields into an existing one (`id`). New ID: `<date>-<slug of title>`; refused if it exists |
| `save_event` | write | `id?` plus event fields | Create, or merge the given fields into an existing event |
| `save_team` | write | `id?` plus team fields (incl. `seoTitle`, `seoDescription`) | Create a team, or merge the given fields into an existing one (for example `trainingSlots`) |
| `save_department` | write | `id?` plus department fields | Create or merge a department |
| `save_person` | write | `id?` plus person fields | Create or merge a person (photo via `uploadId`) |
| `assign_role` | write | `id?`, `people?`, `title?`, `kind?` | Set the people of a role, or create or change a role |
| `save_venue` | write | `id?` plus venue fields | Create or merge a venue |
| `save_notice` | write | `id?` plus notice fields (`title`, `text`, `tone`, `from`, `to`, `scope`) | Create a time-bound notice (`title`, `text` and `scope` required; ID from the title) or merge the given fields into an existing one; `scope` (`global`, `teams`, `departments`, `venues`) is replaced as a whole; `null` removes `from` or `to`. The site shows it from `from` to `to` (Berlin build date) |
| `save_document` | write | `id?` plus document fields, `file?: { uploadId \| file }` | Create or merge a download; the file is an image or a PDF |
| `save_sponsor` | write | `id?` plus sponsor fields, `logo?: { uploadId \| file }` | Create or merge a sponsor |
| `save_fees` | write | `id?` plus fee table fields | Create or merge a fee table |
| `save_page` | write | `id?` plus page fields (incl. `seoTitle`, `seoDescription`), `text?` | Create or merge a text page; the body stays when `text` is omitted |
| `request_upload` | write | – | Create a pending upload; return its ID and `http://127.0.0.1:4412/u/<id>`; valid 30 minutes; the answer asks to call `view_upload` before saving a photo |
| `view_upload` | `readOnlyHint` | `uploadId` | Text plus MCP image content: the JPEG preview, else the uploaded image with its mime type; a PDF gives text only. Errors as `resolveUpload` (unknown, foreign, expired, not yet uploaded); an upload already used still shows and names the media file it became. The text asks Claude to describe the photo, write `alt` from it and ask for consent when children or young people are recognisable |
| `check_accessibility` | `readOnlyHint` | – | Checks every entry that is not archived (notices only until their `to`), and `home.yaml`, in the draft (else live): alt text of photos, gallery photos and home images missing, shorter than 5 characters, generic (`bild`, `foto`, `image`, `photo`, `logo`, also with a number like „Bild 1“) or the file name; Markdown headings that are empty or skip a level, counted from the heading the site puts above the text (page title for news and page bodies and the hero text, an h2 for the other fields and home sections); links whose text is empty, a bare address or domain, a generic phrase (`hier`, `mehr`, `klicken`, `link`) or longer than 100 characters; every Markdown image (the site does not show them). Backticks and fences count as text, as on the site. German answer grouped by entry, each finding with the tool call that fixes it; says so when there are none; adds a line when `home.yaml` is unreadable and the scheduled-post note for home texts that link to a post not yet published |
| `get_preview` | `readOnlyHint` | – | Preview URL, build state of the draft head, open changes against `main` grouped per entry (`neu`, `geändert`, `entfernt`, `umbenannt`, with media files), derived from `git diff --name-status` |
| `publish_draft` | `destructiveHint` | – | Fast-forward `main` to the draft head |
| `discard_draft` | `destructiveHint` | – | Reset the draft branch to `main` |
| `discard_entry` | `destructiveHint` | `collection`, `id` | Restore one entry and the media files its live and draft versions reference (and no other entry uses) from `main` (delete them if not on `main`) in one commit; refuses when nothing differs from live; a rename is not undone |
| `archive_content` | `destructiveHint` | `collection`, `id`, `archived? = true` | Set `archived` on an existing entry (`false` restores it); unknown ID is an error; nothing is deleted. Entries with a page of their own get the redirect `address → overview` (teams `/mannschaften/`, departments `/abteilungen/`, news `/aktuelles/`, events `/termine/`, pages `/`); restoring removes it again and points the redirects of the entry's former ids (from earlier renames) back at it when they still lead to the overview |
| `rename_content` | write | `collection`, `id`, `newId?` | Change an entry's ID (file name and thus address) in one commit; `newId` defaults to the slug of its name or title (news: `<date>-<slug of title>`). Rewrites every ID reference to it and internal Markdown links to the old address; media files stay. For teams, departments, news, events and pages it also adds the redirect `old address → new address` (venues have no page of their own, so none) and rewrites redirects that led to the old address. Refuses unknown or taken IDs and the required pages; an unchanged ID gets the normal answer "Die Adresse passt bereits zum Namen."; validation failure restores everything |
| `get_history` | `readOnlyHint` | `collection?`, `id?`, `limit? = 20` | Newest commits of `main`: short id, date (`TT.MM.JJJJ HH:MM`), author, subject and the changed entries from `git log --name-status`; with `collection` and `id` only that entry (`--follow`, renames included); `id` needs `collection` |
| `revert_change` | `destructiveHint` | `commit` | `git revert --no-commit` of a commit that is on `main` into the draft (hex id, 4 to 40 digits), validates the whole content, commits with the editor as author; a conflict or an invalid result resets the draft to its head and explains in German. Goes live only with `publish_draft` |
| `list_redirects` | `readOnlyHint` | – | All redirects of `redirects.yaml` (draft if present, else live) |
| `save_redirect` | write | `from`, `to` | Add `from → to` (e.g. old Joomla paths) or replace the redirect of `from`; redirects that led to `from` are pointed at `to` (no chains) |
| `remove_redirect` | `destructiveHint` | `from` | Remove the redirect of `from`; unknown `from` is an error |
| `get_navigation` | `readOnlyHint` | – | The menu (`navigation.yaml`, draft if present, else live) with the address of every target; broken targets are marked; without the file the default menu, said so |
| `save_navigation` | write | `main?`, `footer?` | Replace `main` and/or `footer` (the other keeps its stored or default value), validate, commit `Navigation geändert`; the answer names removed main items (and removed sub items) by label |
| `get_home` | `readOnlyHint` | – | The sections of `home.yaml` numbered with options and targets, plus the structure to send back; without the file today's home page, said so |
| `save_home` | write | `sections` | Replace the section list; images of `hero` and `text-image` as `{ uploadId \| file, alt, caption? }` stored as `{ file, alt, caption? }` (`media/home-<type>-<upload>.<ext>`); validate, commit `Startseite geändert`; the answer names removed sections by type and title |

`rename_content` also rewrites `page:`, `team:`, `department:`, `event:` and `news:` targets (with or without `#anchor`) and internal links in `navigation.yaml` and `home.yaml` in the same commit; `archive_content` refuses to archive an entry that menu or home page still point to and names the places; it also refuses to archive a team, department or venue that a notice which is not archived (expired ones included) lists in its `scope`, names the notices, marks expired ones („abgelaufen am TT.MM.JJJJ“) and suggests archiving those first. `rename_content` rewrites those `scope` lists. Design: `docs/superpowers/specs/2026-12-02-navigation-home-and-roadmap-design.md`.

Tool input schemas are derived from the collection schemas in `@tvb/schema`, so the tools accept exactly
what the build accepts. Every `save_*` creates or merges: without `id` a new entry gets the
slug of its name or title (refused with a hint if that ID exists); with an existing `id` the given fields are merged;
with an unknown `id` that exact ID is created. Merges replace whole top-level fields
(for example the full `trainingSlots` list); they do not merge inside lists, and the answer notes a list that became empty.
Input objects are strict: an unknown field is an error naming the field and the allowed fields. Markdown fields
refuse raw HTML.

### 4.0 Redirects

Redirects are content: the optional root file `redirects.yaml` is a list of `{ from, to }`. `from` is a site path starting with `/`
(no `//`, query, fragment, whitespace, `*` or `:`) and unique (a trailing slash is ignored); `to` is a site path or an `https:` link.
`to` must not be the `from` of another redirect (collapse instead), and `from` must not be the address of an existing, not archived entry
or of a fixed page. A missing file means no redirects; `loadContent` returns them as `store.redirects` and reports problems as
ordinary issues for `redirects.yaml`. The site build writes `dist/_redirects` (`<from> <to> 301`, Cloudflare Pages format) when there are
redirects; the preview server answers 301 for the entries of the `_redirects` it serves (with and without trailing slash).

### 4.1 Save flow

1. Build the entry (merge with the existing entry where the tool says so).
2. Write the file into the draft worktree. For an image, copy the upload to `media/<entry-id>.<ext>` first.
3. Run `loadContent` on the worktree: schema, security rules, references and required pages.
4. Issues: restore the touched files with `git restore` and `git clean` on those paths, return the German issue list.
5. No issues: commit with the editor as author and message `<Collection>: <title> (<id>)`, return the preview URL and the hint that the preview builds now.

### 4.2 Publish flow

1. Read `.poc/status/draft-<editor>.json`.
2. Refuse unless `commit` equals the draft head and `state` is `ok`; say why (still building, failed, or stale).
3. Refuse if `main` is not an ancestor of the draft head ("Live hat sich geändert").
4. Fast-forward `main` in `.poc/content` to the draft head. The watcher then rebuilds live.

### 4.3 Upload flow

1. `request_upload` writes `.poc/uploads/<id>.json` with editor and expiry. The ID is 128 bits of randomness.
2. The upload page at `/u/<id>` lets the person pick an image. The browser scales it to at most 2000 px
   on the long side and re-encodes it as WebP on a canvas, which drops EXIF and GPS data.
3. The endpoint accepts the upload only if the ID exists and has not expired or been used, the body is at most 2 MB,
   and the magic bytes say JPEG, PNG or WebP. It stores the file and records it in the JSON.
   The page sends the file in one `multipart/form-data` POST with the field `file`; for a photo it adds
   a JPEG preview (longest side at most 1024 px, quality 0.8) as the field `preview` (at most 300 KB,
   JPEG only). The server writes both and then updates the record once; the preview is stored as
   `<id>-preview.jpg` and recorded as `preview`. An oversized or non-JPEG preview is dropped and the
   main file is kept.
   `view_upload` shows the preview to Claude before it writes the alt text.
4. `save_news` with `image.uploadId` copies the file into the draft and commits it with the post.

## 5. Error handling

| Situation | Behavior |
|---|---|
| Schema or rule violation | Files restored; German list `field: rule`, same format as `formatIssues` |
| Unknown entry in `save_team`, `get_content` | German message naming collection and ID |
| Upload unknown, expired or not yet received | German message; nothing committed |
| Git command fails | Touched files restored; message without internal paths |
| Preview build fails | Old preview stays online; status `failed` with the log tail; `get_preview` reports it |
| Publish refused | German reason: build running, build failed, draft newer than build, or live changed |
| `TVB_EDITOR` missing or malformed | Server exits at start with a message on stderr; stdout stays reserved for MCP |

## 6. Testing

TDD, vitest, in the existing root test run.

| Area | Tests |
|---|---|
| `content-repo` | Against a temporary Git repo: worktree created once, commit author, restore, diff against `main`, fast-forward refused when diverged |
| `save-entry` and tools | Invalid input leaves no commit and returns the issue list; valid input commits; event merge keeps untouched fields; new post ID from date and title |
| `publish_draft` | Refused for missing, building, failed and stale status; succeeds for `ok` on the head |
| `uploads` | Unknown, expired and reused IDs; image copied into `media/` and referenced |
| Upload endpoint | Wrong magic bytes, over 2 MB, unknown ID rejected; valid WebP accepted |
| `watcher` and `build` | With a fake build command: one build per changed head, no parallel builds per target, status written; with an injected clock: one rebuild per target on a new Berlin date |
| `instructions` | Contain the editorial rules from `content-template/AGENTS.md` |
| Smoke | In-process MCP client (SDK in-memory transport): list tools, `save_news`, commit exists |

`docs/runbooks/poc-demo.md` describes setup, the Claude Desktop configuration and the demo script.

## 7. Out of scope

- Login, OAuth, Cloudflare Access, any network listener other than 127.0.0.1.
- Remote MCP (Streamable HTTP), GitHub App, CI, Cloudflare Pages.
- Four-eyes publishing, several editors at the same time.
