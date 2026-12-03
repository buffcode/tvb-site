import { describe, expect, it } from 'vitest';
import { eventPicture, SITE_PICTURES } from '../src/lib/picture.ts';

describe('eventPicture', () => {
  it('shows the tournament photo only for the youth tournament series', () => {
    expect(eventPicture('jugendturnier')).toBe(SITE_PICTURES.tournament);
    expect(eventPicture('sommerfest')).toBeUndefined();
    expect(eventPicture(undefined)).toBeUndefined();
  });
});
