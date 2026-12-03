import {
  COLLECTION_NAMES,
  HOME_FILE,
  NAVIGATION_FILE,
  collections,
  type CollectionName,
  type ContentSource,
} from '@tvb/schema';
import { z } from 'zod';
import type { Snapshot } from './backend.ts';
import { listIds, readEntry, readRootFile } from './content-files.ts';
import type { ToolContext } from './context.ts';
import type { ExtraFile } from './save-entry.ts';
import { resolveUpload } from './uploads.ts';

const MISSING_UPLOAD =
  'Die hochgeladene Datei fehlt. Bitte request_upload erneut aufrufen und die Datei noch einmal hochladen.';

export type MediaKind = 'image' | 'pdf';

/** A media field: either an upload from request_upload or a file that already exists. */
export const mediaInputSchema = z.strictObject({
  uploadId: z.string().optional().describe('ID aus request_upload'),
  file: z.string().optional().describe('Vorhandene Datei, z. B. media/sprungwurf.webp'),
});

/** A photo field: media input plus the description for people who cannot see the image. */
export const photoInputSchema = mediaInputSchema.extend({
  alt: z.string().min(1).describe('Bildbeschreibung für Menschen, die das Bild nicht sehen'),
  caption: z.string().optional(),
});

/**
 * A gallery field: photos in display order; the list is replaced whole and `null` removes it.
 * Nullable and optional here, so the description stays on the tool's top-level property.
 */
export const galleryInputSchema = z
  .array(photoInputSchema)
  .nullable()
  .optional()
  .describe(
    'Fotogalerie (2 bis 30 Fotos) in Anzeigereihenfolge: je Foto { uploadId, alt, caption? } nach request_upload oder { file, alt, caption? } für eine vorhandene Datei. Die Liste wird ganz ersetzt; zum Umsortieren die vorhandenen Fotos mit file in neuer Reihenfolge senden. null entfernt die Galerie.',
  );

export type MediaInput = z.infer<typeof mediaInputSchema>;

export interface MediaOptions {
  /** Who stores the reference, see {@link mediaOwner}; files of other owners are never replaced. */
  owner: string;
  entryId: string;
  field: string;
  input: unknown;
  kinds: MediaKind[];
  /** The entry's main media field is named `<id>.<ext>`, any other `<id>-<field>.<ext>`. */
  main?: boolean;
  /** Exact file name without extension, e.g. `<id>-gallery-3`; overrides `main`. */
  stem?: string;
  /** Shared lookup of {@link mediaOwners}, so one save scans the draft only once. */
  owners?: OwnersLookup;
  /**
   * Files the same owner keeps using elsewhere (another field, the body). A new upload never
   * takes their name, so it neither overwrites nor deletes them.
   */
  kept?: readonly string[];
}

/** Lazily scans the draft for media references, at most once per lookup. */
export type OwnersLookup = () => Promise<Map<string, Set<string>>>;

/**
 * One scan of the content shared by all media of a save. The draft does not change before the save
 * commits, so the result stays valid for its whole duration.
 */
export function ownersLookup(source: ContentSource): OwnersLookup {
  let scan: Promise<Map<string, Set<string>>> | undefined;
  return () => (scan ??= mediaOwners(source));
}

export type ResolvedMedia =
  | {
      ok: true;
      ref: string;
      extraFiles: ExtraFile[];
      removeFiles: string[];
      uploadId?: string;
    }
  | { ok: false; message: string };

const IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp'];
const KNOWN_EXTENSIONS = [...IMAGE_EXTENSIONS, 'pdf'];
const MEDIA_REF = /media\/[a-z0-9]+(?:-[a-z0-9]+)*\.(?:jpg|jpeg|png|webp|pdf)\b/g;

/** Every `media/...` file named in `text` (entry fields as JSON, Markdown body). */
export function mediaRefs(text: string): string[] {
  return [...new Set([...text.matchAll(MEDIA_REF)].map(([path]) => path))];
}

/** Owner key of an entry's media references; root files use their file name (`home.yaml`). */
export const mediaOwner = (collection: CollectionName, id: string): string => `${collection}/${id}`;

