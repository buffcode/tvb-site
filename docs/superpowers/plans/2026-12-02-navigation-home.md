# Editable Navigation and Home Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Editors change menu and home page through the MCP server, as specified in `docs/superpowers/specs/2026-12-02-navigation-home-and-roadmap-design.md` (sections 1–6).

**Architecture:** Two root content files, `navigation.yaml` and `home.yaml`, get zod schemas, loader support and reference checks in `@tvb/schema`, together with the default menu and default home page (today's hard-coded ones) and one target resolver shared by site and MCP. The site renders header, mobile menu, footer, "Verwandte Seiten" and the home page from the store (falling back to the defaults). Four MCP tools read and write the files; `rename_content` and `archive_content` respect references from them.

**Builds on:** branch `feat/mcp-poc` after plan `2026-12-02-editor-fixes-history-redirects.md` (redirects add a root file `redirects.yaml` the same way — follow that pattern in the loader and registry).

## Global Constraints

- All constraints of the earlier plans apply (no build step, `mcp/` and `poc/` never import each other, German user-facing text, English identifiers including tests, git via `execFile`, stdout reserved for MCP, TDD, attribution lines in commits, no `--no-verify`, format only with `npm run format` (oxfmt), never touch `.poc/` or stop the service on 4410–4412).
- Exact values from the spec: main items 1–7; children 1–12, one level; footer extra links 0–8; labels 1–40 characters; home sections 1–12; `count` 1–6; section types `hero`, `notice`, `highlight`, `events`, `news`, `teams`, `text-image`, `join`, `series`, `sponsors`; only `notice`, `highlight`, `text-image` may repeat; area keys `aktuelles`, `termine`, `mannschaften`, `trainingszeiten`, `trainer`, `altersklassen`, `abteilungen`, `vorstand`, `beitraege`, `hallen`, `downloads`, `sponsoren`, `kontakt`, `jugendturnier`; entry target prefixes `page:`, `team:`, `department:`, `event:`, `news:`; external targets only `https://`.
- Variants and options: hero `variant` `image|text`; notice `tone` `info|warning`, `visibleFrom`/`visibleUntil` dates; highlight `variant` `large|compact`; events `variant` `list|cards`, optional `team` or `series`; news `variant` `cards|list`, optional `team` or `department`; teams `group` `all|youth|seniors`; text-image `imagePosition` `left|right`; sponsors `levels` `all|main`. Images use `{ file, alt, caption? }`; buttons `{ label, target }`.
- Fixed and unchanged: the footer legal links Impressum, Datenschutz and Prävention (Kontakt becomes a default, editable footer link), the header "Probetraining" call-to-action, the visual design (reuse the existing `dp-*` components and tokens; no new colours or spacing values).
- Missing `navigation.yaml` / `home.yaml` → the site looks exactly as today (e2e tests stay green without changes).
- Tool count after this plan: previous count + 4 (`get_navigation`, `save_navigation`, `get_home`, `save_home`). Getters read-only, savers non-destructive writes.

---

### Task 1: Schema — navigation and home

**Files (expected):** `schema/src/navigation.ts` (schema, defaults, `resolveTarget`), `schema/src/home.ts` (schema, default sections), `schema/src/registry.ts` (root files, store fields), `schema/src/loader.ts`, `schema/src/references.ts`, `schema/src/index.ts`, `content-template/` (no files required; optional example only if useful for docs), tests in `schema/tests/`.

- [ ] Tests first:
  - valid navigation and home round-trip through `loadContent` into `store.navigation` / `store.home` (`undefined` when the file is missing);
  - each limit and enum from Global Constraints refused with a German issue (`main → 7: höchstens 7 Hauptpunkte` style, path pointing to the field);
  - item with both `target` and `children` refused; nested children refused;
  - duplicate target within one level refused;
  - `page:gibt-es-nicht` and a target to an archived entry → `Verweis ins Leere` / `… ist archiviert`;
  - Markdown fields in home sections follow `markdownSchema` (HTML refused);
  - repeated `events` section refused, repeated `notice` allowed;
  - `resolveTarget('area:termine', store)` → `/termine/`, `team:damen-1` → `/mannschaften/damen-1/`, `https://…` unchanged, unknown → `undefined`;
  - `DEFAULT_NAVIGATION` validates against the schema and resolves completely for `content-template`; `DEFAULT_HOME` likewise.
- [ ] Implement. `DEFAULT_NAVIGATION` mirrors today's menu in `site/src/lib/navigation.ts` and `site/src/layouts/Base.astro` (Handball and Verein groups, the top-level items, footer link Kontakt); `DEFAULT_HOME` mirrors today's `site/src/pages/index.astro` section order (hero, series jugendturnier, events, news, teams, join, sponsors) with today's texts.
- [ ] Verify (`npm test`, lint, typecheck), commit `feat(schema): add navigation and home page content with defaults`.

### Task 2: Site — render menu, footer and home page from content

**Files (expected):** `site/src/lib/navigation.ts` (menu and related links from `store.navigation ?? DEFAULT_NAVIGATION`), `site/src/layouts/Base.astro`, `site/src/pages/index.astro`, new `site/src/components/home/*.astro` (one per section type), `site/src/lib/home.ts` (pure helpers: visible sections at a date, data per section), tests in `site/tests/` and `site/e2e/`.

- [ ] Unit tests first (`site/tests/`): visibility window of `notice` (before, inside, after, open ends); default home equals today's sections; events/news section data honour `count` and filters; `relatedLinks` uses the submenu that contains the current path, for both default and custom navigation; external links get the external marker.
- [ ] Implement rendering with existing components and classes; every section has a heading for the outline (`aria-labelledby`), images keep `alt`, external menu links get a visually hidden "(externer Link)".
- [ ] E2E (Playwright + axe) with a temporary `CONTENT_DIR` copy of `content-template` plus a full `navigation.yaml` (custom groups, an external link, a page link) and a full `home.yaml` (every section type once, a notice inside its window): menu entries and order at 1440 px and 390 px (mobile menu), footer links, every section visible in order, axe clean. The existing e2e suite (no files) stays green unchanged.
- [ ] Verify (`npm test`, `npm run build`, `npm run e2e`, lint, typecheck), commit `feat(site): render menu, footer and home page from content`.

### Task 3: MCP — navigation and home tools, references

**Files (expected):** `mcp/src/tools/navigation.ts`, `mcp/src/tools/home.ts`, `mcp/src/tools/index.ts`, `mcp/src/references.ts` (targets in navigation/home are references), `mcp/src/tools/rename.ts`, `mcp/src/tools/archive.ts`, `mcp/src/content-files.ts` (read/write root files), `mcp/src/instructions.ts`, docs (runbook tool table and a demo step, spec 2026-12-01 tool table), tests in `mcp/tests/`.

- [ ] Tests first:
  - `get_navigation` without a file shows the default menu with resolved addresses and says it is the default; with a file shows it and marks broken targets;
  - `save_navigation` writes `navigation.yaml`, validates (German issue list on errors, nothing committed), commits `Navigation geändert`; answer lists removed main items by label; same for `save_home` with removed section types;
  - strict input: unknown section type and unknown field refused with the allowed values;
  - `rename_content` of a page referenced as `page:<id>` in navigation and as `highlight.target` in home rewrites both in the same commit;
  - `archive_content` of an entry referenced in navigation or home is refused and names where it is used;
  - server test lists the new tool count.
- [ ] Instructions: read before changing; send back the whole structure with only the wanted change; name what moved or disappeared; images in home sections via `request_upload` like other photos.
- [ ] Implement, verify (full suite, lint, typecheck), commit `feat(mcp): add navigation and home page tools`.
- [ ] End to end through a stdio MCP client against a temporary `TVB_POC_DIR` (never the working copy's `.poc/`): add a page to the menu, add a notice and a highlight to the home page, check the built preview HTML.
