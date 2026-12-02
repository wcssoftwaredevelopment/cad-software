# Offset copy — handoff index

The offset tool is **not** a standalone module. It lives inside one monolithic file:

`src/WinCadSolution.App/wwwroot/js/draft-app.js` (~17,530 lines, ~858 KB)

Do **not** replace the whole file from a partial snippet. Either patch the sections below or share the full `draft-app.js`.

## UI entry points

| What | Approx. lines |
|------|----------------|
| `doOffset` click (Create offset copy) | 12773–12818 |
| Offset tool live preview (SVG) | 8739–8765 |
| Offset panel / `applyOffsetAll` / per-edge | 11600+, 12761–12771 |

## Offset copy core

| Function | Lines |
|----------|-------|
| `buildOffsetShapeData` | 16318–16359 |
| `buildOffsetPreviewPath` | 16361–16363 |
| `buildOffsetPath` | 16404–16448 |
| `edgeOffsetPoints` | 16231–16260 |
| `edgePointAndNormalOutward` | 6207–6215+ |
| `edgePointAndNormal` | 5935+ |

## Shared helpers (also used by seam, merge, export, etc.)

| Function | Lines |
|----------|-------|
| `segCount` | 505 |
| `padClosedShapeSegments` | 2855 |
| `newShape` | 4138 |
| `ensureEdgeCubicControl` | 5079 |
| `shapeBoundarySignedArea` | 5947 |
| `cmToPx` / `cmToPxAbs` | 381–383 |
| `flattenEdgeTsForOffset` | 8110 |
| `seamCornerPoints` | 7615 |
| `seamCornerStyleAt` | 8142 |
| `removeSelfLoops` | 7703 |
| `seamNumericCleanup`, `appendSeamJoinPoints`, … | ~7400–8150 |

Reference for the **editable-curve** offset algorithm: `html/win_cad_solution.html` → `buildOffsetShapeData` (~5464).

## Behaviour summary

- **Create offset copy** → `buildOffsetShapeData` (outward normals, curve handles shifted, gap bridges).
- **Preview** → `buildOffsetPath` (sampled perimeter + corner joins).
- **Notched edges** → flattened via `edgeOffsetPoints` on that edge only.

Removed (dead): `buildOffsetCopyShape`, Clipper uniform offset copy stack.