/** "Mannschaft damen-1", "Startseite" or "Menü", for messages. */
export function ownerLabel(owner: string): string {
  if (owner === HOME_FILE) return 'Startseite';
  if (owner === NAVIGATION_FILE) return 'Menü';
  const [collection, id] = owner.split('/') as [CollectionName, string];
  return `${collections[collection]?.label ?? collection} ${id}`;
}

/**
 * Every `media/...` file referenced in the draft, with the owners that reference it: entries of all
 * collections (fields and Markdown body) and the root files `home.yaml` and `navigation.yaml`.
 */
export async function mediaOwners(source: ContentSource): Promise<Map<string, Set<string>>> {
  const owners = new Map<string, Set<string>>();
  const collect = (owner: string, text: string): void => {
    for (const path of mediaRefs(text)) {
      const set = owners.get(path) ?? new Set<string>();
      set.add(owner);
      owners.set(path, set);
    }
  };
  for (const collection of COLLECTION_NAMES) {
    for (const id of await listIds(source, collection)) {
      const entry = await readEntry(source, collection, id);
      if (entry)
        collect(mediaOwner(collection, id), `${JSON.stringify(entry.data)}\n${entry.body}`);
    }
  }
  for (const file of [HOME_FILE, NAVIGATION_FILE]) {
    const data = await readRootFile(source, file);
    if (data !== undefined) collect(file, JSON.stringify(data));
  }
  return owners;
}

/** The first owner other than `owner` that references `path`, if any. */
export function otherOwner(
  owners: Map<string, Set<string>>,
  path: string,
  owner: string,
): string | undefined {
  return [...(owners.get(path) ?? [])].find((other) => other !== owner);
}

/**
 * Files of `candidates` that may be deleted once `owner` stops using them: they exist, `owner` no
 * longer names them (`kept`), and no other entry, menu or home page references them.
 */
export async function unusedMedia(
  source: ContentSource,
  owner: string,
  candidates: readonly string[],
  kept: readonly string[],
  owners: OwnersLookup = ownersLookup(source),
): Promise<string[]> {
  const known = await owners();
  const unused: string[] = [];
  for (const path of new Set(candidates)) {
    if (kept.includes(path) || otherOwner(known, path, owner)) continue;
    if (await exists(source, path)) unused.push(path);
  }
  return unused;
}

/** Message for a media file name that is taken by another entry. */
export function takenMessage(path: string, other: string): string {
  return `Die Datei ${path} gehört schon zu ${ownerLabel(other)} und wird nicht überschrieben. Bitte für diesen Eintrag eine andere ID wählen (beim Anlegen id angeben, sonst rename_content).`;
}

const exists = async (source: ContentSource, path: string): Promise<boolean> =>
  (await source.size(path)) !== undefined;

/** The bytes of `path` on live (`main`); undefined when live has no such file. */
async function liveBytes(ctx: ToolContext, path: string): Promise<Uint8Array | undefined> {
  return (await ctx.backend.snapshot('main'))?.readBytes(path);
}

function allowed(kinds: MediaKind[], ext: string): boolean {
  return kinds.some((kind) => (kind === 'pdf' ? ext === 'pdf' : IMAGE_EXTENSIONS.includes(ext)));
}

function kindMessage(kinds: MediaKind[]): string {
  return kinds.length === 1 && kinds[0] === 'pdf'
    ? 'Hier ist nur ein PDF erlaubt.'
    : kinds.length === 1
      ? 'Hier ist nur ein Bild (JPEG, PNG oder WebP) erlaubt.'
      : 'Hier ist nur ein Bild oder PDF erlaubt.';
}

