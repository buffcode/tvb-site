import { ID_PATTERN, type CollectionName, type Redirect } from '@tvb/schema';
import { readEntry } from './content-files.ts';
import type { ToolContext } from './context.ts';
import { mediaOwner, mediaRefs, resolveMedia, unusedMedia, type MediaKind } from './media.ts';
import { fail, type ToolResult } from './result.ts';
import { saveEntry } from './save-entry.ts';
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
  const first = result.content[0];
  if (notes.length === 0 || first?.type !== 'text') return result;
  return {
    ...result,
    content: [
      { type: 'text', text: `${first.text}\n${notes.join('\n')}` },
      ...result.content.slice(1),
    ],
  };
}

/** Creates an entry, or merges the given fields into the stored one, then saves the draft. */
export async function saveMerged(ctx: ToolContext, request: MergeRequest): Promise<ToolResult> {
  const { collection, nameField } = request;
  if (request.id !== undefined && !ID_PATTERN.test(request.id)) return fail('Ungültige ID.');
  const dir = await ctx.repo.ensureDraft();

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
  const existing = await readEntry(dir, collection, id);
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

  const extraFiles: { path: string; source: string }[] = [];
  const removeFiles: string[] = [];
  const uploads: { id: string; ref: string }[] = [];
  const dropped: string[] = [];
  for (const media of request.media ?? []) {
    if (media.input === undefined) continue;
    if (media.input === null) {
      const old = existing?.data[media.field];
      const file = typeof old === 'string' ? old : (old as { file?: unknown } | undefined)?.file;
      if (typeof file === 'string') dropped.push(file);
      delete data[media.field];
      continue;
    }
    const { alt, caption, ...rest } = (media.input ?? {}) as Record<string, unknown>;
    const source = media.photo ? rest : media.input;
    const resolved = await resolveMedia(ctx, dir, {
      owner: mediaOwner(collection, id),
      entryId: id,
      field: media.field,
      input: source,
      kinds: media.kinds,
      main: media.main,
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
    removeFiles.push(...(await unusedMedia(dir, mediaOwner(collection, id), dropped, kept)));
  }

  const result = await saveEntry(ctx, {
    collection,
    id,
    entry: { data, body },
    extraFiles,
    removeFiles,
    updateRedirects: request.updateRedirects,
    label: String(data[nameField] ?? id),
  });
  if (result.isError) return result;
  for (const upload of uploads) await markUploadUsed(ctx.config.pocDir, upload.id, upload.ref);
  return withEmptiedNotes(result, existing?.data, data);
}
