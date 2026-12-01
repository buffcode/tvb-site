# Editor Fixes, History and Redirects Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the MCP defects found in the practice test (`docs/research/2026-12-02-mcp-practice-test/README.md`, findings A1–A11) and add change history, revert and redirects.

**Architecture:** Fixes stay inside `mcp/` plus two schema rules. History and revert read and write Git through `ContentRepo`. Redirects become content: a `redirects.yaml` file in the content repo, validated by `@tvb/schema`, emitted by the site build as a Cloudflare Pages `_redirects` file and honoured by the local preview server; `rename_content` and `archive_content` add entries automatically.

**Builds on:** branch `feat/mcp-poc`; plans `2026-12-01-mcp-poc.md` and `2026-12-01-mcp-full-tools.md`.

## Global Constraints

- All constraints of the two earlier plans still apply (no build step, `mcp/` and `poc/` never import each other, German user-facing text, English identifiers, git via `execFile`, stdout reserved for MCP, TDD, attribution lines in commits, no `--no-verify`, `erasableSyntaxOnly`).
- Use the project's formatter `oxfmt` (`npm run format`), never prettier.
- Never touch `.poc/` of the working copy (a user draft lives there) and never stop the preview service on ports 4410–4412.
- Every new or changed tool answer and error is German and says what to do next.
- Tool count after this plan: 20 existing + `discard_entry`, `get_history`, `revert_change`, `list_redirects`, `save_redirect`, `remove_redirect` = 26. `get_history` and `list_redirects` are read-only; `revert_change`, `discard_entry` and `remove_redirect` are destructive; `save_redirect` is a non-destructive write.

---

### Task 1: Defect fixes A1–A11

**Files (expected):** `mcp/src/tools/index.ts`, `mcp/src/save-merged.ts`, `mcp/src/tools/save-news.ts`, `mcp/src/tools/draft.ts`, `mcp/src/content-repo.ts`, `mcp/src/tools/rename.ts`, `mcp/src/uploads.ts`, `mcp/src/instructions.ts`, `poc/src/main.ts`, `schema/src/markdown.ts`, `schema/src/references.ts` (or `loader.ts`), new `mcp/src/tools/discard-entry.ts`; tests next to the existing ones.

- **A1 strict input.** Every tool rejects unknown input fields with a German error: `Unbekanntes Feld „pinned“. Erlaubte Felder: …`. Verify how SDK 1.32.2 treats `inputSchema` (raw shape → `z.object`, which strips unknown keys); prefer passing a strict object schema if the SDK accepts it, otherwise detect extra keys before validation (e.g. compare the raw request arguments with the shape keys in a request hook). Test through the in-memory MCP client: `save_news` with `pinned: true` → `isError` and the field name in the text; nothing committed.
- **A2 `save_news` merges.** With an existing `id`, unsent fields stay (image, teams, departments, text). `title`, `date`, `text` are required only when creating. Keep: new post without `id` whose derived id exists → refusal (existing behaviour). Test: change only `text` of a post with an image → image and teams still there.
- **A3 no HTML.** `checkMarkdown` reports `HTML ist nicht erlaubt. Nutze **fett**, *kursiv*, Listen und ## Überschriften.` for raw tags (`<tag …>`, `</tag>`, `<!-- -->`). A lone `<` in text such as `3 < 5` stays allowed. Applies to every Markdown field (bodies and Markdown YAML fields). Schema tests; `content-template` must still validate.
- **A4 `discard_entry`.** Input `{ collection, id }`. Puts that entry back to its live state inside the draft: the entry file and media files named `media/<id>.*` and `media/<id>-*.*` are restored from `main` (or deleted if they do not exist on `main`), committed as `<Label>: Änderung an <id> zurückgenommen`. If the entry was renamed in the draft (old id missing in the draft, present on main), restore by the id the user gives and say that the rename is not undone automatically. Validation as for every save; refuse when nothing differs from live.
- **A5 grouped changes.** `get_preview` lists open changes per entry, derived from `git diff --name-status main..HEAD` in the draft: `neu`, `geändert`, `entfernt` or `umbenannt` with collection label and title, one line per entry; media files listed under their entry or as `Datei`. No duplicates.
- **A6 duplicates.** Creating without `id` when an entry with the derived id already exists → refuse with `„<Name>“ gibt es schon (ID <id>). Zum Ändern die id angeben; für einen zweiten Eintrag eine eigene id wählen.` (replaces the silent `-2` suffix). Creating with an explicit unknown `id` stays possible.
- **A7 emptied lists.** When a merge turns a non-empty list into an empty one, the answer adds `Hinweis: <Feld> ist jetzt leer.`
- **A8 rename instruction.** Instructions: call `rename_content` only after a lasting name change; never for status prefixes like „ABGESAGT“; ask when unsure; tell the person that the old address then redirects (Task 2).
- **A9 messages.** `rename_content` with an id that already matches → normal answer `Die Adresse passt bereits zum Namen.` (not an error). Re-used upload id → add `Die Datei liegt schon im Entwurf als media/<…>; verwende file: "media/<…>".` when that file exists in the draft.
- **A10** Preview version string: a short hash of path and mtime, not the path.
- **A11** Schema rule: a `mailAlias` used by two roles → issue `Mailadresse „<alias>“ ist schon der Rolle „<other>“ zugeordnet`.
- Update `mcp/tests/server.test.ts` tool list (21 after this task), runbook tool table, spec tool table.

