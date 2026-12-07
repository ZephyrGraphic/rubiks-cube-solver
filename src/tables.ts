// Move tables and pruning tables for Kociemba two-phase solver.
// Built deterministically at startup using typed arrays and BFS.

import { ALL_MOVES } from './cube.ts';
import { buildFlipSliceTwistPrun, buildSymTables } from './sym.ts';

export const N_TWIST = 2187;       // 3^7
export const N_FLIP = 2048;        // 2^11
export const N_SLICE = 495;        // C(12, 4)
export const N_SLICE_SORTED = 11880; // 495 * 24
export const N_CP = 40320;         // 8!
export const N_UDEP = 40320;       // 8!
export const N_SLICE_PERM = 24;    // 4!
export const N_CCOMB = 70;         // C(8, 4)

// Phase 2 allowed moves in 0..17 move numbering: U, U2, U', R2, F2, D, D2, D', L2, B2
export const P2_MOVES: readonly number[] = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
export const P2_FACE: readonly number[] = [0, 0, 0, 1, 2, 3, 3, 3, 4, 5];

// Precomputed binomial coefficients C(n, k)
const C_NK: number[][] = (() => {
  const c: number[][] = Array.from({ length: 13 }, () => new Array<number>(5).fill(0));
  for (let n = 0; n <= 12; n++) {
    c[n][0] = 1;
    for (let k = 1; k <= 4 && k <= n; k++) {
      c[n][k] = c[n - 1][k - 1] + c[n - 1][k];
    }
  }
  return c;
})();

const FACT: readonly number[] = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];

// --- Coordinate encoders / decoders ---

export function getTwist(co: ArrayLike<number>): number {
  let ret = 0;
  for (let i = 0; i < 7; i++) ret = ret * 3 + co[i];
  return ret;
}

function setTwist(co: Uint8Array, twist: number): void {
  let parity = 0;
  let t = twist;
  for (let i = 6; i >= 0; i--) {
    const v = t % 3;
    co[i] = v;
    parity += v;
    t = (t / 3) | 0;
  }
  co[7] = (3 - (parity % 3)) % 3;
}

export function getFlip(eo: ArrayLike<number>): number {
  let ret = 0;
  for (let i = 0; i < 11; i++) ret = (ret << 1) | eo[i];
  return ret;
}

function setFlip(eo: Uint8Array, flip: number): void {
  let parity = 0;
  let f = flip;
  for (let i = 10; i >= 0; i--) {
    const v = f & 1;
    eo[i] = v;
    parity ^= v;
    f >>= 1;
  }
  eo[11] = parity;
}

// UD-slice combination: 0 when edges 8, 9, 10, 11 occupy positions 8, 9, 10, 11.
export function getSlice(ep: ArrayLike<number>): number {
  let idx = 0;
  let k = 4;
  for (let i = 11; i >= 0; i--) {
    if (ep[i] >= 8) {
      k--;
    } else if (k > 0) {
      idx += C_NK[i][k - 1];
    }
  }
  // Solved cube has ep[8..11] >= 8, so idx = 0!
  // Let's double check: i=11..8: k goes 4->3->2->1->0, then i=7..0: k===0 so nothing added. idx = 0.
  return idx;
}

function setSlice(ep: Uint8Array, slice: number): void {
  let idx = slice;
  let k = 4;
  let sliceEdge = 8;
  let otherEdge = 0;
  for (let i = 11; i >= 0; i--) {
    if (k > 0 && idx < C_NK[i][k - 1]) {
      // Wait: in getSlice, when ep[i] < 8 we added C_NK[i][k-1].
      // Wait: if ep[i] >= 8, we did NOT add C_NK[i][k-1], and remaining sum <= C(i, k) - C(i, k-1)?
      // Let's verify exact bijection:
      // Actually in getSlice: if ep[i] >= 8, we add 0 and k->k-1.
      // Maximum value when ep[i] >= 8 is C(i, k-1) - 1!
      // Wait: C(i, k-1) is the number of ways to place k-1 items in 0..i-1.
      // Yes! If we place an item at i, there are C(i, k-1) ways to place the remaining k-1 items in 0..i-1,
      // with indices 0 .. C(i, k-1) - 1.
      // If we do NOT place an item at i, we add C(i, k-1), and remaining indices are C(i, k-1) .. C(i+1, k) - 1.
      ep[i] = sliceEdge++;
      k--;
    } else {
      if (k > 0) idx -= C_NK[i][k - 1];
      ep[i] = otherEdge++;
    }
  }
}

