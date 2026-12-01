# MCP practice test with three editor personas

Date: 2026-12-02 · Branch: `feat/mcp-poc` (20 tools) · Input for the go/no-go decision on MCP, Cloudflare and GitHub.

## Setup

Three sub-agents played one club volunteer each **and** the Claude assistant that volunteer talks to.
They ran one after another on a separate content repo seeded from `content-template/`, each under their own
editor identity, and used the MCP server only through a stdio client (same transport as Claude Desktop).
They checked results in the local preview and live site, published what the persona approved and wrote
a report per persona. Brief: [auftrag.md](auftrag.md).

| # | Persona | Technical level | Report | Changes published |
|---|---|---|---|---|
| 1 | Gisela Hoffmann, 63, press officer | low | [persona-1-pressewartin.md](persona-1-pressewartin.md) | 7 |
| 2 | Kevin Brandt, 34, youth manager | medium, smartphone | [persona-2-jugendwart.md](persona-2-jugendwart.md) | 29 |
| 3 | Dr. Sandra Yilmaz, 46, vice chair, developer | high | [persona-3-vorstand.md](persona-3-vorstand.md) | 25 |

All names are fictional. Each persona raised 12 requests; at least three per persona deliberately went beyond the tool set.

## Results

| Result | Gisela | Kevin | Sandra | Total |
|---|---|---|---|---|
| possible | 1 | 6 | 4 | 11 |
| possible with a workaround | 5 | 3 | 3 | 11 |
| partly | 3 | 2 | 3 | 8 |
| not possible | 3 | 1 | 2 | 6 |

22 of 36 requests worked, 11 of them only with a workaround. The routine work the tools were built for worked for all three personas:
posts with a photo, events, training times, teams and coaches, roles and board, documents, sponsors, text pages, archiving.
All three liked the draft → preview → publish flow.

## Verdict

**The MCP approach is practical for routine content.** It is not a replacement for a full CMS: structure
(navigation, home page), history and redirects are missing, and every persona asked for them.
Several problems are defects of the PoC that are cheap to fix; they made editors believe something was saved when it was not.

## Findings

### A. Defects in the MCP server (fix before a demo)

| # | Finding | Seen by | Fix |
|---|---|---|---|
| A1 | **Unknown input fields are dropped silently.** `images`, `pinned`, `registrationUrl`, `navLabel`, `description`, `gallery` were accepted; the answer was "gespeichert" or "Keine Änderung", or a phantom entry was created. | all 3 | Strict input schemas: unknown fields → German error naming the field and the allowed fields. |
| A2 | **`save_news` replaces the whole post.** Correcting a report silently removed its photo. All other `save_*` merge. | Gisela | Merge semantics for `save_news` too (text optional on change). |
| A3 | **HTML in text is accepted** and then shown as visible source code on the page. | Gisela | Reject HTML in Markdown fields with a clear message (spec 5.3 says "no HTML"; today it is escaped, not refused). |
| A4 | **No undo of a single draft change.** Only "discard everything", so editors re-created wanted changes and re-uploaded files. | Gisela, Kevin | `revert_change` (drop one entry's changes from the draft). |
| A5 | **`get_preview` lists every save separately** (25 lines for 7 posts, duplicates). | all 3 | Group open changes by entry. |
| A6 | **Missing `id` creates duplicates** (`maennliche-e-jugend-2`) without a hint. | Kevin | Warn when an entry with the same name exists; allow a chosen `id` when creating. |
| A7 | **An empty list deletes silently** (`trainingSlots: []`). | Kevin | Say so in the answer ("Trainingszeiten entfernt"). |
| A8 | **Instructions make Claude rename the id on every title change**, including a temporary "ABGESAGT:" prefix, which breaks the address. | Gisela | Rename only for lasting name changes; ask when in doubt. |
| A9 | Messages: "Die ID passt schon." as an error; re-used upload id does not say the file is already in the draft; issue lists show file paths. | Sandra, Kevin | Friendlier German texts. |
| A10 | The preview reload script reveals the local build path. | Sandra | Hash the version string. |
| A11 | A role's `mailAlias` is not checked for uniqueness. | Sandra | Schema rule. |

### B. Gaps in the content model and site (product decisions)

| Area | Wish | Seen by | Weight |
|---|---|---|---|
| Navigation and home page | Put a page into the menu, reorder menu groups, highlight or pin a post, a notice on the home page | all 3 | high |
| History and undo | Who changed what when, diff, revert someone's change | Sandra | high (accountability, GDPR) |
| Redirects | Old Joomla addresses; renamed or archived entries should not end in 404 | Sandra, Kevin, Gisela | high |
| Images | Gallery or several photos per post; images on text pages | Gisela, Kevin | high |
| Events | Status "abgesagt/verschoben", time field, optional end date, registration link button | Gisela, Kevin | medium–high |
| Time-bound content | Hall closures with a date range that expire; fees "valid from"; scheduled publishing | Kevin, Sandra | high |
| Legal pages | Warn before publishing placeholder text; "Stand" date; structured imprint | Sandra | high before go-live |
| Contact data | `person.phone` is stored but shown nowhere | Kevin, Sandra | high (decide: show or remove the field) |
| Photo consent | Record that consent for photos of minors was confirmed | Gisela, Kevin | medium |
| Results and tables | League tables and results (handball.net / nuLiga) on team pages | Kevin | medium (ties to the match-data decision) |
| SEO and accessibility | Page title and meta description per page; alt-text check | Sandra | medium |
| Bulk changes | New season for all youth teams in one step | Kevin | medium |
| Documents per team | Parents' letter on the team page | Kevin | low |

### C. Assistant behaviour (tools do not enforce it)

- Claude assumed a missing end time instead of asking (Kevin).
- Claude saved a photo of minors before asking for consent and invented an alt text without seeing the image (Kevin).
  With the upload page Claude **never sees the uploaded photo**. Returning a small preview image in the
  `request_upload`/`save_*` result would let Claude describe it truthfully and check what it shows.
- Editorial rules for minors and phone numbers were followed when the assistant remembered them (Gisela, Sandra).
  A required `consentConfirmed` flag on photos would turn the rule into a check.

## Recommendation for go/no-go

1. **Go for the MCP approach for routine content**, with A1–A5 fixed first (about a day of work).
   They are the reasons editors lost data or trusted a false "saved".
2. **Decide the structural areas before sub-project 4:** navigation and home page highlights, redirects, history and undo.
   - **History and undo** are cheap because Git already records every change with the editor as author. They need two read and revert tools.
   - **Redirects** fit the target hosting: Cloudflare Pages reads a `_redirects` file. `rename_content` and `archive_content` could add entries to it.
3. **Extend the content model** with the high-weight wishes from B: events (status, time, registration link), time-bound notices, gallery, phone visibility, placeholder check for legal pages. Each is a small schema and site change.
4. Keep legal pages and structure with the maintainers until those tools exist.
   Editors will ask for them (all three did), so the assistant must say clearly what it cannot do. Today it sometimes reports false success instead.
