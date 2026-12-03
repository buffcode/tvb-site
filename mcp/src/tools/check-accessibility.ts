import {
  COLLECTION_NAMES,
  HOME_FILE,
  collections,
  markdownAccessibility,
  type CollectionName,
} from '@tvb/schema';
import { listIds, readEntry, readRootFile } from '../content-files.ts';
import { readDir, type ToolContext } from '../context.ts';
import { ok, type ToolResult } from '../result.ts';

/** The tool that changes entries of each collection. */
const SAVE_TOOLS: Record<CollectionName, string> = {
  teams: 'save_team',
  departments: 'save_department',
  people: 'save_person',
  roles: 'assign_role',
  venues: 'save_venue',
  news: 'save_news',
  events: 'save_event',
  documents: 'save_document',
  sponsors: 'save_sponsor',
  fees: 'save_fees',
  pages: 'save_page',
  notices: 'save_notice',
};

/** Markdown fields in the data of an entry; news and pages also have their Markdown body. */
const MARKDOWN_FIELDS: Partial<Record<CollectionName, readonly string[]>> = {
  departments: ['description'],
  events: ['description'],
  venues: ['directions'],
  fees: ['notes'],
  notices: ['text'],
};

const PHOTO_LABELS: Record<string, string> = { image: 'Bild', photo: 'Foto' };

/** Alt texts that say nothing about the photo. */
const GENERIC_ALT = new Set(['bild', 'foto', 'image', 'photo', 'logo']);
const MIN_ALT = 5;

const ALT_ADVICE =
  'Die Bildbeschreibung sagt kurz, was auf dem Foto zu sehen ist. Weißt du das nicht, frage die Person; erfinde keine.';

interface Finding {
  where: string;
  message: string;
  fix: string;
  alt?: true;
}

interface Group {
  heading: string;
  findings: Finding[];
}

/** Why `alt` does not describe the photo in `file` (German, after "Bildbeschreibung"), or undefined. */
export function altTextProblem(alt: unknown, file: string): string | undefined {
  const text = typeof alt === 'string' ? alt.trim() : '';
  if (!text) return 'fehlt';
  const word = text.toLowerCase().replace(/^[\p{P}\s]+|[\p{P}\s]+$/gu, '');
  if (GENERIC_ALT.has(word)) return `„${text}“ sagt nicht, was zu sehen ist`;
  const base = file.split('/').pop() ?? file;
  const names = [file, base, base.replace(/\.[^.]+$/, '')].map((name) => name.toLowerCase());
  if (names.includes(text.toLowerCase())) return `„${text}“ ist nur der Dateiname`;
  if (text.length < MIN_ALT) {
    return `„${text}“ ist zu kurz (${text.length} Zeichen, mindestens ${MIN_ALT})`;
  }
  return undefined;
}

/** The photo to send back with a new alt: file and stored caption, which a save replaces with the photo. */
function photoInput(photo: unknown, file: string): string {
  const caption = (photo as Record<string, unknown>).caption;
  const kept = typeof caption === 'string' ? `, caption: ${JSON.stringify(caption)}` : '';
  return `{ file: "${file}", alt: "…"${kept} }`;
}

function photoFile(value: unknown): string | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const file = (value as Record<string, unknown>).file;
  return typeof file === 'string' ? file : undefined;
}

function altFinding(where: string, photo: unknown, file: string, fix: string): Finding | undefined {
  const problem = altTextProblem((photo as Record<string, unknown>).alt, file);
  return problem
    ? { where: `${where} (${file})`, message: `Bildbeschreibung ${problem}`, fix, alt: true }
    : undefined;
}

