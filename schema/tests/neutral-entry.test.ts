import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = resolve(import.meta.dirname, '../src');

/** Files reachable through static imports from `entry` inside schema/src. */
function reachable(entry: string, seen = new Set<string>()): Set<string> {
  if (seen.has(entry)) return seen;
  seen.add(entry);
  const text = readFileSync(entry, 'utf8');
  for (const [, spec] of text.matchAll(/from '(\.[^']+)'/g))
    reachable(resolve(entry, '..', spec!), seen);
  return seen;
}

describe('neutral schema entry', () => {
  it('reaches no node: module from src/index.ts', () => {
    const offenders = [...reachable(resolve(SRC, 'index.ts'))].filter((file) =>
      /from 'node:/.test(readFileSync(file, 'utf8')),
    );
    expect(offenders).toEqual([]);
  });
});
