import {
  ID_PATTERN,
  entryAddress,
  normalizeAddress,
  type CollectionName,
  type Redirect,
} from '@tvb/schema';
import { BackendUnavailableError } from './backend.ts';
import { readEntry, readRedirects } from './content-files.ts';
import { draftSnapshot, type ToolContext } from './context.ts';
import { galleryFiles, resolveGallery } from './gallery.ts';
import { withoutRedirect } from './redirects.ts';
import {
  mediaOwner,
  mediaRefs,
  ownersLookup,
  resolveMedia,
  unusedMedia,
  type MediaKind,
} from './media.ts';
import { fail, withNote, type ToolResult } from './result.ts';
import { saveEntry, saveFailed, type ExtraFile } from './save-entry.ts';
import { scheduledLinkNotes } from './scheduled-links.ts';
import { slugify } from './slug.ts';
import { markUploadUsed } from './uploads.ts';

export interface MediaRequest {
  field: string;
  /**
   * What the caller sent for the field: `{ uploadId | file }`, plus `alt`/`caption` for photos;
   * `null` removes the field and deletes its file when nothing else uses it.
   */
  input: unknown;
  kinds: MediaKind[];
  main?: boolean;
  /** Store `{ file, alt, caption? }` instead of the plain `media/...` string. */
  photo?: boolean;
  /** A list of photos (see resolveGallery), replaced whole; `null` removes the list. */
  gallery?: boolean;
}

export interface MergeRequest {
  collection: CollectionName;
  id?: string;
  fields: Record<string, unknown>;
  nameField: 'name' | 'title';
  /** Markdown body; kept as stored when omitted. */
  body?: string;
  media?: MediaRequest[];
  /** Id for a new entry without `id`; undefined when the fields to build it from are missing. */
  deriveId?: (fields: Record<string, unknown>) => string | undefined;
  /** Fields (`body` for the Markdown body) a new entry needs; checked only when creating. */
  requiredOnCreate?: { field: string; label: string }[];
  /** Changes `redirects.yaml` in the same commit. */
  updateRedirects?: (list: Redirect[]) => Redirect[];
  /** Kind of entry for messages, e.g. "Beitrag"; defaults to "Eintrag". */
  noun?: string;
  /** Extra changes derived from the stored entry, applied like sent fields (`null` removes). */
  derive?: (stored: Record<string, unknown> | undefined) => Record<string, unknown>;
}

const MISSING_NAME = {
  name: 'Ein neuer Eintrag braucht einen Namen.',
  title: 'Ein neuer Eintrag braucht einen Titel.',
};

/** Sent fields without the ones left out; `null` stays and removes the stored value. */
function defined(fields: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
}

const isList = (value: unknown): value is unknown[] => Array.isArray(value);

/** Appends a note for every list the merge emptied, so an empty list is never a silent delete. */
function withEmptiedNotes(
  result: ToolResult,
  before: Record<string, unknown> | undefined,
  after: Record<string, unknown>,
): ToolResult {
  const notes = Object.entries(after)
    .filter(([key, value]) => {
      const old = before?.[key];
      return isList(value) && value.length === 0 && isList(old) && old.length > 0;
    })
    .map(([key]) => `Hinweis: ${key} ist jetzt leer.`);
  return withNote(result, notes.length > 0 ? notes.join('\n') : undefined);
}

/**
 * Creates an entry, or merges the given fields into the stored one, then saves the draft. An outage
 * while reading the draft answers with its German message, like one while committing.
 */
export async function saveMerged(ctx: ToolContext, request: MergeRequest): Promise<ToolResult> {
  try {
    return await mergeAndSave(ctx, request);
  } catch (error) {
    if (error instanceof BackendUnavailableError) return saveFailed('saveMerged', error);
    throw error;
  }
}

