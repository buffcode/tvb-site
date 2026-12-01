import { ID_PATTERN, type CollectionName } from '@tvb/schema';
import { readEntry } from './content-files.ts';
import type { ToolContext } from './context.ts';
import { resolveMedia, type MediaKind } from './media.ts';
import { fail, type ToolResult } from './result.ts';
import { saveEntry } from './save-entry.ts';
import { slugify } from './slug.ts';
import { markUploadUsed } from './uploads.ts';

export interface MediaRequest {
  field: string;
  /** What the caller sent for the field: `{ uploadId | file }`, plus `alt`/`caption` for photos. */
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
}

const MISSING_NAME = {
  name: 'Ein neuer Eintrag braucht einen Namen.',
  title: 'Ein neuer Eintrag braucht einen Titel.',
};

async function freeId(dir: string, collection: CollectionName, base: string): Promise<string> {
  for (let n = 1; ; n += 1) {
    const id = n === 1 ? base : `${base}-${n}`;
    if (!(await readEntry(dir, collection, id))) return id;
  }
}

function defined(fields: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
}

/** Creates an entry, or merges the given fields into the stored one, then saves the draft. */
export async function saveMerged(ctx: ToolContext, request: MergeRequest): Promise<ToolResult> {
  const { collection, nameField } = request;
  if (request.id !== undefined && !ID_PATTERN.test(request.id)) return fail('Ungültige ID.');
  const dir = await ctx.repo.ensureDraft();

  let id = request.id;
  if (!id) {
    const name = request.fields[nameField];
    const base = typeof name === 'string' ? slugify(name) : '';
    if (!base) return fail(MISSING_NAME[nameField]);
    id = await freeId(dir, collection, base);
  }
  const existing = await readEntry(dir, collection, id);
  const data: Record<string, unknown> = { ...existing?.data, ...defined(request.fields) };

  const extraFiles: { path: string; source: string }[] = [];
  const removeFiles: string[] = [];
  const uploadIds: string[] = [];
  for (const media of request.media ?? []) {
    if (media.input === undefined) continue;
    const { alt, caption, ...rest } = (media.input ?? {}) as Record<string, unknown>;
    const source = media.photo ? rest : media.input;
    const resolved = await resolveMedia(ctx, dir, {
      entryId: id,
      field: media.field,
      input: source,
      kinds: media.kinds,
      main: media.main,
    });
    if (!resolved.ok) return fail(resolved.message);
    extraFiles.push(...resolved.extraFiles);
    removeFiles.push(...resolved.removeFiles);
    if (resolved.uploadId) uploadIds.push(resolved.uploadId);
    if (media.photo) {
      data[media.field] = { file: resolved.ref, alt, ...(caption ? { caption } : {}) };
    } else {
      data[media.field] = resolved.ref;
    }
  }

  const result = await saveEntry(ctx, {
    collection,
    id,
    entry: { data, body: request.body ?? existing?.body ?? '' },
    extraFiles,
    removeFiles,
    label: String(data[nameField] ?? id),
  });
  if (!result.isError) {
    for (const uploadId of uploadIds) await markUploadUsed(ctx.config.pocDir, uploadId);
  }
  return result;
}
