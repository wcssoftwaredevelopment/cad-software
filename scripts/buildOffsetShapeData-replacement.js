  /**
   * ============================================================
   * OFFSET COPY — PRESERVE ORIGINAL POINT STRUCTURE
   * ============================================================
   *
   * Offset samples are temporary; final copy keeps original topology.
   */
  function buildOffsetShapeData(shape, edgeAmounts){
    if(!shape) return null;

    padClosedShapeSegments(shape);

    const sc = segCount(shape);
    const n = shape.points.length;

    if(sc <= 0 || n <= 0) return null;

    const amounts = [];
    for(let i=0; i<sc; i++){
      const value = edgeAmounts && edgeAmounts[i] != null ? Number(edgeAmounts[i]) : 0;
      amounts.push(Number.isFinite(value) ? value : 0);
    }

    const offsetCorners = new Array(n);

    for(let cornerIdx = 0; cornerIdx < n; cornerIdx++){
      const prevE = shape.closed ? (cornerIdx - 1 + sc) % sc : cornerIdx - 1;
      const nextE = cornerIdx;

      if(prevE < 0 || prevE >= sc || nextE < 0 || nextE >= sc){
        const g = edgePointAndNormalOutward(shape, Math.max(0, Math.min(sc - 1, nextE)), 0);
        const amtEdge = amounts[Math.max(0, nextE)] || 0;
        offsetCorners[cornerIdx] = {x: g.point.x + g.nx * amtEdge, y: g.point.y + g.ny * amtEdge};
        continue;
      }

      const seamA = amounts[prevE] || 0;
      const seamB = amounts[nextE] || 0;

      const prevEnd = offsetSampleAt(shape, prevE, 1, seamA);
      const prevBefore = offsetSampleAt(shape, prevE, 0.993, seamA);
      const nextStart = offsetSampleAt(shape, nextE, 0, seamB);
      const nextAfter = offsetSampleAt(shape, nextE, 0.007, seamB);

      let corner = offsetTangentLineIntersect(shape, prevE, nextE, seamA, seamB);

      if(corner && !seamMiterApexValid(
        corner, shape.points[cornerIdx], seamA, seamB, shape, cornerIdx, 'miter',
        prevEnd.onOffset, nextStart.onOffset
      )){
        corner = null;
      }

      if(!corner){
        let style = seamCornerStyleAt(shape, cornerIdx);
        if(!style) style = 'miter';

        let join = seamCornerPoints(
          style,
          prevBefore.onOffset, prevEnd.onOffset,
          nextStart.onOffset, nextAfter.onOffset,
          shape.points[cornerIdx],
          seamA, seamB,
          shape, cornerIdx
        );

        if(join && join.length){
          if(join.length === 1){
            corner = {x: join[0].x, y: join[0].y};
          } else {
            let best = join[0];
            let bestD = dist(best, shape.points[cornerIdx]);
            for(let j=1; j<join.length; j++){
              const d = dist(join[j], shape.points[cornerIdx]);
              if(d < bestD){ best = join[j]; bestD = d; }
            }
            corner = {x: best.x, y: best.y};
          }
        }
      }

      if(!corner){
        corner = {x: prevEnd.onOffset.x, y: prevEnd.onOffset.y};
      }

      offsetCorners[cornerIdx] = corner;
    }

    const points = [];
    const segCurve = [];
    const segControl = [];

    function addPoint(p){
      if(!p) return;
      points.push({x: p.x, y: p.y});
    }

    function fitOffsetCubic(edgeIdx, startPoint, endPoint, amount){
      const s1 = offsetSampleAt(shape, edgeIdx, 1/3, amount).onOffset;
      const s2 = offsetSampleAt(shape, edgeIdx, 2/3, amount).onOffset;
      const p0 = startPoint;
      const p3 = endPoint;
      const q1x = 27 * s1.x - 8 * p0.x - p3.x;
      const q1y = 27 * s1.y - 8 * p0.y - p3.y;
      const q2x = 27 * s2.x - p0.x - 8 * p3.x;
      const q2y = 27 * s2.y - p0.y - 8 * p3.y;
      const c1 = {x: (2*q1x - q2x) / 18, y: (2*q1y - q2y) / 18};
      const c2 = {x: (2*q2x - q1x) / 18, y: (2*q2y - q1y) / 18};
      return [c1, c2];
    }

    for(let i=0; i<sc; i++){
      const startIdx = i;
      const endIdx = shape.closed ? (i + 1) % n : i + 1;
      if(endIdx >= n) break;

      const start = offsetCorners[startIdx];
      const end = offsetCorners[endIdx];

      if(shape.segCurve && shape.segCurve[i]){
        const controls = fitOffsetCubic(i, start, end, amounts[i] || 0);
        addPoint(start);
        segCurve.push(true);
        segControl.push([controls[0], controls[1]]);
      } else {
        addPoint(start);
        segCurve.push(false);
        segControl.push(null);
      }
    }

    while(points.length > n) points.pop();
    while(points.length < n){
      const idx = points.length;
      points.push({x: offsetCorners[idx].x, y: offsetCorners[idx].y});
    }

    const expectedSegCount = shape.closed ? n : Math.max(0, n - 1);

    while(segCurve.length > expectedSegCount) segCurve.pop();
    while(segControl.length > expectedSegCount) segControl.pop();
    while(segCurve.length < expectedSegCount) segCurve.push(false);
    while(segControl.length < expectedSegCount) segControl.push(null);

    return {
      points,
      segCurve,
      segControl,
      cornerStyles: shape.cornerStyles
        ? shape.cornerStyles.slice(0, n)
        : points.map(()=>'miter')
    };
  }