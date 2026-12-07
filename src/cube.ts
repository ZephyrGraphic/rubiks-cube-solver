// 3x3x3 Rubik's Cube cubie model, facelet I/O, move algebra, and URF3 axis conjugations.
// Erasable TypeScript syntax only (Node 22 native type stripping).

export const FACES = 'URFDLB';

// Corners: 0=URF, 1=UFL, 2=ULB, 3=UBR, 4=DFR, 5=DLF, 6=DBL, 7=DRB
// Edges:   0=UR, 1=UF, 2=UL, 3=UB, 4=DR, 5=DF, 6=DL, 7=DB, 8=FR, 9=FL, 10=BL, 11=BR
const f = (face: string, n: number): number => 9 * FACES.indexOf(face) + n - 1;

const CORNER_FACELET: readonly (readonly number[])[] = [
  [f('U', 9), f('R', 1), f('F', 3)],
  [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)],
  [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)],
  [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)],
  [f('D', 9), f('R', 9), f('B', 7)],
];

const EDGE_FACELET: readonly (readonly number[])[] = [
  [f('U', 6), f('R', 2)],
  [f('U', 8), f('F', 2)],
  [f('U', 4), f('L', 2)],
  [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)],
  [f('D', 2), f('F', 8)],
  [f('D', 4), f('L', 8)],
  [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)],
  [f('F', 4), f('L', 6)],
  [f('B', 6), f('L', 4)],
  [f('B', 4), f('R', 6)],
];

const CORNER_COLOR: readonly string[] = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR: readonly string[] = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

export interface CubieState {
  cp: Uint8Array;
  co: Uint8Array;
  ep: Uint8Array;
  eo: Uint8Array;
}

export const BASIC_MOVES: readonly {
  cp: readonly number[];
  co: readonly number[];
  ep: readonly number[];
  eo: readonly number[];
}[] = [
  // U
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // R
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // F
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  // D
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // L
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // B
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

export function createSolvedCube(): CubieState {
  return {
    cp: new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7]),
    co: new Uint8Array(8),
    ep: new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]),
    eo: new Uint8Array(12),
  };
}

export function cloneCube(c: CubieState): CubieState {
  return {
    cp: c.cp.slice(),
    co: c.co.slice(),
    ep: c.ep.slice(),
    eo: c.eo.slice(),
  };
}

export function multiplyCubes(a: CubieState, b: { cp: ArrayLike<number>; co: ArrayLike<number>; ep: ArrayLike<number>; eo: ArrayLike<number> }): CubieState {
  const cp = new Uint8Array(8);
  const co = new Uint8Array(8);
  for (let i = 0; i < 8; i++) {
    const from = b.cp[i];
    cp[i] = a.cp[from];
    co[i] = (a.co[from] + b.co[i]) % 3;
  }
  const ep = new Uint8Array(12);
  const eo = new Uint8Array(12);
  for (let i = 0; i < 12; i++) {
    const from = b.ep[i];
    ep[i] = a.ep[from];
    eo[i] = (a.eo[from] + b.eo[i]) & 1;
  }
  return { cp, co, ep, eo };
}

export function invertCube(c: CubieState): CubieState {
  const cp = new Uint8Array(8);
  const co = new Uint8Array(8);
  for (let i = 0; i < 8; i++) {
    const piece = c.cp[i];
    cp[piece] = i;
    co[piece] = (3 - c.co[i]) % 3;
  }
  const ep = new Uint8Array(12);
  const eo = new Uint8Array(12);
  for (let i = 0; i < 12; i++) {
    const piece = c.ep[i];
    ep[piece] = i;
    eo[piece] = c.eo[i];
  }
  return { cp, co, ep, eo };
}

export const ALL_MOVES: readonly CubieState[] = (() => {
  const arr: CubieState[] = [];
  for (let face = 0; face < 6; face++) {
    let cur = createSolvedCube();
    for (let pow = 0; pow < 3; pow++) {
      cur = multiplyCubes(cur, BASIC_MOVES[face]);
      arr.push(cur);
    }
  }
  return arr;
})();

