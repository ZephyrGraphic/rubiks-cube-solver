// D4h (16-fold) U-D axis symmetry group for Phase 1 FlipSlice reduction.
// Reduces 2048 * 495 = 1,013,760 (flip, slice) states to 64,430 symmetry classes.

import { ALL_MOVES, FACES, createSolvedCube, fromFacelets, multiplyCubes, toFacelets, type CubieState } from './cube.ts';
import { N_FLIP, N_SLICE, N_TWIST, getFlip, getSlice, getTwist } from './tables.ts';

export const N_SYM = 16;
export const N_FLIPSLICE_SYM = 64430;

// In D4h: sym = (u4 * 4) + (f2 * 2) + lr2, where:
//   u4 in 0..3: 90-deg clockwise rotations around U-D axis (x,y,z) -> (-z,y,x)
//   f2 in 0..1: 180-deg rotation around F-B axis (x,y,z) -> (-x,-y,z)
//   lr2 in 0..1: mirror reflection across L-R plane (x,y,z) -> (-x,y,z)
//
// For any cube C and symmetry S in D4h, we define conjugation conj(C, S) = S^-1 * C * S.
// For pure rotations (lr2 = 0), facelet transformation directly produces a valid cube.
// For mirror reflection S_LR2:
//   Corners map: URF(0)<->UFL(1), ULB(2)<->UBR(3), DFR(4)<->DLF(5), DBL(6)<->DRB(7)
//   Corner orientation negates: co' = (3 - co) % 3
//   Edges map: UR(0)<->UL(2), UF(1)<->UF(1), UB(3)<->UB(3), DR(4)<->DL(6), DF(5)<->DF(5), DB(7)<->DB(7), FR(8)<->FL(9), BL(10)<->BR(11)
//   Edge orientation is preserved (U/D and F/B axes are preserved by L<->R reflection)!

const LR2_CP = [1, 0, 3, 2, 5, 4, 7, 6];
const LR2_EP = [2, 1, 0, 3, 6, 5, 4, 7, 9, 8, 11, 10];
// Move map under LR2: U(0)->U'(2), U2->U2, U'->U; R<->L with inverted power; F->F', B->B', D->D'
const LR2_FACE = [0, 4, 2, 3, 1, 5];

function applyLR2Conj(c: CubieState): CubieState {
  const cp = new Uint8Array(8);
  const co = new Uint8Array(8);
  for (let i = 0; i < 8; i++) {
    const src = LR2_CP[i];
    cp[i] = LR2_CP[c.cp[src]];
    co[i] = (3 - c.co[src]) % 3;
  }
  const ep = new Uint8Array(12);
  const eo = new Uint8Array(12);
  for (let i = 0; i < 12; i++) {
    const src = LR2_EP[i];
    ep[i] = LR2_EP[c.ep[src]];
    eo[i] = c.eo[src];
  }
  return { cp, co, ep, eo };
}

