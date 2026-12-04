import {
  AREA_ADDRESSES,
  DEFAULT_HOME,
  DEFAULT_NAVIGATION,
  HOME_FILE,
  NAVIGATION_FILE,
  REPEATABLE_SECTION_TYPES,
  clubPagesOutsideDefaultMenu,
  collections,
  defaultNavigation,
  entryAddress,
  homeSchema,
  isScheduled,
  loadContent,
  navigationSchema,
  parseTarget,
  type ContentIssue,
  type ContentSource,
  type Home,
  type NavItem,
  type NavLink,
  type Navigation,
  type Section,
  SourceUnavailableError,
} from '@tvb/schema';
import type { ZodType } from 'zod';
import { readEntry, readRootFile } from './content-files.ts';
import { berlinToday, germanDate } from './dates.ts';

export interface Current<T> {
  value: T;
  /** The file does not exist; `value` is what the site shows without it. */
  isDefault: boolean;
  /** The file exists but is not valid; German description. */
  problem?: string;
}

function problemOf(file: string, error: { issues: { path: PropertyKey[]; message: string }[] }) {
  const issues: ContentIssue[] = error.issues.map((issue) => ({
    file,
    path: issue.path.map(String).join('.'),
    message: issue.message,
  }));
  return issues
    .map((issue) => `- ${issue.path ? `${issue.path}: ` : ''}${issue.message}`)
    .join('\n');
}

async function readValid<T>(
  source: ContentSource,
  file: string,
  schema: ZodType<T>,
): Promise<{ data?: T; problem?: string; exists: boolean }> {
  let raw: unknown;
  try {
    raw = await readRootFile(source, file);
  } catch (error) {
    // An outage is not the file's fault: the tool answers it (`guarded`).
    if (error instanceof SourceUnavailableError) throw error;
    return { exists: true, problem: `${file} ist nicht lesbar: ${(error as Error).message}` };
  }
  if (raw === undefined) return { exists: false };
  const parsed = schema.safeParse(raw);
  return parsed.success
    ? { exists: true, data: parsed.data }
    : { exists: true, problem: problemOf(file, parsed.error) };
}

/** The menu as stored, or the default menu of the site when there is no `navigation.yaml`. */
export async function currentNavigation(source: ContentSource): Promise<Current<Navigation>> {
  const read = await readValid(source, NAVIGATION_FILE, navigationSchema);
  if (read.data) return { value: read.data, isDefault: false };
  const loaded = await loadContent(source);
  const value = loaded.ok ? defaultNavigation(loaded.store) : DEFAULT_NAVIGATION;
  return { value, isDefault: !read.exists, ...(read.problem ? { problem: read.problem } : {}) };
}

/** The home page as stored, or today's home page when there is no `home.yaml`. */
export async function currentHome(source: ContentSource): Promise<Current<Home>> {
  const read = await readValid(source, HOME_FILE, homeSchema);
  if (read.data) return { value: read.data, isDefault: false };
  return {
    value: DEFAULT_HOME,
    isDefault: !read.exists,
    ...(read.problem ? { problem: read.problem } : {}),
  };
}

/** Where a target leads, or what is wrong with it, in German words. */
export async function describeTarget(source: ContentSource, target: string): Promise<string> {
  const parsed = parseTarget(target);
  if (!parsed) return 'FEHLT: ungültiges Ziel';
  if (parsed.kind === 'external') return parsed.url;
  const anchor = parsed.fragment ? `#${parsed.fragment}` : '';
  if (parsed.kind === 'area') return `${AREA_ADDRESSES[parsed.key]}${anchor}`;
  const { label } = collections[parsed.collection];
  const entry = await readEntry(source, parsed.collection, parsed.id);
  if (!entry) return `FEHLT: ${label} "${parsed.id}" gibt es nicht`;
  const address = entryAddress(parsed.collection, parsed.id);
  const where = address === undefined ? '' : `${address}${anchor}`;
  if (entry.data.archived === true) return `${where} (ARCHIVIERT)`;
  const publishAt = entry.data.publishAt;
  if (
    parsed.collection === 'news' &&
    typeof publishAt === 'string' &&
    isScheduled({ publishAt }, berlinToday())
  ) {
    return `${where} (GEPLANT: erst ab ${germanDate(publishAt)} sichtbar, bis dahin zeigt die Website den Punkt nicht)`;
  }
  return where;
}

