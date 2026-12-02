# Merge / Combine — code index

All logic is in:

`src/WinCadSolution.App/wwwroot/js/draft-app.js`

Reference one-shot “merge into one piece”: `html/win_cad_solution.html` → `doMerge` (~3112).

## Intended workflow

1. **Merge** (`runDoMergeJoin`) — stick B onto A (1st pick ↔ 1st, 2nd ↔ 2nd). Two pieces remain.
2. **Combine** (`runDoMergeCombine`) — weld to **one** closed outline. Requires `mergeCombineReady` (joined pair with `mergeSeamCorners` on both).

## UI

| Item | Lines (approx.) |
|------|-----------------|
| Merge panel HTML (`doMergeCombine` button) | ~11500–11530 |
| Click handler `doMergeCombine` | ~17239 |
| `doMergeJoin` | ~17119 |

## Combine entry (read this first)

| Function | Lines | Role |
|----------|-------|------|
| `mergeCombineReady` | 2026–2033 | Combine enabled when joined + seam corners on A & B |
| `runDoMergeCombine` | 2652–2686 | Button handler |
| `computeMergeAlignFromPicks` | 2743–2776 | Context from picks / stored `mergeSeamCorners` when joined |
| `mergeCombineStuckAsMerged` | 2620–2651 | **Main Combine orchestrator** |

### `mergeCombineStuckAsMerged` flow

1. `mergePreparePiecesForCombine` — vertex prep on A only (2834–2854)
2. `mergePrepareReferenceCombineCtx` — long A / short B seam synthesis (2491+)
3. **Always** `stitchAlignedPiecesToOneOutline` (+ Clipper union if stitch self-intersects)
4. Does **not** call `mergeSpliceShapeReferenceHtml` (stuck combine only)
5. `mergeCombineIntoOnePiece` still exists for other paths / legacy callers

## Merge (stick) — must run before Combine

| Function | Lines |
|----------|-------|
| `runDoMergeJoin` | 2259–2292 |
| `mergeStickAlignFromPickOrder` | 2536–2545 |
| `mergeJoinPiecesInPlace` | 2795–2832 |
| Sets `A.mergeRefIA`, `B.mergeRefIB` from pick-order edge start |

## Single-edge combine (reference splice)

| Function | Lines |
|----------|-------|
| `mergeReferenceAdjacentPicksReady` | 2523–2526 |
| `mergeSeamEdgeStartFromPicks` | 2610–2616 |
| `mergeSpliceShapeReferenceHtml` | 2547–2608 |
| `adjacentEdgeIndex` | (grep) |

Uses stuck B geometry — **no** re-align or `rigidAlign` here.

## Long-seam combine

| Function | Lines | Role |
|----------|-------|------|
| `mergeCombinePointToPointPath` | 3219+ | Long outer arc between seam picks |
| `mergeIntegrateJoinSideShortArc` | 3239+ | Notches on short seam side |
| `stitchAlignedPiecesToOneOutline` | 3478–3572+ | Walk A + B boundaries, weld at Pa1/Pa2 |
| `stitchAlignedPiecesToOneOutline` **`ctx.stuckCombine`** | 3483–3500 | A: a0→a1, B: b1→b0 + pathB reverse heuristic |
| `mergeCombineStitchIsGood` | 3933–3936 |
| `mergeCombineIntoOnePiece` | 4013+ | Stitch first; Clipper union fallback if stitch blocked/bad |
| `mergeUnionOutlineFromShapes` | (grep) |
| `mergeCombineOutlineFromUnion` | 3911+ |

## Combine prep (modifies A in place)

| Function | Lines |
|----------|-------|
| `mergePreparePiecesForCombine` | 2834–2854 |
| `mergeEnsureAnchorVerticesFromBSeam` | (grep) |
| `mergeSnapSeamRunVerticesToAnchor` | (grep) |
| `mergeResolveCombineSeamOnA` | 2437+ |
| `mergePrepareReferenceCombineCtx` | 2491+ |

## Post-combine cleanup

| Function | Lines (approx.) |
|----------|-----------------|
| `mergeRestoreNearSeamVertsOnCombinedShape` | 3387+ |
| `mergeEnsureSeamRunVertsOnCombinedOutline` | 3343+ |
| `mergeFinishCombinedOutline` | (grep) |
| `uncombineMergedShape` | 2706+ |

## State on shapes after Merge

- `mergePartnerId`, `mergeSeamCorners` [i0, i1]
- `mergeRefIA`, `mergeRefIB` (edge index for splice)
- `mergeJoinBeforeSnapshot` on B (for Uncombine)

## Common failure messages

- “Click Merge first…” — `mergeCombineReady` false
- “Combine crossed the outline…” — self-intersect after combine (2627–2648)
- “Could not trace one outline…” — stitch + union both failed (`mergeCombineIntoOnePiece`)

## If sharing with another developer

Send the **full** `draft-app.js` (~17.5k lines). Combine is not isolated; it depends on merge alignment, boundary walks, Clipper union, grading, etc.