function buildRotFaceletMap(
  rotFn: (x: number, y: number, z: number) => readonly [number, number, number],
  faceMap: readonly number[],
): (c: CubieState) => CubieState {
  type Vec3 = readonly [number, number, number];
  const faceBasis: readonly { n: Vec3; right: Vec3; down: Vec3 }[] = [
    { n: [0, 1, 0], right: [1, 0, 0], down: [0, 0, 1] },
    { n: [1, 0, 0], right: [0, 0, -1], down: [0, -1, 0] },
    { n: [0, 0, 1], right: [1, 0, 0], down: [0, -1, 0] },
    { n: [0, -1, 0], right: [1, 0, 0], down: [0, 0, -1] },
    { n: [-1, 0, 0], right: [0, 0, 1], down: [0, -1, 0] },
    { n: [0, 0, -1], right: [-1, 0, 0], down: [0, -1, 0] },
  ];
  const keyOf = (nx: number, ny: number, nz: number, px: number, py: number, pz: number): string =>
    `${nx},${ny},${nz}|${px},${py},${pz}`;
  const posToIdx = new Map<string, number>();
  const idxToPos: { n: Vec3; p: Vec3 }[] = new Array(54);
  for (let fi = 0; fi < 6; fi++) {
    const { n, right, down } = faceBasis[fi];
    for (let r = 0; r < 3; r++) {
      for (let col = 0; col < 3; col++) {
        const idx = fi * 9 + r * 3 + col;
        const dr = r - 1;
        const dc = col - 1;
        const p: Vec3 = [
          n[0] * 3 + right[0] * dc + down[0] * dr,
          n[1] * 3 + right[1] * dc + down[1] * dr,
          n[2] * 3 + right[2] * dc + down[2] * dr,
        ];
        idxToPos[idx] = { n, p };
        posToIdx.set(keyOf(n[0], n[1], n[2], p[0], p[1], p[2]), idx);
      }
    }
  }
  const perm = new Int32Array(54);
  for (let i = 0; i < 54; i++) {
    const { n, p } = idxToPos[i];
    const rn = rotFn(n[0], n[1], n[2]);
    const rp = rotFn(p[0], p[1], p[2]);
    const dst = posToIdx.get(keyOf(rn[0], rn[1], rn[2], rp[0], rp[1], rp[2]));
    if (dst === undefined) throw new Error(`Symmetry lookup failed at ${i}`);
    perm[i] = dst;
  }

  return (c: CubieState): CubieState => {
    const s = toFacelets(c);
    const next = new Array<string>(54);
    for (let i = 0; i < 54; i++) {
      const colIdx = FACES.indexOf(s[i]);
      next[perm[i]] = FACES[faceMap[colIdx]];
    }
    return fromFacelets(next.join(''));
  };
}

// U4: (x,y,z) -> (-z,y,x), faces: U->U, R->F, F->L, D->D, L->B, B->R
const applyU4 = buildRotFaceletMap((x, y, z) => [-z, y, x], [0, 2, 4, 3, 5, 1]);
// F2: (x,y,z) -> (-x,-y,z), faces: U->D, R->L, F->F, D->U, L->R, B->B
const applyF2 = buildRotFaceletMap((x, y, z) => [-x, -y, z], [3, 4, 2, 0, 1, 5]);

// Build cubie-level conjugation maps for all 16 symmetries by seeing how each symmetry acts on a probe cube,
// or directly composing applyU4, applyF2, applyLR2Conj.
// We represent each symmetry s in 0..15 as:
//   sym(c) = applyLR2^lr2 ( applyF2^f2 ( applyU4^u4 ( c ) ) )
// where s = u4 * 4 + f2 * 2 + lr2.

function applySymCube(c: CubieState, s: number): CubieState {
  const u4 = (s >> 2) & 3;
  const f2 = (s >> 1) & 1;
  const lr2 = s & 1;
  let cur = c;
  for (let i = 0; i < u4; i++) cur = applyU4(cur);
  if (f2) cur = applyF2(cur);
  if (lr2) cur = applyLR2Conj(cur);
  return cur;
}

export interface SymTables {
  symMult: Uint8Array;              // 16 * 16: symMult[a*16 + b] = c such that S_c(x) = S_a(S_b(x))
  symInv: Uint8Array;               // 16: symInv[a] = b such that S_b(S_a(x)) = x
  moveConj: Uint8Array;             // 18 * 16: moveConj[m*16 + s] = m' such that S_s(move m) = move m'
  twistConj: Uint16Array;           // N_TWIST * 16: twistConj[t*16 + s] = twist(S_s(t))
  flipSliceRawToSym: Int32Array;    // (N_SLICE * N_FLIP) -> (classIdx << 4) | symToRep
  flipSliceClassToRaw: Int32Array;  // N_FLIPSLICE_SYM -> raw (slice * N_FLIP + flip)
  flipSliceClassSelfSym: Uint16Array; // N_FLIPSLICE_SYM -> 16-bit mask of self-symmetries
  flipSliceMove: Int32Array;        // N_FLIPSLICE_SYM * 18 -> (nextClass << 4) | sym
}

