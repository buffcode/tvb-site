# Event Status and Times, Visible Phone Numbers, Upload Preview for Claude — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Roadmap items R2, R6 and R8 of `docs/superpowers/specs/2026-12-02-navigation-home-and-roadmap-design.md` (section 7), as narrowed by the user on 2026-12-03.

**User decisions (2026-12-03):**
- R2 without `registrationUrl` (no registration link or button).
- R6 without a release flag: no `phonePublic`. A stored `person.phone` is shown; storing it is the consent (rule 3 of `AGENTS.md` stays an editorial rule).
- R8 as planned.
- R7 (photo consent flag) is dropped: consent is implied by publishing.

**Architecture:** Event fields grow in `@tvb/schema`; the site reads them through helpers in `site/src/lib/views.ts`. Phone numbers render inside the shared `PeopleList` component. The upload page also sends a small JPEG preview; a new read-only MCP tool `view_upload` returns it as MCP image content, so Claude sees the photo before it writes the alt text.

**Builds on:** branch `feat/mcp-poc` (30 tools), plans of 2026-12-01 and 2026-12-02.

## Global Constraints

- All constraints of the earlier plans apply: no build step, `mcp/` and `poc/` never import each other, German user-facing text, English identifiers including tests, git via `execFile`, stdout reserved for MCP, TDD, attribution lines in commits, no `--no-verify`, `erasableSyntaxOnly`, format only with `npm run format` (oxfmt, never prettier), never touch `.poc/` of the working copy and never stop the service on ports 4410–4412.
- Visual design unchanged: reuse existing `dp-*` classes and tokens (`dp-badge--warning`, `dp-badge--danger` exist in `site/src/styles/components.css`), no new colours or spacing values.
- Existing content without the new fields renders exactly as today; the existing e2e suite stays green unchanged.
- Event `status`: `scheduled | cancelled | postponed`, default `scheduled`. Labels: `cancelled` → „Abgesagt“, `postponed` → „Verschoben“.
- Event `time`, `endTime`: `HH:MM` (existing `timeSchema`), optional. `endTime` only together with `time`. On a one-day event `endTime` is after `time`.
- Event `end`: optional; missing means `end = start`.
- Upload preview: JPEG, longest side at most 1024 px, at most 300 KB.
- Tool count after this plan: 31 (`view_upload` added, read-only).

---

### Task 1: Event status, start and end time, optional end date

**Files (expected):** `schema/src/types.ts`, `schema/src/index.ts` (export `eventEnd`), `schema/tests/`, `site/src/lib/views.ts`, `site/src/lib/home.ts`, `site/src/pages/termine/index.astro`, `site/src/components/EventDetail.astro`, `site/src/components/ContentItem.astro` (optional status badge), `site/src/components/home/*.astro` that show events, `site/tests/`, `mcp/src/instructions.ts`, `mcp/tests/`.

- [ ] Schema tests first:
  - event without `end` validates; `eventEnd(event)` returns `start`;
  - `status` defaults to `scheduled`; unknown status refused;
  - `endTime` without `time` refused (`Endzeit nur zusammen mit Beginn (time) angeben`, path `endTime`);
  - one-day event with `endTime <= time` refused (`Endzeit liegt vor dem Beginn`, path `endTime`); multi-day event with `endTime < time` allowed;
  - `end < start` still refused;
  - `content-template` still validates.
- [ ] Implement in `eventSchema`: keep it a `z.strictObject(...)` with `.refine`/`.superRefine` only (no `.transform`: `mcp/src/patch-shape.ts` reads `schema.shape`). Export `eventEnd(event: { start: string; end?: string }): string`. Replace every direct use of `event.end` in `site/` with `eventEnd(event)`.
- [ ] Site unit tests first (`site/tests/`):
  - `eventTime` prefers `event.time` over the schedule;
  - new `eventTimeLabel(event)`: `18:00 Uhr`, or `18:00–22:00 Uhr` with `endTime`, or `undefined`;
  - new `eventStatusLabel(event)`: `Abgesagt`, `Verschoben` or `undefined`;
  - `upcomingEvents` keeps an event without `end` on its start day and drops it the day after.
- [ ] Render:
  - event list (`/termine/`), home events and highlight sections, series block and the event page show the time label instead of the plain start time;
  - a cancelled or postponed event shows a visible badge with the label next to the date: `dp-badge--danger` for „Abgesagt“, `dp-badge--warning` for „Verschoben“, in list rows, home cards, series block and the event page header;
  - the badge is text, so screen readers read it; cancelled events stay listed until their end date.
