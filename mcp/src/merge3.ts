/**
 * Three-way merge of texts, line by line, with git's merge rules: changes of the two sides that
 * overlap or touch (no unchanged line between them) conflict unless both sides changed them the
 * same way. The diffs are Myers diffs plus git's compaction of change runs, not xdiff itself, so on
 * highly repetitive text they may align differently from `git merge-file` and then give a conflict
 * where git merges, or the reverse; a clean merge never loses either side's edits. Plain TypeScript
 * without Node APIs, so it also runs in a Worker.
 */

export type Merge3Result = { ok: true; text: string } | { ok: false };

/** Lines including their line break; a last line without one stays as it is. */
function splitLines(text: string): string[] {
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

/** `base[start, end)` replaced by `lines`. */
interface Hunk {
  start: number;
  end: number;
  lines: string[];
}

/**
 * Most lines a diff may delete and insert in total. Myers keeps one row per edit step; capped,
 * the rows take at most about 4 · MAX_EDITS² bytes (16 MB). Content files are far below that.
 */
const MAX_EDITS = 2000;

/**
 * The changes from `a` to `b` as hunks in order: a shortest edit script (Myers), compacted like git;
 * undefined when it would take more than `MAX_EDITS` deleted and inserted lines.
 */
function diff(a: string[], b: string[]): Hunk[] | undefined {
  const n = a.length;
  const m = b.length;
  const max = Math.min(n + m, MAX_EDITS);
  const offset = max + 1;
  const v = new Int32Array(2 * max + 3);
  // trace[d] holds the diagonals -d..d of `v` before step d, diagonal k at index k + d.
  const trace: Int32Array[] = [];
  let done = false;
  search: for (let d = 0; d <= max; d += 1) {
    trace.push(v.slice(offset - d, offset + d + 1));
    for (let k = -d; k <= d; k += 2) {
      let x =
        k === -d || (k !== d && v[offset + k - 1]! < v[offset + k + 1]!)
          ? v[offset + k + 1]!
          : v[offset + k - 1]! + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x += 1;
        y += 1;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) {
        done = true;
        break search;
      }
    }
  }
  if (!done) return undefined;
  // Walk back through the trace and mark the deleted lines of `a` and the inserted lines of `b`.
  const changedA = Array.from({ length: n }, () => false);
  const changedB = Array.from({ length: m }, () => false);
  let x = n;
  let y = m;
  for (let d = trace.length - 1; d > 0; d -= 1) {
    const w = trace[d]!;
    const at = (k: number): number => w[k + d]!;
    const k = x - y;
    const prevK = k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1;
    const prevX = at(prevK);
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      x -= 1;
      y -= 1;
    }
    if (x === prevX) changedB[prevY] = true;
    else changedA[prevX] = true;
    x = prevX;
    y = prevY;
  }
  compact(a, changedA, changedB);
  compact(b, changedB, changedA);
  const hunks: Hunk[] = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && !changedA[i] && !changedB[j]) {
      i += 1;
      j += 1;
      continue;
    }
    const hunk: Hunk = { start: i, end: i, lines: [] };
    while (i < n && changedA[i]) i += 1;
    while (j < m && changedB[j]) hunk.lines.push(b[j++]!);
    hunk.end = i;
    hunks.push(hunk);
  }
  return hunks;
}

/** A run of changed lines `[start, end)`; runs of one file are separated by one unchanged line. */
interface Group {
  start: number;
  end: number;
}

const marked = (marks: boolean[], index: number): boolean =>
  index >= 0 && index < marks.length && marks[index]!;

/** The run of `marks` starting at `start`. */
function groupAt(marks: boolean[], start: number): Group {
  let end = start;
  while (marked(marks, end)) end += 1;
  return { start, end };
}

/** Moves `g` to the run before it. */
function previous(marks: boolean[], g: Group): void {
  g.end = g.start - 1;
  g.start = g.end;
  while (marked(marks, g.start - 1)) g.start -= 1;
}

/** Moves `g` to the run after it. */
function following(marks: boolean[], g: Group): void {
  g.start = g.end + 1;
  g.end = g.start;
  while (marked(marks, g.end)) g.end += 1;
}