// Permutation encoding (Lehmer code) for n <= 8 elements with values 0..n-1.
export function encodePerm(arr: ArrayLike<number>, offset: number, n: number): number {
  let idx = 0;
  for (let i = 0; i < n - 1; i++) {
    let smaller = 0;
    const v = arr[offset + i];
    for (let j = i + 1; j < n; j++) {
      if (arr[offset + j] < v) smaller++;
    }
    idx = idx * (n - i) + smaller;
  }
  return idx;
}

function decodePerm(out: Uint8Array, offset: number, n: number, idx: number): void {
  const used = new Uint8Array(n);
  let rem = idx;
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    let q = (rem / f) | 0;
    rem -= q * f;
    let v = 0;
    while (true) {
      if (!used[v]) {
        if (q === 0) break;
        q--;
      }
      v++;
    }
    used[v] = 1;
    out[offset + i] = v;
  }
}

export function getCp(cp: ArrayLike<number>): number {
  return encodePerm(cp, 0, 8);
}

export function getUdep(ep: ArrayLike<number>): number {
  return encodePerm(ep, 0, 8);
}

export function getSlicePerm(ep: ArrayLike<number>): number {
  // ep[8..11] contain values 8..11
  let idx = 0;
  for (let i = 0; i < 3; i++) {
    let smaller = 0;
    const v = ep[8 + i];
    for (let j = i + 1; j < 4; j++) {
      if (ep[8 + j] < v) smaller++;
    }
    idx = idx * (4 - i) + smaller;
  }
  return idx;
}

// Combined UD-slice combination + permutation of the 4 slice edges (8..11).
// When slice === 0 (G1 state), getSliceSorted(ep) === getSlicePerm(ep) (0..23).
export function getSliceSorted(ep: ArrayLike<number>): number {
  const slice = getSlice(ep);
  let p0 = 0, p1 = 0, p2 = 0, p3 = 0;
  let c = 0;
  for (let i = 0; i < 12; i++) {
    const v = ep[i];
    if (v >= 8) {
      if (c === 0) p0 = v;
      else if (c === 1) p1 = v;
      else if (c === 2) p2 = v;
      else p3 = v;
      c++;
    }
  }
  let s0 = 0;
  if (p1 < p0) s0++;
  if (p2 < p0) s0++;
  if (p3 < p0) s0++;
  let s1 = 0;
  if (p2 < p1) s1++;
  if (p3 < p1) s1++;
  const s2 = p3 < p2 ? 1 : 0;
  return slice * 24 + ((s0 * 3 + s1) * 2 + s2);
}

function setSliceSorted(ep: Uint8Array, ss: number): void {
  let idx = (ss / 24) | 0;
  const perm = ss - idx * 24;
  const p4 = new Uint8Array(4);
  decodePerm(p4, 0, 4, perm);
  let k = 4;
  let otherEdge = 0;
  for (let i = 11; i >= 0; i--) {
    if (k > 0 && idx < C_NK[i][k - 1]) {
      k--;
      ep[i] = p4[k] + 8;
    } else {
      if (k > 0) idx -= C_NK[i][k - 1];
      ep[i] = otherEdge++;
    }
  }
}

// Corner combination: positions of U-corners (0, 1, 2, 3) among 0..7.
// 0 when cp[0..3] < 4 (solved state).
export function getCComb(cp: ArrayLike<number>): number {
  let idx = 0;
  let k = 4;
  for (let i = 7; i >= 0; i--) {
    if (cp[i] >= 4) {
      k--;
    } else if (k > 0) {
      idx += C_NK[i][k - 1];
    }
  }
  return idx;
}

function setCComb(cp: Uint8Array, ccomb: number): void {
  let idx = ccomb;
  let k = 4;
  let dCorner = 4;
  let uCorner = 0;
  for (let i = 7; i >= 0; i--) {
    if (k > 0 && idx < C_NK[i][k - 1]) {
      cp[i] = dCorner++;
      k--;
    } else {
      if (k > 0) idx -= C_NK[i][k - 1];
      cp[i] = uCorner++;
    }
  }
}

// --- Table container ---

export interface SolverTables {
  // Phase 1 move tables (18 moves)
  twistMove: Uint16Array;       // N_TWIST * 18
  flipMove: Uint16Array;        // N_FLIP * 18
  sliceMove: Uint16Array;       // N_SLICE * 18
  sliceSortedMove: Uint16Array; // N_SLICE_SORTED * 18
  cpMove1: Uint16Array;         // N_CP * 18

  // Phase 1 L2-cache pre-filter pruning tables (1 MB each) + full 3-coord symmetry table (67 MiB)
  sliceTwistPrun: Uint8Array;   // N_SLICE * N_TWIST
  sliceFlipPrun: Uint8Array;    // N_SLICE * N_FLIP
  flipSliceRawToSym: Int32Array;
  twistConj: Uint16Array;
  flipSliceTwistPrun: Uint8Array;

