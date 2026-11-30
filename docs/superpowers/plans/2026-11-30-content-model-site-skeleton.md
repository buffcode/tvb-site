# Content Model and Site Skeleton Implementation Plan (sub-project 1)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the schema package (content types, security rules, loader with validation) and an unstyled Astro site that renders every content type from a content directory.

**Architecture:** npm workspaces monorepo. `schema/` holds zod schemas, a Markdown-subset checker and a loader that reads a content directory (YAML and Markdown files plus `media/`), validates it and checks references. `site/` is an Astro static site that loads content through that loader at build time and generates all views (board, contacts, training times, coaches, age classes) from the data. `content-template/` holds fictional sample content in the layout of the future `tvb-content` repo.

**Tech Stack:** Node 26, npm 12 workspaces, TypeScript 6, zod 4, yaml 2, markdown-it 15, Astro 7, vitest 5, Playwright + axe-core, oxfmt, oxlint, husky, lint-staged.

**Spec:** `docs/superpowers/specs/2026-11-30-website-reboot-design.md` (sections 4.1, 5, 9).

## Global Constraints

- Node 26 (`engines: >=26`, `.nvmrc`), npm 12. Vetting 2026-11-30: Node 24 is security-only since 2026-10-20; Node 26 is in active support until 2027-10-27 and EOL 2029-04-30. Astro 7 requires `>=22.23.4`.
- Dependency vetting 2026-11-30 (meeva-core:dependency-vetting): all packages are canonical names with releases in the last 365 days, except **husky** (last release 2024-11-18). husky stays as a documented exception: meeva-devops:code-style-tooling mandates it, it is feature-complete and has no install script beyond `prepare`. `npm audit` and `npm audit signatures` run after every install step; a finding stops the task.
- Verified by spike (scratchpad, 2026-11-30): Node type stripping works through the npm workspace link into `.ts` sources that import `zod`, `yaml` and `markdown-it`; markdown-it `zero` + `enable([...])` escapes HTML, renders no images and drops `javascript:` links; YAML 1.2 keeps dates, times and seasons as strings.
- **Assumption, not yet verified:** Astro/Vite imports `@tvb/schema` as raw `.ts` through the workspace link. If Task 7 fails on this, add `vite: { ssr: { noExternal: ['@tvb/schema'] } }` to `astro.config.ts`; do not introduce a build step for `schema/` without asking.
- No build step for TypeScript: packages export `.ts` sources; imports use explicit `.ts` extensions (`allowImportingTsExtensions`, `verbatimModuleSyntax`, `erasableSyntaxOnly`). Node runs the CLI with built-in type stripping.
- `typescript` stays on major version 6: `@astrojs/check` declares `typescript: ^5 || ^6` (meeva rule: typescript 6 stays where a tool needs the compiler API).
- Dependencies: install with `--save-exact`, never name a version; `.npmrc` enforces `min-release-age=7` and `strict-allow-scripts=true`. Approve install scripts only for packages that fetch or compile a binary, version-pinned.
- Style: oxfmt (with `singleQuote: true`) and oxlint; husky pre-commit runs lint-staged, pre-push runs lint and type-check.
- Identifiers and YAML keys are English. User-facing text (site UI, validation messages) is German.
- Content rules enforced by the schema (spec 5.3): contact emails only as role mail aliases; links only `https:` (in Markdown also site-relative paths starting with a single `/`); images and files only as `media/<name>` references; body text is a Markdown subset (headings `##`–`####`, lists, links, bold, italic), no HTML.
- Editorial rules (spec 5.4) are **not** enforced by code; they live in `content-template/AGENTS.md`.
- TDD: every behavior starts as a failing test. Commit messages follow Conventional Commits.
- Out of scope here: visual design (sub-project 2), responsive image sizes, nuLiga match schedules, CI workflows, deployment (sub-project 3), MCP server (sub-project 4).
- Navigation is provisional: several routes (`/hallen/`, `/downloads/`, `/sponsoren/`, `/trainer/`, `/jugend/altersklassen/`, `/verein/beitraege/`) and pages grouped by `page.section`/`order` get their menu entries in sub-project 2. The fields `person.phone`, `person.photo`, `page.section`, `page.order` and `sponsor.tournamentPartner` are part of the spec's content model and get rendered there.
- Component layout (meeva-frontend:component-structure, adapted to Astro): Astro components are single files in `site/src/components/`, presentational only (data comes in as props); pages are the containers that read the store. Pure logic lives in `site/src/lib/` with unit tests. Components are tested through the E2E suite, because Astro components have no co-located unit test setup in this project.
- Accessibility (meeva-frontend:accessibility-tooling): Layer 3 (Playwright + axe, WCAG tags, `ruleId: selector` output) is set up here. Layer 1 has no oxlint rule set for `.astro` templates; Layer 4 (baseline gate in CI) comes with sub-project 3.

## File Structure

```
package.json                      root: workspaces, scripts, lint-staged
.npmrc                            meeva dependency baseline
.oxfmtrc.json  .oxlintrc.json     style tooling
.husky/pre-commit  .husky/pre-push
tsconfig.base.json                shared compiler options
vitest.config.ts                  unit tests of schema/ and site/
.gitignore
README.md                         commands and layout
schema/
  package.json  tsconfig.json
  src/primitives.ts               ids, dates, times, URLs, media refs, training slot, photo
  src/markdown.ts                 Markdown subset: parser, checker, renderer, zod schema
  src/types.ts                    the 11 content type schemas and their TS types
  src/registry.ts                 collection registry, store and issue types, reserved/required ids
  src/frontmatter.ts              split `---` frontmatter from Markdown body
  src/loader.ts                   read + parse + validate a content directory
  src/references.ts               reference integrity, reserved and required pages
  src/cli/validate.ts             `npm run validate` command
  src/index.ts                    public exports
  tests/*.test.ts  tests/helpers.ts
content-template/                 fictional sample content + AGENTS.md
site/
  package.json  tsconfig.json  astro.config.ts  playwright.config.ts
  src/lib/content-dir.ts          resolve CONTENT_DIR
  src/lib/content.ts              cached store for pages
  src/lib/site.ts                 site constants and formatters
  src/lib/views.ts                generated views (pure functions)
  src/integrations/content-media.ts  serve/copy content media
  src/layouts/Base.astro
  src/components/*.astro
  src/pages/**                    routes
  tests/views.test.ts             unit tests of views
  e2e/*.spec.ts                   Playwright + axe
```

---

### Task 1: Repository tooling and primitives

**Files:**
- Create: `package.json`, `.npmrc`, `.oxfmtrc.json`, `.oxlintrc.json`, `.husky/pre-commit`, `.husky/pre-push`, `tsconfig.base.json`, `vitest.config.ts`, `.gitignore`
- Create: `schema/package.json`, `schema/tsconfig.json`, `schema/src/primitives.ts`
- Test: `schema/tests/primitives.test.ts`

**Interfaces:**
- Produces (from `schema/src/primitives.ts`): `ID_PATTERN: RegExp`, `idSchema`, `isHttpsUrl(value: string): boolean`, `httpsUrlSchema`, `dateSchema`, `timeSchema`, `seasonSchema`, `WEEKDAYS` (`readonly ['mon','tue','wed','thu','fri','sat','sun']`), `weekdaySchema`, `mailAliasSchema`, `phoneSchema`, `MEDIA_FILE_PATTERN: RegExp`, `mediaRefSchema`, `imageRefSchema`, `trainingSlotSchema`, `photoSchema`, `archivedSchema`, types `Weekday`, `TrainingSlot`, `Photo`.

- [ ] **Step 1: Create a feature branch**

```bash
git checkout main 2>/dev/null || true
git checkout -b feat/content-model-site-skeleton
```

If `main` has no commits yet, branch from `docs/website-reboot-design` instead: `git checkout docs/website-reboot-design && git checkout -b feat/content-model-site-skeleton`.

- [ ] **Step 2: Write root configuration files**

`.npmrc`:

```ini
# meeva JS dependency baseline (meeva-core:js-dependency-hardening)
min-release-age=7
strict-allow-scripts=true
strict-peer-deps=true
prefer-dedupe=true
```

`package.json`:

```json
{
  "name": "tvb-site",
  "private": true,
  "type": "module",
  "engines": { "node": ">=26" },
  "workspaces": ["schema", "site"],
  "scripts": {
    "format": "oxfmt",
    "format:check": "oxfmt --check",
    "lint": "oxlint --deny-warnings",
    "typecheck": "tsc -p schema/tsconfig.json",
    "test": "vitest run",
    "validate": "node schema/src/cli/validate.ts",
    "prepare": "husky"
  },
  "lint-staged": {
    "*": "oxfmt --no-error-on-unmatched-pattern",
    "*.{js,mjs,cjs,ts,mts,cts}": "oxlint --fix --deny-warnings"
  }
}
```

`.oxfmtrc.json`:

```json
{
  "singleQuote": true,
  "ignorePatterns": ["site/.astro/**", "site/dist/**", "content-template/media/**", "package-lock.json"]
}
```

`.oxlintrc.json`:

```json
{
  "$schema": "./node_modules/oxlint/configuration_schema.json",
  "plugins": ["typescript", "unicorn", "oxc", "import"],
  "categories": { "correctness": "error", "suspicious": "error" },
  "ignorePatterns": ["site/.astro/**", "site/dist/**"]
}
```

`tsconfig.base.json`:

```json
{
  "compilerOptions": {
    "target": "ES2023",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "lib": ["ES2023"],
    "types": ["node"],
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "verbatimModuleSyntax": true,
    "erasableSyntaxOnly": true,
    "allowImportingTsExtensions": true,
    "noEmit": true,
    "skipLibCheck": true
  }
}
```

`vitest.config.ts`:

```ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['schema/tests/**/*.test.ts', 'site/tests/**/*.test.ts'],
  },
});
```

`.gitignore`:

```gitignore
node_modules/
site/dist/
site/.astro/
site/test-results/
site/playwright-report/
```

`.husky/pre-commit`:

```sh
npx lint-staged
```

`.husky/pre-push`:

```sh
npm run -s lint
npm run -s typecheck
```

`schema/package.json`:

```json
{
  "name": "@tvb/schema",
  "private": true,
  "type": "module",
  "exports": { ".": "./src/index.ts" }
}
```

`schema/tsconfig.json`:

```json
{
  "extends": "../tsconfig.base.json",
  "include": ["src", "tests"]
}
```

- [ ] **Step 3: Install tooling and schema dependencies**

```bash
npm install --save-exact -D oxlint oxfmt typescript@6 husky lint-staged vitest @types/node
npm install --save-exact -w schema zod yaml markdown-it
npm approve-scripts --allow-scripts-pending
npm audit
npm audit signatures
echo 26 > .nvmrc
```

`npm audit` must report 0 vulnerabilities and `npm audit signatures` must verify all signatures; otherwise stop and report.

Expected: install succeeds. If `approve-scripts` lists pending packages, approve only packages that download or compile a native binary (e.g. `esbuild`), version-pinned via `npm approve-scripts` (interactive, pins by default). Never use `--all`. Then run `npm install` again until it reports no blocked scripts.

Run: `npx husky` — Expected: creates `.husky/_/`; the hook files from Step 2 stay.

- [ ] **Step 4: Write the failing test**

`schema/tests/primitives.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import {
  dateSchema,
  httpsUrlSchema,
  idSchema,
  imageRefSchema,
  mailAliasSchema,
  mediaRefSchema,
  photoSchema,
  seasonSchema,
  timeSchema,
  trainingSlotSchema,
} from '../src/primitives.ts';

describe('primitives', () => {
  it('accepts kebab-case ids and rejects others', () => {
    expect(idSchema.safeParse('damen-1').success).toBe(true);
    expect(idSchema.safeParse('Damen 1').success).toBe(false);
    expect(idSchema.safeParse('../etc').success).toBe(false);
  });

  it('accepts only https URLs', () => {
    expect(httpsUrlSchema.safeParse('https://hnr-handball.liga.nu/').success).toBe(true);
    expect(httpsUrlSchema.safeParse('http://example.org').success).toBe(false);
    expect(httpsUrlSchema.safeParse('javascript:alert(1)').success).toBe(false);
  });

  it('validates calendar dates', () => {
    expect(dateSchema.safeParse('2026-07-11').success).toBe(true);
    expect(dateSchema.safeParse('2026-02-30').success).toBe(false);
    expect(dateSchema.safeParse('11.07.2026').success).toBe(false);
  });

  it('validates times and seasons', () => {
    expect(timeSchema.safeParse('17:30').success).toBe(true);
    expect(timeSchema.safeParse('24:00').success).toBe(false);
    expect(seasonSchema.safeParse('2025/26').success).toBe(true);
    expect(seasonSchema.safeParse('1999/00').success).toBe(true);
    expect(seasonSchema.safeParse('2025/27').success).toBe(false);
  });

  it('accepts only the local part of a mail alias', () => {
    expect(mailAliasSchema.safeParse('jugend').success).toBe(true);
    expect(mailAliasSchema.safeParse('jugend@tvbiefang1912.de').success).toBe(false);
  });

  it('accepts only media references, images where required', () => {
    expect(mediaRefSchema.safeParse('media/turnierregeln.pdf').success).toBe(true);
    expect(mediaRefSchema.safeParse('https://example.org/a.jpg').success).toBe(false);
    expect(mediaRefSchema.safeParse('media/../x.pdf').success).toBe(false);
    expect(imageRefSchema.safeParse('media/team.jpg').success).toBe(true);
    expect(imageRefSchema.safeParse('media/regeln.pdf').success).toBe(false);
  });

  it('rejects a training slot that ends before it starts', () => {
    const result = trainingSlotSchema.safeParse({ weekday: 'tue', start: '20:30', end: '19:00', venue: 'halle' });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['end']);
  });

  it('requires alt text on photos and rejects unknown keys', () => {
    expect(photoSchema.safeParse({ file: 'media/team.jpg', alt: 'Mannschaftsfoto' }).success).toBe(true);
    expect(photoSchema.safeParse({ file: 'media/team.jpg', alt: '' }).success).toBe(false);
    expect(photoSchema.safeParse({ file: 'media/team.jpg', alt: 'x', html: '<b>' }).success).toBe(false);
  });
});
```

- [ ] **Step 5: Run test to verify it fails**

Run: `npx vitest run schema/tests/primitives.test.ts`
Expected: FAIL — cannot resolve `../src/primitives.ts`.

- [ ] **Step 6: Write minimal implementation**

`schema/src/primitives.ts`:

```ts
import { z } from 'zod';

export const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const idSchema = z.string().regex(ID_PATTERN, 'Nur Kleinbuchstaben, Ziffern und Bindestriche erlaubt');

export function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}
export const httpsUrlSchema = z.string().refine(isHttpsUrl, 'Nur https-Links erlaubt');

function isCalendarDate(value: string): boolean {
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}
export const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Datum im Format JJJJ-MM-TT angeben')
  .refine(isCalendarDate, 'Ungültiges Datum');

export const timeSchema = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, 'Uhrzeit im Format HH:MM angeben');

export const seasonSchema = z
  .string()
  .regex(/^\d{4}\/\d{2}$/, 'Saison im Format 2025/26 angeben')
  .refine((value) => (Number(value.slice(0, 4)) + 1) % 100 === Number(value.slice(5)), 'Saisonjahre passen nicht zusammen');

export const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export const weekdaySchema = z.enum(WEEKDAYS);
export type Weekday = z.infer<typeof weekdaySchema>;

export const mailAliasSchema = z
  .string()
  .regex(/^[a-z0-9]+(?:[.-][a-z0-9]+)*$/, 'Nur der Teil vor dem @ angeben, z. B. "jugend"');

export const phoneSchema = z.string().regex(/^\+?[0-9][0-9 ()/-]{5,19}$/, 'Ungültige Telefonnummer');

export const MEDIA_FILE_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*\.(?:jpg|jpeg|png|webp|pdf)$/;
export const mediaRefSchema = z
  .string()
  .regex(/^media\/[a-z0-9]+(?:-[a-z0-9]+)*\.(?:jpg|jpeg|png|webp|pdf)$/, 'Datei muss ein Upload aus media/ sein');
export const imageRefSchema = mediaRefSchema.refine((value) => !value.endsWith('.pdf'), 'Hier ist nur ein Bild erlaubt');

export const trainingSlotSchema = z
  .strictObject({
    weekday: weekdaySchema,
    start: timeSchema,
    end: timeSchema,
    venue: idSchema,
  })
  .refine((slot) => slot.end > slot.start, { message: 'Ende muss nach dem Beginn liegen', path: ['end'] });
export type TrainingSlot = z.infer<typeof trainingSlotSchema>;

export const photoSchema = z.strictObject({
  file: imageRefSchema,
  alt: z.string().min(1, 'Bildbeschreibung (alt) fehlt').max(200),
  caption: z.string().max(300).optional(),
});
export type Photo = z.infer<typeof photoSchema>;

export const archivedSchema = z.boolean().default(false);
```

- [ ] **Step 7: Run tests, lint and type-check**

Run: `npx vitest run schema/tests/primitives.test.ts && npm run -s lint && npm run -s typecheck`
Expected: 8 tests PASS; lint and type-check exit 0.

- [ ] **Step 8: Commit**

