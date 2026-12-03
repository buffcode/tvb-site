# Full MCP Tool Set Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Extend the local MCP proof of concept from 9 tools to the full tool set of spec 6.1 of `2026-11-30-website-reboot-design.md` (19 tools), including PDF uploads for documents.

**Architecture:** One generic create-or-merge save flow (`save-merged.ts`) and one media helper (`media.ts`) carry all `save_*` tools; each tool file only declares its input shape, German description and the collection-specific rules. Uploads gain PDF support end to end (MCP record resolution and the poc upload server).

**Tech Stack:** as in `docs/superpowers/plans/2026-12-01-mcp-poc.md` (Node 26 type stripping, `@modelcontextprotocol/sdk` 1.32.2, zod 4.6.7, vitest).

**Builds on:** branch `feat/mcp-poc` at `c3020fc`; spec `docs/superpowers/specs/2026-12-01-mcp-poc-design.md`.

## Global Constraints

- All constraints of `docs/superpowers/plans/2026-12-01-mcp-poc.md` "Global Constraints" still apply (no build step, `mcp/` and `poc/` never import each other, `.poc/` contract, German user-facing text, English identifiers, git via `execFile`, stdout reserved for MCP, TDD, attribution lines in commits, no `--no-verify`, `erasableSyntaxOnly`: no constructor parameter properties).
- Tool set after this plan (19, names exact): `list_content`, `get_content`, `list_drafts`, `get_preview`, `save_team`, `save_department`, `save_person`, `assign_role`, `save_venue`, `save_news`, `save_event`, `save_document`, `save_sponsor`, `save_fees`, `save_page`, `request_upload`, `publish_draft`, `discard_draft`, `archive_content`.
- Annotations: `list_content`, `get_content`, `list_drafts`, `get_preview` → `readOnlyHint: true`; `publish_draft`, `discard_draft`, `archive_content` → `destructiveHint: true`; all other tools are non-destructive writes.
- Create-or-merge rule for every `save_*` except `save_news` (unchanged: create, or replace with `id`): without `id` a new entry is created with id `slugify(<name or title>)`, made unique with `-2`, `-3`, …; with an existing `id` the given fields are merged into the stored entry (top-level fields replace, lists are replaced whole, unsent fields stay); with an unknown `id` a new entry with exactly that id is created. Ids are checked with `ID_PATTERN` before any file access.
- Markdown collections (`news`, `pages`): body text comes in a separate `text` field. For `save_page`, `text` is optional when changing an existing page (body stays).
- Media fields accept `{ uploadId }` (from `request_upload`) or `{ file: 'media/<name>' }` (existing file), never both. An upload is copied to `media/<entry-id>.<ext>` (for a field other than the main one: `media/<entry-id>-<field>.<ext>`); other extensions of that same target name are removed in the same commit. Upload ids are marked used only after a successful save.
- Upload limits: images (JPEG `FF D8 FF`, PNG `89 50 4E 47`, WebP `RIFF....WEBP`) at most 2 MB; PDF (`%PDF-`) at most 5 MB (5 242 880 bytes). PDFs are stored unchanged and never rendered.
- `archive_content`: input `{ collection, id, archived?: boolean = true }`; sets the `archived` field (false restores). Every collection has `archived`.
- `list_drafts`: lists every `draft/*` branch of the content repo with the number of commits not yet on `main`, marking the caller's own draft.

---

### Task 1: Generic save flow and media helper; refactor save_event, save_team, save_news

**Files:**
- Create: `mcp/src/save-merged.ts`, `mcp/src/media.ts`
- Modify: `mcp/src/tools/save-event.ts`, `mcp/src/tools/save-team.ts`, `mcp/src/tools/save-news.ts`
- Test: `mcp/tests/save-merged.test.ts`, `mcp/tests/media.test.ts`, existing `mcp/tests/tools-content.test.ts` stays green

