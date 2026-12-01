import { access } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import type { ToolContext } from './context.ts';
import { resolveUpload } from './uploads.ts';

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

export type MediaInput = z.infer<typeof mediaInputSchema>;

export interface MediaOptions {
  entryId: string;
  field: string;
  input: unknown;
  kinds: MediaKind[];
  /** The entry's main media field is named `<id>.<ext>`, any other `<id>-<field>.<ext>`. */
  main?: boolean;
}

export type ResolvedMedia =
  | {
      ok: true;
      ref: string;
      extraFiles: { path: string; source: string }[];
      removeFiles: string[];
      uploadId?: string;
    }
  | { ok: false; message: string };

const IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp'];
const KNOWN_EXTENSIONS = [...IMAGE_EXTENSIONS, 'pdf'];

const exists = (path: string) =>
  access(path).then(
    () => true,
    () => false,
  );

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
  dir: string,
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
  if (file) return { ok: true, ref: file, extraFiles: [], removeFiles: [] };

  const upload = await resolveUpload(ctx.config.pocDir, uploadId ?? '', ctx.config.editor);
  if (!upload.ok) {
    if (upload.usedAs && (await exists(join(dir, upload.usedAs)))) {
      const note = `Die Datei liegt schon im Entwurf als ${upload.usedAs}; verwende file: "${upload.usedAs}".`;
      return { ok: false, message: `${upload.message} ${note}` };
    }
    return { ok: false, message: upload.message };
  }
  if (!allowed(options.kinds, upload.ext)) {
    return { ok: false, message: `${options.field}: ${kindMessage(options.kinds)}` };
  }
  const name = options.main ? options.entryId : `${options.entryId}-${options.field}`;
  const ref = `media/${name}.${upload.ext}`;
  const removeFiles: string[] = [];
  for (const ext of KNOWN_EXTENSIONS) {
    const other = `media/${name}.${ext}`;
    if (other !== ref && (await exists(join(dir, other)))) removeFiles.push(other);
  }
  return {
    ok: true,
    ref,
    extraFiles: [{ path: ref, source: upload.path }],
    removeFiles,
    uploadId,
  };
}
