import { describe, expect, it } from 'vitest';
import { berlinToday } from '../src/index.ts';

describe('berlinToday', () => {
  it('gives the calendar day in Berlin', () => {
    expect(berlinToday(new Date('2026-12-03T23:30:00Z'))).toBe('2026-12-04');
    expect(berlinToday(new Date('2026-12-03T22:59:00Z'))).toBe('2026-12-03');
    expect(berlinToday(new Date('2026-07-01T21:59:00Z'))).toBe('2026-07-01');
    expect(berlinToday(new Date('2026-07-01T22:00:00Z'))).toBe('2026-07-02');
  });
});