**Interfaces:**
- Produces:
  - `mediaInputSchema` (zod): `z.strictObject({ uploadId: z.string().optional(), file: z.string().optional() })` plus, for photo-like fields, `photoInputSchema` = media input + `alt: z.string().min(1)` + `caption?: z.string()`.
  - `resolveMedia(ctx, dir, { entryId, field, input, kinds: ('image'|'pdf')[] }): Promise<{ ok: true; ref: string; extraFiles; removeFiles; uploadId?: string } | { ok: false; message: string }>` — validates exactly-one source, resolves the upload (`resolveUpload`), checks the extension against `kinds` (German message otherwise), computes the target name per Global Constraints and the files to remove.
  - `saveMerged(ctx, { collection, id?: string, fields: Record<string, unknown>, nameField: 'name' | 'title', body?: string, media?: MediaRequest[] }): Promise<ToolResult>` where `MediaRequest = { field: string; input: unknown; kinds; main?: boolean; photo?: boolean }`. Implements the create-or-merge rule, resolves each media request into the entry (for `photo: true` the stored value is `{ file, alt, caption? }`, otherwise the plain `media/...` string), drops `undefined` fields, calls `saveEntry` with extra/remove files, marks uploads used after success.
- `save_team` now follows the create-or-merge rule (creating teams is part of the full tool set); its `photo` field accepts `photoInputSchema`.
- `save_news` keeps its replace semantics but uses `resolveMedia` for `image`.

- [ ] Write `mcp/tests/media.test.ts`: exactly-one rule; existing `file` passes through unchanged; upload copied to `media/<id>.webp`; non-main field target `media/<id>-logo.png`; other extensions of the target listed for removal; a PDF upload for `kinds: ['image']` is refused in German; unknown/used upload passes the `resolveUpload` message through.
- [ ] Write `mcp/tests/save-merged.test.ts` (against `createTestPoc()`): create without id derives slug and suffixes `-2` on collision; merge keeps unsent fields and replaces lists; unknown id creates with that id; invalid id (`../x`) refused before file access; `body` written for markdown collections and kept when omitted on merge; photo media stored as `{ file, alt }`; upload marked used only on success (a save that fails validation leaves it unused).
- [ ] Run, see RED. Implement `media.ts` and `save-merged.ts`.
- [ ] Refactor `save-event.ts`, `save-team.ts`, `save-news.ts` onto them. Update the team test that expected "unknown team refused" to the new create rule (a new team without required fields fails validation with a German issue list; an unknown id with all required fields is created). Keep all other existing tests green.
- [ ] `npx vitest run mcp && npm run lint && npm run typecheck`, commit `refactor(mcp): share one create-or-merge save flow and media resolution`.

### Task 2: PDF uploads

**Files:**
- Modify: `mcp/src/uploads.ts`, `mcp/src/tools/upload.ts`, `poc/src/upload-server.ts`
- Test: `mcp/tests/uploads.test.ts`, `poc/tests/upload-server.test.ts`

- [ ] Tests first: `resolveUpload` accepts a received `<id>.pdf` (ext `pdf`); upload server stores a `%PDF-` body as `<id>.pdf`; a PDF of 5 MB is accepted, 5 MB + 1 byte gets 413; an image over 2 MB still gets 413 (the stream limit is 5 MB, the image limit is checked after type detection); `detectImageType`-style detection renamed to `detectUploadType` returning `'jpg'|'png'|'webp'|'pdf'|undefined`.
- [ ] Upload page: `accept` includes `application/pdf`; a PDF is uploaded unchanged (no canvas), with status texts in German; images keep the canvas path (including the JPEG fallback).
- [ ] `request_upload` text mentions photos and PDF documents and which tools take the id (`save_news`, `save_person`, `save_team`, `save_sponsor`, `save_document`).
- [ ] Verify, commit `feat(mcp,poc): accept PDF uploads for documents`.

### Task 3: New content tools

**Files:**
- Create: `mcp/src/tools/save-department.ts`, `save-person.ts`, `assign-role.ts`, `save-venue.ts`, `save-document.ts`, `save-sponsor.ts`, `save-fees.ts`, `save-page.ts`
- Modify: `mcp/src/tools/index.ts`
- Test: `mcp/tests/tools-more.test.ts`