function entryFindings(
  collection: CollectionName,
  id: string,
  data: Record<string, unknown>,
  body: string,
): Finding[] {
  const tool = `${SAVE_TOOLS[collection]} mit id „${id}“`;
  const findings: Finding[] = [];
  for (const [field, value] of Object.entries(data)) {
    const file = photoFile(value);
    if (file) {
      const fix = `${tool} und ${field} ${photoInput(value, file)} aufrufen`;
      const finding = altFinding(PHOTO_LABELS[field] ?? `Feld ${field}`, value, file, fix);
      if (finding) findings.push(finding);
    } else if (Array.isArray(value)) {
      value.forEach((item, index) => {
        const itemFile = photoFile(item);
        if (!itemFile) return;
        const number = index + 1;
        const fix = `${tool} und der ganzen ${field} aufrufen (alle Fotos mit file und ihrer caption, siehe get_content), Foto ${number} mit neuer Bildbeschreibung alt`;
        const finding = altFinding(`Foto ${number} der Galerie`, item, itemFile, fix);
        if (finding) findings.push(finding);
      });
    }
  }
  const texts: [string, string, unknown][] = [
    ...(collections[collection].format === 'markdown'
      ? [['Text', 'text', body] as [string, string, unknown]]
      : []),
    ...(MARKDOWN_FIELDS[collection] ?? []).map((field): [string, string, unknown] => [
      `Feld ${field}`,
      field,
      data[field],
    ]),
  ];
  for (const [where, field, text] of texts) {
    if (typeof text !== 'string') continue;
    const fix = `${tool} und dem korrigierten ${field} aufrufen (vorher mit get_content lesen)`;
    for (const message of markdownAccessibility(text)) findings.push({ where, message, fix });
  }
  return findings;
}

function homeFindings(home: unknown): Finding[] {
  const sections = (home as { sections?: unknown } | undefined)?.sections;
  if (!Array.isArray(sections)) return [];
  const resend = 'get_home lesen und save_home mit der ganzen Liste zurückschicken, in Abschnitt';
  return sections.flatMap((section: unknown, index): Finding[] => {
    if (!section || typeof section !== 'object') return [];
    const { type, image, text } = section as Record<string, unknown>;
    const number = index + 1;
    const where = `Abschnitt ${number} (${String(type)})`;
    const findings: Finding[] = [];
    const file = photoFile(image);
    if (file) {
      const fix = `${resend} ${number} image mit ${photoInput(image, file)}`;
      const finding = altFinding(`${where}, Bild`, image, file, fix);
      if (finding) findings.push(finding);
    }
    if (typeof text === 'string') {
      const fix = `${resend} ${number} mit korrigiertem text`;
      for (const message of markdownAccessibility(text)) {
        findings.push({ where: `${where}, Text`, message, fix });
      }
    }
    return findings;
  });
}

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/**
 * Read-only accessibility check of all content that is not archived (the draft if one exists,
 * else live): alt texts of photos, galleries and home page images, and the Markdown texts.
 */
export async function checkAccessibility(ctx: ToolContext): Promise<ToolResult> {
  const fromDraft = await ctx.repo.hasDraft();
  const dir = await readDir(ctx);
  const groups: Group[] = [];
  for (const collection of COLLECTION_NAMES) {
    for (const id of await listIds(dir, collection)) {
      const entry = await readEntry(dir, collection, id);
      if (!entry || entry.data.archived === true) continue;
      const findings = entryFindings(collection, id, entry.data, entry.body);
      if (findings.length === 0) continue;
      const name = entry.data.title ?? entry.data.name;
      const label = typeof name === 'string' ? `„${name}“ ` : '';
      groups.push({
        heading: `${collections[collection].label} ${label}(${collection}/${id}):`,
        findings,
      });
    }
  }
  const home = homeFindings(await readRootFile(dir, HOME_FILE).catch(() => undefined));
  if (home.length > 0) groups.push({ heading: `Startseite (${HOME_FILE}):`, findings: home });

  const source = fromDraft ? 'Entwurf' : 'Live-Seite';
  if (groups.length === 0) {
    return ok(
      `Barrierefreiheit geprüft (${source}): keine Hinweise. Bildbeschreibungen, Überschriften und Linktexte sind in Ordnung.`,
    );
  }
  const total = groups.reduce((sum, group) => sum + group.findings.length, 0);
  const lines = [
    `Barrierefreiheit geprüft (${source}): ${count(total, 'Hinweis', 'Hinweise')} in ${count(groups.length, 'Eintrag', 'Einträgen')}.`,
  ];
  for (const group of groups) {
    lines.push('', group.heading);
    for (const finding of group.findings) {
      lines.push(`- ${finding.where}: ${finding.message}.`, `  So beheben: ${finding.fix}.`);
    }
  }
  const notes = [
    ...(groups.some((group) => group.findings.some((finding) => finding.alt)) ? [ALT_ADVICE] : []),
    'Jede Korrektur landet im Entwurf; danach den Link zur Vorschau nennen und check_accessibility erneut aufrufen.',
  ];
  lines.push('', ...notes);
  return ok(lines.join('\n'));
}
