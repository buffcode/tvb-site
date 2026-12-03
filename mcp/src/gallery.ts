import { directorySource } from '@tvb/schema';
import type { ToolContext } from './context.ts';
import { ownersLookup, resolveMedia, type OwnersLookup } from './media.ts';

export interface GalleryOptions {
  /** Who stores the references, see `mediaOwner`. */
  owner: string;
  entryId: string;
  field: string;
  /** The list the caller sent: photo inputs `{ uploadId | file, alt, caption? }`. */
  input: unknown;
  /** Shared media scan of the save; one is made for the gallery when missing. */
  owners?: OwnersLookup;
  /**
   * Files the entry referenced before the save (its other fields, body and the old gallery). A new
   * upload never takes their number, so it cannot overwrite a photo still in use or one a later
   * undo brings back.
   */
  kept?: readonly string[];
}

export type ResolvedGallery =
  | {
      ok: true;
      photos: { file: string; alt: unknown; caption?: unknown }[];
      extraFiles: { path: string; source: string }[];
      removeFiles: string[];
      uploads: { id: string; ref: string }[];
    }
  | { ok: false; message: string };

const stemOf = (file: string): string => file.replace(/^media\//, '').replace(/\.[a-z]+$/, '');

/** Media files a stored gallery references. */
export function galleryFiles(stored: unknown): string[] {
  if (!Array.isArray(stored)) return [];
  return stored.flatMap((photo) => {
    const file = (photo as { file?: unknown } | null)?.file;
    return typeof file === 'string' ? [file] : [];
  });
}

/**
 * Resolves a gallery list. An upload becomes `media/<id>-<field>-<n>.<ext>`, numbered by its
 * position; a number a kept photo (`file`) already uses is skipped, so reordering by `file` never
 * renames or overwrites a photo.
 */
export async function resolveGallery(
  ctx: ToolContext,
  dir: string,
  options: GalleryOptions,
): Promise<ResolvedGallery> {
  const { owner, entryId, field, input } = options;
  const owners = options.owners ?? ownersLookup(directorySource(dir));
  if (!Array.isArray(input)) {
    return { ok: false, message: `${field}: bitte eine Liste von Fotos oder null angeben.` };
  }
  const items = input.map((item) =>
    item && typeof item === 'object' ? (item as Record<string, unknown>) : {},
  );
  for (const [key, noun] of [
    ['uploadId', 'derselbe Upload'],
    ['file', 'dieselbe Datei'],
  ] as const) {
    const first = new Map<unknown, number>();
    for (const [index, item] of items.entries()) {
      const value = item[key];
      if (value === undefined) continue;
      const earlier = first.get(value);
      if (earlier !== undefined) {
        return {
          ok: false,
          message: `${field}: Foto ${earlier} und Foto ${index + 1} sind ${noun}. Jedes Foto nur einmal angeben.`,
        };
      }
      first.set(value, index + 1);
    }
  }
  const taken = new Set([
    ...items.flatMap((item) => (typeof item.file === 'string' ? [stemOf(item.file)] : [])),
    ...(options.kept ?? []).map(stemOf),
  ]);
  const photos: { file: string; alt: unknown; caption?: unknown }[] = [];
  const extraFiles: { path: string; source: string }[] = [];
  const removeFiles: string[] = [];
  const uploads: { id: string; ref: string }[] = [];
  for (const [index, item] of items.entries()) {
    const position = index + 1;
    const { alt, caption, ...source } = item;
    let stem: string | undefined;
    if (source.uploadId !== undefined && source.file === undefined) {
      let number = position;
      while (taken.has(`${entryId}-${field}-${number}`)) number += 1;
      stem = `${entryId}-${field}-${number}`;
      taken.add(stem);
    }
    const resolved = await resolveMedia(ctx, dir, {
      owner,
      entryId,
      field: `${field}, Foto ${position}`,
      input: source,
      kinds: ['image'],
      stem,
      owners,
      kept: options.kept,
    });
    if (!resolved.ok) return resolved;
    extraFiles.push(...resolved.extraFiles);
    removeFiles.push(...resolved.removeFiles);
    if (resolved.uploadId) uploads.push({ id: resolved.uploadId, ref: resolved.ref });
    photos.push({ file: resolved.ref, alt, ...(caption ? { caption } : {}) });
  }
  const refs = new Set(photos.map((photo) => photo.file));
  return {
    ok: true,
    photos,
    extraFiles,
    removeFiles: removeFiles.filter((path) => !refs.has(path)),
    uploads,
  };
}