Each tool: `<name>Shape` = `{ id: idSchema.optional() (describe create vs change), ...patchShape(<schema>) }` with media fields replaced by the media input schemas, handler = one `saveMerged` call. German titles and descriptions; descriptions say "ohne id neu, mit id ändern; nicht genannte Felder bleiben, Listen werden ganz ersetzt".

| Tool | Collection | nameField | Media |
|---|---|---|---|
| `save_department` | departments | name | – (`description` is Markdown in YAML, plain field) |
| `save_person` | people | name | `photo` (photo, image, main) |
| `assign_role` | roles | title | – ; description says: sets `people` of a role (ids from `list_content people`), can also create a role with `title` and `kind` |
| `save_venue` | venues | name | – |
| `save_document` | documents | title | `file` (pdf or image, main) |
| `save_sponsor` | sponsors | name | `logo` (image, main) |
| `save_fees` | fees | title | – |
| `save_page` | pages | title | – ; `text` for the Markdown body (optional on change) |

- [ ] Tests first, one `describe` per tool with at least: create with required fields → committed entry readable with `readEntry`; change of one field keeps the others (e.g. `save_venue` rename of `sporthalle-beispiel` keeps street and city); one validation failure returns `isError` with the German issue list. Plus: `save_document` with a PDF upload stores `media/<id>.pdf`; `save_sponsor` with an image upload stores `media/<id>.<ext>` as `logo`; `save_person` photo stored as `{ file, alt }`; `assign_role` replacing `people` of `jugendleitung` with `['max-mustermann']`; `assign_role` with an unknown person id fails with the reference issue; `save_page` keeps the body when only `title` changes; `save_page` with a reserved id (e.g. `termine`) is refused by validation.
- [ ] Implement, register all in `index.ts` with the annotations from Global Constraints.
- [ ] Verify, commit `feat(mcp): add tools for departments, people, roles, venues, documents, sponsors, fees and pages`.

### Task 4: archive_content, list_drafts, registration, instructions and docs

**Files:**
- Create: `mcp/src/tools/archive.ts`, `mcp/src/tools/drafts.ts` (or extend `draft.ts`)
- Modify: `mcp/src/tools/index.ts`, `mcp/src/instructions.ts`, `mcp/src/content-repo.ts` (method `listDrafts(): Promise<{ branch: string; ahead: number }[]>`), `mcp/tests/server.test.ts` (tool list of 19), `docs/runbooks/poc-demo.md`, `docs/superpowers/specs/2026-12-01-mcp-poc-design.md` (tools section and out-of-scope list), `README.md` (mcp row)
- Test: `mcp/tests/tools-archive.test.ts`, `mcp/tests/content-repo.test.ts`

- [ ] Tests first: `archive_content` sets `archived: true` and commits (`<Label>: <title> archiviert` or the normal save message), `archived: false` restores, unknown id → German error, invalid id refused; `listDrafts` returns own branch with ahead count after a save and `[]` before; `list_drafts` text marks the caller's draft ("(dein Entwurf)"); server test expects the 19 names and the annotations of `archive_content` (destructive) and `list_drafts` (read-only).
- [ ] `instructions.ts`: workflow lists the content tools by area (Beiträge, Termine, Mannschaften und Abteilungen, Personen und Rollen, Orte, Dokumente, Sponsoren, Beiträge/Gebühren, Seiten) and says: before changing an entry read it with `get_content`; archive instead of delete; uploads for photos and PDFs via `request_upload`.
- [ ] Docs: runbook gets a "Werkzeuge" table (19) and two extra demo steps (rename a venue with `save_venue`; add a PDF document with `request_upload` + `save_document`); spec 2026-12-01: tool table updated to the full set, out-of-scope no longer lists the tools; README mcp row "tools for all content types".
- [ ] Full verification `npm run format:check && npm run lint && npm run typecheck && npm test`, commit `feat(mcp): add archive_content and list_drafts and document the full tool set`.
