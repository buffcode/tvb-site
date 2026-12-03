# Design: editable navigation and home page, and roadmap of the remaining editor gaps

Date: 2026-12-02 · Status: design approved in brainstorming

Source: `docs/research/2026-12-02-mcp-practice-test/README.md` (practice test with three editor personas).
Builds on: `docs/superpowers/specs/2026-12-01-mcp-poc-design.md` and the main spec `2026-11-30-website-reboot-design.md`.

## 1. Goal

Editors change the menu and the home page through the MCP server, within the approved design
("Nachbarschaft · Sprint"). They choose **what** appears, **in which order**, and a small set of
**display options** per element. Colours, spacing and columns stay with the design.

All three personas asked for this. Today the menu and the home page are hard-coded in `site/`.

## 2. Decisions

| Topic | Decision | Reason |
|---|---|---|
| Home page freedom | Ordered list of section blocks from a fixed catalogue, each with a few options | Keeps the approved design and accessibility; Claude chooses content, not layout |
| Menu freedom | Fully editable: main items, one submenu level, labels, order, targets; free footer links | Personas wanted new pages in the menu and their own grouping |
| Fixed parts | Footer links to Impressum, Datenschutz, Prävention stay fixed | Legal and child-protection pages must always be reachable (spec 5.5) |
| Storage | Two content files at the root of the content repo: `navigation.yaml`, `home.yaml` | Same Git flow as all content: draft, preview, publish, history, revert |
| Fallback | Missing file = today's menu or home page | Existing content repos keep working; no migration step |
| Permissions | All editors may change both | User decision; history and revert make mistakes recoverable |
| Large changes | The tool answer names removed main items and removed home sections | Makes accidental rebuilds visible before publishing |

## 3. Navigation (`navigation.yaml`)

```yaml
main:                         # 1–7 items
  - label: Handball
    children:                 # optional, 1–12 items, one level only
      - { label: Mannschaften, target: area:mannschaften }
      - { label: Trainingszeiten, target: area:trainingszeiten }
      - { label: Infos für Eltern, target: page:infos-fuer-eltern }
  - label: Termine
    target: area:termine      # an item has either target or children
  - label: Vereinsshop
    target: https://shop.example.org/
footer:                       # optional, 0–8 extra links; legal links are added by the site
  - { label: Kontakt, target: area:kontakt }
```

**Targets**

| Form | Resolves to |
|---|---|
| `area:<key>` | fixed site areas: `aktuelles`, `termine`, `mannschaften`, `trainingszeiten`, `trainer`, `altersklassen`, `abteilungen`, `vorstand`, `beitraege`, `hallen`, `downloads`, `sponsoren`, `kontakt`, `jugendturnier` |
| `page:<id>`, `team:<id>`, `department:<id>`, `event:<id>`, `news:<id>` | that entry's address |
| `https://…` | external link, opened in the same tab, marked as external for screen readers |

**Validation** (`@tvb/schema`)
- Labels are 1–40 characters.
- At most 7 main items, and every item has either `target` or `children`, not both.
- No duplicate targets within one level.
- Entry targets must exist and must not be archived.
- Pages listed in the fixed footer are not repeated there.

**Site**
- Header, mobile menu and footer render from the file.
- "Verwandte Seiten" uses the submenu that contains the current page.
- Without the file, the site renders today's menu. That menu becomes the default value in code and the content template.

**References**
- `rename_content` rewrites `page:`, `team:` and the other entry targets.
- `archive_content` refuses while the entry is still a menu target. The answer names the menu item to change first.

## 4. Home page (`home.yaml`)

```yaml
sections:                     # 1–12, in display order
  - type: hero
    title: Handball und mehr in Biefang
    text: Seit 1912 …
    image: { file: media/hero.webp, alt: … }
    button: { label: Probetraining, target: area:trainingszeiten }
    variant: image             # image | text
  - type: notice
    title: Halle geschlossen
    text: Vom 23.12. bis 6.1. findet kein Training statt.
    tone: warning              # info | warning
    visibleFrom: 2026-12-20    # optional
    visibleUntil: 2027-01-06   # optional
  - type: highlight
    target: news:2026-12-01-damen-gewinnen-derby
    variant: large             # large | compact
  - { type: events, count: 3, variant: list, series: jugendturnier }  # series optional (events carry no team)
  - { type: news, count: 3, variant: cards, department: tischtennis }
  - { type: teams, group: youth }                                   # all | youth | seniors
  - { type: text-image, title: …, text: …, image: {…}, imagePosition: right, button: {…} }
  - { type: join, title: Mitmachen, text: …, button: {…} }
  - { type: series, series: jugendturnier }                         # next event of a series (today's tournament block)
  - { type: sponsors, levels: main }                                # all | main
```

**Rules**
- `count` is 1–6.
- Text fields are Markdown and follow the existing subset; HTML is not allowed.
- Images use the existing media input: an upload or an existing file, always with `alt`.
- `button.target` uses the navigation target forms.
- Each section type appears at most once, except `notice`, `highlight` and `text-image`.
- Validation reports missing targets and archived entries.