const quote = (labels: string[]): string => labels.map((label) => `„${label}“`).join(', ');

/** Notes about what the new menu drops compared to the old one: main items and sub items. */
export function navigationRemovals(before: Navigation, after: Navigation): string[] {
  const kept = new Map<string, NavItem>(after.main.map((item) => [item.label, item]));
  const removedMain = before.main.filter((item) => !kept.has(item.label)).map((item) => item.label);
  const removedChildren = before.main.flatMap((item) => {
    const next = kept.get(item.label);
    if (!next) return [];
    const labels = new Set((next.children ?? []).map((child: NavLink) => child.label));
    const gone = (item.children ?? []).filter((child) => !labels.has(child.label));
    return gone.length > 0 ? [`${quote(gone.map((c) => c.label))} (unter „${item.label}“)`] : [];
  });
  const notes: string[] = [];
  if (removedMain.length > 0) notes.push(`Entfernte Hauptpunkte: ${quote(removedMain)}.`);
  if (removedChildren.length > 0) {
    notes.push(`Entfernte Untermenüpunkte: ${removedChildren.join('; ')}.`);
  }
  const keptFooter = new Set(after.footer.map((link) => link.label));
  const removedFooter = before.footer.filter((link) => !keptFooter.has(link.label));
  if (removedFooter.length > 0) {
    notes.push(`Entfernte Fußzeilen-Links: ${quote(removedFooter.map((link) => link.label))}.`);
  }
  return notes;
}

/** A section by type and title (or target), the way an answer names it. */
export function sectionName(section: Section): string {
  if ('title' in section) return `${section.type} „${section.title}“`;
  if (section.type === 'highlight') return `${section.type} (${section.target})`;
  return section.type;
}

/** Section types that may appear more than once are told apart by title; the others by type. */
function sectionKey(section: Section): string {
  return (REPEATABLE_SECTION_TYPES as readonly string[]).includes(section.type)
    ? sectionName(section)
    : section.type;
}

/** Notes about the sections the new home page drops; a moved section is not a removed one. */
export function homeRemovals(before: Home, after: Home): string[] {
  const remaining = after.sections.map(sectionKey);
  const removed = before.sections
    .filter((section) => {
      const at = remaining.indexOf(sectionKey(section));
      if (at < 0) return true;
      remaining.splice(at, 1);
      return false;
    })
    .map(sectionName);
  return removed.length > 0 ? [`Entfernte Abschnitte: ${removed.join(', ')}.`] : [];
}

/**
 * Hint that the default menu (no `navigation.yaml`) leaves out club pages, naming them; with
 * `pageId`, only when that page is one of them. Undefined when there is nothing to say.
 */
export async function clubMenuHint(
  source: ContentSource,
  pageId?: string,
): Promise<string | undefined> {
  if ((await readRootFile(source, NAVIGATION_FILE)) !== undefined) return undefined;
  const loaded = await loadContent(source);
  if (!loaded.ok) return undefined;
  const left = clubPagesOutsideDefaultMenu(loaded.store);
  if (left.length === 0 || (pageId !== undefined && !left.some((page) => page.id === pageId))) {
    return undefined;
  }
  return (
    `Hinweis: Das Standardmenü hat unter „Verein“ keinen Platz mehr; nicht im Menü: ${left
      .map((page) => `„${page.title}“ (page:${page.id})`)
      .join(', ')}. ` +
    'Mit save_navigation lässt sich ein eigenes Menü speichern, das sie aufführt (vorher get_navigation lesen).'
  );
}