async function mergeAndSave(ctx: ToolContext, request: MergeRequest): Promise<ToolResult> {
  const { collection, nameField } = request;
  if (request.id !== undefined && !ID_PATTERN.test(request.id)) return fail('Ungültige ID.');
  const draft = await draftSnapshot(ctx);

  const noun = request.noun ?? 'Eintrag';
  const missingFor = (): string[] =>
    (request.requiredOnCreate ?? [])
      .filter(({ field }) =>
        field === 'body' ? request.body === undefined : request.fields[field] === undefined,
      )
      .map(({ label }) => label);
  const needs = (labels: string[]) => `Ein neuer ${noun} braucht ${labels.join(', ')}.`;

  let id = request.id;
  const derived = !id;
  if (!id) {
    if (request.deriveId) {
      id = request.deriveId(request.fields);
      if (!id) return fail(needs(missingFor()));
    } else {
      const name = request.fields[nameField];
      id = typeof name === 'string' ? slugify(name) : '';
      if (!id) return fail(MISSING_NAME[nameField]);
    }
  }
  const existing = await readEntry(draft, collection, id);
  if (derived && existing) {
    const name = String(request.fields[nameField] ?? id);
    return fail(
      `„${name}“ gibt es schon (ID ${id}). Zum Ändern die id angeben; für einen zweiten Eintrag eine eigene id wählen.`,
    );
  }
  if (!existing) {
    const missing = missingFor();
    if (missing.length > 0) return fail(needs(missing));
  }
  const sent = { ...defined(request.fields), ...request.derive?.(existing?.data) };
  const data: Record<string, unknown> = { ...existing?.data, ...sent };
  for (const [key, value] of Object.entries(sent)) if (value === null) delete data[key];

  const extraFiles: ExtraFile[] = [];
  const removeFiles: string[] = [];
  const uploads: { id: string; ref: string }[] = [];
  const dropped: string[] = [];
  const owners = ownersLookup(draft);
  /** Files the stored entry references outside `field` (all of them for `field` undefined). */
  const storedRefsBesides = (field?: string): string[] => {
    if (!existing) return [];
    const { [field ?? '']: _replaced, ...rest } = existing.data;
    return mediaRefs(
      `${JSON.stringify(field === undefined ? existing.data : rest)}\n${existing.body}`,
    );
  };
  for (const media of request.media ?? []) {
    if (media.input === undefined) continue;
    if (media.gallery) {
      dropped.push(...galleryFiles(existing?.data[media.field]));
      if (media.input === null) {
        delete data[media.field];
        continue;
      }
      const gallery = await resolveGallery(ctx, draft, {
        owner: mediaOwner(collection, id),
        entryId: id,
        field: media.field,
        input: media.input,
        owners,
        kept: storedRefsBesides(),
      });
      if (!gallery.ok) return fail(gallery.message);
      extraFiles.push(...gallery.extraFiles);
      removeFiles.push(...gallery.removeFiles);
      uploads.push(...gallery.uploads);
      data[media.field] = gallery.photos;
      continue;
    }
    if (media.input === null) {
      const old = existing?.data[media.field];
      const file = typeof old === 'string' ? old : (old as { file?: unknown } | undefined)?.file;
      if (typeof file === 'string') dropped.push(file);
      delete data[media.field];
      continue;
    }
    const { alt, caption, ...rest } = (media.input ?? {}) as Record<string, unknown>;
    const source = media.photo ? rest : media.input;
    const resolved = await resolveMedia(ctx, draft, {
      owner: mediaOwner(collection, id),
      entryId: id,
      field: media.field,
      input: source,
      kinds: media.kinds,
      main: media.main,
      owners,
      kept: storedRefsBesides(media.field),
    });
    if (!resolved.ok) return fail(resolved.message);
    extraFiles.push(...resolved.extraFiles);
    removeFiles.push(...resolved.removeFiles);
    if (resolved.uploadId) uploads.push({ id: resolved.uploadId, ref: resolved.ref });
    if (media.photo) {
      data[media.field] = { file: resolved.ref, alt, ...(caption ? { caption } : {}) };
    } else {
      data[media.field] = resolved.ref;
    }
  }

  const body = request.body ?? existing?.body ?? '';
  if (dropped.length > 0) {
    const kept = mediaRefs(`${JSON.stringify(data)}\n${body}`);
    removeFiles.push(
      ...(await unusedMedia(draft, mediaOwner(collection, id), dropped, kept, owners)),
    );
  }

  // A new entry takes over its address: an old redirect from there would hide it.
  const address = existing ? undefined : entryAddress(collection, id);
  const freed =
    address !== undefined &&
    (await readRedirects(draft)).some(
      (redirect) => normalizeAddress(redirect.from) === normalizeAddress(address),
    )
      ? address
      : undefined;
  const updateRedirects =
    freed === undefined
      ? request.updateRedirects
      : (list: Redirect[]) =>
          withoutRedirect(request.updateRedirects ? request.updateRedirects(list) : list, freed);

  const result = await saveEntry(ctx, {
    collection,
    id,
    entry: { data, body },
    extraFiles,
    removeFiles,
    updateRedirects,
    label: String(data[nameField] ?? id),
  });
  if (result.isError) return result;
  for (const upload of uploads) await markUploadUsed(ctx.config.pocDir, upload.id, upload.ref);
  const linkNotes = await scheduledLinkNotes(await draftSnapshot(ctx), collection, id);
  const saved = withNote(
    withEmptiedNotes(result, existing?.data, data),
    linkNotes.length > 0 ? linkNotes.join('\n') : undefined,
  );
  return freed === undefined
    ? saved
    : withNote(
        saved,
        `Weiterleitung von ${freed} entfernt, die Adresse gehört jetzt dem neuen Eintrag.`,
      );
}
