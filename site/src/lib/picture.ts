import type { Photo } from '@tvb/schema';
import { imageSrc, imageSrcset } from './images.ts';

/** Everything an <img> needs; content photos and site assets share this shape. */
export interface Picture {
  src: string;
  srcset: string;
  alt: string;
}

export const contentPicture = (photo: Photo): Picture => ({
  src: imageSrc(photo.file),
  srcset: imageSrcset(photo.file),
  alt: photo.alt,
});

/** A gallery photo: its picture, the optional caption and the link to the full-size file. */
export interface GalleryPicture extends Picture {
  caption: string | undefined;
  href: string;
}

export const galleryPictures = (gallery: readonly Photo[] | undefined): GalleryPicture[] =>
  (gallery ?? []).map((photo) => ({
    ...contentPicture(photo),
    caption: photo.caption,
    href: `/${photo.file}`,
  }));

/** Site-owned photos in public/img, shipped as <name>-800.webp and <name>-1200.webp. */
export const sitePicture = (name: string, alt: string): Picture => ({
  src: `/img/${name}-800.webp`,
  srcset: `/img/${name}-800.webp 800w, /img/${name}-1200.webp 1200w`,
  alt,
});

/** Sample photos that belong to the site, not to the content (no content field exists for them). */
export const SITE_PICTURES = {
  hero: sitePicture('wurfbewegung', 'Handballer beim Wurf in der Halle, im Hintergrund das Tor'),
  trial: sitePicture('bunte-baelle', 'Bunte Handbälle auf blauem Hallenboden vor dem Tor'),
  tournament: sitePicture('baelle-tor', 'Handbälle auf dem Hallenboden vor einem Tor'),
} satisfies Record<string, Picture>;

/** Events have no image field; only the youth tournament shows the site's tournament photo. */
export const eventPicture = (series: string | undefined): Picture | undefined =>
  series === 'jugendturnier' ? SITE_PICTURES.tournament : undefined;
