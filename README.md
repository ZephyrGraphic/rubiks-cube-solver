# Rubik's Cube Solver (`rubiks-cube-solver-01-run-20261206`)

Deterministic, zero-dependency TypeScript solver for the 3×3×3 Rubik's Cube in the half-turn metric (HTM), designed for Node 22 native TypeScript execution (`node /bot/main.ts`).

## Approach

- **6-View Interleaved Kociemba Two-Phase Search (`src/solver.ts`)**:
  - Searches all **6 symmetric views** of each cube: 3 principal axes (`U-D`, `R-L`, `F-B`) × 2 directions (normal and inverse), interleaved across Phase 1 depth (`d1`) so short solutions in any axis or inverse orientation are found early.
  - **Phase 1 (G0 → G1)**: Reduces corner orientation (`twist`, 2,187 states), edge orientation (`flip`, 2,048 states), and UD-slice edge membership (`slice`, 495 states) using three pairwise pruning tables (`sliceTwistPrun`, `sliceFlipPrun`, `twistFlipPrun`), canonical move filtering, and a fast path at `depthLeft === 1` restricted to non-G1 moves.
  - **Phase 2 (G1 → Solved)**: Solves corner permutation (`cp`, 40,320 states), UD-edge permutation (`udep`, 40,320 states), and UD-slice permutation (`slicePerm`, 24 states) using three pruning tables (`sliceCpPrun`, `sliceUdepPrun`, `cCombUdepPrun`), with Phase 2 depth bounded by `maxD2 = min(8, maxLen - d1)` to prioritize short total solutions.
  - **Self-verification**: Every solution is replayed against the input cubie state before writing `solution.txt`.
- **Strict Determinism**:
  - Zero calls to `Date.now`, `performance.now`, or `Math.random` anywhere in the codebase.
  - Search cutoffs use a deterministic total node budget (`DEFAULT_TOTAL_NODE_BUDGET = 40_000_000`) distributed evenly across remaining cubes and across the 6 views (`perViewBudget`), guaranteeing byte-for-byte identical output across runs.
- **No external dependencies / Node 22 compatible**:
  - Uses only Node built-in modules (`node:fs`, `node:path`) and erasable TypeScript syntax.

## Project Structure

- `main.ts` — Thin entry point; reads `MAKEFUN_INPUT_DIR` (default `/input`) and writes `MAKEFUN_OUTPUT_DIR` (default `/output`).
- `src/cube.ts` — Cubie-level cube representation, facelet parsing, axis conjugation, inversion, and move application.
- `src/tables.ts` — Move tables and BFS pruning tables for Phase 1 and Phase 2 (~146 MiB RSS peak).
- `src/solver.ts` — 6-view interleaved two-phase IDA* solver and directory runner.

## How to Run

```bash
# Default container paths (/input -> /output)
node main.ts

# Custom paths (e.g. practice set from the competition kit)
MAKEFUN_INPUT_DIR=/path/to/kit/practice/input \
MAKEFUN_OUTPUT_DIR=/tmp/rubiks-out \
node main.ts

# Score with the official kit scorer
MAKEFUN_OUTPUT_DIR=/tmp/rubiks-out \
MAKEFUN_REFERENCE_DIR=/path/to/kit/practice/reference \
MAKEFUN_SCORES_DIR=/tmp/rubiks-scores \
node /path/to/kit/program/scorer/score.ts
```

## Practice Set Results (Official Scorer)

Evaluated with `program/scorer/score.ts` on the kit's 10-instance practice set (`i001`–`i010`), compared against the house baseline (`baselines/two-phase`, make.fun `two-phase 1.0.0`):

| Metric | Our Solver | Baseline (`two-phase 1.0.0`) | Delta |
|---|---:|---:|---:|
| **Practice Score** (of 1,000,000) | **716,323** | 585,405 | **+130,918 (+22.36%)** |
| **Passed / Answered** | **1 / 10 of 10** | 1 / 10 of 10 | — |
| **Mean Solution Length (HTM)** | **18.8 moves** | 21.7 moves | **-2.9 moves** |
| **Wall Time (1 full run, 10 cubes)** | **20.1s – 23.8s** | 1.88s | Within 60s limit |

### Per-Cube Breakdown

| Instance | Par (Scramble) | Baseline Moves | Baseline Points | Our Moves | Our Points | Delta Moves |
|---|---:|---:|---:|---:|---:|---:|
| `i001` | 16 (18) | 22 | 623.140 | **19** | **767.313** | -3 |
| `i002` | 14 (16) | 22 | 523.967 | **20** | **592.000** | -2 |
| `i003` | 15 (17) | 22 | 571.901 | **19** | **698.615** | -3 |
| `i004` | 14 (16) | 22 | 523.967 | **19** | **634.349** | -3 |
| `i005` | 16 (18) | 20 | 712.000 | **19** | **767.313** | -1 |
| `i006` | 14 (16) | 22 | 523.967 | **19** | **634.349** | -3 |
| `i007` | 16 (18) | 22 | 623.140 | **20** | **712.000** | -2 |
| `i008` | 15 (17) | 22 | 571.901 | **18** | **755.556** | -4 |
| `i009` | 15 (17) | 22 | 571.901 | **19** | **698.615** | -3 |
| `i010` | 15 (17) | 21 | 608.163 | **16** | **903.125** | -5 |

## Verification

- **Determinism**: Executed twice independently on the practice set (`/tmp/rubiks-out-v2-run1` and `/tmp/rubiks-out-v2-run2`). `diff -r` exited with code `0` (**byte-for-byte identical** across all 10 `solution.txt` files).
- **Runtime**: Run 1 = `23.767s`, Run 2 = `20.912s` on local Node `v24.22.1` (target ≤ 30s; grader wall limit = 60s).
- **Memory**: `~146 MiB` (153 MB) RSS after full table initialization (grader limit = 512 MB).
- **Repository Size**: `< 300 KiB` total including `.git` (`~55 KiB` tracked files), well under the 1 MiB (`1,048,576` bytes) limit.
