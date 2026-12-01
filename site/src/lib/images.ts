/** Widths the build renders for every content image (see integrations/content-media.ts). */
export const IMAGE_WIDTHS = [800, 1200] as const;
export type ImageWidth = (typeof IMAGE_WIDTHS)[number];

const baseName = (ref: string): string => ref.replace(/^media\//, '').replace(/\.[a-z]+$/, '');

/** URL of the WebP variant of a content image ("media/<name>.<ext>") at one width. */
export const imageVariant = (ref: string, width: ImageWidth): string =>
  `/media/w${width}/${baseName(ref)}.webp`;

export const imageSrc = (ref: string): string => imageVariant(ref, IMAGE_WIDTHS[0]);

export const imageSrcset = (ref: string): string =>
  IMAGE_WIDTHS.map((width) => `${imageVariant(ref, width)} ${width}w`).join(', ');