**Time-bound sections**
- A `notice` outside its visibility window is not rendered.
- The live site needs a daily rebuild for this. Sub-project 3 adds a nightly build; locally every change rebuilds.

**Site**
- `index.astro` renders the list with one component per section type. All are built from the existing design components.
- Without the file, the page renders today's sections in today's order.

## 5. MCP tools

| Tool | Hint | Behaviour |
|---|---|---|
| `get_navigation` | read-only | Current menu with resolved addresses; marks broken targets |
| `save_navigation` | write | Replaces `main` and/or `footer`, validates, commits; names removed main items |
| `get_home` | read-only | Current section list with index numbers |
| `save_home` | write | Replaces the section list, validates, commits; names removed sections |

- Both save tools use the strict input from the fix plan.
- Unknown section types and unknown fields are refused with the allowed values.
- Server instructions:
  - read before changing;
  - for one small change, send back the whole structure with only that change;
  - tell the person what moved or disappeared.

## 6. Testing

- **Schema:** the navigation and home rules, each starting as a failing test.
- **Site:** unit tests for rendering decisions:
  - visibility window;
  - default when the file is missing;
  - "Verwandte Seiten".
- **Site, end to end:** Playwright and axe on the home page with a full `home.yaml` and on the menu at 390 px and 1440 px.
- **MCP:**
  - save and get round trip;
  - refusal of unknown types and fields;
  - rename rewrites targets;
  - archive refused while referenced;
  - answers name removed items.

## 7. Roadmap of the remaining gaps

Ordered by weight in the practice test. Each item is a schema, site and tool change unless noted. Each gets its own plan when scheduled.

| # | Area | Change | Depends on |
|---|---|---|---|
| R1 | Images | `gallery` (2–30 photos with alt and caption) on news and pages; optional image on pages. **Done 2026-12-03** | – |
| R2 | Events | `status` (scheduled, cancelled, postponed) with a visible badge; `time` and `endTime`; `end` optional (defaults to `start`); `registrationUrl` shown as a button. **Done 2026-12-03, without `registrationUrl`** (user decision) | – |
| R3 | Time-bound notices | Collection `notices` with title, text, tone, `from`/`to`, and scope (global, teams, departments, venues). Shown on the matching team, department, venue and training pages and, if global, on the home page. Replaces the misuse of `venue.notes`. **Done 2026-12-03** as `save_notice`; works locally through the daily rebuild of the poc, live it needs the nightly build of sub-project 3 | nightly build (sub-project 3) |
| R4 | Valid from and scheduled publishing | `validFrom` on fee tables (show both tables until the date); `publishAt` on news (hidden until then). **Done 2026-12-03** (`validFrom` with `replaces`); works locally through the daily rebuild of the poc, live it needs the nightly build of sub-project 3 | nightly build |
| R5 | Legal pages | `publish_draft` refuses while required pages contain template placeholders. `updated` date shown as "Stand". Optional structured imprint fields. **Done 2026-12-03, without structured imprint fields and without the publish check** (user decision: open points on the legal pages are an editorial matter, not a code feature); the template carries the data of the current live site | – |
| R6 | Contact data | `person.phonePublic` (default false); team and contact pages show the number only when true. **Done 2026-12-03, without a release flag:** a stored `phone` is shown; storing it is the consent (user decision) | redaction rule 3 |
| R7 | Photo consent | `consentConfirmed: true` required on photos of teams with a youth age class and on news linked to youth teams. **Dropped by user decision of 2026-12-03:** consent is implied by publishing | redaction rules 1–2 |
| R8 | Claude sees uploads | Upload results include a small preview image (MCP image content), so Claude can describe the photo and check what it shows. **Done 2026-12-03** as the read-only tool `view_upload` | – |
| R9 | SEO and accessibility | `seoTitle` and `seoDescription` on pages, news and teams; read-only tool `check_accessibility` (missing alt texts, empty headings, long link texts). **Done 2026-12-03**; the check also covers generic alt texts, skipped heading levels, bare or generic link texts and Markdown images without alt | – |
| R10 | Bulk changes | Tool `start_season` (set `season` for selected teams in one commit). **Dropped by user decision of 2026-12-03:** one `save_team` call per team, published together with one `publish_draft` | – |
| R11 | Documents per team | `documents[]` on teams, shown on the team page. Open | – |
| R12 | Results and tables | Team pages show results and tables. Open | decision on nuLiga or Handball 360 feeds (see the research of 2026-12-01) |

**Order proposal**
1. Navigation and home page (this spec).
2. R2, R6, R7 and R8: small, and they fix rule and trust problems (R2, R6 and R8 done on 2026-12-03, R7 dropped).
3. R1 and R5 (done on 2026-12-03).
4. R3 and R4 together with the nightly build of sub-project 3 (done on 2026-12-03 for the poc, which rebuilds daily; live still needs the nightly build).
5. R9 to R11 (R9 done on 2026-12-03, R10 dropped, R11 open).
6. R12 after the match-data decision.