/** Checks the source, resolves an upload and works out target name and files to remove. */
export async function resolveMedia(
  ctx: ToolContext,
  source: Snapshot,
  options: MediaOptions,
): Promise<ResolvedMedia> {
  const parsed = mediaInputSchema.safeParse(options.input);
  if (!parsed.success)
    return { ok: false, message: `${options.field}: bitte uploadId oder file angeben.` };
  const { uploadId, file } = parsed.data;
  if (Boolean(uploadId) === Boolean(file)) {
    return {
      ok: false,
      message: `${options.field}: bitte genau eines von uploadId oder file angeben.`,
    };
  }
  if (file) {
    // A live file the draft deleted (an image a save dropped) comes back from live, so sending the
    // earlier structure again undoes the change.
    const live = (await exists(source, file)) ? undefined : await liveBytes(ctx, file);
    const restore = live ? [{ path: file, content: live }] : [];
    return { ok: true, ref: file, extraFiles: restore, removeFiles: [] };
  }

  const upload = await resolveUpload(ctx.uploads, uploadId ?? '', ctx.config.editor);
  if (!upload.ok) {
    if (upload.usedAs && (await exists(source, upload.usedAs))) {
      const note = `Die Datei liegt schon im Entwurf als ${upload.usedAs}; verwende file: "${upload.usedAs}".`;
      return { ok: false, message: `${upload.message} ${note}` };
    }
    return { ok: false, message: upload.message };
  }
  if (!allowed(options.kinds, upload.ext)) {
    return { ok: false, message: `${options.field}: ${kindMessage(options.kinds)}` };
  }
  const bytes = await ctx.uploads.bytes(uploadId ?? '', 'file');
  if (!bytes) return { ok: false, message: MISSING_UPLOAD };
  const kept = new Set(options.kept ?? []);
  const usedElsewhere = (stem: string) =>
    KNOWN_EXTENSIONS.some((ext) => kept.has(`media/${stem}.${ext}`));
  const base =
    options.stem ?? (options.main ? options.entryId : `${options.entryId}-${options.field}`);
  let name = base;
  for (let n = 2; usedElsewhere(name); n += 1) name = `${base}-${n}`;
  const ref = `media/${name}.${upload.ext}`;
  // `media/<name>.*` may already be referenced by another entry whose file happens to have this
  // name (same id, or a file named after something else); replacing or deleting it would break it.
  const owners = await (options.owners ?? ownersLookup(source))();
  for (const ext of KNOWN_EXTENSIONS) {
    const path = `media/${name}.${ext}`;
    const other = otherOwner(owners, path, options.owner);
    if (!other) continue;
    const shared = owners.get(path)?.has(options.owner) === true;
    const message = shared
      ? `Die Datei ${path} dieses Eintrags nutzt auch ${ownerLabel(other)}; ein neues Bild würde dort mit ersetzt. Bitte dort zuerst eine andere Datei eintragen, dann erneut speichern.`
      : takenMessage(path, other);
    return { ok: false, message: `${options.field}: ${message}` };
  }
  const removeFiles: string[] = [];
  for (const ext of KNOWN_EXTENSIONS) {
    const other = `media/${name}.${ext}`;
    if (other !== ref && (await exists(source, other))) removeFiles.push(other);
  }
  return {
    ok: true,
    ref,
    extraFiles: [{ path: ref, content: bytes }],
    removeFiles,
    uploadId,
  };
}

export type MediaMoves =
  | { ok: true; moves: { from: string; to: string }[] }
  | { ok: false; message: string };

/**
 * Media files to rename with an entry's id: files named after the id (`<id>.<ext>`,
 * `<id>-<field>.<ext>`) that only this entry references. Files another entry also uses keep their
 * name. Refused when the new name is referenced by another entry.
 */
export async function planMediaRename(
  source: ContentSource,
  collection: CollectionName,
  id: string,
  newId: string,
): Promise<MediaMoves> {
  const owners = await mediaOwners(source);
  const self = mediaOwner(collection, id);
  const moves: { from: string; to: string }[] = [];
  for (const [path, set] of [...owners].toSorted(([a], [b]) => a.localeCompare(b))) {
    if (!set.has(self) || set.size > 1) continue;
    const match = /^media\/([a-z0-9-]+)\.([a-z]+)$/.exec(path);
    const stem = match?.[1] ?? '';
    if (stem !== id && !stem.startsWith(`${id}-`)) continue;
    if (!(await exists(source, path))) continue;
    const to = `media/${newId}${stem.slice(id.length)}.${match?.[2] ?? ''}`;
    const other = otherOwner(owners, to, self);
    if (other) {
      return {
        ok: false,
        message: `Die Datei ${path} hieße unter der neuen ID ${to}, diesen Namen hat aber schon ${ownerLabel(other)}. Bitte eine andere newId wählen.`,
      };
    }
    moves.push({ from: path, to });
  }
  return { ok: true, moves };
}