- [ ] MCP: the `save_event` input gets the new fields through `patchShape`. Instructions: for a cancelled or postponed event set `status` instead of changing the title; `time`/`endTime` hold the time; `end` only for events over several days. Keep the rename rule text (tests check „ABGESAGT“). Test: `save_event` with `status: 'cancelled'` and `time` commits and validates; an event without `end` saves.
- [ ] Verify (`npm test`, `npm run typecheck`, `npm run lint`, `npm run build`, `npm run e2e`), commit `feat(schema,site,mcp): add event status and times, make the end date optional`.

### Task 2: Show stored phone numbers

**Files (expected):** `site/src/components/PeopleList.astro`, `site/src/lib/site.ts` (`telHref`), `site/tests/`, `mcp/src/tools/save-person.ts` (field description), `mcp/src/instructions.ts`, `mcp/tests/`.

- [ ] Tests first: `telHref('0261 123 45-6')` → `tel:0261123456`; `telHref('+49 (261) 12/34')` → `tel:+492611234`.
- [ ] `PeopleList` renders each person's name and, when `phone` is set, `Tel. <a href="tel:…">phone as stored</a>` after the name, separated from the next person as today. Used on contact, board, team, department and trainer pages; no other page changes.
- [ ] MCP: the `phone` input of `save_person` says the number is shown publicly next to the person (contact, team, board, department and trainer pages) and should only be stored on the person's own wish. Instructions: one sentence with the same content. Test: the `save_person` tool description or input schema mentions that the number is public.
- [ ] Verify as in Task 1, commit `feat(site,mcp): show stored phone numbers of people`.

### Task 3: Claude sees uploaded photos (`view_upload`)

**Files (expected):** `poc/src/upload-server.ts`, `poc/tests/`, `mcp/src/uploads.ts`, `mcp/src/result.ts` (image content), new `mcp/src/tools/view-upload.ts`, `mcp/src/tools/upload.ts` (answer text), `mcp/src/tools/index.ts`, `mcp/src/instructions.ts`, `mcp/tests/` (incl. `server.test.ts` tool list, count 31), docs (`docs/runbooks/poc-demo.md` tool table, spec 2026-12-01 tool table, spec 2026-12-02 section 7 status).

- [ ] Contract: the upload record (`.poc/uploads/<id>.json`) gets an optional `preview` (`<id>-preview.jpg`), next to `file`.
- [ ] `poc` tests first: `POST /u/<id>/preview` with a JPEG ≤ 300 KB before the main file → 200, file written, `preview` set in the record; non-JPEG → 415; larger → 413; after the main file exists → 409; unknown or expired id as for the main route. The main upload keeps working without a preview.
- [ ] Upload page: for a photo, scale a second canvas to at most 1024 px on the longest side, `toBlob('image/jpeg', 0.8)`, POST it to `location.pathname + '/preview'`, then upload the main file as today. A failed preview does not stop the main upload. PDFs send no preview.
- [ ] MCP tests first for `view_upload({ uploadId })` (read-only):
  - with preview → `content` = text plus `{ type: 'image', mimeType: 'image/jpeg', data: <base64> }`;
  - without preview (older upload) → the uploaded image itself as image content with its mime type;
  - PDF → text only, saying it is a PDF and Claude cannot see the content;
  - not yet uploaded, unknown id, other editor → error texts as `resolveUpload` gives them;
  - an upload already used still shows, with the media file it became.
  The text asks Claude to describe what it sees, write the alt text from it, and ask for consent when children or young people are recognisable (rule 2).
- [ ] `request_upload` answer: after the upload call `view_upload` before saving. Instructions: same order (request_upload → wait → view_upload → save with alt from what Claude saw). Never invent an alt text without looking.
- [ ] Docs: tool tables (31 tools); spec 2026-12-02 section 7 notes R2 (without registration link), R6 (without release flag) and R8 as done and R7 as dropped by decision.
- [ ] Verify (full suite, typecheck, lint), commit `feat(poc,mcp): let Claude see uploaded photos`.
- [ ] End to end: start a temporary `TVB_POC_DIR` service (other ports), upload a photo through the real upload page in a browser, call `view_upload` through a stdio MCP client and check the image content arrives.
