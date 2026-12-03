import {
  HOME_FILE,
  MAX_SECTIONS,
  SECTION_TYPES,
  sectionSchema,
  type Section,
  directorySource,
  type ContentSource,
} from '@tvb/schema';
import { stringify } from 'yaml';
import { z } from 'zod';
import { readRootFile } from '../content-files.ts';
import { readSource, type ToolContext } from '../context.ts';
import { mediaRefs, ownersLookup, photoInputSchema, resolveMedia, unusedMedia } from '../media.ts';
import { currentHome, describeTarget, homeRemovals } from '../root-content.ts';
import { fail, ok, type ToolResult } from '../result.ts';
import { saveChanges } from '../save-entry.ts';
import { strictObjectWithHelp } from '../strict-input.ts';
import { markUploadUsed } from '../uploads.ts';

type SectionShape = Record<string, z.ZodType>;

/**
 * Input of one section: the stored shape, but images come in as upload or existing file; an
 * optional image also accepts `null`, which removes it.
 */
function sectionInput(option: (typeof sectionSchema.options)[number]) {
  const shape: SectionShape = { ...option.shape };
  const image = shape.image;
  if (image)
    shape.image = image.safeParse(undefined).success
      ? photoInputSchema.nullable().optional()
      : photoInputSchema;
  return strictObjectWithHelp(shape);
}

const sectionInputSchema = z.discriminatedUnion(
  'type',
  sectionSchema.options.map(sectionInput) as unknown as [
    ReturnType<typeof sectionInput>,
    ...ReturnType<typeof sectionInput>[],
  ],
  { error: `Unbekannter Abschnittstyp. Erlaubt: ${SECTION_TYPES.join(', ')}` },
);

export const saveHomeShape = {
  sections: z
    .array(sectionInputSchema)
    .min(1, 'mindestens 1 Abschnitt')
    .max(MAX_SECTIONS, `höchstens ${MAX_SECTIONS} Abschnitte`)
    .describe(
      `Alle Abschnitte der Startseite in der Reihenfolge, in der sie erscheinen (1 bis ${MAX_SECTIONS}). Jeder hat type: ${SECTION_TYPES.join(', ')}. Nur notice, highlight und text-image dürfen mehrfach vorkommen. Die Liste wird ganz ersetzt. Bilder (hero, text-image) als { uploadId, alt } nach request_upload oder { file, alt } für eine vorhandene Datei; image: null entfernt das Bild eines hero-Abschnitts. Ein Bild, das danach nichts mehr verwendet, wird gelöscht.`,
    ),
};

export interface SaveHomeInput {
  sections: Record<string, unknown>[];
}

const FIELD_HIDDEN = new Set(['type', 'title', 'text', 'image', 'button', 'secondaryButton']);

async function describe(source: ContentSource, section: Section, index: number): Promise<string[]> {
  const record = section as Record<string, unknown>;
  const title = typeof record.title === 'string' ? ` „${record.title}“` : '';
  const options = Object.entries(record)
    .filter(([key, value]) => !FIELD_HIDDEN.has(key) && value !== undefined)
    .map(([key, value]) => `${key}: ${String(value)}`);
  const lines = [
    `${index + 1}. ${section.type}${title}${options.length > 0 ? ` (${options.join(', ')})` : ''}`,
  ];
  if (section.type === 'highlight') {
    lines[0] += ` → ${await describeTarget(source, section.target)}`;
  }
  if ('image' in section && section.image) lines.push(`   Bild: ${section.image.file}`);
  for (const key of ['button', 'secondaryButton'] as const) {
    const button = (
      section as unknown as Record<string, { label: string; target: string } | undefined>
    )[key];
    if (button) {
      lines.push(
        `   ${key === 'button' ? 'Button' : 'Zweiter Button'} „${button.label}“: ${button.target} → ${await describeTarget(source, button.target)}`,
      );
    }
  }
  return lines;
}

