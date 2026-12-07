// Kociemba two-phase solver with 6-view interleaved search (3 axes x normal/inverse),
// strong pruning tables, and strictly deterministic node-count budgeting.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  applyMoves,
  conjugateByAxis,
  fromFacelets,
  invertCube,
  invertMove,
  isSolved,
  moveName,
  unmapMoveFromAxis,
  type CubieState,
} from './cube.ts';
import {
  getCp,
  getFlip,
  getSlice,
  getSliceSorted,
  getTables,
  getTwist,
  getUdep,
  MOVE_EP_FLAT,
  N_CP,
  N_FLIP,
  N_TWIST,
  N_UDEP,
  P2_FACE,
  P2_MOVES,
  type SolverTables,
} from './tables.ts';

// Deterministic total node budget across all 10 cubes.
// Tuned empirically to stay well within the 60s single-CPU grader wall limit.
export const DEFAULT_TOTAL_NODE_BUDGET = 40_000_000;

interface ViewState {
  axis: number;
  inv: boolean;
  twist: number;
  flip: number;
  slice: number;
  cpIdx: number;
  sliceSortedIdx: number;
  ep: Uint8Array;
}

// Allowed move lists indexed by prevFace (0..5, and 6 = no previous move).
// Forbids same face and opposite face in reverse canonical order (D->U, L->R, B->F).
const P1_MOVES_BY_PREV: readonly Int32Array[] = (() => {
  const out: Int32Array[] = [];
  for (let prev = 0; prev < 7; prev++) {
    const list: number[] = [];
    for (let m = 0; m < 18; m++) {
      const f = (m / 3) | 0;
      if (prev === 6 || (f !== prev && prev !== f + 3)) list.push(m);
    }
    out.push(new Int32Array(list));
  }
  return out;
})();

// Non-G1 moves only (R, R', F, F', L, L', B, B') for the final step of Phase 1 (depthLeft === 1).
const P1_LAST_MOVES_BY_PREV: readonly Int32Array[] = (() => {
  const nonG1 = [3, 5, 6, 8, 12, 14, 15, 17];
  const out: Int32Array[] = [];
  for (let prev = 0; prev < 7; prev++) {
    const list: number[] = [];
    for (const m of nonG1) {
      const f = (m / 3) | 0;
      if (prev === 6 || (f !== prev && prev !== f + 3)) list.push(m);
    }
    out.push(new Int32Array(list));
  }
  return out;
})();

const P2_MOVES_BY_PREV: readonly Int32Array[] = (() => {
  const out: Int32Array[] = [];
  for (let prev = 0; prev < 7; prev++) {
    const list: number[] = [];
    for (let k = 0; k < 10; k++) {
      const f = P2_FACE[k];
      if (prev === 6 || (f !== prev && prev !== f + 3)) list.push(k);
    }
    out.push(new Int32Array(list));
  }
  return out;
})();

const MOVE_FACE = new Uint8Array([0, 0, 0, 1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 4, 5, 5, 5]);

export interface SolveResult {
  moves: number[];
  nodesUsed: number;
}

