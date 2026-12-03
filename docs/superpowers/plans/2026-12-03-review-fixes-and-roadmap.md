# Open Review Findings and Roadmap R1, R3, R4, R5, R9 — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix every open review finding (except the "Technik" items) and implement roadmap items R1, R3, R4, R5 and R9 of `docs/superpowers/specs/2026-12-02-navigation-home-and-roadmap-design.md` section 7.

**User decisions (2026-12-03):**
- Fix all open findings except "Technik": the cross-spawn override, configurable poc ports, CI and moving the e2e helper scripts stay open.
- Implement R1, R3, R4, R5 and R9.
- R10 is dropped. The workaround is one `save_team` call per team, published together with one `publish_draft`.
- R11 and R12 stay open.
- R5 uses the data of the current live site. The texts are in `docs/research/2026-12-03-live-site-legal/`.

**Architecture:** Same layering as before. New fields and the new collection `notices` live in `@tvb/schema`. The site renders them through helpers in `site/src/lib/`. MCP tools follow the existing `saveMerged`/`strictInput` pattern. Time-dependent content (notices, scheduled posts, fee tables valid from a date) is decided at build time with the Berlin date. The poc service rebuilds when the date changes, so it works locally. The nightly build on Cloudflare stays in sub-project 3.

**Builds on:** `main` at a0eeedd (31 tools). Branch `feat/roadmap-r1-r9`.

## Global Constraints

- All constraints of the earlier plans apply:
  - no build step;
  - `mcp/` and `poc/` never import each other;
  - German user-facing text that says what to do next;
  - English identifiers, including tests;
  - git via `execFile`;
  - stdout reserved for MCP;
  - TDD;
  - commit attribution lines;
  - no `--no-verify`;
  - `erasableSyntaxOnly`;
  - format only with `npm run format` (oxfmt, never prettier);
  - never touch `.poc/` of the working copy and never stop the service on ports 4410–4412.
- `eventSchema`, `pageSchema`, `newsSchema` and the other entry schemas stay `z.strictObject` with refinements only, never `.transform`, because `mcp/src/patch-shape.ts` reads `.shape`.
- The visual design stays as it is: reuse the `dp-*` classes and tokens, with no new colours or spacing values.
- Content without the new fields renders exactly as today. The existing e2e suite stays green. It may only change where a task changes template content on purpose (Task 3), and the task says so.
- The time-dependent rules use `today()` from `site/src/lib/site.ts` (Berlin date).
- Tool count after this plan: 33 (31 + `save_notice` + `check_accessibility`).

---

### Task 1: Open review findings

**Files (expected):** `mcp/src/redirects.ts`, `mcp/src/tools/rename.ts`, `mcp/src/tools/archive.ts`, `mcp/src/tools/discard-entry.ts`, `mcp/src/media.ts`, `mcp/src/save-merged.ts`, `mcp/src/patch-shape.ts`, `mcp/src/tools/home.ts`, `mcp/src/tools/navigation.ts`, `mcp/src/content-repo.ts`, `mcp/src/instructions.ts`, `schema/src/home.ts`, `schema/src/references.ts`, `schema/src/markdown.ts`, `schema/src/navigation.ts`, `site/src/lib/navigation.ts`, `site/src/lib/views.ts`, `site/src/pages/kontakt.astro`, `poc/src/upload-server.ts`, `mcp/src/uploads.ts`, tests.

- [ ] **Redirects.** Each needs a test first.
  - Restoring (`archived: false`) an entry also points redirects from its former ids back at the restored address. Today `/a/` stays on the overview after rename a→b, archive b, restore b.
  - A rename back (b→a) removes the now-pointless redirect `/a/ → /b/` instead of leaving a self-loop or a stale redirect.
  - Outgoing chains are collapsed when an entry's own address becomes a redirect source: existing `x → old` become `x → new`. This already happens for exact matches; keep it, and cover a chain of three.
- [ ] **Media.**
  - `discard_entry` decides which media files belong to the entry by the references in the entry's live and draft versions, not by the file name. Test: two collections with the same id; discarding one leaves the other's media alone.
  - Optional photo and image fields accept `null` to remove them: `save_person.photo`, `save_team.photo`, `save_news.image`, and the image fields of `save_home` sections that are optional. Removing deletes the media file when no other entry references it.
  - When `save_home` replaces or drops a section image, a media file no longer referenced anywhere is deleted in the same commit.
  - Instructions: replace the sentence that photos cannot be removed.