/** The home page as it is now: numbered sections plus the structure to send back. */
export async function getHome(ctx: ToolContext): Promise<ToolResult> {
  const source = await readSource(ctx);
  const current = await currentHome(source);
  if (current.problem) {
    return fail(
      `${HOME_FILE} ist ungültig und muss ersetzt werden (save_home):\n${current.problem}`,
    );
  }
  const lines = [
    current.isDefault
      ? `Es gibt noch keine ${HOME_FILE}. Das ist die Standard-Startseite der Website; mit save_home wird sie zur eigenen.`
      : `Die Startseite aus ${HOME_FILE}: ${current.value.sections.length} Abschnitte.`,
    '',
  ];
  for (const [index, section] of current.value.sections.entries()) {
    lines.push(...(await describe(source, section, index)));
  }
  lines.push(
    '',
    'Zum Ändern die ganze Liste zurückschicken, nur mit der gewünschten Änderung:',
    stringify({ sections: current.value.sections }, { lineWidth: 0 }).trimEnd(),
  );
  return ok(lines.join('\n'));
}

/** Replaces the section list, validates and commits. */
export async function saveHome(ctx: ToolContext, input: SaveHomeInput): Promise<ToolResult> {
  const dir = await ctx.repo.ensureDraft();
  const draft = directorySource(dir);
  const before = (await currentHome(draft)).value;
  // Files the stored home page names; the defaults of the site have no images of their own.
  const storedRefs = mediaRefs(JSON.stringify((await readRootFile(draft, HOME_FILE)) ?? null));

  const extraFiles: { path: string; source: string }[] = [];
  const removeFiles: string[] = [];
  const uploads: { id: string; ref: string }[] = [];
  const sections: Record<string, unknown>[] = [];
  const owners = ownersLookup(draft);
  for (const [index, section] of input.sections.entries()) {
    const { image, ...rest } = section;
    if (image === undefined || image === null) {
      sections.push(image === null ? rest : section);
      continue;
    }
    const { alt, caption, ...source } = image as Record<string, unknown>;
    const uploadId = typeof source.uploadId === 'string' ? source.uploadId : undefined;
    const resolved = await resolveMedia(ctx, dir, {
      owner: HOME_FILE,
      entryId: 'home',
      field: uploadId ? `${String(section.type)}-${uploadId.slice(0, 8)}` : String(section.type),
      input: source,
      kinds: ['image'],
      owners,
    });
    if (!resolved.ok) {
      return fail(`Abschnitt ${index + 1} (${String(section.type)}): ${resolved.message}`);
    }
    extraFiles.push(...resolved.extraFiles);
    removeFiles.push(...resolved.removeFiles);
    if (resolved.uploadId) uploads.push({ id: resolved.uploadId, ref: resolved.ref });
    sections.push({
      ...rest,
      image: { file: resolved.ref, alt, ...(caption ? { caption } : {}) },
    });
  }

  const unused = await unusedMedia(
    draft,
    HOME_FILE,
    storedRefs,
    mediaRefs(JSON.stringify(sections)),
    owners,
  );
  removeFiles.push(...unused.filter((path) => !removeFiles.includes(path)));

  const notes = homeRemovals(before, { sections: sections as unknown as Section[] });
  const result = await saveChanges(ctx, {
    writes: [],
    extraFiles,
    removeFiles,
    rootFiles: [{ path: HOME_FILE, data: { sections } }],
    message: 'Startseite geändert',
    success: [
      'Startseite im Entwurf gespeichert.',
      ...notes,
      ...(notes.length > 0 ? ['Sage der Person, was von der Startseite verschwunden ist.'] : []),
      `Die Vorschau wird jetzt neu gebaut: ${ctx.config.previewUrl}`,
      'Veröffentlichen erst, wenn die Person zustimmt (publish_draft).',
    ].join('\n'),
  });
  if (!result.isError) {
    for (const upload of uploads) await markUploadUsed(ctx.config.pocDir, upload.id, upload.ref);
  }
  return result;
}