/**
 * Slides each run of changed lines of `lines` to the place git's diff (`xdl_change_compact`, without
 * the indent heuristic) puts it: runs merge with neighbours where they can, and a run that can move
 * ends where it lines up with a change in the other file, else as far down as possible. Runs of
 * the two files pair up in order: they are separated by single unchanged lines.
 */
function compact(lines: string[], changed: boolean[], other: boolean[]): void {
  const n = lines.length;
  const slideUp = (g: Group): boolean => {
    if (g.start === 0 || lines[g.start - 1] !== lines[g.end - 1]) return false;
    changed[--g.start] = true;
    changed[--g.end] = false;
    while (marked(changed, g.start - 1)) g.start -= 1;
    return true;
  };
  const slideDown = (g: Group): boolean => {
    if (g.end >= n || lines[g.start] !== lines[g.end]) return false;
    changed[g.start++] = false;
    changed[g.end++] = true;
    while (marked(changed, g.end)) g.end += 1;
    return true;
  };
  const g = groupAt(changed, 0);
  const go = groupAt(other, 0);
  for (;;) {
    if (g.end !== g.start) {
      let size: number;
      let earliestEnd: number;
      let endMatchingOther: number;
      do {
        size = g.end - g.start;
        endMatchingOther = -1;
        while (slideUp(g)) previous(other, go);
        earliestEnd = g.end;
        if (go.end > go.start) endMatchingOther = g.end;
        while (slideDown(g)) {
          following(other, go);
          if (go.end > go.start) endMatchingOther = g.end;
        }
      } while (size !== g.end - g.start);
      if (g.end !== earliestEnd && endMatchingOther !== -1) {
        while (go.end === go.start) {
          slideUp(g);
          previous(other, go);
        }
      }
    }
    if (g.end >= n) break;
    following(changed, g);
    following(other, go);
  }
}

/** `base[start, end)` with the hunks (all inside that range) applied. */
function apply(base: string[], start: number, end: number, hunks: Hunk[]): string[] {
  const out: string[] = [];
  let pos = start;
  for (const hunk of hunks) {
    out.push(...base.slice(pos, hunk.start), ...hunk.lines);
    pos = hunk.end;
  }
  out.push(...base.slice(pos, end));
  return out;
}

/** Merges the changes from `base` to `ours` and from `base` to `theirs`. */
export function merge3(base: string, ours: string, theirs: string): Merge3Result {
  const baseLines = splitLines(base);
  const [mineDiff, otherDiff] = [
    diff(baseLines, splitLines(ours)),
    diff(baseLines, splitLines(theirs)),
  ];
  // Too many changes to compare line by line: answer like a conflict.
  if (!mineDiff || !otherDiff) return { ok: false };
  const sides = [mineDiff, otherDiff] as const;
  const next = [0, 0];
  const out: string[] = [];
  let pos = 0;
  while (next[0]! < sides[0].length || next[1]! < sides[1].length) {
    const heads = [sides[0][next[0]!], sides[1][next[1]!]];
    // A group starts with the earliest hunk and takes every hunk of either side that overlaps or
    // touches it, as long as the group grows.
    const start = Math.min(...heads.map((hunk) => hunk?.start ?? Infinity));
    let end = start;
    const taken: Hunk[][] = [[], []];
    for (let grew = true; grew;) {
      grew = false;
      for (const side of [0, 1] as const) {
        const hunk = sides[side][next[side]!];
        if (hunk && hunk.start <= end) {
          taken[side]!.push(hunk);
          next[side]! += 1;
          end = Math.max(end, hunk.end);
          grew = true;
        }
      }
    }
    const [mine, other] = taken.map((hunks) => apply(baseLines, start, end, hunks));
    if (taken[0]!.length > 0 && taken[1]!.length > 0 && mine!.join('') !== other!.join('')) {
      return { ok: false };
    }
    out.push(...baseLines.slice(pos, start), ...(taken[0]!.length > 0 ? mine! : other!));
    pos = end;
  }
  out.push(...baseLines.slice(pos));
  return { ok: true, text: out.join('') };
}