export function buildSymTables(
  twistMove: Uint16Array,
  flipMove: Uint16Array,
  sliceMove: Uint16Array,
): SymTables {
  // Derive moveConj[m * 16 + s]: S_s(ALL_MOVES[m]) === ALL_MOVES[m']
  const moveConj = new Uint8Array(18 * N_SYM);
  const moveFacelets = ALL_MOVES.map((m) => toFacelets(m));
  for (let m = 0; m < 18; m++) {
    for (let s = 0; s < N_SYM; s++) {
      const f = toFacelets(applySymCube(ALL_MOVES[m], s));
      const m2 = moveFacelets.indexOf(f);
      if (m2 < 0) throw new Error(`moveConj failed for m=${m}, s=${s}`);
      moveConj[m * N_SYM + s] = m2;
    }
  }

  // Derive symMult and symInv using a test cube with distinct state under all 16 symmetries
  let probe = createSolvedCube();
  for (const m of [0, 3, 6, 9, 12, 15, 1, 7, 13]) {
    probe = multiplyCubes(probe, ALL_MOVES[m]);
  }
  const symProbes = new Array<string>(N_SYM);
  for (let s = 0; s < N_SYM; s++) {
    symProbes[s] = toFacelets(applySymCube(probe, s));
  }
  const symMult = new Uint8Array(N_SYM * N_SYM);
  const symInv = new Uint8Array(N_SYM);
  for (let a = 0; a < N_SYM; a++) {
    for (let b = 0; b < N_SYM; b++) {
      const ab = toFacelets(applySymCube(applySymCube(probe, b), a));
      const c = symProbes.indexOf(ab);
      if (c < 0) throw new Error(`symMult failed for a=${a}, b=${b}`);
      symMult[a * N_SYM + b] = c;
      if (c === 0) symInv[b] = a;
    }
  }

  // Build twistConj, flipConj, sliceConj via BFS on the coordinate graphs using moveConj!
  // Because S_s(0) = 0 and S_s(x * m) = S_s(x) * moveConj[m, s], this is fast and 100% exact!
  const buildCoordConj = (n: number, moveTbl: Uint16Array): Uint16Array => {
    const conj = new Uint16Array(n * N_SYM);
    const visited = new Uint8Array(n);
    const queue = new Int32Array(n);
    let head = 0;
    let tail = 0;
    visited[0] = 1;
    queue[tail++] = 0;
    // conj[0 * 16 + s] = 0 already
    while (head < tail) {
      const cur = queue[head++];
      const curBase = cur * 18;
      const curConjBase = cur * N_SYM;
      for (let m = 0; m < 18; m++) {
        const nxt = moveTbl[curBase + m];
        if (!visited[nxt]) {
          visited[nxt] = 1;
          queue[tail++] = nxt;
          const nxtConjBase = nxt * N_SYM;
          const mConjBase = m * N_SYM;
          for (let s = 0; s < N_SYM; s++) {
            const curS = conj[curConjBase + s];
            const mS = moveConj[mConjBase + s];
            conj[nxtConjBase + s] = moveTbl[curS * 18 + mS];
          }
        }
      }
    }
    return conj;
  };

  const twistConj = buildCoordConj(N_TWIST, twistMove);

  // Build FlipSlice symmetry conjugation on raw = (slice << 11) | flip via BFS.
  // Because U4 swaps F/B and R/L, flip is not closed under U4 alone, but (slice, flip) IS closed under all 16 D4h symmetries!
  // We only need the 3 generators (U4: s=4, F2: s=2, LR2: s=1) to generate all 16, or propagate all 16 directly in BFS?
  // Propagating just the 3 generators in BFS takes 3x fewer ops (~3M ops = 30 ms!), then we compose them per class!
  const totalRaw = N_SLICE * N_FLIP;
  const genU4 = new Int32Array(totalRaw);
  const genF2 = new Int32Array(totalRaw);
  const genLR2 = new Int32Array(totalRaw);
  const visitedFS = new Uint8Array(totalRaw);
  const queueFS = new Int32Array(totalRaw);
  let qHead = 0;
  let qTail = 0;
  visitedFS[0] = 1;
  queueFS[qTail++] = 0;
  // Move conjugations for generators s=4 (U4), s=2 (F2), s=1 (LR2)
  const mU4 = new Uint8Array(18);
  const mF2 = new Uint8Array(18);
  const mLR2 = new Uint8Array(18);
  for (let m = 0; m < 18; m++) {
    mU4[m] = moveConj[m * N_SYM + 4];
    mF2[m] = moveConj[m * N_SYM + 2];
    mLR2[m] = moveConj[m * N_SYM + 1];
  }
  while (qHead < qTail) {
    const cur = queueFS[qHead++];
    const sl = cur >>> 11;
    const fl = cur & 2047;
    const slBase = sl * 18;
    const flBase = fl * 18;
    const u4Cur = genU4[cur];
    const u4SlBase = (u4Cur >>> 11) * 18;
    const u4FlBase = (u4Cur & 2047) * 18;
    const f2Cur = genF2[cur];
    const f2SlBase = (f2Cur >>> 11) * 18;
    const f2FlBase = (f2Cur & 2047) * 18;
    const lrCur = genLR2[cur];
    const lrSlBase = (lrCur >>> 11) * 18;
    const lrFlBase = (lrCur & 2047) * 18;

    for (let m = 0; m < 18; m++) {
      const nxt = (sliceMove[slBase + m] << 11) | flipMove[flBase + m];
      if (!visitedFS[nxt]) {
        visitedFS[nxt] = 1;
        queueFS[qTail++] = nxt;
        const mu = mU4[m];
        genU4[nxt] = (sliceMove[u4SlBase + mu] << 11) | flipMove[u4FlBase + mu];
        const mf = mF2[m];
        genF2[nxt] = (sliceMove[f2SlBase + mf] << 11) | flipMove[f2FlBase + mf];
        const ml = mLR2[m];
        genLR2[nxt] = (sliceMove[lrSlBase + ml] << 11) | flipMove[lrFlBase + ml];
      }
    }
  }

  // Build FlipSlice symmetry classes: s = u4*4 + f2*2 + lr2 applies U4^u4, then F2^f2, then LR2^lr2
  const flipSliceRawToSym = new Int32Array(totalRaw);
  flipSliceRawToSym.fill(-1);
  const flipSliceClassToRaw = new Int32Array(N_FLIPSLICE_SYM);
  const flipSliceClassSelfSym = new Uint16Array(N_FLIPSLICE_SYM);

  let classCount = 0;
  for (let raw = 0; raw < totalRaw; raw++) {
    if (flipSliceRawToSym[raw] !== -1) continue;
    const cls = classCount++;
    flipSliceClassToRaw[cls] = raw;
    let selfSym = 0;
    let curU = raw;
    for (let u4 = 0; u4 < 4; u4++) {
      let curF = curU;
      for (let f2 = 0; f2 < 2; f2++) {
        let curL = curF;
        for (let lr2 = 0; lr2 < 2; lr2++) {
          const s = (u4 << 2) | (f2 << 1) | lr2;
          if (curL === raw) {
            selfSym |= 1 << s;
          }
          if (flipSliceRawToSym[curL] === -1) {
            flipSliceRawToSym[curL] = (cls << 4) | symInv[s];
          }
          if (lr2 === 0) curL = genLR2[curL];
        }
        if (f2 === 0) curF = genF2[curF];
      }
      if (u4 < 3) curU = genU4[curU];
    }
    flipSliceClassSelfSym[cls] = selfSym;
  }
  if (classCount !== N_FLIPSLICE_SYM) {
    throw new Error(`Expected ${N_FLIPSLICE_SYM} FlipSlice classes, got ${classCount}`);
  }

  // Build flipSliceMove[cls * 18 + m] = (nextCls << 4) | symToRep
  const flipSliceMove = new Int32Array(N_FLIPSLICE_SYM * 18);
  for (let cls = 0; cls < N_FLIPSLICE_SYM; cls++) {
    const raw = flipSliceClassToRaw[cls];
    const sl = raw >>> 11;
    const fl = raw & 2047;
    const slBase = sl * 18;
    const flBase = fl * 18;
    const outBase = cls * 18;
    for (let m = 0; m < 18; m++) {
      const nSl = sliceMove[slBase + m];
      const nFl = flipMove[flBase + m];
      flipSliceMove[outBase + m] = flipSliceRawToSym[(nSl << 11) | nFl];
    }
  }

  return {
    symMult,
    symInv,
    moveConj,
    twistConj,
    flipSliceRawToSym,
    flipSliceClassToRaw,
    flipSliceClassSelfSym,
    flipSliceMove,
  };
}

