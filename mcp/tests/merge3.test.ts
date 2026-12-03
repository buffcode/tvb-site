import { execFile, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { merge3 } from '../src/merge3.ts';
import { TEMPLATE_DIR } from './helpers.ts';

const tempDirs: string[] = [];
afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

/** What `git merge-file -p ours base theirs` makes of the three texts; a git crash throws. */
async function gitMergeFile(
  base: string,
  ours: string,
  theirs: string,
): Promise<{ ok: true; text: string } | { ok: false }> {
  const dir = await mkdtemp(join(tmpdir(), 'tvb-merge3-'));
  tempDirs.push(dir);
  const files = { base, ours, theirs };
  for (const [name, text] of Object.entries(files)) await writeFile(join(dir, name), text);
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      ['merge-file', '-p', 'ours', 'base', 'theirs'],
      { cwd: dir },
      (error, stdout) => {
        if (!error) resolve({ ok: true, text: stdout });
        else if (typeof error.code === 'number' && error.code > 0 && error.code < 128)
          resolve({ ok: false });
        else reject(error);
      },
    );
  });
}

/** One line per name. */
const joinLines = (...names: string[]) => names.map((name) => `${name}\n`).join('');

const kiga = await readFile(join(TEMPLATE_DIR, 'teams/kiga.yaml'), 'utf8');
const edit = (text: string, from: string, to: string): string => {
  if (!text.includes(from)) throw new Error(`${from} fehlt`);
  return text.replace(from, to);
};
// The commit A to revert changed `name`; base is the file after A, theirs the file before A.
const afterA = edit(kiga, 'name: KiGa-Liga', 'name: KiGa-Liga Neu');

const redirects = 'redirects:\n  - from: /alt\n    to: /neu\n';
const withA = `${redirects}  - from: /a\n    to: /pages/a\n`;

const cases: { title: string; base: string; ours: string; theirs: string; clean: boolean }[] = [
  {
    title: 'A changes name, the draft changes order',
    base: afterA,
    ours: edit(afterA, 'order: 90', 'order: 95'),
    theirs: kiga,
    clean: true,
  },
  {
    title: 'A changes name, the draft changes season two lines below',
    base: afterA,
    ours: edit(afterA, 'season: 2025/26', 'season: 2026/27'),
    theirs: kiga,
    clean: true,
  },
  {
    title: 'A changes name, the draft changes the adjacent gender',
    base: afterA,
    ours: edit(afterA, 'gender: mixed', 'gender: female'),
    theirs: kiga,
    clean: false,
  },
  {
    title: 'A changes a training slot start, the draft changes photo.alt',
    base: edit(kiga, "start: '10:00'", "start: '09:30'"),
    ours: edit(edit(kiga, "start: '10:00'", "start: '09:30'"), 'alt: Bunte', 'alt: Viele bunte'),
    theirs: kiga,
    clean: true,
  },
  {
    title: 'A and the draft both append a redirect',
    base: withA,
    ours: `${withA}  - from: /b\n    to: /pages/b\n`,
    theirs: redirects,
    clean: false,
  },
  {
    title: 'both sides make the same change',
    base: kiga,
    ours: edit(kiga, 'order: 90', 'order: 95'),
    theirs: edit(kiga, 'order: 90', 'order: 95'),
    clean: true,
  },
  {
    title: 'a change at a last line without newline',
    base: 'a\nb\nc\nd',
    ours: 'a\nb\nc\nD',
    theirs: 'A\nb\nc\nd',
    clean: true,
  },
  {
    title: 'one side inserts lines, the other deletes far away',
    base: 'a\nb\nc\nd\ne\nf\n',
    ours: 'a\nx\ny\nb\nc\nd\ne\nf\n',
    theirs: 'a\nb\nc\nd\nf\n',
    clean: true,
  },
];