export function applyMoves(c: CubieState, moves: readonly number[]): CubieState {
  let cur = cloneCube(c);
  for (let i = 0; i < moves.length; i++) {
    cur = multiplyCubes(cur, ALL_MOVES[moves[i]]);
  }
  return cur;
}

export function isSolved(c: CubieState): boolean {
  for (let i = 0; i < 8; i++) {
    if (c.cp[i] !== i || c.co[i] !== 0) return false;
  }
  for (let i = 0; i < 12; i++) {
    if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  }
  return true;
}

export function toFacelets(c: CubieState): string {
  const out = new Array<string>(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) {
    for (let n = 0; n < 3; n++) {
      out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
    }
  }
  for (let i = 0; i < 12; i++) {
    for (let n = 0; n < 2; n++) {
      out[EDGE_FACELET[i][(n + c.eo[i]) & 1]] = EDGE_COLOR[c.ep[i]][n];
    }
  }
  return out.join('');
}

export function fromFacelets(s: string): CubieState {
  const str = s.trim();
  if (str.length !== 54) throw new Error(`Invalid facelet length: ${str.length}`);
  const cp = new Uint8Array(8);
  const co = new Uint8Array(8);
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && str[CORNER_FACELET[i][ori]] !== 'U' && str[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) throw new Error(`Invalid corner orientation at ${i}`);
    const col0 = str[CORNER_FACELET[i][ori]];
    const col1 = str[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = str[CORNER_FACELET[i][(ori + 2) % 3]];
    const key = col0 + col1 + col2;
    const j = CORNER_COLOR.indexOf(key);
    if (j < 0) throw new Error(`Invalid corner color ${key} at ${i}`);
    cp[i] = j;
    co[i] = ori;
  }
  const ep = new Uint8Array(12);
  const eo = new Uint8Array(12);
  for (let i = 0; i < 12; i++) {
    const a = str[EDGE_FACELET[i][0]];
    const b = str[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.indexOf(a + b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.indexOf(b + a);
      o = 1;
    }
    if (j < 0) throw new Error(`Invalid edge color ${a}${b} at ${i}`);
    ep[i] = j;
    eo[i] = o;
  }
  return { cp, co, ep, eo };
}

export function moveName(m: number): string {
  return FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
}

export function invertMove(m: number): number {
  const face = (m / 3) | 0;
  const pow = m % 3;
  return face * 3 + (2 - pow);
}

// 120-degree rotation around the URF-DBL axis:
// Maps faces: U->R, R->F, F->U, D->L, L->B, B->D (i.e. face index [0,1,2,3,4,5] -> [1,2,0,4,5,3]).
// We derive the exact cubie representation by rotating the solved facelets via face relabeling!
// Wait: for a rigid rotation S of the cube, conjugating a cube C by S (S^-1 * C * S)
// is equivalent to relabeling every facelet position and facelet color by the rotation!
// Let's compute the exact 54-facelet permutation for the 120-deg rotation U->R->F->U, D->L->B->D.
// Face map: newFace = FACE_ROT[oldFace]:
// U(0)->R(1), R(1)->F(2), F(2)->U(0), D(3)->L(4), L(4)->B(5), B(5)->D(3).
// To avoid any hand-derivation error, we express the rotation via the 3D coordinates of each facelet!

function buildUrf3FaceletPerm(): { perm: Int32Array; faceMap: readonly number[]; invFaceMap: readonly number[] } {
  // 3D right-handed coordinates: x = R (+1) / L (-1), y = U (+1) / D (-1), z = F (+1) / B (-1).
  // Rotation by 120 deg around (+1, +1, +1) sends:
  //   U (0,1,0) -> R (1,0,0) -> F (0,0,1) -> U (0,1,0)
  // i.e. (x, y, z) -> (y, z, x).
  // Let's verify handedness: det([[0,1,0],[0,0,1],[1,0,0]]) = +1. Valid rigid rotation!
  // Face centers:
  //   U=(0,1,0) -> (1,0,0)=R
  //   R=(1,0,0) -> (0,0,1)=F
  //   F=(0,0,1) -> (0,1,0)=U
  //   D=(0,-1,0) -> (-1,0,0)=L
  //   L=(-1,0,0) -> (0,0,-1)=B
  //   B=(0,0,-1) -> (0,-1,0)=D
  type Vec3 = readonly [number, number, number];
  const faceBasis: readonly { n: Vec3; right: Vec3; down: Vec3 }[] = [
    // U: normal +y, right +x (toward R), down +z (toward F)
    { n: [0, 1, 0], right: [1, 0, 0], down: [0, 0, 1] },
    // R: normal +x, right -z (toward B), down -y (toward D)
    { n: [1, 0, 0], right: [0, 0, -1], down: [0, -1, 0] },
    // F: normal +z, right +x (toward R), down -y (toward D)
    { n: [0, 0, 1], right: [1, 0, 0], down: [0, -1, 0] },
    // D: normal -y, right +x (toward R), down -z (toward B)
    { n: [0, -1, 0], right: [1, 0, 0], down: [0, 0, -1] },
    // L: normal -x, right +z (toward F), down -y (toward D)
    { n: [-1, 0, 0], right: [0, 0, 1], down: [0, -1, 0] },
    // B: normal -z, right -x (toward L), down -y (toward D)
    { n: [0, 0, -1], right: [-1, 0, 0], down: [0, -1, 0] },
  ];

  const keyOf = (nx: number, ny: number, nz: number, px: number, py: number, pz: number): string =>
    `${nx},${ny},${nz}|${px},${py},${pz}`;

  const posToIdx = new Map<string, number>();
  const idxToPos: { n: Vec3; p: Vec3 }[] = new Array(54);
  for (let fi = 0; fi < 6; fi++) {
    const { n, right, down } = faceBasis[fi];
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        const idx = fi * 9 + r * 3 + c;
        const dr = r - 1;
        const dc = c - 1;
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
    // Rotate (x, y, z) -> (y, z, x)
    const rn: Vec3 = [n[1], n[2], n[0]];
    const rp: Vec3 = [p[1], p[2], p[0]];
    const dst = posToIdx.get(keyOf(rn[0], rn[1], rn[2], rp[0], rp[1], rp[2]));
    if (dst === undefined) throw new Error(`Rotation lookup failed for facelet ${i}`);
    perm[i] = dst;
  }

  // faceMap[oldFace] = newFace under R: U(0)->R(1)->F(2)->U(0), D(3)->L(4)->B(5)->D(3)
  const faceMap = [1, 2, 0, 4, 5, 3];
  const invFaceMap = [2, 0, 1, 5, 3, 4];
  return { perm, faceMap, invFaceMap };
}

const URF3 = buildUrf3FaceletPerm();

/**
 * Conjugate a cube by k applications (k = 0, 1, 2) of the URF3 120-degree rotation.
 * If move sequence M solves conjugateByAxis(c, k), then unmapMoves(M, k) solves c.
 */
export function conjugateByAxis(c: CubieState, k: number): CubieState {
  const steps = ((k % 3) + 3) % 3;
  if (steps === 0) return cloneCube(c);
  let s = toFacelets(c);
  for (let t = 0; t < steps; t++) {
    const next = new Array<string>(54);
    for (let i = 0; i < 54; i++) {
      const colIdx = FACES.indexOf(s[i]);
      next[URF3.perm[i]] = FACES[URF3.faceMap[colIdx]];
    }
    s = next.join('');
  }
  return fromFacelets(s);
}

/** Map a move from conjugated axis k back to the original cube's coordinate frame. */
export function unmapMoveFromAxis(m: number, k: number): number {
  const steps = ((k % 3) + 3) % 3;
  let face = (m / 3) | 0;
  const pow = m % 3;
  for (let t = 0; t < steps; t++) {
    face = URF3.invFaceMap[face];
  }
  return face * 3 + pow;
}
