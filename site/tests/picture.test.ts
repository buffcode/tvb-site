import { describe, expect, it } from 'vitest';
import { eventPicture, galleryPictures, SITE_PICTURES } from '../src/lib/picture.ts';

describe('eventPicture', () => {
  it('shows the tournament photo only for the youth tournament series', () => {
    expect(eventPicture('jugendturnier')).toBe(SITE_PICTURES.tournament);
    expect(eventPicture('sommerfest')).toBeUndefined();
    expect(eventPicture(undefined)).toBeUndefined();
  });
});

describe('galleryPictures', () => {
  it('gives each photo its variants, caption and a link to the largest variant', () => {
    expect(
      galleryPictures([
        { file: 'media/turnier-gallery-1.jpg', alt: 'Anpfiff' },
        { file: 'media/turnier-gallery-2.webp', alt: 'Siegerehrung', caption: 'Die Sieger' },
      ]),
    ).toEqual([
      {
        src: '/media/w800/turnier-gallery-1.webp',
        srcset:
          '/media/w800/turnier-gallery-1.webp 800w, /media/w1200/turnier-gallery-1.webp 1200w',
        alt: 'Anpfiff',
        caption: undefined,
        href: '/media/w1200/turnier-gallery-1.webp',
      },
      {
        src: '/media/w800/turnier-gallery-2.webp',
        srcset:
          '/media/w800/turnier-gallery-2.webp 800w, /media/w1200/turnier-gallery-2.webp 1200w',
        alt: 'Siegerehrung',
        caption: 'Die Sieger',
        href: '/media/w1200/turnier-gallery-2.webp',
      },
    ]);
  });

  it('is empty without a gallery', () => {
    expect(galleryPictures(undefined)).toEqual([]);
  });
});