- [ ] **Upload preview bound to the file.**
  - The upload page sends the main file and the preview in one `multipart/form-data` POST to `/u/<id>`, with fields `file` and optional `preview`. Parse it with the standard `Request.formData()` of Node.
  - The server writes both, then updates the record once.
  - Remove the separate `/preview` route.
  - Limits stay: images 2 MB, PDFs 5 MB, preview JPEG 300 KB. An oversized or non-JPEG preview is dropped and the main file is kept.
  - Tests cover: main only; main plus preview; bad preview dropped; second POST → 409.
- [ ] **Home and menu.**
  - `checkHome` reports a `series` value of `series` and `events` sections that no active event uses: `Reihe „<x>“ hat keinen Termin`.
  - `get_navigation` without `navigation.yaml` says when the default "Verein" menu leaves out club pages, and names them. It also says that `save_navigation` can list them. `save_page` with `section: club` gives the same hint when the default menu is in use and the page does not fit.
  - `relatedLinks` carries the `external` flag. External related links get the visually hidden „(externer Link)“ like the menu.
- [ ] **Schema.**
  - The duplicate `mailAlias` check ignores archived roles.
  - The HTML check ignores inline code and fenced code blocks: `` `<br>` `` is allowed, and raw `<br>` is still refused.
- [ ] **Site.**
  - The trainer-team list on `/kontakt/` (`ContentItem` text) shows coach names with their phone numbers, like `PeopleList`.
  - One `Record` of status → `{ label, tone }` in `site/src/lib/views.ts` replaces `STATUS_LABELS` plus the tone ternary.
  - Sort the imports in `HomeSeries.astro`, `HomeEvents.astro` and `site/src/lib/home.ts`.
- [ ] **MCP small items.**
  - Add a drift test: every address in `FIXED_ADDRESSES`/area keys resolves to a built page. Compare with `site/src/pages`.
  - `get_preview`/changes use `main..HEAD`, not `main...HEAD`, where the intent is "commits on the draft".
- [ ] Verify with `npm test`, typecheck, lint, build and e2e. Commit `fix(mcp,schema,site,poc): resolve open review findings`.

### Task 2: R3 time-bound notices and the daily rebuild

**Files (expected):**
- schema: `schema/src/types.ts` (collection `notices`), `schema/src/registry.ts`, `schema/src/references.ts`;
- site: `site/src/lib/notices.ts`, `site/src/components/Notices.astro`, the team, department, venue (`/hallen/`), training and home pages;
- MCP: `mcp/src/tools/save-notice.ts`, `mcp/src/tools/index.ts`, `mcp/src/references.ts` (rename/archive);
- poc: `poc/src/watcher.ts` (date change);
- docs and tests.

- [ ] **Schema.** Collection `notices`, a YAML file per entry:
  - `title` (1–120);
  - `text` (Markdown);
  - `tone` (`info|warning`, default `info`);
  - `from` and `to` dates, both optional, with `to >= from`;
  - `scope`: `global: boolean` (default false), plus the lists `teams`, `departments` and `venues` (ids, default `[]`);
  - `archived`.
  
  Validation:
  - at least one scope;
  - ids must exist and must not be archived (`Verweis ins Leere` style);
  - `scope.global` may stand alone.
- [ ] **Site.**
  - `visibleNotices(store, today, filter)` shows a notice when it is not archived and `from <= today <= to`; open ends are allowed.
  - Where notices appear:
    - a team page: global notices plus notices for that team, its venues (venues of its training slots) and none else;
    - a department page: global, the department, its venues;
    - `/hallen/`: each venue card gets the notices for that venue;
    - `/trainingszeiten/`: notices scoped to any venue listed, above the table;
    - home page: global notices above the first section.
  - Render with the existing notice styling of the home `notice` section (`dp-` classes; `tone` warning uses the same variant). Each notice is a `section` or `aside` with a heading (`aria-labelledby`).
  - Unit tests cover the window, the scopes and archived notices.