### Task 2: History, revert and redirects

**Files (expected):** `mcp/src/content-repo.ts`, new `mcp/src/tools/history.ts`, `mcp/src/tools/redirects.ts`, `mcp/src/tools/rename.ts`, `mcp/src/tools/archive.ts`, `schema/src/registry.ts` (allow root file `redirects.yaml`), new `schema/src/redirects.ts` (schema + loader hook), `schema/src/loader.ts`, `site/` build step that writes `_redirects`, `poc/src/static-server.ts` (honour `_redirects`), docs.

- **History.** `get_history({ collection?, id?, limit = 20 })` reads `main` (live) history: date (German format), author name, subject, changed entries (from `git log --name-status`). Filter by entry when given (follow renames). Read-only. The answer includes a short commit id per line for `revert_change`.
- **Revert.** `revert_change({ commit })` applies `git revert --no-edit <commit>` in the draft (commit must be on `main`; short ids accepted, validated as hex), validates the content, commits with the editor as author. Conflicts or validation issues → abort cleanly (`git revert --abort`, tree clean) with a German explanation. The revert goes live only through `publish_draft`.
- **Redirects as content.** Root file `redirects.yaml` in the content repo: list of `{ from, to }`. Schema: `from` is a site path starting with `/` (no `//`, no query), unique; `to` is a site path or an `https:` URL; no chains to an existing `from` (collapse instead); `from` must not be the address of an existing entry. Missing file = no redirects. The template gets an empty example file only if the loader needs it.
- **Build.** The site build writes `dist/_redirects` in Cloudflare Pages format (`<from> <to> 301`, one per line). Unit test of the generator; build test that the file exists.
- **Preview.** `poc/src/static-server.ts` reads `_redirects` from the served root and answers 301 with `Location` for matching paths (exact match, with and without trailing slash). Test.
- **Automatic entries.** `rename_content` adds `old address → new address` for collections with their own address (teams, departments, news, events, pages; venues: `/hallen/#old` cannot redirect, skip) and rewrites existing redirects whose `to` was the old address. `archive_content` adds `entry address → overview` (teams → `/mannschaften/`, departments → `/abteilungen/`, news → `/aktuelles/`, events → `/termine/`, pages → `/`); restoring (`archived: false`) removes that entry again.
- **Manual tools.** `list_redirects()` (read-only), `save_redirect({ from, to })` (e.g. old Joomla paths; replaces an existing `from`) and `remove_redirect({ from })`.
- Instructions, runbook and spec updated; server test lists 26 tools.