  // Phase 2 move tables (10 moves)
  cpMove2: Uint16Array;        // N_CP * 10
  udepMove2: Uint16Array;      // N_UDEP * 10
  slicePermMove2: Uint8Array;  // N_SLICE_PERM * 10
  cCombMove2: Uint8Array;      // N_CCOMB * 10
  cpToCComb: Uint8Array;       // N_CP -> N_CCOMB

  // Phase 2 pruning tables
  sliceCpPrun: Uint8Array;     // N_SLICE_PERM * N_CP
  sliceUdepPrun: Uint8Array;   // N_SLICE_PERM * N_UDEP
  cCombUdepPrun: Uint8Array;   // N_CCOMB * N_UDEP
}

function buildMoveTablesPhase1(): {
  twistMove: Uint16Array;
  flipMove: Uint16Array;
  sliceMove: Uint16Array;
  sliceSortedMove: Uint16Array;
} {
  const twistMove = new Uint16Array(N_TWIST * 18);
  const co = new Uint8Array(8);
  const co2 = new Uint8Array(8);
  for (let t = 0; t < N_TWIST; t++) {
    setTwist(co, t);
    const base = t * 18;
    for (let m = 0; m < 18; m++) {
      const mv = ALL_MOVES[m];
      for (let i = 0; i < 8; i++) {
        co2[i] = (co[mv.cp[i]] + mv.co[i]) % 3;
      }
      twistMove[base + m] = getTwist(co2);
    }
  }

  const flipMove = new Uint16Array(N_FLIP * 18);
  const eo = new Uint8Array(12);
  const eo2 = new Uint8Array(12);
  for (let fl = 0; fl < N_FLIP; fl++) {
    setFlip(eo, fl);
    const base = fl * 18;
    for (let m = 0; m < 18; m++) {
      const mv = ALL_MOVES[m];
      for (let i = 0; i < 12; i++) {
        eo2[i] = (eo[mv.ep[i]] + mv.eo[i]) & 1;
      }
      flipMove[base + m] = getFlip(eo2);
    }
  }

  const sliceMove = new Uint16Array(N_SLICE * 18);
  const ep = new Uint8Array(12);
  const ep2 = new Uint8Array(12);
  for (let sl = 0; sl < N_SLICE; sl++) {
    setSlice(ep, sl);
    const base = sl * 18;
    for (let m = 0; m < 18; m++) {
      const mv = ALL_MOVES[m];
      for (let i = 0; i < 12; i++) {
        ep2[i] = ep[mv.ep[i]];
      }
      sliceMove[base + m] = getSlice(ep2);
    }
  }

  const sliceSortedMove = new Uint16Array(N_SLICE_SORTED * 18);
  for (let ss = 0; ss < N_SLICE_SORTED; ss++) {
    setSliceSorted(ep, ss);
    const base = ss * 18;
    for (let m = 0; m < 18; m++) {
      const mv = ALL_MOVES[m];
      for (let i = 0; i < 12; i++) {
        ep2[i] = ep[mv.ep[i]];
      }
      sliceSortedMove[base + m] = getSliceSorted(ep2);
    }
  }

  return { twistMove, flipMove, sliceMove, sliceSortedMove };
}

function buildMoveTablesPhase2(): {
  cpMove1: Uint16Array;
  cpMove2: Uint16Array;
  udepMove2: Uint16Array;
  slicePermMove2: Uint8Array;
  cCombMove2: Uint8Array;
  cpToCComb: Uint8Array;
} {
  const cpMove1 = new Uint16Array(N_CP * 18);
  const cpMove2 = new Uint16Array(N_CP * 10);
  const cpToCComb = new Uint8Array(N_CP);
  const arr8 = new Uint8Array(8);
  const out8 = new Uint8Array(8);

  for (let idx = 0; idx < N_CP; idx++) {
    decodePerm(arr8, 0, 8, idx);
    cpToCComb[idx] = getCComb(arr8);
    const base1 = idx * 18;
    for (let m = 0; m < 18; m++) {
      const mv = ALL_MOVES[m].cp;
      for (let i = 0; i < 8; i++) out8[i] = arr8[mv[i]];
      cpMove1[base1 + m] = encodePerm(out8, 0, 8);
    }
    const base2 = idx * 10;
    for (let k = 0; k < 10; k++) {
      cpMove2[base2 + k] = cpMove1[base1 + P2_MOVES[k]];
    }
  }

  const udepMove2 = new Uint16Array(N_UDEP * 10);
  for (let idx = 0; idx < N_UDEP; idx++) {
    decodePerm(arr8, 0, 8, idx);
    const base = idx * 10;
    for (let k = 0; k < 10; k++) {
      const mv = ALL_MOVES[P2_MOVES[k]].ep;
      for (let i = 0; i < 8; i++) out8[i] = arr8[mv[i]];
      udepMove2[base + k] = encodePerm(out8, 0, 8);
    }
  }

  const slicePermMove2 = new Uint8Array(N_SLICE_PERM * 10);
  const arr4 = new Uint8Array(4);
  const out4 = new Uint8Array(4);
  for (let idx = 0; idx < N_SLICE_PERM; idx++) {
    decodePerm(arr4, 0, 4, idx);
    const base = idx * 10;
    for (let k = 0; k < 10; k++) {
      const mv = ALL_MOVES[P2_MOVES[k]].ep;
      for (let i = 0; i < 4; i++) out4[i] = arr4[mv[8 + i] - 8];
      slicePermMove2[base + k] = encodePerm(out4, 0, 4);
    }
  }

  const cCombMove2 = new Uint8Array(N_CCOMB * 10);
  for (let idx = 0; idx < N_CCOMB; idx++) {
    setCComb(arr8, idx);
    const base = idx * 10;
    for (let k = 0; k < 10; k++) {
      const mv = ALL_MOVES[P2_MOVES[k]].cp;
      for (let i = 0; i < 8; i++) out8[i] = arr8[mv[i]];
      cCombMove2[base + k] = getCComb(out8);
    }
  }

  return { cpMove1, cpMove2, udepMove2, slicePermMove2, cCombMove2, cpToCComb };
}