/**
 * Build a 4-bit nibble-packed Phase 1 pruning table for (flipSliceSym, twist),
 * exact for distances 0..maxExactDepth (with all farther states stored as maxExactDepth + 1).
 * Memory: ceil(64430 * 2187 / 2) = 70,454,205 bytes (~67.2 MiB).
 */
export function buildFlipSliceTwistPrun(
  sym: SymTables,
  twistMove: Uint16Array,
  maxExactDepth: number = 8,
): Uint8Array {
  const total = N_FLIPSLICE_SYM * N_TWIST;
  const prun = new Uint8Array((total + 1) >>> 1);
  const fillVal = maxExactDepth + 1;
  prun.fill((fillVal << 4) | fillVal);
  prun[0] = (prun[0] & 0xf0) | 0;

  const { flipSliceMove, flipSliceClassSelfSym, twistConj } = sym;

  let cur = new Int32Array(1);
  cur[0] = 0;
  let curLen = 1;

  for (let d = 0; d < maxExactDepth; d++) {
    const nd = d + 1;
    const isLast = nd === maxExactDepth;
    let next = isLast ? null : new Int32Array(Math.min(1_000_000, curLen * 14 + 64));
    let nextLen = 0;

    for (let i = 0; i < curLen; i++) {
      const idx = cur[i];
      const cls = (idx / N_TWIST) | 0;
      const tw = idx - cls * N_TWIST;
      const fsBase = cls * 18;
      const twBase = tw * 18;

      for (let m = 0; m < 18; m++) {
        const fsNxt = flipSliceMove[fsBase + m];
        const nCls = fsNxt >>> 4;
        const s = fsNxt & 15;
        const nTw0 = twistConj[(twistMove[twBase + m] << 4) | s];
        const nIdx0 = nCls * N_TWIST + nTw0;
        const byteIdx0 = nIdx0 >>> 1;
        const b0 = prun[byteIdx0];
        const curV0 = (nIdx0 & 1) === 0 ? (b0 & 0xf) : (b0 >>> 4);

        if (curV0 === fillVal) {
          prun[byteIdx0] = (nIdx0 & 1) === 0 ? ((b0 & 0xf0) | nd) : ((b0 & 0x0f) | (nd << 4));
          if (next !== null) {
            if (nextLen === next.length) {
              const grown = new Int32Array(next.length * 2);
              grown.set(next);
              next = grown;
            }
            next[nextLen++] = nIdx0;
          }

          const ss = flipSliceClassSelfSym[nCls];
          if (ss > 1) {
            for (let k = 1; k < 16; k++) {
              if ((ss & (1 << k)) !== 0) {
                const nTwK = twistConj[(nTw0 << 4) | k];
                const nIdxK = nCls * N_TWIST + nTwK;
                const byteIdxK = nIdxK >>> 1;
                const bK = prun[byteIdxK];
                const curVK = (nIdxK & 1) === 0 ? (bK & 0xf) : (bK >>> 4);
                if (curVK === fillVal) {
                  prun[byteIdxK] = (nIdxK & 1) === 0 ? ((bK & 0xf0) | nd) : ((bK & 0x0f) | (nd << 4));
                  if (next !== null) {
                    if (nextLen === next.length) {
                      const grown = new Int32Array(next.length * 2);
                      grown.set(next);
                      next = grown;
                    }
                    next[nextLen++] = nIdxK;
                  }
                }
              }
            }
          }
        }
      }
    }

    if (next !== null) {
      cur = next;
      curLen = nextLen;
    }
  }

  return prun;
}