```bash
git add .npmrc .nvmrc package.json package-lock.json .oxfmtrc.json .oxlintrc.json .husky tsconfig.base.json vitest.config.ts .gitignore schema
git commit -m "build: set up workspace tooling and schema primitives"
```

---

### Task 2: Markdown subset

**Files:**
- Create: `schema/src/markdown.ts`
- Test: `schema/tests/markdown.test.ts`

**Interfaces:**
- Produces: `isAllowedHref(href: string): boolean`, `checkMarkdown(text: string): string[]` (German issue messages, empty when valid), `renderMarkdown(text: string): string` (HTML), `markdownSchema` (zod string schema that reports `checkMarkdown` issues).

- [ ] **Step 1: Write the failing test**

`schema/tests/markdown.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { checkMarkdown, markdownSchema, renderMarkdown } from '../src/markdown.ts';

describe('markdown subset', () => {
  it('renders headings, lists, links and emphasis', () => {
    const html = renderMarkdown('## Training\n\n- **Dienstag** und *Donnerstag*\n- [nuLiga](https://hnr-handball.liga.nu/)');
    expect(html).toContain('<h2>Training</h2>');
    expect(html).toContain('<strong>Dienstag</strong>');
    expect(html).toContain('<em>Donnerstag</em>');
    expect(html).toContain('<a href="https://hnr-handball.liga.nu/">nuLiga</a>');
  });

  it('escapes raw HTML instead of rendering it', () => {
    const html = renderMarkdown('<script>alert(1)</script>');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
  });

  it('does not render images or javascript links', () => {
    expect(renderMarkdown('![Bild](https://example.org/a.png)')).not.toContain('<img');
    expect(renderMarkdown('[x](javascript:alert(1))')).not.toContain('href="javascript');
  });

  it('accepts https and site-relative links', () => {
    expect(checkMarkdown('[a](https://example.org) [b](/kontakt/)')).toEqual([]);
  });

  it('reports http and protocol-relative links', () => {
    expect(checkMarkdown('[a](http://example.org)')).toEqual([
      'Link nicht erlaubt: http://example.org (nur https:// oder interne Pfade mit /)',
    ]);
    expect(checkMarkdown('[a](//example.org)')).toHaveLength(1);
  });

  it('reports level-1 headings', () => {
    expect(checkMarkdown('# Titel')).toEqual(['Überschrift # nicht erlaubt, bitte ## bis #### verwenden']);
  });

  it('exposes issues through the zod schema', () => {
    const result = markdownSchema.safeParse('[a](http://example.org)');
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toContain('Link nicht erlaubt');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run schema/tests/markdown.test.ts`
Expected: FAIL — cannot resolve `../src/markdown.ts`.

- [ ] **Step 3: Write minimal implementation**

`schema/src/markdown.ts`:

```ts
import MarkdownIt from 'markdown-it';
import { z } from 'zod';

// The "zero" preset disables all syntax; we enable only the allowed subset.
// Everything else (HTML, images, code, tables) stays plain, escaped text.
const md = new MarkdownIt('zero', { html: false, linkify: false, typographer: false }).enable([
  'heading',
  'list',
  'link',
  'emphasis',
  'newline',
]);

type Tokens = ReturnType<MarkdownIt['parse']>;

export function isAllowedHref(href: string): boolean {
  if (href.startsWith('/') && !href.startsWith('//')) return true;
  try {
    return new URL(href).protocol === 'https:';
  } catch {
    return false;
  }
}

export function checkMarkdown(text: string): string[] {
  const issues: string[] = [];
  const visit = (tokens: Tokens): void => {
    for (const token of tokens) {
      if (token.type === 'heading_open' && !['h2', 'h3', 'h4'].includes(token.tag)) {
        issues.push(`Überschrift ${token.markup} nicht erlaubt, bitte ## bis #### verwenden`);
      }
      if (token.type === 'link_open') {
        const href = token.attrGet('href') ?? '';
        if (!isAllowedHref(href)) {
          issues.push(`Link nicht erlaubt: ${href} (nur https:// oder interne Pfade mit /)`);
        }
      }
      if (token.children) visit(token.children);
    }
  };
  visit(md.parse(text, {}));
  return issues;
}

export function renderMarkdown(text: string): string {
  return md.render(text);
}

export const markdownSchema = z
  .string()
  .max(20_000, 'Text ist zu lang')
  .superRefine((value, ctx) => {
    for (const message of checkMarkdown(value)) ctx.addIssue({ code: 'custom', message });
  });
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run schema/tests/markdown.test.ts && npm run -s typecheck`
Expected: 7 tests PASS; type-check exit 0.

- [ ] **Step 5: Commit**

```bash
git add schema/src/markdown.ts schema/tests/markdown.test.ts
git commit -m "feat(schema): add markdown subset checker and renderer"
```

---

### Task 3: Content type schemas and registry

**Files:**
- Create: `schema/src/types.ts`, `schema/src/registry.ts`
- Test: `schema/tests/types.test.ts`

**Interfaces:**
- Consumes: everything from `primitives.ts`, `markdownSchema`.
- Produces (`types.ts`): schemas `teamSchema`, `departmentSchema`, `personSchema`, `roleSchema`, `venueSchema`, `newsSchema`, `eventSchema`, `documentSchema`, `sponsorSchema`, `feeTableSchema`, `pageSchema`, `ageClassSchema`, `genderSchema`; types `Team`, `Department`, `Person`, `Role`, `RoleKind`, `Venue`, `News`, `ClubEvent`, `ContentDocument`, `Sponsor`, `FeeTable`, `Page`, `AgeClass`, `Gender`.
- Produces (`registry.ts`): `collections` (record of `{ format: 'yaml' | 'markdown'; schema; label: string }`), `CollectionName`, `COLLECTION_NAMES: CollectionName[]`, `ALLOWED_ROOT_ENTRIES: ReadonlySet<string>`, `RESERVED_PAGE_IDS: readonly string[]`, `REQUIRED_PAGE_IDS: readonly string[]`, `Entry<T> = T & { id: string }`, `MarkdownEntry<T> = Entry<T> & { body: string }`, `ContentStore`, `ContentIssue { file: string; path: string; message: string }`, `emptyStore(): ContentStore`.

- [ ] **Step 1: Write the failing test**

`schema/tests/types.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { COLLECTION_NAMES, emptyStore } from '../src/registry.ts';
import { eventSchema, newsSchema, pageSchema, roleSchema, sponsorSchema, teamSchema } from '../src/types.ts';

const team = {
  name: '1. Damen',
  gender: 'female',
  ageClass: 'senior',
  season: '2025/26',
  matchMode: 'league',
  league: 'Regionalliga',
};