function buildPrun2D(
  nA: number,
  nB: number,
  nMoves: number,
  moveA: Uint16Array | Uint8Array,
  moveB: Uint16Array | Uint8Array,
): Uint8Array {
  const total = nA * nB;
  const prun = new Uint8Array(total);
  prun.fill(255);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;
  prun[0] = 0;
  queue[tail++] = 0;

  while (head < tail) {
    const cur = queue[head++];
    const dist = prun[cur] + 1;
    const a = (cur / nB) | 0;
    const b = cur - a * nB;
    const baseA = a * nMoves;
    const baseB = b * nMoves;
    for (let m = 0; m < nMoves; m++) {
      const next = moveA[baseA + m] * nB + moveB[baseB + m];
      if (prun[next] === 255) {
        prun[next] = dist;
        queue[tail++] = next;
      }
    }
  }
  return prun;
}

// Fast flat-packed move tables for applying 18 moves directly to cp[8] and ep[12] during Phase 1 leaf evaluation.
export const MOVE_CP_FLAT: Uint8Array = (() => {
  const arr = new Uint8Array(18 * 8);
  for (let m = 0; m < 18; m++) {
    for (let i = 0; i < 8; i++) arr[m * 8 + i] = ALL_MOVES[m].cp[i];
  }
  return arr;
})();

export const MOVE_EP_FLAT: Uint8Array = (() => {
  const arr = new Uint8Array(18 * 12);
  for (let m = 0; m < 18; m++) {
    for (let i = 0; i < 12; i++) arr[m * 12 + i] = ALL_MOVES[m].ep[i];
  }
  return arr;
})();

let cachedTables: SolverTables | null = null;

export function getTables(): SolverTables {
  if (cachedTables !== null) return cachedTables;

  const { twistMove, flipMove, sliceMove, sliceSortedMove } = buildMoveTablesPhase1();
  const { cpMove1, cpMove2, udepMove2, slicePermMove2, cCombMove2, cpToCComb } = buildMoveTablesPhase2();

  const sliceTwistPrun = buildPrun2D(N_SLICE, N_TWIST, 18, sliceMove, twistMove);
  const sliceFlipPrun = buildPrun2D(N_SLICE, N_FLIP, 18, sliceMove, flipMove);
  const sym = buildSymTables(twistMove, flipMove, sliceMove);
  const flipSliceTwistPrun = buildFlipSliceTwistPrun(sym, twistMove, 8);

  const sliceCpPrun = buildPrun2D(N_SLICE_PERM, N_CP, 10, slicePermMove2, cpMove2);
  const sliceUdepPrun = buildPrun2D(N_SLICE_PERM, N_UDEP, 10, slicePermMove2, udepMove2);
  const cCombUdepPrun = buildPrun2D(N_CCOMB, N_UDEP, 10, cCombMove2, udepMove2);

  cachedTables = {
    twistMove,
    flipMove,
    sliceMove,
    sliceSortedMove,
    cpMove1,
    sliceTwistPrun,
    sliceFlipPrun,
    flipSliceRawToSym: sym.flipSliceRawToSym,
    twistConj: sym.twistConj,
    flipSliceTwistPrun,
    cpMove2,
    udepMove2,
    slicePermMove2,
    cCombMove2,
    cpToCComb,
    sliceCpPrun,
    sliceUdepPrun,
    cCombUdepPrun,
  };
  return cachedTables;
}
