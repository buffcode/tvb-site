import { describe, expect, it } from 'vitest';
import {
  dateSchema,
  httpsUrlSchema,
  idSchema,
  imageRefSchema,
  mailAliasSchema,
  mediaRefSchema,
  photoSchema,
  seasonSchema,
  timeSchema,
  trainingSlotSchema,
} from '../src/primitives.ts';

describe('primitives', () => {
  it('accepts kebab-case ids and rejects others', () => {
    expect(idSchema.safeParse('damen-1').success).toBe(true);
    expect(idSchema.safeParse('Damen 1').success).toBe(false);
    expect(idSchema.safeParse('../etc').success).toBe(false);
  });

  it('accepts only https URLs', () => {
    expect(httpsUrlSchema.safeParse('https://hnr-handball.liga.nu/').success).toBe(true);
    expect(httpsUrlSchema.safeParse('http://example.org').success).toBe(false);
    expect(httpsUrlSchema.safeParse('javascript:alert(1)').success).toBe(false);
  });

  it('validates calendar dates', () => {
    expect(dateSchema.safeParse('2026-07-11').success).toBe(true);
    expect(dateSchema.safeParse('2026-02-30').success).toBe(false);
    expect(dateSchema.safeParse('11.07.2026').success).toBe(false);
  });

  it('validates times and seasons', () => {
    expect(timeSchema.safeParse('17:30').success).toBe(true);
    expect(timeSchema.safeParse('24:00').success).toBe(false);
    expect(seasonSchema.safeParse('2025/26').success).toBe(true);
    expect(seasonSchema.safeParse('1999/00').success).toBe(true);
    expect(seasonSchema.safeParse('2025/27').success).toBe(false);
  });

  it('accepts only the local part of a mail alias', () => {
    expect(mailAliasSchema.safeParse('jugend').success).toBe(true);
    expect(mailAliasSchema.safeParse('jugend@tvbiefang1912.de').success).toBe(false);
  });

  it('accepts only media references, images where required', () => {
    expect(mediaRefSchema.safeParse('media/turnierregeln.pdf').success).toBe(true);
    expect(mediaRefSchema.safeParse('https://example.org/a.jpg').success).toBe(false);
    expect(mediaRefSchema.safeParse('media/../x.pdf').success).toBe(false);
    expect(imageRefSchema.safeParse('media/team.jpg').success).toBe(true);
    expect(imageRefSchema.safeParse('media/regeln.pdf').success).toBe(false);
  });

  it('rejects a training slot that ends before it starts', () => {
    const result = trainingSlotSchema.safeParse({
      weekday: 'tue',
      start: '20:30',
      end: '19:00',
      venue: 'halle',
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['end']);
  });

  it('requires alt text on photos and rejects unknown keys', () => {
    expect(photoSchema.safeParse({ file: 'media/team.jpg', alt: 'Mannschaftsfoto' }).success).toBe(
      true,
    );
    expect(photoSchema.safeParse({ file: 'media/team.jpg', alt: '' }).success).toBe(false);
    expect(photoSchema.safeParse({ file: 'media/team.jpg', alt: 'x', html: '<b>' }).success).toBe(
      false,
    );
  });
});
