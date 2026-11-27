// Faster drop-in for makefun-diff 1.0.0.
//
// The reference (vendor/makefun-diff/index.js) runs Myers's greedy search with
// one heap object per (d, k) cell, a linked list of components per path, and
// fresh strings for every line. This module returns the same answer by the same
// rule, faster, in three ways:
//
//  1. Lines are interned to small integers once per case (one shared Map for
//     both texts). The low bit marks a final line with no newline, so two
//     lines are equal exactly when their ids are equal, and the search
//     compares integers instead of strings.
//  2. The search keeps its V arrays in one flat Int32Array (layer d at offset
//     d*d, entry k at k+d), written fully per layer, with -1 for an
//     unreachable diagonal. No object is allocated per cell.
//  3. The edit script is recovered by walking the stored layers back down:
//     at (d, k) the step is a deletion exactly when the reference search
//     takes it (the deletion's furthest point reaches at least as far into
//     the old text as the insertion's, ties and the edge cases included),
//     and the kept lines between two steps are the snake the layer's
//     endpoint implies. No line is compared again while backtracking.
//
// The patch writer is the reference's own rule, ported: common prefix, then
// common suffix, then the search; hunks of up to 3 kept lines around each
// change run, runs at most 6 kept lines apart sharing a hunk; a line with
// no trailing newline is written with one and followed by "%".

const FORMAT = 'makefun-diff/1';
const CONTEXT = 3;

const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/** Flat scratch buffers for the V history, reused across cases (working memory
 * only). The 16-bit buffer halves the history's memory traffic: the search's
 * x values never exceed the middle slices' lengths, and the generator draws
 * 20,000 to 40,000 lines, so they fit; longer inputs fall back to 32-bit.
 * Values are stored plus one, so 0 means an unreachable diagonal in both. */
let buf16 = new Uint16Array(1 << 20);
let buf32 = new Int32Array(1 << 20);
let vs = buf16;
function ensureVs(n) {
  if (vs.length < n) {
    let cap = vs.length;
    while (cap < n) cap *= 2;
    const next = vs instanceof Uint16Array ? new Uint16Array(cap) : new Int32Array(cap);
    next.set(vs);
    vs = next;
    if (vs instanceof Uint16Array) buf16 = vs;
    else buf32 = vs;
  }
}

/** Split a text into its lines without building line strings: parts from split, plus ids. */
function linesOf(text, map) {
  const parts = text.split('\n');
  const endsWithNL = text !== '' && text.charCodeAt(text.length - 1) === 10;
  const n = text === '' ? 0 : endsWithNL ? parts.length - 1 : parts.length;
  const ids = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const part = parts[i];
    let id = map.get(part);
    if (id === undefined) {
      id = map.size;
      map.set(part, id);
    }
    // Low bit 1 only for a final line with no newline: such a line differs
    // from the same content with a newline.
    ids[i] = (id << 1) | (i === n - 1 && !endsWithNL ? 1 : 0);
  }
  return { parts, n, ids, endsWithNL };
}

/**
 * Myers's greedy search on the middle slices, exactly the reference's rule.
 * Returns { D, k } with the first d that reaches both ends, or D 0 when both
 * slices are empty. The V history stays in `vs` for backtracking.
 *
 * Per cell the reference chooses the deletion when its furthest point reaches
 * at least as far into the old text as the insertion's; with the candidates
 * as x values (deletion's x1 + 1, insertion's x2, -1 when unusable) that is
 * the larger, the deletion winning ties. The edge diagonals take only one
 * candidate, so they run outside the interior loop; only the final diagonal
 * k = N - M can reach both ends, so only it is tested.
 */
function search(a, b, N, M) {
  if (N === 0 && M === 0) return { D: 0, k: 0 };
  // Rebind after every ensureVs: growing the history replaces the buffer.
  let V = vs;
  // d = 0: the common prefix snake from (0, 0).
  let x = 0;
  let y = 0;
  while (x < N && y < M && a[x] === b[y]) {
    x++;
    y++;
  }
  V[0] = x + 1;
  if (x === N && y === M) return { D: 0, k: 0 };
  const kEnd = N - M;
  for (let d = 1; ; d++) {
    ensureVs((d + 1) * (d + 1));
    V = vs;
    const off = d * d;
    const poff = (d - 1) * (d - 1);
    // k = -d: insertion only, from V[d-1][1-d] at poff.
    {
      const x2 = V[poff] - 1;
      let nx = x2 >= 0 && x2 + d <= M ? x2 : -1;
      if (nx < 0) {
        V[off] = 0;
      } else {
        let ny = nx + d;
        while (nx + 4 <= N && ny + 4 <= M && a[nx] === b[ny] && a[nx + 1] === b[ny + 1] && a[nx + 2] === b[ny + 2] && a[nx + 3] === b[ny + 3]) {
          nx += 4;
          ny += 4;
        }
        while (nx < N && ny < M && a[nx] === b[ny]) {
          nx++;
          ny++;
        }
        V[off] = nx + 1;
        if (kEnd === -d && nx === N) return { D: d, k: -d };
      }
    }
    // Interior diagonals: both candidates.
    let i1 = poff;
    let i2 = poff + 2;
    let w = off + 2;
    for (let k = -d + 2; k <= d - 2; k += 2, i1 += 2, i2 += 2, w += 2) {
      const x1 = V[i1] - 1;
      const x2 = V[i2] - 1;
      const delX = x1 >= 0 && x1 < N ? x1 + 1 : -1;
      const addX = x2 >= 0 && x2 - k <= M ? x2 : -1;
      let nx = delX >= addX ? delX : addX;
      if (nx < 0) {
        V[w] = 0;
        continue;
      }
      let ny = nx - k;
      while (nx + 4 <= N && ny + 4 <= M && a[nx] === b[ny] && a[nx + 1] === b[ny + 1] && a[nx + 2] === b[ny + 2] && a[nx + 3] === b[ny + 3]) {
        nx += 4;
        ny += 4;
      }
      while (nx < N && ny < M && a[nx] === b[ny]) {
        nx++;
        ny++;
      }
      V[w] = nx + 1;
      if (k === kEnd && nx === N) return { D: d, k };
    }
    // k = d: deletion only, from V[d-1][d-1] at poff + 2d - 2.
    {
      const x1 = V[poff + 2 * d - 2] - 1;
      let nx = x1 >= 0 && x1 < N ? x1 + 1 : -1;
      if (nx < 0) {
        V[off + 2 * d] = 0;
      } else {
        let ny = nx - d;
        while (nx + 4 <= N && ny + 4 <= M && a[nx] === b[ny] && a[nx + 1] === b[ny + 1] && a[nx + 2] === b[ny + 2] && a[nx + 3] === b[ny + 3]) {
          nx += 4;
          ny += 4;
        }
        while (nx < N && ny < M && a[nx] === b[ny]) {
          nx++;
          ny++;
        }
        V[off + 2 * d] = nx + 1;
        if (kEnd === d && nx === N) return { D: d, k: d };
      }
    }
  }
}

