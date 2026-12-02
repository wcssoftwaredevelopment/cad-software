  /**
   * Combine two pieces already aligned/stuck by Merge.
   * Uses stitch + union fallback only — no mergeSpliceShapeReferenceHtml.
   */
  function mergeCombineStuckAsMerged(ctx){
    if(!ctx || !ctx.A || !ctx.B) return null;

    const A = ctx.A;
    const B = ctx.B;

    padClosedShapeSegments(A);
    padClosedShapeSegments(B);

    let pickCtx = Object.assign({}, ctx, {
      stuckCombine: true,
      crissCross: false
    });

    pickCtx = mergePreparePiecesForCombine(pickCtx) || pickCtx;
    pickCtx = mergePrepareReferenceCombineCtx(pickCtx) || pickCtx;

    pickCtx.stuckCombine = true;
    pickCtx.crissCross = false;

    if(pickCtx.a0 == null || pickCtx.a1 == null || pickCtx.b0 == null || pickCtx.b1 == null){
      return {error:'Combine failed — the shared seam could not be resolved.'};
    }

    pickCtx.Pa1 = {x: pickCtx.A.points[pickCtx.a0].x, y: pickCtx.A.points[pickCtx.a0].y};
    pickCtx.Pa2 = {x: pickCtx.A.points[pickCtx.a1].x, y: pickCtx.A.points[pickCtx.a1].y};

    const aEdge = adjacentEdgeIndex(pickCtx.A, pickCtx.a0, pickCtx.a1);
    const bEdge = adjacentEdgeIndex(pickCtx.B, pickCtx.b0, pickCtx.b1);

    if(aEdge == null || bEdge == null){
      return {error:'Combine failed — select the two corners at the ends of the shared seam on each piece.'};
    }

    const A0 = pickCtx.A.points[pickCtx.a0];
    const A1 = pickCtx.A.points[pickCtx.a1];
    const B0 = pickCtx.B.points[pickCtx.b0];
    const B1 = pickCtx.B.points[pickCtx.b1];

    const directMatch = dist(A0, B0) <= cmToPxAbs(0.12) && dist(A1, B1) <= cmToPxAbs(0.12);
    const reverseMatch = dist(A0, B1) <= cmToPxAbs(0.12) && dist(A1, B0) <= cmToPxAbs(0.12);

    if(!directMatch && !reverseMatch){
      return {error:'Combine failed — the two selected seam endpoints are not aligned. Reset, Merge the pieces again, then Combine.'};
    }

    let stitched = stitchAlignedPiecesToOneOutline(pickCtx);

    if(!stitched || !stitched.mergedPoints || stitched.mergedPoints.length < 3){
      return {error:'Could not trace one outline around both pieces. Reset, Merge, then Combine again.'};
    }

    const probe = {
      points: stitched.mergedPoints.map(p=>({x:p.x, y:p.y})),
      segCurve: stitched.segCurve || [],
      segControl: stitched.segControl || [],
      edgeSeam: stitched.edgeSeam || [],
      closed: true
    };
    padClosedShapeSegments(probe);

    if(shapeSelfIntersects(probe)){
      const unionPts = mergeUnionOutlineFromShapes(pickCtx.A, pickCtx.B);
      if(unionPts && unionPts.length >= 3){
        const areaA = Math.abs(signedArea(pickCtx.A.points));
        const areaB = Math.abs(signedArea(pickCtx.B.points));
        const areaUnion = Math.abs(signedArea(unionPts));
        if(areaUnion >= (areaA + areaB) * 0.58){
          const unionResult = mergeCombineOutlineFromUnion(
            pickCtx.A, pickCtx.B, unionPts,
            pickCtx.Pa1, pickCtx.Pa2,
            pickCtx.a0, pickCtx.a1, pickCtx.b0, pickCtx.b1
          );
          if(unionResult && unionResult.mergedPoints && unionResult.mergedPoints.length >= 3){
            const unionProbe = {
              points: unionResult.mergedPoints,
              segCurve: unionResult.segCurve || [],
              segControl: unionResult.segControl || [],
              edgeSeam: unionResult.edgeSeam || [],
              closed: true
            };
            padClosedShapeSegments(unionProbe);
            if(!shapeSelfIntersects(unionProbe)) stitched = unionResult;
          }
        }
      }
    }

    const finalProbe = {
      points: stitched.mergedPoints,
      segCurve: stitched.segCurve || [],
      segControl: stitched.segControl || [],
      edgeSeam: stitched.edgeSeam || [],
      closed: true
    };
    padClosedShapeSegments(finalProbe);

    if(shapeSelfIntersects(finalProbe)){
      return {error:'Combine crossed the outline. Reset the merge and select only the two corners at the ends of the shared seam.'};
    }

    const areaA = Math.abs(signedArea(pickCtx.A.points));
    const areaB = Math.abs(signedArea(pickCtx.B.points));
    const areaMerged = Math.abs(signedArea(stitched.mergedPoints));

    if(areaMerged < (areaA + areaB) * 0.58){
      return {error:'Combine did not produce the full outer outline. Reset, Merge the pieces, and Combine using the shared seam.'};
    }

    const merged = newShape(stitched.mergedPoints, true);
    merged.points = stitched.mergedPoints.map(p=>({x:p.x, y:p.y}));
    merged.segCurve = stitched.segCurve || [];
    merged.segControl = stitched.segControl || [];
    merged.edgeSeam = stitched.edgeSeam || [];
    merged.pointGrades = stitched.pointGrades || [];
    merged.cornerStyles = stitched.cornerStyles || [];
    padClosedShapeSegments(merged);

    while(merged.pointGrades.length < merged.points.length) merged.pointGrades.push(emptyPointGrade());
    while(merged.cornerStyles.length < merged.points.length) merged.cornerStyles.push('miter');

    ensurePointGradeSamples(merged);
    ensureGradePointExcluded(merged);

    merged.internalLines = (pickCtx.A.internalLines||[]).map(l=>JSON.parse(JSON.stringify(l)))
      .concat((pickCtx.B.internalLines||[]).map(l=>JSON.parse(JSON.stringify(l))));
    merged.notches = (pickCtx.A.notches||[]).map(nt=>({...nt}))
      .concat((pickCtx.B.notches||[]).map(nt=>({...nt})));
    merged.buttonPoints = (pickCtx.A.buttonPoints||[]).map(bp=>({...bp}))
      .concat((pickCtx.B.buttonPoints||[]).map(bp=>({...bp})));

    stripInternalLinesOnSeam(merged, pickCtx.Pa1, pickCtx.Pa2);
    merged.edgeSeam = new Array(segCount(merged)).fill(null);
    clearFullPatternSeamCache(merged);

    merged.pieceInfo = {...(pickCtx.A.pieceInfo || {fabric:'', ply:1, cutQty:1})};
    merged.grainline = defaultGrainline(merged.points);
    merged.label = 'Piece '+merged.id;
    merged.color = pickCtx.A.color;
    merged.combinedFrom = [pickCtx.A.id, pickCtx.B.id];

    const bPreMerge = pickCtx.B.mergeJoinBeforeSnapshot
      ? JSON.parse(JSON.stringify(pickCtx.B.mergeJoinBeforeSnapshot))
      : (state.merge && state.merge.bUndoSnapshot
        ? JSON.parse(JSON.stringify(state.merge.bUndoSnapshot)) : null);

    merged.uncombinePair = {
      a: snapshotShapeForMergeRestore(pickCtx.A),
      b: snapshotShapeForMergeRestore(pickCtx.B),
      bPreMerge,
      aSeam: [pickCtx.a0, pickCtx.a1],
      bSeam: [pickCtx.b0, pickCtx.b1],
      crissCross: false
    };

    clearMergePartnership(pickCtx.A, pickCtx.B);
    state.shapes = state.shapes.filter(s=>s.id !== pickCtx.A.id && s.id !== pickCtx.B.id);
    state.shapes.push(merged);

    return merged;
  }