- [ ] **MCP.**
  - `save_notice` follows the `saveMerged` pattern (create without id, slug from title, merge with id).
  - `list_content`, `get_content`, `archive_content`, `rename_content` and `discard_entry` support `notices`.
  - Rename and archive of a team, department or venue update or refuse the notice references like other references.
  - Instructions:
    - temporary hints (hall closures, training cancelled) go to `save_notice` with `from`/`to`;
    - `venue.notes` is only for permanent hints;
    - a notice disappears by itself after `to`.
- [ ] **poc.** The watcher rebuilds live and every preview once when the Berlin date changes (check each tick; remember the last build date per target). Test with an injected clock.
- [ ] Verify everything and the e2e suite. Commit `feat(schema,site,mcp,poc): add time-bound notices`.

### Task 3: R5 legal pages with live-site data

**Files (expected):** `schema/src/types.ts` (`pageSchema.updated`), `site/src/pages/[page].astro` or the text-page layout ("Stand"), `mcp/src/tools/draft.ts` (`publish_draft` check), `mcp/src/legal.ts` (marker), `content-template/pages/impressum.md`, `content-template/pages/datenschutz.md`, e2e adjustments if they assert template legal text, tests.

- [ ] **Schema.** Pages get an optional `updated` date. The site shows `Stand: <dd.mm.yyyy>` under the title of every page that has one.
- [ ] **Placeholder check.** `publish_draft` refuses while a required page (`impressum`, `datenschutz`, `praevention`) contains the template marker `Musterangaben aus der Vorlage`. The refusal names the pages and says what to do: replace the text with `save_page`. Test it, and make sure the check reads the draft, not `main`.
- [ ] **Impressum.** Build it from `docs/research/2026-12-03-live-site-legal/impressum-verein.txt` and `impressum-foerderverein.txt`:
  - Two sections, „Turnverein Biefang 1912 e.V.“ and „Förderverein Jugendhandball TV Biefang 1912 e.V.“. Each has the address, the authorised board, the register court and number where given, and the person responsible for content.
  - Use current legal references: „Verantwortlich für den Inhalt nach § 18 Abs. 2 MStV“; liability text per DDG instead of TMG.
  - E-mail via the role addresses (`webmaster@tvbiefang1912.de`, `foerderverein@tvbiefang.de`).
  - Leave out bank details; an imprint does not need them.
  - Set `updated` to the date of the change.
- [ ] **Datenschutz.** The live page holds only the club's internal data-protection rules of 2018, not a privacy notice for a website. Write a privacy notice for this site:
  - the controller from the imprint data;
  - hosting: static pages, provider named as "Hosting-Anbieter (Cloudflare Pages)", server logs;
  - no cookies, no tracking, local fonts;
  - maps only after a click (OpenStreetMap, data transfer named);
  - the contact form opens the visitor's own mail program, so no data reaches the site;
  - e-mail contact;
  - publication of the names and functions of board, department heads and coaches, citing § 3 of the club's data-protection rules;
  - photos per the club's rules;
  - data subject rights;
  - complaint to the supervisory authority (LDI NRW).
  
  First line under the title: a note that the board checks the text before go-live. Mark it as a normal paragraph without the template marker, so publishing is not blocked. Set `updated`.
- [ ] `praevention` stays as it is.
- [ ] Update e2e or unit tests that assert the old template legal text, only where needed, and list them in the report.
- [ ] Verify. Commit `feat(schema,site,mcp,content): add legal page check and real imprint data`.

### Task 4: R1 gallery and page image

**Files (expected):** `schema/src/types.ts` (`gallery` on news and pages, `image` on pages), `mcp/src/media.ts` (list media naming), `mcp/src/tools/save-news.ts`, `mcp/src/tools/save-page.ts`, `mcp/src/references.ts` and `discard-entry.ts` (media belonging), `site/src/components/Gallery.astro`, the news and page templates, `site/src/lib/picture.ts`, tests.

- [ ] **Schema.**
  - `gallery`: array of photos `{ file, alt, caption? }`, 2–30 items, optional (default absent).
  - `pages.image`: an optional photo.
  - The existing `photoSchema` rules apply: alt required.