/** Recover the edit script's runs from the stored V history. */
function backtrack(N, M, D, kFinal) {
  const rev = [];
  let x = N;
  let y = M;
  let k = kFinal;
  for (let d = D; d >= 1; d--) {
    const poff = (d - 1) * (d - 1);
    const x1 = k > -d ? vs[poff + k + d - 2] - 1 : -1;
    const x2 = k < d ? vs[poff + k + d] - 1 : -1;
    const canDel = x1 >= 0 && x1 < N;
    const canAdd = x2 >= 0 && x2 - k <= M;
    let isDel;
    if (k === -d) isDel = false;
    else if (k === d) isDel = true;
    else if (canDel && (!canAdd || x1 >= x2 - 1)) isDel = true;
    else isDel = false;
    if (isDel) {
      const px = x1;
      const keep = x - (px + 1);
      if (keep > 0) rev.push([KEEP, keep]);
      rev.push([DELETE, 1]);
      x = px;
      y = px - (k - 1);
      k = k - 1;
    } else {
      const px = x2;
      const keep = x - px;
      if (keep > 0) rev.push([KEEP, keep]);
      rev.push([INSERT, 1]);
      x = px;
      y = px - (k + 1);
      k = k + 1;
    }
  }
  if (x > 0) rev.push([KEEP, x]);
  rev.reverse();
  // Merge neighbours of one kind.
  const runs = [];
  for (const [kind, count] of rev) {
    const last = runs[runs.length - 1];
    if (last !== undefined && last[0] === kind) last[1] += count;
    else runs.push([kind, count]);
  }
  return runs;
}

/** A line as the patch writes it: op, the line, a newline, "%" when it had none. */
function written(op, content, terminated) {
  return terminated ? `${op}${content}\n` : `${op}${content}\n%\n`;
}

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const map = new Map();
  const A = linesOf(input.old, map);
  const B = linesOf(input.new, map);
  const n = A.n;
  const m = B.n;
  const aIds = A.ids;
  const bIds = B.ids;
  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && aIds[prefix] === bIds[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && aIds[n - 1 - suffix] === bIds[m - 1 - suffix]) suffix++;
  const aMid = aIds.subarray(prefix, n - suffix);
  const bMid = bIds.subarray(prefix, m - suffix);
  // 16-bit history when the middle slices fit; 32-bit otherwise.
  vs = aMid.length < 65535 && bMid.length < 65535 ? buf16 : buf32;
  const { D, k } = search(aMid, bMid, aMid.length, bMid.length);
  const midRuns = backtrack(aMid.length, bMid.length, D, k);
  const runs = [];
  if (prefix > 0) runs.push([KEEP, prefix]);
  for (const r of midRuns) runs.push(r);
  if (suffix > 0) runs.push([KEEP, suffix]);

  // The change runs: each a stretch of deletions and insertions between two kept lines.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const [kind, count] of runs) {
    if (kind === KEEP) {
      o += count;
      p += count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (kind === DELETE) {
      c.dels += count;
      o += count;
      deleted += count;
    } else {
      c.ins += count;
      p += count;
      inserted += count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  const aParts = A.parts;
  const bParts = B.parts;
  const aEndsNL = A.endsWithNL;
  const bEndsNL = B.endsWithNL;
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written('=', aParts[at], at < n - 1 || aEndsNL));
      for (let i = 0; i < c.dels; i++) out.push(written('-', aParts[c.o + i], c.o + i < n - 1 || aEndsNL));
      for (let i = 0; i < c.ins; i++) out.push(written('+', bParts[c.p + i], c.p + i < m - 1 || bEndsNL));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written('=', aParts[at], at < n - 1 || aEndsNL));
  }
  return out.join('');
}