describe('content types', () => {
  it('fills defaults for a minimal team', () => {
    const parsed = teamSchema.parse(team);
    expect(parsed.coaches).toEqual([]);
    expect(parsed.trainingSlots).toEqual([]);
    expect(parsed.archived).toBe(false);
    expect(parsed.order).toBe(100);
  });

  it('requires a league when the team plays in a league', () => {
    const result = teamSchema.safeParse({ ...team, league: undefined });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['league']);
  });

  it('allows teams without match operation', () => {
    expect(teamSchema.safeParse({ ...team, ageClass: 'kiga', gender: 'mixed', matchMode: 'none', league: undefined }).success).toBe(true);
  });

  it('rejects unknown fields such as raw email addresses', () => {
    expect(roleSchema.safeParse({ title: 'Jugendleitung', kind: 'function', email: 'a@b.de' }).success).toBe(false);
  });

  it('rejects an event that ends before it starts', () => {
    const result = eventSchema.safeParse({ title: 'Turnier', start: '2026-07-12', end: '2026-07-11', venue: 'halle' });
    expect(result.success).toBe(false);
  });

  it('accepts news and page frontmatter', () => {
    expect(newsSchema.safeParse({ title: 'Saisonstart', date: '2026-11-01', teams: ['damen-1'] }).success).toBe(true);
    expect(pageSchema.safeParse({ title: 'Impressum', section: 'legal' }).success).toBe(true);
  });

  it('requires an image as sponsor logo', () => {
    expect(sponsorSchema.safeParse({ name: 'Firma', logo: 'media/firma.pdf' }).success).toBe(false);
  });

  it('registers every collection with an empty store slot', () => {
    const store = emptyStore();
    for (const name of COLLECTION_NAMES) expect(store[name]).toEqual([]);
    expect(store.media).toEqual([]);
    expect(COLLECTION_NAMES).toHaveLength(11);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run schema/tests/types.test.ts`
Expected: FAIL — cannot resolve `../src/registry.ts`.

- [ ] **Step 3: Write `schema/src/types.ts`**

```ts
import { z } from 'zod';
import { markdownSchema } from './markdown.ts';
import {
  archivedSchema,
  dateSchema,
  httpsUrlSchema,
  idSchema,
  imageRefSchema,
  mailAliasSchema,
  mediaRefSchema,
  phoneSchema,
  photoSchema,
  seasonSchema,
  timeSchema,
  trainingSlotSchema,
} from './primitives.ts';

const nameSchema = z.string().min(1, 'Name fehlt').max(120);
const titleSchema = z.string().min(1, 'Titel fehlt').max(160);
const orderSchema = z.number().int().default(100);
const idListSchema = z.array(idSchema).default([]);

export const genderSchema = z.enum(['female', 'male', 'mixed']);
export type Gender = z.infer<typeof genderSchema>;

export const ageClassSchema = z.enum(['senior', 'A', 'B', 'C', 'D', 'E', 'F', 'pre-group', 'kiga']);
export type AgeClass = z.infer<typeof ageClassSchema>;

export const teamSchema = z
  .strictObject({
    name: nameSchema,
    gender: genderSchema,
    ageClass: ageClassSchema,
    season: seasonSchema,
    matchMode: z.enum(['league', 'tournaments', 'none']),
    league: z.string().min(1).max(120).optional(),
    group: z.string().min(1).max(120).optional(),
    coaches: idListSchema,
    trainingSlots: z.array(trainingSlotSchema).default([]),
    nuligaUrl: httpsUrlSchema.optional(),
    icsUrl: httpsUrlSchema.optional(),
    photo: photoSchema.optional(),
    order: orderSchema,
    archived: archivedSchema,
  })
  .refine((team) => team.matchMode !== 'league' || team.league !== undefined, {
    message: 'Liga fehlt (Spielbetrieb "league")',
    path: ['league'],
  });
export type Team = z.infer<typeof teamSchema>;

export const departmentSchema = z.strictObject({
  name: nameSchema,
  description: markdownSchema,
  leader: idSchema.optional(),
  trainingSlots: z.array(trainingSlotSchema).default([]),
  intake: z.enum(['open', 'full']).default('open'),
  order: orderSchema,
  archived: archivedSchema,
});
export type Department = z.infer<typeof departmentSchema>;

export const personSchema = z.strictObject({
  name: nameSchema,
  phone: phoneSchema.optional(),
  photo: photoSchema.optional(),
  archived: archivedSchema,
});
export type Person = z.infer<typeof personSchema>;

export const roleKindSchema = z.enum(['board', 'trainer', 'department', 'function']);
export type RoleKind = z.infer<typeof roleKindSchema>;

export const roleSchema = z.strictObject({
  title: titleSchema,
  kind: roleKindSchema,
  people: idListSchema,
  mailAlias: mailAliasSchema.optional(),
  termEnd: z.number().int().min(2000).max(2100).optional(),
  order: orderSchema,
  archived: archivedSchema,
});
export type Role = z.infer<typeof roleSchema>;

export const venueSchema = z.strictObject({
  name: nameSchema,
  kind: z.enum(['hall', 'field', 'clubhouse']),
  street: z.string().min(1, 'Straße fehlt').max(120),
  postalCode: z.string().regex(/^\d{5}$/, 'Postleitzahl mit 5 Ziffern angeben'),
  city: z.string().min(1, 'Ort fehlt').max(80),
  directions: markdownSchema.optional(),
  parking: z.string().max(500).optional(),
  notes: z.string().max(500).optional(),
  archived: archivedSchema,
});
export type Venue = z.infer<typeof venueSchema>;

export const newsSchema = z.strictObject({
  title: titleSchema,
  date: dateSchema,
  teams: idListSchema,
  departments: idListSchema,
  image: photoSchema.optional(),
  archived: archivedSchema,
});
export type News = z.infer<typeof newsSchema>;

const labelSchema = z.string().min(1).max(160);

export const eventSchema = z
  .strictObject({
    title: titleSchema,
    series: idSchema.optional(),
    start: dateSchema,
    end: dateSchema,
    venue: idSchema,
    description: markdownSchema.optional(),
    ageClasses: z.array(z.string().min(1).max(60)).default([]),
    fees: z.array(z.strictObject({ label: labelSchema, amountEur: z.number().nonnegative() })).default([]),
    deadlines: z.array(z.strictObject({ label: labelSchema, date: dateSchema })).default([]),
    schedule: z.array(z.strictObject({ date: dateSchema, time: timeSchema, label: labelSchema })).default([]),
    participants: z
      .array(z.strictObject({ group: z.string().min(1).max(80), clubs: z.array(z.string().min(1).max(120)) }))
      .default([]),
    documents: idListSchema,
    sponsors: idListSchema,
    liveTickerUrl: httpsUrlSchema.optional(),
    helperSignupUrl: httpsUrlSchema.optional(),
    archived: archivedSchema,
  })
  .refine((event) => event.end >= event.start, { message: 'Ende liegt vor dem Beginn', path: ['end'] });
export type ClubEvent = z.infer<typeof eventSchema>;

export const documentSchema = z.strictObject({
  title: titleSchema,
  group: z.string().min(1, 'Gruppe fehlt').max(80),
  file: mediaRefSchema,
  year: z.number().int().min(1900).max(2100).optional(),
  archived: archivedSchema,
});
export type ContentDocument = z.infer<typeof documentSchema>;

export const sponsorSchema = z.strictObject({
  name: nameSchema,
  logo: imageRefSchema,
  url: httpsUrlSchema.optional(),
  level: z.enum(['main', 'partner', 'supporter']).default('supporter'),
  tournamentPartner: z.boolean().default(false),
  order: orderSchema,
  archived: archivedSchema,
});
export type Sponsor = z.infer<typeof sponsorSchema>;

export const feeTableSchema = z.strictObject({
  title: titleSchema,
  rows: z
    .array(
      z.strictObject({
        category: z.string().min(1).max(120),
        amountEur: z.number().nonnegative(),
        period: z.enum(['month', 'quarter', 'year', 'once']),
      }),
    )
    .min(1, 'Mindestens eine Zeile angeben'),
  notes: markdownSchema.optional(),
  order: orderSchema,
  archived: archivedSchema,
});
export type FeeTable = z.infer<typeof feeTableSchema>;

export const pageSchema = z.strictObject({
  title: titleSchema,
  section: z.enum(['club', 'handball', 'support-association', 'prevention', 'legal']).optional(),
  order: orderSchema,
  archived: archivedSchema,
});
export type Page = z.infer<typeof pageSchema>;
```

- [ ] **Step 4: Write `schema/src/registry.ts`**

```ts
import {
  departmentSchema,
  documentSchema,
  eventSchema,
  feeTableSchema,
  newsSchema,
  pageSchema,
  personSchema,
  roleSchema,
  sponsorSchema,
  teamSchema,
  venueSchema,
  type ClubEvent,
  type ContentDocument,
  type Department,
  type FeeTable,
  type News,
  type Page,
  type Person,
  type Role,
  type Sponsor,
  type Team,
  type Venue,
} from './types.ts';

export const collections = {
  teams: { format: 'yaml', schema: teamSchema, label: 'Mannschaft' },
  departments: { format: 'yaml', schema: departmentSchema, label: 'Abteilung' },
  people: { format: 'yaml', schema: personSchema, label: 'Person' },
  roles: { format: 'yaml', schema: roleSchema, label: 'Rolle' },
  venues: { format: 'yaml', schema: venueSchema, label: 'Ort' },
  news: { format: 'markdown', schema: newsSchema, label: 'Nachricht' },
  events: { format: 'yaml', schema: eventSchema, label: 'Veranstaltung' },
  documents: { format: 'yaml', schema: documentSchema, label: 'Dokument' },
  sponsors: { format: 'yaml', schema: sponsorSchema, label: 'Sponsor' },
  fees: { format: 'yaml', schema: feeTableSchema, label: 'Beitragstabelle' },
  pages: { format: 'markdown', schema: pageSchema, label: 'Seite' },
} as const;

export type CollectionName = keyof typeof collections;
export const COLLECTION_NAMES = Object.keys(collections) as CollectionName[];

export const ALLOWED_ROOT_ENTRIES: ReadonlySet<string> = new Set([
  ...COLLECTION_NAMES,
  'media',
  'AGENTS.md',
  'README.md',
  '.git',
  '.github',
]);

/** Page ids that would collide with fixed routes of the site. */
export const RESERVED_PAGE_IDS: readonly string[] = [
  'aktuelles',
  'mannschaften',
  'abteilungen',
  'trainingszeiten',
  'trainer',
  'jugend',
  'verein',
  'kontakt',
  'hallen',
  'termine',
  'jugendturnier',
  'downloads',
  'sponsoren',
  'media',
];

/** Pages linked from every page footer (spec 5.5). */
export const REQUIRED_PAGE_IDS: readonly string[] = ['impressum', 'datenschutz', 'praevention'];

export type Entry<T> = T & { id: string };
export type MarkdownEntry<T> = Entry<T> & { body: string };

export interface ContentStore {
  teams: Entry<Team>[];
  departments: Entry<Department>[];
  people: Entry<Person>[];
  roles: Entry<Role>[];
  venues: Entry<Venue>[];
  news: MarkdownEntry<News>[];
  events: Entry<ClubEvent>[];
  documents: Entry<ContentDocument>[];
  sponsors: Entry<Sponsor>[];
  fees: Entry<FeeTable>[];
  pages: MarkdownEntry<Page>[];
  /** Media references in the form `media/<file>`. */
  media: string[];
}

export interface ContentIssue {
  file: string;
  path: string;
  message: string;
}

export function emptyStore(): ContentStore {
  return {
    teams: [],
    departments: [],
    people: [],
    roles: [],
    venues: [],
    news: [],
    events: [],
    documents: [],
    sponsors: [],
    fees: [],
    pages: [],
    media: [],
  };
}
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `npx vitest run schema/tests/types.test.ts && npm run -s typecheck`
Expected: 8 tests PASS; type-check exit 0.

- [ ] **Step 6: Commit**

```bash
git add schema/src/types.ts schema/src/registry.ts schema/tests/types.test.ts
git commit -m "feat(schema): add content type schemas and collection registry"
```

---

### Task 4: Content loader

**Files:**
- Create: `schema/src/frontmatter.ts`, `schema/src/loader.ts`, `schema/src/references.ts` (stub returning no issues; Task 5 fills it), `schema/tests/helpers.ts`
- Test: `schema/tests/frontmatter.test.ts`, `schema/tests/loader.test.ts`

**Interfaces:**
- Consumes: `collections`, `COLLECTION_NAMES`, `ALLOWED_ROOT_ENTRIES`, `emptyStore`, `ContentStore`, `ContentIssue`, `markdownSchema`, `ID_PATTERN`, `MEDIA_FILE_PATTERN`.
- Produces: `splitFrontmatter(text: string): { frontmatter: string; body: string } | null`; `loadContent(dir: string): Promise<LoadResult>` with `LoadResult = { ok: true; store: ContentStore } | { ok: false; issues: ContentIssue[] }`; `formatIssues(issues: ContentIssue[]): string`; `checkReferences(store: ContentStore): ContentIssue[]`; `checkRequiredPages(store: ContentStore): ContentIssue[]`.
- Test helper: `writeTree(files: Record<string, string | Uint8Array>, options?: { withRequiredPages?: boolean }): Promise<string>`, `REQUIRED_PAGE_FILES`.

- [ ] **Step 1: Write the frontmatter test**

`schema/tests/frontmatter.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { splitFrontmatter } from '../src/frontmatter.ts';

describe('splitFrontmatter', () => {
  it('splits frontmatter from body', () => {
    expect(splitFrontmatter('---\ntitle: A\n---\nText\n')).toEqual({ frontmatter: 'title: A', body: 'Text\n' });
  });

  it('handles CRLF line endings and an empty body', () => {
    expect(splitFrontmatter('---\r\ntitle: A\r\n---\r\n')).toEqual({ frontmatter: 'title: A', body: '' });
  });

  it('returns null without leading frontmatter', () => {
    expect(splitFrontmatter('Text\n---\ntitle: A\n---\n')).toBeNull();
  });
});
```

- [ ] **Step 2: Write the test helper and loader test**

`schema/tests/helpers.ts`:

```ts
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

export const REQUIRED_PAGE_FILES: Record<string, string> = {
  'pages/impressum.md': '---\ntitle: Impressum\nsection: legal\n---\nAngaben.\n',
  'pages/datenschutz.md': '---\ntitle: Datenschutz\nsection: legal\n---\nAngaben.\n',
  'pages/praevention.md': '---\ntitle: Prävention\nsection: prevention\n---\nAngaben.\n',
};

export async function writeTree(
  files: Record<string, string | Uint8Array>,
  { withRequiredPages = true }: { withRequiredPages?: boolean } = {},
): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'tvb-content-'));
  const all = { ...(withRequiredPages ? REQUIRED_PAGE_FILES : {}), ...files };
  for (const [path, content] of Object.entries(all)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), content);
  }
  return root;
}
```

`schema/tests/loader.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { formatIssues, loadContent } from '../src/loader.ts';
import { writeTree } from './helpers.ts';

const venue = 'name: Sporthalle\nkind: hall\nstreet: Weg 1\npostalCode: "46149"\ncity: Oberhausen\n';

describe('loadContent', () => {
  it('loads valid YAML and Markdown entries with ids and defaults', async () => {
    const dir = await writeTree({
      'venues/halle.yaml': venue,
      'news/saisonstart.md': '---\ntitle: Saisonstart\ndate: 2026-11-01\n---\nEs geht los.\n',
      'media/logo.png': new Uint8Array([137, 80, 78, 71]),
      'AGENTS.md': '# Regeln\n',
    });
    const result = await loadContent(dir);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.store.venues[0]).toMatchObject({ id: 'halle', name: 'Sporthalle', archived: false });
    expect(result.store.news[0]).toMatchObject({ id: 'saisonstart', body: 'Es geht los.\n', teams: [] });
    expect(result.store.media).toEqual(['media/logo.png']);
  });

  it('reports a missing content directory', async () => {
    const result = await loadContent('/does/not/exist');
    expect(result).toEqual({ ok: false, issues: [{ file: '/does/not/exist', path: '', message: 'Inhaltsordner nicht gefunden' }] });
  });

  it('rejects unknown root entries', async () => {
    const dir = await writeTree({ 'scripts/build.js': 'alert(1)' });
    const result = await loadContent(dir);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues).toContainEqual({ file: 'scripts', path: '', message: 'Unbekannte Datei oder unbekannter Ordner' });
  });

  it('rejects wrong file extensions and invalid ids', async () => {
    const dir = await writeTree({ 'venues/halle.yml': venue, 'venues/Halle_2.yaml': venue });
    const result = await loadContent(dir);
    if (result.ok) throw new Error('expected issues');
    expect(result.issues).toContainEqual({ file: 'venues/halle.yml', path: '', message: 'Nur .yaml-Dateien erlaubt' });
    expect(result.issues).toContainEqual({
      file: 'venues/Halle_2.yaml',
      path: '',
      message: 'Dateiname: nur Kleinbuchstaben, Ziffern und Bindestriche',
    });
  });

  it('reports schema violations with file and field path', async () => {
    const dir = await writeTree({ 'venues/halle.yaml': venue.replace('"46149"', '"4614"') });
    const result = await loadContent(dir);
    if (result.ok) throw new Error('expected issues');
    expect(result.issues).toContainEqual({ file: 'venues/halle.yaml', path: 'postalCode', message: 'Postleitzahl mit 5 Ziffern angeben' });
  });

  it('reports invalid YAML and missing frontmatter', async () => {
    const dir = await writeTree({ 'venues/halle.yaml': 'name: [unclosed', 'news/a.md': 'Kein Kopfbereich\n' });
    const result = await loadContent(dir);
    if (result.ok) throw new Error('expected issues');
    expect(result.issues.find((i) => i.file === 'venues/halle.yaml')?.message).toMatch(/^YAML-Fehler/);
    expect(result.issues).toContainEqual({ file: 'news/a.md', path: '', message: 'Kopfbereich mit --- fehlt' });
  });

  it('checks the Markdown body against the subset', async () => {
    const dir = await writeTree({ 'news/a.md': '---\ntitle: A\ndate: 2026-11-01\n---\n[x](http://example.org)\n' });
    const result = await loadContent(dir);
    if (result.ok) throw new Error('expected issues');
    expect(result.issues[0]).toMatchObject({ file: 'news/a.md', path: 'body' });
  });

  it('rejects media files with unsupported names or types', async () => {
    const dir = await writeTree({ 'media/run.sh': 'echo', 'media/Foto 1.jpg': 'x' });
    const result = await loadContent(dir);
    if (result.ok) throw new Error('expected issues');
    expect(result.issues.map((i) => i.file).sort()).toEqual(['media/Foto 1.jpg', 'media/run.sh']);
  });

  it('formats issues as one line each', () => {
    expect(
      formatIssues([
        { file: 'venues/a.yaml', path: 'city', message: 'Ort fehlt' },
        { file: 'scripts', path: '', message: 'Unbekannt' },
      ]),
    ).toBe('venues/a.yaml → city: Ort fehlt\nscripts: Unbekannt');
  });
});
```

- [ ] **Step 3: Run tests to verify they fail**

Run: `npx vitest run schema/tests/frontmatter.test.ts schema/tests/loader.test.ts`
Expected: FAIL — cannot resolve `../src/frontmatter.ts` and `../src/loader.ts`.

- [ ] **Step 4: Write `schema/src/frontmatter.ts`**

```ts
const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)([\s\S]*)$/;

export function splitFrontmatter(text: string): { frontmatter: string; body: string } | null {
  const match = FRONTMATTER.exec(text);
  if (!match) return null;
  return { frontmatter: match[1] ?? '', body: match[2] ?? '' };
}
```

- [ ] **Step 5: Write the references stub `schema/src/references.ts`**

```ts
import type { ContentIssue, ContentStore } from './registry.ts';

export function checkReferences(_store: ContentStore): ContentIssue[] {
  return [];
}

export function checkRequiredPages(_store: ContentStore): ContentIssue[] {
  return [];
}
```

- [ ] **Step 6: Write `schema/src/loader.ts`**

```ts
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import type { ZodError } from 'zod';
import { splitFrontmatter } from './frontmatter.ts';
import { markdownSchema } from './markdown.ts';
import { ID_PATTERN, MEDIA_FILE_PATTERN } from './primitives.ts';
import { checkReferences, checkRequiredPages } from './references.ts';
import {
  ALLOWED_ROOT_ENTRIES,
  COLLECTION_NAMES,
  collections,
  emptyStore,
  type CollectionName,
  type ContentIssue,
  type ContentStore,
} from './registry.ts';

export type LoadResult = { ok: true; store: ContentStore } | { ok: false; issues: ContentIssue[] };

type Parsed = { data: unknown; body: string } | { error: string };

function zodIssues(file: string, error: ZodError, prefix = ''): ContentIssue[] {
  return error.issues.map((issue) => ({
    file,
    path: [prefix, ...issue.path.map(String)].filter(Boolean).join('.'),
    message: issue.message,
  }));
}

function parseYamlText(text: string): unknown {
  return parseYaml(text, { maxAliasCount: 20 }) ?? {};
}

function parseYamlFile(text: string): Parsed {
  try {
    return { data: parseYamlText(text), body: '' };
  } catch (error) {
    return { error: `YAML-Fehler: ${(error as Error).message}` };
  }
}

function parseMarkdownFile(text: string): Parsed {
  const parts = splitFrontmatter(text);
  if (!parts) return { error: 'Kopfbereich mit --- fehlt' };
  try {
    return { data: parseYamlText(parts.frontmatter), body: parts.body };
  } catch (error) {
    return { error: `YAML-Fehler: ${(error as Error).message}` };
  }
}

async function loadCollection(root: string, name: CollectionName, store: ContentStore, issues: ContentIssue[]): Promise<void> {
  const { format, schema } = collections[name];
  const extension = format === 'yaml' ? '.yaml' : '.md';
  let entries;
  try {
    entries = await readdir(join(root, name), { withFileTypes: true });
  } catch {
    return; // a missing collection folder means "no entries"
  }
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const file = `${name}/${entry.name}`;
    if (!entry.isFile() || !entry.name.endsWith(extension)) {
      issues.push({ file, path: '', message: `Nur ${extension}-Dateien erlaubt` });
      continue;
    }
    const id = entry.name.slice(0, -extension.length);
    if (!ID_PATTERN.test(id)) {
      issues.push({ file, path: '', message: 'Dateiname: nur Kleinbuchstaben, Ziffern und Bindestriche' });
      continue;
    }
    const text = await readFile(join(root, file), 'utf8');
    const parsed = format === 'yaml' ? parseYamlFile(text) : parseMarkdownFile(text);
    if ('error' in parsed) {
      issues.push({ file, path: '', message: parsed.error });
      continue;
    }
    const result = schema.safeParse(parsed.data);
    if (!result.success) {
      issues.push(...zodIssues(file, result.error));
      continue;
    }
    if (format === 'markdown') {
      const body = markdownSchema.safeParse(parsed.body);
      if (!body.success) {
        issues.push(...zodIssues(file, body.error, 'body'));
        continue;
      }
      (store[name] as unknown[]).push({ ...result.data, id, body: parsed.body });
    } else {
      (store[name] as unknown[]).push({ ...result.data, id });
    }
  }
}

async function loadMedia(root: string, store: ContentStore, issues: ContentIssue[]): Promise<void> {
  let entries;
  try {
    entries = await readdir(join(root, 'media'), { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const file = `media/${entry.name}`;
    if (!entry.isFile() || !MEDIA_FILE_PATTERN.test(entry.name)) {
      issues.push({ file, path: '', message: 'Ungültiger Dateiname oder Dateityp in media/' });
      continue;
    }
    store.media.push(file);
  }
}

export async function loadContent(dir: string): Promise<LoadResult> {
  let rootEntries;
  try {
    rootEntries = await readdir(dir, { withFileTypes: true });
  } catch {
    return { ok: false, issues: [{ file: dir, path: '', message: 'Inhaltsordner nicht gefunden' }] };
  }
  const issues: ContentIssue[] = [];
  const store = emptyStore();
  for (const entry of rootEntries) {
    if (!ALLOWED_ROOT_ENTRIES.has(entry.name)) {
      issues.push({ file: entry.name, path: '', message: 'Unbekannte Datei oder unbekannter Ordner' });
    }
  }
  for (const name of COLLECTION_NAMES) await loadCollection(dir, name, store, issues);
  await loadMedia(dir, store, issues);
  issues.push(...checkReferences(store), ...checkRequiredPages(store));
  return issues.length === 0 ? { ok: true, store } : { ok: false, issues };
}

export function formatIssues(issues: ContentIssue[]): string {
  return issues.map((issue) => `${issue.file}${issue.path ? ` → ${issue.path}` : ''}: ${issue.message}`).join('\n');
}
```

- [ ] **Step 7: Run tests to verify they pass**

Run: `npx vitest run schema/tests && npm run -s typecheck && npm run -s lint`
Expected: all schema tests PASS (primitives 8, markdown 7, types 8, frontmatter 3, loader 9); type-check and lint exit 0.

- [ ] **Step 8: Commit**

```bash
git add schema/src/frontmatter.ts schema/src/loader.ts schema/src/references.ts schema/tests/helpers.ts schema/tests/frontmatter.test.ts schema/tests/loader.test.ts
git commit -m "feat(schema): load and validate a content directory"
```

---

### Task 5: Reference integrity, reserved and required pages

**Files:**
- Modify: `schema/src/references.ts` (replace the stub completely)
- Create: `schema/src/index.ts`
- Test: `schema/tests/references.test.ts`

**Interfaces:**
- Consumes: `ContentStore`, `ContentIssue`, `CollectionName`, `RESERVED_PAGE_IDS`, `REQUIRED_PAGE_IDS`, `loadContent`, `writeTree`.
- Produces: `checkReferences(store)` reporting `Verweis ins Leere: <Label> "<id>" gibt es nicht`, reserved page ids as `Seiten-ID "<id>" ist reserviert`; `checkRequiredPages(store)` reporting `Pflichtseite fehlt` for `pages/<id>.md`. `schema/src/index.ts` re-exports the public API.

- [ ] **Step 1: Write the failing test**

`schema/tests/references.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { loadContent } from '../src/loader.ts';
import { writeTree } from './helpers.ts';

const team = [
  'name: 1. Damen',
  'gender: female',
  'ageClass: senior',
  'season: 2025/26',
  'matchMode: league',
  'league: Regionalliga',
  'coaches: [trainer-damen-1]',
  'trainingSlots:',
  '  - { weekday: tue, start: "20:30", end: "22:00", venue: halle }',
  'photo: { file: media/damen-1.jpg, alt: Mannschaftsfoto }',
].join('\n');

async function issuesFor(files: Record<string, string>, options?: { withRequiredPages?: boolean }) {
  const result = await loadContent(await writeTree(files, options));
  return result.ok ? [] : result.issues;
}

describe('reference integrity', () => {
  it('reports unknown roles, venues and media of a team', async () => {
    expect(await issuesFor({ 'teams/damen-1.yaml': team })).toEqual([
      { file: 'teams/damen-1.yaml', path: 'coaches.0', message: 'Verweis ins Leere: Rolle "trainer-damen-1" gibt es nicht' },
      { file: 'teams/damen-1.yaml', path: 'trainingSlots.0.venue', message: 'Verweis ins Leere: Ort "halle" gibt es nicht' },
      { file: 'teams/damen-1.yaml', path: 'photo.file', message: 'Verweis ins Leere: Datei "media/damen-1.jpg" gibt es nicht' },
    ]);
  });

  it('accepts a team whose references exist', async () => {
    expect(
      await issuesFor({
        'teams/damen-1.yaml': team,
        'roles/trainer-damen-1.yaml': 'title: Trainer 1. Damen\nkind: trainer\n',
        'venues/halle.yaml': 'name: Halle\nkind: hall\nstreet: Weg 1\npostalCode: "46149"\ncity: Oberhausen\n',
        'media/damen-1.jpg': 'jpg',
      }),
    ).toEqual([]);
  });

  it('reports unknown people of a role and unknown documents of an event', async () => {
    const issues = await issuesFor({
      'roles/vorsitz.yaml': 'title: Vorsitz\nkind: board\npeople: [niemand]\n',
      'events/turnier.yaml': 'title: Turnier\nstart: 2026-07-11\nend: 2026-07-12\nvenue: halle\ndocuments: [regeln]\n',
    });
    expect(issues.map((i) => `${i.file} ${i.path}`)).toEqual([
      'roles/vorsitz.yaml people.0',
      'events/turnier.yaml venue',
      'events/turnier.yaml documents.0',
    ]);
  });

  it('rejects page ids that collide with fixed routes', async () => {
    expect(await issuesFor({ 'pages/kontakt.md': '---\ntitle: Kontakt\n---\nText\n' })).toEqual([
      { file: 'pages/kontakt.md', path: '', message: 'Seiten-ID "kontakt" ist reserviert' },
    ]);
  });

  it('requires imprint, privacy and prevention pages', async () => {
    expect(await issuesFor({}, { withRequiredPages: false })).toEqual([
      { file: 'pages/impressum.md', path: '', message: 'Pflichtseite fehlt' },
      { file: 'pages/datenschutz.md', path: '', message: 'Pflichtseite fehlt' },
      { file: 'pages/praevention.md', path: '', message: 'Pflichtseite fehlt' },
    ]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run schema/tests/references.test.ts`
Expected: FAIL — the stub returns no issues, so the first, third, fourth and fifth tests fail.

- [ ] **Step 3: Replace `schema/src/references.ts`**

```ts
import {
  REQUIRED_PAGE_IDS,
  RESERVED_PAGE_IDS,
  collections,
  type CollectionName,
  type ContentIssue,
  type ContentStore,
} from './registry.ts';

type Target = CollectionName | 'media';

interface Reference {
  path: string;
  target: Target;
  value: string;
}

function labelOf(target: Target): string {
  return target === 'media' ? 'Datei' : collections[target].label;
}

const one = (path: string, target: Target, value: string | undefined): Reference[] =>
  value === undefined ? [] : [{ path, target, value }];

const many = (path: string, target: Target, values: readonly string[]): Reference[] =>
  values.map((value, index) => ({ path: `${path}.${index}`, target, value }));

const venuesOf = (slots: readonly { venue: string }[]): Reference[] =>
  slots.map((slot, index) => ({ path: `trainingSlots.${index}.venue`, target: 'venues', value: slot.venue }));

export function checkReferences(store: ContentStore): ContentIssue[] {
  const known: Record<Target, Set<string>> = {
    teams: new Set(store.teams.map((e) => e.id)),
    departments: new Set(store.departments.map((e) => e.id)),
    people: new Set(store.people.map((e) => e.id)),
    roles: new Set(store.roles.map((e) => e.id)),
    venues: new Set(store.venues.map((e) => e.id)),
    news: new Set(store.news.map((e) => e.id)),
    events: new Set(store.events.map((e) => e.id)),
    documents: new Set(store.documents.map((e) => e.id)),
    sponsors: new Set(store.sponsors.map((e) => e.id)),
    fees: new Set(store.fees.map((e) => e.id)),
    pages: new Set(store.pages.map((e) => e.id)),
    media: new Set(store.media),
  };
  const issues: ContentIssue[] = [];
  const check = (file: string, references: Reference[]): void => {
    for (const ref of references) {
      if (!known[ref.target].has(ref.value)) {
        issues.push({ file, path: ref.path, message: `Verweis ins Leere: ${labelOf(ref.target)} "${ref.value}" gibt es nicht` });
      }
    }
  };

  for (const t of store.teams) {
    check(`teams/${t.id}.yaml`, [...many('coaches', 'roles', t.coaches), ...venuesOf(t.trainingSlots), ...one('photo.file', 'media', t.photo?.file)]);
  }
  for (const d of store.departments) {
    check(`departments/${d.id}.yaml`, [...one('leader', 'roles', d.leader), ...venuesOf(d.trainingSlots)]);
  }
  for (const p of store.people) {
    check(`people/${p.id}.yaml`, one('photo.file', 'media', p.photo?.file));
  }
  for (const r of store.roles) {
    check(`roles/${r.id}.yaml`, many('people', 'people', r.people));
  }
  for (const n of store.news) {
    check(`news/${n.id}.md`, [...many('teams', 'teams', n.teams), ...many('departments', 'departments', n.departments), ...one('image.file', 'media', n.image?.file)]);
  }
  for (const e of store.events) {
    check(`events/${e.id}.yaml`, [...one('venue', 'venues', e.venue), ...many('documents', 'documents', e.documents), ...many('sponsors', 'sponsors', e.sponsors)]);
  }
  for (const d of store.documents) {
    check(`documents/${d.id}.yaml`, one('file', 'media', d.file));
  }
  for (const s of store.sponsors) {
    check(`sponsors/${s.id}.yaml`, one('logo', 'media', s.logo));
  }
  for (const p of store.pages) {
    if (RESERVED_PAGE_IDS.includes(p.id)) {
      issues.push({ file: `pages/${p.id}.md`, path: '', message: `Seiten-ID "${p.id}" ist reserviert` });
    }
  }
  return issues;
}

export function checkRequiredPages(store: ContentStore): ContentIssue[] {
  const present = new Set(store.pages.filter((p) => !p.archived).map((p) => p.id));
  return REQUIRED_PAGE_IDS.filter((id) => !present.has(id)).map((id) => ({
    file: `pages/${id}.md`,
    path: '',
    message: 'Pflichtseite fehlt',
  }));
}
```

- [ ] **Step 4: Write `schema/src/index.ts`**

```ts
export * from './primitives.ts';
export * from './markdown.ts';
export * from './types.ts';
export * from './registry.ts';
export { splitFrontmatter } from './frontmatter.ts';
export { formatIssues, loadContent, type LoadResult } from './loader.ts';
export { checkReferences, checkRequiredPages } from './references.ts';
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `npx vitest run schema/tests && npm run -s typecheck && npm run -s lint`
Expected: all schema tests PASS (including 5 reference tests; loader tests still pass because `writeTree` adds the required pages); type-check and lint exit 0.

- [ ] **Step 6: Commit**

```bash
git add schema/src/references.ts schema/src/index.ts schema/tests/references.test.ts
git commit -m "feat(schema): check references, reserved and required pages"
```

---

### Task 6: Validate command and content template

**Files:**
- Create: `schema/src/cli/validate.ts`
- Create: `content-template/**` (all files listed in Step 4), `content-template/AGENTS.md`
- Test: `schema/tests/cli.test.ts`, `schema/tests/template.test.ts`

**Interfaces:**
- Consumes: `loadContent`, `formatIssues`, `COLLECTION_NAMES`.
- Produces: `npm run validate [-- <dir>]` — exit code 0 and `OK: <n> Einträge in <dir>`, or exit code 1 and one issue per line on stderr. Directory resolution: argument, else `CONTENT_DIR`, else `content-template`.
- Produces: `content-template/` with ids used by later tasks: teams `damen-1`, `wd-jugend`, `kiga`; department `tischtennis`; people `erika-mustermann`, `max-mustermann`; roles `vorsitz`, `kasse`, `trainer-damen-1`, `trainer-wd`, `jugendleitung`, `kummerkasten`, `leitung-tischtennis`; venues `sporthalle-beispiel`, `schule-beispiel`; news `2026-11-01-saisonstart`; event `jugendturnier-2026`; documents `eintrittserklaerung`, `turnierregeln`; sponsor `beispiel-sponsor`; fees `beitraege`; pages `impressum`, `datenschutz`, `praevention`, `geschichte`, `mitglied-werden`.

- [ ] **Step 1: Write the failing tests**

`schema/tests/cli.test.ts`:

```ts
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { writeTree } from './helpers.ts';

const cli = 'schema/src/cli/validate.ts';

describe('validate command', () => {
  it('exits 0 and counts entries for valid content', async () => {
    const dir = await writeTree({});
    const run = spawnSync(process.execPath, [cli, dir], { encoding: 'utf8' });
    expect(run.status).toBe(0);
    expect(run.stdout).toContain(`OK: 3 Einträge in ${dir}`);
  });

  it('exits 1 and prints issues for invalid content', async () => {
    const dir = await writeTree({ 'scripts/x.js': '' });
    const run = spawnSync(process.execPath, [cli, dir], { encoding: 'utf8' });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('scripts: Unbekannte Datei oder unbekannter Ordner');
  });
});
```

`schema/tests/template.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { formatIssues, loadContent } from '../src/loader.ts';

describe('content-template', () => {
  it('is valid content', async () => {
    const result = await loadContent('content-template');
    if (!result.ok) throw new Error(formatIssues(result.issues));
    expect(result.store.teams.map((t) => t.id)).toEqual(['damen-1', 'kiga', 'wd-jugend']);
    expect(result.store.events.map((e) => e.id)).toEqual(['jugendturnier-2026']);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run schema/tests/cli.test.ts schema/tests/template.test.ts`
Expected: FAIL — the CLI file does not exist (`Cannot find module`), and `content-template` is missing (`Inhaltsordner nicht gefunden`).

- [ ] **Step 3: Write `schema/src/cli/validate.ts`**

```ts
import { resolve } from 'node:path';
import { formatIssues, loadContent } from '../loader.ts';
import { COLLECTION_NAMES } from '../registry.ts';

const dir = resolve(process.argv[2] ?? process.env.CONTENT_DIR ?? 'content-template');
const result = await loadContent(dir);

if (result.ok) {
  const count = COLLECTION_NAMES.reduce((sum, name) => sum + result.store[name].length, 0);
  console.log(`OK: ${count} Einträge in ${dir}`);
} else {
  console.error(formatIssues(result.issues));
  process.exitCode = 1;
}
```

- [ ] **Step 4: Create the content template**

All names and data are fictional. Create each file with exactly this content.

`content-template/teams/damen-1.yaml`:

```yaml
name: 1. Damen
gender: female
ageClass: senior
season: 2025/26
matchMode: league
league: Regionalliga
coaches:
  - trainer-damen-1
trainingSlots:
  - weekday: tue
    start: '20:30'
    end: '22:00'
    venue: sporthalle-beispiel
  - weekday: thu
    start: '19:00'
    end: '20:30'
    venue: sporthalle-beispiel
nuligaUrl: https://hnr-handball.liga.nu/
order: 10
```

`content-template/teams/wd-jugend.yaml`:

```yaml
name: Weibliche D-Jugend
gender: female
ageClass: D
season: 2025/26
matchMode: league
league: Regionsoberliga
coaches:
  - trainer-wd
trainingSlots:
  - weekday: wed
    start: '17:30'
    end: '19:00'
    venue: sporthalle-beispiel
order: 40
```

`content-template/teams/kiga.yaml`:

```yaml
name: KiGa-Liga
gender: mixed
ageClass: kiga
season: 2025/26
matchMode: none
trainingSlots:
  - weekday: sat
    start: '10:00'
    end: '11:00'
    venue: schule-beispiel
order: 90
```

`content-template/departments/tischtennis.yaml`:

```yaml
name: Tischtennis
description: |
  Hobby-Tischtennis für Erwachsene. Eine Mannschaft spielt in der **Betriebssportliga**.
leader: leitung-tischtennis
trainingSlots:
  - weekday: mon
    start: '19:00'
    end: '21:00'
    venue: schule-beispiel
intake: full
order: 10
```

`content-template/people/erika-mustermann.yaml`:

```yaml
name: Erika Mustermann
```

`content-template/people/max-mustermann.yaml`:

```yaml
name: Max Mustermann
```

`content-template/roles/vorsitz.yaml`:

```yaml
title: 1. Vorsitzende
kind: board
people:
  - erika-mustermann
mailAlias: vorstand
termEnd: 2027
order: 1
```

`content-template/roles/kasse.yaml`:

```yaml
title: Kassierer
kind: board
people:
  - max-mustermann
termEnd: 2026
order: 2
```

`content-template/roles/trainer-damen-1.yaml`:

```yaml
title: Trainer 1. Damen
kind: trainer
people:
  - max-mustermann
mailAlias: damen
```

`content-template/roles/trainer-wd.yaml`:

```yaml
title: Trainerin weibliche D-Jugend
kind: trainer
```

`content-template/roles/jugendleitung.yaml`:

```yaml
title: Jugendleitung
kind: function
people:
  - erika-mustermann
mailAlias: jugend
order: 1
```

`content-template/roles/kummerkasten.yaml`:

```yaml
title: Kummerkasten (Prävention)
kind: function
mailAlias: kummerkasten
order: 2
```

`content-template/roles/leitung-tischtennis.yaml`:

```yaml
title: Abteilungsleitung Tischtennis
kind: department
people:
  - max-mustermann
mailAlias: tischtennis
```

`content-template/venues/sporthalle-beispiel.yaml`:

```yaml
name: Sporthalle Beispiel
kind: hall
street: Beispielstraße 1
postalCode: '46149'
city: Oberhausen
directions: |
  Über die A3, Ausfahrt Beispiel, dann **zweite Straße rechts**.
parking: Parkplatz hinter der Halle.
```

`content-template/venues/schule-beispiel.yaml`:

```yaml
name: Schulturnhalle Beispiel
kind: hall
street: Schulweg 2
postalCode: '46149'
city: Oberhausen
notes: Bitte nur Hallenschuhe mit heller Sohle.
```

`content-template/news/2026-11-01-saisonstart.md`:

```markdown
---
title: Saisonstart der 1. Damen
date: 2026-11-01
teams:
  - damen-1
---

Die **1. Damen** starten in die neue Saison. Alle Spieltermine stehen auf [nuLiga](https://hnr-handball.liga.nu/).
```

`content-template/events/jugendturnier-2026.yaml`:

```yaml
title: Jugendturnier 2026
series: jugendturnier
start: 2026-07-11
end: 2026-07-12
venue: sporthalle-beispiel
description: |
  Unser Rasenturnier für die Jugend. Der Eintritt ist **frei**.
ageClasses:
  - männliche und weibliche A- bis E-Jugend
  - gemischte F-Jugend
fees:
  - label: Startgeld je Mannschaft
    amountEur: 25
deadlines:
  - label: Meldeschluss
    date: 2026-05-31
schedule:
  - date: 2026-07-11
    time: '09:00'
    label: E-Jugend, erstes Spiel
  - date: 2026-07-12
    time: '16:00'
    label: Siegerehrung
participants:
  - group: weibliche D-Jugend
    clubs:
      - Beispielverein A
      - Beispielverein B
documents:
  - turnierregeln
sponsors:
  - beispiel-sponsor
helperSignupUrl: https://example.org/helferliste
```

`content-template/documents/eintrittserklaerung.yaml`:

```yaml
title: Eintrittserklärung
group: Mitgliedschaft
file: media/eintrittserklaerung.pdf
year: 2026
```

`content-template/documents/turnierregeln.yaml`:

```yaml
title: Turnierregeln
group: Jugendturnier
file: media/turnierregeln.pdf
```

`content-template/sponsors/beispiel-sponsor.yaml`:

```yaml
name: Beispiel GmbH
logo: media/beispiel-sponsor.png
url: https://example.org/
level: main
tournamentPartner: true
```

`content-template/fees/beitraege.yaml`:

```yaml
title: Mitgliedsbeiträge
rows:
  - category: Erwachsene
    amountEur: 45
    period: quarter
  - category: Kinder und Jugendliche
    amountEur: 30
    period: quarter
  - category: Familien
    amountEur: 75
    period: quarter
notes: Zusätzlich fällt beim Eintritt eine einmalige Passgebühr an.
```

`content-template/pages/impressum.md`:

```markdown
---
title: Impressum
section: legal
---

## Turnverein Biefang 1912 e.V.

Musterangaben aus der Vorlage. Vor der Veröffentlichung durch die echten Angaben ersetzen.

## Förderverein Jugendhandball TV Biefang 1912 e.V.

Musterangaben aus der Vorlage. Vor der Veröffentlichung durch die echten Angaben ersetzen.
```

`content-template/pages/datenschutz.md`:

```markdown
---
title: Datenschutz
section: legal
---

Musterangaben aus der Vorlage. Die Datenschutzerklärung nennt Hosting, fehlendes Tracking und externe Links.
```

`content-template/pages/praevention.md`:

```markdown
---
title: Prävention
section: prevention
---

## Ansprechpersonen

Unsere neutralen Ansprechpersonen erreicht ihr über den [Kummerkasten](/kontakt/).
```

`content-template/pages/geschichte.md`:

```markdown
---
title: Geschichte
section: club
order: 20
---

Der Verein wurde **1912** gegründet.
```

`content-template/pages/mitglied-werden.md`:

```markdown
---
title: Mitglied werden
section: club
order: 10
---

Die Eintrittserklärung findet ihr unter [Downloads](/downloads/). Die Beiträge stehen unter [Beiträge](/verein/beitraege/).
```

`content-template/AGENTS.md`:

```markdown
# Redaktionsregeln für Assistenten

Diese Regeln gelten für jede Änderung an den Inhalten, ob über das MCP-Werkzeug oder direkt im Repository.
Die Werkzeuge erzwingen sie nicht. Frage bei Bedarf einmal nach und folge dann der Entscheidung der Person, die die Inhalte pflegt.

1. Nenne keine Minderjährigen namentlich, weder in Bildunterschriften noch in Texten. Lege keine Spielerprofile für Jugendmannschaften an.
2. Veröffentliche Fotos von Minderjährigen nur, wenn die Person bestätigt, dass die Einwilligung vorliegt.
3. Veröffentliche private Telefonnummern nur auf ausdrücklichen Wunsch der betroffenen Person. Nutze sonst die Rollen-Mailadressen.
4. Veröffentliche keine Namen in Helferlisten. Zeige nur, wie viele Plätze belegt sind.
```

Create the three media files (minimal valid files, binary content generated):

```bash
mkdir -p content-template/media
node -e "require('node:fs').writeFileSync('content-template/media/beispiel-sponsor.png', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'))"
printf '%%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%%%EOF\n' > content-template/media/eintrittserklaerung.pdf
cp content-template/media/eintrittserklaerung.pdf content-template/media/turnierregeln.pdf
```

- [ ] **Step 5: Run tests and the command**

Run: `npx vitest run schema/tests && npm run -s validate`
Expected: all schema tests PASS; the command prints `OK: 26 Einträge in <repo>/content-template` (3 teams, 1 department, 2 people, 7 roles, 2 venues, 1 news, 1 event, 2 documents, 1 sponsor, 1 fee table, 5 pages).

- [ ] **Step 6: Commit**

```bash
git add schema/src/cli/validate.ts schema/tests/cli.test.ts schema/tests/template.test.ts content-template
git commit -m "feat(schema): add validate command and fictional content template"
```

---

### Task 7: Site setup, layout, generic pages and E2E harness

**Files:**
- Create: `site/package.json`, `site/tsconfig.json`, `site/astro.config.ts`, `site/playwright.config.ts`
- Create: `site/src/lib/content-dir.ts`, `site/src/lib/content.ts`, `site/src/lib/site.ts`, `site/src/lib/views.ts` (only `active` in this task)
- Create: `site/src/integrations/content-media.ts`, `site/src/layouts/Base.astro`, `site/src/components/Markdown.astro`
- Create: `site/src/pages/index.astro`, `site/src/pages/[page].astro`
- Modify: `package.json` (scripts `typecheck`, `build`, `e2e`)
- Test: `site/e2e/pages.spec.ts`

**Interfaces:**
- Consumes: `@tvb/schema` (`loadContent`, `formatIssues`, `renderMarkdown`, types).
- Produces: `contentDir(): string`; `getStore(): Promise<ContentStore>`; `active<T extends { archived: boolean }>(items: readonly T[]): T[]`; `SITE_NAME`, `MAIL_DOMAIN`, `mailAddress(alias: string): string`, `mediaUrl(ref: string): string`, `WEEKDAY_LABELS: Record<Weekday, string>`, `formatDate(iso: string): string`, `formatEuro(amount: number): string`; layout `Base` with props `{ title: string; description?: string }`; component `Markdown` with prop `{ text: string }`; E2E route table `routes` in `site/e2e/pages.spec.ts` (later tasks append rows).

- [ ] **Step 1: Write site package files**

`site/package.json`:

```json
{
  "name": "@tvb/site",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "astro dev",
    "build": "astro build",
    "preview": "astro preview",
    "check": "astro check",
    "e2e": "playwright test"
  },
  "dependencies": {
    "@tvb/schema": "*"
  }
}
```

`site/tsconfig.json`:

```json
{
  "extends": "astro/tsconfigs/strict",
  "include": [".astro/types.d.ts", "**/*"],
  "exclude": ["dist"],
  "compilerOptions": {
    "allowImportingTsExtensions": true,
    "verbatimModuleSyntax": true,
    "noUncheckedIndexedAccess": true
  }
}
```

Install:

```bash
npm install --save-exact -w site astro
npm install --save-exact -D -w site @astrojs/check @playwright/test @axe-core/playwright
npm approve-scripts --allow-scripts-pending
npm audit
npm audit signatures
npx -w site playwright install chromium
```

Approve install scripts only for binary packages (for example `esbuild` or `sharp` if listed), version-pinned; never `--all`.

Root `package.json` scripts — replace `typecheck` and add `build` and `e2e`:

```json
"typecheck": "tsc -p schema/tsconfig.json && npm run -s check -w site",
"build": "npm run build -w site",
"e2e": "npm run e2e -w site",
```

- [ ] **Step 2: Write the failing E2E test**

`site/e2e/pages.spec.ts`:

```ts
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

/** [path, expected level-1 heading]. Later tasks append rows. */
export const routes: [string, string][] = [
  ['/', 'TV Biefang 1912 e.V.'],
  ['/impressum/', 'Impressum'],
  ['/datenschutz/', 'Datenschutz'],
  ['/praevention/', 'Prävention'],
  ['/geschichte/', 'Geschichte'],
];

for (const [path, heading] of routes) {
  test(`${path} zeigt "${heading}" ohne Barrierefreiheitsfehler`, async ({ page }) => {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(heading);
    // WCAG tags only; best-practice rules belong to the CI baseline gate (sub-project 3).
    const { violations } = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
  });
}

test('Fußzeile verlinkt Prävention, Impressum und Datenschutz', async ({ page }) => {
  await page.goto('/');
  const footer = page.getByRole('navigation', { name: 'Rechtliches und Hilfe' });
  await expect(footer.getByRole('link', { name: 'Prävention und Ansprechpersonen' })).toHaveAttribute('href', '/praevention/');
  await expect(footer.getByRole('link', { name: 'Impressum' })).toHaveAttribute('href', '/impressum/');
  await expect(footer.getByRole('link', { name: 'Datenschutz' })).toHaveAttribute('href', '/datenschutz/');
});

test('Markdown wird ohne rohes HTML gerendert', async ({ page }) => {
  await page.goto('/geschichte/');
  await expect(page.locator('main strong')).toHaveText('1912');
});
```

`site/playwright.config.ts`:

```ts
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  use: { baseURL: 'http://localhost:4321' },
  webServer: {
    command: 'npm run build && npm run preview -- --port 4321',
    url: 'http://localhost:4321/',
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
```

- [ ] **Step 3: Run E2E to verify it fails**

Run: `npm run e2e`
Expected: FAIL — the web server command fails because `astro build` finds no config/pages.

- [ ] **Step 4: Write the site libraries**

`site/src/lib/content-dir.ts`:

```ts
import { resolve } from 'node:path';

/** Content directory: CONTENT_DIR, else the fictional template next to the site. */
export function contentDir(): string {
  return resolve(process.env.CONTENT_DIR ?? resolve(process.cwd(), '../content-template'));
}
```

`site/src/lib/content.ts`:

```ts
import { formatIssues, loadContent, type ContentStore } from '@tvb/schema';
import { contentDir } from './content-dir.ts';

let cached: Promise<ContentStore> | undefined;

/** Loads and validates content once per build; any issue fails the build. */
export function getStore(): Promise<ContentStore> {
  cached ??= loadContent(contentDir()).then((result) => {
    if (!result.ok) throw new Error(`Inhalte ungültig:\n${formatIssues(result.issues)}`);
    return result.store;
  });
  return cached;
}
```

`site/src/lib/site.ts`:

```ts
import type { Weekday } from '@tvb/schema';

export const SITE_NAME = 'TV Biefang 1912 e.V.';
export const MAIL_DOMAIN = 'tvbiefang1912.de';

export const mailAddress = (alias: string): string => `${alias}@${MAIL_DOMAIN}`;
export const mediaUrl = (ref: string): string => `/${ref}`;

export const WEEKDAY_LABELS: Record<Weekday, string> = {
  mon: 'Montag',
  tue: 'Dienstag',
  wed: 'Mittwoch',
  thu: 'Donnerstag',
  fri: 'Freitag',
  sat: 'Samstag',
  sun: 'Sonntag',
};

const dateFormat = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' });
export const formatDate = (iso: string): string => dateFormat.format(new Date(`${iso}T00:00:00Z`));

const euroFormat = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
export const formatEuro = (amount: number): string => euroFormat.format(amount);
```

`site/src/lib/views.ts` (first version; Task 8 extends it):

```ts
export function active<T extends { archived: boolean }>(items: readonly T[]): T[] {
  return items.filter((item) => !item.archived);
}
```

- [ ] **Step 5: Write the media integration and config**

`site/src/integrations/content-media.ts`:

```ts
import { cp, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AstroIntegration } from 'astro';

const MEDIA_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*\.(jpg|jpeg|png|webp|pdf)$/;
const MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  pdf: 'application/pdf',
};

/** Serves content media under /media/ in dev and copies it into the build output. */
export function contentMedia(mediaDir: string): AstroIntegration {
  return {
    name: 'tvb-content-media',
    hooks: {
      'astro:server:setup': ({ server }) => {
        server.middlewares.use(async (req, res, next) => {
          const url = req.url ?? '';
          if (!url.startsWith('/media/')) return next();
          const name = decodeURIComponent(url.slice('/media/'.length).split('?')[0] ?? '');
          const match = MEDIA_NAME.exec(name);
          if (!match?.[1]) return next();
          try {
            const data = await readFile(join(mediaDir, name));
            res.setHeader('Content-Type', MIME[match[1]] ?? 'application/octet-stream');
            res.end(data);
          } catch {
            next();
          }
        });
      },
      'astro:build:done': async ({ dir }) => {
        try {
          await cp(mediaDir, new URL('media/', dir), { recursive: true });
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        }
      },
    },
  };
}
```

`site/astro.config.ts`:

```ts
import { resolve } from 'node:path';
import { defineConfig } from 'astro/config';
import { contentMedia } from './src/integrations/content-media.ts';
import { contentDir } from './src/lib/content-dir.ts';

export default defineConfig({
  site: 'https://www.tvbiefang1912.de',
  trailingSlash: 'always',
  build: { format: 'directory' },
  integrations: [contentMedia(resolve(contentDir(), 'media'))],
});
```

- [ ] **Step 6: Write layout, Markdown component and pages**

`site/src/layouts/Base.astro`:

```astro
---
import { SITE_NAME } from '../lib/site.ts';

interface Props {
  title: string;
  description?: string;
}

const { title, description } = Astro.props;
const current = Astro.url.pathname;
const nav = [
  { href: '/aktuelles/', label: 'Aktuelles' },
  { href: '/mannschaften/', label: 'Mannschaften' },
  { href: '/abteilungen/', label: 'Abteilungen' },
  { href: '/trainingszeiten/', label: 'Trainingszeiten' },
  { href: '/jugendturnier/', label: 'Jugendturnier' },
  { href: '/verein/vorstand/', label: 'Verein' },
  { href: '/kontakt/', label: 'Kontakt' },
];
---

<!doctype html>
<html lang="de">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>{title === SITE_NAME ? title : `${title} – ${SITE_NAME}`}</title>
    {description && <meta name="description" content={description} />}
  </head>
  <body>
    <a class="skip-link" href="#main">Zum Inhalt springen</a>
    <header>
      <a class="brand" href="/">{SITE_NAME}</a>
      <nav aria-label="Hauptnavigation">
        <ul>
          {
            nav.map((item) => (
              <li>
                <a href={item.href} aria-current={current.startsWith(item.href) ? 'page' : undefined}>
                  {item.label}
                </a>
              </li>
            ))
          }
        </ul>
      </nav>
    </header>
    <main id="main">
      <slot />
    </main>
    <footer>
      <nav aria-label="Rechtliches und Hilfe">
        <ul>
          <li><a href="/praevention/">Prävention und Ansprechpersonen</a></li>
          <li><a href="/kontakt/">Kontakt</a></li>
          <li><a href="/impressum/">Impressum</a></li>
          <li><a href="/datenschutz/">Datenschutz</a></li>
        </ul>
      </nav>
    </footer>
    <style is:global>
      body { font-family: system-ui, sans-serif; line-height: 1.5; margin: 0 auto; max-width: 60rem; padding: 0 1rem; color: #1a1a1a; background: #fff; }
      a { color: #0b4f9c; }
      .skip-link { position: absolute; left: -999px; }
      .skip-link:focus { left: 1rem; top: 1rem; background: #fff; padding: 0.5rem; }
      nav ul { list-style: none; padding: 0; display: flex; flex-wrap: wrap; gap: 1rem; }
      table { border-collapse: collapse; }
      th, td { text-align: left; padding: 0.25rem 0.75rem 0.25rem 0; border-bottom: 1px solid #ddd; }
      img { max-width: 100%; height: auto; }
    </style>
  </body>
</html>
```

`site/src/components/Markdown.astro`:

```astro
---
import { renderMarkdown } from '@tvb/schema';

interface Props {
  text: string;
}

// Safe: the renderer escapes HTML and the loader has checked the Markdown subset.
const html = renderMarkdown(Astro.props.text);
---

<div class="markdown" set:html={html} />
```

`site/src/pages/[page].astro`:

```astro
---
import type { GetStaticPaths, InferGetStaticPropsType } from 'astro';
import Markdown from '../components/Markdown.astro';
import Base from '../layouts/Base.astro';
import { getStore } from '../lib/content.ts';
import { active } from '../lib/views.ts';

export const getStaticPaths = (async () => {
  const store = await getStore();
  return active(store.pages).map((page) => ({ params: { page: page.id }, props: { page } }));
}) satisfies GetStaticPaths;

type Props = InferGetStaticPropsType<typeof getStaticPaths>;
const { page } = Astro.props;
---

<Base title={page.title}>
  <article>
    <h1>{page.title}</h1>
    <Markdown text={page.body} />
  </article>
</Base>
```

`site/src/pages/index.astro` (first version; Task 11 adds teasers):

```astro
---
import Base from '../layouts/Base.astro';
import { SITE_NAME } from '../lib/site.ts';
---

<Base title={SITE_NAME}>
  <h1>{SITE_NAME}</h1>
  <p>Handball und mehr in Oberhausen-Biefang.</p>
</Base>
```

- [ ] **Step 7: Run E2E and checks to verify they pass**

Run: `npm run e2e && npm run -s typecheck && npm run -s lint`
Expected: 7 E2E tests PASS; `astro check` reports 0 errors; lint exit 0.

- [ ] **Step 8: Commit**

```bash
git add package.json package-lock.json site
git commit -m "feat(site): add Astro skeleton with layout, pages and e2e harness"
```

---

### Task 8: Generated views

**Files:**
- Modify: `site/src/lib/views.ts` (replace completely)
- Test: `site/tests/views.test.ts`

**Interfaces:**
- Consumes: `ContentStore`, `Entry`, schemas (`teamSchema`, `roleSchema`, `personSchema`, `venueSchema`, `departmentSchema`, `eventSchema`, `newsSchema`), `WEEKDAYS`, types.
- Produces (all pure):
  - `active<T extends { archived: boolean }>(items: readonly T[]): T[]`
  - `birthYears(season: string, ageClass: AgeClass): [number, number] | null`
  - `currentSeason(store: ContentStore): string | undefined`
  - `YOUTH_AGE_CLASSES: { ageClass: AgeClass; label: string }[]`
  - `interface ResolvedRole { role: Entry<Role>; people: Entry<Person>[] }`, `resolveRole(store, role): ResolvedRole`
  - `boardRoles(store): ResolvedRole[]`, `contactDirectory(store): ResolvedRole[]`
  - `interface TrainingRow { ownerKind: 'team' | 'department'; ownerId: string; ownerName: string; slot: TrainingSlot; venue: Entry<Venue> | undefined }`, `trainingTimes(store): TrainingRow[]`
  - `interface CoachRow { team: Entry<Team>; coaches: ResolvedRole[] }`, `coachOverview(store): CoachRow[]`
  - `interface TeamGroup { key: string; label: string; teams: Entry<Team>[] }`, `teamGroups(store): TeamGroup[]`
  - `currentEvent(store, series: string): Entry<ClubEvent> | undefined`
  - `latestNews(store, limit?: number): MarkdownEntry<News>[]`

- [ ] **Step 1: Write the failing test**

`site/tests/views.test.ts`:

```ts
import {
  emptyStore,
  eventSchema,
  newsSchema,
  personSchema,
  roleSchema,
  teamSchema,
  venueSchema,
  type ContentStore,
} from '@tvb/schema';
import { describe, expect, it } from 'vitest';
import {
  birthYears,
  boardRoles,
  coachOverview,
  contactDirectory,
  currentEvent,
  currentSeason,
  latestNews,
  teamGroups,
  trainingTimes,
} from '../src/lib/views.ts';

const team = (id: string, data: Record<string, unknown>) => ({
  ...teamSchema.parse({ season: '2025/26', matchMode: 'none', ...data }),
  id,
});
const role = (id: string, data: Record<string, unknown>) => ({ ...roleSchema.parse(data), id });
const person = (id: string, name: string, archived = false) => ({ ...personSchema.parse({ name, archived }), id });

function store(partial: Partial<ContentStore>): ContentStore {
  return { ...emptyStore(), ...partial };
}

describe('birthYears', () => {
  it('derives youth birth years from the season start', () => {
    expect(birthYears('2025/26', 'A')).toEqual([2007, 2008]);
    expect(birthYears('2025/26', 'D')).toEqual([2013, 2014]);
    expect(birthYears('2025/26', 'F')).toEqual([2017, 2018]);
    expect(birthYears('2025/26', 'pre-group')).toEqual([2019, 2020]);
    expect(birthYears('2025/26', 'kiga')).toEqual([2021, 2022]);
  });

  it('returns null for senior teams', () => {
    expect(birthYears('2025/26', 'senior')).toBeNull();
  });
});

describe('currentSeason', () => {
  it('picks the latest season of active teams', () => {
    const s = store({
      teams: [
        team('a', { name: 'A', gender: 'male', ageClass: 'senior', season: '2024/25' }),
        team('b', { name: 'B', gender: 'male', ageClass: 'senior', season: '2025/26' }),
        team('c', { name: 'C', gender: 'male', ageClass: 'senior', season: '2026/27', archived: true }),
      ],
    });
    expect(currentSeason(s)).toBe('2025/26');
  });
});

describe('roles', () => {
  const s = store({
    people: [person('erika', 'Erika'), person('alt', 'Ehemalig', true)],
    roles: [
      role('kasse', { title: 'Kasse', kind: 'board', people: ['alt'], order: 2 }),
      role('vorsitz', { title: 'Vorsitz', kind: 'board', people: ['erika'], mailAlias: 'vorstand', order: 1 }),
      role('trainer', { title: 'Trainer', kind: 'trainer', mailAlias: 'damen' }),
      role('jugend', { title: 'Jugendleitung', kind: 'function', mailAlias: 'jugend' }),
      role('alt-rolle', { title: 'Alt', kind: 'board', archived: true }),
    ],
  });

  it('lists active board roles by order without archived people', () => {
    expect(boardRoles(s).map((r) => [r.role.id, r.people.map((p) => p.id)])).toEqual([
      ['vorsitz', ['erika']],
      ['kasse', []],
    ]);
  });

  it('lists roles with a mail alias: board, functions, departments, trainers', () => {
    expect(contactDirectory(s).map((r) => r.role.id)).toEqual(['vorsitz', 'jugend', 'trainer']);
  });
});

describe('trainingTimes', () => {
  it('merges team and department slots sorted by weekday and start', () => {
    const halle = { ...venueSchema.parse({ name: 'Halle', kind: 'hall', street: 'Weg 1', postalCode: '46149', city: 'Oberhausen' }), id: 'halle' };
    const s = store({
      venues: [halle],
      teams: [
        team('damen', {
          name: '1. Damen',
          gender: 'female',
          ageClass: 'senior',
          trainingSlots: [
            { weekday: 'thu', start: '19:00', end: '20:30', venue: 'halle' },
            { weekday: 'tue', start: '20:30', end: '22:00', venue: 'halle' },
          ],
        }),
      ],
      departments: [
        {
          id: 'tt',
          name: 'Tischtennis',
          description: '',
          trainingSlots: [{ weekday: 'tue', start: '19:00', end: '21:00', venue: 'halle' }],
          intake: 'open',
          order: 100,
          archived: false,
        },
      ],
    });
    expect(trainingTimes(s).map((r) => `${r.slot.weekday} ${r.slot.start} ${r.ownerName} ${r.venue?.name}`)).toEqual([
      'tue 19:00 Tischtennis Halle',
      'tue 20:30 1. Damen Halle',
      'thu 19:00 1. Damen Halle',
    ]);
  });
});

describe('teams', () => {
  const s = store({
    people: [person('max', 'Max')],
    roles: [role('trainer-wd', { title: 'Trainer wD', kind: 'trainer', people: ['max'] })],
    teams: [
      team('wd', { name: 'wD', gender: 'female', ageClass: 'D', coaches: ['trainer-wd'], order: 40 }),
      team('damen-2', { name: '2. Damen', gender: 'female', ageClass: 'senior', order: 20 }),
      team('damen-1', { name: '1. Damen', gender: 'female', ageClass: 'senior', order: 10 }),
      team('kiga', { name: 'KiGa', gender: 'mixed', ageClass: 'kiga' }),
    ],
  });

  it('groups teams for the overview and drops empty groups', () => {
    expect(teamGroups(s).map((g) => [g.label, g.teams.map((t) => t.id)])).toEqual([
      ['Damen', ['damen-1', 'damen-2']],
      ['Weibliche Jugend', ['wd']],
      ['Gemischte Jugend', ['kiga']],
    ]);
  });

  it('resolves coaches per team', () => {
    const wd = coachOverview(s).find((row) => row.team.id === 'wd');
    expect(wd?.coaches.map((c) => c.people.map((p) => p.name))).toEqual([['Max']]);
  });
});

describe('events and news', () => {
  it('returns the latest active event of a series', () => {
    const event = (id: string, start: string, archived = false) => ({
      ...eventSchema.parse({ title: id, series: 'jugendturnier', start, end: start, venue: 'halle', archived }),
      id,
    });
    const s = store({ events: [event('t2025', '2025-07-12'), event('t2026', '2026-07-11'), event('t2027', '2027-07-10', true)] });
    expect(currentEvent(s, 'jugendturnier')?.id).toBe('t2026');
    expect(currentEvent(s, 'sommerfest')).toBeUndefined();
  });

  it('returns active news, newest first, limited', () => {
    const news = (id: string, date: string) => ({ ...newsSchema.parse({ title: id, date }), id, body: '' });
    const s = store({ news: [news('a', '2026-01-01'), news('b', '2026-03-01'), news('c', '2026-02-01')] });
    expect(latestNews(s, 2).map((n) => n.id)).toEqual(['b', 'c']);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run site/tests/views.test.ts`
Expected: FAIL — `birthYears` (and the other views) are not exported from `../src/lib/views.ts`.

- [ ] **Step 3: Replace `site/src/lib/views.ts`**

```ts
import {
  WEEKDAYS,
  type AgeClass,
  type ClubEvent,
  type ContentStore,
  type Entry,
  type MarkdownEntry,
  type News,
  type Person,
  type Role,
  type RoleKind,
  type Team,
  type TrainingSlot,
  type Venue,
} from '@tvb/schema';

export function active<T extends { archived: boolean }>(items: readonly T[]): T[] {
  return items.filter((item) => !item.archived);
}

const byOrderThenName = <T extends { order: number }>(name: (item: T) => string) => (a: T, b: T): number =>
  a.order - b.order || name(a).localeCompare(name(b), 'de');

const isDefined = <T>(value: T | undefined): value is T => value !== undefined;

/** Age offset of the older birth year relative to the season start year. */
const YOUTH_OFFSETS: Partial<Record<AgeClass, number>> = {
  A: 18,
  B: 16,
  C: 14,
  D: 12,
  E: 10,
  F: 8,
  'pre-group': 6,
  kiga: 4,
};

export const YOUTH_AGE_CLASSES: { ageClass: AgeClass; label: string }[] = [
  { ageClass: 'A', label: 'A-Jugend' },
  { ageClass: 'B', label: 'B-Jugend' },
  { ageClass: 'C', label: 'C-Jugend' },
  { ageClass: 'D', label: 'D-Jugend' },
  { ageClass: 'E', label: 'E-Jugend' },
  { ageClass: 'F', label: 'F-Jugend' },
  { ageClass: 'pre-group', label: 'Handball-Vorgruppe' },
  { ageClass: 'kiga', label: 'KiGa-Liga' },
];

export function birthYears(season: string, ageClass: AgeClass): [number, number] | null {
  const offset = YOUTH_OFFSETS[ageClass];
  if (offset === undefined) return null;
  const start = Number(season.slice(0, 4));
  return [start - offset, start - offset + 1];
}

export function currentSeason(store: ContentStore): string | undefined {
  return active(store.teams)
    .map((team) => team.season)
    .sort()
    .at(-1);
}

export interface ResolvedRole {
  role: Entry<Role>;
  people: Entry<Person>[];
}

export function resolveRole(store: ContentStore, role: Entry<Role>): ResolvedRole {
  const people = role.people
    .map((id) => store.people.find((person) => person.id === id))
    .filter(isDefined)
    .filter((person) => !person.archived);
  return { role, people };
}

export function boardRoles(store: ContentStore): ResolvedRole[] {
  return active(store.roles)
    .filter((role) => role.kind === 'board')
    .sort(byOrderThenName((role) => role.title))
    .map((role) => resolveRole(store, role));
}

const KIND_ORDER: Record<RoleKind, number> = { board: 0, function: 1, department: 2, trainer: 3 };

export function contactDirectory(store: ContentStore): ResolvedRole[] {
  return active(store.roles)
    .filter((role) => role.mailAlias !== undefined)
    .sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || byOrderThenName<Entry<Role>>((role) => role.title)(a, b))
    .map((role) => resolveRole(store, role));
}

export interface TrainingRow {
  ownerKind: 'team' | 'department';
  ownerId: string;
  ownerName: string;
  slot: TrainingSlot;
  venue: Entry<Venue> | undefined;
}

export function trainingTimes(store: ContentStore): TrainingRow[] {
  const venueOf = (id: string) => store.venues.find((venue) => venue.id === id);
  const rows: TrainingRow[] = [
    ...active(store.teams).flatMap((team) =>
      team.trainingSlots.map((slot) => ({ ownerKind: 'team' as const, ownerId: team.id, ownerName: team.name, slot, venue: venueOf(slot.venue) })),
    ),
    ...active(store.departments).flatMap((department) =>
      department.trainingSlots.map((slot) => ({
        ownerKind: 'department' as const,
        ownerId: department.id,
        ownerName: department.name,
        slot,
        venue: venueOf(slot.venue),
      })),
    ),
  ];
  return rows.sort(
    (a, b) =>
      WEEKDAYS.indexOf(a.slot.weekday) - WEEKDAYS.indexOf(b.slot.weekday) ||
      a.slot.start.localeCompare(b.slot.start) ||
      a.ownerName.localeCompare(b.ownerName, 'de'),
  );
}

export interface CoachRow {
  team: Entry<Team>;
  coaches: ResolvedRole[];
}

export function coachOverview(store: ContentStore): CoachRow[] {
  return teamGroups(store)
    .flatMap((group) => group.teams)
    .map((team) => ({
      team,
      coaches: team.coaches
        .map((id) => store.roles.find((role) => role.id === id))
        .filter(isDefined)
        .filter((role) => !role.archived)
        .map((role) => resolveRole(store, role)),
    }));
}

export interface TeamGroup {
  key: string;
  label: string;
  teams: Entry<Team>[];
}

const GROUPS: { key: string; label: string; matches: (team: Team) => boolean }[] = [
  { key: 'women', label: 'Damen', matches: (t) => t.ageClass === 'senior' && t.gender === 'female' },
  { key: 'men', label: 'Herren', matches: (t) => t.ageClass === 'senior' && t.gender === 'male' },
  { key: 'senior-mixed', label: 'Weitere Mannschaften', matches: (t) => t.ageClass === 'senior' && t.gender === 'mixed' },
  { key: 'girls', label: 'Weibliche Jugend', matches: (t) => t.ageClass !== 'senior' && t.gender === 'female' },
  { key: 'boys', label: 'Männliche Jugend', matches: (t) => t.ageClass !== 'senior' && t.gender === 'male' },
  { key: 'mixed-youth', label: 'Gemischte Jugend', matches: (t) => t.ageClass !== 'senior' && t.gender === 'mixed' },
];

export function teamGroups(store: ContentStore): TeamGroup[] {
  const teams = active(store.teams);
  return GROUPS.map((group) => ({
    key: group.key,
    label: group.label,
    teams: teams.filter(group.matches).sort(byOrderThenName((team) => team.name)),
  })).filter((group) => group.teams.length > 0);
}

export function currentEvent(store: ContentStore, series: string): Entry<ClubEvent> | undefined {
  return active(store.events)
    .filter((event) => event.series === series)
    .sort((a, b) => b.start.localeCompare(a.start))[0];
}

export function latestNews(store: ContentStore, limit = Number.POSITIVE_INFINITY): MarkdownEntry<News>[] {
  return active(store.news)
    .sort((a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title, 'de'))
    .slice(0, limit);
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run site/tests/views.test.ts && npm run -s typecheck && npm run -s lint`
Expected: 10 tests PASS; type-check and lint exit 0.

- [ ] **Step 5: Commit**

```bash
git add site/src/lib/views.ts site/tests/views.test.ts
git commit -m "feat(site): generate board, contacts, training times and team views"
```

---

### Task 9: Team, department and training pages

**Files:**
- Create: `site/src/components/TrainingTable.astro`, `site/src/components/PeopleList.astro`
- Create: `site/src/pages/mannschaften/index.astro`, `site/src/pages/mannschaften/[id].astro`, `site/src/pages/abteilungen/index.astro`, `site/src/pages/abteilungen/[id].astro`, `site/src/pages/trainingszeiten.astro`, `site/src/pages/trainer.astro`, `site/src/pages/jugend/altersklassen.astro`
- Modify: `site/e2e/pages.spec.ts` (append rows to `routes`, add tests)

**Interfaces:**
- Consumes: `getStore`, `active`, `teamGroups`, `trainingTimes`, `coachOverview`, `birthYears`, `currentSeason`, `YOUTH_AGE_CLASSES`, `resolveRole`, `WEEKDAY_LABELS`, `mediaUrl`, `mailAddress`, `Markdown`, `Base`.
- Produces: `TrainingTable` props `{ rows: { weekday: Weekday; start: string; end: string; venueName: string; owner?: { name: string; href: string } }[] }`; `PeopleList` props `{ roles: ResolvedRole[] }` (renders names or "noch offen").

- [ ] **Step 1: Write the failing E2E tests**

In `site/e2e/pages.spec.ts`, append to the `routes` array:

```ts
  ['/mannschaften/', 'Mannschaften'],
  ['/mannschaften/damen-1/', '1. Damen'],
  ['/mannschaften/kiga/', 'KiGa-Liga'],
  ['/abteilungen/', 'Abteilungen'],
  ['/abteilungen/tischtennis/', 'Tischtennis'],
  ['/trainingszeiten/', 'Trainingszeiten'],
  ['/trainer/', 'Trainerinnen und Trainer'],
  ['/jugend/altersklassen/', 'Altersklassen'],
```

Append these tests at the end of the file:

```ts
test('Mannschaftsseite zeigt Liga, Trainer und Trainingszeiten', async ({ page }) => {
  await page.goto('/mannschaften/damen-1/');
  await expect(page.getByText('Regionalliga')).toBeVisible();
  await expect(page.getByText('Max Mustermann')).toBeVisible();
  await expect(page.getByRole('row', { name: /Dienstag.*20:30.*22:00.*Sporthalle Beispiel/ })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Tabelle und Spielplan auf nuLiga' })).toHaveAttribute('href', 'https://hnr-handball.liga.nu/');
});

test('Jugendmannschaft zeigt Jahrgänge, offene Trainerstelle und kein Spielbetrieb', async ({ page }) => {
  await page.goto('/mannschaften/wd-jugend/');
  await expect(page.getByText('Jahrgänge 2013 und 2014')).toBeVisible();
  await expect(page.getByText('noch offen')).toBeVisible();
  await page.goto('/mannschaften/kiga/');
  await expect(page.getByText('Kein Spielbetrieb')).toBeVisible();
});

test('Trainingszeiten fassen Mannschaften und Abteilungen zusammen', async ({ page }) => {
  await page.goto('/trainingszeiten/');
  const rows = page.getByRole('row');
  await expect(rows.nth(1)).toContainText('Montag');
  await expect(rows.nth(1)).toContainText('Tischtennis');
});

test('Abteilung zeigt Aufnahmestopp und Leitung', async ({ page }) => {
  await page.goto('/abteilungen/tischtennis/');
  await expect(page.getByText('Die Gruppe ist voll. Bitte vorher Kontakt aufnehmen.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'tischtennis@tvbiefang1912.de' })).toBeVisible();
});

test('Altersklassen zeigen die Jahrgänge der aktuellen Saison', async ({ page }) => {
  await page.goto('/jugend/altersklassen/');
  await expect(page.getByRole('row', { name: /D-Jugend.*2013.*2014/ })).toBeVisible();
});
```

- [ ] **Step 2: Run E2E to verify it fails**

Run: `npm run e2e`
Expected: FAIL — the new routes return 404.

- [ ] **Step 3: Write the components**

`site/src/components/TrainingTable.astro`:

```astro
---
import type { Weekday } from '@tvb/schema';
import { WEEKDAY_LABELS } from '../lib/site.ts';

interface Props {
  rows: { weekday: Weekday; start: string; end: string; venueName: string; owner?: { name: string; href: string } }[];
}

const { rows } = Astro.props;
const showOwner = rows.some((row) => row.owner !== undefined);
---

{
  rows.length === 0 ? (
    <p>Keine Trainingszeiten eingetragen.</p>
  ) : (
    <table>
      <thead>
        <tr>
          <th scope="col">Tag</th>
          <th scope="col">Zeit</th>
          {showOwner && <th scope="col">Gruppe</th>}
          <th scope="col">Ort</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr>
            <td>{WEEKDAY_LABELS[row.weekday]}</td>
            <td>
              {row.start}–{row.end} Uhr
            </td>
            {showOwner && <td>{row.owner && <a href={row.owner.href}>{row.owner.name}</a>}</td>}
            <td>{row.venueName}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
```

`site/src/components/PeopleList.astro`:

```astro
---
import type { ResolvedRole } from '../lib/views.ts';

interface Props {
  roles: ResolvedRole[];
}

const names = Astro.props.roles.flatMap((resolved) => resolved.people.map((person) => person.name));
---

{names.length === 0 ? <span>noch offen</span> : <span>{names.join(', ')}</span>}
```

- [ ] **Step 4: Write the team pages**

`site/src/pages/mannschaften/index.astro`:

```astro
---
import Base from '../../layouts/Base.astro';
import { getStore } from '../../lib/content.ts';
import { teamGroups } from '../../lib/views.ts';

const groups = teamGroups(await getStore());
---

<Base title="Mannschaften">
  <h1>Mannschaften</h1>
  {
    groups.map((group) => (
      <section>
        <h2>{group.label}</h2>
        <ul>
          {group.teams.map((team) => (
            <li>
              <a href={`/mannschaften/${team.id}/`}>{team.name}</a>
              {team.league && <span> – {team.league}</span>}
            </li>
          ))}
        </ul>
      </section>
    ))
  }
</Base>
```

`site/src/pages/mannschaften/[id].astro`:

```astro
---
import type { GetStaticPaths, InferGetStaticPropsType } from 'astro';
import PeopleList from '../../components/PeopleList.astro';
import TrainingTable from '../../components/TrainingTable.astro';
import Base from '../../layouts/Base.astro';
import { getStore } from '../../lib/content.ts';
import { mailAddress, mediaUrl } from '../../lib/site.ts';
import { active, birthYears, resolveRole } from '../../lib/views.ts';

export const getStaticPaths = (async () => {
  const store = await getStore();
  return active(store.teams).map((team) => {
    const coaches = team.coaches.flatMap((id) => {
      const role = store.roles.find((candidate) => candidate.id === id);
      return role && !role.archived ? [resolveRole(store, role)] : [];
    });
    const rows = team.trainingSlots.map((slot) => ({
      ...slot,
      venueName: store.venues.find((venue) => venue.id === slot.venue)?.name ?? slot.venue,
    }));
    return { params: { id: team.id }, props: { team, coaches, rows } };
  });
}) satisfies GetStaticPaths;

type Props = InferGetStaticPropsType<typeof getStaticPaths>;
const { team, coaches, rows } = Astro.props;
const years = birthYears(team.season, team.ageClass);
const contact = coaches.find((coach) => coach.role.mailAlias !== undefined)?.role.mailAlias;
const matchModeText = { league: team.league, tournaments: 'Nur Turniere', none: 'Kein Spielbetrieb' }[team.matchMode];
---

<Base title={team.name}>
  <h1>{team.name}</h1>
  {
    team.photo && (
      <figure>
        <img src={mediaUrl(team.photo.file)} alt={team.photo.alt} />
        {team.photo.caption && <figcaption>{team.photo.caption}</figcaption>}
      </figure>
    )
  }
  <dl>
    <dt>Saison</dt>
    <dd>{team.season}</dd>
    <dt>Spielbetrieb</dt>
    <dd>{matchModeText}{team.group && `, ${team.group}`}</dd>
    {
      years && (
        <>
          <dt>Jahrgänge</dt>
          <dd>Jahrgänge {years[0]} und {years[1]}</dd>
        </>
      )
    }
    <dt>Training geleitet von</dt>
    <dd><PeopleList roles={coaches} /></dd>
    {
      contact && (
        <>
          <dt>Kontakt</dt>
          <dd><a href={`mailto:${mailAddress(contact)}`}>{mailAddress(contact)}</a></dd>
        </>
      )
    }
  </dl>
  <h2>Trainingszeiten</h2>
  <TrainingTable rows={rows} />
  {team.nuligaUrl && <p><a href={team.nuligaUrl}>Tabelle und Spielplan auf nuLiga</a></p>}
</Base>
```

- [ ] **Step 5: Write the department pages**

`site/src/pages/abteilungen/index.astro`:

```astro
---
import Base from '../../layouts/Base.astro';
import { getStore } from '../../lib/content.ts';
import { active } from '../../lib/views.ts';

const departments = active((await getStore()).departments).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name, 'de'));
---

<Base title="Abteilungen">
  <h1>Abteilungen</h1>
  <ul>
    {departments.map((department) => <li><a href={`/abteilungen/${department.id}/`}>{department.name}</a></li>)}
  </ul>
</Base>
```

`site/src/pages/abteilungen/[id].astro`:

```astro
---
import type { GetStaticPaths, InferGetStaticPropsType } from 'astro';
import Markdown from '../../components/Markdown.astro';
import PeopleList from '../../components/PeopleList.astro';
import TrainingTable from '../../components/TrainingTable.astro';
import Base from '../../layouts/Base.astro';
import { getStore } from '../../lib/content.ts';
import { mailAddress } from '../../lib/site.ts';
import { active, resolveRole } from '../../lib/views.ts';

export const getStaticPaths = (async () => {
  const store = await getStore();
  return active(store.departments).map((department) => {
    const leaderRole = store.roles.find((role) => role.id === department.leader && !role.archived);
    const leader = leaderRole ? resolveRole(store, leaderRole) : undefined;
    const rows = department.trainingSlots.map((slot) => ({
      ...slot,
      venueName: store.venues.find((venue) => venue.id === slot.venue)?.name ?? slot.venue,
    }));
    return { params: { id: department.id }, props: { department, leader, rows } };
  });
}) satisfies GetStaticPaths;

type Props = InferGetStaticPropsType<typeof getStaticPaths>;
const { department, leader, rows } = Astro.props;
---

<Base title={department.name}>
  <h1>{department.name}</h1>
  <Markdown text={department.description} />
  {department.intake === 'full' && <p><strong>Die Gruppe ist voll. Bitte vorher Kontakt aufnehmen.</strong></p>}
  {
    leader && (
      <p>
        {leader.role.title}: <PeopleList roles={[leader]} />
        {leader.role.mailAlias && (
          <>
            {' '}– <a href={`mailto:${mailAddress(leader.role.mailAlias)}`}>{mailAddress(leader.role.mailAlias)}</a>
          </>
        )}
      </p>
    )
  }
  <h2>Trainingszeiten</h2>
  <TrainingTable rows={rows} />
</Base>
```

- [ ] **Step 6: Write the overview pages**

`site/src/pages/trainingszeiten.astro`:

```astro
---
import TrainingTable from '../components/TrainingTable.astro';
import Base from '../layouts/Base.astro';
import { getStore } from '../lib/content.ts';
import { trainingTimes } from '../lib/views.ts';

const rows = trainingTimes(await getStore()).map((row) => ({
  ...row.slot,
  venueName: row.venue?.name ?? row.slot.venue,
  owner: { name: row.ownerName, href: `/${row.ownerKind === 'team' ? 'mannschaften' : 'abteilungen'}/${row.ownerId}/` },
}));
---

<Base title="Trainingszeiten">
  <h1>Trainingszeiten</h1>
  <TrainingTable rows={rows} />
</Base>
```

`site/src/pages/trainer.astro`:

```astro
---
import PeopleList from '../components/PeopleList.astro';
import Base from '../layouts/Base.astro';
import { getStore } from '../lib/content.ts';
import { coachOverview } from '../lib/views.ts';

const rows = coachOverview(await getStore());
---

<Base title="Trainerinnen und Trainer">
  <h1>Trainerinnen und Trainer</h1>
  <table>
    <thead>
      <tr><th scope="col">Mannschaft</th><th scope="col">Training geleitet von</th></tr>
    </thead>
    <tbody>
      {
        rows.map((row) => (
          <tr>
            <td><a href={`/mannschaften/${row.team.id}/`}>{row.team.name}</a></td>
            <td><PeopleList roles={row.coaches} /></td>
          </tr>
        ))
      }
    </tbody>
  </table>
</Base>
```

`site/src/pages/jugend/altersklassen.astro`:

```astro
---
import Base from '../../layouts/Base.astro';
import { getStore } from '../../lib/content.ts';
import { YOUTH_AGE_CLASSES, birthYears, currentSeason } from '../../lib/views.ts';

const season = currentSeason(await getStore());
---

<Base title="Altersklassen">
  <h1>Altersklassen</h1>
  {
    season === undefined ? (
      <p>Noch keine Saison eingetragen.</p>
    ) : (
      <table>
        <caption>Saison {season}</caption>
        <thead>
          <tr><th scope="col">Altersklasse</th><th scope="col">Jahrgänge</th></tr>
        </thead>
        <tbody>
          {YOUTH_AGE_CLASSES.map(({ ageClass, label }) => {
            const years = birthYears(season, ageClass);
            return (
              <tr>
                <td>{label}</td>
                <td>{years && `${years[0]} und ${years[1]}`}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    )
  }
</Base>
```

- [ ] **Step 7: Run E2E and checks to verify they pass**

Run: `npm run e2e && npm run -s typecheck && npm run -s lint`
Expected: all E2E tests PASS (13 route checks plus 7 behavior tests); type-check and lint exit 0.

- [ ] **Step 8: Commit**

```bash
git add site/src/components site/src/pages/mannschaften site/src/pages/abteilungen site/src/pages/trainingszeiten.astro site/src/pages/trainer.astro site/src/pages/jugend site/e2e/pages.spec.ts
git commit -m "feat(site): add team, department, training and age class pages"
```

---

### Task 10: Club pages: board, fees, contacts, venues, downloads, sponsors

**Files:**
- Create: `site/src/pages/verein/vorstand.astro`, `site/src/pages/verein/beitraege.astro`, `site/src/pages/kontakt.astro`, `site/src/pages/hallen.astro`, `site/src/pages/downloads.astro`, `site/src/pages/sponsoren.astro`
- Modify: `site/e2e/pages.spec.ts`

**Interfaces:**
- Consumes: `boardRoles`, `contactDirectory`, `active`, `PeopleList`, `Markdown`, `mailAddress`, `mediaUrl`, `formatEuro`.

- [ ] **Step 1: Write the failing E2E tests**

Append to `routes`:

```ts
  ['/verein/vorstand/', 'Vorstand'],
  ['/verein/beitraege/', 'Beiträge'],
  ['/kontakt/', 'Kontakt'],
  ['/hallen/', 'Hallen und Orte'],
  ['/downloads/', 'Downloads'],
  ['/sponsoren/', 'Sponsoren'],
```

Append tests:

```ts
test('Vorstand zeigt Ämter, Personen und Amtszeit', async ({ page }) => {
  await page.goto('/verein/vorstand/');
  await expect(page.getByRole('row', { name: /1\. Vorsitzende.*Erika Mustermann.*2027/ })).toBeVisible();
});

test('Kontakt listet nur Rollen-Mailadressen', async ({ page }) => {
  await page.goto('/kontakt/');
  await expect(page.getByRole('link', { name: 'kummerkasten@tvbiefang1912.de' })).toHaveAttribute('href', 'mailto:kummerkasten@tvbiefang1912.de');
  await expect(page.getByRole('link', { name: 'jugend@tvbiefang1912.de' })).toBeVisible();
});

test('Beiträge werden als Euro-Beträge je Zeitraum gezeigt', async ({ page }) => {
  await page.goto('/verein/beitraege/');
  await expect(page.getByRole('row', { name: /Erwachsene.*45,00\s€.*Quartal/ })).toBeVisible();
});

test('Downloads verlinken die Dateien aus media', async ({ page, request }) => {
  await page.goto('/downloads/');
  const link = page.getByRole('link', { name: 'Eintrittserklärung (2026)' });
  await expect(link).toHaveAttribute('href', '/media/eintrittserklaerung.pdf');
  expect((await request.get('/media/eintrittserklaerung.pdf')).status()).toBe(200);
});

test('Sponsoren zeigen Logo mit Namen als Alternativtext', async ({ page }) => {
  await page.goto('/sponsoren/');
  await expect(page.getByRole('img', { name: 'Beispiel GmbH' })).toBeVisible();
});
```

- [ ] **Step 2: Run E2E to verify it fails**

Run: `npm run e2e`
Expected: FAIL — the new routes return 404.

- [ ] **Step 3: Write the pages**

`site/src/pages/verein/vorstand.astro`:

```astro
---
import PeopleList from '../../components/PeopleList.astro';
import Base from '../../layouts/Base.astro';
import { getStore } from '../../lib/content.ts';
import { mailAddress } from '../../lib/site.ts';
import { boardRoles } from '../../lib/views.ts';

const roles = boardRoles(await getStore());
---

<Base title="Vorstand">
  <h1>Vorstand</h1>
  <table>
    <thead>
      <tr><th scope="col">Amt</th><th scope="col">Name</th><th scope="col">Gewählt bis</th><th scope="col">Kontakt</th></tr>
    </thead>
    <tbody>
      {
        roles.map((resolved) => (
          <tr>
            <td>{resolved.role.title}</td>
            <td><PeopleList roles={[resolved]} /></td>
            <td>{resolved.role.termEnd ?? ''}</td>
            <td>
              {resolved.role.mailAlias && (
                <a href={`mailto:${mailAddress(resolved.role.mailAlias)}`}>{mailAddress(resolved.role.mailAlias)}</a>
              )}
            </td>
          </tr>
        ))
      }
    </tbody>
  </table>
</Base>
```

`site/src/pages/verein/beitraege.astro`:

```astro
---
import Markdown from '../../components/Markdown.astro';
import Base from '../../layouts/Base.astro';
import { getStore } from '../../lib/content.ts';
import { formatEuro } from '../../lib/site.ts';
import { active } from '../../lib/views.ts';

const PERIOD_LABELS = { month: 'pro Monat', quarter: 'pro Quartal', year: 'pro Jahr', once: 'einmalig' } as const;
const tables = active((await getStore()).fees).sort((a, b) => a.order - b.order);
---

<Base title="Beiträge">
  <h1>Beiträge</h1>
  {
    tables.map((table) => (
      <section>
        <h2>{table.title}</h2>
        <table>
          <thead>
            <tr><th scope="col">Gruppe</th><th scope="col">Betrag</th><th scope="col">Zeitraum</th></tr>
          </thead>
          <tbody>
            {table.rows.map((row) => (
              <tr>
                <td>{row.category}</td>
                <td>{formatEuro(row.amountEur)}</td>
                <td>{PERIOD_LABELS[row.period]}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {table.notes && <Markdown text={table.notes} />}
      </section>
    ))
  }
</Base>
```

`site/src/pages/kontakt.astro`:

```astro
---
import PeopleList from '../components/PeopleList.astro';
import Base from '../layouts/Base.astro';
import { getStore } from '../lib/content.ts';
import { mailAddress } from '../lib/site.ts';
import { contactDirectory } from '../lib/views.ts';

const contacts = contactDirectory(await getStore());
---

<Base title="Kontakt">
  <h1>Kontakt</h1>
  <table>
    <thead>
      <tr><th scope="col">Thema</th><th scope="col">Ansprechperson</th><th scope="col">E-Mail</th></tr>
    </thead>
    <tbody>
      {
        contacts.map((resolved) => (
          <tr>
            <td>{resolved.role.title}</td>
            <td><PeopleList roles={[resolved]} /></td>
            <td>
              {resolved.role.mailAlias && (
                <a href={`mailto:${mailAddress(resolved.role.mailAlias)}`}>{mailAddress(resolved.role.mailAlias)}</a>
              )}
            </td>
          </tr>
        ))
      }
    </tbody>
  </table>
</Base>
```

`site/src/pages/hallen.astro`:

```astro
---
import Markdown from '../components/Markdown.astro';
import Base from '../layouts/Base.astro';
import { getStore } from '../lib/content.ts';
import { active } from '../lib/views.ts';

const KIND_LABELS = { hall: 'Halle', field: 'Sportplatz', clubhouse: 'Vereinsheim' } as const;
const venues = active((await getStore()).venues).sort((a, b) => a.name.localeCompare(b.name, 'de'));
---

<Base title="Hallen und Orte">
  <h1>Hallen und Orte</h1>
  {
    venues.map((venue) => (
      <section>
        <h2>{venue.name}</h2>
        <p>
          {KIND_LABELS[venue.kind]} · {venue.street}, {venue.postalCode} {venue.city}
        </p>
        {venue.directions && <Markdown text={venue.directions} />}
        {venue.parking && <p>Parken: {venue.parking}</p>}
        {venue.notes && <p>{venue.notes}</p>}
      </section>
    ))
  }
</Base>
```

`site/src/pages/downloads.astro`:

```astro
---
import Base from '../layouts/Base.astro';
import { getStore } from '../lib/content.ts';
import { mediaUrl } from '../lib/site.ts';
import { active } from '../lib/views.ts';

const documents = active((await getStore()).documents);
const groups = [...new Set(documents.map((d) => d.group))].sort((a, b) => a.localeCompare(b, 'de'));
---

<Base title="Downloads">
  <h1>Downloads</h1>
  {
    groups.map((group) => (
      <section>
        <h2>{group}</h2>
        <ul>
          {documents
            .filter((d) => d.group === group)
            .sort((a, b) => a.title.localeCompare(b.title, 'de'))
            .map((d) => (
              <li>
                <a href={mediaUrl(d.file)}>{d.year ? `${d.title} (${d.year})` : d.title}</a>
              </li>
            ))}
        </ul>
      </section>
    ))
  }
</Base>
```

`site/src/pages/sponsoren.astro`:

```astro
---
import Base from '../layouts/Base.astro';
import { getStore } from '../lib/content.ts';
import { mediaUrl } from '../lib/site.ts';
import { active } from '../lib/views.ts';

const LEVEL_ORDER = { main: 0, partner: 1, supporter: 2 } as const;
const sponsors = active((await getStore()).sponsors).sort(
  (a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level] || a.order - b.order || a.name.localeCompare(b.name, 'de'),
);
---

<Base title="Sponsoren">
  <h1>Sponsoren</h1>
  <ul>
    {
      sponsors.map((sponsor) => (
        <li>
          {sponsor.url ? (
            <a href={sponsor.url}>
              <img src={mediaUrl(sponsor.logo)} alt={sponsor.name} width="200" />
            </a>
          ) : (
            <img src={mediaUrl(sponsor.logo)} alt={sponsor.name} width="200" />
          )}
        </li>
      ))
    }
  </ul>
</Base>
```

- [ ] **Step 4: Run E2E and checks to verify they pass**

Run: `npm run e2e && npm run -s typecheck && npm run -s lint`
Expected: all E2E tests PASS; type-check and lint exit 0.

- [ ] **Step 5: Commit**

```bash
git add site/src/pages/verein site/src/pages/kontakt.astro site/src/pages/hallen.astro site/src/pages/downloads.astro site/src/pages/sponsoren.astro site/e2e/pages.spec.ts
git commit -m "feat(site): add board, fees, contact, venue, download and sponsor pages"
```

---

### Task 11: News, events, youth tournament and home teasers

**Files:**
- Create: `site/src/components/EventDetail.astro`
- Create: `site/src/pages/aktuelles/index.astro`, `site/src/pages/aktuelles/[id].astro`, `site/src/pages/termine/[id].astro`, `site/src/pages/jugendturnier.astro`
- Modify: `site/src/pages/index.astro` (replace completely), `site/e2e/pages.spec.ts`

**Interfaces:**
- Consumes: `latestNews`, `currentEvent`, `active`, `formatDate`, `formatEuro`, `mediaUrl`, `Markdown`.
- Produces: `EventDetail` props `{ event: Entry<ClubEvent>; venue: Entry<Venue> | undefined; documents: Entry<ContentDocument>[]; sponsors: Entry<Sponsor>[] }` (renders the level-1 heading itself).

- [ ] **Step 1: Write the failing E2E tests**

Append to `routes`:

```ts
  ['/aktuelles/', 'Aktuelles'],
  ['/aktuelles/2026-11-01-saisonstart/', 'Saisonstart der 1. Damen'],
  ['/termine/jugendturnier-2026/', 'Jugendturnier 2026'],
  ['/jugendturnier/', 'Jugendturnier 2026'],
```

Append tests:

```ts
test('Startseite zeigt die neueste Nachricht und das aktuelle Turnier', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Saisonstart der 1. Damen' })).toHaveAttribute('href', '/aktuelles/2026-11-01-saisonstart/');
  await expect(page.getByRole('link', { name: 'Jugendturnier 2026' })).toHaveAttribute('href', '/jugendturnier/');
});

test('Nachricht zeigt Datum und verlinkt die Mannschaft', async ({ page }) => {
  await page.goto('/aktuelles/2026-11-01-saisonstart/');
  await expect(page.getByText('01.11.2026')).toBeVisible();
  await expect(page.getByRole('link', { name: '1. Damen' }).last()).toHaveAttribute('href', '/mannschaften/damen-1/');
});

test('Turnierseite zeigt Termine, Startgeld, Zeitplan, Teilnehmer und Helferliste', async ({ page }) => {
  await page.goto('/jugendturnier/');
  await expect(page.getByText('11.07.2026 bis 12.07.2026')).toBeVisible();
  // Intl puts a non-breaking space before "€", hence \s.
  await expect(page.getByText(/Startgeld je Mannschaft: 25,00\s€/)).toBeVisible();
  await expect(page.getByRole('row', { name: /11\.07\.2026.*09:00.*E-Jugend/ })).toBeVisible();
  await expect(page.getByText('Beispielverein A')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Zur Helferliste' })).toHaveAttribute('href', 'https://example.org/helferliste');
  await expect(page.getByRole('link', { name: 'Turnierregeln' })).toHaveAttribute('href', '/media/turnierregeln.pdf');
});
```

- [ ] **Step 2: Run E2E to verify it fails**

Run: `npm run e2e`
Expected: FAIL — the new routes return 404 and the home page has no teaser links.

- [ ] **Step 3: Write `site/src/components/EventDetail.astro`**

```astro
---
import type { ClubEvent, ContentDocument, Entry, Sponsor, Venue } from '@tvb/schema';
import { formatDate, formatEuro, mediaUrl } from '../lib/site.ts';
import Markdown from './Markdown.astro';

interface Props {
  event: Entry<ClubEvent>;
  venue: Entry<Venue> | undefined;
  documents: Entry<ContentDocument>[];
  sponsors: Entry<Sponsor>[];
}

const { event, venue, documents, sponsors } = Astro.props;
const dates = event.start === event.end ? formatDate(event.start) : `${formatDate(event.start)} bis ${formatDate(event.end)}`;
---

<article>
  <h1>{event.title}</h1>
  <p>{dates}{venue && `, ${venue.name}, ${venue.street}, ${venue.postalCode} ${venue.city}`}</p>
  {event.description && <Markdown text={event.description} />}
  {
    event.ageClasses.length > 0 && (
      <>
        <h2>Altersklassen</h2>
        <ul>{event.ageClasses.map((ageClass) => <li>{ageClass}</li>)}</ul>
      </>
    )
  }
  {
    (event.fees.length > 0 || event.deadlines.length > 0) && (
      <>
        <h2>Kosten und Fristen</h2>
        <ul>
          {event.fees.map((fee) => <li>{fee.label}: {formatEuro(fee.amountEur)}</li>)}
          {event.deadlines.map((deadline) => <li>{deadline.label}: {formatDate(deadline.date)}</li>)}
        </ul>
      </>
    )
  }
  {
    event.schedule.length > 0 && (
      <>
        <h2>Zeitplan</h2>
        <table>
          <thead>
            <tr><th scope="col">Datum</th><th scope="col">Uhrzeit</th><th scope="col">Programm</th></tr>
          </thead>
          <tbody>
            {event.schedule.map((item) => (
              <tr>
                <td>{formatDate(item.date)}</td>
                <td>{item.time} Uhr</td>
                <td>{item.label}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </>
    )
  }
  {
    event.participants.length > 0 && (
      <>
        <h2>Teilnehmer</h2>
        {event.participants.map((group) => (
          <section>
            <h3>{group.group}</h3>
            <ol>{group.clubs.map((club) => <li>{club}</li>)}</ol>
          </section>
        ))}
      </>
    )
  }
  {
    documents.length > 0 && (
      <>
        <h2>Unterlagen</h2>
        <ul>{documents.map((d) => <li><a href={mediaUrl(d.file)}>{d.title}</a></li>)}</ul>
      </>
    )
  }
  {event.helperSignupUrl && <p><a href={event.helperSignupUrl}>Zur Helferliste</a></p>}
  {event.liveTickerUrl && <p><a href={event.liveTickerUrl}>Zum Liveticker</a></p>}
  {
    sponsors.length > 0 && (
      <>
        <h2>Partner</h2>
        <ul>
          {sponsors.map((s) => (
            <li>
              <img src={mediaUrl(s.logo)} alt={s.name} width="160" />
            </li>
          ))}
        </ul>
      </>
    )
  }
</article>
```

- [ ] **Step 4: Write the news and event pages**

`site/src/pages/aktuelles/index.astro`:

```astro
---
import Base from '../../layouts/Base.astro';
import { getStore } from '../../lib/content.ts';
import { formatDate } from '../../lib/site.ts';
import { latestNews } from '../../lib/views.ts';

const news = latestNews(await getStore());
---

<Base title="Aktuelles">
  <h1>Aktuelles</h1>
  <ul>
    {
      news.map((item) => (
        <li>
          <time datetime={item.date}>{formatDate(item.date)}</time> – <a href={`/aktuelles/${item.id}/`}>{item.title}</a>
        </li>
      ))
    }
  </ul>
</Base>
```

`site/src/pages/aktuelles/[id].astro`:

```astro
---
import type { GetStaticPaths, InferGetStaticPropsType } from 'astro';
import Markdown from '../../components/Markdown.astro';
import Base from '../../layouts/Base.astro';
import { getStore } from '../../lib/content.ts';
import { formatDate, mediaUrl } from '../../lib/site.ts';
import { active } from '../../lib/views.ts';

export const getStaticPaths = (async () => {
  const store = await getStore();
  return active(store.news).map((item) => ({
    params: { id: item.id },
    props: {
      item,
      teams: active(store.teams).filter((team) => item.teams.includes(team.id)),
      departments: active(store.departments).filter((department) => item.departments.includes(department.id)),
    },
  }));
}) satisfies GetStaticPaths;

type Props = InferGetStaticPropsType<typeof getStaticPaths>;
const { item, teams, departments } = Astro.props;
---

<Base title={item.title}>
  <article>
    <h1>{item.title}</h1>
    <p><time datetime={item.date}>{formatDate(item.date)}</time></p>
    {
      item.image && (
        <figure>
          <img src={mediaUrl(item.image.file)} alt={item.image.alt} />
          {item.image.caption && <figcaption>{item.image.caption}</figcaption>}
        </figure>
      )
    }
    <Markdown text={item.body} />
    {
      (teams.length > 0 || departments.length > 0) && (
        <p>
          Mehr zu:{' '}
          {teams.map((team) => <a href={`/mannschaften/${team.id}/`}>{team.name}</a>)}
          {departments.map((department) => <a href={`/abteilungen/${department.id}/`}>{department.name}</a>)}
        </p>
      )
    }
  </article>
</Base>
```

`site/src/pages/termine/[id].astro`:

```astro
---
import type { GetStaticPaths, InferGetStaticPropsType } from 'astro';
import EventDetail from '../../components/EventDetail.astro';
import Base from '../../layouts/Base.astro';
import { getStore } from '../../lib/content.ts';
import { active } from '../../lib/views.ts';

export const getStaticPaths = (async () => {
  const store = await getStore();
  return active(store.events).map((event) => ({
    params: { id: event.id },
    props: {
      event,
      venue: store.venues.find((venue) => venue.id === event.venue),
      documents: active(store.documents).filter((d) => event.documents.includes(d.id)),
      sponsors: active(store.sponsors).filter((s) => event.sponsors.includes(s.id)),
    },
  }));
}) satisfies GetStaticPaths;

type Props = InferGetStaticPropsType<typeof getStaticPaths>;
const { event, venue, documents, sponsors } = Astro.props;
---

<Base title={event.title}>
  <EventDetail event={event} venue={venue} documents={documents} sponsors={sponsors} />
</Base>
```

`site/src/pages/jugendturnier.astro`:

```astro
---
import EventDetail from '../components/EventDetail.astro';
import Base from '../layouts/Base.astro';
import { getStore } from '../lib/content.ts';
import { active, currentEvent } from '../lib/views.ts';

const store = await getStore();
const event = currentEvent(store, 'jugendturnier');
const venue = event && store.venues.find((v) => v.id === event.venue);
const documents = event ? active(store.documents).filter((d) => event.documents.includes(d.id)) : [];
const sponsors = event ? active(store.sponsors).filter((s) => event.sponsors.includes(s.id)) : [];
---

<Base title={event?.title ?? 'Jugendturnier'}>
  {
    event ? (
      <EventDetail event={event} venue={venue} documents={documents} sponsors={sponsors} />
    ) : (
      <>
        <h1>Jugendturnier</h1>
        <p>Derzeit ist kein Turnier geplant.</p>
      </>
    )
  }
</Base>
```

- [ ] **Step 5: Replace `site/src/pages/index.astro`**

```astro
---
import Base from '../layouts/Base.astro';
import { getStore } from '../lib/content.ts';
import { SITE_NAME, formatDate } from '../lib/site.ts';
import { currentEvent, latestNews } from '../lib/views.ts';

const store = await getStore();
const news = latestNews(store, 3);
const tournament = currentEvent(store, 'jugendturnier');
---

<Base title={SITE_NAME}>
  <h1>{SITE_NAME}</h1>
  <p>Handball und mehr in Oberhausen-Biefang.</p>
  {
    news.length > 0 && (
      <section>
        <h2>Aktuelles</h2>
        <ul>
          {news.map((item) => (
            <li>
              <time datetime={item.date}>{formatDate(item.date)}</time> – <a href={`/aktuelles/${item.id}/`}>{item.title}</a>
            </li>
          ))}
        </ul>
      </section>
    )
  }
  {
    tournament && (
      <section>
        <h2>Jugendturnier</h2>
        <p>
          <a href="/jugendturnier/">{tournament.title}</a>: {formatDate(tournament.start)} bis {formatDate(tournament.end)}
        </p>
      </section>
    )
  }
</Base>
```

- [ ] **Step 6: Run E2E and checks to verify they pass**

Run: `npm run e2e && npm run -s typecheck && npm run -s lint`
Expected: all E2E tests PASS; type-check and lint exit 0.

- [ ] **Step 7: Commit**

```bash
git add site/src/components/EventDetail.astro site/src/pages/aktuelles site/src/pages/termine site/src/pages/jugendturnier.astro site/src/pages/index.astro site/e2e/pages.spec.ts
git commit -m "feat(site): add news, events, youth tournament and home teasers"
```

---

### Task 12: Build failure on invalid content, README and full verification

**Files:**
- Create: `site/tests/build.test.ts`, `README.md`

**Interfaces:**
- Consumes: the whole site build with `CONTENT_DIR`.

- [ ] **Step 1: Write the failing test**

`site/tests/build.test.ts`:

```ts
import { spawnSync } from 'node:child_process';
import { cp, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('site build', () => {
  it('fails with the validation issues when content is invalid', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'tvb-invalid-'));
    await cp('content-template', dir, { recursive: true });
    await writeFile(join(dir, 'news', 'kaputt.md'), '---\ntitle: Kaputt\ndate: 2026-11-01\n---\n[x](http://example.org)\n');
    const run = spawnSync('npm', ['run', 'build', '-w', 'site'], {
      encoding: 'utf8',
      env: { ...process.env, CONTENT_DIR: dir },
    });
    expect(run.status).not.toBe(0);
    expect(`${run.stdout}${run.stderr}`).toContain('news/kaputt.md → body: Link nicht erlaubt: http://example.org');
  }, 180_000);
});
```

- [ ] **Step 2: Run test to verify its result**

Run: `npx vitest run site/tests/build.test.ts`
Expected: PASS if `getStore()` already fails the build (Task 7). If it FAILS, the build swallowed the error: inspect the build output, fix `site/src/lib/content.ts` so the error propagates, and rerun until it passes. Do not weaken the assertion.

- [ ] **Step 3: Write `README.md`**

````markdown
# TV Biefang 1912 – Website

Code of the static website of TV Biefang 1912 e.V.: content schemas, Astro site and (later) the MCP server.
Design and decisions: `docs/superpowers/specs/2026-11-30-website-reboot-design.md`.

## Layout

| Path | Content |
|---|---|
| `schema/` | zod schemas, Markdown subset, content loader, `validate` command |
| `site/` | Astro site; reads content from `CONTENT_DIR` |
| `content-template/` | Fictional sample content in the layout of the `tvb-content` repo, with `AGENTS.md` |
| `docs/` | Specs, plans, runbooks, research |

## Commands

```bash
npm install                         # Node 26 (.nvmrc), npm 12; install scripts need approval
npm test                            # unit tests (schema, site views, build failure)
npm run validate -- <dir>           # validate a content directory (default: content-template)
npm run build                       # build the site from CONTENT_DIR (default: content-template)
npm run e2e                         # Playwright + axe against the built site
npm run lint && npm run typecheck   # also run by the pre-push hook
```

Build against real content: `CONTENT_DIR=../tvb-content npm run build`.
````

- [ ] **Step 4: Run the full verification**

Run each command and check the result:

```bash
npm run -s format:check
npm run -s lint
npm run -s typecheck
npm test
npm run -s validate
npm run e2e
```

Expected: format check, lint and type-check exit 0; all vitest tests PASS; validate prints `OK: 26 Einträge in …/content-template`; all Playwright tests PASS with no axe violations. If `format:check` reports files, run `npm run format`, review the diff and include it in the commit.

- [ ] **Step 5: Commit**

```bash
git add site/tests/build.test.ts README.md
git commit -m "test(site): fail the build on invalid content and document commands"
```

---

## Spec coverage (self-review)

| Spec requirement | Task |
|---|---|
| 4.1 `schema/`, `site/`, `content-template/`, `CONTENT_DIR`, no submodule | 1, 6, 7 |
| 4.1 validator rejects paths outside content folders | 4 |
| 5.1 eleven content types with key fields | 3 |
| 5.2 generated views (board, coaches, age classes, training times, contacts, current tournament) | 8, 9, 10, 11 |
| 5.2 match schedules from nuLiga ICS | out of scope (sub-project 3) |
| 5.3 role mail aliases, https links, upload refs, Markdown subset | 1, 2, 3, 4 |
| 5.4 editorial rules as agent rules | 6 (`AGENTS.md`) |
| 5.5 Impressum, privacy, prevention linked on every page | 5 (required pages), 7 (footer) |
| 8 German validation messages with field path | 1–5 |
| 9 schema unit tests; site E2E + axe | all tasks; 7, 9–11 |
| Build fails on any schema error | 7, 12 |