- [ ] **MCP.**
  - `save_news` and `save_page` accept `gallery` as a list of photo inputs (`{ uploadId | file, alt, caption? }`). The list is replaced whole and `null` removes it. `save_page` also accepts `image`.
  - Media names: `media/<id>-gallery-<n>.<ext>`, numbered in list order. Files no longer referenced after a save are deleted in the same commit.
  - Rename moves gallery files too.
  - Instructions: one `request_upload` per photo; call `view_upload` for each.
- [ ] **Site.**
  - The gallery renders as a responsive grid after the text. Each photo is a `figure` with `img` (alt, lazy, `srcset` via the existing picture helper) and an optional `figcaption`. Each links to the full-size file.
  - The page image renders like the news image.
  - No lightbox script.
- [ ] Tests:
  - schema limits;
  - MCP save with two uploads, then reorder via `file` references, then remove;
  - a site helper test where possible;
  - e2e smoke: a news entry with a gallery in a temp content dir, with axe clean.
- [ ] Verify. Commit `feat(schema,site,mcp): add photo galleries and page images`.

### Task 5: R4 valid-from fee tables and scheduled posts

**Files (expected):** `schema/src/types.ts` (`feeTable.validFrom`, `feeTable.replaces`, `news.publishAt`), `schema/src/references.ts`, `site/src/lib/views.ts`, `site/src/pages/verein/beitraege*` (fee page), news list/detail/feeds/home sections, `poc/src/build.ts` (preview flag), MCP instructions and tests.

- [ ] **Fee tables.**
  - `validFrom` is an optional date. `replaces` is an optional fee-table id that must exist and must not be the table itself.
  - Before `validFrom`, the site shows the new table after the current tables with the heading suffix `ab <dd.mm.yyyy>`.
  - From `validFrom` on, the replaced table is hidden and the new table shows without the suffix.
- [ ] **Posts.**
  - `publishAt` is an optional date.
  - Before it, the post is left out of the live build everywhere: list, home sections, detail page, related lists, redirects.
  - In preview builds (poc sets `SITE_PREVIEW=1` for preview targets only), the post shows with a badge `Geplant für <dd.mm.yyyy>` so the editor can check it.
  - The daily rebuild from Task 2 makes it appear.
- [ ] **MCP.**
  - Instructions: scheduled posts use `publishAt`, and fee changes use a new table with `validFrom` and `replaces`.
  - `get_preview` lists scheduled posts with their date.
- [ ] Tests: the site helpers at, before and after the dates; the preview flag; the schema references.
- [ ] Verify. Commit `feat(schema,site,mcp,poc): add valid-from fee tables and scheduled posts`.

### Task 6: R9 SEO fields and the accessibility check

**Files (expected):** `schema/src/types.ts` (`seoTitle`, `seoDescription` on pages, news, teams), `site/src/layouts/Base.astro` and the page templates, new `mcp/src/tools/check-accessibility.ts`, `mcp/src/tools/index.ts`, `mcp/tests/server.test.ts` (33 tools), docs (tool tables; spec section 7 status: R1, R3, R4, R5, R9 done, R10 dropped), tests.

- [ ] **Schema.**
  - `seoTitle`: 1–60 characters.
  - `seoDescription`: 50–160 characters.
  - Both optional.
- [ ] **Site.**
  - `<title>` uses `seoTitle` when set, with the existing site suffix rule.
  - `<meta name="description">` uses `seoDescription`, otherwise the existing fallback.
- [ ] **`check_accessibility`.** Read-only. It checks the draft (or live when no draft exists) and lists findings per entry:
  - alt text missing, shorter than 5 characters, or generic (`bild`, `foto`, `image`, `photo`, `logo` alone, or the file name);
  - Markdown headings that are empty or skip a level (`#` to `###`);
  - links whose text is a bare URL or a generic phrase (`hier`, `mehr`, `klicken`, `link`), or longer than 100 characters;
  - images in Markdown without alt.
  
  The answer is German, grouped by entry, and says how to fix each finding with which tool. Without findings it says so.
- [ ] Tests for each rule and for the server tool list (33).
- [ ] Update docs: runbook tool table, spec 2026-12-01 tool table, spec 2026-12-02 section 7.
- [ ] Verify. Commit `feat(schema,site,mcp): add SEO fields and an accessibility check`.