describe('merge3', () => {
  for (const { title, base, ours, theirs, clean } of cases) {
    it(`${clean ? 'merges' : 'refuses'} like git merge-file: ${title}`, async () => {
      const result = merge3(base, ours, theirs);
      expect(result.ok).toBe(clean);
      expect(result).toEqual(await gitMergeFile(base, ours, theirs));
    });
  }

  it('gives up on a full rewrite of a long text quickly, as a conflict', () => {
    const base = Array.from({ length: 6000 }, (_, i) => `zeile ${i}\n`).join('');
    const rewritten = Array.from({ length: 6000 }, (_, i) => `neu ${i}\n`).join('');
    const theirs = base.replace('zeile 3000\n', 'geändert\n');
    const external = process.memoryUsage().external;
    const started = performance.now();
    expect(merge3(base, rewritten, theirs)).toEqual({ ok: false });
    expect(performance.now() - started).toBeLessThan(1000);
    // Typed arrays live outside the heap; garbage collection can only lower this.
    expect(process.memoryUsage().external - external).toBeLessThan(64 * 1024 * 1024);
  });

  it('still merges a one-line edit of a long text', () => {
    const base = Array.from({ length: 6000 }, (_, i) => `zeile ${i}\n`).join('');
    const ours = base.replace('zeile 10\n', 'oben\n');
    const theirs = base.replace('zeile 5990\n', 'unten\n');
    expect(merge3(base, ours, theirs)).toEqual({
      ok: true,
      text: ours.replace('zeile 5990\n', 'unten\n'),
    });
  });

  it('keeps the merged text of both sides', () => {
    expect(merge3(afterA, edit(afterA, 'order: 90', 'order: 95'), kiga)).toEqual({
      ok: true,
      text: edit(kiga, 'order: 90', 'order: 95'),
    });
  });

  it('agrees with git merge-file on random edits of short texts with repeated lines', () => {
    // mulberry32: a small seeded generator, the same sequence on every run.
    let state = 7;
    const random = (n: number): number => {
      state = (state + 0x6d2b79f5) | 0;
      let t = Math.imul(state ^ (state >>> 15), state | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) % n;
    };
    const mutate = (lines: string[]) => {
      const out = [...lines];
      for (let i = 0, count = 1 + random(3); i < count; i += 1) {
        const at = random(out.length + 1);
        const op = random(3);
        if (op === 0) out.splice(at, 1);
        else if (op === 1) out.splice(at, 0, `n${random(4)}`);
        else out[Math.min(at, out.length - 1)] = `c${random(3)}`;
      }
      return out;
    };
    const dir = mkdtempSync(join(tmpdir(), 'tvb-merge3-'));
    tempDirs.push(dir);
    const differing: string[] = [];
    for (let run = 0; run < 200; run += 1) {
      const base = Array.from({ length: 3 + random(12) }, () => `l${random(5)}`);
      const [b, o, t] = [base, mutate(base), mutate(base)].map((lines) =>
        lines.map((line) => `${line}\n`).join(''),
      ) as [string, string, string];
      writeFileSync(join(dir, 'base'), b);
      writeFileSync(join(dir, 'ours'), o);
      writeFileSync(join(dir, 'theirs'), t);
      let expected: { ok: true; text: string } | { ok: false };
      try {
        const text = execFileSync('git', ['merge-file', '-p', 'ours', 'base', 'theirs'], {
          cwd: dir,
          encoding: 'utf8',
        });
        expected = { ok: true, text };
      } catch (error) {
        // Exit codes 1 to 127 count the conflicts; anything else is a failure of git itself.
        const status = (error as { status?: number | null }).status;
        if (typeof status !== 'number' || status < 1 || status >= 128) throw error;
        expected = { ok: false };
      }
      if (JSON.stringify(merge3(b, o, t)) !== JSON.stringify(expected)) {
        differing.push(JSON.stringify({ b, o, t }));
      }
    }
    expect(differing).toEqual([]);
  });

  // Inputs (found with other seeds) where the diffs align repeated lines unlike xdiff. Both sides'
  // edits are in every clean result; only whether git or merge3 calls it a conflict differs.
  const knownDifferent: {
    title: string;
    base: string;
    ours: string;
    theirs: string;
    merged: { ok: true; text: string } | { ok: false };
    git: 'clean' | 'conflict';
  }[] = [
    {
      title: 'merge3 merges, git conflicts: both delete the last l0, ours also rewrites l3 l4',
      base: joinLines('l2', 'l3', 'l4', 'l4', 'l0', 'l0'),
      ours: joinLines('l2', 'c2', 'c1', 'l4', 'l0'),
      theirs: joinLines('l2', 'l3', 'l4', 'l4', 'l0'),
      merged: { ok: true, text: joinLines('l2', 'c2', 'c1', 'l4', 'l0') },
      git: 'conflict',
    },
    {
      title: 'merge3 merges, git conflicts: both drop an l2, theirs changes l1, ours the end',
      base: joinLines('l2', 'l4', 'l1', 'l0', 'l2', 'l2', 'l2', 'l2', 'l4', 'l4', 'l4', 'l4', 'l1'),
      ours: joinLines('l2', 'l4', 'l1', 'l0', 'l2', 'l2', 'l2', 'l4', 'l4', 'c2', 'l4'),
      theirs: joinLines('l2', 'l4', 'c2', 'l0', 'l2', 'l2', 'l2', 'l4', 'l4', 'l4', 'l4', 'l1'),
      merged: {
        ok: true,
        text: joinLines('l2', 'l4', 'c2', 'l0', 'l2', 'l2', 'l2', 'l4', 'l4', 'c2', 'l4'),
      },
      git: 'conflict',
    },
    {
      title: 'merge3 conflicts, git merges: an insert among repeated l4',
      base: joinLines('l2', 'l4', 'l4', 'l4', 'l0', 'l0', 'l2', 'l4', 'l2', 'l3', 'l1', 'l2'),
      ours: joinLines('l2', 'l4', 'n2', 'l4', 'l4', 'l0', 'l0', 'l2', 'l4', 'l2', 'l3', 'l1', 'l2'),
      theirs: joinLines('l2', 'c0', 'l4', 'l4', 'l0', 'c2', 'l2', 'l4', 'l2', 'l3', 'l1', 'c1'),
      merged: { ok: false },
      git: 'clean',
    },
  ];
  // `git` records what git 2.43 answered; it is documentation only, so CI does not depend on the
  // runner's git version. The merge3 result is the regression guard.
  for (const { title, base, ours, theirs, merged, git } of knownDifferent) {
    it(`pins merge3 where git 2.43 answered ${git}: ${title}`, () => {
      expect(merge3(base, ours, theirs)).toEqual(merged);
    });
  }
});