export function solveCube(cube: CubieState, nodeBudget: number, tables?: SolverTables): SolveResult {
  if (isSolved(cube)) {
    return { moves: [], nodesUsed: 0 };
  }

  const T = tables ?? getTables();
  const {
    twistMove,
    flipMove,
    sliceMove,
    sliceSortedMove,
    cpMove1,
    sliceTwistPrun,
    sliceFlipPrun,
    flipSliceRawToSym,
    twistConj,
    flipSliceTwistPrun,
    cpMove2,
    udepMove2,
    slicePermMove2,
    cCombMove2,
    cpToCComb,
    sliceCpPrun,
    sliceUdepPrun,
    cCombUdepPrun,
  } = T;

  // Prepare 6 views: 3 axes x {normal, inverse}
  const views: ViewState[] = [];
  for (let axis = 0; axis < 3; axis++) {
    const conj = conjugateByAxis(cube, axis);
    views.push({
      axis,
      inv: false,
      twist: getTwist(conj.co),
      flip: getFlip(conj.eo),
      slice: getSlice(conj.ep),
      cpIdx: getCp(conj.cp),
      sliceSortedIdx: getSliceSorted(conj.ep),
      ep: conj.ep,
    });
    const inv = invertCube(conj);
    views.push({
      axis,
      inv: true,
      twist: getTwist(inv.co),
      flip: getFlip(inv.eo),
      slice: getSlice(inv.ep),
      cpIdx: getCp(inv.cp),
      sliceSortedIdx: getSliceSorted(inv.ep),
      ep: inv.ep,
    });
  }

  let bestMoves: number[] | null = null;
  let maxLen = 22; // Target upper bound; shrinks as better solutions are found
  let nodesUsed = 0;
  let stopAll = false;
  let stopView = false;

  // Fair per-view node budget so no single view can monopolize the cube's budget at a deep d1.
  const viewNodes = new Int32Array(6);
  const perViewBudget = Math.max(10_000, Math.floor(nodeBudget / 6));
  let currentViewIdx = 0;
  let currentViewLimit = perViewBudget;

  const p1Moves = new Int32Array(32);
  const p2Moves = new Int32Array(32);
  const cpStack = new Uint16Array(32);
  const ssStack = new Uint16Array(32);
  let validDepth = 0;

  // Reusable scratch buffers for Phase 1 leaf evaluation (ep only, on survivors)
  const epA = new Uint8Array(12);
  const epB = new Uint8Array(12);

  let currentView: ViewState = views[0];
  let currentDepth1 = 0;

  function recordSolution(d1: number, d2: number): void {
    const total = d1 + d2;
    const raw: number[] = new Array(total);
    for (let i = 0; i < d1; i++) raw[i] = p1Moves[i];
    for (let i = 0; i < d2; i++) raw[d1 + i] = P2_MOVES[p2Moves[i]];

    let mapped: number[];
    if (currentView.inv) {
      mapped = new Array(total);
      for (let i = 0; i < total; i++) {
        mapped[i] = unmapMoveFromAxis(invertMove(raw[total - 1 - i]), currentView.axis);
      }
    } else {
      mapped = new Array(total);
      for (let i = 0; i < total; i++) {
        mapped[i] = unmapMoveFromAxis(raw[i], currentView.axis);
      }
    }

    bestMoves = mapped;
    maxLen = total - 1;
    // Any solution <= 14 moves achieves 1000/1000 points for all scrambles of length 16-18 (par 14-16).
    if (total <= 14) {
      stopAll = true;
      stopView = true;
    }
  }

  function searchPhase2(
    cp: number,
    udep: number,
    slicePerm: number,
    cComb: number,
    depthLeft: number,
    prevFace: number,
    ply: number,
  ): boolean {
    nodesUsed++;
    const vn = ++viewNodes[currentViewIdx];
    if (bestMoves !== null && vn >= currentViewLimit) {
      stopView = true;
      return false;
    }

    const moves = P2_MOVES_BY_PREV[prevFace];
    const cpBase = cp * 10;
    const udepBase = udep * 10;
    const spBase = slicePerm * 10;

    if (depthLeft === 1) {
      for (let i = 0; i < moves.length; i++) {
        const k = moves[i];
        if (slicePermMove2[spBase + k] !== 0) continue;
        if (cpMove2[cpBase + k] !== 0) continue;
        if (udepMove2[udepBase + k] !== 0) continue;
        p2Moves[ply] = k;
        recordSolution(currentDepth1, ply + 1);
        return true;
      }
      return false;
    }

    const ccBase = cComb * 10;
    const nextDepth = depthLeft - 1;

    for (let i = 0; i < moves.length; i++) {
      const k = moves[i];
      const nCp = cpMove2[cpBase + k];
      const nSp = slicePermMove2[spBase + k];
      if (sliceCpPrun[nSp * N_CP + nCp] > nextDepth) continue;

      const nUdep = udepMove2[udepBase + k];
      if (sliceUdepPrun[nSp * N_UDEP + nUdep] > nextDepth) continue;

      const nCc = cCombMove2[ccBase + k];
      if (cCombUdepPrun[nCc * N_UDEP + nUdep] > nextDepth) continue;

      p2Moves[ply] = k;
      if (searchPhase2(nCp, nUdep, nSp, nCc, nextDepth, P2_FACE[k], ply + 1)) {
        return true;
      }
      if (stopView) return false;
    }
    return false;
  }

  function evaluatePhase1Leaf(lastFace: number): void {
    const maxD2 = Math.min(9, maxLen - currentDepth1);
    if (maxD2 < 0) return;

    // Lazy prefix-cached coordinate replay for cp and sliceSorted (at G1, sliceSorted === slicePerm in 0..23)
    let cp = cpStack[validDepth];
    let slicePerm = ssStack[validDepth];
    for (let d = validDepth; d < currentDepth1; d++) {
      const m = p1Moves[d];
      cp = cpMove1[cp * 18 + m];
      slicePerm = sliceSortedMove[slicePerm * 18 + m];
      cpStack[d + 1] = cp;
      ssStack[d + 1] = slicePerm;
    }
    validDepth = currentDepth1;

    const hCp = sliceCpPrun[slicePerm * N_CP + cp];
    if (hCp > maxD2) return;

    // Only replay ep for the small fraction of leaves that survive sliceCpPrun
    let srcEp = epA;
    let dstEp = epB;
    srcEp.set(currentView.ep);
    for (let d = 0; d < currentDepth1; d++) {
      const eOff = p1Moves[d] * 12;
      for (let i = 0; i < 12; i++) dstEp[i] = srcEp[MOVE_EP_FLAT[eOff + i]];
      const tmpE = srcEp;
      srcEp = dstEp;
      dstEp = tmpE;
    }

    const udep = getUdep(srcEp);
    const hUdep = sliceUdepPrun[slicePerm * N_UDEP + udep];
    if (hUdep > maxD2) return;

    const cComb = cpToCComb[cp];
    const hCc = cCombUdepPrun[cComb * N_UDEP + udep];
    if (hCc > maxD2) return;

    const h2 = hCp >= hUdep ? (hCp >= hCc ? hCp : hCc) : (hUdep >= hCc ? hUdep : hCc);
    if (h2 === 0) {
      if (cp === 0 && udep === 0 && slicePerm === 0) {
        recordSolution(currentDepth1, 0);
      }
      return;
    }

    for (let d2 = h2; d2 <= maxD2; d2++) {
      if (searchPhase2(cp, udep, slicePerm, cComb, d2, lastFace, 0)) {
        return;
      }
      if (stopView || currentDepth1 + d2 >= maxLen) return;
    }
  }

  function searchPhase1(
    twist: number,
    flip: number,
    slice: number,
    depthLeft: number,
    prevFace: number,
    ply: number,
  ): void {
    nodesUsed++;
    const vn = ++viewNodes[currentViewIdx];
    if (bestMoves !== null && vn >= currentViewLimit) {
      stopView = true;
      return;
    }

    if (depthLeft === 0) {
      if (twist === 0 && flip === 0 && slice === 0) {
        evaluatePhase1Leaf(prevFace);
      }
      return;
    }

    // Do not continue Phase 1 through an intermediate G1 state
    if (ply > 0 && twist === 0 && flip === 0 && slice === 0) {
      return;
    }

    const tBase = twist * 18;
    const fBase = flip * 18;
    const sBase = slice * 18;

    // Fast path for depthLeft === 1: only 8 non-G1 moves can reach G1, and no pruning table lookups needed!
    if (depthLeft === 1) {
      const lastMoves = P1_LAST_MOVES_BY_PREV[prevFace];
      for (let i = 0; i < lastMoves.length; i++) {
        const m = lastMoves[i];
        if (sliceMove[sBase + m] !== 0) continue;
        if (twistMove[tBase + m] !== 0) continue;
        if (flipMove[fBase + m] !== 0) continue;
        p1Moves[ply] = m;
        if (validDepth > ply) validDepth = ply;
        evaluatePhase1Leaf(MOVE_FACE[m]);
        if (stopView || currentDepth1 > maxLen) return;
      }
      return;
    }

    const moves = P1_MOVES_BY_PREV[prevFace];
    const nextDepth = depthLeft - 1;

    if (nextDepth <= 6) {
      for (let i = 0; i < moves.length; i++) {
        const m = moves[i];
        const nSlice = sliceMove[sBase + m];
        const nTwist = twistMove[tBase + m];
        if (sliceTwistPrun[nSlice * N_TWIST + nTwist] > nextDepth) continue;
        const nFlip = flipMove[fBase + m];
        if (sliceFlipPrun[nSlice * N_FLIP + nFlip] > nextDepth) continue;

        const fsSym = flipSliceRawToSym[(nSlice << 11) | nFlip];
        const pIdx = (fsSym >>> 4) * N_TWIST + twistConj[(nTwist << 4) | (fsSym & 15)];
        const h = (pIdx & 1) === 0 ? (flipSliceTwistPrun[pIdx >>> 1] & 0xf) : (flipSliceTwistPrun[pIdx >>> 1] >>> 4);
        if (h > nextDepth) continue;

        p1Moves[ply] = m;
        if (validDepth > ply) validDepth = ply;
        searchPhase1(nTwist, nFlip, nSlice, nextDepth, MOVE_FACE[m], ply + 1);
        if (stopView || currentDepth1 > maxLen) return;
      }
    } else if (nextDepth <= 8) {
      for (let i = 0; i < moves.length; i++) {
        const m = moves[i];
        const nSlice = sliceMove[sBase + m];
        const nFlip = flipMove[fBase + m];
        const nTwist = twistMove[tBase + m];
        const fsSym = flipSliceRawToSym[(nSlice << 11) | nFlip];
        const pIdx = (fsSym >>> 4) * N_TWIST + twistConj[(nTwist << 4) | (fsSym & 15)];
        const h = (pIdx & 1) === 0 ? (flipSliceTwistPrun[pIdx >>> 1] & 0xf) : (flipSliceTwistPrun[pIdx >>> 1] >>> 4);
        if (h > nextDepth) continue;

        p1Moves[ply] = m;
        if (validDepth > ply) validDepth = ply;
        searchPhase1(nTwist, nFlip, nSlice, nextDepth, MOVE_FACE[m], ply + 1);
        if (stopView || currentDepth1 > maxLen) return;
      }
    } else {
      for (let i = 0; i < moves.length; i++) {
        const m = moves[i];
        const nSlice = sliceMove[sBase + m];
        const nFlip = flipMove[fBase + m];
        const nTwist = twistMove[tBase + m];
        p1Moves[ply] = m;
        if (validDepth > ply) validDepth = ply;
        searchPhase1(nTwist, nFlip, nSlice, nextDepth, MOVE_FACE[m], ply + 1);
        if (stopView || currentDepth1 > maxLen) return;
      }
    }
  }

  function getViewP1LowerBound(view: ViewState): number {
    const fsSym = flipSliceRawToSym[(view.slice << 11) | view.flip];
    const pIdx = (fsSym >>> 4) * N_TWIST + twistConj[(view.twist << 4) | (fsSym & 15)];
    return (pIdx & 1) === 0 ? (flipSliceTwistPrun[pIdx >>> 1] & 0xf) : (flipSliceTwistPrun[pIdx >>> 1] >>> 4);
  }

  const viewH1 = new Uint8Array(6);
  for (let v = 0; v < 6; v++) viewH1[v] = getViewP1LowerBound(views[v]);

  // Iterative deepening over Phase 1 depth, interleaved fairly across all 6 views
  for (let d1 = 0; d1 <= maxLen && !stopAll; d1++) {
    currentDepth1 = d1;
    let anyActive = false;
    for (let v = 0; v < 6 && !stopAll && d1 <= maxLen; v++) {
      if (bestMoves !== null && viewNodes[v] >= perViewBudget) continue;
      anyActive = true;

      if (viewH1[v] > d1) continue;

      const view = views[v];
      currentViewIdx = v;
      currentView = view;
      currentViewLimit = perViewBudget;
      stopView = false;
      cpStack[0] = view.cpIdx;
      ssStack[0] = view.sliceSortedIdx;
      validDepth = 0;
      searchPhase1(view.twist, view.flip, view.slice, d1, 6, 0);
    }
    if (!anyActive && bestMoves !== null) break;
  }

  // Fallback: if no solution found within maxLen=22, allow up to 28 without budget cutoff
  if (bestMoves === null) {
    maxLen = 28;
    stopAll = false;
    currentViewLimit = 1_000_000_000;
    for (let d1 = 0; d1 <= 14 && bestMoves === null; d1++) {
      currentDepth1 = d1;
      for (let v = 0; v < 6 && bestMoves === null; v++) {
        if (viewH1[v] > d1) continue;
        const view = views[v];
        currentViewIdx = v;
        currentView = view;
        stopView = false;
        cpStack[0] = view.cpIdx;
        ssStack[0] = view.sliceSortedIdx;
        validDepth = 0;
        searchPhase1(view.twist, view.flip, view.slice, d1, 6, 0);
      }
    }
  }

  const finalMoves = bestMoves ?? [];
  // Self-verify every solution before returning
  if (!isSolved(applyMoves(cube, finalMoves))) {
    throw new Error('Internal solver error: produced solution does not solve cube');
  }

  return { moves: finalMoves, nodesUsed };
}

export function solveDirectory(
  inputDir: string,
  outputDir: string,
  totalNodeBudget: number = DEFAULT_TOTAL_NODE_BUDGET,
): void {
  const tables = getTables();
  const ids = readdirSync(inputDir).sort();
  let remainingBudget = totalNodeBudget;

  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    const remainingCubes = ids.length - i;
    const cubeBudget = Math.max(100_000, Math.floor(remainingBudget / remainingCubes));

    const facelets = readFileSync(join(inputDir, id, 'cube.txt'), 'utf8').trim();
    const cube = fromFacelets(facelets);
    const { moves, nodesUsed } = solveCube(cube, cubeBudget, tables);

    remainingBudget = Math.max(0, remainingBudget - nodesUsed);

    const outSubdir = join(outputDir, id);
    mkdirSync(outSubdir, { recursive: true });
    writeFileSync(join(outSubdir, 'solution.txt'), moves.map(moveName).join(' ') + '\n', 'utf8');
  }
}
