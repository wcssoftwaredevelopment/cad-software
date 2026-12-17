(function(){
  const PX_PER_CM = 20;
  const SNAP = 10;
  let svg = document.getElementById('stage');
  function getStage(){
    if(!svg) svg = document.getElementById('stage');
    return svg;
  }
  const SVGNS = 'http://www.w3.org/2000/svg';
  const VIEW_W = 15000, VIEW_H = 10500;
  const DEFAULT_VIEW_W = PX_PER_CM * 42, DEFAULT_VIEW_H = PX_PER_CM * 28;
  let view = {x:0, y:0, w:DEFAULT_VIEW_W, h:DEFAULT_VIEW_H};
  let undoStack = [], redoStack = [], lastSnapshot = null;
  let documentName = 'Untitled.wcs';
  let rightPanelTab = 'properties';
  let workspaceScreen = 'hub';
  let homeRecentSelectedId = null;
  let homeRecentFilter = '';
  function setDocumentTitle(name){
    documentName = name;
    const el = document.getElementById('appDocTitle');
    if(el) el.textContent = name;
  }
  function baseDraftView(){
    return matchViewToStageAspect({x:0, y:0, w:DEFAULT_VIEW_W, h:DEFAULT_VIEW_H});
  }
  function currentZoomPercent(){
    const refW = baseDraftView().w || DEFAULT_VIEW_W;
    return Math.max(1, Math.round(100 * refW / Math.max(1, view.w)));
  }
  function syncZoomSlider(){
    const pct = Math.max(25, Math.min(200, currentZoomPercent()));
    const sl = document.getElementById('statusZoomSlider');
    if(sl) sl.value = String(pct);
  }
  function setZoomFromPercent(pct){
    const p = Math.max(25, Math.min(200, +pct || 100));
    const scale = 100 / p;
    const ref = baseDraftView();
    const cx = view.x + view.w/2, cy = view.y + view.h/2;
    const newW = ref.w * scale, newH = ref.h * scale;
    view = {x: cx - newW/2, y: cy - newH/2, w: newW, h: newH};
    applyView();
  }
  /** Union of all piece outlines (skips empty shapes and live mirror copies). */
  function patternContentBoundsPx(){
    if(!state.shapes.length) return null;
    let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
    state.shapes.forEach(s=>{
      if(!s.points || !s.points.length || s.mirrorOf) return;
      s.points.forEach(p=>{
        minX=Math.min(minX,p.x); minY=Math.min(minY,p.y);
        maxX=Math.max(maxX,p.x); maxY=Math.max(maxY,p.y);
      });
    });
    if(!Number.isFinite(minX)) return null;
    if(state.traceImage){
      minX = Math.min(minX, 0);
      minY = Math.min(minY, 0);
      maxX = Math.max(maxX, state.traceImage.w||0);
      maxY = Math.max(maxY, state.traceImage.h||0);
    }
    return {minX,minY,maxX,maxY, w:maxX-minX, h:maxY-minY};
  }

  function viewportAspectRatio(){
    const stage = getStage();
    const rect = stage && stage.getBoundingClientRect ? stage.getBoundingClientRect() : null;
    if(rect && rect.width > 2 && rect.height > 2) return rect.width / rect.height;
    return VIEW_W / VIEW_H;
  }
  /** Expand view width/height so viewBox aspect matches the on-screen stage — no letterbox gaps under the grid. */
  function matchViewToStageAspect(v){
    const vpAspect = viewportAspectRatio();
    const viewAspect = v.w / v.h;
    if(Math.abs(vpAspect - viewAspect) < 1e-4) return v;
    const cx = v.x + v.w / 2, cy = v.y + v.h / 2;
    if(vpAspect > viewAspect){
      const w = v.h * vpAspect;
      return {x: cx - w / 2, y: v.y, w, h: v.h};
    }
    const h = v.w / vpAspect;
    return {x: v.x, y: cy - h / 2, w: v.w, h};
  }

  function zoomFitAll(){
    const bb = patternContentBoundsPx();
    if(!bb){ viewFromOriginCm(42, 28); return; }
    const pad = cmToPx(3);
    const margin = cmToPx(2);
    const contentW = Math.max(cmToPx(1), bb.w + pad*2);
    const contentH = Math.max(cmToPx(1), bb.h + pad*2);
    const vpAspect = viewportAspectRatio();
    const contentAspect = contentW / contentH;
    let fitW, fitH;
    if(contentAspect >= vpAspect){
      fitW = contentW;
      fitH = contentW / vpAspect;
    } else {
      fitH = contentH;
      fitW = contentH * vpAspect;
    }
    fitW = Math.min(VIEW_W, Math.max(150, fitW));
    fitH = Math.min(VIEW_H, Math.max(105, fitH));
    let x0 = bb.minX - pad;
    let y0 = bb.minY - pad;
    if(contentAspect >= vpAspect){
      x0 = bb.minX - pad;
      y0 = bb.minY - pad;
    } else {
      const cx = bb.minX + bb.w/2;
      x0 = cx - fitW/2;
      y0 = bb.minY - pad;
    }
    if(bb.minX >= margin && bb.minY >= margin){
      x0 = Math.max(margin, x0);
      y0 = Math.max(margin, y0);
    }
    view = {x:x0, y:y0, w:fitW, h:fitH};
    applyView();
  }
  function newProject(){
    if(state.shapes.length && !confirm('Start a new pattern? Unsaved changes will be lost.')) return false;
    state.shapes = [];
    state.guides = [];
    state.traceImage = null;
    state.selectedShapeId = null;
    state.selectedPointIndex = null;
    state.gradeSizes = makeDefaultGradeSizes();
    state.baseSizeIndex = DEFAULT_BASE_SIZE_INDEX;
    state.selectedGradePoint = null;
    state.selectedGradeButton = null;
    state.selectedGradeCutline = null;
    state.selectedGradeNotch = null;
    state.gradeMultiCorners = [];
    state.gradeSelectedSizes = [];
    state.marker.placements = [];
    view = {x:0,y:0,w:DEFAULT_VIEW_W,h:DEFAULT_VIEW_H};
    setDocumentTitle('Untitled.wcs');
    if(workspaceScreen === 'canvas') applyView();
    else render();
    return true;
  }
  function openBlankProjectWorkspace(){
    if(!newProject()) return;
    workspaceScreen = 'canvas';
    ribbonTab = 'home';
    applyWorkspaceScreen();
    syncRibbonTabUi();
    renderChrome();
    viewFromOriginCm(42, 28);
    render();
  }
  function addVerticalGuide(){
    selectTool('guide');
    let pos = view.x+view.w/2;
    if(state.snapEnabled) pos = snapToGrid1D(pos);
    const ng = {id:uid(), type:'v', pos};
    state.guides.push(ng); state.selectedGuideId=ng.id; render();
  }
  function addHorizontalGuide(){
    selectTool('guide');
    let pos = view.y+view.h/2;
    if(state.snapEnabled) pos = snapToGrid1D(pos);
    const ng = {id:uid(), type:'h', pos};
    state.guides.push(ng); state.selectedGuideId=ng.id; render();
  }
  function applyView(opts){
    const stage = getStage();
    if(!stage) return;
    view = matchViewToStageAspect(view);
    stage.setAttribute('viewBox', view.x+' '+view.y+' '+view.w+' '+view.h);
    const pct = currentZoomPercent();
    document.querySelectorAll('[data-zoom-pct]').forEach(zr=>{ zr.textContent = pct + '%'; });
    syncZoomSlider();
    updateCanvasRulers();
    if(!opts || opts.refreshCanvas !== false) scheduleRender();
  }
  function rulerCmLabel(pxCoord){
    const unitPx = state.unit==='in' ? PX_PER_CM*CM_PER_INCH : PX_PER_CM;
    return Math.round(pxCoord/unitPx)+state.unit;
  }
  const CLEAN_STEP_LADDER = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500];
  function pickCleanStep(pxPerUnit, minScreenPx, minUnits){
    const floor = minUnits || 1;
    for(const s of CLEAN_STEP_LADDER){
      if(s >= floor && s * pxPerUnit >= minScreenPx) return s;
    }
    return 500;
  }
  function adaptiveGridSteps(){
    const unitPx = state.unit==='in' ? PX_PER_CM*CM_PER_INCH : PX_PER_CM;
    const stage = getStage();
    const rect = stage && stage.getBoundingClientRect ? stage.getBoundingClientRect() : null;
    const stageW = (rect && rect.width > 2) ? rect.width : DEFAULT_VIEW_W;
    const scalePx = Math.max(0.05, view.w / stageW);
    const pxPerUnit = unitPx / scalePx;
    const minorUnits = pickCleanStep(pxPerUnit, 12, 1);
    const fiveX = minorUnits * 5;
    let majorUnits = (fiveX * pxPerUnit >= 44) ? fiveX : pickCleanStep(pxPerUnit, 56, minorUnits);
    return {unitPx, scalePx, pxPerUnit, minorUnits, majorUnits, minorStep: minorUnits * unitPx, majorStep: majorUnits * unitPx};
  }
  /** Pan/zoom viewport with document origin (0,0) at top-left — ruler ticks align to 0, 5, 10… cm. */
  function viewFromOriginCm(visibleWCm, visibleHCm){
    view = {x:0, y:0, w:cmToPx(visibleWCm), h:cmToPx(visibleHCm)};
    applyView();
  }
  function updateCanvasRulers(){
    const top = document.getElementById('rulerTop');
    const left = document.getElementById('rulerLeft');
    const corner = document.getElementById('rulerCorner');
    if(!top || !left) return;
    if(corner) corner.textContent = '0'+state.unit;
    const unitPx = state.unit==='in' ? PX_PER_CM*CM_PER_INCH : PX_PER_CM;
    const topRect = top.getBoundingClientRect ? top.getBoundingClientRect() : null;
    const leftRect = left.getBoundingClientRect ? left.getBoundingClientRect() : null;
    const topW = (topRect && topRect.width > 2) ? topRect.width : DEFAULT_VIEW_W;
    const leftH = (leftRect && leftRect.height > 2) ? leftRect.height : DEFAULT_VIEW_H;
    const pxPerUnitX = unitPx * (topW / Math.max(1, view.w));
    const pxPerUnitY = unitPx * (leftH / Math.max(1, view.h));
    const majorX = unitPx * pickCleanStep(pxPerUnitX, 52, 1);
    const majorY = unitPx * pickCleanStep(pxPerUnitY, 36, 1);
    const startX = Math.floor(view.x / majorX) * majorX;
    const endX = view.x + view.w;
    let tHtml = '';
    for(let x = startX; x <= endX + 0.01; x += majorX){
      const pct = ((x - view.x) / view.w) * 100;
      if(pct < -1 || pct > 101) continue;
      const atOrigin = Math.abs(x) < 0.001;
      tHtml += '<span class="ruler-tick'+(atOrigin?' ruler-tick--origin':'')+'" style="left:'+pct+'%">'+rulerCmLabel(x)+'</span>';
    }
    top.innerHTML = tHtml;
    const startY = Math.floor(view.y / majorY) * majorY;
    const endY = view.y + view.h;
    let lHtml = '';
    for(let y = startY; y <= endY + 0.01; y += majorY){
      const pct = ((y - view.y) / view.h) * 100;
      if(pct < -1 || pct > 101) continue;
      const atOrigin = Math.abs(y) < 0.001;
      lHtml += '<span class="ruler-tick'+(atOrigin?' ruler-tick--origin':'')+'" style="top:'+pct+'%">'+rulerCmLabel(y)+'</span>';
    }
    left.innerHTML = lHtml;
  }
  function shapeInspectorHTML(shape){
    if(!shape || !shape.closed) return '';
    const bb = getBBox(shape.points);
    const stroke = shape.color || '#1a2230';
    const fill = shape.fillColor || '#c5e4ff';
    const sw = shape.strokeWidth != null ? shape.strokeWidth : 1.4;
    const op = shape.fillOpacity != null ? Math.round(shape.fillOpacity * 100) : 13;
    const dash = shape.lineDash || 'solid';
    const anchors = ['tl','tc','tr','ml','mc','mr','bl','bc','br'];
    const anchorBtns = anchors.map(a=>'<button type="button" class="anchor-btn'+(state.inspector.anchor===a?' active':'')+'" data-anchor="'+a+'" title="'+a+'"></button>').join('');
    return '<div class="panel-section">'+
      '<div class="panel-section-head">Transform</div>'+
      '<div class="panel-section-body insp-body">'+
        '<div class="field-row insp-row">'+
          '<div class="field"><label>X ('+state.unit+')</label><input type="number" step="0.01" id="inspX" value="'+pxToCm(bb.x).toFixed(2)+'"></div>'+
          '<div class="field"><label>Y ('+state.unit+')</label><input type="number" step="0.01" id="inspY" value="'+pxToCm(bb.y).toFixed(2)+'"></div>'+
        '</div>'+
        '<div class="field-row insp-row">'+
          '<div class="field"><label>Width ('+state.unit+')</label><input type="number" step="0.01" id="inspW" value="'+pxToCm(bb.w).toFixed(2)+'"></div>'+
          '<div class="field"><label>Height ('+state.unit+')</label><input type="number" step="0.01" id="inspH" value="'+pxToCm(bb.h).toFixed(2)+'"></div>'+
        '</div>'+
        '<div class="insp-transform-split">'+
          '<div class="insp-transform-left">'+
            '<div class="field"><label>Angle (°)</label><input type="number" step="0.1" id="inspAngle" value="0"></div>'+
            '<label class="check-row insp-check" for="inspMaintain"><input type="checkbox" id="inspMaintain" '+(state.inspector.maintainAspect?'checked':'')+'><span>Maintain proportion</span></label>'+
          '</div>'+
          '<div class="insp-transform-right">'+
            '<div class="field"><label>Anchor</label><div class="anchor-box"><div class="anchor-grid">'+anchorBtns+'</div></div></div>'+
          '</div>'+
        '</div>'+
      '</div></div>'+
      '<div class="panel-section">'+
      '<div class="panel-section-head">Appearance</div>'+
      '<div class="panel-section-body insp-body">'+
        '<div class="field-row insp-row">'+
          '<div class="field"><label>Line color</label><div class="panel-swatch-row"><input type="color" id="inspStroke" value="'+stroke+'"><span class="panel-swatch-hex">'+stroke.toUpperCase()+'</span></div></div>'+
          '<div class="field"><label>Fill color</label><div class="panel-swatch-row"><input type="color" id="inspFill" value="'+fill+'"><span class="panel-swatch-hex">'+fill.toUpperCase()+'</span></div></div>'+
        '</div>'+
        '<div class="field-row insp-row">'+
          '<div class="field"><label>Line type</label><select id="inspLineType"><option value="solid"'+(dash==='solid'?' selected':'')+'>Solid</option><option value="dash"'+(dash==='dash'?' selected':'')+'>Dashed</option><option value="dot"'+(dash==='dot'?' selected':'')+'>Dotted</option></select></div>'+
          '<div class="field"><label>Line width ('+state.unit+')</label><input type="number" step="0.01" min="0.01" id="inspLineWidth" value="'+pxToCmAbs(sw).toFixed(2)+'"></div>'+
        '</div>'+
        '<div class="field insp-opacity-field"><div class="insp-opacity-head"><label for="inspOpacity">Opacity</label><span class="insp-opacity-val">'+op+'%</span></div><input type="range" id="inspOpacity" min="0" max="100" value="'+op+'"></div>'+
      '</div></div>';
  }
  function uiColors(){
    const s = getComputedStyle(document.documentElement);
    return {
      gridMajor: s.getPropertyValue('--grid-major').trim() || '#c5ced9',
      gridMinor: s.getPropertyValue('--grid-minor').trim() || '#dde3ec',
      gridLabel: s.getPropertyValue('--grid-label').trim() || '#6b7788',
      canvasFill: s.getPropertyValue('--panel').trim() || '#f5f7fa',
      strokeSel: s.getPropertyValue('--svg-stroke-sel').trim() || '#1a2230',
      handleFill: s.getPropertyValue('--svg-handle-fill').trim() || '#ffffff',
      handleStroke: s.getPropertyValue('--svg-handle-stroke').trim() || '#0e7490',
      accent: s.getPropertyValue('--accent').trim() || '#0d9488',
    };
  }
  function escHtml(s){
    return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }
  function popupThemeCss(){
    return ':root{--bg:#f4f7f8;--panel:#fafcfd;--panel-2:#eef4f6;--line:#d6e3e6;--text:#1d2e33;--muted:#5d7278;--accent:#22a699;--on-accent:#ffffff;}';
  }
  function recordHistoryIfChanged(){
    // Dragging mutates geometry every mousemove — snapshotting then would freeze WebView2.
    if(state.drag) return;
    const current = JSON.stringify(state.shapes);
    if(lastSnapshot !== null && current !== lastSnapshot){
      undoStack.push(lastSnapshot);
      if(undoStack.length>40) undoStack.shift();
      redoStack = [];
    }
    lastSnapshot = current;
  }
  function commitDragHistory(){
    if(state.drag) return;
    recordHistoryIfChanged();
  }
  let renderRaf = 0;
  function scheduleRender(){
    if(renderRaf) return;
    renderRaf = requestAnimationFrame(()=>{
      renderRaf = 0;
      render();
    });
  }
  function undo(){
    if(!undoStack.length) return;
    redoStack.push(JSON.stringify(state.shapes));
    state.shapes = JSON.parse(undoStack.pop());
    lastSnapshot = JSON.stringify(state.shapes);
    state.selectedShapeId=null; state.selectedPointIndex=null; state.selectedEdge=null; state.multiSelect=[];
    syncMergePanelFromShapes();
    render();
  }
  function redo(){
    if(!redoStack.length) return;
    undoStack.push(JSON.stringify(state.shapes));
    state.shapes = JSON.parse(redoStack.pop());
    lastSnapshot = JSON.stringify(state.shapes);
    state.selectedShapeId=null; state.selectedPointIndex=null; state.selectedEdge=null; state.multiSelect=[];
    syncMergePanelFromShapes();
    render();
  }

  // ---------- default grading sizes & project migration ----------
  const DEFAULT_GRADE_SIZE_NAMES = ['Small', 'Base', 'Big'];
  const DEFAULT_BASE_SIZE_INDEX = 1;
  function makeDefaultGradeSizes(){ return DEFAULT_GRADE_SIZE_NAMES.map(name=>({name})); }
  function isNumericGradeSizeList(sizes){
    return Array.isArray(sizes)
      && sizes.length >= 3
      && sizes.every(size=>size && /^\s*\d+(?:\s*\/\s*\d+)?\s*$/.test(String(size.name||'')));
  }
  function collapseLegacyGradeSteps(steps, baseIndex, sizeCount){
    const getOffset = sizeIndex=>{
      let dx = 0, dy = 0;
      const start = sizeIndex > baseIndex ? baseIndex+1 : sizeIndex;
      const end = sizeIndex > baseIndex ? sizeIndex+1 : baseIndex;
      const direction = sizeIndex > baseIndex ? 1 : -1;
      for(let i=start; i<end; i++){
        const step = Array.isArray(steps) ? steps[i] : null;
        const stepX = Number(step && step.dx), stepY = Number(step && step.dy);
        dx += direction * (Number.isFinite(stepX) ? stepX : 0);
        dy += direction * (Number.isFinite(stepY) ? stepY : 0);
      }
      return {dx, dy};
    };
    const small = getOffset(0), big = getOffset(sizeCount-1);
    return [
      {dx:-small.dx, dy:-small.dy},
      {dx:0, dy:0},
      big
    ];
  }
  function migrateLegacyGradeProject(project){
    if(!project || !isNumericGradeSizeList(project.gradeSizes) || !Array.isArray(project.shapes)) return false;
    const sizeCount = project.gradeSizes.length;
    const savedBase = Number.isInteger(project.baseSizeIndex) ? project.baseSizeIndex : DEFAULT_BASE_SIZE_INDEX;
    const oldBaseIndex = Math.max(0, Math.min(sizeCount-1, savedBase));
    project.shapes.forEach(shape=>{
      if(!shape || typeof shape !== 'object') return;
      if(Array.isArray(shape.pointGrades)){
        shape.pointGrades = shape.pointGrades.map(steps=>collapseLegacyGradeSteps(steps, oldBaseIndex, sizeCount));
      }
      (Array.isArray(shape.buttonPoints) ? shape.buttonPoints : []).forEach(point=>{
        if(!point || typeof point !== 'object') return;
        point.pointGrade = collapseLegacyGradeSteps(point.pointGrade, oldBaseIndex, sizeCount);
      });
      (Array.isArray(shape.internalLines) ? shape.internalLines : []).forEach(line=>{
        (Array.isArray(line && line.points) ? line.points : []).forEach(point=>{
          if(!point || typeof point !== 'object') return;
          point.pointGrade = collapseLegacyGradeSteps(point.pointGrade, oldBaseIndex, sizeCount);
        });
      });
      (Array.isArray(shape.notches) ? shape.notches : []).forEach(notch=>{
        if(!notch || typeof notch !== 'object') return;
        const grades = Array.isArray(notch.distGrade) ? notch.distGrade : [];
        const small = oldBaseIndex === 0 ? 0 : Number(grades[0] && grades[0].dd);
        const big = oldBaseIndex === sizeCount-1 ? 0 : Number(grades[sizeCount-1] && grades[sizeCount-1].dd);
        notch.distGrade = [
          {dd:Number.isFinite(small) ? small : 0},
          {dd:0},
          {dd:Number.isFinite(big) ? big : 0}
        ];
      });
    });
    project.gradeSizes = makeDefaultGradeSizes();
    project.baseSizeIndex = DEFAULT_BASE_SIZE_INDEX;
    return true;
  }

  const state = {
    tool: 'select',
    ribbonToolId: 'select',
    drawPreset: 'open', // 'open' | 'closed' — default finish for piece draw tools
    shapeMenuPinnedTool: 'rectangle',
    shapeMenuOpen: false,
    markerMenuPinnedTool: 'marker',
    markerMenuOpen: false,
    exportMenuPinnedAct: 'exportPdf',
    exportMenuOpen: false,
    unit: 'cm',
    shapes: [],
    selectedShapeId: null,
    selectedPointIndex: null,
    selectedEdge: null, // {shapeId, index}
    selectedCorner: null, // {shapeId, pointIndex} — for per-corner seam style
    selectedCutline: null, // {shapeId, li} — for whole-line selection/drag
    selectedCutlineSeg: null, // {shapeId, li, si} — one segment for curve UI (like selectedEdge)
    selectedCutlinePointIndex: null, // which point within that line is active for insert/delete
    cutlineInsertForm: { distance: 2, dirRef: 'next' },
    trace: {points:[], segCurve:[], segControl:[]},
    trace2LastRef: null, // {shapeId, edgeIdx, t} — anchor for point-wise Trace 2
    trace1LastCutlineRef: null, // {shapeId, lineIdx, seg, t} — point-wise Trace on cut lines
    trace2IxList: [],
    nextId: 1,
    rectForm: { length: 30, width: 20 },
    circleForm: { radius: 15 },
    ellipseForm: { rx: 15, ry: 10 },
    polygonForm: { sides: 3, radius: 15 },
    insertForm: { distance: 5, angle: 0, mode: 'line', dirRef: 'next' },
    applyForm: { useX:true, useY:true, x:0, y:0 },
    gradeSizes: makeDefaultGradeSizes(),
    baseSizeIndex: DEFAULT_BASE_SIZE_INDEX,
    selectedGradePoint: null, // index of point being edited in grade tool
    selectedGradeButton: null,
    selectedGradeCutline: null, // {li, pi}
    selectedGradeNotch: null, // notch index on selectedShapeId — per-size slide along edge
    gradeMultiCorners: [], // corner indices on selectedShapeId — box-select or shift-click for shared Step X/Y
    gradeSelectedSizes: [], // size indices currently checked in the grade table (persists across points, for copy/paste)
    gradeClipboard: null, // {si: {dx, dy}} — copied step values keyed by size index
    measurePoints: [],
    measurePopupPos: null, // {x,y} px within #canvas-viewport — user-draggable result box
    markerPopupPos: null,
    markerPopupHidden: false,
    measureEnabled: true, // point-to-point measure alongside Grade tool
    measurePickArmed: false, // next canvas clicks add measure points (Grade tool)
    mirrorTargetId: null,
    mirrorAxis: [],
    mirrorAxisLine: null, // {A:{x,y}, B:{x,y}} px — drawn mirror axis (alternative to two vertex picks)
    mirrorAxisEditing: true, // false after Finish — axis stays visible until Edit axis
    merge: {aShapeId:null, aIdx:[], bShapeId:null, bIdx:[], joined:false, movingBId:null, bUndoSnapshot:null, combineTouch:[], unmergePick:null},
    foldSelection: {shapeId:null, indices:[]},
    notchForm: {dist:2, depth:0.6, width:0.25, type:'v'},
    editingNotch: null, // {shapeId, index} — set when a placed notch is clicked, to edit it in place
    editingNotchGradeSize: null, // size index for distance edit — base size updates t; other sizes update distGrade only
    hpglLayers: {cut:1, seam:2, notch:1, grain:1, text:1, internal:0, button:1}, // which HPGL pen number each element type is written on; pen 0 means "off / not exported"
    blendSelection: {shapeId:null, indices:[]},
    seamRange: {shapeId:null, indices:[]}, // two-point seam allowance range selection
    seamMiterLimit: 15, // max miter spike length = this × seam width (Clipper-style); bevel only beyond this
    seamAcuteMiterDeg: 28, // below this boundary turn (°), clamp miters instead of full spike
    seamAcuteMaxSpike: 1.75, // max miter apex distance from corner = this × seam (acute joins only)
    slash: {shapeId:null, indices:[], amount:3},
    foldCrop: {shapeId:null, indices:[], side:null},
    split: {shapeId:null, startIdx:null, endIdx:null, midPoints:[], curveFlags:[], curveMode:false},
    offsetSel: {shapeId:null, edgeAmounts:{}, rangeIndices:[], uniformCm:1.5}, // per-edge offset amounts (px), plus a 2-point range selector like the Seam tool
    transformSel: {shapeId:null, pivotIdx:null, angle:0, scale:100},
    alignSel: {shapeId:null, edgeIndex:null, cutlineIndex:null, targetDeg:0},
    distributeSel: {shapeId:null, indices:[], pointCount:5},
    arrayForm: {pinCanvasOrigin:false, startXcm:0, startYcm:0, gapCm:2, rowWidthCm:200, rowGapCm:3, onlySelection:false},
    lastEmptyPanClick: {t:0, x:0, y:0},
    spacePanHeld: false,
    filletSel: {shapeId:null, pointIdx:null, radius:1},
    dartSel: {shapeId:null, tipIdx:null, newIdx:null, mode:'transfer', edgeIdx:null, distVal:2, intakeVal:2, lengthVal:8},
    buttonSel: {shapeId:null, selectedIdx:null, refEdgeIdx:null, travelVal:2},
    cutline: {shapeId:null, points:[], segCurve:[], curveMode:false},
    multiSelect: [],
    selectMultiVertices: [], // vertex indices on selectedShapeId — box-select with Select/Move
    selectMultiButtons: [], // button indices on selectedShapeId — box-select with Select/Move/Grade
    selectMultiCutlinePoints: [], // {shapeId, li, pi} — box-select with Select/Move/Grade
    inspector: {maintainAspect:true, anchor:'mc'},
    snapEnabled: true,
    yieldResult: null,
    draw: null, // {points:[], segCurve:[], curveMode:false}
    drag: null,
    guides: [], // {id, type:'v'|'h', pos} — pos in internal px, same space as shape points
    selectedGuideId: null,
    activeSnapGuideIds: [], // transient — guides currently being snapped to, for highlight
    traceImage: null, // {href, w, h} — optional reference photo imported from a Pattern Tracer .wcs file
    view: {
      showRulers: true,
      showGrid: true,
      showGuides: true,
      showSnap: true,
      showAxis: false,
      showPoints: false,
      showLeftToolbar: true,
      showRightPanel: true,
      showStatusBar: true,
    },
    marker: {
      widthCm: 150,          // fixed fabric width (always true cm, like PDF export — display converts to state.unit)
      lengthMode: 'auto',    // 'auto' fits the length to whatever's placed; 'fixed' uses lengthCm and just warns on overflow
      lengthCm: 300,
      placements: [],        // {id, shapeId, x, y, rot, mirror} — x/y are the piece's centroid position in cm from the marker's top-left corner
      selectedId: null,
      originSet: false,
      originPx: {x:0, y:0},  // where the marker's top-left corner sits in the shared canvas px space
      packCursor: {x:0, y:0, rowH:0}, // shelf-packing cursor used when auto-placing newly added pieces
    },
  };

  const COLORS = ['#5eead4','#8fa8ff','#f0a960','#e8617c','#c9a4ff','#7fd858'];
  const CM_PER_INCH = 2.54;

  function cmToPxAbs(cm){ return cm*PX_PER_CM; } // always true centimeters — for PDF export physical accuracy only
  function pxToCmAbs(px){ return px/PX_PER_CM; }
  function cmToPx(val){ // val is in the CURRENTLY SELECTED display unit; converts to internal px
    const cm = state.unit==='in' ? val*CM_PER_INCH : val;
    return cm*PX_PER_CM;
  }
  function pxToCm(px){ // returns a value in the CURRENTLY SELECTED display unit (name kept for compatibility with existing call sites)
    const cm = px/PX_PER_CM;
    return state.unit==='in' ? cm/CM_PER_INCH : cm;
  }
  function cmToDisplayUnit(cm){ return state.unit==='in' ? cm/CM_PER_INCH : cm; } // real cm -> value shown in the currently selected unit
  function displayUnitToCm(v){ return state.unit==='in' ? v*CM_PER_INCH : v; }   // value typed in the currently selected unit -> real cm
  function uid(){ return state.nextId++; }
  function dist(a,b){ return Math.hypot(a.x-b.x, a.y-b.y); }
  // Returns a point `distance` px from `anchor` at `angleDeg` (0=right, 90=up, 180=left, 270=down).
  function pointAtAngle(anchor, distance, angleDeg){
    const rad = angleDeg*Math.PI/180;
    return {x: anchor.x + distance*Math.cos(rad), y: anchor.y - distance*Math.sin(rad)};
  }
  /** Canvas degrees (same as pointAtAngle: 0=right, 90=up) for a unit vector. */
  function unitVectorToAngleDeg(vx, vy){
    return Math.atan2(-vy, vx)*180/Math.PI;
  }
  /** Reference direction for curve handle angle buttons: the straight boundary edge meeting at that anchor (not the curve chord or other handle). */
  function curveHandleNearbyEdgeAngleDeg(shape, edgeIdx, handleIdx){
    const n = shape.points.length;
    const startVtx = edgeIdx;
    const endVtx = shape.closed ? (edgeIdx+1)%n : edgeIdx+1;
    let dx=1, dy=0;
    if(handleIdx===0){
      const cur = shape.points[startVtx];
      const prev = shape.closed ? shape.points[(startVtx-1+n)%n] : (startVtx>0 ? shape.points[startVtx-1] : null);
      if(prev){ dx = cur.x-prev.x; dy = cur.y-prev.y; }
      else { const [ea,eb]=edgeEndpoints(shape, edgeIdx); dx = eb.x-ea.x; dy = eb.y-ea.y; }
    } else {
      const cur = shape.points[endVtx];
      const next = shape.closed ? shape.points[(endVtx+1)%n] : (endVtx<n-1 ? shape.points[endVtx+1] : null);
      if(next){ dx = next.x-cur.x; dy = next.y-cur.y; }
      else if(endVtx>0){ const prev = shape.points[endVtx-1]; dx = cur.x-prev.x; dy = cur.y-prev.y; }
    }
    const len = Math.hypot(dx,dy)||1;
    return unitVectorToAngleDeg(dx/len, dy/len);
  }
  function centroid(points){ let x=0,y=0; points.forEach(p=>{x+=p.x;y+=p.y;}); return {x:x/points.length,y:y/points.length}; }
  function getBBox(points){
    const xs=points.map(p=>p.x), ys=points.map(p=>p.y);
    const x=Math.min(...xs), y=Math.min(...ys);
    return {x,y,w:Math.max(...xs)-x, h:Math.max(...ys)-y};
  }
  function bboxAnchorPoint(bb, anchor){
    const ax = {tl:0, tc:.5, tr:1, ml:0, mc:.5, mr:1, bl:0, bc:.5, br:1}[anchor] ?? .5;
    const ay = {tl:0, tc:0, tr:0, ml:.5, mc:.5, mr:.5, bl:1, bc:1, br:1}[anchor] ?? .5;
    return {x: bb.x + bb.w * ax, y: bb.y + bb.h * ay};
  }
  function translateShape(shape, dx, dy){
    if(!shape || (!dx && !dy)) return;
    shape.points = shape.points.map(p=>({x:p.x+dx, y:p.y+dy}));
    if(shape.grainline){
      shape.grainline.a = {x:shape.grainline.a.x+dx, y:shape.grainline.a.y+dy};
      shape.grainline.b = {x:shape.grainline.b.x+dx, y:shape.grainline.b.y+dy};
    }
    if(shape.mergeHalves){
      shape.mergeHalves.forEach(h=>{
        h.points = h.points.map(p=>({x:p.x+dx, y:p.y+dy}));
        h.segControl = (h.segControl||[]).map(c=>{
          if(!c) return null;
          if(Array.isArray(c)) return [{x:c[0].x+dx,y:c[0].y+dy},{x:c[1].x+dx,y:c[1].y+dy}];
          return {x:c.x+dx, y:c.y+dy};
        });
        if(h.grainline){
          h.grainline.a = {x:h.grainline.a.x+dx, y:h.grainline.a.y+dy};
          h.grainline.b = {x:h.grainline.b.x+dx, y:h.grainline.b.y+dy};
        }
      });
    }
    shape.segControl = (shape.segControl||[]).map(c=>{
      if(!c) return null;
      if(Array.isArray(c)) return [{x:c[0].x+dx,y:c[0].y+dy},{x:c[1].x+dx,y:c[1].y+dy}];
      return {x:c.x+dx, y:c.y+dy};
    });
    (shape.internalLines||[]).forEach(l=>{
      l.points = l.points.map(p=>({x:p.x+dx,y:p.y+dy}));
      if(l.segControl) l.segControl = l.segControl.map(c=>{
        if(!c) return null;
        return Array.isArray(c) ? [{x:c[0].x+dx,y:c[0].y+dy},{x:c[1].x+dx,y:c[1].y+dy}] : {x:c.x+dx,y:c.y+dy};
      });
    });
    (shape.buttonPoints||[]).forEach(bp=>{ bp.x += dx; bp.y += dy; });
    translateFullPatternSourceSnapshot(shape, dx, dy);
  }
  function scaleShapeToBBox(shape, targetBb, anchor, maintainAspect){
    const bb = getBBox(shape.points);
    if(bb.w < 1e-6 || bb.h < 1e-6) return;
    let sx = targetBb.w / bb.w;
    let sy = targetBb.h / bb.h;
    if(maintainAspect){ const s = Math.min(sx, sy); sx = sy = s; }
    const origin = bboxAnchorPoint(bb, anchor);
    const newW = bb.w * sx;
    const newH = bb.h * sy;
    const destOrigin = bboxAnchorPoint({x:targetBb.x, y:targetBb.y, w:newW, h:newH}, anchor);
    const mapPt = p=>({
      x: destOrigin.x + (p.x - origin.x) * sx,
      y: destOrigin.y + (p.y - origin.y) * sy,
    });
    shape.points = shape.points.map(mapPt);
    shape.segControl = (shape.segControl||[]).map(c=>{
      if(!c) return null;
      if(Array.isArray(c)) return [mapPt(c[0]), mapPt(c[1])];
      return mapPt(c);
    });
    if(shape.grainline){
      shape.grainline.a = mapPt(shape.grainline.a);
      shape.grainline.b = mapPt(shape.grainline.b);
    }
    (shape.internalLines||[]).forEach(l=>{
      l.points = l.points.map(mapPt);
      if(l.segControl) l.segControl = l.segControl.map(c=>{
        if(!c) return null;
        return Array.isArray(c) ? [mapPt(c[0]), mapPt(c[1])] : mapPt(c);
      });
    });
    (shape.buttonPoints||[]).forEach(bp=>{ const m = mapPt(bp); bp.x = m.x; bp.y = m.y; });
    if(shape.fullPatternSource) remapFullPatternSourceAfterTransform(shape, mapPt);
  }
  function segCount(shape){ return shape.closed ? shape.points.length : shape.points.length-1; }
  // The two possible interior point sets on either side of a fold line through i1/i2 (the axis
  // points themselves are excluded — they sit on the line and never move either way).
  function foldSets(shape, i1, i2){
    const n = shape.points.length;
    const forward = []; for(let k=(i1+1)%n; k!==i2; k=(k+1)%n) forward.push(k);
    const backward = []; for(let k=(i2+1)%n; k!==i1; k=(k+1)%n) backward.push(k);
    return {forward, backward};
  }
  function shapeWithFoldInfo(preferredShapeId){
    const pick = (id)=>{
      if(id==null) return null;
      const s = shapeById(id);
      return (s && s.foldInfo) ? s : null;
    };
    return pick(preferredShapeId) || pick(state.foldCrop.shapeId) || pick(state.selectedShapeId)
      || state.shapes.find(sh=>sh.foldInfo) || null;
  }
  function unfoldFoldedShape(shape){
    if(!shape || !shape.foldInfo) return false;
    const fi = shape.foldInfo;
    const A = shape.points[fi.axisA], B = shape.points[fi.axisB];
    if(!A || !B) return false;
    const pathSet = new Set(fi.indices);
    const n = shape.points.length;
    // Lay the folded flap flat again by mirroring it back across the fold line (same as fold, applied
    // once more). Uses current point/handle positions so edits made while folded carry into the flat piece.
    fi.indices.forEach(idx=>{
      shape.points[idx] = reflectPoint(shape.points[idx], A, B);
    });
    const sc = segCount(shape);
    for(let i=0;i<sc;i++){
      const startF = pathSet.has(i), endF = pathSet.has((i+1)%n);
      if(!startF && !endF) continue;
      const c = shape.segControl[i];
      if(!c) continue;
      shape.segControl[i] = Array.isArray(c)
        ? [reflectPoint(c[0], A, B), reflectPoint(c[1], A, B)]
        : reflectPoint(c, A, B);
    }
    delete shape.foldInfo;
    return true;
  }
  // Returns the list of edge indices walking from point i1 to point i2 along the piece's own
  // perimeter, always going forward in point order (i.e. clockwise, the direction pieces are
  // normally drawn in) — never the shorter side. Each edge keeps whatever straight/curve nature
  // it already has; only which edges are included changes here.
  function seamRangeEdgeIndices(shape, i1, i2){
    const n = shape.points.length;
    if(!shape.closed){
      let a=i1, b=i2; if(a>b){ const t=a; a=b; b=t; }
      const arr=[]; for(let i=a;i<b;i++) arr.push(i);
      return arr;
    }
    const arr=[]; for(let i=i1;i!==i2;i=(i+1)%n) arr.push(i);
    return arr;
  }
  function offsetRangeEdgeIndices(shape, i1, i2){
    if(!shape.closed || Math.abs(signedArea(shape.points)) < 1e-9){
      return seamRangeEdgeIndices(shape, i1, i2);
    }
    const n = shape.points.length;
    const step = signedArea(shape.points) > 0 ? 1 : -1;
    const edges = [];
    for(let i=i1; i!==i2; i=(i+step+n)%n){
      edges.push(step > 0 ? i : (i-1+n)%n);
    }
    return edges;
  }
  function cumulativeGrade(pointGradeArr, sizeIndex, baseIndex){
    let dx=0, dy=0;
    if(sizeIndex > baseIndex){
      for(let k=baseIndex+1; k<=sizeIndex; k++){ const g=pointGradeArr[k]||{dx:0,dy:0}; dx+=g.dx; dy+=g.dy; }
    } else if(sizeIndex < baseIndex){
      for(let k=sizeIndex; k<baseIndex; k++){ const g=pointGradeArr[k]||{dx:0,dy:0}; dx-=g.dx; dy-=g.dy; }
    }
    return {dx,dy};
  }
  function emptyNotchDistGrade(){ return state.gradeSizes.map(()=>({dd:0})); }
  function ensureNotchDistGradeArray(arr){
    if(!arr || !arr.length) return emptyNotchDistGrade();
    while(arr.length < state.gradeSizes.length) arr.push({dd:0});
    return arr;
  }
  function ensureNotchDistGrades(nt){
    if(!nt) return;
    nt.distGrade = ensureNotchDistGradeArray(nt.distGrade);
  }
  function notchDistGradeHasRules(arr){
    const pg = arr || [];
    for(let si=0; si<state.gradeSizes.length; si++){
      if(si === state.baseSizeIndex) continue;
      if(Math.abs((pg[si]||{dd:0}).dd) > 1e-6) return true;
    }
    return false;
  }
  function edgeBezierControl(shape, edgeIdx){
    const [a,b] = edgeEndpoints(shape, edgeIdx);
    if(!shape.segCurve[edgeIdx]) return null;
    return shape.segControl[edgeIdx] || defaultControl(a,b);
  }
  /** Arc length from edge start to bezier parameter t (not chord × t on curves). */
  function arcLengthPxAtT(shape, idx, targetT, steps=64){
    const [a,b] = edgeEndpoints(shape, idx);
    const tClamped = Math.max(0, Math.min(1, targetT));
    if(!shape.segCurve[idx]) return dist(a,b) * tClamped;
    const ctrl = edgeBezierControl(shape, idx);
    let prev=a, acc=0;
    for(let k=1;k<=steps;k++){
      const t=k/steps;
      const p=bezierPoint(a,b,ctrl,t);
      const segLen=dist(prev,p);
      if(t>=tClamped){
        const tPrev=(k-1)/steps;
        if(t>tClamped && k>0){
          const frac = (tClamped-tPrev)/(t-tPrev);
          return acc + frac*segLen;
        }
        return acc + segLen;
      }
      acc+=segLen; prev=p;
    }
    return acc;
  }
  function arcLengthPxAtTGraded(shape, idx, targetT, sizeIndex, steps=64){
    const {a,b,ctrl} = gradedEdgeEndpointsAndControl(shape, idx, sizeIndex);
    const tClamped = Math.max(0, Math.min(1, targetT));
    if(!shape.segCurve[idx]) return dist(a,b) * tClamped;
    let prev=a, acc=0;
    for(let k=1;k<=steps;k++){
      const t=k/steps;
      const p=bezierPoint(a,b,ctrl,t);
      const segLen=dist(prev,p);
      if(t>=tClamped){
        const tPrev=(k-1)/steps;
        if(t>tClamped && k>0){
          const frac = (tClamped-tPrev)/(t-tPrev);
          return acc + frac*segLen;
        }
        return acc + segLen;
      }
      acc+=segLen; prev=p;
    }
    return acc;
  }
  /** Default arc distance from edge start at a size (same arc-length proportion as base, after corner grade). */
  function notchProportionalDistPx(shape, nt, sizeIndex){
    const baseLen = edgeArcLengthPx(shape, nt.edgeIndex);
    if(baseLen < 1e-9) return 0;
    const proportion = arcLengthPxAtT(shape, nt.edgeIndex, nt.t) / baseLen;
    return proportion * gradedEdgeArcLengthPx(shape, nt.edgeIndex, sizeIndex);
  }
  /** Extra slide along the edge for one size only — does not affect other sizes. */
  function notchSizeOnlyAdjustPx(nt, sizeIndex){
    if(sizeIndex === state.baseSizeIndex) return 0;
    return (nt.distGrade && nt.distGrade[sizeIndex]) ? nt.distGrade[sizeIndex].dd : 0;
  }
  function notchDistAlongEdgePx(shape, nt, sizeIndex){
    return notchProportionalDistPx(shape, nt, sizeIndex) + notchSizeOnlyAdjustPx(nt, sizeIndex);
  }
  /** Set notch distance along edge for one size — base size changes t; others only change that size's distGrade. */
  function applyNotchDistanceForSize(shape, nt, sizeIndex, distCm){
    ensureNotchDistGrades(nt);
    const edgeLenPx = gradedEdgeArcLengthPx(shape, nt.edgeIndex, sizeIndex);
    const targetPx = Math.max(0, Math.min(edgeLenPx, cmToPx(distCm)));
    if(sizeIndex === state.baseSizeIndex || sizeIndex == null){
      nt.t = edgeLenPx > 0 ? tFromArcLengthPx(shape, nt.edgeIndex, targetPx) : 0;
      return;
    }
    const propPx = notchProportionalDistPx(shape, nt, sizeIndex);
    if(!nt.distGrade[sizeIndex]) nt.distGrade[sizeIndex] = {dd:0};
    nt.distGrade[sizeIndex].dd = targetPx - propPx;
  }
  function syncNotchFormForEditTarget(shape, nt){
    const gsi = state.editingNotchGradeSize;
    const sizeIdx = gsi != null ? gsi : state.baseSizeIndex;
    const distCm = pxToCm(notchDistAlongEdgePx(shape, nt, sizeIdx));
    state.notchForm.dist = +distCm.toFixed(2);
    state.notchForm.depth = pxToCm(nt.depth);
    state.notchForm.width = pxToCm(nt.width||cmToPx(0.25));
    state.notchForm.type = nt.type||'v';
  }
  function ensureGradePointExcluded(shape){
    if(!shape) return [];
    if(!shape.pointGradeExcluded || shape.pointGradeExcluded.length !== shape.points.length){
      const prev = shape.pointGradeExcluded || [];
      shape.pointGradeExcluded = shape.points.map((_,i)=> !!prev[i]);
    }
    return shape.pointGradeExcluded;
  }
  /** Immutable sample (base) coords per corner — excluded grading always uses this, not baked points. */
  function ensurePointGradeSamples(shape){
    if(!shape) return [];
    if(!shape.pointGradeSamples || shape.pointGradeSamples.length !== shape.points.length){
      const prev = shape.pointGradeSamples || [];
      shape.pointGradeSamples = shape.points.map((p,i)=>{
        const s = prev[i];
        return (s && typeof s.x==='number') ? {x:s.x, y:s.y} : {x:p.x, y:p.y};
      });
    }
    return shape.pointGradeSamples;
  }
  function cornerSamplePosition(shape, pi){
    const s = ensurePointGradeSamples(shape)[pi];
    if(s) return {x:s.x, y:s.y};
    const p = shape.points[pi];
    return p ? {x:p.x, y:p.y} : {x:0, y:0};
  }
  function cornerBasePointForDelta(shape, pi){
    return isCornerGradeExcluded(shape, pi) ? cornerSamplePosition(shape, pi) : shape.points[pi];
  }
  function cloneSegCtrl(ctrl){
    if(!ctrl) return null;
    if(Array.isArray(ctrl)) return [{...ctrl[0]},{...ctrl[1]}];
    return {...ctrl};
  }
  /** Original undivided edge controls stored on a point inserted into a curve (for exclude→span). */
  function ensurePointGradeBridge(shape){
    if(!shape) return [];
    if(!shape.pointGradeBridge || shape.pointGradeBridge.length !== shape.points.length){
      const prev = shape.pointGradeBridge || [];
      shape.pointGradeBridge = shape.points.map((_,i)=> prev[i] || null);
    }
    return shape.pointGradeBridge;
  }
  /** Dropped after insert — nesting span always follows live segControl / points. */
  function invalidatePointGradeBridge(shape){
    if(!shape) return;
    shape.pointGradeBridge = shape.points.map(()=>null);
  }
  function isCornerGradeExcluded(shape, pIdx){
    const ex = ensureGradePointExcluded(shape);
    return !!ex[pIdx];
  }
  function isCutlinePointGradeExcluded(line, pi){
    const p = line && line.points && line.points[pi];
    return !!(p && p.gradeExcluded);
  }
  function isButtonGradeExcluded(bp){
    return !!(bp && bp.gradeExcluded);
  }
  function gradeEditIsExcluded(shape, opts){
    opts = opts || {};
    if(opts.buttonIdx != null) return isButtonGradeExcluded(shape.buttonPoints && shape.buttonPoints[opts.buttonIdx]);
    if(opts.cutline){
      const line = shape.internalLines && shape.internalLines[opts.cutline.li];
      return line ? isCutlinePointGradeExcluded(line, opts.cutline.pi) : false;
    }
    if(opts.pIdx != null) return isCornerGradeExcluded(shape, opts.pIdx);
    return false;
  }
  function gradeExcludePanelHTML(shape, opts){
    opts = opts || {};
    const inputId = opts.inputId || 'gradeExcludePoint';
    const excluded = gradeEditIsExcluded(shape, opts);
    const excludeTip = 'Keep this point at the base/sample position on every size (other points still grade). When excluded, this point has no size steps of its own; dashed outlines still follow the same curve segments and move with neighbouring corners.';
    return '<div class="gr-pin-bar'+(excluded?' is-excluded':'')+'">'+
      '<div class="gr-pin-meta">'+
        '<span class="gr-pin-dot" aria-hidden="true"></span>'+
        '<span class="gr-pin-title">'+(excluded ? 'Pinned at base' : 'Exclude from grading')+'</span>'+
        panelInfoIcon(excludeTip)+
      '</div>'+
      '<label class="gr-switch" for="'+inputId+'" title="Exclude from grading">'+
        '<input type="checkbox" id="'+inputId+'" '+(excluded?'checked':'')+
        (opts.pIdx!=null ? ' data-grade-exclude-corner="'+opts.pIdx+'"' : '')+
        (opts.cutline ? ' data-grade-exclude-cutline="'+opts.cutline.li+'" data-grade-exclude-cpt="'+opts.cutline.pi+'"' : '')+
        (opts.buttonIdx!=null ? ' data-grade-exclude-button="'+opts.buttonIdx+'"' : '')+
        '>'+
        '<span class="gr-switch-track"><span class="gr-switch-thumb"></span></span>'+
      '</label>'+
      '</div>';
  }
  function pointHasActiveGradeSteps(shape, pi){
    const pg = ensurePointGradeArray(shape.pointGrades[pi]);
    for(let si=0; si<pg.length; si++){
      if(si===state.baseSizeIndex) continue;
      const g = pg[si];
      if(Math.abs(g.dx)>1e-6 || Math.abs(g.dy)>1e-6) return true;
    }
    return false;
  }
  /** Clear interpolated grade steps on curve-split points so only true graded corners drive the span. */
  function clearGradeStepsAlongBoundaryFromExcluded(shape, anchorIdx){
    if(!shape || anchorIdx==null) return;
    const n = shape.points.length;
    const excl = ensureGradePointExcluded(shape);
    function march(step){
      let k = anchorIdx, guard = 0;
      while(guard < n){
        if(shape.closed) k = (k + step + n) % n;
        else k += step;
        if(!shape.closed && (k < 0 || k >= n)) return;
        if(k === anchorIdx) return;
        if(excl[k]) return;
        if(pointHasActiveGradeSteps(shape, k)) return;
        shape.pointGrades[k] = shape.pointGrades[k].map(()=>({dx:0,dy:0}));
        guard++;
      }
    }
    march(1);
    march(-1);
  }
  function gradeShiftAtSpanT(dA, dB, t){
    return {x: (1-t)*dA.x + t*dB.x, y: (1-t)*dB.y + t*dB.y};
  }
  function walkInteriorVertexIndices(shape, fromIdx, toIdx){
    const out = [];
    const n = shape.points.length;
    let k = fromIdx, guard = 0;
    while(k !== toIdx && guard <= n){
      if(shape.closed) k = (k+1)%n; else k++;
      if(!shape.closed && k >= n) break;
      if(k === toIdx) break;
      out.push(k);
      guard++;
    }
    return out;
  }
  function useGradeSpanBetween(shape, fromIdx, toIdx){
    const inter = walkInteriorVertexIndices(shape, fromIdx, toIdx);
    if(!inter.length) return false;
    const excl = ensureGradePointExcluded(shape);
    // Collapse only when every interior vertex on this boundary segment is excluded — never skip graded corners.
    return inter.every(i=>excl[i]);
  }
  function vertexOnBoundaryWalk(shape, fromIdx, vtxIdx, toIdx){
    if(vtxIdx === fromIdx || vtxIdx === toIdx) return true;
    return walkInteriorVertexIndices(shape, fromIdx, toIdx).includes(vtxIdx);
  }
  /** Furthest visible corner along the boundary that still crosses an excluded (invisible) point from i. */
  function furthestVisOnSameExcludedSpan(shape, vis, startK){
    const i = vis[startK];
    const m = vis.length;
    if(!shape.closed){
      let best = Math.min(startK+1, m-1);
      for(let t=startK+2; t<m; t++){
        if(useGradeSpanBetween(shape, i, vis[t])) best = t; else break;
      }
      return best;
    }
    let bestK = (startK+1)%m;
    for(let o=2; o<m; o++){
      const candK = (startK+o)%m;
      if(candK === startK) break;
      if(!useGradeSpanBetween(shape, i, vis[candK])) break;
      bestK = candK;
    }
    return bestK;
  }
  function clearGradeStepsIfOnInvisibleSpan(shape, vtxIdx){
    const vis = gradedOutlineVertexIndices(shape);
    ensureGradePointExcluded(shape);
    for(let a=0;a<vis.length;a++){
      const i = vis[a];
      const endK = furthestVisOnSameExcludedSpan(shape, vis, a);
      const j = vis[endK];
      if(!useGradeSpanBetween(shape, i, j)) continue;
      if(!vertexOnBoundaryWalk(shape, i, vtxIdx, j)) continue;
      if(vtxIdx === i || vtxIdx === j) return;
      shape.pointGrades[vtxIdx] = ensurePointGradeArray(shape.pointGrades[vtxIdx]).map(()=>({dx:0,dy:0}));
      shape.pointGradeExcluded[vtxIdx] = false;
      return;
    }
  }
  function vertexArcRatioOnWalk(shape, fromIdx, vtxIdx, toIdx){
    let total = 0, toVtx = 0, found = false;
    foreachBoundaryEdgeOnWalk(shape, fromIdx, toIdx, (edgeIdx)=>{
      const el = edgeArcLengthPx(shape, edgeIdx);
      const endIdx = shape.closed ? (edgeIdx+1)%shape.points.length : edgeIdx+1;
      if(endIdx === vtxIdx){ toVtx = total + el; found = true; }
      else if(vtxIdx === edgeIdx){ toVtx = total; found = true; }
      total += el;
    });
    if(!found || total < 1e-6) return 0;
    return Math.max(0, Math.min(1, toVtx / total));
  }
  function sampleBoundaryWalkPoints(shape, fromIdx, toIdx, stepsPerCurve){
    const samples = [];
    let totalLen = 0;
    const edgeLens = [];
    foreachBoundaryEdgeOnWalk(shape, fromIdx, toIdx, (edgeIdx)=>{
      const len = edgeArcLengthPx(shape, edgeIdx);
      edgeLens.push({edgeIdx, len});
      totalLen += len;
    });
    let acc = 0;
    edgeLens.forEach(({edgeIdx, len})=>{
      const [ba, bb] = edgeEndpoints(shape, edgeIdx);
      const n = shape.segCurve[edgeIdx] ? stepsPerCurve : 1;
      for(let k=1;k<=n;k++){
        const lt = k/n;
        let Q;
        if(shape.segCurve[edgeIdx]){
          const ctrl = shape.segControl[edgeIdx]||defaultControl(ba, bb);
          Q = bezierPoint(ba, bb, ctrl, lt);
        } else {
          Q = {x: ba.x+(bb.x-ba.x)*lt, y: ba.y+(bb.y-ba.y)*lt};
        }
        const arcHere = acc + len*lt;
        const t = totalLen > 0 ? arcHere/totalLen : 0;
        samples.push({Q, t});
      }
      acc += len;
    });
    return samples;
  }
  /** Passive knots between graded corners — slide along the real boundary arc (not a single span cubic). */
  function applyInvisibleExcludedGradeSpans(shape, pts){
    const vis = gradedOutlineVertexIndices(shape);
    const excl = ensureGradePointExcluded(shape);
    const m = vis.length;
    const loop = shape.closed ? m : m-1;
    for(let k=0;k<loop;k++){
      const i = vis[k], j = vis[(k+1)%m];
      if(!useGradeSpanBetween(shape, i, j)) continue;
      const dA = {x: pts[i].x-shape.points[i].x, y: pts[i].y-shape.points[i].y};
      const dB = {x: pts[j].x-shape.points[j].x, y: pts[j].y-shape.points[j].y};
      walkInteriorVertexIndices(shape, i, j).forEach(vidx=>{
        if(pointHasActiveGradeSteps(shape, vidx) && !excl[vidx]) return;
        const t = vertexArcRatioOnWalk(shape, i, vidx, j);
        const shift = gradeShiftAtSpanT(dA, dB, t);
        const base = excl[vidx] ? cornerSamplePosition(shape, vidx) : shape.points[vidx];
        pts[vidx] = {x: base.x+shift.x, y: base.y+shift.y};
      });
    }
  }
  function gradedOutlinePoints(shape, sizeIndex){
    const pts = gradedPoints(shape, sizeIndex);
    if(shapeHasExcludedGradeCorners(shape)) applyInvisibleExcludedGradeSpans(shape, pts);
    return pts;
  }
  /** Final canvas position for one corner at a grade size — excluded corners always use sample/base coords. */
  function cornerGradePosition(shape, pi, sizeIndex){
    const p = shape.points[pi];
    if(!p) return {x:0, y:0};
    if(isCornerGradeExcluded(shape, pi)) return cornerSamplePosition(shape, pi);
    const g = cumulativeGrade(ensurePointGradeArray(shape.pointGrades[pi]), sizeIndex, state.baseSizeIndex);
    return {x:p.x+g.dx, y:p.y+g.dy};
  }
  function gradedPoints(shape, sizeIndex){
    return shape.points.map((_,pi)=> cornerGradePosition(shape, pi, sizeIndex));
  }
  /** Vertex indices used in grade preview — excluded interior points are omitted (ends kept on open lines). */
  function gradedOutlineVertexIndices(shape){
    const n = shape.points.length;
    const excl = ensureGradePointExcluded(shape);
    const vis = [];
    for(let i=0;i<n;i++){
      if(excl[i]){
        if(!shape.closed && (i===0 || i===n-1)) vis.push(i);
        continue;
      }
      vis.push(i);
    }
    if(vis.length < 2 && n >= 2) return [0, n-1];
    return vis;
  }
  /** Edge index from i→j when they are adjacent on the boundary; else −1 (bridge over excluded points). */
  function boundaryEdgeIndexBetween(shape, i, j){
    const n = shape.points.length;
    if(!shape.closed){
      return (j === i+1) ? i : -1;
    }
    return (j === (i+1)%n) ? i : -1;
  }
  function appendGradedBoundaryEdge(d, shape, pts, edgeIdx){
    const n = pts.length;
    const j = (edgeIdx+1)%n;
    const b = pts[j];
    const ba = cornerBasePointForDelta(shape, edgeIdx);
    const bb = cornerBasePointForDelta(shape, j);
    if(shape.segCurve[edgeIdx]){
      const ctrl = shape.segControl[edgeIdx];
      if(Array.isArray(ctrl)){
        const da = {x:pts[edgeIdx].x-ba.x, y:pts[edgeIdx].y-ba.y};
        const db = {x:b.x-bb.x, y:b.y-bb.y};
        const c1={x:ctrl[0].x+da.x, y:ctrl[0].y+da.y};
        const c2={x:ctrl[1].x+db.x, y:ctrl[1].y+db.y};
        d += 'C '+c1.x+' '+c1.y+' '+c2.x+' '+c2.y+' '+b.x+' '+b.y+' ';
      } else {
        const c = ctrl || defaultControl(shape.points[edgeIdx], shape.points[j]);
        const da = {x:pts[edgeIdx].x-ba.x, y:pts[edgeIdx].y-ba.y};
        const db = {x:b.x-bb.x, y:b.y-bb.y};
        d += 'Q '+(c.x+0.5*(da.x+db.x))+' '+(c.y+0.5*(da.y+db.y))+' '+b.x+' '+b.y+' ';
      }
    } else {
      d += 'L '+b.x+' '+b.y+' ';
    }
    return d;
  }
  /** Walk boundary edges from vtx fromIdx toward toIdx (increasing index; wrap if closed). */
  function foreachBoundaryEdgeOnWalk(shape, fromIdx, toIdx, fn){
    const n = shape.points.length;
    if(fromIdx === toIdx) return;
    if(!shape.closed){
      if(fromIdx >= toIdx) return;
      for(let k=fromIdx; k<toIdx; k++) fn(k);
      return;
    }
    let k = fromIdx, steps = 0;
    while(k !== toIdx && steps <= n){
      fn(k);
      k = (k+1)%n;
      steps++;
    }
  }
  function appendGradedBoundaryWalk(d, shape, pts, fromIdx, toIdx){
    foreachBoundaryEdgeOnWalk(shape, fromIdx, toIdx, (edgeIdx)=>{
      d = appendGradedBoundaryEdge(d, shape, pts, edgeIdx);
    });
    return d;
  }
  function boundaryWalkEdgeList(shape, fromIdx, toIdx){
    const edges = [];
    foreachBoundaryEdgeOnWalk(shape, fromIdx, toIdx, (ei)=> edges.push(ei));
    return edges;
  }
  /** Recover original cubic A,C1,C2,B from a de Casteljau split into two cubics (approx t by arc length). */
  function recoverCubicFromSplitPair(shape, e0, e1, fromIdx, toIdx){
    const A = shape.points[fromIdx], B = shape.points[toIdx];
    const c0 = shape.segControl[e0], c1 = shape.segControl[e1];
    if(!Array.isArray(c0) || !Array.isArray(c1)) return null;
    const len0 = edgeArcLengthPx(shape, e0), len1 = edgeArcLengthPx(shape, e1);
    const t = len0 / ((len0+len1) || 1);
    if(t < 1e-4 || t > 1-1e-4) return null;
    const L1 = c0[0], R2 = c1[1];
    return {
      A, B,
      c1: {x: A.x+(L1.x-A.x)/t, y: A.y+(L1.y-A.y)/t},
      c2: {x: (R2.x-t*B.x)/(1-t), y: (R2.y-t*B.y)/(1-t)},
      curved: true
    };
  }
  /**
   * Corner→corner cubic skipping excluded midpoints — from current outline (live segControl / points).
   */
  function baseCubicControlsForInvisibleSpan(shape, fromIdx, toIdx){
    const edges = boundaryWalkEdgeList(shape, fromIdx, toIdx);
    if(!edges.length) return null;
    const A = shape.points[fromIdx], B = shape.points[toIdx];
    if(edges.length===2 && shape.segCurve[edges[0]] && shape.segCurve[edges[1]]){
      const recovered = recoverCubicFromSplitPair(shape, edges[0], edges[1], fromIdx, toIdx);
      if(recovered) return recovered;
    }
    const first = edges[0], last = edges[edges.length-1];
    function handleOnEdge(edgeIdx, atStart){
      const [ba, bb] = edgeEndpoints(shape, edgeIdx);
      const ctrl = shape.segControl[edgeIdx];
      if(shape.segCurve[edgeIdx] && Array.isArray(ctrl)) return atStart ? {...ctrl[0]} : {...ctrl[1]};
      if(shape.segCurve[edgeIdx] && ctrl){
        const q = ctrl;
        if(atStart) return {x: ba.x+2/3*(q.x-ba.x), y: ba.y+2/3*(q.y-ba.y)};
        return {x: bb.x+2/3*(q.x-bb.x), y: bb.y+2/3*(q.y-bb.y)};
      }
      const sc = straightCubicControls(ba, bb);
      return atStart ? sc[0] : sc[1];
    }
    const c1 = handleOnEdge(first, true);
    const c2 = handleOnEdge(last, false);
    const curved = edges.some(ei=>shape.segCurve[ei]) || edges.length > 1;
    return {A, B, c1, c2, curved};
  }
  function gradedCubicForInvisibleSpan(shape, pts, fromIdx, toIdx){
    const base = baseCubicControlsForInvisibleSpan(shape, fromIdx, toIdx);
    if(!base) return null;
    const dA = {x: pts[fromIdx].x-base.A.x, y: pts[fromIdx].y-base.A.y};
    const dB = {x: pts[toIdx].x-base.B.x, y: pts[toIdx].y-base.B.y};
    return {
      a: pts[fromIdx],
      b: pts[toIdx],
      c1: {x: base.c1.x+dA.x, y: base.c1.y+dA.y},
      c2: {x: base.c2.x+dB.x, y: base.c2.y+dB.y},
      curved: base.curved
    };
  }
  function evalGradedCollapsedSpan(shape, pts, fromIdx, toIdx, t){
    const g = gradedCubicForInvisibleSpan(shape, pts, fromIdx, toIdx);
    if(!g) return null;
    const u = Math.max(0, Math.min(1, t));
    if(!g.curved) return {x: g.a.x+(g.b.x-g.a.x)*u, y: g.a.y+(g.b.y-g.a.y)*u};
    return bezierPoint(g.a, g.b, [g.c1, g.c2], u);
  }
  /** Grade between corners: one smooth curve — excluded points are not part of the dashed outline. */
  function appendGradedBoundarySpan(d, shape, pts, fromIdx, toIdx){
    const g = gradedCubicForInvisibleSpan(shape, pts, fromIdx, toIdx);
    if(g && g.curved){
      d += 'C '+g.c1.x+' '+g.c1.y+' '+g.c2.x+' '+g.c2.y+' '+g.b.x+' '+g.b.y+' ';
    } else if(g) {
      d += 'L '+g.b.x+' '+g.b.y+' ';
    } else {
      d += 'L '+pts[toIdx].x+' '+pts[toIdx].y+' ';
    }
    return d;
  }
  function appendGradedBoundaryBetweenVis(d, shape, pts, fromIdx, toIdx){
    if(useGradeSpanBetween(shape, fromIdx, toIdx))
      return appendGradedBoundarySpan(d, shape, pts, fromIdx, toIdx);
    const edgeIdx = boundaryEdgeIndexBetween(shape, fromIdx, toIdx);
    if(edgeIdx >= 0) return appendGradedBoundaryEdge(d, shape, pts, edgeIdx);
    return appendGradedBoundaryWalk(d, shape, pts, fromIdx, toIdx);
  }
  function gradedBoundarySpanArcLengthPx(shape, pts, fromIdx, toIdx){
    const g = gradedCubicForInvisibleSpan(shape, pts, fromIdx, toIdx);
    if(!g) return dist(pts[fromIdx], pts[toIdx]);
    let len = 0, prev = g.a;
    const steps = 32;
    for(let k=1;k<=steps;k++){
      const u = k/steps;
      const p = g.curved ? bezierPoint(g.a, g.b, [g.c1, g.c2], u) : {x: g.a.x+(g.b.x-g.a.x)*u, y: g.a.y+(g.b.y-g.a.y)*u};
      len += dist(prev, p);
      prev = p;
    }
    return len;
  }
  function gradedBoundaryWalkArcLengthPx(shape, pts, fromIdx, toIdx, sizeIndex){
    let total = 0;
    foreachBoundaryEdgeOnWalk(shape, fromIdx, toIdx, (edgeIdx)=>{
      total += gradedEdgeArcLengthPx(shape, edgeIdx, sizeIndex);
    });
    return total;
  }
  function shapeHasExcludedGradeCorners(shape){
    const ex = ensureGradePointExcluded(shape);
    return ex.some(Boolean);
  }
  /**
   * Nested grade preview — same edge list as buildPathD; pts must include gradedOutlinePoints().
   */
  function buildGradedOutlinePathD(shape, pts, closed){
    const n = pts.length;
    if(n < 2) return '';
    const sc = segCount(shape);
    let d = 'M '+pts[0].x+' '+pts[0].y+' ';
    for(let i=0;i<sc;i++)
      d = appendGradedBoundaryEdge(d, shape, pts, i);
    if(closed) d += 'Z';
    return d;
  }
  function buildGradedPolylinePathD(line, gpts){
    if(!gpts || gpts.length<2) return '';
    let ld = 'M '+gpts[0].x+' '+gpts[0].y;
    const n = gpts.length;
    for(let k=0;k<n-1;k++){
      const curved = line && line.segCurve && line.segCurve[k];
      const a0 = line && line.points && line.points[k];
      const b0 = line && line.points && line.points[k+1];
      const a1 = gpts[k], b1 = gpts[k+1];
      if(curved && line.segControl && line.segControl[k] && a0 && b0){
        let c = line.segControl[k];
        if(!Array.isArray(c)){
          const q = c || defaultControl(a0, b0);
          c = [
            {x: a0.x+2/3*(q.x-a0.x), y: a0.y+2/3*(q.y-a0.y)},
            {x: b0.x+2/3*(q.x-b0.x), y: b0.y+2/3*(q.y-b0.y)}
          ];
        }
        const h1 = {x: a1.x + (c[0].x - a0.x), y: a1.y + (c[0].y - a0.y)};
        const h2 = {x: b1.x + (c[1].x - b0.x), y: b1.y + (c[1].y - b0.y)};
        ld += ' C '+h1.x+' '+h1.y+' '+h2.x+' '+h2.y+' '+b1.x+' '+b1.y;
      } else ld += ' L '+b1.x+' '+b1.y;
    }
    return ld;
  }
  /** Interior cut-line / marker point — proportional position in the piece bbox after grading. */
  function gradedMarkerByPieceBBox(shape, p, sizeIndex){
    const bb0 = getBBox(shape.points);
    const bb1 = getBBox(gradedOutlinePoints(shape, sizeIndex));
    if(bb0.w < 1e-6 && bb0.h < 1e-6) return {x:p.x, y:p.y};
    const ux = bb0.w > 1e-6 ? (p.x - bb0.x) / bb0.w : 0.5;
    const uy = bb0.h > 1e-6 ? (p.y - bb0.y) / bb0.h : 0.5;
    return {x: bb1.x + ux * bb1.w, y: bb1.y + uy * bb1.h};
  }
  function nearestPieceVertexIndex(shape, p, maxPx){
    const tol = maxPx != null ? maxPx : cmToPxAbs(0.55);
    let bestI = null, bestD = tol;
    shape.points.forEach((v, i)=>{
      const d = dist(v, p);
      if(d <= bestD){ bestD = d; bestI = i; }
    });
    return bestI;
  }
  function markerGradeHasOwnRules(pointGradeArr){
    const pg = pointGradeArr || [];
    for(let si=0; si<state.gradeSizes.length; si++){
      if(si === state.baseSizeIndex) continue;
      const g = pg[si] || {dx:0,dy:0};
      if(Math.abs(g.dx) > 1e-6 || Math.abs(g.dy) > 1e-6) return true;
    }
    return false;
  }
  /** Markers use their own pointGrade when any step is non-zero; otherwise follow the nearest corner's cumulative shift. */
  function gradedMarkerPoint(shape, p, pointGradeArr, sizeIndex, gradeExcluded){
    if(gradeExcluded == null) gradeExcluded = !!(p && p.gradeExcluded);
    if(gradeExcluded) return {x:p.x, y:p.y};
    const pg = ensurePointGradeArray(pointGradeArr);
    if(!markerGradeHasOwnRules(pg)){
      const vi = nearestPieceVertexIndex(shape, p);
      if(vi != null){
        if(isCornerGradeExcluded(shape, vi)) return {x:p.x, y:p.y};
        const g = cumulativeGrade(shape.pointGrades[vi], sizeIndex, state.baseSizeIndex);
        return {x: p.x + g.dx, y: p.y + g.dy};
      }
    }
    const g = cumulativeGrade(pg, sizeIndex, state.baseSizeIndex);
    return {x: p.x + g.dx, y: p.y + g.dy};
  }
  /** Graded cut-line geometry for one size — each point grades on its own; curved segments bend with their endpoints. */
  function gradedInternalLinePoints(shape, line, sizeIndex){
    if(!line || !line.points || !line.points.length) return [];
    line.points.forEach(p=> ensurePointGradeArray(p.pointGrade));
    return line.points.map(p=>{
      if(p.gradeExcluded) return {x:p.x, y:p.y};
      return gradedInternalLineMarkerPoint(shape, p, p.pointGrade, sizeIndex);
    });
  }
  /** Buttons only shift by their own (or glued cut-line partner's) explicit grade rules — never auto-graded by piece bbox or corners. */
  function gradedButtonPoint(shape, bp, sizeIndex){
    if(!bp) return {x:0, y:0};
    if(bp.gradeExcluded) return {x:bp.x, y:bp.y};
    ensureButtonPointGrades(bp);
    const partner = gluedPartnerPointGrade(shape, bp, bp.pointGrade);
    if(partner.excluded) return {x:bp.x, y:bp.y};
    const pg = ensurePointGradeArray(partner.pg);
    if(!markerGradeHasOwnRules(pg)) return {x:bp.x, y:bp.y};
    const g = cumulativeGrade(pg, sizeIndex, state.baseSizeIndex);
    return {x: bp.x + g.dx, y: bp.y + g.dy};
  }
  /** Cut-line point for baking sized pieces — ignores UI "pin" so lines move with the graded outline. */
  function gradedInternalLineMarkerPoint(shape, p, pointGradeArr, sizeIndex){
    const partner = gluedPartnerPointGrade(shape, p, pointGradeArr);
    if(partner.excluded) return {x:p.x, y:p.y};
    const pg = ensurePointGradeArray(partner.pg);
    if(markerGradeHasOwnRules(pg)){
      const g = cumulativeGrade(pg, sizeIndex, state.baseSizeIndex);
      return {x: p.x + g.dx, y: p.y + g.dy};
    }
    // Only snap to a corner grade when the point is actually on that corner — otherwise a
    // line in the interior would stick to a fixed left/right corner while the outline grows.
    const cornerSnap = cmToPxAbs(0.28);
    const vi = nearestPieceVertexIndex(shape, p, cornerSnap);
    if(vi != null){
      if(isCornerGradeExcluded(shape, vi)) return {x:p.x, y:p.y};
      const g = cumulativeGrade(shape.pointGrades[vi], sizeIndex, state.baseSizeIndex);
      return {x: p.x + g.dx, y: p.y + g.dy};
    }
    return gradedMarkerByPieceBBox(shape, p, sizeIndex);
  }
  function gradedInternalLinePointsForCutPiece(shape, line, sizeIndex){
    if(!line || !line.points || !line.points.length) return [];
    line.points.forEach(p=> ensurePointGradeArray(p.pointGrade));
    return line.points.map(p=> gradedInternalLineMarkerPoint(shape, p, p.pointGrade, sizeIndex));
  }
  function bakeGradedInternalLines(base, sizeIndex, dx, dy, mapPoint){
    mapPoint = mapPoint || (pt=>pt);
    return (base.internalLines||[]).map(l=>{
      const gpts = gradedInternalLinePointsForCutPiece(base, l, sizeIndex);
      const points = gpts.map(pos=>{
        const m = mapPoint(pos);
        return {x: m.x + dx, y: m.y + dy, pointGrade: emptyPointGrade(), gradeExcluded: false};
      });
      const segCurve = (l.segCurve||[]).slice();
      const segControl = (l.segControl||[]).map((c, si)=>{
        if(!c || !l.points[si] || !l.points[si+1]) return null;
        const a0 = l.points[si], b0 = l.points[si+1];
        const ga = mapPoint(gpts[si]), gb = mapPoint(gpts[si+1]);
        const da = {x: ga.x + dx - a0.x, y: ga.y + dy - a0.y};
        const db = {x: gb.x + dx - b0.x, y: gb.y + dy - b0.y};
        if(Array.isArray(c)) return [{x:c[0].x+da.x,y:c[0].y+da.y},{x:c[1].x+db.x,y:c[1].y+db.y}];
        return {x:c.x+(da.x+db.x)*0.5, y:c.y+(da.y+db.y)*0.5};
      });
      return {points, segCurve, segControl};
    });
  }
  /** Grainline on a generated cut piece — graded like cut lines, then laid out with dx/dy. */
  function bakeGradedGrainline(base, sizeIndex, dx, dy, mapPoint){
    mapPoint = mapPoint || (p=>p);
    if(!base.grainline) return null;
    const place = (pt)=>{
      const pos = gradedMarkerByPieceBBox(base, pt, sizeIndex);
      const m = mapPoint(pos);
      return {x: m.x + dx, y: m.y + dy};
    };
    return {a: place(base.grainline.a), b: place(base.grainline.b)};
  }
  /** Piece to draw nested grade outlines for (Grade tool, or Measure while measuring a piece). */
  function measurePreviewShapeIdFromPoints(){
    for(let i=0;i<state.measurePoints.length;i++){
      const p = state.measurePoints[i];
      if(p.shapeId !== undefined) return p.shapeId;
    }
    return null;
  }
  function toolIsGradeFamily(){
    return state.tool==='grade' || state.tool==='measure';
  }
  function nestedGradePreviewShapeId(){
    if(state.tool==='grade'){
      if(state.selectedShapeId) return state.selectedShapeId;
      if(state.measureEnabled) return measurePreviewShapeIdFromPoints();
    }
    if(state.tool==='measure'){
      if(state.selectedShapeId) return state.selectedShapeId;
      return measurePreviewShapeIdFromPoints();
    }
    if(state.tool==='notch' && state.selectedShapeId) return state.selectedShapeId;
    return null;
  }
  function notchGradeEditTarget(){
    if(state.tool==='notch' && state.editingNotch){
      const s = shapeById(state.editingNotch.shapeId);
      if(s && s.notches[state.editingNotch.index]) return {shape:s, ni:state.editingNotch.index};
    }
    if(state.tool==='grade' && state.selectedGradeNotch!=null && state.selectedShapeId!=null){
      const s = shapeById(state.selectedShapeId);
      if(s && s.notches[state.selectedGradeNotch]) return {shape:s, ni:state.selectedGradeNotch};
    }
    return null;
  }
  function activeNotchGradeIndex(shape){
    if(!shape) return null;
    const t = notchGradeEditTarget();
    if(!t || t.shape.id!==shape.id) return null;
    return t.ni;
  }
  /** Yellow highlight on exactly one notch — the size line you clicked (base or one grade outline). */
  function notchHighlightOnSize(shape, ni, sizeIndex){
    const t = notchGradeEditTarget();
    if(!t || t.shape.id !== shape.id || t.ni !== ni) return false;
    const gsi = state.editingNotchGradeSize != null ? state.editingNotchGradeSize : state.baseSizeIndex;
    return gsi === sizeIndex;
  }
  const NEST_COLORS = ['#5eead4','#8fa8ff','#f0a960','#e8617c','#c9a4ff','#7fd858','#ffd166','#06d6a0'];

  function offsetPolygon(points, distancePx){
    const c = centroid(points);
    const n = points.length;
    const edgeNormals = [];
    for(let i=0;i<n;i++){
      const a=points[i], b=points[(i+1)%n];
      const ex=b.x-a.x, ey=b.y-a.y;
      let nx=ey, ny=-ex;
      const len=Math.hypot(nx,ny)||1; nx/=len; ny/=len;
      const mid={x:(a.x+b.x)/2,y:(a.y+b.y)/2};
      const dot=(mid.x-c.x)*nx+(mid.y-c.y)*ny;
      if(dot<0){nx=-nx;ny=-ny;}
      edgeNormals.push({x:nx,y:ny});
    }
    const out=[];
    for(let i=0;i<n;i++){
      const n1=edgeNormals[(i-1+n)%n], n2=edgeNormals[i];
      let bx=n1.x+n2.x, by=n1.y+n2.y;
      const blen=Math.hypot(bx,by);
      let px_,py_;
      if(blen<1e-6){px_=n2.x;py_=n2.y;} else {bx/=blen;by/=blen;px_=bx;py_=by;}
      const cosHalf=Math.max(0.35, n1.x*px_+n1.y*py_);
      const offLen=distancePx/cosHalf;
      out.push({x:points[i].x+px_*offLen, y:points[i].y+py_*offLen});
    }
    return out;
  }

  function reflectPoint(p, A, B){
    const dx=B.x-A.x, dy=B.y-A.y;
    const d=dx*dx+dy*dy;
    if(d===0) return {...p};
    const t=((p.x-A.x)*dx+(p.y-A.y)*dy)/d;
    const proj={x:A.x+t*dx, y:A.y+t*dy};
    return {x:2*proj.x-p.x, y:2*proj.y-p.y};
  }
  function mirrorAxisEndpointsFromMeta(src, meta){
    if(!meta) return null;
    if(meta.axisLine) return [{...meta.axisLine.A}, {...meta.axisLine.B}];
    if(meta.axisA!=null && meta.axisB!=null && src && src.points){
      const A = src.points[meta.axisA], B = src.points[meta.axisB];
      if(A && B) return [{...A},{...B}];
    }
    return null;
  }
  function activeMirrorAxisLine(){
    if(state.mirrorAxisLine) return state.mirrorAxisLine;
    const s = state.mirrorTargetId ? shapeById(state.mirrorTargetId) : null;
    if(s && s.mirrorDraftAxis) return s.mirrorDraftAxis;
    if(s){
      const linked = state.shapes.find(sh=>sh.mirrorOf && sh.mirrorOf.sourceId===s.id);
      if(linked && linked.mirrorOf && linked.mirrorOf.axisLine) return linked.mirrorOf.axisLine;
    }
    return null;
  }
  function persistMirrorAxisOnShape(shape){
    if(!shape) return;
    const line = state.mirrorAxisLine || activeMirrorAxisLine();
    if(line) shape.mirrorDraftAxis = {A:{...line.A}, B:{...line.B}};
    else if(!state.mirrorAxis.length) shape.mirrorDraftAxis = null;
  }
  function mirrorDraftDragSnapshot(shape){
    const snap = {draft:null, partners:[]};
    if(shape.mirrorDraftAxis) snap.draft = {A:{...shape.mirrorDraftAxis.A}, B:{...shape.mirrorDraftAxis.B}};
    state.shapes.forEach(ms=>{
      if(ms.mirrorOf && ms.mirrorOf.sourceId===shape.id && ms.mirrorOf.axisLine){
        snap.partners.push({mirrorId:ms.id, axis:{A:{...ms.mirrorOf.axisLine.A}, B:{...ms.mirrorOf.axisLine.B}}});
      }
    });
    return snap;
  }
  function applyMirrorDraftDrag(shape, sdx, sdy, snap){
    if(!snap) return;
    if(snap.draft){
      shape.mirrorDraftAxis = {A:{x:snap.draft.A.x+sdx, y:snap.draft.A.y+sdy}, B:{x:snap.draft.B.x+sdx, y:snap.draft.B.y+sdy}};
      if(state.mirrorTargetId===shape.id) state.mirrorAxisLine = {A:{...shape.mirrorDraftAxis.A}, B:{...shape.mirrorDraftAxis.B}};
    }
    snap.partners.forEach(p=>{
      const ms = shapeById(p.mirrorId);
      if(ms && ms.mirrorOf){
        ms.mirrorOf.axisLine = {A:{x:p.axis.A.x+sdx, y:p.axis.A.y+sdy}, B:{x:p.axis.B.x+sdx, y:p.axis.B.y+sdy}};
      }
    });
  }
  function restoreMirrorAxisForTarget(shapeId){
    const s = shapeById(shapeId);
    state.mirrorAxis = [];
    if(!s){ state.mirrorAxisLine = null; state.mirrorAxisEditing = true; return; }
    state.mirrorAxisEditing = !s.mirrorAxisFinished;
    if(s.mirrorAxisCorner && s.mirrorAxisCorner.length===2) state.mirrorAxis = s.mirrorAxisCorner.slice();
    if(s.mirrorDraftAxis){
      state.mirrorAxisLine = {A:{...s.mirrorDraftAxis.A}, B:{...s.mirrorDraftAxis.B}};
      return;
    }
    const linked = state.shapes.find(sh=>sh.mirrorOf && sh.mirrorOf.sourceId===s.id);
    if(linked && linked.mirrorOf && linked.mirrorOf.axisLine){
      state.mirrorAxisLine = {A:{...linked.mirrorOf.axisLine.A}, B:{...linked.mirrorOf.axisLine.B}};
      s.mirrorDraftAxis = {A:{...state.mirrorAxisLine.A}, B:{...state.mirrorAxisLine.B}};
      return;
    }
    state.mirrorAxisLine = null;
  }
  function mirrorRepresentationEndpoints(shape){
    if(!shape || shape.mirrorOf) return null;
    if(shape.mirrorAxisCorner && shape.mirrorAxisCorner.length===2){
      const A = shape.points[shape.mirrorAxisCorner[0]], B = shape.points[shape.mirrorAxisCorner[1]];
      if(A && B) return [{...A},{...B}];
    }
    if(shape.mirrorDraftAxis) return [{...shape.mirrorDraftAxis.A},{...shape.mirrorDraftAxis.B}];
    return null;
  }
  function finishMirrorAxisOnShape(shape){
    if(!shape) return false;
    const ends = currentMirrorToolAxisEndpoints(shape);
    if(!ends){
      alert('Draw the mirror axis line on the piece first (drag across it), then click Finish.');
      return false;
    }
    state.mirrorAxisLine = {A:{...ends[0]}, B:{...ends[1]}};
    shape.mirrorDraftAxis = {A:{...ends[0]}, B:{...ends[1]}};
    if(state.mirrorAxis.length===2) shape.mirrorAxisCorner = state.mirrorAxis.slice();
    shape.mirrorAxisFinished = true;
    state.mirrorAxisEditing = false;
    return true;
  }
  function runFinishMirrorAxis(){
    const tid = state.mirrorTargetId || state.selectedShapeId;
    const s = shapeById(tid);
    if(!s || s.mirrorOf){
      alert('Select the piece to mirror first.');
      return;
    }
    state.mirrorTargetId = s.id;
    if(!finishMirrorAxisOnShape(s)) return;
    commitDragHistory();
    render();
  }
  function runEditMirrorAxis(){
    const s = shapeById(state.mirrorTargetId || state.selectedShapeId);
    if(!s) return;
    state.mirrorTargetId = s.id;
    s.mirrorAxisFinished = false;
    state.mirrorAxisEditing = true;
    restoreMirrorAxisForTarget(s.id);
    render();
  }
  const MIRROR_VIOLET = '#c084fc';
  const MIRROR_DIVISION_STROKE = '#c084fc';
  const MIRROR_AXIS_OUTSIDE_EXT_CM = 10;
  /**
   * Patternmaster mirror mark: solid violet between the two axis corners,
   * dashed violet extensions past the piece (like Gerber/Lectra fold/mirror line).
   * Stays on the piece after Finish so it is always readable as a mirror axis.
   */
  function appendMirrorAxisDivisionLine(parent, A, B, opts){
    opts = opts || {};
    const stroke = opts.stroke || MIRROR_DIVISION_STROKE;
    const sw = opts.strokeWidth != null ? opts.strokeWidth : 2.2;
    const opacity = opts.opacity != null ? opts.opacity : 1;
    const r = opts.r != null ? opts.r : 5.5;
    const handleStroke = (opts.handleStroke != null) ? opts.handleStroke : '#ffffff';
    // Dash in screen px → user units so dots stay visible at every zoom.
    const dashOn = svgScreenPxToUser(opts.dashOnPx != null ? opts.dashOnPx : 9);
    const dashOff = svgScreenPxToUser(opts.dashOffPx != null ? opts.dashOffPx : 7);
    const dash = dashOn + ',' + dashOff;
    const dx = B.x - A.x, dy = B.y - A.y;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len, uy = dy / len;
    const pe = {'pointer-events':'none'};
    const extCm = opts.outsideExtCm != null ? opts.outsideExtCm : MIRROR_AXIS_OUTSIDE_EXT_CM;
    const extPx = cmToPxAbs(extCm);
    const leftFar = {x: A.x - ux * extPx, y: A.y - uy * extPx};
    const rightFar = {x: B.x + ux * extPx, y: B.y + uy * extPx};
    // Draw dashed outsides first, solid span on top between corners.
    parent.appendChild(svgEl('line', Object.assign({
      x1:leftFar.x, y1:leftFar.y, x2:A.x, y2:A.y,
      stroke, 'stroke-width':sw, opacity, 'stroke-dasharray':dash, 'stroke-linecap':'butt'
    }, pe)));
    parent.appendChild(svgEl('line', Object.assign({
      x1:B.x, y1:B.y, x2:rightFar.x, y2:rightFar.y,
      stroke, 'stroke-width':sw, opacity, 'stroke-dasharray':dash, 'stroke-linecap':'butt'
    }, pe)));
    parent.appendChild(svgEl('line', Object.assign({
      x1:A.x, y1:A.y, x2:B.x, y2:B.y, stroke, 'stroke-width':sw, opacity, 'stroke-linecap':'butt'
    }, pe)));
    if(opts.endpoints !== false){
      parent.appendChild(svgEl('circle',{cx:A.x,cy:A.y,r,fill:stroke,stroke:handleStroke,'stroke-width':1.2,opacity,'pointer-events':'none'}));
      parent.appendChild(svgEl('circle',{cx:B.x,cy:B.y,r,fill:stroke,stroke:handleStroke,'stroke-width':1.2,opacity,'pointer-events':'none'}));
    }
  }
  function appendMirrorAxisLineGraphic(parent, A, B, opts){
    opts = opts || {};
    const ext = opts.ext != null ? opts.ext : 400;
    const stroke = opts.stroke || '#c9a4ff';
    const opacity = opts.opacity != null ? opts.opacity : 0.85;
    const sw = opts.strokeWidth != null ? opts.strokeWidth : 1.4;
    const handleStroke = (opts.handleStroke != null) ? opts.handleStroke : '#ffffff';
    const dx=B.x-A.x, dy=B.y-A.y, len=Math.hypot(dx,dy)||1;
    const ux=dx/len, uy=dy/len;
    const lineAttrs = {x1:A.x-ux*ext,y1:A.y-uy*ext,x2:B.x+ux*ext,y2:B.y+uy*ext,stroke,'stroke-width':sw,opacity};
    if(opts.dashed !== false) lineAttrs['stroke-dasharray'] = opts.dash || '6,4';
    parent.appendChild(svgEl('line', lineAttrs));
    if(opts.endpoints !== false){
      const r = opts.r != null ? opts.r : 5;
      parent.appendChild(svgEl('circle',{cx:A.x,cy:A.y,r,fill:stroke,stroke:handleStroke,'stroke-width':1,opacity}));
      parent.appendChild(svgEl('circle',{cx:B.x,cy:B.y,r,fill:stroke,stroke:handleStroke,'stroke-width':1,opacity}));
    }
  }
  function currentMirrorToolAxisEndpoints(shape){
    const line = activeMirrorAxisLine();
    if(line) return [{...line.A}, {...line.B}];
    if(shape && state.mirrorTargetId===shape.id && state.mirrorAxis.length===2){
      const A = shape.points[state.mirrorAxis[0]], B = shape.points[state.mirrorAxis[1]];
      if(A && B) return [{...A},{...B}];
    }
    return null;
  }
  function mirrorToolAxisReady(){ return state.mirrorAxis.length===2 || !!activeMirrorAxisLine(); }
  /** Best edge parallel to a drawn axis — used to open full pattern from a freehand fold line. */
  function nearestAdjacentAxisFromLine(shape, LA, LB){
    const sc = segCount(shape);
    const n = shape.points.length;
    const ux = LB.x-LA.x, uy = LB.y-LA.y, ulen = Math.hypot(ux,uy);
    if(ulen < 1e-6) return null;
    const nx = -uy/ulen, ny = ux/ulen;
    let best = null, bestDist = Infinity;
    for(let i=0; i<sc; i++){
      if(!shape.closed && i>=n-1) break;
      const [a,b] = edgeEndpoints(shape,i);
      const edgeLen = Math.hypot(b.x-a.x, b.y-a.y);
      if(edgeLen < 1e-6) continue;
      const edx = b.x-a.x, edy = b.y-a.y;
      const parallel = Math.abs(edx*ux + edy*uy) / (edgeLen*ulen);
      if(parallel < 0.82) continue;
      const mx = (a.x+b.x)/2, my = (a.y+b.y)/2;
      const distToLine = Math.abs((mx-LA.x)*nx + (my-LA.y)*ny);
      const edgeMatch = Math.max(distToLine, Math.min(dist(a,LA), dist(b,LA), dist(a,LB), dist(b,LB)));
      if(edgeMatch < bestDist){ bestDist = edgeMatch; best = [i, (i+1)%n]; }
    }
    const tol = cmToPx(2.5);
    return bestDist <= tol ? best : null;
  }
  function resolveOpenPatternAxisVertices(source, mirror){
    const mo = mirror && mirror.mirrorOf;
    if(!mo) return null;
    if(mo.axisA!=null && mo.axisB!=null){
      if(adjacentEdgeIndex(source, mo.axisA, mo.axisB)!==null) return [mo.axisA, mo.axisB];
    }
    if(mo.axisLine){
      const hit = nearestAdjacentAxisFromLine(source, mo.axisLine.A, mo.axisLine.B);
      if(hit) return hit;
    }
    return null;
  }

  // Builds the single merged "full pattern" shape from a source half and its mirror image (real,
  // linked-mirror shape from the Mirror tool, or a synthetic one-off reflection like the Fold Line
  // tool uses). Carries seam allowance, curves, corner styles, grading, and notches across from
  // both halves. Returns the new shape — does not touch state.shapes itself.
  function buildMergedOpenPattern(source, mirror, axisA, axisB){
    const n = source.points.length;
    const iSrc = adjacentEdgeIndex(source, axisA, axisB);
    if(iSrc===null) return null;

    // Full source loop + mirrored short arc (same topology as classic WinCad full pattern).
    const aIdx = [];
    for(let p=0;p<n;p++) aIdx.push((iSrc+1+p)%n);
    const bIdx = [];
    let k = iSrc;
    for(let step=0; step<n-2; step++){ k=(k-1+n)%n; bIdx.push(k); }
    const mergedPoints = aIdx.map(i=>({x:source.points[i].x, y:source.points[i].y}))
      .concat(bIdx.map(i=>({x:mirror.points[i].x, y:mirror.points[i].y})));
    const tags = aIdx.map(idx=>({side:'A', idx})).concat(bIdx.map(idx=>({side:'B', idx})));
    const total = tags.length;
    const baseA = source.points[axisA], baseB = source.points[axisB];
    function cloneControl(c, reverse){
      if(!c) return null;
      if(Array.isArray(c)) return reverse ? [{...c[1]},{...c[0]}] : [{...c[0]},{...c[1]}];
      return {...c};
    }
    function reflectedGradeSteps(oi){
      const abs = state.gradeSizes.map((sz,si)=>{
        if(si===state.baseSizeIndex) return {x:0,y:0};
        const gp = gradedPoints(source, si);
        const refl = reflectPoint(gp[oi], gp[axisA], gp[axisB]);
        const basePos = reflectPoint(source.points[oi], baseA, baseB);
        return {x: refl.x-basePos.x, y: refl.y-basePos.y};
      });
      const steps = state.gradeSizes.map(()=>({dx:0,dy:0}));
      for(let si=state.baseSizeIndex+1; si<state.gradeSizes.length; si++) steps[si] = {dx: abs[si].x-abs[si-1].x, dy: abs[si].y-abs[si-1].y};
      for(let si=state.baseSizeIndex-1; si>=0; si--) steps[si] = {dx: abs[si+1].x-abs[si].x, dy: abs[si+1].y-abs[si].y};
      return steps;
    }

    const segCurve=[], segControl=[], edgeSeam=[], cornerStyles=[], pointGrades=[], edgeMeta=[];
    const srcCurve = source.segCurve || [];
    const srcControl = source.segControl || [];
    const srcSeam = source.edgeSeam || [];
    const mirCurve = mirror.segCurve || srcCurve;
    const mirControl = mirror.segControl || srcControl;
    const mirSeam = mirror.edgeSeam || srcSeam;
    for(let p=0;p<total;p++){
      const cur = tags[p], nxt = tags[(p+1)%total];
      cornerStyles.push((source.cornerStyles && source.cornerStyles[cur.idx]) || 'miter');
      pointGrades.push(cur.side==='A' ? source.pointGrades[cur.idx].map(g=>({...g})) : reflectedGradeSteps(cur.idx));
      if(nxt.idx===(cur.idx+1)%n){
        segCurve.push(!!srcCurve[cur.idx]);
        segControl.push(cloneControl(srcControl[cur.idx], false));
        edgeSeam.push(srcSeam[cur.idx] != null ? srcSeam[cur.idx] : null);
        edgeMeta.push({arr:'source', idx:cur.idx});
      } else {
        const ei = nxt.idx;
        segCurve.push(!!mirCurve[ei]);
        segControl.push(cloneControl(mirControl[ei], true));
        edgeSeam.push(mirSeam[ei] != null ? mirSeam[ei] : null);
        edgeMeta.push({arr:'mirror', idx:ei});
      }
    }

    const merged = newShape(mergedPoints, true);
    merged.segCurve = segCurve;
    merged.segControl = segControl;
    merged.edgeSeam = edgeSeam;
    merged.cornerStyles = cornerStyles;
    merged.pointGrades = pointGrades;
    merged.pieceInfo = {...source.pieceInfo};
    merged.label = 'Full pattern '+merged.id;
    merged.color = source.color;

    merged.notches = [];
    source.notches.forEach(nt=>{
      edgeMeta.forEach((em,pos)=>{
        const dg = (nt.distGrade||emptyNotchDistGrade()).map(g=>({...g}));
        if(em.arr==='source' && em.idx===nt.edgeIndex) merged.notches.push({edgeIndex:pos, t:nt.t, depth:nt.depth, width:nt.width, type:nt.type, distGrade:dg});
        else if(em.arr==='mirror' && em.idx===nt.edgeIndex) merged.notches.push({edgeIndex:pos, t:1-nt.t, depth:nt.depth, width:nt.width, type:nt.type, distGrade:dg});
      });
    });

    function copyInternalLineLocal(line){
      return {
        points: (line.points||[]).map(p=>({
          x: p.x, y: p.y,
          pointGrade: ensurePointGradeArray(p.pointGrade).map(g=>({...g})),
          gradeExcluded: !!p.gradeExcluded
        })),
        segCurve: (line.segCurve||[]).slice(),
        segControl: (line.segControl||[]).map(c=>{
          if(!c) return null;
          if(Array.isArray(c)) return [{x:c[0].x, y:c[0].y}, {x:c[1].x, y:c[1].y}];
          return {x:c.x, y:c.y};
        })
      };
    }
    merged.internalLines = (source.internalLines||[]).map(copyInternalLineLocal)
      .concat((source.internalLines||[]).map(l=> reflectInternalLine(l, baseA, baseB)));
    merged.buttonPoints = (source.buttonPoints||[]).map(bp=>({
      id: uid(),
      x: bp.x, y: bp.y,
      label: bp.label,
      pointGrade: ensurePointGradeArray(bp.pointGrade).map(g=>({...g})),
      gradeExcluded: !!bp.gradeExcluded
    })).concat((source.buttonPoints||[]).map(bp=>{
      const r = reflectPoint({x:bp.x, y:bp.y}, baseA, baseB);
      return {
        id: uid(),
        x: r.x, y: r.y,
        label: bp.label,
        pointGrade: ensurePointGradeArray(bp.pointGrade).map(g=>({...g})),
        gradeExcluded: !!bp.gradeExcluded
      };
    }));
    ensureShapeFeatureGrades(merged);

    if(source.grainline) merged.grainline = {a:{...source.grainline.a}, b:{...source.grainline.b}};
    else if(mirror.grainline) merged.grainline = {a:{...mirror.grainline.a}, b:{...mirror.grainline.b}};
    else merged.grainline = defaultGrainline(mergedPoints);

    // Full pattern is one closed outline — the old mirror/fold axis is a normal edge, not a tool mark.
    merged.mirrorAxisFinished = false;
    merged.mirrorDraftAxis = null;
    merged.mirrorAxisCorner = null;
    merged.foldEdge = null;
    padClosedShapeSegments(merged);

    return merged;
  }
  function clearFullPatternSeamCache(shape){
    if(shape) delete shape._bridgeBoundaryCache;
  }
  /** Legacy full patterns kept bridge metadata with no real bridges — it broke per-edge seam until removed. */
  function stripInertFullPatternSeamMetadata(shape){
    if(!shape) return;
    if(shape.fullPatternBridges && shape.fullPatternBridges.some(b=>!!b)) return;
    if(!shape.fullPatternBridges && !shape.fullPatternSource) return;
    delete shape.fullPatternBridges;
    delete shape.fullPatternSource;
    clearFullPatternSeamCache(shape);
    padClosedShapeSegments(shape);
  }
  function cloneFullPatternDragSnapshot(G){
    if(!G) return null;
    const mapC = c=> c ? (Array.isArray(c) ? [{...c[0]},{...c[1]}] : {...c}) : null;
    return {
      n: G.n,
      vertexTags: G.vertexTags ? G.vertexTags.map(t=>({side:t.side, idx:t.idx})) : null,
      segControl: (G.segControl||[]).map(mapC),
      mirrorSegControl: (G.mirrorSegControl||[]).map(mapC),
      srcPoints: G.srcPoints ? G.srcPoints.map(p=>({...p})) : null,
      mirrorPoints: G.mirrorPoints ? G.mirrorPoints.map(p=>({...p})) : null
    };
  }
  /** Rebuild frozen half-outline vertices from the live merged piece (bridge seam follows the move). */
  function refreshFullPatternSourcePoints(shape){
    const G = shape && shape.fullPatternSource;
    if(!G || !G.vertexTags || !G.vertexTags.length) return;
    clearFullPatternSeamCache(shape);
    const n = G.n;
    if(!G.srcPoints) G.srcPoints = [];
    if(!G.mirrorPoints) G.mirrorPoints = [];
    for(let i=0;i<n;i++){ G.srcPoints[i] = null; G.mirrorPoints[i] = null; }
    const tags = G.vertexTags;
    const m = Math.min(shape.points.length, tags.length);
    for(let pi=0; pi<m; pi++){
      const t = tags[pi];
      const p = shape.points[pi];
      if(!t || !p) continue;
      const q = {x:p.x, y:p.y};
      if(t.side === 'A') G.srcPoints[t.idx] = q;
      else G.mirrorPoints[t.idx] = q;
    }
  }
  function mapFullPatternSourceControls(shape, mapPt){
    const G = shape && shape.fullPatternSource;
    if(!G) return;
    clearFullPatternSeamCache(shape);
    const mapC = c=>{
      if(!c) return null;
      if(Array.isArray(c)) return [mapPt(c[0]), mapPt(c[1])];
      return mapPt(c);
    };
    if(G.segControl) G.segControl = G.segControl.map(mapC);
    if(G.mirrorSegControl) G.mirrorSegControl = G.mirrorSegControl.map(mapC);
  }
  function translateFullPatternSourceSnapshot(shape, dx, dy){
    if(!shape || !shape.fullPatternSource || (!dx && !dy)) return;
    const map = p=>({x:p.x+dx, y:p.y+dy});
    if(shape.fullPatternSource.vertexTags && shape.fullPatternSource.vertexTags.length){
      refreshFullPatternSourcePoints(shape);
      mapFullPatternSourceControls(shape, map);
      return;
    }
    clearFullPatternSeamCache(shape);
    const G = shape.fullPatternSource;
    if(G.srcPoints) G.srcPoints = G.srcPoints.map(map);
    if(G.mirrorPoints) G.mirrorPoints = G.mirrorPoints.map(map);
    mapFullPatternSourceControls(shape, map);
  }
  function remapFullPatternSourceAfterTransform(shape, mapPt){
    if(!shape || !shape.fullPatternSource) return;
    mapFullPatternSourceControls(shape, mapPt);
    if(shape.fullPatternSource.vertexTags && shape.fullPatternSource.vertexTags.length){
      refreshFullPatternSourcePoints(shape);
    } else {
      clearFullPatternSeamCache(shape);
      const G = shape.fullPatternSource;
      if(G.srcPoints) G.srcPoints = G.srcPoints.map(mapPt);
      if(G.mirrorPoints) G.mirrorPoints = G.mirrorPoints.map(mapPt);
    }
  }
  /** During Move drag, reapply transform from drag-start snapshot (no per-frame drift). */
  function applyFullPatternSourceFromDrag(shape, startG, sdx, sdy){
    if(!shape || !shape.fullPatternSource || !startG) return;
    const map = p=>({x:p.x+sdx, y:p.y+sdy});
    const mapC = c=>{
      if(!c) return null;
      if(Array.isArray(c)) return [map(c[0]), map(c[1])];
      return map(c);
    };
    shape.fullPatternSource.segControl = (startG.segControl||[]).map(mapC);
    shape.fullPatternSource.mirrorSegControl = (startG.mirrorSegControl||[]).map(mapC);
    if(startG.vertexTags && startG.vertexTags.length){
      refreshFullPatternSourcePoints(shape);
    } else {
      clearFullPatternSeamCache(shape);
      if(startG.srcPoints) shape.fullPatternSource.srcPoints = startG.srcPoints.map(map);
      if(startG.mirrorPoints) shape.fullPatternSource.mirrorPoints = startG.mirrorPoints.map(map);
    }
  }
  /** If any merged edges lack seam width, one gap splits `seamEdgeRuns` and the preview vanishes on whole spans. */
  function fillFullPatternEdgeSeamGaps(shape){
    if(!shape || !shape.fullPatternBridges) return;
    const sc = segCount(shape);
    const vals = [];
    for(let i=0;i<sc;i++){
      const v = shape.edgeSeam[i];
      if(v != null && Math.abs(v) > 0.5) vals.push(v);
    }
    if(!vals.length) return;
    vals.sort((a,b)=>a-b);
    const fill = vals[Math.floor(vals.length/2)];
    for(let i=0;i<sc;i++){
      const v = shape.edgeSeam[i];
      if(v == null || Math.abs(v) < 0.5) shape.edgeSeam[i] = fill;
    }
  }

  function buildSyntheticMirror(shape, axisA, axisB){
    const A = shape.points[axisA], B = shape.points[axisB];
    return {
      points: shape.points.map(p=>reflectPoint(p,A,B)),
      segCurve: [...shape.segCurve],
      segControl: shape.segControl.map(c=> c ? (Array.isArray(c) ? [reflectPoint(c[0],A,B),reflectPoint(c[1],A,B)] : reflectPoint(c,A,B)) : null),
      edgeSeam: [...shape.edgeSeam]
    };
  }

  function reflectInternalLine(line, A, B){
    const rfl = (p)=> reflectPoint(p, A, B);
    const rflC = (c)=>{
      if(!c) return null;
      if(Array.isArray(c)) return [{...rfl(c[0])}, {...rfl(c[1])}];
      return {...rfl(c)};
    };
    return {
      points: (line.points||[]).map(p=>{
        const r = rfl(p);
        return {
          x: r.x, y: r.y,
          pointGrade: (p.pointGrade||[]).map(g=>({...g})),
          gradeExcluded: !!p.gradeExcluded,
        };
      }),
      segCurve: (line.segCurve||[]).slice(),
      segControl: (line.segControl||[]).map(rflC),
    };
  }
  function mirrorInternalLinesFromSource(src, A, B){
    return (src.internalLines||[]).map(l=> reflectInternalLine(l, A, B));
  }

  function syncMirroredShapes(){
    state.shapes.forEach(s=>{
      if(!s.mirrorOf) return;
      const src = shapeById(s.mirrorOf.sourceId);
      if(!src) return;
      const ends = mirrorAxisEndpointsFromMeta(src, s.mirrorOf);
      if(!ends) return;
      ensureShapeFeatureGrades(src);
      if(!src.pointGrades || src.pointGrades.length !== src.points.length) return;
      const A = ends[0], B = ends[1];
      s.points = src.points.map(p=>reflectPoint(p,A,B));
      s.closed = src.closed;
      s.segCurve = [...src.segCurve];
      s.edgeSeam = [...(src.edgeSeam || [])];
      s.segControl = src.segControl.map(c=> c ? (Array.isArray(c) ? [reflectPoint(c[0],A,B), reflectPoint(c[1],A,B)] : reflectPoint(c,A,B)) : null);
      s.buttonPoints = (src.buttonPoints||[]).map(bp=>{
        const r = reflectPoint({x:bp.x,y:bp.y}, A, B);
        return {id:bp.id, x:r.x, y:r.y, label:bp.label, pointGrade:bp.pointGrade.map(g=>({...g})), gradeExcluded:!!bp.gradeExcluded};
      });
      s.internalLines = mirrorInternalLinesFromSource(src, A, B);
      s.pointGrades = src.pointGrades.map(pg=>pg.map(g=>({...g})));
      const n = src.points.length;
      s.pointGradeExcluded = (src.pointGradeExcluded && src.pointGradeExcluded.length===n)
        ? src.pointGradeExcluded.slice().reverse()
        : src.points.map(()=>false);
      ensureShapeFeatureGrades(s);
    });
  }

  // ---------- shape creation ----------
  function emptyPointGrade(){ return state.gradeSizes.map(()=>({dx:0,dy:0})); }
  function ensurePointGradeArray(arr){
    if(!arr || !arr.length) return emptyPointGrade();
    while(arr.length < state.gradeSizes.length) arr.push({dx:0, dy:0});
    return arr;
  }
  function ensureButtonPointGrades(bp){
    if(!bp) return;
    bp.pointGrade = ensurePointGradeArray(bp.pointGrade);
  }
  function ensureCutlinePointGrades(line){
    if(!line || !line.points) return;
    line.points.forEach(p=>{ p.pointGrade = ensurePointGradeArray(p.pointGrade); });
  }
  function ensureShapeFeatureGrades(shape){
    if(!shape) return;
    ensureGradePointExcluded(shape);
    ensurePointGradeSamples(shape);
    ensurePointGradeBridge(shape);
    (shape.buttonPoints||[]).forEach(ensureButtonPointGrades);
    (shape.internalLines||[]).forEach(ensureCutlinePointGrades);
    (shape.notches||[]).forEach(ensureNotchDistGrades);
  }
  function insertGradeSizeAt(insertAt){
    const at = Math.max(0, Math.min(state.gradeSizes.length, insertAt));
    state.gradeSizes.splice(at, 0, {name:'New'});
    state.shapes.forEach(s=>{
      s.pointGrades.forEach(pg=>pg.splice(at, 0, {dx:0, dy:0}));
      (s.buttonPoints||[]).forEach(bp=>bp.pointGrade.splice(at, 0, {dx:0, dy:0}));
      (s.internalLines||[]).forEach(l=>{
        l.points.forEach(p=>{
          if(!p.pointGrade) p.pointGrade = emptyPointGrade();
          p.pointGrade.splice(at, 0, {dx:0, dy:0});
        });
      });
      (s.notches||[]).forEach(nt=>{
        ensureNotchDistGrades(nt);
        nt.distGrade.splice(at, 0, {dd:0});
      });
    });
    if(at <= state.baseSizeIndex) state.baseSizeIndex += 1;
    state.gradeSelectedSizes = state.gradeSelectedSizes.map(i=> i>=at ? i+1 : i);
  }
  function defaultGrainline(points){
    const bb = getBBox(points);
    const cx = bb.x + bb.w/2;
    const pad = bb.h*0.15;
    return {a:{x:cx, y:bb.y+pad}, b:{x:cx, y:bb.y+bb.h-pad}};
  }
  function defaultGrainlineHorizontal(points){
    const bb = getBBox(points);
    const cy = bb.y + bb.h/2;
    const pad = bb.w*0.15;
    return {a:{x:bb.x+pad, y:cy}, b:{x:bb.x+bb.w-pad, y:cy}};
  }
  function pathDForMergeHalf(half){
    if(!half || !half.points.length) return '';
    const n = half.points.length;
    const sub = {
      points: half.points,
      closed: true,
      segCurve: half.segCurve || new Array(n).fill(false),
      segControl: half.segControl || new Array(n).fill(null)
    };
    return buildPathD(sub);
  }
  function cloneMergeHalves(halves){
    if(!halves || !halves.length) return null;
    return halves.map(h=>({
      label: h.label,
      color: h.color,
      fillColor: h.fillColor,
      fillOpacity: h.fillOpacity,
      strokeWidth: h.strokeWidth,
      points: h.points.map(p=>({...p})),
      segCurve: (h.segCurve||[]).slice(),
      segControl: (h.segControl||[]).map(c=> c ? (Array.isArray(c) ? [{...c[0]},{...c[1]}] : {...c}) : null),
      grainline: h.grainline ? {a:{...h.grainline.a}, b:{...h.grainline.b}} : null
    }));
  }
  function shiftMergeHalvesFromSnapshot(halves, startHalves, dx, dy){
    if(!halves || !startHalves) return;
    halves.forEach((h, i)=>{
      const s = startHalves[i];
      if(!s) return;
      h.points = s.points.map(p=>({x:p.x+dx, y:p.y+dy}));
      h.segControl = (s.segControl||[]).map(c=>{
        if(!c) return null;
        if(Array.isArray(c)) return [{x:c[0].x+dx,y:c[0].y+dy},{x:c[1].x+dx,y:c[1].y+dy}];
        return {x:c.x+dx, y:c.y+dy};
      });
      h.grainline = s.grainline ? {
        a:{x:s.grainline.a.x+dx, y:s.grainline.a.y+dy},
        b:{x:s.grainline.b.x+dx, y:s.grainline.b.y+dy}
      } : null;
    });
  }
  function buildMergeHalvesFromPieces(A, B, Bpts, BsegCurve, BsegControl, alignPt){
    const ident = p=>({...p});
    function pack(sh, points, segCurve, segControl, mapPt){
      const gl = sh.grainline ? {a: mapPt(sh.grainline.a), b: mapPt(sh.grainline.b)} : null;
      return {
        label: sh.label,
        color: sh.color,
        fillColor: sh.fillColor,
        fillOpacity: sh.fillOpacity,
        strokeWidth: sh.strokeWidth,
        points: points.map(mapPt),
        segCurve: segCurve.slice(),
        segControl: (segControl||[]).map(c=>{
          if(!c) return null;
          return Array.isArray(c) ? [mapPt(c[0]), mapPt(c[1])] : mapPt(c);
        }),
        grainline: gl
      };
    }
    return [
      pack(A, A.points, A.segCurve, A.segControl, ident),
      pack(B, Bpts, BsegCurve, BsegControl, alignPt)
    ];
  }
  function grainlinesForShape(shape){
    if(shape.mergeHalves && shape.mergeHalves.length){
      return shape.mergeHalves.map(h=>h.grainline).filter(Boolean);
    }
    return shape.grainline ? [shape.grainline] : [];
  }
  function copyMirrorMarkOntoMerged(merged, A, B, alignPt){
    function draftFrom(sh, mapPt){
      if(!sh || !sh.mirrorAxisFinished || !sh.mirrorDraftAxis) return null;
      const d = sh.mirrorDraftAxis;
      return {A: mapPt(d.A), B: mapPt(d.B)};
    }
    const ident = p=>({...p});
    const draft = draftFrom(A, ident) || draftFrom(B, alignPt);
    if(!draft) return;
    merged.mirrorAxisFinished = true;
    merged.mirrorDraftAxis = draft;
    merged.mirrorAxisCorner = null;
  }
  function ensureShapeGrainline(shape){
    if(shape && shape.closed && !shape.grainline) shape.grainline = defaultGrainline(shape.points);
  }
  function transformPivotForShape(shape, pivotIdx){
    if(pivotIdx!==null && shape.points[pivotIdx]) return shape.points[pivotIdx];
    return centroid(shape.points);
  }
  function rotatePointFn(pivot, angleDeg, scalePct){
    const rad = angleDeg*Math.PI/180, cos=Math.cos(rad), sin=Math.sin(rad), sc=(scalePct != null ? scalePct : 100)/100;
    return (p)=>{
      const dx=(p.x-pivot.x)*sc, dy=(p.y-pivot.y)*sc;
      return {x: pivot.x + dx*cos - dy*sin, y: pivot.y + dx*sin + dy*cos};
    };
  }
  function edgeDirectionDegFromPoints(a, b){
    return Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI;
  }
  function edgeDirectionDeg(shape, edgeIndex){
    const [a, b] = edgeEndpoints(shape, edgeIndex);
    return edgeDirectionDegFromPoints(a, b);
  }
  function rotateShapeAroundPivot(shape, pivot, angleDeg){
    if(!shape || !angleDeg) return;
    const xf = rotatePointFn(pivot, angleDeg, 100);
    applyRotateScaleToShape(shape, pivot, angleDeg, 100);
    if(shape.mergeHalves){
      shape.mergeHalves.forEach(h=>{
        h.points = h.points.map(xf);
        h.segControl = (h.segControl||[]).map(c=>{
          if(!c) return null;
          return Array.isArray(c) ? [xf(c[0]), xf(c[1])] : xf(c);
        });
        if(h.grainline) h.grainline = {a: xf(h.grainline.a), b: xf(h.grainline.b)};
      });
    }
    if(shape.mirrorDraftAxis){
      shape.mirrorDraftAxis = {A: xf(shape.mirrorDraftAxis.A), B: xf(shape.mirrorDraftAxis.B)};
    }
  }
  /** Rotate the piece so the chosen edge lies at targetDeg (0° = right, 90° = down). Pivot = edge midpoint. */
  function applyAlignEdgeToDegrees(shape, edgeIndex, targetDeg){
    if(!shape || edgeIndex == null) return false;
    const [a, b] = edgeEndpoints(shape, edgeIndex);
    const pivot = {x:(a.x + b.x) / 2, y:(a.y + b.y) / 2};
    let cur = edgeDirectionDegFromPoints(a, b);
    let delta = targetDeg - cur;
    while(delta > 180) delta -= 360;
    while(delta < -180) delta += 360;
    if(Math.abs(delta) < 1e-4) return false;
    rotateShapeAroundPivot(shape, pivot, delta);
    syncMirroredShapes();
    return true;
  }
  function cutlineDirectionDeg(line){
    if(!line || line.points.length < 2) return 0;
    const a = line.points[0], b = line.points[line.points.length - 1];
    return edgeDirectionDegFromPoints(a, b);
  }
  function applyAlignCutlineToDegrees(shape, lineIndex, targetDeg){
    const line = shape && shape.internalLines && shape.internalLines[lineIndex];
    if(!line || line.points.length < 2) return false;
    const a = line.points[0], b = line.points[line.points.length - 1];
    const pivot = {x:(a.x + b.x) / 2, y:(a.y + b.y) / 2};
    let cur = edgeDirectionDegFromPoints(a, b);
    let delta = targetDeg - cur;
    while(delta > 180) delta -= 360;
    while(delta < -180) delta += 360;
    if(Math.abs(delta) < 1e-4) return false;
    const xf = rotatePointFn(pivot, delta, 100);
    line.points = line.points.map(xf);
    if(line.segControl) line.segControl = line.segControl.map(c=>{
      if(!c) return null;
      return Array.isArray(c) ? [xf(c[0]), xf(c[1])] : xf(c);
    });
  return true;
  }
  function currentAlignLineDeg(shape, al){
    if(!shape || !al) return 0;
    if(al.cutlineIndex != null){
      const line = shape.internalLines && shape.internalLines[al.cutlineIndex];
      return line ? cutlineDirectionDeg(line) : 0;
    }
    if(al.edgeIndex != null) return edgeDirectionDeg(shape, al.edgeIndex);
    return 0;
  }
  function applyRotateScaleToShape(shape, pivot, angleDeg, scalePct){
    const xf = rotatePointFn(pivot, angleDeg, scalePct);
    applyPointMapToShape(shape, xf);
  }
  function applyPointMapToShape(shape, mapPt){
    if(!shape || !mapPt) return;
    shape.points = shape.points.map(mapPt);
    shape.grainline = shape.grainline ? {a: mapPt(shape.grainline.a), b: mapPt(shape.grainline.b)} : null;
    shape.segControl = (shape.segControl||[]).map(c=>{
      if(!c) return null;
      return Array.isArray(c) ? [mapPt(c[0]), mapPt(c[1])] : mapPt(c);
    });
    if(shape.internalLines) shape.internalLines.forEach(l=>{
      l.points = l.points.map(p=>({...p, x:mapPt(p).x, y:mapPt(p).y}));
      if(l.segControl) l.segControl = l.segControl.map(c=>{
        if(!c) return null;
        return Array.isArray(c) ? [mapPt(c[0]), mapPt(c[1])] : mapPt(c);
      });
    });
    if(shape.buttonPoints) shape.buttonPoints.forEach(bp=>{ const p = mapPt(bp); bp.x=p.x; bp.y=p.y; });
    if(shape.mirrorDraftAxis) shape.mirrorDraftAxis = {A: mapPt(shape.mirrorDraftAxis.A), B: mapPt(shape.mirrorDraftAxis.B)};
    if(shape.fullPatternSource) remapFullPatternSourceAfterTransform(shape, mapPt);
  }
  function mergePanelReady(m){
    if(!m) return false;
    if(m.joined && m.aShapeId!=null && m.bShapeId!=null) return true;
    return m.aIdx.length===2 && m.bIdx.length===2;
  }
  /** Arc length of the picked shared seam (short boundary between resolved corner picks). */
  function mergePickedSeamSpanLength(shape, c0, c1){
    if(!shape || c0 == null || c1 == null) return 0;
    if(!mergeSeamPicksValid(shape, c0, c1)) return dist(shape.points[c0], shape.points[c1]);
    const res = mergeResolvedSeamCorners(shape, c0, c1);
    const ca = res ? res.c0 : c0, cb = res ? res.c1 : c1;
    const path = shortBoundaryPathIndices(shape, ca, cb);
    const len = mergeBoundaryPathArcLength(shape, path);
    return len > cmToPxAbs(0.01) ? len : dist(shape.points[ca], shape.points[cb]);
  }
  /** Anchor A = longer picked seam; moving B = shorter (swap picks if the user clicked in reverse order). */
  function mergeNormalizeAnchorLargerSeam(m){
    if(!m || m.joined) return m;
    if(m.aIdx.length !== 2 || m.bIdx.length !== 2 || m.aShapeId == null || m.bShapeId == null) return m;
    const shA = shapeById(m.aShapeId), shB = shapeById(m.bShapeId);
    if(!shA || !shB) return m;
    const lenA = mergePickedSeamSpanLength(shA, m.aIdx[0], m.aIdx[1]);
    const lenB = mergePickedSeamSpanLength(shB, m.bIdx[0], m.bIdx[1]);
    if(lenB <= lenA + cmToPxAbs(0.04)) return m;
    return Object.assign({}, m, {
      aShapeId: m.bShapeId,
      aIdx: m.bIdx.slice(),
      bShapeId: m.aShapeId,
      bIdx: m.aIdx.slice()
    });
  }
  function mergeCombineReady(m){
    if(m && m.joined && m.aShapeId != null && m.bShapeId != null) return true;
    const pair = findJoinedMergePair(m && (m.aShapeId || state.selectedShapeId));
    if(!pair) return false;
    return !!(pair.A.mergePartnerId === pair.B.id
      && pair.A.mergeSeamCorners && pair.A.mergeSeamCorners.length === 2
      && pair.B.mergeSeamCorners && pair.B.mergeSeamCorners.length === 2);
  }
  /** Unmerge only after the user clicks a corner on one of the two aligned pieces. */
  function mergeUnmergeReady(m){
    const pick = m && m.unmergePick;
    if(!pick || pick.shapeId == null || pick.idx == null) return false;
    const pair = findJoinedMergePair(pick.shapeId);
    if(!pair || pair.A.mergePartnerId !== pair.B.id) return false;
    return pick.shapeId === pair.A.id || pick.shapeId === pair.B.id;
  }
  function snapshotShapeForMergeRestore(shape){
    return JSON.parse(JSON.stringify({
      id: shape.id,
      label: shape.label,
      color: shape.color,
      fillColor: shape.fillColor,
      fillOpacity: shape.fillOpacity,
      strokeWidth: shape.strokeWidth,
      closed: shape.closed,
      points: shape.points,
      segCurve: shape.segCurve,
      segControl: shape.segControl,
      edgeSeam: shape.edgeSeam,
      pointGrades: shape.pointGrades,
      cornerStyles: shape.cornerStyles,
      grainline: shape.grainline,
      internalLines: shape.internalLines,
      buttonPoints: shape.buttonPoints,
      pieceInfo: shape.pieceInfo,
      lineDash: shape.lineDash,
      independentSelect: shape.independentSelect
    }));
  }
  function restoreShapeFromMergeSnapshot(shape, snap){
    if(!shape || !snap) return false;
    shape.points = snap.points.map(p=>({x:p.x,y:p.y}));
    shape.segCurve = (snap.segCurve||[]).slice();
    shape.segControl = (snap.segControl||[]).map(c=> c ? (Array.isArray(c) ? [{...c[0]},{...c[1]}] : {...c}) : null);
    shape.edgeSeam = (snap.edgeSeam||[]).slice();
    shape.pointGrades = (snap.pointGrades||[]).map(pg=> pg.map(g=>({...g})));
    shape.cornerStyles = (snap.cornerStyles||[]).slice();
    shape.grainline = snap.grainline ? {a:{...snap.grainline.a}, b:{...snap.grainline.b}} : null;
    shape.internalLines = snap.internalLines ? JSON.parse(JSON.stringify(snap.internalLines)) : [];
    shape.buttonPoints = snap.buttonPoints ? JSON.parse(JSON.stringify(snap.buttonPoints)) : [];
    return true;
  }
  function reifyShapeFromMergeSnapshot(snap){
    const s = newShape(snap.points.map(p=>({x:p.x,y:p.y})), !!snap.closed);
    s.id = snap.id;
    s.label = snap.label;
    s.color = snap.color;
    s.fillColor = snap.fillColor;
    s.fillOpacity = snap.fillOpacity;
    s.strokeWidth = snap.strokeWidth;
    s.independentSelect = snap.independentSelect;
    s.pieceInfo = snap.pieceInfo ? {...snap.pieceInfo} : s.pieceInfo;
    s.lineDash = snap.lineDash || s.lineDash;
    restoreShapeFromMergeSnapshot(s, snap);
    return s;
  }
  function findJoinedMergePair(preferShapeId){
    const pairs = [];
    const seen = new Set();
    for(const s of state.shapes){
      if(!s.mergePartnerId || seen.has(s.id)) continue;
      const b = shapeById(s.mergePartnerId);
      if(!b) continue;
      let A, B;
      if(s.mergeJoinAnchor && b.mergeJoinIsMovingPiece){ A = s; B = b; }
      else if(b.mergeJoinAnchor && s.mergeJoinIsMovingPiece){ A = b; B = s; }
      else if(s.mergeJoinAnchor || b.mergeJoinIsMovingPiece){ A = s.mergeJoinAnchor ? s : b; B = A === s ? b : s; }
      else if(b.mergeJoinAnchor || s.mergeJoinIsMovingPiece){ A = b.mergeJoinAnchor ? b : s; B = A === b ? s : b; }
      else { A = s.id < b.id ? s : b; B = s.id < b.id ? b : s; }
      if(seen.has(A.id)) continue;
      seen.add(A.id); seen.add(B.id);
      pairs.push({A, B});
    }
    if(!pairs.length) return null;
    if(preferShapeId!=null){
      const hit = pairs.find(p=>p.A.id===preferShapeId || p.B.id===preferShapeId);
      if(hit) return hit;
    }
    return pairs[0];
  }
  function syncMergePanelFromShapes(){
    if(state.tool!=='merge') return;
    const m = state.merge;
    const pair = findJoinedMergePair(state.selectedShapeId);
    if(!pair){
      if(m.joined){
        m.joined = false;
        m.aShapeId = null;
        m.bShapeId = null;
        m.aIdx = [];
        m.bIdx = [];
        m.unmergePick = null;
      }
      return;
    }
    const {A, B} = pair;
    const aIdx = A.mergeSeamCorners && A.mergeSeamCorners.length===2 ? A.mergeSeamCorners.slice() : m.aIdx;
    const bIdx = B.mergeSeamCorners && B.mergeSeamCorners.length===2 ? B.mergeSeamCorners.slice() : m.bIdx;
    let movingBId = m.movingBId;
    if(movingBId == null){
      if(B.mergeJoinIsMovingPiece) movingBId = B.id;
      else if(A.mergeJoinIsMovingPiece) movingBId = A.id;
      else if(B.mergeJoinBeforeSnapshot) movingBId = B.id;
      else if(A.mergeJoinBeforeSnapshot) movingBId = A.id;
    }
    const mergeError = m.mergeError;
    state.merge = {
      aShapeId: A.id,
      aIdx,
      bShapeId: B.id,
      bIdx,
      joined: true,
      mergeError,
      movingBId,
      bUndoSnapshot: m.bUndoSnapshot || null,
      combineTouch: m.combineTouch || [],
      unmergePick: m.unmergePick || null
    };
  }
  function clearMergePartnership(A, B){
    const wipe = s=>{
      if(!s) return;
      delete s.mergePartnerId;
      delete s.mergeSeamCorners;
      delete s.mergeCrissCross;
      delete s.mergeJoinBeforeSnapshot;
      delete s.mergeJoinRigidUndo;
      delete s.mergeJoinHadReflect;
      delete s.mergeJoinIsMovingPiece;
      delete s.mergeJoinAnchor;
      delete s.mergeCombineSeamCorners;
      delete s.mergeSeamPickEnds;
      delete s.mergeRefIA;
      delete s.mergeRefIB;
      delete s.mergeWindingFlippedForJoin;
    };
    wipe(A);
    wipe(B);
  }
  function resolveMergePairForUnmerge(){
    const m = state.merge;
    if(m.movingBId != null){
      const moving = shapeById(m.movingBId);
      if(moving && moving.mergePartnerId){
        const anchor = shapeById(moving.mergePartnerId);
        if(anchor && anchor.mergePartnerId === moving.id) return {A: anchor, B: moving};
      }
    }
    if(m.aShapeId != null && m.bShapeId != null){
      const pickA = shapeById(m.aShapeId), pickB = shapeById(m.bShapeId);
      if(pickA && pickB && pickA.mergePartnerId === pickB.id && pickB.mergePartnerId === pickA.id){
        return {A: pickA, B: pickB};
      }
    }
    return findJoinedMergePair(m.aShapeId || state.selectedShapeId);
  }
  function restoreMergeJoinMovingPiece(moving){
    if(!moving) return false;
    const um = state.merge;
    const snap = moving.mergeJoinBeforeSnapshot
      || (um.bUndoSnapshot && (um.movingBId == null || um.movingBId === moving.id) ? um.bUndoSnapshot : null);
    if(snap) return restoreShapeFromMergeSnapshot(moving, snap);
    const u = moving.mergeJoinRigidUndo;
    if(!u) return false;
    let map = rigidAlignTransform(u.dstA, u.dstB, u.srcA, u.srcB);
    if(moving.mergeJoinHadReflect){
      const inner = map;
      map = (p)=> reflectAcrossLinePoint(inner(p), u.dstA, u.dstB);
    }
    applyPointMapToShape(moving, map);
    return true;
  }
  function mergeMovingPieceFromPair(pair){
    if(!pair) return null;
    const {A, B} = pair;
    if(B.mergeJoinIsMovingPiece) return B;
    if(A.mergeJoinIsMovingPiece) return A;
    const m = state.merge;
    if(m.movingBId != null){
      const pick = shapeById(m.movingBId);
      if(pick && (pick.id === A.id || pick.id === B.id)) return pick;
    }
    if(m.bShapeId != null){
      const b = shapeById(m.bShapeId);
      if(b && (b.id === A.id || b.id === B.id)) return b;
    }
    if(B.mergeJoinBeforeSnapshot) return B;
    if(A.mergeJoinBeforeSnapshot) return A;
    if(B.mergePartnerId === A.id) return B;
    return A;
  }
  function unmergeJoinedPair(A, B){
    if(!A || !B) return false;
    const moving = mergeMovingPieceFromPair({A, B});
    if(!moving) return false;
    if(!restoreMergeJoinMovingPiece(moving)) return false;
    delete moving.mergeJoinBeforeSnapshot;
    delete moving.mergeJoinRigidUndo;
    delete moving.mergeJoinHadReflect;
    delete moving.mergeJoinIsMovingPiece;
    const anchor = moving.id === A.id ? B : A;
    delete anchor.mergeJoinIsMovingPiece;
    clearMergePartnership(A, B);
    return true;
  }
  function runDoUnmerge(){
    const m = state.merge;
    m.mergeError = null;
    if(!mergeUnmergeReady(m)){
      m.mergeError = 'Click a corner on either aligned piece, then <b>Unmerge</b>.';
      render();
      return;
    }
    const pair = resolveMergePairForUnmerge();
    if(!pair){ m.mergeError = 'No joined pair to unmerge.'; render(); return; }
    const anchor = pair.B.mergeJoinIsMovingPiece ? pair.A : pair.A.mergeJoinIsMovingPiece ? pair.B
      : (pair.A.mergeJoinAnchor ? pair.A : pair.B.mergeJoinAnchor ? pair.B : pair.A);
    if(!unmergeJoinedPair(pair.A, pair.B)){
      m.mergeError = 'Cannot unmerge — try Combine, then Uncombine, or Reset and Merge again.';
      render();
      return;
    }
    state.merge = {aShapeId:null,aIdx:[],bShapeId:null,bIdx:[],joined:false,mergeError:null,movingBId:null,bUndoSnapshot:null,combineTouch:[],unmergePick:null};
    state.selectedShapeId = anchor.id;
    render();
  }
  function runDoMergeJoin(){
    let m = state.merge;
    if(m.joined){ m.mergeError='Already stuck — use <b>Combine</b> for one piece, or <b>Unmerge</b> to separate.'; render(); return; }
    if(m.aIdx.length!==2 || m.bIdx.length!==2){ m.mergeError='Pick two corners on each piece (shared edge), then Merge.'; render(); return; }
    m.mergeError = null;
    try{
      state.merge = mergeNormalizeAnchorLargerSeam(m);
      m = state.merge;
      const Bpre = shapeById(m.bShapeId);
      if(Bpre) Bpre.mergeJoinBeforeSnapshot = snapshotShapeForMergeRestore(Bpre);
      const ctx = computeMergeAlignFromPicks(m);
      if(ctx.error){ m.mergeError = ctx.error; state.merge.mergeError = ctx.error; render(); return; }
      mergeJoinPiecesInPlace(ctx);
      const undoSnap = ctx.B.mergeJoinBeforeSnapshot
        ? JSON.parse(JSON.stringify(ctx.B.mergeJoinBeforeSnapshot)) : null;
      state.selectedShapeId = ctx.A.id;
      state.merge = {
        aShapeId: ctx.A.id,
        aIdx: [ctx.a0, ctx.a1],
        bShapeId: ctx.B.id,
        bIdx: [ctx.b0, ctx.b1],
        joined: true,
        mergeError: null,
        movingBId: ctx.B.id,
        bUndoSnapshot: undoSnap,
        combineTouch: [],
        unmergePick: null
      };
    }catch(err){
      console.error('runDoMergeJoin', err);
      state.merge.mergeError = 'Merge failed: ' + (err && err.message ? err.message : 'unexpected error');
    }
    render();
  }
  function mergeShapeEdgeArcLengthPx(shape, edgeIdx){
    if(!shape || edgeIdx == null) return 0;
    if(!shape.segCurve[edgeIdx]){
      const [a, b] = edgeEndpoints(shape, edgeIdx);
      return dist(a, b);
    }
    let len = 0, steps = 36, prev = edgeEndpoints(shape, edgeIdx)[0];
    for(let k=1; k <= steps; k++){
      const p = edgePointAndNormal(shape, edgeIdx, k / steps).point;
      len += dist(prev, p);
      prev = p;
    }
    return len;
  }
  function mergeBoundaryPathArcLength(shape, pathIndices){
    if(!shape || !pathIndices || pathIndices.length < 2) return 0;
    let total = 0;
    for(let i=0; i<pathIndices.length - 1; i++){
      const ei = adjacentEdgeIndex(shape, pathIndices[i], pathIndices[i + 1]);
      if(ei != null) total += mergeShapeEdgeArcLengthPx(shape, ei);
    }
    return total;
  }
  function mergeOrientSeamPathFromRef(shape, c0, c1, refPt){
    let path = shortBoundaryPathIndices(shape, c0, c1);
    if(path.length < 2 || !refPt) return path;
    if(dist(shape.points[path[path.length - 1]], refPt) < dist(shape.points[path[0]], refPt)) path = path.slice().reverse();
    return path;
  }
  function mergePointOnBoundaryPathAtArcLength(shape, pathIndices, targetLen){
    if(!shape || !pathIndices || pathIndices.length < 2) return null;
    const eps = cmToPxAbs(0.012);
    if(targetLen <= eps) return {vertexIdx: pathIndices[0]};
    let acc = 0;
    for(let i=0; i<pathIndices.length - 1; i++){
      const ei = adjacentEdgeIndex(shape, pathIndices[i], pathIndices[i + 1]);
      if(ei == null) continue;
      const elen = mergeShapeEdgeArcLengthPx(shape, ei);
      if(acc + elen >= targetLen - eps){
        const need = Math.max(0, targetLen - acc);
        const t = elen > eps ? Math.min(1, need / elen) : 0;
        const [a, b] = edgeEndpoints(shape, ei);
        let pt;
        if(shape.segCurve[ei]){
          const ctrl = edgeBezierControl(shape, ei);
          pt = bezierPoint(a, b, ctrl, t);
        } else {
          pt = {x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t};
        }
        const nearEnd = dist(pt, b) <= cmToPxAbs(0.035);
        if(nearEnd && pathIndices[i + 1] != null) return {vertexIdx: pathIndices[i + 1]};
        const nearStart = dist(pt, a) <= cmToPxAbs(0.035);
        if(nearStart) return {vertexIdx: pathIndices[i]};
        return {edgeIdx: ei, t, point: pt, vertexIdx: null};
      }
      acc += elen;
    }
    return {vertexIdx: pathIndices[pathIndices.length - 1]};
  }
  function mergeInsertVertexOnEdge(shape, edgeIdx, pt, t){
    if(!shape || edgeIdx == null) return null;
    const [ea, eb] = edgeEndpoints(shape, edgeIdx);
    let curveSplit = null;
    let insertPt = {x:pt.x, y:pt.y};
    if(shape.segCurve[edgeIdx]){
      const ctrl = edgeBezierControl(shape, edgeIdx);
      const tt = t != null ? t : findNearestPointOnEdge(shape, edgeIdx, pt).t;
      if(tt > 0.02 && tt < 0.98){
        curveSplit = deCasteljauSplit(ea, ctrl, eb, tt);
        insertPt = {x:curveSplit.point.x, y:curveSplit.point.y};
      }
    }
    insertPointAfter(shape, edgeIdx, insertPt, curveSplit);
    ensurePointGradeSamples(shape);
    ensureGradePointExcluded(shape);
    clearFullPatternSeamCache(shape);
    return edgeIdx + 1;
  }
  /** Drop B's corner onto anchor A's seam edge and insert a vertex if A has no point there yet. */
  function mergeInsertAnchorPointForBVertex(A, ptB, P1, P2){
    if(!A || !ptB || !P1 || !P2) return null;
    const vtxEps = cmToPxAbs(0.032);
    const seamEps = cmToPxAbs(0.14);
    if(distPointToSegment(ptB, P1, P2) > seamEps) return null;
    for(let i=0; i<A.points.length; i++){
      if(dist(A.points[i], ptB) <= vtxEps) return i;
    }
    let bestEi = -1, bestD = Infinity, bestT = 0;
    const sc = segCount(A);
    for(let ei=0; ei<sc; ei++){
      const [ea, eb] = edgeEndpoints(A, ei);
      if(distPointToSegment(ea, P1, P2) > seamEps && distPointToSegment(eb, P1, P2) > seamEps) continue;
      const pick = findNearestPointOnEdge(A, ei, ptB);
      if(pick.dist < bestD){ bestD = pick.dist; bestEi = ei; bestT = pick.t; }
    }
    if(bestEi < 0 || bestD > cmToPxAbs(0.35)) return null;
    if(bestT <= 0.04 || bestT >= 0.96) return null;
    return mergeInsertVertexOnEdge(A, bestEi, ptB, bestT);
  }
  /** On Merge: every B seam corner must exist on anchor A (e.g. B's junction on A's long straight edge). */
  function mergeEnsureAnchorVerticesFromBSeam(A, a0, a1, B, b0, b1){
    if(!A || !B || a0 == null || a1 == null || b0 == null || b1 == null) return {a0, a1};
    const vtxEps = cmToPxAbs(0.032);
    const beforeA = A.points.map(p=>({x:p.x, y:p.y}));
    const Pa1 = A.points[a0], Pa2 = A.points[a1];
    const pathB = mergeOrientSeamPathFromRef(B, b0, b1, Pa1);
    if(pathB.length < 2) return {a0, a1};
    const pathA0 = mergeOrientSeamPathFromRef(A, a0, a1, B.points[b0]);
    const arcAtB = [0];
    for(let i=0; i<pathB.length - 1; i++){
      const ei = adjacentEdgeIndex(B, pathB[i], pathB[i + 1]);
      arcAtB.push(arcAtB[arcAtB.length - 1] + (ei != null ? mergeShapeEdgeArcLengthPx(B, ei) : 0));
    }
    for(let bi=0; bi<pathB.length; bi++){
      const ptB = B.points[pathB[bi]];
      let onA = false;
      for(const p of A.points) if(dist(p, ptB) <= vtxEps){ onA = true; break; }
      if(onA) continue;
      let pathA = mergeOrientSeamPathFromRef(A, a0, a1, B.points[b0]);
      let inserted = mergeInsertAnchorPointForBVertex(A, ptB, Pa1, Pa2);
      if(inserted == null){
        const hit = mergePointOnBoundaryPathAtArcLength(A, pathA, arcAtB[bi]);
        if(hit && hit.vertexIdx != null) continue;
        if(hit && hit.edgeIdx != null) inserted = mergeInsertVertexOnEdge(A, hit.edgeIdx, ptB, hit.t);
      }
      if(inserted != null){
        dropMergeHalvesAfterBoundaryEdit(A);
        clearFullPatternSeamCache(A);
      }
    }
    const remap = idx=>{
      if(idx == null || idx >= beforeA.length) return idx;
      const p = beforeA[idx];
      for(let i=0; i<A.points.length; i++) if(dist(A.points[i], p) <= vtxEps) return i;
      return idx;
    };
    let a0n = remap(a0), a1n = remap(a1);
    if(a0n === a1n && A.points.length > 3){
      const pathA = mergeOrientSeamPathFromRef(A, a0, a1, B.points[b0]);
      if(pathA.length >= 2){ a0n = pathA[0]; a1n = pathA[pathA.length - 1]; }
    }
    return {a0: a0n, a1: a1n};
  }
  /** Combine uses A's 1st pick + the new junction point (match B's 2nd pick), not A's far seam end. */
  function mergeResolveCombineSeamOnA(A, a0, a1Far, B, b0, b1){
    if(!A || !B || a0 == null || a1Far == null) return null;
    const vtxEps = cmToPxAbs(0.045);
    const pathA = mergeOrientSeamPathFromRef(A, a0, a1Far, B.points[b0]);
    const aStart = pathA[0];
    const ptB1 = B.points[b1];
    let combineA1 = null, bestD = cmToPxAbs(0.55);
    for(let k=1; k<pathA.length; k++){
      const idx = pathA[k];
      if(idx === aStart) continue;
      const d = dist(A.points[idx], ptB1);
      if(d < bestD){ bestD = d; combineA1 = idx; }
    }
    if(combineA1 == null || bestD > cmToPxAbs(0.22)){
      const pathB = mergeOrientSeamPathFromRef(B, b0, b1, A.points[a0]);
      const lenB = mergeBoundaryPathArcLength(B, pathB);
      const hit = mergePointOnBoundaryPathAtArcLength(A, pathA, lenB);
      if(hit && hit.vertexIdx != null && hit.vertexIdx !== aStart) combineA1 = hit.vertexIdx;
      else if(hit && hit.edgeIdx != null){
        const ins = mergeInsertVertexOnEdge(A, hit.edgeIdx, ptB1, hit.t);
        if(ins != null) combineA1 = ins;
      }
    }
    if(combineA1 == null || combineA1 === aStart){
      for(let i=0; i<A.points.length; i++){
        if(i === aStart) continue;
        if(dist(A.points[i], ptB1) <= vtxEps) { combineA1 = i; break; }
      }
    }
    if(combineA1 == null || combineA1 === aStart) return null;
    return [aStart, combineA1];
  }
  /** Use synthesized combine seam on the larger piece (1st pick → new junction) when present. */
  function mergeApplyEffectiveCombineSeamCorners(ctx){
    const A = ctx.A, B = ctx.B;
    if(!A || !B) return ctx;
    let a0 = ctx.a0, a1 = ctx.a1, b0 = ctx.b0, b1 = ctx.b1;
    if(a0 == null || a1 == null || b0 == null || b1 == null) return ctx;
    if(A.mergeCombineSeamCorners && A.mergeCombineSeamCorners.length === 2){
      a0 = A.mergeCombineSeamCorners[0];
      a1 = A.mergeCombineSeamCorners[1];
    }
    if(B.mergeCombineSeamCorners && B.mergeCombineSeamCorners.length === 2){
      b0 = B.mergeCombineSeamCorners[0];
      b1 = B.mergeCombineSeamCorners[1];
    }
    const Pa1 = A.points[a0];
    const Pa2 = A.points[a1];
    const lenA = mergeSeamArcLengthPx(A, a0, a1, B.points[b0]);
    const lenB = mergeSeamArcLengthPx(B, b0, b1, Pa1);
    return Object.assign({}, ctx, {
      a0, a1, b0, b1, Pa1, Pa2,
      unmatchedEdge: Math.abs(lenA - lenB) > cmToPxAbs(0.08)
    });
  }
  function mergeApplyCombineSeamCornersToCtx(ctx){
    return mergeApplyEffectiveCombineSeamCorners(ctx);
  }
  function mergeTryReuseSynthesizedCombineSeam(ctx){
    const A = ctx.A, B = ctx.B;
    if(!A || !B) return null;
    const tol = cmToPxAbs(0.08);
    if(A.mergeCombineSeamCorners && A.mergeCombineSeamCorners.length === 2){
      const [ca0, ca1] = A.mergeCombineSeamCorners;
      const b0 = ctx.b0, b1 = ctx.b1;
      if(b0 == null || b1 == null) return null;
      const lenA = mergeSeamArcLengthPx(A, ca0, ca1, B.points[b0]);
      const lenB = mergeSeamArcLengthPx(B, b0, b1, A.points[ca0]);
      if(Math.abs(lenA - lenB) <= tol){
        return mergeApplyEffectiveCombineSeamCorners(Object.assign({}, ctx, {a0:ca0, a1:ca1, combineSeamSynthesized:true}));
      }
    }
    if(B.mergeCombineSeamCorners && B.mergeCombineSeamCorners.length === 2){
      const [cb0, cb1] = B.mergeCombineSeamCorners;
      const a0 = ctx.a0, a1 = ctx.a1;
      if(a0 == null || a1 == null) return null;
      const lenA = mergeSeamArcLengthPx(A, a0, a1, B.points[cb0]);
      const lenB = mergeSeamArcLengthPx(B, cb0, cb1, A.points[a0]);
      if(Math.abs(lenA - lenB) <= tol){
        return mergeApplyEffectiveCombineSeamCorners(Object.assign({}, ctx, {b0:cb0, b1:cb1, combineSeamSynthesized:true}));
      }
    }
    return null;
  }
  function mergeSyncLargePieceSeamRef(largeShape, l0, l1, Pa1){
    if(!largeShape || l0 == null || l1 == null) return;
    const i = mergeCombineSeamEdgeIndexAtPa1(largeShape, l0, l1, Pa1, cmToPxAbs(0.15));
    if(i == null) return;
    if(largeShape.mergeJoinAnchor) largeShape.mergeRefIA = i;
    else if(largeShape.mergeJoinIsMovingPiece) largeShape.mergeRefIB = i;
  }
  /**
   * Piece A may have long seam picks; B has a shorter span. Insert A's 2nd corner at the same arc
   * length as B's pick span so reference combine (one edge per piece) can run.
   */
  function mergeSeamArcLengthPx(shape, c0, c1, refPt){
    const path = mergeOrientSeamPathFromRef(shape, c0, c1, refPt);
    return mergeBoundaryPathArcLength(shape, path);
  }
  /**
   * Mismatched seam length: place the small piece’s 2nd pick on the large piece’s seam edge
   * (new vertex on the long edge) so combine can drop one shared span.
   */
  function mergePrepareUnmatchedEdgeForCombine(ctx){
    const A = ctx.A, B = ctx.B;
    if(!A || !B) return ctx;
    const reused = mergeTryReuseSynthesizedCombineSeam(ctx);
    if(reused) return reused;
    let a0 = ctx.a0, a1 = ctx.a1, b0 = ctx.b0, b1 = ctx.b1;
    if(a0 == null || a1 == null || b0 == null || b1 == null) return ctx;
    const lenA = mergeSeamArcLengthPx(A, a0, a1, B.points[b0]);
    const lenB = mergeSeamArcLengthPx(B, b0, b1, A.points[a0]);
    const tol = cmToPxAbs(0.08);
    if(Math.abs(lenA - lenB) <= tol){
      return Object.assign({}, ctx, {unmatchedEdge:false});
    }
    const out = Object.assign({}, ctx, {unmatchedEdge:true, combineSeamSynthesized:true});
    const ptSmall2 = lenA >= lenB ? B.points[b1] : A.points[a1];
    if(lenA >= lenB){
      let resolved = mergeResolveCombineSeamOnA(A, a0, a1, B, b0, b1);
      if(!resolved){
        const insertIdx = mergeInsertAnchorPointForBVertex(A, ptSmall2, A.points[a0], A.points[a1]);
        if(insertIdx != null){
          dropMergeHalvesAfterBoundaryEdit(A);
          resolved = [a0, insertIdx];
        }
      }
      if(resolved){
        out.a0 = resolved[0];
        out.a1 = resolved[1];
        A.mergeCombineSeamCorners = resolved.slice();
        out.Pa1 = {x:A.points[out.a0].x, y:A.points[out.a0].y};
        out.Pa2 = {x:A.points[out.a1].x, y:A.points[out.a1].y};
        mergeSyncLargePieceSeamRef(A, out.a0, out.a1, out.Pa1);
        delete B.mergeCombineSeamCorners;
      }
    } else {
      let resolved = mergeResolveCombineSeamOnA(B, b0, b1, A, a0, a1);
      if(!resolved){
        const insertIdx = mergeInsertAnchorPointForBVertex(B, ptSmall2, B.points[b0], B.points[b1]);
        if(insertIdx != null){
          dropMergeHalvesAfterBoundaryEdit(B);
          resolved = [b0, insertIdx];
        }
      }
      if(resolved){
        out.b0 = resolved[0];
        out.b1 = resolved[1];
        B.mergeCombineSeamCorners = resolved.slice();
        mergeSyncLargePieceSeamRef(B, out.b0, out.b1, B.points[out.b0]);
        delete A.mergeCombineSeamCorners;
      }
      out.Pa1 = {x:A.points[a0].x, y:A.points[a0].y};
      out.Pa2 = {x:A.points[a1].x, y:A.points[a1].y};
    }
    out.a0 = out.a0 != null ? out.a0 : a0;
    out.a1 = out.a1 != null ? out.a1 : a1;
    out.b0 = out.b0 != null ? out.b0 : b0;
    out.b1 = out.b1 != null ? out.b1 : b1;
    const relenA = mergeSeamArcLengthPx(A, out.a0, out.a1, B.points[out.b0]);
    const relenB = mergeSeamArcLengthPx(B, out.b0, out.b1, A.points[out.a0]);
    if(Math.abs(relenA - relenB) <= tol) out.unmatchedEdge = false;
    return out;
  }
  function mergePrepareReferenceCombineCtx(ctx){
    const A = ctx.A, B = ctx.B;
    if(!A || !B) return ctx;
    let out = mergeApplyCombineSeamCornersToCtx(ctx);
    let a0 = out.a0, a1 = out.a1, b0 = out.b0, b1 = out.b1;
    if(A.mergeCombineSeamCorners && A.mergeCombineSeamCorners.length === 2){
      out.Pa2 = {x:A.points[a1].x, y:A.points[a1].y};
      out.synthesizedA1 = true;
      if(adjacentEdgeIndex(A, a0, a1) !== null && adjacentEdgeIndex(B, b0, b1) !== null) return out;
    }
    if(adjacentEdgeIndex(A, a0, a1) !== null && adjacentEdgeIndex(B, b0, b1) !== null) return out;
    const pathB = mergeOrientSeamPathFromRef(B, b0, b1, A.points[a0]);
    const lenB = mergeBoundaryPathArcLength(B, pathB);
    if(lenB < cmToPxAbs(0.02)) return out;
    const pathA = mergeOrientSeamPathFromRef(A, a0, a1, B.points[b0]);
    if(pathA[0] !== a0) a0 = pathA[0];
    const hit = mergePointOnBoundaryPathAtArcLength(A, pathA, lenB);
    if(!hit) return out;
    let newA1 = hit.vertexIdx;
    if(newA1 == null && hit.edgeIdx != null){
      newA1 = mergeInsertVertexOnEdge(A, hit.edgeIdx, hit.point, hit.t);
      dropMergeHalvesAfterBoundaryEdit(A);
    }
    if(newA1 == null) return out;
    out.a0 = a0;
    out.a1 = newA1;
    out.Pa2 = {x:A.points[newA1].x, y:A.points[newA1].y};
    out.synthesizedA1 = true;
    A.mergeCombineSeamCorners = [a0, newA1];
    return out;
  }
  /** True when both picks are adjacent (one edge) — win_cad_solution.html merge path. */
  function mergeReferenceAdjacentPicksReady(A, a0, a1, B, b0, b1){
    if(!A || !B || a0 == null || a1 == null || b0 == null || b1 == null) return false;
    return adjacentEdgeIndex(A, a0, a1) !== null && adjacentEdgeIndex(B, b0, b1) !== null;
  }
  /** Edge index to follow 1st→2nd click order (for combine splice after pick-order stick). */
  function mergeAdjacentEdgeStartFromPickOrder(shape, pick0, pick1){
    if(!shape || pick0 == null || pick1 == null) return null;
    const n = shape.points.length;
    if((pick0 + 1) % n === pick1) return pick0;
    if((pick1 + 1) % n === pick0) return pick1;
    return adjacentEdgeIndex(shape, pick0, pick1);
  }
  /**
   * Before rigid align: reverse B's ring data when A and B wind opposite (reference HTML, step 1).
   * Updates ctx pick indices and mergeRef on B.
   */
  function mergePrepareBWindingForHtmlJoin(ctx){
    if(!ctx || !ctx.A || !ctx.B) return;
    const A = ctx.A, B = ctx.B;
    if(ctx.b0 == null || ctx.b1 == null) return;
    padClosedShapeSegments(A);
    padClosedShapeSegments(B);
    if(Math.sign(signedArea(A.points)) === Math.sign(signedArea(B.points))) return;
    const Pb1 = B.points[ctx.b0], Pb2 = B.points[ctx.b1];
    applyMergeWindingFlip(B);
    const j0 = B.points.indexOf(Pb1);
    const j1 = B.points.indexOf(Pb2);
    if(j0 < 0 || j1 < 0) return;
    ctx.b0 = j0;
    ctx.b1 = j1;
    B.mergeWindingFlippedForJoin = true;
    const iA = mergeAdjacentEdgeStartFromPickOrder(A, ctx.a0, ctx.a1);
    const iB = mergeAdjacentEdgeStartFromPickOrder(B, j0, j1);
    if(iA != null){
      A.mergeRefIA = iA;
      if(ctx.mergeRef) ctx.mergeRef.iA = iA;
    }
    if(iB != null){
      B.mergeRefIB = iB;
      if(ctx.mergeRef) ctx.mergeRef.iB = iB;
    }
    B.mergeSeamCorners = [j0, j1];
  }
  /** Stick B to A: 1st pick→1st pick, 2nd→2nd (rigid move/rotate), then outward reflect if needed. */
  function mergeStickAlignFromPickOrder(A, B, aPick0, aPick1, bPick0, bPick1){
    if(!A || !B) return null;
    const Pa1 = A.points[aPick0], Pa2 = A.points[aPick1];
    const Pb1 = B.points[bPick0], Pb2 = B.points[bPick1];
    const baseAlign = pickMergeAlignTransform(Pb1, Pb2, Pa1, Pa2);
    const alignPt = mergeAlignWithOutwardPlacement(baseAlign, Pa1, Pa2, A.points, B.points);
    const iA = mergeAdjacentEdgeStartFromPickOrder(A, aPick0, aPick1);
    const iB = mergeAdjacentEdgeStartFromPickOrder(B, bPick0, bPick1);
    const crissCross = mergeEdgeClickOpposite(A, aPick0, aPick1, B, bPick0, bPick1);
    return {Pa1, Pa2, alignPt, iA, iB, aPick0, aPick1, bPick0, bPick1, crissCross};
  }
  /**
   * When A and B wind opposite ways (common after Merge reflects B outward), reverse B's index
   * order like win_cad_solution.html so the outer walk matches A and does not cross the piece.
   */
  function mergeSpliceSourceBForWinding(A, B, iB, b0, b1){
    if(!A || !B || iB == null) return {src:B, iB};
    if(B.mergeWindingFlippedForJoin && Math.sign(signedArea(A.points)) === Math.sign(signedArea(B.points))){
      return {src:B, iB};
    }
    if(Math.sign(signedArea(A.points)) === Math.sign(signedArea(B.points))) return {src:B, iB};
    padClosedShapeSegments(B);
    const rev = reversedShapeData(B);
    const src = {
      points: rev.points, segCurve: rev.segCurve, segControl: rev.segControl, edgeSeam: rev.edgeSeam,
      pointGrades: rev.pointGrades, cornerStyles: rev.cornerStyles
    };
    const p0 = B.points[b0 != null ? b0 : iB];
    const p1 = B.points[b1 != null ? b1 : (iB + 1) % B.points.length];
    const j0 = src.points.indexOf(p0);
    const j1 = src.points.indexOf(p1);
    let iBuse = iB;
    if(j0 >= 0 && j1 >= 0){
      const ea = adjacentEdgeIndex({points:src.points}, j0, j1);
      if(ea != null) iBuse = ea;
    }
    return {src, iB: iBuse};
  }
  /** Combine splice: shared seam on B starts at the vertex on Pa1 (A’s 1st pick after stick). */
  function mergeCombineSeamEdgeIndexAtPa1(B, b0, b1, Pa1, tolerance){
    if(!B || b0 == null || b1 == null) return mergeAdjacentEdgeStartFromPickOrder(B, b0, b1);
    const t = tolerance != null ? tolerance : cmToPxAbs(0.15);
    const atB0 = dist(B.points[b0], Pa1) <= t;
    const atB1 = dist(B.points[b1], Pa1) <= t;
    if(!atB0 && !atB1) return adjacentEdgeIndex(B, b0, b1) ?? mergeAdjacentEdgeStartFromPickOrder(B, b0, b1);
    const n = B.points.length;
    if(atB0 && (b0 + 1) % n === b1) return b0;
    if(atB1 && (b1 + 1) % n === b0) return b1;
    return mergeAdjacentEdgeStartFromPickOrder(B, b0, b1);
  }
  /** Rotate rings and splice (shared edge dropped); curve meta from explicit edgeRefs (not rotated seg arrays). */
  function mergeSpliceShapeReferenceHtml(A, B, iA, iB, ctx){
    if(!A || !B || iA == null || iB == null) return null;
    padClosedShapeSegments(A);
    padClosedShapeSegments(B);
    const nA = A.points.length;
    if(nA < 3) return null;
  const b0 = ctx && ctx.b0 != null ? ctx.b0 : null;
    const b1 = ctx && ctx.b1 != null ? ctx.b1 : null;
    const bSide = mergeSpliceSourceBForWinding(A, B, iB, b0, b1);
    const Bwalk = bSide.src;
    iB = bSide.iB;
    const nB = Bwalk.points.length;
    if(nB < 3) return null;
    const Pa1 = ctx && ctx.Pa1 ? ctx.Pa1 : A.points[iA];
    const Pa2 = ctx && ctx.Pa2 ? ctx.Pa2 : A.points[(iA + 1) % nA];
    const rotatedA = A.points.slice(iA + 1).concat(A.points.slice(0, iA + 1));
    const rotatedB = Bwalk.points.slice(iB + 1).concat(Bwalk.points.slice(0, iB + 1));
    const mergedPoints = rotatedA.concat(rotatedB.slice(1, rotatedB.length - 1));
    if(mergedPoints.length < 3) return null;
    const edgeRefs = [];
    for(let k = 0; k < nA - 1; k++){
      edgeRefs.push({side:'A', edgeIdx: (iA + 1 + k) % nA});
    }
    for(let k = 0; k < nB - 1; k++){
      edgeRefs.push({side:'B', edgeIdx: (iB + 1 + k) % nB, useBwalk:true});
    }
    if(edgeRefs.length !== mergedPoints.length){
      console.warn('Combine edge mapping mismatch', {
        points: mergedPoints.length,
        edges: edgeRefs.length,
        nA, nB, iA, iB
      });
      return null;
    }
    const segCurve = [], segControl = [], edgeSeam = [];
    for(let k = 0; k < edgeRefs.length; k++){
      const ref = edgeRefs[k];
      const src = ref.side === 'A' ? A : (ref.useBwalk ? Bwalk : B);
      const edgeIdx = ref.edgeIdx;
      const nextIdx = (edgeIdx + 1) % src.points.length;
      const meta = getOriginalCombineEdgeMeta(src, edgeIdx, nextIdx);
      segCurve.push(!!meta.curve);
      let control = null;
      if(meta.control){
        if(Array.isArray(meta.control)){
          control = meta.control.map(c=>({x:c.x, y:c.y}));
        } else {
          control = {x:meta.control.x, y:meta.control.y};
        }
      }
      segControl.push(control);
      edgeSeam.push(null);
    }
    const rot = (arr, offset)=> Array.isArray(arr) ? arr.slice(offset).concat(arr.slice(0, offset)) : [];
    const clonePointGrade = g=> Array.isArray(g) ? g.map(x=>({...x})) : [];
    const rotA_pointGrades = rot(A.pointGrades, iA + 1);
    const rotB_pointGrades = rot(Bwalk.pointGrades, iB + 1);
    const rotA_cornerStyles = rot(A.cornerStyles, iA + 1);
    const rotB_cornerStyles = rot(Bwalk.cornerStyles, iB + 1);
    const pointGrades = rotA_pointGrades
      .concat(rotB_pointGrades.slice(1, rotB_pointGrades.length - 1))
      .map(clonePointGrade);
    const cornerStyles = rotA_cornerStyles
      .concat(rotB_cornerStyles.slice(1, rotB_cornerStyles.length - 1));
    const merged = newShape(mergedPoints, true);
    merged.points = mergedPoints.map(p=>({x:p.x, y:p.y}));
    merged.segCurve = segCurve.slice(0, merged.points.length);
    merged.segControl = segControl.slice(0, merged.points.length);
    merged.edgeSeam = new Array(merged.points.length).fill(null);
    merged.pointGrades = pointGrades.slice(0, merged.points.length);
    while(merged.pointGrades.length < merged.points.length) merged.pointGrades.push(emptyPointGrade());
    merged.cornerStyles = cornerStyles.slice(0, merged.points.length);
    while(merged.cornerStyles.length < merged.points.length) merged.cornerStyles.push('miter');
    padClosedShapeSegments(merged);
    ensurePointGradeSamples(merged);
    ensureGradePointExcluded(merged);
    merged.internalLines = (A.internalLines||[]).map(l=>JSON.parse(JSON.stringify(l)))
      .concat((B.internalLines||[]).map(l=>JSON.parse(JSON.stringify(l))));
    stripInternalLinesOnSeam(merged, Pa1, Pa2);
    merged.notches = (A.notches||[]).map(nt=>({...nt})).concat((B.notches||[]).map(nt=>({...nt})));
    merged.buttonPoints = (A.buttonPoints||[]).map(bp=>({...bp}))
      .concat((B.buttonPoints||[]).map(bp=>({...bp})));
    merged.pieceInfo = {...(A.pieceInfo||{fabric:'', ply:1, cutQty:1})};
    merged.grainline = defaultGrainline(merged.points);
    merged.label = 'Piece '+merged.id;
    merged.color = A.color;
    merged.combinedFrom = [A.id, B.id];
    const bPreMerge = B.mergeJoinBeforeSnapshot
      ? JSON.parse(JSON.stringify(B.mergeJoinBeforeSnapshot))
      : (state.merge && state.merge.bUndoSnapshot ? JSON.parse(JSON.stringify(state.merge.bUndoSnapshot)) : null);
    merged.uncombinePair = {
      a: snapshotShapeForMergeRestore(A),
      b: snapshotShapeForMergeRestore(B),
      bPreMerge,
      aSeam: ctx && ctx.a0 != null ? [ctx.a0, ctx.a1] : [iA, (iA + 1) % nA],
      bSeam: ctx && ctx.b0 != null ? [ctx.b0, ctx.b1] : [iB, (iB + 1) % nB],
      crissCross: !!(ctx && (ctx.crissCross || (B.mergeCrissCross && A.mergeCrissCross)))
    };
    clearFullPatternSeamCache(merged);
    return merged;
  }
  /** Edge start index matching 1st→2nd click on the shared seam (for stuck combine splice). */
  function mergeSeamEdgeStartFromPicks(shape, pick0, pick1){
    if(!shape || pick0 == null || pick1 == null) return null;
    const n = shape.points.length;
    if((pick0 + 1) % n === pick1) return pick0;
    if((pick1 + 1) % n === pick0) return pick1;
    return adjacentEdgeIndex(shape, pick0, pick1);
  }
  /** Copy segCurve/segControl from one original polygon edge (forward or reverse walk). */
  function getOriginalCombineEdgeMeta(shape, fromIdx, toIdx){
    if(!shape) return {curve:false, control:null, seam:null};
    const n = shape.points.length;
    if((fromIdx + 1) % n === toIdx){
      const edge = fromIdx;
      return {
        curve: !!shape.segCurve[edge],
        control: cloneSegControl(shape.segControl[edge]),
        seam: shape.edgeSeam && shape.edgeSeam[edge] != null ? shape.edgeSeam[edge] : null
      };
    }
    if((toIdx + 1) % n === fromIdx){
      const edge = toIdx;
      if(!shape.segCurve[edge]){
        return {
          curve:false, control:null,
          seam: shape.edgeSeam && shape.edgeSeam[edge] != null ? shape.edgeSeam[edge] : null
        };
      }
      const c = shape.segControl[edge];
      if(Array.isArray(c) && c.length >= 2){
        return {
          curve:true,
          control:[{...c[1]},{...c[0]}],
          seam: shape.edgeSeam && shape.edgeSeam[edge] != null ? shape.edgeSeam[edge] : null
        };
      }
      return {
        curve:true,
        control: cloneSegControl(c),
        seam: shape.edgeSeam && shape.edgeSeam[edge] != null ? shape.edgeSeam[edge] : null
      };
    }
    return {curve:false, control:null, seam:null};
  }
  /**
   * Combine after Merge: ring-rotate + splice (shared edge removed). Unequal seam lengths get a new
   * vertex on the longer edge at the small piece’s 2nd pick before splice.
   */
  function combinePiecesClean(ctx){
    if(!ctx || !ctx.A || !ctx.B) return {error:'Combine requires two pieces.'};
    const A = ctx.A, B = ctx.B;
    let a0 = ctx.a0, a1 = ctx.a1, b0 = ctx.b0, b1 = ctx.b1;
    if(a0 == null || a1 == null || b0 == null || b1 == null){
      return {error:'Could not determine the Combine seam.'};
    }
    ctx = mergeApplyEffectiveCombineSeamCorners(ctx);
    ctx = mergePrepareUnmatchedEdgeForCombine(ctx);
    ctx = mergeApplyEffectiveCombineSeamCorners(ctx);
    a0 = ctx.a0; a1 = ctx.a1; b0 = ctx.b0; b1 = ctx.b1;
    const Pa1 = ctx.Pa1 || A.points[a0];
    const Pa2 = ctx.Pa2 || A.points[a1];
    const tolerance = cmToPxAbs(0.15);
    if(!mergeReferenceAdjacentPicksReady(A, a0, a1, B, b0, b1)){
      return {error:'After matching unequal seams, the shared span must be one edge on each piece — try picks at the true seam ends.'};
    }
    let iA = mergeCombineSeamEdgeIndexAtPa1(A, a0, a1, Pa1, tolerance);
    if(iA == null) iA = A.mergeRefIA;
    if(iA == null) iA = mergeAdjacentEdgeStartFromPickOrder(A, a0, a1);
    if(iA == null){
      return {error:'Selected points must be adjacent (form a single edge) on each piece.'};
    }
    const B0 = B.points[b0], B1 = B.points[b1];
    const stuckOk = dist(B0, Pa1) <= tolerance && dist(B1, Pa2) <= tolerance
      && dist(A.points[a1], B1) <= tolerance;
    if(!stuckOk){
      return {error:'Seam not aligned — A 1st pick must sit on B 1st pick. Use <b>Merge</b> first.'};
    }
    let iB = mergeCombineSeamEdgeIndexAtPa1(B, b0, b1, Pa1, tolerance);
    if(iB == null) iB = B.mergeRefIB;
    if(iB == null) iB = mergeAdjacentEdgeStartFromPickOrder(B, b0, b1);
    if(iB == null){
      return {error:'Selected points must be adjacent (form a single edge) on each piece.'};
    }
    ctx = Object.assign({}, ctx, {Pa1, Pa2, a0, a1, b0, b1});
    const merged = mergeSpliceShapeReferenceHtml(A, B, iA, iB, ctx);
    if(!merged){
      return {error:'Combine failed — could not splice outlines. Use two adjacent seam corners on each piece.'};
    }
    clearMergePartnership(A, B);
    state.shapes = state.shapes.filter(s=>s.id !== A.id && s.id !== B.id);
    state.shapes.push(merged);
    return merged;
  }
  function runDoMergeCombine(){
    const m = state.merge;
    syncMergePanelFromShapes();
    if(!m) return;
    if(!mergeCombineReady(m)){
      m.mergeError = 'Select the shared seam on both pieces, then Merge first.';
      render();
      return;
    }
    try{
      const ctx = computeMergeAlignFromPicks(m);
      if(!ctx || ctx.error){
        m.mergeError = ctx && ctx.error ? ctx.error : 'Could not determine the selected seam.';
        render();
        return;
      }
      const merged = combinePiecesClean(ctx);
      if(!merged){
        m.mergeError = 'Combine failed. Make sure the same seam is selected on both pieces.';
        render();
        return;
      }
      if(merged.error){
        m.mergeError = merged.error;
        render();
        return;
      }
      state.merge = {
        aShapeId:null, aIdx:[], bShapeId:null, bIdx:[], joined:false, mergeError:null,
        movingBId:null, bUndoSnapshot:null, combineTouch:[], unmergePick:null
      };
      state.selectedShapeId = merged.id;
      render();
    }catch(err){
      console.error('combinePiecesClean', err);
      m.mergeError = 'Combine failed: ' + (err && err.message ? err.message : 'unexpected error');
      render();
    }
  }
  function runResetMerge(){
    const m = state.merge;
    const pair = resolveMergePairForUnmerge();
    if(pair) clearMergePartnership(pair.A, pair.B);
    state.merge = {aShapeId:null,aIdx:[],bShapeId:null,bIdx:[],joined:false,mergeError:null,movingBId:null,bUndoSnapshot:null,combineTouch:[],unmergePick:null};
    render();
  }
  function runDoUncombine(){
    let merged = shapeById(state.selectedShapeId);
    if(!merged || !merged.uncombinePair) merged = state.shapes.find(s=>s.uncombinePair);
    if(!merged || !merged.uncombinePair){
      state.merge.mergeError = 'Select the combined piece, then click Uncombine.';
      render();
      return;
    }
    const A = uncombineMergedShape(merged);
    state.selectedShapeId = A ? A.id : null;
    render();
  }
  function uncombineMergedShape(merged){
    if(!merged || !merged.uncombinePair) return null;
    const u = merged.uncombinePair;
    const A = reifyShapeFromMergeSnapshot(u.a);
    const B = reifyShapeFromMergeSnapshot(u.b);
    A.mergePartnerId = B.id;
    B.mergePartnerId = A.id;
    A.mergeSeamCorners = u.aSeam ? u.aSeam.slice() : null;
    B.mergeSeamCorners = u.bSeam ? u.bSeam.slice() : null;
    A.mergeCrissCross = !!u.crissCross;
    B.mergeCrissCross = !!u.crissCross;
    if(u.bPreMerge){
      B.mergeJoinBeforeSnapshot = JSON.parse(JSON.stringify(u.bPreMerge));
      B.mergeJoinIsMovingPiece = true;
      A.mergeJoinAnchor = true;
    }
    state.shapes = state.shapes.filter(s=>s.id!==merged.id);
    state.shapes.push(A, B);
    const movingBId = B.id;
    const bUndo = u.bPreMerge
      ? JSON.parse(JSON.stringify(u.bPreMerge))
      : (B.mergeJoinBeforeSnapshot ? JSON.parse(JSON.stringify(B.mergeJoinBeforeSnapshot)) : null);
    state.merge = {
      aShapeId: A.id,
      aIdx: (A.mergeSeamCorners||[]).slice(),
      bShapeId: B.id,
      bIdx: (B.mergeSeamCorners||[]).slice(),
      joined: true,
      mergeError: null,
      movingBId,
      bUndoSnapshot: bUndo,
      combineTouch: [],
      unmergePick: null
    };
    return A;
  }
  /** Shared merge math from the merge tool corner picks. */
  function computeMergeAlignFromPicks(m){
    const A = shapeById(m.aShapeId), B = shapeById(m.bShapeId);
    if(!A || !B) return {error:'Pieces not found.'};
    if(m.joined && A.mergePartnerId===B.id && B.mergePartnerId===A.id
      && A.mergeSeamCorners && B.mergeSeamCorners){
      const aPick0 = A.mergeSeamCorners[0], aPick1 = A.mergeSeamCorners[1];
      const bPick0 = B.mergeSeamCorners[0], bPick1 = B.mergeSeamCorners[1];
      if(!mergeSeamPicksValid(A, aPick0, aPick1)) return {error:'Piece A seam corners invalid — Reset merge and pick the shared edge again.'};
      if(!mergeSeamPicksValid(B, bPick0, bPick1)) return {error:'Piece B seam corners invalid — Reset merge and pick the shared edge again.'};
      const Pa1 = A.points[aPick0], Pa2 = A.points[aPick1];
      const lenA = mergeSeamArcLengthPx(A, aPick0, aPick1, B.points[bPick0]);
      const lenB = mergeSeamArcLengthPx(B, bPick0, bPick1, Pa1);
      const unmatchedEdge = Math.abs(lenA - lenB) > cmToPxAbs(0.08);
      return {
        A, B, a0:aPick0, a1:aPick1, b0:bPick0, b1:bPick1,
        Pa1, Pa2, alignPt: p=>({x:p.x,y:p.y}), crissCross:false, unmatchedEdge
      };
    }
    const aPick0 = m.aIdx[0], aPick1 = m.aIdx[1];
    const bPick0 = m.bIdx[0], bPick1 = m.bIdx[1];
    if(!mergeSeamPicksValid(A, aPick0, aPick1)) return {error:'On piece A pick two corners on the shared seam (adjacent points, or top and bottom of that seam line).'};
    if(!mergeSeamPicksValid(B, bPick0, bPick1)) return {error:'On piece B pick two corners on the shared seam (adjacent points, or top and bottom of that seam line).'};
    const stick = mergeStickAlignFromPickOrder(A, B, aPick0, aPick1, bPick0, bPick1);
    if(!stick) return {error:'Could not align pieces — check seam picks.'};
    const lenA = mergeSeamArcLengthPx(A, aPick0, aPick1, B.points[bPick0]);
    const lenB = mergeSeamArcLengthPx(B, bPick0, bPick1, stick.Pa1);
    const unmatchedEdge = Math.abs(lenA - lenB) > cmToPxAbs(0.08);
    const mergeRef = stick.iA != null && stick.iB != null ? {iA:stick.iA, iB:stick.iB} : null;
    return {
      A, B, a0:aPick0, a1:aPick1, b0:bPick0, b1:bPick1,
      Pa1:stick.Pa1, Pa2:stick.Pa2, alignPt:stick.alignPt,
      crissCross:!!stick.crissCross, unmatchedEdge, needsWindingFlip:false, mergeRef
    };
  }
  function applyMergeWindingFlip(shape){
    if(!shape) return;
    const rev = reversedShapeData(shape);
    shape.points = rev.points;
    shape.segCurve = rev.segCurve;
    shape.segControl = rev.segControl;
    shape.edgeSeam = rev.edgeSeam;
    shape.pointGrades = rev.pointGrades;
    shape.cornerStyles = rev.cornerStyles;
    ensurePointGradeSamples(shape);
    ensureGradePointExcluded(shape);
    shape.points.forEach((p, pi)=>{
      if(isCornerGradeExcluded(shape, pi)) shape.pointGradeSamples[pi] = {x:p.x, y:p.y};
    });
    invalidatePointGradeBridge(shape);
    clearFullPatternSeamCache(shape);
  }
  function mergeJoinPiecesInPlace(ctx){
    padClosedShapeSegments(ctx.A);
    padClosedShapeSegments(ctx.B);
    mergePrepareBWindingForHtmlJoin(ctx);
    if(ctx.mergeRef){
      const iA = mergeAdjacentEdgeStartFromPickOrder(ctx.A, ctx.a0, ctx.a1);
      const iB = mergeAdjacentEdgeStartFromPickOrder(ctx.B, ctx.b0, ctx.b1);
      if(iA != null) ctx.mergeRef.iA = iA;
      if(iB != null) ctx.mergeRef.iB = iB;
    }
    if(ctx.mergeRef){
      ctx.A.mergeRefIA = ctx.mergeRef.iA;
      ctx.B.mergeRefIB = ctx.mergeRef.iB;
    }
    const b0 = ctx.b0, b1 = ctx.b1;
    const Pa1 = ctx.Pa1, Pa2 = ctx.Pa2;
    const Pb1 = ctx.B.points[b0], Pb2 = ctx.B.points[b1];
    const baseAlign = pickMergeAlignTransform(Pb1, Pb2, Pa1, Pa2);
    const alignPt = mergeAlignWithOutwardPlacement(baseAlign, Pa1, Pa2, ctx.A.points, ctx.B.points);
    ctx.alignPt = alignPt;
    const cA = polygonCentroid(ctx.A.points);
    const cB = polygonCentroid(ctx.B.points.map(alignPt));
    ctx.B.mergeJoinHadReflect = lineSide(cA, Pa1, Pa2) * lineSide(cB, Pa1, Pa2) > 0;
    const dstA = alignPt(Pb1);
    const dstB = alignPt(Pb2);
    ctx.B.mergeJoinBeforeSnapshot = snapshotShapeForMergeRestore(ctx.B);
    ctx.B.mergeJoinRigidUndo = {
      srcA: {x:Pb1.x, y:Pb1.y},
      srcB: {x:Pb2.x, y:Pb2.y},
      dstA: {x:dstA.x, y:dstA.y},
      dstB: {x:dstB.x, y:dstB.y}
    };
    ctx.B.mergeJoinIsMovingPiece = true;
    ctx.A.mergeJoinAnchor = true;
    const undoSnap = JSON.parse(JSON.stringify(ctx.B.mergeJoinBeforeSnapshot));
    if(state.merge){
      state.merge.movingBId = ctx.B.id;
      state.merge.bUndoSnapshot = undoSnap;
    }
    applyPointMapToShape(ctx.B, alignPt);
    ctx.A.mergeSeamPickEnds = [ctx.a0, ctx.a1];
    ctx.A.mergePartnerId = ctx.B.id;
    ctx.B.mergePartnerId = ctx.A.id;
    ctx.A.mergeSeamCorners = [ctx.a0, ctx.a1];
    ctx.B.mergeSeamCorners = [b0, b1];
    const crissCross = mergeEdgeClickOpposite(ctx.A, ctx.a0, ctx.a1, ctx.B, b0, b1);
    ctx.A.mergeCrissCross = crissCross;
    ctx.B.mergeCrissCross = crissCross;
    ctx.B.mergeJoinStickDirect = true;
    delete ctx.A.mergeCombineSeamCorners;
  }
  function padClosedShapeSegments(shape){
    if(!shape || !shape.points || !shape.points.length) return;
    if(!shape.segCurve) shape.segCurve = [];
    if(!shape.segControl) shape.segControl = [];
    if(!shape.edgeSeam) shape.edgeSeam = [];
    const sc = segCount(shape);
    while(shape.segCurve.length < sc){ shape.segCurve.push(false); shape.segControl.push(null); shape.edgeSeam.push(null); }
    if(shape.segCurve.length > sc){
      shape.segCurve.length = sc;
      shape.segControl.length = sc;
      shape.edgeSeam.length = sc;
    }
  }
  /** Keep vertex-linked arrays aligned after dart (or any point-count change). */
  function resyncShapeVertexMetadata(shape){
    if(!shape || !shape.points) return;
    padClosedShapeSegments(shape);
    ensureGradePointExcluded(shape);
    ensurePointGradeSamples(shape);
    ensurePointGradeBridge(shape);
    if(!shape.pointGrades || shape.pointGrades.length !== shape.points.length){
      const prev = shape.pointGrades || [];
      shape.pointGrades = shape.points.map((_, i) =>
        (prev[i] && prev[i].length) ? prev[i].map(g=>({...g})) : emptyPointGrade());
    }
    if(!shape.cornerStyles || shape.cornerStyles.length !== shape.points.length){
      const prev = shape.cornerStyles || [];
      shape.cornerStyles = shape.points.map((_, i) => prev[i] || 'miter');
    }
    invalidatePointGradeBridge(shape);
    ensureShapeFeatureGrades(shape);
  }
  function mergeDartPatchOntoShape(shape, patch){
    shape.points = patch.points;
    shape.segCurve = patch.segCurve;
    shape.segControl = patch.segControl;
    if(patch.pointGrades) shape.pointGrades = patch.pointGrades;
    if(patch.pointGradeExcluded) shape.pointGradeExcluded = patch.pointGradeExcluded;
    if(patch.pointGradeSamples) shape.pointGradeSamples = patch.pointGradeSamples;
    if(patch.pointGradeBridge) shape.pointGradeBridge = patch.pointGradeBridge;
    if(patch.cornerStyles) shape.cornerStyles = patch.cornerStyles;
    if(patch.edgeSeam) shape.edgeSeam = patch.edgeSeam;
    if(patch.notches) shape.notches = patch.notches;
    if(patch.foldEdge != null) shape.foldEdge = patch.foldEdge;
    resyncShapeVertexMetadata(shape);
  }
  function pushMergeStitchEdge(dst, srcCurve, srcCtrl, srcSeam, srcIdx){
    dst.segCurve.push(!!srcCurve[srcIdx]);
    const c = srcCtrl[srcIdx];
    if(!c) dst.segControl.push(null);
    else if(Array.isArray(c)) dst.segControl.push([{...c[0]},{...c[1]}]);
    else dst.segControl.push({...c});
    dst.edgeSeam.push(srcSeam[srcIdx] != null ? srcSeam[srcIdx] : null);
  }
  function pushMergeStraightEdge(dst){
    dst.segCurve.push(false);
    dst.segControl.push(null);
    dst.edgeSeam.push(null);
  }
  /**
   * A ends where the long B chain meets A. Continue along B forward or reversed so the next edge
   * is the real boundary curve, not a chord across the piece (criss-cross / opposite walks).
   */
  function spliceBChainOntoRing(dataA, dataB){
    const n = dataB.points.length;
    if(n < 2){
      return {
        innerPts: [],
        innerGrades: [],
        innerStyles: [],
        bSegs: {segCurve:[], segControl:[], edgeSeam:[]}
      };
    }
    const endA = dataA.points[dataA.points.length - 1];
    const d0 = dist(endA, dataB.points[0]);
    const dL = dist(endA, dataB.points[n - 1]);
    const attachAtStart = d0 <= dL;
    const bSegs = {segCurve:[], segControl:[], edgeSeam:[]};
    if(attachAtStart){
      const innerPts = dataB.points.slice(1, Math.max(1, n - 1));
      const innerGrades = dataB.pointGrades.slice(1, Math.max(1, n - 1));
      const innerStyles = dataB.cornerStyles.slice(1, Math.max(1, n - 1));
      for(let i=0; i<dataB.segCurve.length; i++) pushMergeStitchEdge(bSegs, dataB.segCurve, dataB.segControl, dataB.edgeSeam, i);
      return {innerPts, innerGrades, innerStyles, bSegs};
    }
    const innerPts = [], innerGrades = [], innerStyles = [];
    for(let i=n-2; i>=1; i--){
      innerPts.push(dataB.points[i]);
      innerGrades.push(dataB.pointGrades[i]);
      innerStyles.push(dataB.cornerStyles[i]);
    }
    if(n >= 2) pushMergeStitchEdge(bSegs, dataB.segCurve, dataB.segControl, dataB.edgeSeam, n - 2);
    for(let i=n-3; i>=1; i--) pushMergeStitchEdge(bSegs, dataB.segCurve, dataB.segControl, dataB.edgeSeam, i);
    pushMergeStitchEdge(bSegs, dataB.segCurve, dataB.segControl, dataB.edgeSeam, 0);
    return {innerPts, innerGrades, innerStyles, bSegs};
  }
  function buildMergeRingEdgeData(dataA, bSegs, extraSeamSteps){
    const dst = {segCurve:[], segControl:[], edgeSeam:[]};
    for(let i=0; i<dataA.segCurve.length; i++) pushMergeStitchEdge(dst, dataA.segCurve, dataA.segControl, dataA.edgeSeam, i);
    for(let si=0; si<extraSeamSteps; si++) pushMergeStraightEdge(dst);
    for(let i=0; i<bSegs.segCurve.length; i++){
      dst.segCurve.push(bSegs.segCurve[i]);
      dst.segControl.push(bSegs.segControl[i]);
      dst.edgeSeam.push(bSegs.edgeSeam[i]);
    }
    return dst;
  }
  function dedupeClosedMergeRing(pts, segCurve, segControl, edgeSeam, pointGrades, cornerStyles, eps){
    if(!pts || pts.length < 3) return;
    let guard = 0;
    while(guard++ < pts.length + 4){
      let removed = false;
      for(let i=0; i<pts.length; i++){
        const j = (i+1) % pts.length;
        if(dist(pts[i], pts[j]) > eps) continue;
        if(pts.length <= 3) return;
        const prev = pts[(i - 1 + pts.length) % pts.length];
        const nxt = pts[(j + 1) % pts.length];
        const bulgeI = distPointToSegment(pts[i], prev, nxt);
        const bulgeJ = distPointToSegment(pts[j], prev, nxt);
        if(Math.max(bulgeI, bulgeJ) > cmToPxAbs(0.025)) continue;
        pts.splice(j, 1);
        if(i < pointGrades.length) pointGrades.splice(j, 1);
        if(i < cornerStyles.length) cornerStyles.splice(j, 1);
        if(i < segCurve.length){
          segCurve.splice(i, 1);
          segControl.splice(i, 1);
          edgeSeam.splice(i, 1);
        }
        removed = true;
        break;
      }
      if(!removed) break;
    }
    const n = pts.length;
    while(segCurve.length < n){ pushMergeStraightEdge({segCurve, segControl, edgeSeam}); }
    if(segCurve.length > n){
      segCurve.length = n;
      segControl.length = n;
      edgeSeam.length = n;
    }
  }
  /** Fit a cubic to the true drawn edge (includes full-pattern bridge arcs). */
  /** When combine ring skips boundary indices (e.g. notch valley), fit a cubic along the true sub-path. */
  function mergeFitBoundarySubpathOnPath(shape, fromIdx, toIdx, mapPt, path){
    if(path.length < 3) return null;
    const pa = mapPt(shape.points[fromIdx]), pb = mapPt(shape.points[toIdx]);
    let maxBulge = 0, bulgePt = null;
    for(let j=0; j<path.length - 1; j++){
      const ei = adjacentEdgeIndex(shape, path[j], path[j + 1]);
      if(ei == null) continue;
      for(let k=1; k<20; k++){
        const p = edgePointAndNormalOutward(shape, ei, k / 20).point;
        const bulge = distPointToSegment(p, pa, pb);
        if(bulge > maxBulge){ maxBulge = bulge; bulgePt = p; }
      }
    }
    if(maxBulge < cmToPxAbs(0.04) || !bulgePt) return null;
    let seam = null;
    for(let j=0; j<path.length - 1; j++){
      const ei = adjacentEdgeIndex(shape, path[j], path[j + 1]);
      if(ei != null && shape.edgeSeam[ei] != null){ seam = shape.edgeSeam[ei]; break; }
    }
    const c1 = {x: pa.x + (bulgePt.x - pa.x) * 0.68, y: pa.y + (bulgePt.y - pa.y) * 0.68};
    const c2 = {x: pb.x + (bulgePt.x - pb.x) * 0.68, y: pb.y + (bulgePt.y - pb.y) * 0.68};
    return {curve:true, control:[c1, c2], seam};
  }
  function mergeFitBoundarySubpath(shape, fromIdx, toIdx, mapPt){
    let path = shortBoundaryPathIndices(shape, fromIdx, toIdx);
    let fit = mergeFitBoundarySubpathOnPath(shape, fromIdx, toIdx, mapPt, path);
    if(fit) return fit;
    path = longBoundaryPathIndices(shape, fromIdx, toIdx);
    return mergeFitBoundarySubpathOnPath(shape, fromIdx, toIdx, mapPt, path);
  }
  function mergeFitCurveFromEdgeSample(shape, ei, fromIdx, toIdx, mapPt, backward){
    const pa = mapPt(shape.points[fromIdx]), pb = mapPt(shape.points[toIdx]);
    const steps = 28;
    let maxBulge = 0, bulgePt = null;
    for(let k=1; k<steps; k++){
      const p = edgePointAndNormalOutward(shape, ei, k / steps).point;
      const bulge = distPointToSegment(p, pa, pb);
      if(bulge > maxBulge){ maxBulge = bulge; bulgePt = p; }
    }
    if(maxBulge < cmToPxAbs(0.05) || !bulgePt) return null;
    const c1 = {x: pa.x + (bulgePt.x - pa.x) * 0.68, y: pa.y + (bulgePt.y - pa.y) * 0.68};
    const c2 = {x: pb.x + (bulgePt.x - pb.x) * 0.68, y: pb.y + (bulgePt.y - pb.y) * 0.68};
    const seam = shape.edgeSeam[ei];
    const s = seam != null ? seam : null;
    return backward ? {curve:true, control:[c2, c1], seam:s} : {curve:true, control:[c1, c2], seam:s};
  }
  function mergePieceEdgeMeta(shape, fromIdx, toIdx, mapPt){
    mapPt = mapPt || (p=>({x:p.x, y:p.y}));
    const nn = shape.points.length;
    let ei = null, backward = false;
    if((fromIdx+1)%nn===toIdx){ ei = fromIdx; backward = false; }
    else if((toIdx+1)%nn===fromIdx){ ei = toIdx; backward = true; }
    if(ei===null){
      const span = mergeFitBoundarySubpath(shape, fromIdx, toIdx, mapPt);
      return span || {curve:false, control:null, seam:null};
    }
    const pa = mapPt(shape.points[fromIdx]), pb = mapPt(shape.points[toIdx]);
    const curve = !!shape.segCurve[ei];
    const c = shape.segControl[ei];
    let control = null;
    if(c){
      if(Array.isArray(c)){
        const h0 = mapPt(c[0]), h1 = mapPt(c[1]);
        control = backward ? [h1, h0] : [h0, h1];
      } else {
        const mc = mapPt(c);
        if(backward && curve && mc){
          if(Array.isArray(mc)) control = [mc[1], mc[0]];
          else control = mc;
        } else control = mc;
      }
    }
    if(curve && control) return {curve:true, control, seam: shape.edgeSeam[ei] != null ? shape.edgeSeam[ei] : null};
    const fit = mergeFitCurveFromEdgeSample(shape, ei, fromIdx, toIdx, mapPt, backward);
    if(fit) return fit;
    return {curve, control, seam: shape.edgeSeam[ei] != null ? shape.edgeSeam[ei] : null};
  }
  function mergePointOnSharedSeamInterior(p, P1, P2){
    if(!p || !P1 || !P2) return false;
    const seamEps = cmToPxAbs(0.11);
    const endEps = cmToPxAbs(0.08);
    if(dist(p, P1) <= endEps || dist(p, P2) <= endEps) return false;
    return distPointToSegment(p, P1, P2) <= seamEps;
  }
  /** Corner indices on the short picked seam run only (not every point near the Pa1–Pa2 line). */
  function mergeSeamRunInteriorIndexSet(shape, c0, c1){
    if(!shape || c0 == null || c1 == null) return new Set();
    const short = shortBoundaryPathIndices(shape, c0, c1);
    if(short.length < 3) return new Set();
    const interior = new Set();
    for(let i=1; i<short.length-1; i++) interior.add(short[i]);
    return interior;
  }
  function mergeVertexIsPickedSeamInterior(shape, idx, c0, c1, P1, P2){
    if(!shape || idx == null) return false;
    if(!mergeSeamRunInteriorIndexSet(shape, c0, c1).has(idx)) return false;
    const p = shape.points[idx];
    return mergePointOnSharedSeamInterior(p, P1, P2);
  }
  function mergeCollectSeamInteriorWorldPoints(A, a0, a1, B, b0, b1){
    const pts = [];
    const pushPt = p=>{
      if(!p) return;
      if(pts.some(q=> dist(q, p) <= cmToPxAbs(0.04))) return;
      pts.push({x:p.x, y:p.y});
    };
    mergeSeamRunInteriorIndexSet(A, a0, a1).forEach(i=> pushPt(A.points[i]));
    mergeSeamRunInteriorIndexSet(B, b0, b1).forEach(i=> pushPt(B.points[i]));
    return pts;
  }
  /** Middle corners on the picked short seam (kept on the combined outline along the weld). */
  function mergeSeamMidpointTagsToInsert(A, aSeam0, aSeam1, Pa1){
    const path = shortBoundaryPathIndices(A, aSeam0, aSeam1);
    if(path.length < 3) return [];
    const mids = [];
    for(let i=1; i<path.length-1; i++){
      const idx = path[i];
      mids.push({
        pt: {x:A.points[idx].x, y:A.points[idx].y},
        t: dist(A.points[idx], Pa1),
        side: 'A',
        idx,
        grade: A.pointGrades[idx].map(g=>({...g})),
        style: A.cornerStyles[idx]
      });
    }
    mids.sort((a,b)=> b.t - a.t);
    return mids;
  }
  function mergePickedSeamMidpointTagsAll(A, aSeam0, aSeam1, B, bSeam0, bSeam1, Pa1){
    const vtxEps = cmToPxAbs(0.04);
    const mids = mergeSeamMidpointTagsToInsert(A, aSeam0, aSeam1, Pa1);
    if(B && bSeam0 != null && bSeam1 != null){
      mergeSeamMidpointTagsToInsert(B, bSeam0, bSeam1, Pa1).forEach(m=>{
        if(!mids.some(x=> dist(x.pt, m.pt) <= vtxEps)) mids.push(m);
      });
    }
    mids.sort((a,b)=> b.t - a.t);
    return mids;
  }
  /** Insert seam middle corners on the ring segment at the A↔B weld (not at the polygon tail). */
  function mergeSplicePickedSeamMidsIntoRing(ringPts, ringTags, mids, Pa1, Pa2){
    if(!mids.length || !ringPts.length) return;
    const vtxEps = cmToPxAbs(0.04);
    const n = ringPts.length;
    let bestEdge = -1, bestScore = Infinity;
    for(let i=0; i<n; i++){
      const cur = ringTags[i], nxt = ringTags[(i+1)%n];
      let score = distPointToSegment(ringPts[i], Pa1, Pa2) + distPointToSegment(ringPts[(i+1)%n], Pa1, Pa2);
      if(cur && nxt && cur.side && nxt.side && cur.side !== nxt.side) score -= cmToPxAbs(0.08);
      if(score < bestScore){ bestScore = score; bestEdge = i; }
    }
    if(bestEdge < 0) return;
    let insertAt = bestEdge + 1;
    const ordered = mids.slice().sort((a,b)=> a.t - b.t);
    for(const mid of ordered){
      if(ringPts.some(p=> dist(p, mid.pt) <= vtxEps)) continue;
      ringPts.splice(insertAt, 0, {x:mid.pt.x, y:mid.pt.y});
      ringTags.splice(insertAt, 0, {
        side:mid.side, idx:mid.idx, grade:mid.grade, style:mid.style
      });
      insertAt++;
    }
  }
  function mergeRingTagIndex(tags, side, idx){
    if(!tags) return -1;
    for(let i=0; i<tags.length; i++) if(tags[i].side === side && tags[i].idx === idx) return i;
    return -1;
  }
  /** Re-add boundary vertices dropped while stitching (e.g. notch peaks near the join). */
  function mergeAugmentStitchWithPathVertices(mergedPoints, tags, A, pathA, B, pathB, Pa1, Pa2, aSeam0, aSeam1, bSeam0, bSeam1){
    const vtxEps = cmToPxAbs(0.035);
    const pending = [];
    const collectFromPath = (shape, path, side, c0, c1)=>{
      if(!path || path.length < 2) return;
      for(let pi=0; pi<path.length; pi++){
        const idx = path[pi];
        if(mergeVertexIsPickedSeamInterior(shape, idx, c0, c1, Pa1, Pa2)) continue;
        const pt = shape.points[idx];
        if(mergedPoints.some(p=> dist(p, pt) <= vtxEps)) continue;
        const prevIdx = path[pi === 0 ? path.length - 1 : pi - 1];
        const nextIdx = path[(pi + 1) % path.length];
        const iPrev = mergeRingTagIndex(tags, side, prevIdx);
        const iNext = mergeRingTagIndex(tags, side, nextIdx);
        if(iPrev < 0 || iNext < 0) continue;
        const insertAt = iPrev + 1;
        pending.push({
          insertAt,
          pt: {x:pt.x, y:pt.y},
          tag: {
            side, idx,
            grade: shape.pointGrades[idx].map(g=>({...g})),
            style: shape.cornerStyles[idx]
          }
        });
      }
    };
    collectFromPath(A, pathA, 'A', aSeam0, aSeam1);
    collectFromPath(B, pathB, 'B', bSeam0, bSeam1);
    pending.sort((a,b)=> b.insertAt - a.insertAt);
    pending.forEach(entry=>{
      mergedPoints.splice(entry.insertAt, 0, entry.pt);
      tags.splice(entry.insertAt, 0, entry.tag);
    });
  }
  function mergeInsertPickedSeamMidpoints(mergedPoints, tags, A, aSeam0, aSeam1, B, bSeam0, bSeam1, Pa1, Pa2){
    const mids = mergePickedSeamMidpointTagsAll(A, aSeam0, aSeam1, B, bSeam0, bSeam1, Pa1);
    if(!mids.length) return;
    mergeSplicePickedSeamMidsIntoRing(mergedPoints, tags, mids, Pa1, Pa2);
  }
  function mergeAppendPickedSeamMidsToVertexRing(ring, A, aSeam0, aSeam1, B, bSeam0, bSeam1, Pa1, Pa2){
    if(!ring || !ring.length) return ring;
    const pts = ring.map(r=> r.p);
    const tags = ring.map(r=>({side:r.side, idx:r.idx, grade:r.grade, style:r.style}));
    const mids = mergePickedSeamMidpointTagsAll(A, aSeam0, aSeam1, B, bSeam0, bSeam1, Pa1);
    mergeSplicePickedSeamMidsIntoRing(pts, tags, mids, Pa1, Pa2);
    return pts.map((p,i)=>({
      side: tags[i].side, idx: tags[i].idx, p,
      grade: tags[i].grade, style: tags[i].style
    }));
  }
  /** After endpoint align, weld matching nodes on multi-point shared seams so spacing stays even. */
  function mergeSnapSeamRunVerticesToAnchor(A, a0, a1, B, b0, b1){
    const pathA = shortBoundaryPathIndices(A, a0, a1);
    const pathB = shortBoundaryPathIndices(B, b0, b1);
    if(pathA.length !== pathB.length || pathA.length < 3) return;
    for(let i=1; i<pathA.length-1; i++){
      const pi = pathB[i], ti = pathA[i];
      if(pi == null || ti == null) continue;
      B.points[pi] = {x:A.points[ti].x, y:A.points[ti].y};
    }
    dropMergeHalvesAfterBoundaryEdit(B);
  }
  /** Ensure every boundary vertex between path corners is included (keeps notch / valley points). */
  function mergeExpandBoundaryPath(shape, path, P1, P2, combineOpts){
    if(!path || path.length < 2) return path;
    const n = shape.points.length;
    const forCombine = !!(combineOpts && combineOpts.forCombine);
    const seamC0 = combineOpts && combineOpts.seamC0;
    const seamC1 = combineOpts && combineOpts.seamC1;
    const out = [];
    const push = (i)=>{
      if(i == null) return;
      if(forCombine && seamC0 != null && mergeVertexIsPickedSeamInterior(shape, i, seamC0, seamC1, P1, P2)) return;
      if(!out.length || out[out.length-1] !== i) out.push(i);
    };
    push(path[0]);
    for(let i=1; i<path.length; i++){
      const a = out[out.length-1], b = path[i];
      if((a + 1) % n === b || (b + 1) % n === a){ push(b); continue; }
      let mid = shortBoundaryPathIndices(shape, a, b);
      if(!forCombine && P1 && P2 && mid.length > 2 && mergePathIsMostlySeam(shape, mid, P1, P2)){
        mid = longBoundaryPathIndices(shape, a, b);
      }
      for(let j=1; j<mid.length; j++) push(mid[j]);
    }
    if(out.length > 2 && out[0] === out[out.length-1]) out.pop();
    return out.length >= 2 ? out : path;
  }
  function grainlinePanelHTML(){
    const grainInfo = panelInfoIcon('Drag either end of the grainline arrow directly on the canvas to rotate or reposition it.');
    return '<div class="panel-section panel-grainline-card">'+
      '<div class="panel-section-head panel-section-head--row"><span>Grainline</span>'+grainInfo+'</div>'+
      '<div class="panel-section-body">'+
      '<div class="btn-row grainline-btn-row">'+
        '<button type="button" class="btn primary grainline-btn" id="resetGrainline" title="Reset grainline to vertical"><span class="grainline-ico" aria-hidden="true">↕</span><span>Reset vertical</span></button>'+
        '<button type="button" class="btn grainline-btn" id="resetGrainlineH" title="Reset grainline to horizontal"><span class="grainline-ico" aria-hidden="true">↔</span><span>Reset horizontal</span></button>'+
      '</div>'+
      '</div></div>';
  }
  function toggleShapeEdgeCurve(shape, edgeIndex){
    if(!shape || edgeIndex == null) return;
    const [ea, eb] = edgeEndpoints(shape, edgeIndex);
    const turningOn = !shape.segCurve[edgeIndex];
    shape.segCurve[edgeIndex] = turningOn;
    if(turningOn) shape.segControl[edgeIndex] = straightCubicControls(ea, eb);
    else shape.segControl[edgeIndex] = null;
  }
  function newShape(points, closed){
    const id = uid();
    const n = points.length;
    const sc = closed ? n : n-1;
    return {
      id, label:'Piece '+id, color: COLORS[(id-1)%COLORS.length], closed,
      // Open reference/drawn lines must not chain-move with pieces they sit on.
      independentSelect: !closed,
      points, segCurve: new Array(sc).fill(false),
      segControl: new Array(sc).fill(null),
      edgeSeam: new Array(sc).fill(null),
      pointGrades: points.map(()=>emptyPointGrade()),
      pointGradeExcluded: points.map(()=>false),
      pointGradeSamples: points.map(p=>({x:p.x, y:p.y})),
      pointGradeBridge: points.map(()=>null),
      notches: [],
      internalLines: [],
      buttonPoints: [], // internal marker points (e.g. button placement) — each has its own per-size grade like a boundary point
      grainline: closed ? defaultGrainline(points) : null,
      pieceInfo: {fabric:'', ply:1, cutQty:1},
      fillColor: '#c5e4ff',
      strokeWidth: 1.4,
      fillOpacity: 0.13,
      lineDash: 'solid',
      cornerStyles: points.map(()=>'miter'), // per corner-point: 'miter' | 'bevel' | 'round' | ...
      foldEdge: null, // edge index marked "place on fold" — that edge gets no seam allowance and no mirror copy needed
    };
  }
  function addRectangle(xCm, yCm, lengthCm, widthCm){
    const x=cmToPx(xCm), y=cmToPx(yCm), w=cmToPx(lengthCm), h=cmToPx(widthCm);
    const shape = newShape([{x,y},{x:x+w,y},{x:x+w,y:y+h},{x,y:y+h}], true);
    shape.independentSelect = true;
    state.shapes.push(shape);
    state.selectedShapeId = shape.id; state.selectedPointIndex=null;
    return shape;
  }
  function pointsFromCircle(cx, cy, rPx, segments){
    const n = segments || 36;
    const pts = [];
    for(let i=0;i<n;i++){
      const a = (i/n)*Math.PI*2 - Math.PI/2;
      pts.push({x: cx + Math.cos(a)*rPx, y: cy + Math.sin(a)*rPx});
    }
    return pts;
  }
  function pointsFromEllipse(cx, cy, rx, ry, segments){
    const n = segments || 36;
    const pts = [];
    for(let i=0;i<n;i++){
      const a = (i/n)*Math.PI*2 - Math.PI/2;
      pts.push({x: cx + Math.cos(a)*rx, y: cy + Math.sin(a)*ry});
    }
    return pts;
  }
  function addCircleFromDrag(cx, cy, rPx){
    if(rPx < 6) return null;
    const shape = newShape(pointsFromCircle(cx, cy, rPx), true);
    shape.label = 'Circle '+shape.id;
    shape.independentSelect = true;
    state.shapes.push(shape);
    state.selectedShapeId = shape.id;
    state.selectedPointIndex = null;
    return shape;
  }
  function addEllipseFromDrag(x0, y0, x1, y1){
    const cx = (x0+x1)/2, cy = (y0+y1)/2;
    const rx = Math.abs(x1-x0)/2, ry = Math.abs(y1-y0)/2;
    if(rx < 6 || ry < 6) return null;
    const shape = newShape(pointsFromEllipse(cx, cy, rx, ry), true);
    shape.label = 'Ellipse '+shape.id;
    shape.independentSelect = true;
    state.shapes.push(shape);
    state.selectedShapeId = shape.id;
    state.selectedPointIndex = null;
    return shape;
  }
  function pointsFromRegularPolygon(cx, cy, rPx, sides){
    const n = Math.max(3, Math.min(64, sides|0));
    const pts = [];
    for(let i=0;i<n;i++){
      const a = (i/n)*Math.PI*2 - Math.PI/2;
      pts.push({x: cx + Math.cos(a)*rPx, y: cy + Math.sin(a)*rPx});
    }
    return pts;
  }
  /** Top-left of bounding box at (xCm,yCm), same anchoring as Rectangle. */
  function addCircleAtPlacement(xCm, yCm, radiusCm){
    const r = Math.max(0.25, parseFloat(radiusCm)||1);
    const rPx = cmToPx(r);
    const x = cmToPx(xCm), y = cmToPx(yCm);
    const shape = newShape(pointsFromCircle(x + rPx, y + rPx, rPx), true);
    shape.label = 'Circle '+shape.id;
    shape.independentSelect = true;
    state.shapes.push(shape);
    state.selectedShapeId = shape.id;
    state.selectedPointIndex = null;
    return shape;
  }
  function addEllipseAtPlacement(xCm, yCm, rxCm, ryCm){
    const rx = Math.max(0.25, parseFloat(rxCm)||1);
    const ry = Math.max(0.25, parseFloat(ryCm)||1);
    const rxPx = cmToPx(rx), ryPx = cmToPx(ry);
    const x = cmToPx(xCm), y = cmToPx(yCm);
    const shape = newShape(pointsFromEllipse(x + rxPx, y + ryPx, rxPx, ryPx), true);
    shape.label = 'Ellipse '+shape.id;
    shape.independentSelect = true;
    state.shapes.push(shape);
    state.selectedShapeId = shape.id;
    state.selectedPointIndex = null;
    return shape;
  }
  function addRegularPolygonAtPlacement(xCm, yCm, sides, radiusCm){
    const r = Math.max(0.25, parseFloat(radiusCm)||1);
    const rPx = cmToPx(r);
    const x = cmToPx(xCm), y = cmToPx(yCm);
    const shape = newShape(pointsFromRegularPolygon(x + rPx, y + rPx, rPx, sides), true);
    shape.label = 'Polygon '+shape.id;
    shape.independentSelect = true;
    state.shapes.push(shape);
    state.selectedShapeId = shape.id;
    state.selectedPointIndex = null;
    return shape;
  }
  function pathFromPoints(pts, closed){
    if(!pts.length) return '';
    let d = 'M '+pts[0].x+' '+pts[0].y+' ';
    for(let i=1;i<pts.length;i++) d += 'L '+pts[i].x+' '+pts[i].y+' ';
    if(closed && pts.length>2) d += 'Z';
    return d;
  }
  function shapeById(id){ return state.shapes.find(s=>s.id===id); }
  function hasLiveMirror(id){ return state.shapes.some(s=>s.mirrorOf && s.mirrorOf.sourceId===id); }
  function liveMirrorPartner(sourceId){ return state.shapes.find(s=>s.mirrorOf && s.mirrorOf.sourceId===sourceId) || null; }
  function mirrorToolSourceShape(){
    const tid = state.mirrorTargetId || state.selectedShapeId;
    if(!tid) return null;
    const s = shapeById(tid);
    if(!s) return null;
    if(s.mirrorOf) return shapeById(s.mirrorOf.sourceId) || null;
    return s;
  }
  function liveMirrorPanelHTML(source){
    if(!source) return '';
    const linked = liveMirrorPartner(source.id);
    if(!linked) return '';
    return panelCardHTML('Live mirror',
      '<div class="empty-hint">This piece has a live mirror: <b>'+linked.label+'</b>. Edit '+source.label+' with the Select tool and the mirror updates automatically. <b>Open full pattern</b> merges both halves into one closed piece (fold line removed).</div>'+
      '<button type="button" class="btn primary" id="openFullPattern">Open full pattern (merge into one piece)</button>',
      {badge: linked.label});
  }
  function runOpenFullPattern(){
    let source = state.mirrorTargetId != null ? shapeById(state.mirrorTargetId) : mirrorToolSourceShape();
    if(!source){ alert('Select the original piece (not the mirror copy).'); return; }
    if(source.mirrorOf) source = shapeById(source.mirrorOf.sourceId) || source;
    const mirror = liveMirrorPartner(source.id);
    if(!mirror){ alert('No live mirror found for this piece.'); return; }
    const mo = mirror.mirrorOf || {};
    let axisA = mo.axisA, axisB = mo.axisB;
    if(axisA == null || axisB == null || adjacentEdgeIndex(source, axisA, axisB) === null){
      const axisPair = resolveOpenPatternAxisVertices(source, mirror);
      if(!axisPair){
        alert('Could not match the mirror axis to a fold edge. Pick two adjacent corner points on the fold edge, or finish the axis line on the fold.');
        return;
      }
      axisA = axisPair[0];
      axisB = axisPair[1];
    }
    const merged = buildMergedOpenPattern(source, mirror, axisA, axisB);
    if(!merged){ alert('Could not determine the shared fold edge.'); return; }
    state.shapes = state.shapes.filter(sh=>sh.id!==source.id && sh.id!==mirror.id);
    state.shapes.push(merged);
    state.mirrorTargetId = null;
    state.mirrorAxis = [];
    state.mirrorAxisLine = null;
    state.selectedShapeId = merged.id;
    render();
  }

  function gradeInterpTOnEdge(shape, edgeIdx, newPt, nextIdx){
    const a = shape.points[edgeIdx], b = shape.points[nextIdx];
    if(shape.segCurve[edgeIdx]){
      const ctrl = shape.segControl[edgeIdx] || defaultControl(a, b);
      let bestT = 0, bestD = Infinity;
      for(let k=0;k<=48;k++){
        const u = k/48;
        const p = bezierPoint(a, b, ctrl, u);
        const dd = dist(p, newPt);
        if(dd < bestD){ bestD = dd; bestT = u; }
      }
      return bestT;
    }
    const abLen = dist(a, b) || 1;
    return Math.max(0, Math.min(1, dist(a, newPt)/abLen));
  }
  function insertPointAfter(shape, index, newPt, curveSplit){
    const wasCurved = shape.segCurve[index];
    const seam = shape.edgeSeam[index] != null ? shape.edgeSeam[index] : null;
    const edgeStart = shape.points[index];
    const edgeEnd = shape.points[(index+1)%shape.points.length];
    const splitT = wasCurved && curveSplit && Number.isFinite(curveSplit.t)
      ? curveSplit.t
      : (() => {
        const dx = edgeEnd.x-edgeStart.x, dy = edgeEnd.y-edgeStart.y;
        const lenSq = dx*dx+dy*dy;
        return lenSq ? Math.max(0, Math.min(1, ((newPt.x-edgeStart.x)*dx+(newPt.y-edgeStart.y)*dy)/lenSq)) : 0.5;
      })();
    (shape.notches||[]).forEach(notch=>{
      if(notch.edgeIndex===index){
        const t = Number.isFinite(notch.t) ? notch.t : 0;
        if(t<=splitT){
          notch.t = splitT>0 ? t/splitT : 0;
        } else {
          notch.edgeIndex = index+1;
          notch.t = splitT<1 ? (t-splitT)/(1-splitT) : 1;
        }
      } else if(notch.edgeIndex>index){
        notch.edgeIndex++;
      }
    });
    const newGrade = emptyPointGrade();
    // Keep undivided edge controls so "Exclude from grading" can restore the pre-insert curve for nesting.
    const originalCtrl = wasCurved
      ? cloneSegCtrl(curveSplit && curveSplit.originalCtrl ? curveSplit.originalCtrl : shape.segControl[index])
      : null;
    shape.points.splice(index+1, 0, newPt);
    shape.segCurve.splice(index+1, 0, wasCurved && !!curveSplit);
    shape.segControl.splice(index+1, 0, curveSplit ? curveSplit.rightCtrl : null);
    shape.edgeSeam.splice(index+1, 0, seam);
    shape.pointGrades.splice(index+1, 0, newGrade);
    ensureGradePointExcluded(shape);
    shape.pointGradeExcluded.splice(index+1, 0, false);
    ensurePointGradeSamples(shape);
    shape.pointGradeSamples.splice(index+1, 0, {x:newPt.x, y:newPt.y});
    ensurePointGradeBridge(shape);
    shape.pointGradeBridge.splice(index+1, 0, originalCtrl ? {ctrl: cloneSegCtrl(originalCtrl)} : null);
    if(shape.cornerStyles) shape.cornerStyles.splice(index+1, 0, 'miter');
    if(wasCurved){
      if(curveSplit){
        // De Casteljau split — each half is itself an exact Bezier segment of the original curve,
        // so the visible outline doesn't change shape at all, it just gains a vertex on the curve.
        shape.segControl[index] = curveSplit.leftCtrl;
      } else {
        // no split info available — the original control point doesn't match either shortened half,
        // so flatten both new segments to straight rather than leaving a warped curve.
        shape.segCurve[index] = false;
        shape.segControl[index] = null;
      }
    }
  }
  // Cut lines are always an open polyline (no wraparound), so inserting/deleting a point is
  // simpler than the main-shape version — no closed-loop rotation needed — but reuses the exact
  // same curve-split math so a curved cut line keeps its shape when a point is added.
  function insertCutlinePointNear(cl, pi, dirRef, distPx){
    const n = cl.points.length;
    if(!cl.segControl) cl.segControl = (cl.segCurve||[]).map(()=>null);
    if(dirRef==='next'){
      if(pi>=n-1) return;
      const a = cl.points[pi], b = cl.points[pi+1];
      let np, curveSplit;
      if(cl.segCurve[pi]){
        const ctrl = cl.segControl[pi] || defaultControl(a,b);
        const t = curveParamForDistance(a, ctrl, b, distPx, false);
        curveSplit = deCasteljauSplit(a, ctrl, b, t);
        np = curveSplit.point;
      } else {
        const len = dist(a,b) || 1;
        const t = Math.max(0, Math.min(1, distPx/len));
        np = lerpPt(a,b,t);
      }
      cl.points.splice(pi+1, 0, np);
      cl.segCurve.splice(pi+1, 0, !!(cl.segCurve[pi] && curveSplit));
      cl.segControl.splice(pi+1, 0, curveSplit ? curveSplit.rightCtrl : null);
      if(cl.segCurve[pi] && curveSplit) cl.segControl[pi] = curveSplit.leftCtrl;
      state.selectedCutlinePointIndex = pi+1;
    } else {
      if(pi<=0) return;
      const a = cl.points[pi-1], b = cl.points[pi];
      let np, curveSplit;
      if(cl.segCurve[pi-1]){
        const ctrl = cl.segControl[pi-1] || defaultControl(a,b);
        const t = curveParamForDistance(a, ctrl, b, distPx, true);
        curveSplit = deCasteljauSplit(a, ctrl, b, t);
        np = curveSplit.point;
      } else {
        const len = dist(a,b) || 1;
        const t = Math.max(0, Math.min(1, distPx/len));
        np = lerpPt(b,a,t);
      }
      cl.points.splice(pi, 0, np);
      cl.segCurve.splice(pi, 0, !!(cl.segCurve[pi-1] && curveSplit));
      cl.segControl.splice(pi, 0, curveSplit ? curveSplit.rightCtrl : null);
      if(cl.segCurve[pi-1] && curveSplit) cl.segControl[pi-1] = curveSplit.leftCtrl;
      // pi itself shifted up by one; leave selection on the newly inserted point
    }
  }
  function deleteCutlinePoint(cl, pi){
    const n = cl.points.length;
    if(n<=2) return; // use "Delete this cut line" to remove the whole line instead
    if(pi===0){
      cl.points = cl.points.slice(1);
      cl.segCurve = cl.segCurve.slice(1);
      cl.segControl = cl.segControl.slice(1);
    } else if(pi===n-1){
      cl.points = cl.points.slice(0, n-1);
      cl.segCurve = cl.segCurve.slice(0, n-2);
      cl.segControl = cl.segControl.slice(0, n-2);
    } else {
      // an interior point's two adjacent segments merge into one straight segment, same
      // straight-line fallback the main shape uses when it can't preserve a curve through a
      // point that's being removed.
      cl.points.splice(pi,1);
      cl.segCurve = cl.segCurve.slice(0,pi-1).concat([false]).concat(cl.segCurve.slice(pi+1));
      cl.segControl = cl.segControl.slice(0,pi-1).concat([null]).concat(cl.segControl.slice(pi+1));
    }
    state.selectedCutlinePointIndex = null;
  }
  function mergePointSeamAmounts(before, after){
    if(before != null && Math.abs(before) > 0.5) return before;
    if(after != null && Math.abs(after) > 0.5) return after;
    return null;
  }
  function deletePointAt(shape, index){
    if(shape.points.length<=2){ state.shapes = state.shapes.filter(s=>s.id!==shape.id); state.selectedShapeId=null; state.selectedPointIndex=null; return; }
    const n = shape.points.length;
    const rot = (arr, offset)=> arr.slice(offset).concat(arr.slice(0, offset));

    if(shape.closed){
      // Rotate every array so the deleted point lands at the very end, merge its two adjacent
      // edges into one new straight edge, then drop the trailing point/edge. This keeps every
      // other edge's curve/control/seam data attached to the correct pair of points.
      const off = (index+1)%n;
      const rp = rot(shape.points, off), rpg = rot(shape.pointGrades, off);
      ensureGradePointExcluded(shape);
      const rpgx = rot(shape.pointGradeExcluded, off);
      ensurePointGradeSamples(shape);
      const rpgs = rot(shape.pointGradeSamples, off);
      ensurePointGradeBridge(shape);
      const rpgb = rot(shape.pointGradeBridge, off);
      const rcs = shape.cornerStyles ? rot(shape.cornerStyles, off) : null;
      const rsc = rot(shape.segCurve, off), rsco = rot(shape.segControl, off), res = rot(shape.edgeSeam, off);
      const mergedSeam = mergePointSeamAmounts(res[n-2], res[n-1]);
      shape.points = rp.slice(0, n-1);
      shape.pointGrades = rpg.slice(0, n-1);
      shape.pointGradeExcluded = rpgx.slice(0, n-1);
      shape.pointGradeSamples = rpgs.slice(0, n-1);
      shape.pointGradeBridge = rpgb.slice(0, n-1);
      if(rcs) shape.cornerStyles = rcs.slice(0, n-1);
      shape.segCurve = rsc.slice(0, n-2).concat([false]);
      shape.segControl = rsco.slice(0, n-2).concat([null]);
      shape.edgeSeam = res.slice(0, n-2).concat([mergedSeam]);
    } else if(index===0){
      shape.points = shape.points.slice(1);
      shape.pointGrades = shape.pointGrades.slice(1);
      ensureGradePointExcluded(shape);
      shape.pointGradeExcluded = shape.pointGradeExcluded.slice(1);
      ensurePointGradeSamples(shape);
      shape.pointGradeSamples = shape.pointGradeSamples.slice(1);
      ensurePointGradeBridge(shape);
      shape.pointGradeBridge = shape.pointGradeBridge.slice(1);
      if(shape.cornerStyles) shape.cornerStyles = shape.cornerStyles.slice(1);
      shape.segCurve = shape.segCurve.slice(1);
      shape.segControl = shape.segControl.slice(1);
      shape.edgeSeam = shape.edgeSeam.slice(1);
    } else if(index===n-1){
      shape.points = shape.points.slice(0, n-1);
      shape.pointGrades = shape.pointGrades.slice(0, n-1);
      ensureGradePointExcluded(shape);
      shape.pointGradeExcluded = shape.pointGradeExcluded.slice(0, n-1);
      ensurePointGradeSamples(shape);
      shape.pointGradeSamples = shape.pointGradeSamples.slice(0, n-1);
      ensurePointGradeBridge(shape);
      shape.pointGradeBridge = shape.pointGradeBridge.slice(0, n-1);
      if(shape.cornerStyles) shape.cornerStyles = shape.cornerStyles.slice(0, n-1);
      shape.segCurve = shape.segCurve.slice(0, n-2);
      shape.segControl = shape.segControl.slice(0, n-2);
      shape.edgeSeam = shape.edgeSeam.slice(0, n-2);
    } else {
      shape.points.splice(index,1);
      shape.pointGrades.splice(index,1);
      ensureGradePointExcluded(shape);
      shape.pointGradeExcluded.splice(index,1);
      ensurePointGradeSamples(shape);
      shape.pointGradeSamples.splice(index,1);
      ensurePointGradeBridge(shape);
      shape.pointGradeBridge.splice(index,1);
      if(shape.cornerStyles) shape.cornerStyles.splice(index,1);
      const mergedSeam = mergePointSeamAmounts(shape.edgeSeam[index-1], shape.edgeSeam[index]);
      shape.segCurve = shape.segCurve.slice(0,index-1).concat([false]).concat(shape.segCurve.slice(index+1));
      shape.segControl = shape.segControl.slice(0,index-1).concat([null]).concat(shape.segControl.slice(index+1));
      shape.edgeSeam = shape.edgeSeam.slice(0,index-1).concat([mergedSeam]).concat(shape.edgeSeam.slice(index+1));
    }
    state.selectedPointIndex = null;
  }
  function filletCorner(shape, idx, radiusCm){
    const n = shape.points.length;
    const prevIdx = shape.closed ? (idx-1+n)%n : idx-1;
    const nextIdx = shape.closed ? (idx+1)%n : idx+1;
    if(prevIdx<0 || nextIdx>=n || prevIdx===nextIdx) return false;
    const P = {...shape.points[idx]}, prevP = shape.points[prevIdx], nextP = shape.points[nextIdx];
    const d1 = dist(P,prevP), d2 = dist(P,nextP);
    let len = cmToPx(radiusCm);
    len = Math.min(len, d1*0.45, d2*0.45);
    if(len<1) return false;
    const t1 = {x:P.x+(prevP.x-P.x)/d1*len, y:P.y+(prevP.y-P.y)/d1*len};
    const t2 = {x:P.x+(nextP.x-P.x)/d2*len, y:P.y+(nextP.y-P.y)/d2*len};
    shape.points.splice(idx, 1, t1, t2);
    shape.segCurve.splice(idx, 0, true);
    shape.segControl.splice(idx, 0, P);
    shape.edgeSeam.splice(idx, 0, null);
    shape.pointGrades.splice(idx, 1, emptyPointGrade(), emptyPointGrade());
    if(shape.cornerStyles) shape.cornerStyles.splice(idx, 1, 'miter', 'miter');
    return true;
  }

  function pathDirection(shape, idx){
    const n = shape.points.length;
    const cur = shape.points[idx];
    const prev = shape.closed ? shape.points[(idx-1+n)%n] : (idx>0 ? shape.points[idx-1] : null);
    const next = shape.closed ? shape.points[(idx+1)%n] : (idx<n-1 ? shape.points[idx+1] : null);
    let dx=0, dy=1;
    if(next){ dx = next.x-cur.x; dy = next.y-cur.y; }
    else if(prev){ dx = cur.x-prev.x; dy = cur.y-prev.y; }
    const len = Math.hypot(dx,dy) || 1;
    return {x: dx/len, y: dy/len};
  }
  function pathDirectionRef(shape, idx, ref){
    const n = shape.points.length;
    const cur = shape.points[idx];
    const prev = shape.closed ? shape.points[(idx-1+n)%n] : (idx>0 ? shape.points[idx-1] : null);
    const next = shape.closed ? shape.points[(idx+1)%n] : (idx<n-1 ? shape.points[idx+1] : null);
    const target = ref==='prev' ? (prev||next) : (next||prev);
    if(!target) return {x:0,y:1};
    const dx=target.x-cur.x, dy=target.y-cur.y;
    const len = Math.hypot(dx,dy) || 1;
    return {x:dx/len, y:dy/len};
  }

  function lerpPt(p,q,t){ return {x:p.x+(q.x-p.x)*t, y:p.y+(q.y-p.y)*t}; }

  // Splits a curved edge (quadratic or cubic) at parameter t using De Casteljau's algorithm.
  // Returns the point on the curve at t, plus the control point(s) for the two resulting sub-curves —
  // together they retrace the original curve exactly, so inserting a point this way never changes the outline.
  function deCasteljauSplit(a, ctrl, b, t){
    if(Array.isArray(ctrl)){
      const p0=a, p1=ctrl[0], p2=ctrl[1], p3=b;
      const q0=lerpPt(p0,p1,t), q1=lerpPt(p1,p2,t), q2=lerpPt(p2,p3,t);
      const r0=lerpPt(q0,q1,t), r1=lerpPt(q1,q2,t);
      const s=lerpPt(r0,r1,t);
      return {point:s, leftCtrl:[q0,r0], rightCtrl:[r1,q2], t};
    } else {
      const p0=a, p1=ctrl, p2=b;
      const q0=lerpPt(p0,p1,t), q1=lerpPt(p1,p2,t);
      const r=lerpPt(q0,q1,t);
      return {point:r, leftCtrl:q0, rightCtrl:q1, t};
    }
  }

  /** Exact sub-curve on [t0,t1] with controls so the trace follows the source edge. */
  function traceBezierSubspan(a, ctrl, b, t0, t1){
    if(t0 > t1){ const tmp=t0; t0=t1; t1=tmp; }
    if(t1 - t0 < 1e-9) return null;
    let start = a, end = b, c = ctrl;
    let u0 = t0, u1 = t1;
    if(u0 > 1e-9){
      const s0 = deCasteljauSplit(start, c, end, u0);
      start = s0.point;
      c = Array.isArray(c) ? [s0.rightCtrl[0], s0.rightCtrl[1]] : s0.rightCtrl;
      u1 = (u1 - u0) / (1 - u0);
      u0 = 0;
    }
    if(u1 < 1 - 1e-9){
      const s1 = deCasteljauSplit(start, c, end, u1);
      end = s1.point;
      c = Array.isArray(c) ? [s1.leftCtrl[0], s1.leftCtrl[1]] : s1.leftCtrl;
    }
    return {p0:start, p1:end, ctrl:c};
  }

  // Finds the curve parameter t whose arc-length distance from one end matches distPx, by sampling
  // the curve. fromEnd=false measures forward from a (t=0); fromEnd=true measures backward from b (t=1).
  function curveParamForDistance(a, ctrl, b, distPx, fromEnd){
    const SAMPLES = 64;
    const pts = [a];
    for(let i=1;i<=SAMPLES;i++){
      const t = i/SAMPLES;
      pts.push(deCasteljauSplit(a,ctrl,b,t).point);
    }
    const order = fromEnd ? pts.slice().reverse() : pts;
    let acc = 0;
    for(let i=1;i<order.length;i++){
      const seg = dist(order[i-1], order[i]);
      if(acc+seg >= distPx){
        const local = seg>0 ? (distPx-acc)/seg : 0;
        const idx = i-1+local;
        const tRaw = idx/SAMPLES;
        return fromEnd ? 1-tRaw : tRaw;
      }
      acc += seg;
    }
    return fromEnd ? 0 : 1; // distance overshoots the whole curve — clamp to the far end
  }

  function snapToGrid1D(v){
    const gridPx = cmToPx(0.5);
    return Math.round(v/gridPx)*gridPx;
  }
  function snapToGrid(p){
    // snaps to nearest 0.5 of the current display unit
    return {x: snapToGrid1D(p.x), y: snapToGrid1D(p.y)};
  }
  const GUIDE_SNAP = 10; // px — how close a point has to get to a guide line before it sticks
  // Pulls a point onto the nearest vertical guide (x) and nearest horizontal guide (y) independently,
  // if either is within GUIDE_SNAP px. Records which guides caught it in state.activeSnapGuideIds so
  // the caught guide(s) can be highlighted on canvas.
  function snapToGuides(p){
    let x=p.x, y=p.y, bestV=GUIDE_SNAP, bestH=GUIDE_SNAP, vId=null, hId=null;
    state.guides.forEach(g=>{
      if(g.type==='v'){ const d=Math.abs(p.x-g.pos); if(d<bestV){ bestV=d; x=g.pos; vId=g.id; } }
      else { const d=Math.abs(p.y-g.pos); if(d<bestH){ bestH=d; y=g.pos; hId=g.id; } }
    });
    state.activeSnapGuideIds = [vId,hId].filter(id=>id!==null);
    return {x,y};
  }
  function angleSnapPoint(shape, idx, p){
    const n = shape.points.length;
    const refIdx = shape.closed ? (idx-1+n)%n : (idx>0 ? idx-1 : (idx<n-1 ? idx+1 : null));
    if(refIdx===null || refIdx===idx) return p;
    const ref = shape.points[refIdx];
    const dx=p.x-ref.x, dy=p.y-ref.y;
    const d = Math.hypot(dx,dy);
    if(d<1) return p;
    const step = Math.PI/12; // 15 degree increments
    const ang = Math.round(Math.atan2(dy,dx)/step)*step;
    return {x: ref.x+Math.cos(ang)*d, y: ref.y+Math.sin(ang)*d};
  }

  function rigidAlignTransform(srcA, srcB, dstA, dstB){
    const srcVec = {x:srcB.x-srcA.x, y:srcB.y-srcA.y};
    const dstVec = {x:dstB.x-dstA.x, y:dstB.y-dstA.y};
    const srcLen = Math.hypot(srcVec.x,srcVec.y)||1;
    const dstLen = Math.hypot(dstVec.x,dstVec.y)||1;
    const scale = dstLen/srcLen;
    const rot = Math.atan2(dstVec.y,dstVec.x) - Math.atan2(srcVec.y,srcVec.x);
    const cos=Math.cos(rot), sin=Math.sin(rot);
    return (p)=>{
      const dx=(p.x-srcA.x)*scale, dy=(p.y-srcA.y)*scale;
      return {x: dstA.x + dx*cos - dy*sin, y: dstA.y + dx*sin + dy*cos};
    };
  }
  /** Rotate + translate only — keeps each piece’s true size when join edges differ in length. */
  function rigidAlignTransformNoScale(srcA, srcB, dstA, dstB){
    const srcVec = {x:srcB.x-srcA.x, y:srcB.y-srcA.y};
    const dstVec = {x:dstB.x-dstA.x, y:dstB.y-dstA.y};
    const rot = Math.atan2(dstVec.y,dstVec.x) - Math.atan2(srcVec.y,srcVec.x);
    const cos=Math.cos(rot), sin=Math.sin(rot);
    return (p)=>{
      const dx = p.x - srcA.x, dy = p.y - srcA.y;
      const rx = dx*cos - dy*sin, ry = dx*sin + dy*cos;
      return {x: dstA.x + rx, y: dstA.y + ry};
    };
  }
  function pickMergeAlignTransform(Pb1, Pb2, Pa1, Pa2){
    const lenA = Math.hypot(Pa2.x - Pa1.x, Pa2.y - Pa1.y);
    const lenB = Math.hypot(Pb2.x - Pb1.x, Pb2.y - Pb1.y);
    if(Math.abs(lenA - lenB) <= cmToPxAbs(0.08)) return rigidAlignTransform(Pb1, Pb2, Pa1, Pa2);
    return rigidAlignTransformNoScale(Pb1, Pb2, Pa1, Pa2);
  }
  function polygonCentroid(pts){
    if(!pts.length) return {x:0,y:0};
    let x=0,y=0;
    for(const p of pts){ x+=p.x; y+=p.y; }
    return {x:x/pts.length, y:y/pts.length};
  }
  function lineSide(P, A, B){
    return (B.x-A.x)*(P.y-A.y) - (B.y-A.y)*(P.x-A.x);
  }
  function reflectAcrossLinePoint(p, A, B){
    const dx=B.x-A.x, dy=B.y-A.y;
    const len2=dx*dx+dy*dy||1;
    const t=((p.x-A.x)*dx+(p.y-A.y)*dy)/len2;
    const qx=A.x+t*dx, qy=A.y+t*dy;
    return {x:2*qx-p.x, y:2*qy-p.y};
  }
  /** True when 1st→2nd click runs opposite ways along each piece’s shared edge (criss-cross / flip merge). */
  function mergeEdgeClickOpposite(A, a0, a1, B, b0, b1){
    const nA=A.points.length, nB=B.points.length;
    const adjA = (a0+1)%nA===a1;
    const adjB = (b0+1)%nB===b1;
    if(adjA && adjB) return adjA !== adjB;
    if(adjA !== adjB) return true;
    const Pa1 = A.points[a0], Pa2 = A.points[a1];
    const same = dist(Pa1, B.points[b0]) + dist(Pa2, B.points[b1]);
    const cross = dist(Pa1, B.points[b1]) + dist(Pa2, B.points[b0]);
    return cross + cmToPxAbs(0.04) < same;
  }
  /** After rigid edge match, mirror B across the seam if its body would overlap A instead of sitting beside it. */
  function mergeAlignWithOutwardPlacement(baseAlign, Pa1, Pa2, Apts, Bpts){
    let alignPt = baseAlign;
    const cA = polygonCentroid(Apts);
    const cB = polygonCentroid(Bpts.map(alignPt));
    if(lineSide(cA, Pa1, Pa2) * lineSide(cB, Pa1, Pa2) > 0){
      const prev = alignPt;
      alignPt = (p)=> reflectAcrossLinePoint(prev(p), Pa1, Pa2);
    }
    return alignPt;
  }
  /** When join edges differ in length: first corners coincide; walk the rest of A’s edge to its 2nd corner, then B. */
  function buildUnmatchedMergePoints(pathA_pts, pathB_pts, Pa1, Pa2, T_b1){
    const out = pathA_pts.slice();
    const eps = cmToPxAbs(0.05);
    if(dist(T_b1, Pa1) > eps) out.push({x:T_b1.x, y:T_b1.y});
    if(dist(Pa2, T_b1) > eps && dist(Pa2, Pa1) > eps) out.push({x:Pa2.x, y:Pa2.y});
    return out.concat(pathB_pts.slice(1, pathB_pts.length - 1));
  }
  function rigidAlign(points, srcA, srcB, dstA, dstB){
    return points.map(rigidAlignTransform(srcA, srcB, dstA, dstB));
  }
  function adjacentEdgeIndex(shape, i1, i2){
    const n = shape.points.length;
    if((i1+1)%n===i2) return i1;
    if((i2+1)%n===i1) return i2;
    return null;
  }
  /** Long boundary walk between two vertices (picks longer arc when not on a shared seam edge). */
  function longBoundaryPathIndices(shape, fromIdx, toIdx){
    const n = shape.points.length;
    const fwd = []; let k = fromIdx;
    for(let i=0;i<=n;i++){ fwd.push(k); if(k===toIdx) break; k=(k+1)%n; }
    const bwd = []; k = fromIdx;
    for(let i=0;i<=n;i++){ bwd.push(k); if(k===toIdx) break; k=(k-1+n)%n; }
    return fwd.length > bwd.length ? fwd : bwd;
  }
  function mergeSeamPicksValid(shape, c0, c1){
    if(adjacentEdgeIndex(shape, c0, c1) !== null) return true;
    const eps = cmToPxAbs(0.15);
    const P1 = shape.points[c0], P2 = shape.points[c1];
    const short = shortBoundaryPathIndices(shape, c0, c1);
    if(short.length < 2) return false;
    return short.every(i=> distPointToSegment(shape.points[i], P1, P2) <= eps);
  }
  /** Expand picks to the full collinear seam run (top/bottom of a multi-node shared edge). */
  function mergeResolvedSeamCorners(shape, c0, c1){
    if(!shape || c0 == null || c1 == null) return null;
    const Pc0 = shape.points[c0], Pc1 = shape.points[c1];
    if(adjacentEdgeIndex(shape, c0, c1) !== null) return {c0, c1, P1: Pc0, P2: Pc1};
    const eps = cmToPxAbs(0.15);
    const short = shortBoundaryPathIndices(shape, c0, c1);
    if(short.length < 2 || !short.every(i=> distPointToSegment(shape.points[i], Pc0, Pc1) <= eps)) return null;
    const i0 = short[0], i1 = short[short.length - 1];
    return {c0: i0, c1: i1, P1: shape.points[i0], P2: shape.points[i1]};
  }
  function mergeBoundaryVerticesOffSeam(shape, indices, P1, P2, eps){
    eps = eps != null ? eps : cmToPxAbs(0.12);
    if(!indices || !indices.length) return 0;
    return indices.filter(i=> distPointToSegment(shape.points[i], P1, P2) > eps).length;
  }
  /** True when a boundary walk is only the shared join seam (Combine must skip it). */
  function mergePathIsMostlySeam(shape, indices, P1, P2){
    if(!indices || indices.length < 3) return true;
    return mergeBoundaryVerticesOffSeam(shape, indices, P1, P2) < 2;
  }
  function mergePickOuterBoundaryIndices(shape, startIdx, endIdx, P1, P2){
    const n = shape.points.length;
    const fwd = []; let k = startIdx;
    for(let i=0;i<=n+1;i++){ fwd.push(k); if(k===endIdx) break; k=(k+1)%n; }
    const bwd = []; k = startIdx;
    for(let i=0;i<=n+1;i++){ bwd.push(k); if(k===endIdx) break; k=(k-1+n)%n; }
    const offFwd = mergeBoundaryVerticesOffSeam(shape, fwd, P1, P2);
    const offBwd = mergeBoundaryVerticesOffSeam(shape, bwd, P1, P2);
    if(offFwd !== offBwd) return offFwd > offBwd ? fwd : bwd;
    return mergeOuterBoundaryIndices(shape, startIdx, endIdx);
  }
  /** Outer boundary walk that drops the whole shared seam (single edge or multi-vertex line). */
  function mergeCombineBoundaryPath(shape, c0, c1, P1, P2){
    const short = shortBoundaryPathIndices(shape, c0, c1);
    const long = longBoundaryPathIndices(shape, c0, c1);
    const dShort = mergePathMaxDistFromSeam(shape, short, P1, P2);
    const dLong = mergePathMaxDistFromSeam(shape, long, P1, P2);
    const tie = cmToPxAbs(0.05);
    if(dLong > dShort + tie) return long;
    if(dShort > dLong + tie) return short;
    const shortOff = mergeBoundaryVerticesOffSeam(shape, short, P1, P2);
    const longOff = mergeBoundaryVerticesOffSeam(shape, long, P1, P2);
    if(longOff > shortOff) return long;
    if(shortOff > longOff) return short;
    return mergePickOuterBoundaryIndices(shape, c0, c1, P1, P2);
  }
  /** Merge combine: walk startIdx → endIdx on the outer boundary only — never the short picked seam edge. */
  function mergeOuterBoundaryIndices(shape, startIdx, endIdx){
    const n = shape.points.length;
    const fwd = []; let k = startIdx;
    for(let i=0;i<=n+1;i++){ fwd.push(k); if(k===endIdx) break; k=(k+1)%n; }
    const bwd = []; k = startIdx;
    for(let i=0;i<=n+1;i++){ bwd.push(k); if(k===endIdx) break; k=(k-1+n)%n; }
    if(adjacentEdgeIndex(shape, startIdx, endIdx) !== null) return fwd.length > bwd.length ? fwd : bwd;
    if((startIdx+1)%n===endIdx) return bwd;
    if((endIdx+1)%n===startIdx) return fwd;
    if((startIdx-1+n)%n===endIdx) return fwd;
    if((endIdx-1+n)%n===startIdx) return bwd;
    return fwd.length >= bwd.length ? fwd : bwd;
  }
  /** Shorter of the two boundary walks between two vertices (for full-pattern bridge arcs). */
  function shortBoundaryPathIndices(shape, fromIdx, toIdx){
    const n = shape.points.length;
    const fwd = []; let k = fromIdx;
    for(let i=0;i<=n;i++){ fwd.push(k); if(k===toIdx) break; k=(k+1)%n; }
    const bwd = []; k = fromIdx;
    for(let i=0;i<=n;i++){ bwd.push(k); if(k===toIdx) break; k=(k-1+n)%n; }
    return fwd.length <= bwd.length ? fwd : bwd;
  }
  function cloneSegControl(c){
    if(!c) return null;
    return Array.isArray(c) ? [{...c[0]},{...c[1]}] : {...c};
  }
  function extractMergePathData(shape, indices, pointMap){
    pointMap = pointMap || (p=>({...p}));
    const vtx = indices.map(i=> pointMap(shape.points[i]));
    const n = indices.length;
    const segCurve = [], segControl = [], edgeSeam = [];
    const pointGrades = indices.map(i=> shape.pointGrades[i].map(g=>({...g})));
    const cornerStyles = indices.map(i=> shape.cornerStyles[i]);
    const nn = shape.points.length;
    for(let j=0;j<n-1;j++){
      const iv = indices[j], ik = indices[j+1];
      let ei = null, backward = false;
      if((iv+1)%nn === ik){ ei = iv; backward = false; }
      else if((ik+1)%nn === iv){ ei = ik; backward = true; }
      if(ei===null){
        const span = mergePieceEdgeMeta(shape, iv, ik, pointMap);
        segCurve.push(!!span.curve);
        segControl.push(span.control);
        edgeSeam.push(span.seam);
        continue;
      }
      segCurve.push(!!shape.segCurve[ei]);
      const c = shape.segControl[ei];
      if(!c) segControl.push(null);
      else if(Array.isArray(c)){
        const h0 = pointMap(c[0]), h1 = pointMap(c[1]);
        segControl.push(backward ? [h1, h0] : [h0, h1]);
      } else if(backward && shape.segCurve[ei]){
        const pa = pointMap(shape.points[iv]), pb = pointMap(shape.points[ik]);
        segCurve[segCurve.length - 1] = true;
        segControl.push(straightCubicControls(pa, pb));
      } else segControl.push(c ? pointMap(c) : null);
      edgeSeam.push(shape.edgeSeam[ei]);
    }
    return {points:vtx, segCurve, segControl, edgeSeam, pointGrades, cornerStyles};
  }
  function stripInternalLinesOnSeam(shape, P1, P2){
    if(!shape || !P1 || !P2) return;
    const eps = cmToPxAbs(0.12);
    shape.internalLines = (shape.internalLines||[]).filter(line=>{
      if(!line.points || line.points.length < 2) return true;
      return !line.points.every(p=> distPointToSegment(p, P1, P2) <= eps);
    });
  }
  /** Drop picked-seam middle nodes after Combine — not outer corners that sit near the join line. */
  function mergePruneSharedSeamInteriorVertices(shape, P1, P2, seamInteriorPts){
    if(!shape || !shape.closed || shape.points.length < 4 || !P1 || !P2) return;
    const killEps = cmToPxAbs(0.05);
    const shouldDrop = p=>{
      if(seamInteriorPts && seamInteriorPts.length){
        return seamInteriorPts.some(k=> dist(k, p) <= killEps);
      }
      return mergePointOnSharedSeamInterior(p, P1, P2);
    };
    let guard = 0;
    while(guard++ < shape.points.length + 2 && shape.points.length > 3){
      let idx = -1;
      for(let i=0; i<shape.points.length; i++){
        if(shouldDrop(shape.points[i])){ idx = i; break; }
      }
      if(idx < 0) break;
      deletePointAt(shape, idx);
    }
  }
  function mergeClearEdgeSeamOnSharedSegment(shape, P1, P2){
    if(!shape || !P1 || !P2) return;
    const sc = segCount(shape);
    const seamEps = cmToPxAbs(0.11);
    const endEps = cmToPxAbs(0.08);
    for(let i=0; i<sc; i++){
      const [a,b] = edgeEndpoints(shape, i);
      const onSeam = distPointToSegment(a, P1, P2) <= seamEps && distPointToSegment(b, P1, P2) <= seamEps;
      if(!onSeam) continue;
      const atEndA = dist(a, P1) <= endEps || dist(a, P2) <= endEps;
      const atEndB = dist(b, P1) <= endEps || dist(b, P2) <= endEps;
      if(atEndA && atEndB) continue;
      shape.edgeSeam[i] = null;
    }
    clearFullPatternSeamCache(shape);
  }
  function mergeFinishCombinedOutline(shape, P1, P2, seamInteriorPts, keepPickedSeamMids){
    if(!shape) return;
    if(!keepPickedSeamMids) mergePruneSharedSeamInteriorVertices(shape, P1, P2, seamInteriorPts);
    mergeClearEdgeSeamOnSharedSegment(shape, P1, P2);
    const eps = cmToPxAbs(0.035);
    dedupeClosedMergeRing(shape.points, shape.segCurve, shape.segControl, shape.edgeSeam,
      shape.pointGrades, shape.cornerStyles, eps);
    invalidatePointGradeBridge(shape);
    clearFullPatternSeamCache(shape);
  }
  /** Closed ring only: drop a duplicate last vertex equal to the first — do not merge other points. */
  function closeMergeRingOnly(pts, segCurve, segControl, edgeSeam, pointGrades, cornerStyles, eps){
    eps = eps != null ? eps : cmToPxAbs(0.02);
    if(pts.length > 2 && dist(pts[0], pts[pts.length-1]) <= eps){
      pts.pop();
      if(pointGrades.length) pointGrades.pop();
      if(cornerStyles.length) cornerStyles.pop();
      if(segCurve.length > pts.length) segCurve.pop();
      if(segControl.length > pts.length) segControl.pop();
      if(edgeSeam.length > pts.length) edgeSeam.pop();
    }
    const n = pts.length;
    while(segCurve.length < n) pushMergeStraightEdge({segCurve, segControl, edgeSeam});
    if(segCurve.length > n){
      segCurve.length = n;
      segControl.length = n;
      edgeSeam.length = n;
    }
  }
  function signedArea(pts){
    let a=0, n=pts.length;
    for(let i=0;i<n;i++){ const p=pts[i], q=pts[(i+1)%n]; a += p.x*q.y - q.x*p.y; }
    return a/2;
  }
  /** Removes consecutive duplicate vertices on a closed outline (merge / mirror combine). */
  function dedupeClosedRingVertices(pts, eps){
    if(!pts || !pts.length) return pts;
    const out = [{x:pts[0].x, y:pts[0].y}];
    for(let i=1;i<pts.length;i++){
      if(dist(pts[i], out[out.length-1]) > eps) out.push({x:pts[i].x, y:pts[i].y});
    }
    if(out.length>2 && dist(out[0], out[out.length-1]) <= eps) out.pop();
    return out.length >= 3 ? out : pts;
  }
  // Returns a reversed-winding copy of a shape's point/edge/vertex data (points, segCurve, segControl,
  // edgeSeam, pointGrades, cornerStyles), correctly remapping edge-indexed arrays to the new order.
  // Needed because reflecting a piece (e.g. a mirrored copy) flips its winding direction, and merging
  // two pieces only closes up properly when both have the same winding sense.
  function reversedShapeData(shape){
    const n = shape.points.length;
    const points = shape.points.slice().reverse();
    const remapEdge = (arr)=>{
      const out = new Array(n);
      for(let j=0;j<n-1;j++) out[j] = arr[n-2-j];
      out[n-1] = arr[n-1];
      return out;
    };
    const segCurve = remapEdge(shape.segCurve);
    const segControl = remapEdge(shape.segControl).map(c=> Array.isArray(c) ? [c[1],c[0]] : c);
    const edgeSeam = remapEdge(shape.edgeSeam);
    const pointGrades = shape.pointGrades.slice().reverse();
    const cornerStyles = shape.cornerStyles.slice().reverse();
    return {points, segCurve, segControl, edgeSeam, pointGrades, cornerStyles};
  }
  function flipSelectedPiece(axis){
    const shape = shapeById(state.selectedShapeId);
    if(!shape){
      alert('Select a piece first, then click Flip Horizontal or Flip Vertical.');
      return false;
    }
    flipShapeAxis(shape, axis==='v' ? 'v' : 'h');
    return true;
  }
  function flipShapeAxis(shape, axis){
    if(!shape) return;
    const bb = getBBox(shape.points);
    const fx = p => axis==='h' ? {x: 2*(bb.x+bb.w/2)-p.x, y:p.y} : {x:p.x, y: 2*(bb.y+bb.h/2)-p.y};
    shape.points = shape.points.map(fx);
    shape.grainline = shape.grainline ? {a: fx(shape.grainline.a), b: fx(shape.grainline.b)} : null;
    shape.segControl = shape.segControl.map(c=>{
      if(!c) return null;
      return Array.isArray(c) ? [fx(c[0]),fx(c[1])] : fx(c);
    });
    if(shape.internalLines) shape.internalLines.forEach(l=>{
      l.points = l.points.map(fx);
      if(l.segControl) l.segControl = l.segControl.map(c=>{
        if(!c) return null;
        return Array.isArray(c) ? [fx(c[0]),fx(c[1])] : fx(c);
      });
    });
    (shape.buttonPoints||[]).forEach(bp=>{
      const p = fx({x:bp.x, y:bp.y});
      bp.x = p.x;
      bp.y = p.y;
    });
    const n = shape.points.length, sc = segCount(shape);
    const oldSegCurve=shape.segCurve, oldSegControl=shape.segControl, oldEdgeSeam=shape.edgeSeam, oldPointGrades=shape.pointGrades;
    shape.points.reverse();
    shape.pointGrades = oldPointGrades.slice().reverse();
    if(shape.cornerStyles) shape.cornerStyles = shape.cornerStyles.slice().reverse();
    if(shape.closed){
      const remap = (arr)=>{ const out=new Array(sc); for(let k=0;k<sc;k++) out[k]=arr[((n-2-k)%n+n)%n]; return out; };
      shape.segCurve = remap(oldSegCurve);
      shape.segControl = remap(oldSegControl).map(c=> Array.isArray(c) ? [c[1],c[0]] : c);
      shape.edgeSeam = remap(oldEdgeSeam);
    } else {
      shape.segCurve = oldSegCurve.slice(0,sc).reverse();
      shape.segControl = oldSegControl.slice(0,sc).reverse().map(c=> Array.isArray(c) ? [c[1],c[0]] : c);
      shape.edgeSeam = oldEdgeSeam.slice(0,sc).reverse();
    }
  }
  function duplicateSelectedShape(){
    const shape = shapeById(state.selectedShapeId);
    if(!shape) return;
    const addCloneToMarker = shape.closed && (
      state.tool === 'marker' || state.marker.placements.some(p=>p.shapeId===shape.id)
    );
    const clone = JSON.parse(JSON.stringify(shape));
    clone.id = uid();
    clone.label = shape.label+' copy';
    const offset = cmToPx(2);
    translateShape(clone, offset, offset);
    delete clone.mirrorOf;
    state.shapes.push(clone);
    state.selectedShapeId = clone.id;
    if(addCloneToMarker) addPieceToMarker(clone.id, 1);
    render();
  }
  function clearSelectMultiMarkers(){
    state.selectMultiButtons = [];
    state.selectMultiCutlinePoints = [];
  }
  function clearCanvasSelection(){
    state.selectedShapeId = null;
    state.selectedPointIndex = null;
    state.selectMultiVertices = [];
    clearSelectMultiMarkers();
    state.selectedGuideId = null;
    state.selectedEdge = null;
    state.selectedCorner = null;
    state.selectedCutline = null;
    state.multiSelect = [];
    render();
  }
  function reverseSelectedPieceWinding(){
    const shape = shapeById(state.selectedShapeId);
    if(!shape || !shape.closed) return;
    const rev = reversedShapeData(shape);
    shape.points = rev.points;
    shape.segCurve = rev.segCurve;
    shape.segControl = rev.segControl;
    shape.edgeSeam = rev.edgeSeam;
    shape.pointGrades = rev.pointGrades;
    shape.cornerStyles = rev.cornerStyles;
    render();
  }
  function modifyRibbonStub(label){
    const el = document.getElementById('statSel');
    if(el) el.textContent = label+' (coming soon)';
  }

  function edgeEndpoints(shape, idx){
    const n=shape.points.length;
    return [shape.points[idx], shape.points[(idx+1)%n]];
  }
  function defaultControl(a,b){
    const mx=(a.x+b.x)/2, my=(a.y+b.y)/2;
    const dx=b.x-a.x, dy=b.y-a.y; const len=Math.hypot(dx,dy)||1;
    const nx=-dy/len, ny=dx/len;
    const bow = len*0.22;
    return {x:mx+nx*bow, y:my+ny*bow};
  }
  /** Quadratic control on the chord — curve stays visually straight until the handle is moved. */
  function straightQuadraticControl(a,b){
    return {x:(a.x+b.x)/2, y:(a.y+b.y)/2};
  }
  /** Cubic handles at 1/3 and 2/3 along the edge — straight line until the user drags handles. */
  function straightCubicControls(a,b){
    return [
      {x:a.x+(b.x-a.x)/3, y:a.y+(b.y-a.y)/3},
      {x:a.x+2*(b.x-a.x)/3, y:a.y+2*(b.y-a.y)/3}
    ];
  }
  function ensureEdgeCubicControl(shape, edgeIdx){
    const [ea,eb] = edgeEndpoints(shape, edgeIdx);
    let ctrl = shape.segControl[edgeIdx];
    if(!Array.isArray(ctrl)){
      const q = (ctrl && typeof ctrl.x==='number') ? ctrl : straightQuadraticControl(ea,eb);
      ctrl = [
        {x: ea.x+2/3*(q.x-ea.x), y: ea.y+2/3*(q.y-ea.y)},
        {x: eb.x+2/3*(q.x-eb.x), y: eb.y+2/3*(q.y-eb.y)}
      ];
      shape.segControl[edgeIdx] = ctrl;
    }
    return ctrl;
  }
  function applyCurveHandleRelativeAngle(shape, edgeIdx, handleIdx, angleDeg){
    const [ea,eb] = edgeEndpoints(shape, edgeIdx);
    const ctrl = ensureEdgeCubicControl(shape, edgeIdx);
    const anchor = handleIdx===0 ? ea : eb;
    const current = ctrl[handleIdx];
    const edgeLen = dist(ea,eb) || 1;
    let distance = dist(anchor, current);
    if(!distance || distance < 0.5) distance = edgeLen/3;
    const baseDeg = curveHandleNearbyEdgeAngleDeg(shape, edgeIdx, handleIdx);
    ctrl[handleIdx] = pointAtAngle(anchor, distance, baseDeg + angleDeg);
  }
  /** UI labels 90°/270° were swapped vs user expectation for perpendicular — map before applying. */
  function curveHandleRelativeAngleFromButton(labelDeg){
    if(labelDeg === 90) return 270;
    if(labelDeg === 270) return 90;
    return labelDeg;
  }
  function applyBothCurveHandleRelativeAngles(shape, edgeIdx, angleDeg){
    const rel = curveHandleRelativeAngleFromButton(angleDeg);
    applyCurveHandleRelativeAngle(shape, edgeIdx, 0, rel);
    applyCurveHandleRelativeAngle(shape, edgeIdx, 1, rel);
  }
  /** Relative angle shown in the panel (matches 0/90/180/270 button labels). */
  function curveHandleRelativeUiAngle(shape, edgeIdx, handleIdx){
    const [ea,eb] = edgeEndpoints(shape, edgeIdx);
    const ctrl = ensureEdgeCubicControl(shape, edgeIdx);
    const anchor = handleIdx===0 ? ea : eb;
    const h = ctrl[handleIdx];
    if(dist(anchor, h) < 0.5) return 0;
    const baseDeg = curveHandleNearbyEdgeAngleDeg(shape, edgeIdx, handleIdx);
    let rel = unitVectorToAngleDeg(h.x - anchor.x, h.y - anchor.y) - baseDeg;
    while(rel < -180) rel += 360;
    while(rel > 180) rel -= 360;
    const r = Math.round(rel * 10) / 10;
    if(Math.abs(r - 270) < 0.05 || Math.abs(r + 90) < 0.05) return 90;
    if(Math.abs(r - 90) < 0.05 || Math.abs(r + 270) < 0.05) return 270;
    return r;
  }
  function applyCurveHandleRelativeUiAngle(shape, edgeIdx, handleIdx, uiAngleDeg){
    applyCurveHandleRelativeAngle(shape, edgeIdx, handleIdx, curveHandleRelativeAngleFromButton(Number(uiAngleDeg) || 0));
  }
  function handleAngleMatchesPreset(uiAngleDeg, presetDeg){
    let a = Number(uiAngleDeg) || 0;
    while(a <= -180) a += 360;
    while(a > 180) a -= 360;
    const presets = {0:[0], 90:[90,-270], 180:[180,-180], 270:[270,-90]};
    const aliases = presets[presetDeg];
    if(!aliases) return false;
    return aliases.some(v=> Math.abs(a - v) < 0.06);
  }
  function cutlineSegmentEndpoints(line, si){
    return [line.points[si], line.points[si+1]];
  }
  function ensureCutlineCubicControl(line, si){
    const [ea, eb] = cutlineSegmentEndpoints(line, si);
    if(!line.segControl) line.segControl = (line.segCurve||[]).map(()=>null);
    let ctrl = line.segControl[si];
    if(!Array.isArray(ctrl)){
      const q = (ctrl && typeof ctrl.x==='number') ? ctrl : straightQuadraticControl(ea, eb);
      ctrl = [
        {x: ea.x+2/3*(q.x-ea.x), y: ea.y+2/3*(q.y-ea.y)},
        {x: eb.x+2/3*(q.x-eb.x), y: eb.y+2/3*(q.y-eb.y)}
      ];
      line.segControl[si] = ctrl;
    }
    return ctrl;
  }
  function curveHandleNearbyCutlineAngleDeg(line, si, handleIdx){
    const pts = line.points;
    const ea = pts[si], eb = pts[si+1];
    let dx = eb.x-ea.x, dy = eb.y-ea.y;
    if(handleIdx===0 && si>0){
      const prev = pts[si-1];
      dx = ea.x-prev.x; dy = ea.y-prev.y;
    } else if(handleIdx===1 && si < pts.length-2){
      const next = pts[si+2];
      dx = next.x-eb.x; dy = next.y-eb.y;
    }
    const len = Math.hypot(dx,dy)||1;
    return unitVectorToAngleDeg(dx/len, dy/len);
  }
  function toggleCutlineSegmentCurve(shape, li, si){
    const line = shape && shape.internalLines && shape.internalLines[li];
    if(!line || si<0 || si>=line.points.length-1) return;
    if(!line.segCurve) line.segCurve = new Array(line.points.length-1).fill(false);
    if(!line.segControl) line.segControl = line.segCurve.map(()=>null);
    const turningOn = !line.segCurve[si];
    line.segCurve[si] = turningOn;
    if(turningOn) line.segControl[si] = straightCubicControls(line.points[si], line.points[si+1]);
    else line.segControl[si] = null;
  }
  function applyCutlineCurveHandleRelativeAngle(shape, li, si, handleIdx, angleDeg){
    const line = shape.internalLines[li];
    const [ea, eb] = cutlineSegmentEndpoints(line, si);
    const ctrl = ensureCutlineCubicControl(line, si);
    const anchor = handleIdx===0 ? ea : eb;
    const current = ctrl[handleIdx];
    const edgeLen = dist(ea, eb) || 1;
    let distance = dist(anchor, current);
    if(!distance || distance < 0.5) distance = edgeLen/3;
    const baseDeg = curveHandleNearbyCutlineAngleDeg(line, si, handleIdx);
    ctrl[handleIdx] = pointAtAngle(anchor, distance, baseDeg + angleDeg);
  }
  function curveCutlineHandleRelativeUiAngle(shape, li, si, handleIdx){
    const line = shape.internalLines[li];
    const [ea, eb] = cutlineSegmentEndpoints(line, si);
    const ctrl = ensureCutlineCubicControl(line, si);
    const anchor = handleIdx===0 ? ea : eb;
    const h = ctrl[handleIdx];
    if(dist(anchor, h) < 0.5) return 0;
    const baseDeg = curveHandleNearbyCutlineAngleDeg(line, si, handleIdx);
    let rel = unitVectorToAngleDeg(h.x - anchor.x, h.y - anchor.y) - baseDeg;
    while(rel < -180) rel += 360;
    while(rel > 180) rel -= 360;
    const r = Math.round(rel * 10) / 10;
    if(Math.abs(r - 270) < 0.05 || Math.abs(r + 90) < 0.05) return 90;
    if(Math.abs(r - 90) < 0.05 || Math.abs(r + 270) < 0.05) return 270;
    return r;
  }
  function applyCutlineCurveHandleRelativeUiAngle(shape, li, si, handleIdx, uiAngleDeg){
    applyCutlineCurveHandleRelativeAngle(shape, li, si, handleIdx, curveHandleRelativeAngleFromButton(Number(uiAngleDeg) || 0));
  }
  function applyBothCutlineCurveHandleRelativeAngles(shape, li, si, angleDeg){
    const rel = curveHandleRelativeAngleFromButton(angleDeg);
    applyCutlineCurveHandleRelativeAngle(shape, li, si, 0, rel);
    applyCutlineCurveHandleRelativeAngle(shape, li, si, 1, rel);
  }
  function cutlineSegmentPathD(cl, si){
    const a = cl.points[si], b = cl.points[si+1];
    if(cl.segCurve && cl.segCurve[si] && cl.segControl && cl.segControl[si]){
      const c = cl.segControl[si];
      if(Array.isArray(c)) return 'M '+a.x+' '+a.y+' C '+c[0].x+' '+c[0].y+' '+c[1].x+' '+c[1].y+' '+b.x+' '+b.y;
    }
    return 'M '+a.x+' '+a.y+' L '+b.x+' '+b.y;
  }
  function cutlineSegmentCurvePanelHTML(shape, li, si){
    const line = shape.internalLines[li];
    const isCurve = !!(line.segCurve && line.segCurve[si]);
    const [ea, eb] = cutlineSegmentEndpoints(line, si);
    const segCm = pxToCm(segmentArcLengthPx(ea, eb, isCurve, line.segControl && line.segControl[si]));
    let html = '<div class="panel-section"><div class="panel-section-head">Cut line segment '+(si+1)+'</div><div class="panel-section-body">'+
      '<div class="edge-stats-card"><div class="edge-stats-row edge-stats-row--primary"><span class="edge-stats-k">Length</span>'+
      '<span class="edge-stats-v">'+formatLengthInDisplayUnit(segCm)+'</span></div></div>'+
      '<p class="edge-stats-note" style="margin:0 0 10px">'+(isCurve?'Curved segment — drag handles on canvas or use fields below.':'Straight segment.')+'</p>'+
      '<button class="btn primary" id="toggleCutlineSegCurve">'+(isCurve?'Convert to straight line':'Convert to curve')+'</button>';
    if(isCurve){
      const ctrl = ensureCutlineCubicControl(line, si);
      const h1a = curveCutlineHandleRelativeUiAngle(shape, li, si, 0);
      const h2a = curveCutlineHandleRelativeUiAngle(shape, li, si, 1);
      const angleBtn = (which, deg, uiAngle)=>{
        const on = handleAngleMatchesPreset(uiAngle, deg);
        return '<button type="button" class="btn handle-angle-btn'+(on?' active':'')+'" data-cutline-handle-which="'+which+'" data-cutline-handle-angle="'+deg+'">'+deg+'°</button>';
      };
      const bothAngleBtn = (deg)=>{
        const on = handleAngleMatchesPreset(h1a, deg) && handleAngleMatchesPreset(h2a, deg);
        return '<button type="button" class="btn'+(on?' active':'')+'" data-cutline-handle-which="both" data-cutline-handle-angle="'+deg+'">Both '+deg+'°</button>';
      };
      html += '<div class="field-row"><div class="field"><label>Handle 1 X</label><input type="number" step="0.1" id="cl-h1x" value="'+pxToCm(ctrl[0].x).toFixed(2)+'"></div>'+
        '<div class="field"><label>Handle 1 Y</label><input type="number" step="0.1" id="cl-h1y" value="'+pxToCm(ctrl[0].y).toFixed(2)+'"></div></div>'+
        '<div class="field-row"><div class="field"><label>Handle 1 angle (°)</label><input type="number" step="0.1" id="cl-h1angle" value="'+h1a.toFixed(1)+'"></div></div>'+
        '<div class="btn-row handle-angle-row">'+angleBtn(0,0,h1a)+angleBtn(0,90,h1a)+angleBtn(0,180,h1a)+angleBtn(0,270,h1a)+'</div>'+
        '<div class="field-row"><div class="field"><label>Handle 2 X</label><input type="number" step="0.1" id="cl-h2x" value="'+pxToCm(ctrl[1].x).toFixed(2)+'"></div>'+
        '<div class="field"><label>Handle 2 Y</label><input type="number" step="0.1" id="cl-h2y" value="'+pxToCm(ctrl[1].y).toFixed(2)+'"></div></div>'+
        '<div class="field-row"><div class="field"><label>Handle 2 angle (°)</label><input type="number" step="0.1" id="cl-h2angle" value="'+h2a.toFixed(1)+'"></div></div>'+
        '<div class="btn-row handle-angle-row">'+angleBtn(1,0,h2a)+angleBtn(1,90,h2a)+angleBtn(1,180,h2a)+angleBtn(1,270,h2a)+'</div>'+
        '<div class="empty-hint">Angles match piece edges: 0° along the adjoining straight, 90° perpendicular. Double-click a segment on canvas to toggle straight/curve.</div>'+
        '<div class="btn-row handle-angle-row" style="margin-bottom:8px">'+bothAngleBtn(0)+bothAngleBtn(90)+bothAngleBtn(180)+bothAngleBtn(270)+'</div>'+
        '<button class="btn primary" id="applyCutlineHandles">Apply coordinates</button>'+
        '<button class="btn" id="applyCutlineHandleAngles">Apply angles</button>'+
        '<button class="btn" id="resetCutlineHandles">Reset handles</button>';
    }
    html += '</div></div>';
    return html;
  }

  function offsetEdge(a,b,distPx){
    const dx=b.x-a.x, dy=b.y-a.y; const len=Math.hypot(dx,dy)||1;
    let nx=dy/len, ny=-dx/len;
    return [{x:a.x+nx*distPx, y:a.y+ny*distPx}, {x:b.x+nx*distPx, y:b.y+ny*distPx}];
  }
  function bezierPoint(a,b,ctrl,t){
    const mt=1-t;
    if(Array.isArray(ctrl)){
      const c1=ctrl[0], c2=ctrl[1];
      return {
        x: mt*mt*mt*a.x + 3*mt*mt*t*c1.x + 3*mt*t*t*c2.x + t*t*t*b.x,
        y: mt*mt*mt*a.y + 3*mt*mt*t*c1.y + 3*mt*t*t*c2.y + t*t*t*b.y
      };
    }
    return { x: mt*mt*a.x + 2*mt*t*ctrl.x + t*t*b.x, y: mt*mt*a.y + 2*mt*t*ctrl.y + t*t*b.y };
  }
  function bezierDerivative(a,b,ctrl,t){
    const mt=1-t;
    if(Array.isArray(ctrl)){
      const c1=ctrl[0], c2=ctrl[1];
      return {
        x: 3*mt*mt*(c1.x-a.x) + 6*mt*t*(c2.x-c1.x) + 3*t*t*(b.x-c2.x),
        y: 3*mt*mt*(c1.y-a.y) + 6*mt*t*(c2.y-c1.y) + 3*t*t*(b.y-c2.y)
      };
    }
    return { x: 2*mt*(ctrl.x-a.x) + 2*t*(b.x-ctrl.x), y: 2*mt*(ctrl.y-a.y) + 2*t*(b.y-ctrl.y) };
  }
  // Offsets a curved edge by sampling it and pushing each sample out along its local normal —
  // so the seam allowance traces the same curve as the piece, instead of a straight chord.
  function offsetCurve(a,b,ctrl,distPx,steps){
    const pts=[];
    for(let k=0;k<=steps;k++){
      const t=k/steps;
      const p = bezierPoint(a,b,ctrl,t);
      const d = bezierDerivative(a,b,ctrl,t);
      const len = Math.hypot(d.x,d.y)||1;
      const nx = d.y/len, ny = -d.x/len;
      pts.push({x:p.x+nx*distPx, y:p.y+ny*distPx});
    }
    return pts;
  }
  // True length along an edge (sampled for curves) rather than the straight chord between its endpoints.
  function edgeArcLengthPx(shape, idx, steps=24){
    const [a,b] = edgeEndpoints(shape, idx);
    if(!shape.segCurve[idx]) return dist(a,b);
    const ctrl = shape.segControl[idx]||defaultControl(a,b);
    let len=0, prev=a;
    for(let k=1;k<=steps;k++){ const p=bezierPoint(a,b,ctrl,k/steps); len+=dist(prev,p); prev=p; }
    return len;
  }
  // Graded outline uses the same control-point shift as the nested grade preview on canvas.
  function gradedEdgeEndpointsAndControl(shape, idx, sizeIndex){
    const pts = gradedOutlinePoints(shape, sizeIndex);
    const n = pts.length;
    const a = pts[idx];
    const b = pts[(idx+1)%n];
    if(!shape.segCurve[idx]) return {a, b, ctrl: null};
    const ctrl0 = shape.segControl[idx];
    const ba = cornerBasePointForDelta(shape, idx);
    const bb = cornerBasePointForDelta(shape, (idx+1)%n);
    if(Array.isArray(ctrl0)){
      return {
        a, b,
        ctrl: [
          {x: ctrl0[0].x+(a.x-ba.x), y: ctrl0[0].y+(a.y-ba.y)},
          {x: ctrl0[1].x+(b.x-bb.x), y: ctrl0[1].y+(b.y-bb.y)},
        ],
      };
    }
    const c = ctrl0 || defaultControl(shape.points[idx], shape.points[(idx+1)%n]);
    return {a, b, ctrl: {x: c.x+(a.x-ba.x), y: c.y+(a.y-ba.y)}};
  }
  /** Curve handles at a grade size — for baking nested preview into real pieces. */
  function gradedBoundarySegControls(shape, sizeIndex){
    const sc = segCount(shape);
    const out = [];
    for(let i=0;i<sc;i++){
      if(!shape.segCurve[i]){ out.push(null); continue; }
      out.push(gradedEdgeEndpointsAndControl(shape, i, sizeIndex).ctrl);
    }
    return out;
  }
  function gradedEdgeArcLengthPx(shape, idx, sizeIndex, steps=24){
    const {a, b, ctrl} = gradedEdgeEndpointsAndControl(shape, idx, sizeIndex);
    if(!shape.segCurve[idx]) return dist(a,b);
    let len=0, prev=a;
    for(let k=1;k<=steps;k++){ const p=bezierPoint(a,b,ctrl,k/steps); len+=dist(prev,p); prev=p; }
    return len;
  }
  function segmentArcLengthPx(a, b, isCurve, ctrl, steps=24){
    if(!isCurve) return dist(a,b);
    const c = ctrl || defaultControl(a,b);
    let len=0, prev=a;
    for(let k=1;k<=steps;k++){ const p=bezierPoint(a,b,c,k/steps); len+=dist(prev,p); prev=p; }
    return len;
  }
  function cutlinePolylineLengthPx(cline){
    if(!cline || cline.points.length<2) return 0;
    let total=0;
    for(let si=0; si<cline.points.length-1; si++){
      const a=cline.points[si], b=cline.points[si+1];
      const curved=!!(cline.segCurve && cline.segCurve[si]);
      const ctrl = cline.segControl && cline.segControl[si];
      total+=segmentArcLengthPx(a,b,curved,ctrl);
    }
    return total;
  }
  function formatLengthInDisplayUnit(cm){
    return cmToDisplayUnit(cm).toFixed(2)+' '+state.unit;
  }
  function edgeLengthResultBoxHTML(shape, idx, opts){
    opts = opts || {};
    const isCurve = !!shape.segCurve[idx];
    const bi = state.baseSizeIndex;
    if(opts.compact){
      const alongCm = pxToCm(gradedEdgeArcLengthPx(shape, idx, bi));
      let html = '<div class="edge-stats-card">'+
        '<div class="edge-stats-row edge-stats-row--primary">'+
        '<span class="edge-stats-k">Length along edge</span>'+
        '<span class="edge-stats-v">'+formatLengthInDisplayUnit(alongCm)+'</span></div>';
      if(isCurve){
        const {a,b} = gradedEdgeEndpointsAndControl(shape, idx, bi);
        html += '<div class="edge-stats-row"><span class="edge-stats-k">Chord (straight)</span>'+
          '<span class="edge-stats-v">'+formatLengthInDisplayUnit(pxToCm(dist(a,b)))+'</span></div>';
      }
      if(state.gradeSizes.length>1 && !opts.hideNote){
        html += '<p class="edge-stats-note">Per-size lengths and grade rules live in <button type="button" class="btn-link" id="openGradingFromEdge">Grading</button>.</p>';
      }
      html += '</div>';
      return html;
    }
    const multi = state.gradeSizes.length>1;
    let thead = '';
    if(multi){
      thead = isCurve
        ? '<thead><tr><th scope="col">Size</th><th scope="col">Along edge</th><th scope="col">Chord</th></tr></thead>'
        : '<thead><tr><th scope="col">Size</th><th scope="col">Length</th></tr></thead>';
    }
    let rows = '';
    if(multi){
      state.gradeSizes.forEach((sz,si)=>{
        const lenCm = pxToCm(gradedEdgeArcLengthPx(shape, idx, si));
        const isBase = si===bi;
        const name = sz.name+(isBase?' <span class="edge-size-base">base</span>':'');
        if(isCurve){
          const {a,b} = gradedEdgeEndpointsAndControl(shape, idx, si);
          rows += '<tr><td class="edge-size-name">'+name+'</td><td class="edge-size-val">'+formatLengthInDisplayUnit(lenCm)+'</td>'+
            '<td class="edge-size-val">'+formatLengthInDisplayUnit(pxToCm(dist(a,b)))+'</td></tr>';
        } else {
          rows += '<tr><td class="edge-size-name">'+name+'</td><td class="edge-size-val">'+formatLengthInDisplayUnit(lenCm)+'</td></tr>';
        }
      });
    } else {
      return edgeLengthResultBoxHTML(shape, idx, {compact:true});
    }
    return '<div class="edge-size-table-wrap"><table class="edge-size-table">'+thead+'<tbody>'+rows+'</tbody></table></div>';
  }
  function gradeStepInputId(pIdx, opts, si, axis){
    opts = opts || {};
    if(opts.buttonIdx != null) return 'gs-b'+opts.buttonIdx+'-'+axis+'-'+si;
    if(opts.cutline) return 'gs-cl'+opts.cutline.li+'-p'+opts.cutline.pi+'-'+axis+'-'+si;
    return 'gs-c'+pIdx+'-'+axis+'-'+si;
  }
  function pointGradeArrayFromStepInput(el, shape){
    if(!shape) return null;
    const kind = el.getAttribute('data-grade-target') || 'corner';
    let arr;
    if(kind==='button'){
      const bi = +el.getAttribute('data-grade-button');
      if(!shape.buttonPoints || !shape.buttonPoints[bi]) return null;
      ensureButtonPointGrades(shape.buttonPoints[bi]);
      arr = shape.buttonPoints[bi].pointGrade;
    } else if(kind==='cutline'){
      const li = +el.getAttribute('data-grade-line'), pi = +el.getAttribute('data-grade-cpt');
      const line = shape.internalLines && shape.internalLines[li];
      if(!line || !line.points[pi]) return null;
      ensureCutlinePointGrades(line);
      arr = line.points[pi].pointGrade;
    } else {
      const pIdx = el.hasAttribute('data-pg-point') ? +el.getAttribute('data-pg-point') : state.selectedPointIndex;
      if(pIdx===null || pIdx===undefined || !shape.pointGrades[pIdx]) return null;
      arr = shape.pointGrades[pIdx];
    }
    return arr;
  }
  function applyPointGradeStepFromInput(el, axis){
    const shape = shapeById(state.selectedShapeId);
    if(!shape) return false;
    const si = +(axis==='dx' ? el.getAttribute('data-pg-dx') : el.getAttribute('data-pg-dy'));
    const kind = el.getAttribute('data-grade-target') || 'corner';
    if(kind==='corner'){
      const indices = gradeCornerEditIndices(shape).filter(i=> !isCornerGradeExcluded(shape, i));
      if(!indices.length || si===state.baseSizeIndex) return false;
      const val = parseFloat(el.value)||0;
      applyGradeStepToCornerIndices(shape, indices, si, axis, val);
      return true;
    }
    if(kind==='cutline'){
      const li = +el.getAttribute('data-grade-line'), pi = +el.getAttribute('data-grade-cpt');
      const line = shape.internalLines && shape.internalLines[li];
      if(line && isCutlinePointGradeExcluded(line, pi)) return false;
    } else if(kind==='button'){
      const bi = +el.getAttribute('data-grade-button');
      if(isButtonGradeExcluded(shape.buttonPoints && shape.buttonPoints[bi])) return false;
    }
    const arr = pointGradeArrayFromStepInput(el, shape);
    if(!arr || si===state.baseSizeIndex) return false;
    if(!arr[si]) arr[si] = {dx:0,dy:0};
    if(axis==='dx') arr[si].dx = cmToPx(parseFloat(el.value)||0);
    else arr[si].dy = -cmToPx(parseFloat(el.value)||0);
    if(kind==='button'){
      syncGluedButtonCutlineGrades(shape, {buttonIdx: +el.getAttribute('data-grade-button')});
    } else if(kind==='cutline'){
      syncGluedButtonCutlineGrades(shape, {cutline:{
        li: +el.getAttribute('data-grade-line'), pi: +el.getAttribute('data-grade-cpt')
      }});
    }
    return true;
  }
  function bindPointGradeStepInput(el, axis){
    el.addEventListener('input', ()=>{
      if(!applyPointGradeStepFromInput(el, axis)) return;
      renderPreserveFocus({skipHistory:true});
    });
    el.addEventListener('change', ()=>{
      if(!applyPointGradeStepFromInput(el, axis)) return;
      renderPreserveFocus();
    });
  }
  function gradePointRuleTableHTML(shape, pIdx, opts){
    opts = opts || {};
    let pointGradeArr, targetAttrs = '';
    if(opts.buttonIdx != null){
      ensureButtonPointGrades(shape.buttonPoints[opts.buttonIdx]);
      pointGradeArr = shape.buttonPoints[opts.buttonIdx].pointGrade;
      targetAttrs = ' data-grade-target="button" data-grade-button="'+opts.buttonIdx+'"';
    } else if(opts.cutline){
      ensureCutlinePointGrades(shape.internalLines[opts.cutline.li]);
      pointGradeArr = shape.internalLines[opts.cutline.li].points[opts.cutline.pi].pointGrade;
      targetAttrs = ' data-grade-target="cutline" data-grade-line="'+opts.cutline.li+'" data-grade-cpt="'+opts.cutline.pi+'"';
    } else {
      pointGradeArr = shape.pointGrades[pIdx];
      targetAttrs = ' data-grade-target="corner" data-pg-point="'+pIdx+'"';
    }
    const gradeExcluded = gradeEditIsExcluded(shape, {pIdx, buttonIdx: opts.buttonIdx, cutline: opts.cutline});
    const withCopy = !opts || opts.withCopy !== false;
    const cornerOnlyCopy = withCopy && !opts.buttonIdx && !opts.cutline;
    const totalSizes = state.gradeSizes.length;
    const selCnt = state.gradeSelectedSizes.length;
    const allChecked = cornerOnlyCopy && totalSizes>0 && state.gradeSizes.every((sz,si)=>state.gradeSelectedSizes.includes(si));
    const hasClip = !!state.gradeClipboard;
    let html = '<div class="gr-editor">';
    html += gradeExcludePanelHTML(shape, {
      pIdx: opts.cutline || opts.buttonIdx != null ? null : pIdx,
      cutline: opts.cutline,
      buttonIdx: opts.buttonIdx,
      inputId: opts.cutline ? 'gradeExcludeCut'+opts.cutline.li+'-'+opts.cutline.pi
        : (opts.buttonIdx!=null ? 'gradeExcludeBtn'+opts.buttonIdx : 'gradeExcludeCorner'+(pIdx!=null?pIdx:''))
    });
    if(cornerOnlyCopy){
      html += '<div class="gr-toolbar">'+
        '<button type="button" class="btn gr-copy-btn" id="gradeCopyXY" title="Copy X &amp; Y for selected sizes">Copy ('+selCnt+')</button>'+
        '<div class="gr-seg" role="group" aria-label="Paste steps">'+
          '<span class="gr-seg-lbl">Paste</span>'+
          '<button type="button" class="btn gr-seg-btn" id="gradePasteX" '+(hasClip?'':'disabled')+'>X</button>'+
          '<button type="button" class="btn gr-seg-btn" id="gradePasteY" '+(hasClip?'':'disabled')+'>Y</button>'+
          '<button type="button" class="btn primary gr-seg-btn" id="gradePasteXY" '+(hasClip?'':'disabled')+'>XY</button>'+
        '</div>'+
      '</div>';
      if(hasClip){
        html += '<div class="gr-clip-chip">Clipboard ready · '+Object.keys(state.gradeClipboard).length+' size(s)</div>';
      }
    }
    if(gradeExcluded){
      html += '<div class="gr-excluded-note">Pinned at base size — step inputs locked</div>';
    }
    html += '<div class="gr-matrix'+(gradeExcluded?' is-excluded':'')+'">'+
      '<div class="gr-matrix-head'+(cornerOnlyCopy?' has-chk':'')+'">';
    if(cornerOnlyCopy){
      html += '<span class="gr-mh-chk"><input type="checkbox" id="gradeSelectAll" '+(allChecked?'checked':'')+' title="Select all sizes"></span>';
    }
    html += '<span class="gr-mh-size">Size</span>'+
      '<span class="gr-mh-x"><i class="gr-dot gr-dot--x"></i>Step X</span>'+
      '<span class="gr-mh-y"><i class="gr-dot gr-dot--y"></i>Step Y</span>'+
      '<span class="gr-mh-tot">Total</span>'+
    '</div>';
    state.gradeSizes.forEach((sz,si)=>{
      const g = pointGradeArr[si] || {dx:0,dy:0};
      const isBase = si===state.baseSizeIndex;
      let total;
      if(pIdx != null && !opts.cutline && opts.buttonIdx==null){
        const pos = cornerGradePosition(shape, pIdx, si);
        const base = isCornerGradeExcluded(shape, pIdx) ? cornerSamplePosition(shape, pIdx) : shape.points[pIdx];
        total = {dx: pos.x-base.x, dy: pos.y-base.y};
      } else {
        total = cumulativeGrade(pointGradeArr, si, state.baseSizeIndex);
      }
      const checked = state.gradeSelectedSizes.includes(si);
      const totX = pxToCm(total.dx), totY = pxToCm(-total.dy);
      const hasTot = Math.abs(totX) > 0.005 || Math.abs(totY) > 0.005;
      const totText = totX.toFixed(1)+', '+totY.toFixed(1);
      const chkHtml = cornerOnlyCopy
        ? '<span class="gr-mr-chk"><input type="checkbox" data-pg-sel="'+si+'" '+(checked?'checked':'')+' title="Select '+sz.name+'"></span>'
        : '';
      if(isBase){
        html += '<div class="gr-mrow is-base'+(cornerOnlyCopy?' has-chk':'')+(checked?' is-selected':'')+'">'+
          chkHtml+
          '<span class="gr-mr-size"><span>'+sz.name+'</span><span class="gr-base-pill">Base</span></span>'+
          '<span class="gr-mr-base-note">Anchor · '+totText+'</span>'+
        '</div>';
      } else {
        const idX = gradeStepInputId(pIdx, opts, si, 'dx');
        const idY = gradeStepInputId(pIdx, opts, si, 'dy');
        html += '<div class="gr-mrow'+(cornerOnlyCopy?' has-chk':'')+(checked?' is-selected':'')+'">'+
          chkHtml+
          '<span class="gr-mr-size"><span>'+sz.name+'</span></span>'+
          '<span class="gr-mr-x"><input type="number" step="0.1" id="'+idX+'" data-pg-dx="'+si+'"'+targetAttrs+' value="'+pxToCm(g.dx).toFixed(2)+'" '+(gradeExcluded?'disabled':'')+'></span>'+
          '<span class="gr-mr-y"><input type="number" step="0.1" id="'+idY+'" data-pg-dy="'+si+'"'+targetAttrs+' value="'+pxToCm(-g.dy).toFixed(2)+'" '+(gradeExcluded?'disabled':'')+'></span>'+
          '<span class="gr-mr-tot'+(hasTot?' has-offset':'')+'">'+totText+'</span>'+
        '</div>';
      }
    });
    html += '</div>';
    if(cornerOnlyCopy){
      html += '<div class="gr-footer">'+
        '<button type="button" class="btn gr-apply-all-btn" id="applyToAllPoints">Copy rule to all corners</button>'+
      '</div>';
    }
    html += '</div>';
    return html;
  }
  function gradeNotchRuleTableHTML(shape, notchIdx){
    const nt = shape.notches[notchIdx];
    if(!nt) return '';
    ensureNotchDistGrades(nt);
    let html = '<table class="grade-table"><thead><tr><th>Size</th><th class="gt-num">Adjust size</th><th class="gt-tot">From edge</th></tr></thead><tbody>';
    state.gradeSizes.forEach((sz,si)=>{
      const g = nt.distGrade[si] || {dd:0};
      const isBase = si===state.baseSizeIndex;
      const alongCm = pxToCm(notchDistAlongEdgePx(shape, nt, si));
      html += '<tr class="'+(isBase?'is-base':'')+'">'+
        '<td class="gt-size"><span>'+sz.name+'</span>'+(isBase?'<span class="gt-base-tag">base</span>':'')+'</td>'+
        '<td class="gt-num"><input type="number" step="0.1" id="gs-n'+notchIdx+'-dist-'+si+'" data-ng-dist="'+si+'" data-grade-notch="'+notchIdx+'" value="'+(isBase?0:pxToCm(g.dd).toFixed(2))+'" '+(isBase?'disabled':'')+'></td>'+
        '<td class="gt-tot">'+alongCm.toFixed(2)+' '+state.unit+'</td></tr>';
    });
    html += '</tbody></table>';
    return html;
  }
  function getGradeEditContext(shape){
    if(!shape) return null;
    if(state.selectedGradeButton != null && shape.buttonPoints && shape.buttonPoints[state.selectedGradeButton]){
      ensureButtonPointGrades(shape.buttonPoints[state.selectedGradeButton]);
      return {pointGrade: shape.buttonPoints[state.selectedGradeButton].pointGrade};
    }
    if(state.selectedGradeCutline && shape.internalLines){
      const {li, pi} = state.selectedGradeCutline;
      const line = shape.internalLines[li];
      if(line && line.points[pi]){
        ensureCutlinePointGrades(line);
        return {pointGrade: line.points[pi].pointGrade};
      }
    }
    if(state.selectedPointIndex != null && shape.pointGrades && shape.pointGrades[state.selectedPointIndex]){
      const multi = gradeCornerEditIndices(shape);
      return {
        pointGrade: shape.pointGrades[state.selectedPointIndex],
        pIdx: state.selectedPointIndex,
        multiCornerIndices: multi.length > 1 ? multi : null
      };
    }
    return null;
  }
  function clearGradeSubSelections(){
    state.selectedGradeButton = null;
    state.selectedGradeCutline = null;
    state.selectedGradeNotch = null;
    clearSelectMultiMarkers();
  }
  function clearGradeMultiCorners(){
    state.gradeMultiCorners = [];
  }
  /** Corner indices that receive Step X/Y edits from the grade table. */
  function gradeCornerEditIndices(shape){
    if(!shape || state.selectedShapeId !== shape.id) return [];
    if(state.gradeMultiCorners.length > 1) return state.gradeMultiCorners.slice();
    if(state.selectedPointIndex != null) return [state.selectedPointIndex];
    return [];
  }
  function collectGradeCornersInRect(shape, minX, maxX, minY, maxY){
    if(!shape) return [];
    const idxs = [];
    shape.points.forEach((p,i)=>{
      if(p.x >= minX && p.x <= maxX && p.y >= minY && p.y <= maxY) idxs.push(i);
    });
    return idxs;
  }
  function pointInMarqueeRect(p, minX, maxX, minY, maxY){
    return !!(p && p.x >= minX && p.x <= maxX && p.y >= minY && p.y <= maxY);
  }
  /** Outline vertices inside a marquee — box-select picks corners, not the whole piece bbox. */
  function collectVerticesInMarquee(minX, maxX, minY, maxY){
    const hits = [];
    state.shapes.forEach(s=>{
      if(s.mirrorOf) return;
      s.points.forEach((p, i)=>{
        if(pointInMarqueeRect(p, minX, maxX, minY, maxY)) hits.push({shapeId:s.id, index:i});
      });
    });
    return hits;
  }
  function collectButtonsInMarquee(minX, maxX, minY, maxY){
    const hits = [];
    state.shapes.forEach(s=>{
      if(s.mirrorOf) return;
      (s.buttonPoints||[]).forEach((bp, i)=>{
        if(pointInMarqueeRect(bp, minX, maxX, minY, maxY)) hits.push({shapeId:s.id, index:i});
      });
    });
    return hits;
  }
  function collectCutlinePointsInMarquee(minX, maxX, minY, maxY){
    const hits = [];
    state.shapes.forEach(s=>{
      if(s.mirrorOf) return;
      (s.internalLines||[]).forEach((line, li)=>{
        (line.points||[]).forEach((p, pi)=>{
          if(pointInMarqueeRect(p, minX, maxX, minY, maxY)) hits.push({shapeId:s.id, li, pi});
        });
      });
    });
    return hits;
  }
  function pickMarqueeFocusShape(vtxHits, btnHits, clHits){
    const scores = {};
    const bump = (id, n)=>{ scores[id] = (scores[id]||0) + n; };
    vtxHits.forEach(h=>bump(h.shapeId, 1));
    btnHits.forEach(h=>bump(h.shapeId, 3));
    clHits.forEach(h=>bump(h.shapeId, 3));
    let bestId = null, best = 0;
    Object.keys(scores).forEach(id=>{
      if(scores[id] > best){ best = scores[id]; bestId = +id; }
    });
    return bestId;
  }
  /** If a button and a cut-line point sit on each other, keep both in the marquee set. */
  function glueMarqueeButtonCutlineHits(shape, btnHits, clHits){
    const btns = btnHits.slice();
    const cls = clHits.slice();
    if(!shape) return {btns, cls};
    const hasBtn = bi => btns.some(b=>b.index===bi);
    const hasCl = (li, pi) => cls.some(c=>c.li===li && c.pi===pi);
    btns.slice().forEach(b=>{
      const bp = shape.buttonPoints && shape.buttonPoints[b.index];
      if(!bp) return;
      cutlinePointsGluedToPoint(shape, bp).forEach(g=>{
        if(!hasCl(g.li, g.pi)) cls.push({shapeId:shape.id, li:g.li, pi:g.pi});
      });
    });
    cls.slice().forEach(c=>{
      const line = shape.internalLines && shape.internalLines[c.li];
      const pt = line && line.points[c.pi];
      const bi = buttonIndexGluedToPoint(shape, pt);
      if(bi != null && !hasBtn(bi)) btns.push({shapeId:shape.id, index:bi});
    });
    return {btns, cls};
  }
  function applyMarqueeButtonCutlineSelection(shape, btnHits, clHits){
    const glued = glueMarqueeButtonCutlineHits(shape, btnHits, clHits);
    const btns = glued.btns;
    const cls = glued.cls;
    if(btns.length){
      state.buttonSel.shapeId = shape.id;
      state.buttonSel.selectedIdx = btns[0].index;
      state.selectedGradeButton = btns[0].index;
      state.selectMultiButtons = btns.map(b=>b.index);
    } else {
      state.buttonSel.selectedIdx = null;
      state.selectedGradeButton = null;
      state.selectMultiButtons = [];
    }
    if(cls.length){
      state.selectedCutline = {shapeId:shape.id, li:cls[0].li};
      state.selectedCutlineSeg = null;
      state.selectedCutlinePointIndex = cls[0].pi;
      state.selectedGradeCutline = {li:cls[0].li, pi:cls[0].pi};
      state.selectMultiCutlinePoints = cls.map(c=>({shapeId:shape.id, li:c.li, pi:c.pi}));
    } else {
      state.selectedCutline = null;
      state.selectedCutlineSeg = null;
      state.selectedCutlinePointIndex = null;
      state.selectedGradeCutline = null;
      state.selectMultiCutlinePoints = [];
    }
    return btns.length + cls.length > 0;
  }
  function applyVertexMarqueeSelection(minX, maxX, minY, maxY){
    const vtxHits = collectVerticesInMarquee(minX, maxX, minY, maxY);
    const btnHits = collectButtonsInMarquee(minX, maxX, minY, maxY);
    const clHits = collectCutlinePointsInMarquee(minX, maxX, minY, maxY);
    if(!vtxHits.length && !btnHits.length && !clHits.length) return false;
    const shapeId = pickMarqueeFocusShape(vtxHits, btnHits, clHits);
    if(shapeId == null) return false;
    const idxs = vtxHits.filter(h=>h.shapeId===shapeId).map(h=>h.index).sort((a,b)=>a-b);
    const shape = shapeById(shapeId);
    state.selectedShapeId = shapeId;
    state.selectedEdge = null;
    state.multiSelect = [];
    clearGradeMultiCorners();
    state.selectedGradeNotch = null;
    const markerSel = applyMarqueeButtonCutlineSelection(shape,
      btnHits.filter(h=>h.shapeId===shapeId),
      clHits.filter(h=>h.shapeId===shapeId));
    if(idxs.length && !markerSel){
      state.selectedPointIndex = idxs[0];
      state.selectMultiVertices = idxs.length > 1 ? idxs : [];
    } else if(idxs.length && markerSel){
      state.selectedPointIndex = null;
      state.selectMultiVertices = [];
    } else {
      state.selectedPointIndex = null;
      state.selectMultiVertices = [];
    }
    if(!markerSel){
      state.selectedCutline = null;
      state.selectedCutlineSeg = null;
      state.selectedCutlinePointIndex = null;
    }
    return true;
  }
  function applyGradeMarqueeSelection(shape, minX, maxX, minY, maxY){
    if(!shape) return false;
    const sid = shape.id;
    const btnHits = collectButtonsInMarquee(minX, maxX, minY, maxY).filter(h=>h.shapeId===sid);
    const clHits = collectCutlinePointsInMarquee(minX, maxX, minY, maxY).filter(h=>h.shapeId===sid);
    if(btnHits.length || clHits.length){
      state.selectedPointIndex = null;
      state.selectedEdge = null;
      state.selectedGradeNotch = null;
      clearGradeMultiCorners();
      applyMarqueeButtonCutlineSelection(shape, btnHits, clHits);
      return true;
    }
    const idxs = collectGradeCornersInRect(shape, minX, maxX, minY, maxY);
    if(!idxs.length) return false;
    state.gradeMultiCorners = idxs;
    state.selectedPointIndex = idxs[0];
    state.selectedEdge = null;
    clearGradeSubSelections();
    clearSelectMultiMarkers();
    return true;
  }
  function applyGradeStepToCornerIndices(shape, indices, si, axis, valueCm){
    if(!shape || !indices.length || si===state.baseSizeIndex) return;
    indices.forEach(pIdx=>{
      if(isCornerGradeExcluded(shape, pIdx)) return;
      if(!shape.pointGrades[pIdx]) return;
      if(!shape.pointGrades[pIdx][si]) shape.pointGrades[pIdx][si] = {dx:0,dy:0};
      if(axis==='dx') shape.pointGrades[pIdx][si].dx = cmToPx(valueCm);
      else shape.pointGrades[pIdx][si].dy = -cmToPx(valueCm);
    });
  }
  // Inverse of the above: given a target distance along the edge (in px, measured along the curve),
  // find the bezier t that reaches it — so "distance from edge start" means the same thing on a
  // curved edge as it does on a straight one, instead of being read off the straight chord.
  function tFromArcLengthPx(shape, idx, targetPx, steps=48){
    const [a,b] = edgeEndpoints(shape, idx);
    if(!shape.segCurve[idx]){
      const total = dist(a,b);
      return total>0 ? Math.max(0,Math.min(1,targetPx/total)) : 0;
    }
    const ctrl = shape.segControl[idx]||defaultControl(a,b);
    let prev=a, acc=0;
    for(let k=1;k<=steps;k++){
      const t=k/steps, p=bezierPoint(a,b,ctrl,t), segLen=dist(prev,p);
      if(acc+segLen>=targetPx){ const frac = segLen>0 ? (targetPx-acc)/segLen : 0; return (k-1+frac)/steps; }
      acc+=segLen; prev=p;
    }
    return 1;
  }
  function tFromArcLengthPxGraded(shape, idx, targetPx, sizeIndex, steps=48){
    const {a,b,ctrl} = gradedEdgeEndpointsAndControl(shape, idx, sizeIndex);
    if(!shape.segCurve[idx]){
      const total = dist(a,b);
      return total>0 ? Math.max(0,Math.min(1,targetPx/total)) : 0;
    }
    let prev=a, acc=0;
    for(let k=1;k<=steps;k++){
      const t=k/steps, p=bezierPoint(a,b,ctrl,t), segLen=dist(prev,p);
      if(acc+segLen>=targetPx){ const frac = segLen>0 ? (targetPx-acc)/segLen : 0; return (k-1+frac)/steps; }
      acc+=segLen; prev=p;
    }
    return 1;
  }
  function pointAtBoundaryDistanceGraded(shape, startEdgeIdx, distancePx, sizeIndex){
    const sc = segCount(shape);
    let remaining = Math.max(0, distancePx);
    let edgeIdx = startEdgeIdx;
    const maxSteps = shape.closed ? sc*3+2 : sc+1;
    for(let step=0; step<maxSteps; step++){
      const edgeLen = gradedEdgeArcLengthPx(shape, edgeIdx, sizeIndex);
      if(remaining <= edgeLen + 0.01){
        const t = edgeLen>0.0001 ? tFromArcLengthPxGraded(shape, edgeIdx, remaining, sizeIndex) : 0;
        return {edgeIdx, t, clamped:false};
      }
      remaining -= edgeLen;
      const nextIdx = edgeIdx+1;
      if(!shape.closed && nextIdx>=sc){
        return {edgeIdx, t:1, clamped:true};
      }
      edgeIdx = nextIdx % sc;
    }
    return {edgeIdx, t:1, clamped:true};
  }
  // Distance measured along the piece's actual boundary (following curves) between two of its
  // vertices, rather than the straight chord between them. For a closed shape there are two ways
  // around, so both are returned; for an open shape only the one path between them exists.
  // A measured point remembers the vertex INDEX it was clicked on, but if the piece is later
  // edited (a point inserted via Dart/Notch/Button, etc.) every later vertex shifts to a new
  // index — the old index would then silently point at the wrong vertex. Re-resolve it here by
  // matching the point's actual coordinates against the shape's current points instead of
  // trusting the stored index blindly.
  function resolveVertexIndex(shape, pt){
    if(pt.index!==undefined && shape.points[pt.index] && Math.abs(shape.points[pt.index].x-pt.x)<0.5 && Math.abs(shape.points[pt.index].y-pt.y)<0.5){
      return pt.index; // fast path — nothing shifted, the stored index still matches
    }
    let best=null, bestD=4; // small tolerance (px) in case of tiny floating-point drift
    shape.points.forEach((p,i)=>{
      const d = Math.hypot(p.x-pt.x, p.y-pt.y);
      if(d<bestD){ bestD=d; best=i; }
    });
    return best;
  }
  function boundaryPathLengthPx(shape, fromIdx, toIdx){
    const n = shape.points.length;
    if(!shape.closed){
      const lo=Math.min(fromIdx,toIdx), hi=Math.max(fromIdx,toIdx);
      let total=0;
      for(let k=lo;k<hi;k++) total+=edgeArcLengthPx(shape,k);
      return {forward: total, backward: null};
    }
    let forward=0; for(let k=fromIdx; k!==toIdx; k=(k+1)%n) forward+=edgeArcLengthPx(shape,k);
    let backward=0; for(let k=(fromIdx-1+n)%n; k!==(toIdx-1+n)%n; k=(k-1+n)%n) backward+=edgeArcLengthPx(shape,k);
    return {forward, backward};
  }
  function gradedBoundaryPathLengthPx(shape, fromIdx, toIdx, sizeIndex){
    const n = shape.points.length;
    if(!shape.closed){
      const lo=Math.min(fromIdx,toIdx), hi=Math.max(fromIdx,toIdx);
      let total=0;
      for(let k=lo;k<hi;k++) total+=gradedEdgeArcLengthPx(shape,k,sizeIndex);
      return {forward: total, backward: null};
    }
    let forward=0; for(let k=fromIdx; k!==toIdx; k=(k+1)%n) forward+=gradedEdgeArcLengthPx(shape,k,sizeIndex);
    let backward=0; for(let k=(fromIdx-1+n)%n; k!==(toIdx-1+n)%n; k=(k-1+n)%n) backward+=gradedEdgeArcLengthPx(shape,k,sizeIndex);
    return {forward, backward};
  }
  function visibleSegmentLengthPx(shape, pts, i, j, sizeIndex){
    if(useGradeSpanBetween(shape, i, j)) return gradedBoundarySpanArcLengthPx(shape, pts, i, j);
    const edgeIdx = boundaryEdgeIndexBetween(shape, i, j);
    if(edgeIdx >= 0) return gradedEdgeArcLengthPx(shape, edgeIdx, sizeIndex);
    return gradedBoundaryWalkArcLengthPx(shape, pts, i, j, sizeIndex);
  }
  /** Length along dashed grade preview (matches buildGradedOutlinePathD). */
  function gradedEffectiveOutlinePathLengthPx(shape, fromIdx, toIdx, sizeIndex){
    return gradedBoundaryPathLengthPx(shape, fromIdx, toIdx, sizeIndex);
  }
  function boundaryEdgesClockwise(shape, fromVtx, toVtx){
    const n = shape.points.length;
    const edges = [];
    let v = fromVtx, steps = 0, guard = shape.closed ? n+2 : n;
    while(v !== toVtx && steps < guard){
      edges.push(v);
      if(!shape.closed && v+1 >= n) break;
      v = (v+1)%n;
      steps++;
    }
    return edges;
  }
  function boundaryEdgesFromTo(shape, fromVtx, toVtx){
    if(!shape.closed){
      if(fromVtx < toVtx){
        const edges = [];
        for(let k=fromVtx;k<toVtx;k++) edges.push(k);
        return edges;
      }
      if(fromVtx > toVtx){
        const edges = [];
        for(let k=toVtx;k<fromVtx;k++) edges.push(k);
        return edges.slice().reverse();
      }
      return [];
    }
    const cw = boundaryEdgesClockwise(shape, fromVtx, toVtx);
    const ccw = boundaryEdgesClockwise(shape, toVtx, fromVtx);
    return cw.length <= ccw.length ? cw : ccw;
  }
  function arcPxAlongMeasurePath(shape, edges, targetEdge, t, sizeIndex){
    let acc = 0;
    for(const e of edges){
      if(e === targetEdge){
        return acc + arcLengthPxAtTGraded(shape, e, t, sizeIndex);
      }
      acc += gradedEdgeArcLengthPx(shape, e, sizeIndex);
    }
    return null;
  }
  /** Notch distances from first measure corner (P1) along the boundary path toward P2, per size. */
  function notchDistancesFromMeasurePoint(shape, fromVtx, toVtx, sizeIndex){
    const edges = boundaryEdgesFromTo(shape, fromVtx, toVtx);
    if(!edges.length) return [];
    const edgeSet = new Set(edges);
    const out = [];
    (shape.notches||[]).forEach(nt=>{
      if(!edgeSet.has(nt.edgeIndex)) return;
      let acc = 0, found = false;
      for(const e of edges){
        if(e === nt.edgeIndex){
          acc += notchDistAlongEdgePx(shape, nt, sizeIndex);
          found = true;
          break;
        }
        acc += gradedEdgeArcLengthPx(shape, e, sizeIndex);
      }
      if(found && acc > 0.5) out.push(acc);
    });
    out.sort((a,b)=>a-b);
    return out;
  }
  function formatNotchDistCell(distancesPx){
    if(!distancesPx || !distancesPx.length) return '—';
    return distancesPx.map(px=>measureNumDisplay(pxToCm(px))).join(', ');
  }
  function measureNumDisplay(cm){
    return cmToDisplayUnit(cm).toFixed(2);
  }
  function measureUnitSuffix(){
    return state.unit;
  }
  function measureSimpleTableHTML(rows, unit){
    let tbody = '';
    rows.forEach(r=>{
      tbody += '<tr><td class="measure-simple-k">'+r.k+'</td><td class="measure-simple-v">'+r.v+'</td></tr>';
    });
    return '<div class="measure-float-layout measure-float-layout--simple">'+
      '<table class="measure-simple-table"><tbody>'+tbody+'</tbody></table>'+
      '<div class="measure-float-foot">Values in '+unit+'</div></div>';
  }
  function measureResultIsGradedTable(a, b){
    const sameShape = a.shapeId!==undefined && a.shapeId===b.shapeId;
    if(!sameShape || state.gradeSizes.length<=1) return false;
    const shape = shapeById(a.shapeId);
    if(!shape) return false;
    const ai = resolveVertexIndex(shape, a);
    const bi = resolveVertexIndex(shape, b);
    return ai!==null && bi!==null && ai!==bi;
  }
  /** Inner HTML for point-to-point measure (all grade sizes when both points are corners on one piece). */
  function measureResultMetricsInnerHTML(a, b){
    const u = measureUnitSuffix();
    const sameShape = a.shapeId!==undefined && a.shapeId===b.shapeId;
    const shape = sameShape ? shapeById(a.shapeId) : null;
    const ai = shape ? resolveVertexIndex(shape, a) : null;
    const bi = shape ? resolveVertexIndex(shape, b) : null;
    const gradedCorners = shape && ai!==null && bi!==null && ai!==bi && state.gradeSizes.length>1;

    if(gradedCorners){
      const closed = shape.closed;
      let thead = '<tr><th>Size</th><th>Straight</th><th>In</th><th>\u0394x</th><th>\u0394y</th>';
      thead += closed ? '<th>Bnd\u202fshort</th><th>Bnd\u202flong</th>' : '<th>Boundary</th>';
      thead += '<th>Notch</th></tr>';
      let tbody = '';
      state.gradeSizes.forEach((sz, si)=>{
        const pts = gradedPoints(shape, si);
        const pa = pts[ai], pb = pts[bi];
        const isBase = si===state.baseSizeIndex;
        const along = gradedBoundaryPathLengthPx(shape, ai, bi, si);
        const eff = gradedEffectiveOutlinePathLengthPx(shape, ai, bi, si);
        let inLen = eff.backward===null ? eff.forward : Math.min(eff.forward, eff.backward);
        let bShort = '—', bLong = '';
        if(along.backward===null){
          bShort = measureNumDisplay(pxToCm(along.forward));
        } else {
          bShort = measureNumDisplay(pxToCm(Math.min(along.forward, along.backward)));
          bLong = measureNumDisplay(pxToCm(Math.max(along.forward, along.backward)));
        }
        const rowCls = isBase ? ' measure-grade-row--base' : '';
        tbody += '<tr class="'+rowCls.trim()+'">'+
          '<td class="measure-grade-size">'+sz.name+(isBase?' <span class="measure-grade-base">base</span>':'')+'</td>'+
          '<td class="measure-grade-val">'+measureNumDisplay(pxToCm(dist(pa,pb)))+'</td>'+
          '<td class="measure-grade-val">'+measureNumDisplay(pxToCm(inLen))+'</td>'+
          '<td class="measure-grade-val">'+measureNumDisplay(pxToCm(pb.x-pa.x))+'</td>'+
          '<td class="measure-grade-val">'+measureNumDisplay(pxToCm(pb.y-pa.y))+'</td>'+
          '<td class="measure-grade-val">'+bShort+'</td>';
        if(closed) tbody += '<td class="measure-grade-val">'+bLong+'</td>';
        const notchDists = notchDistancesFromMeasurePoint(shape, ai, bi, si);
        tbody += '<td class="measure-grade-val">'+formatNotchDistCell(notchDists)+'</td>';
        tbody += '</tr>';
      });
      return '<div class="measure-float-layout measure-float-layout--graded">'+
        '<div class="measure-float-table-wrap"><table class="measure-grade-table"><thead>'+thead+'</thead><tbody>'+tbody+'</tbody></table></div>'+
        '<div class="measure-float-foot">All sizes · '+u+' · Notch = distance from P1 along boundary toward P2</div></div>';
    }

    const along = (sameShape && shape && ai!==null && bi!==null && ai!==bi)
      ? boundaryPathLengthPx(shape, ai, bi) : null;
    const rows = [
      {k:'Straight', v: measureNumDisplay(pxToCm(dist(a,b)))},
      {k:'\u0394x', v: measureNumDisplay(pxToCm(b.x-a.x))},
      {k:'\u0394y', v: measureNumDisplay(pxToCm(b.y-a.y))},
    ];
    if(sameShape && shape && ai!==null && bi!==null && ai!==bi){
      const eff = gradedEffectiveOutlinePathLengthPx(shape, ai, bi, state.baseSizeIndex);
      const inLen = eff.backward===null ? eff.forward : Math.min(eff.forward, eff.backward);
      rows.splice(1, 0, {k:'In', v: measureNumDisplay(pxToCm(inLen))});
    }
    if(along){
      if(along.backward===null){
        rows.push({k:'Along boundary', v: measureNumDisplay(pxToCm(along.forward))});
      } else {
        rows.push({k:'Boundary (short)', v: measureNumDisplay(pxToCm(Math.min(along.forward, along.backward)))});
        rows.push({k:'Boundary (long)', v: measureNumDisplay(pxToCm(Math.max(along.forward, along.backward)))});
      }
    }
    if(sameShape && shape && ai!==null && bi!==null && ai!==bi){
      const notchDists = notchDistancesFromMeasurePoint(shape, ai, bi, state.baseSizeIndex);
      rows.push({k:'Notch (from P1)', v: formatNotchDistCell(notchDists)});
    }
    return measureSimpleTableHTML(rows, u);
  }
  function clearMeasureSession(){
    state.measurePoints = [];
    state.measurePopupPos = null;
    state.measurePickArmed = false;
  }
  /** Close the floating result box and start a fresh point pair (keeps Measure / Grade+measure ready). */
  function dismissMeasurePopup(){
    state.measurePoints = [];
    state.measurePopupPos = null;
    if(state.tool==='measure' || (state.tool==='grade' && state.measureEnabled)){
      state.measurePickArmed = true;
    } else {
      state.measurePickArmed = false;
    }
  }
  function pushMeasurePoint(pos, target){
    const mp = resolveMeasureClick(pos, target);
    if(state.measurePoints.length>=2) state.measurePoints = [];
    state.measurePoints.push(mp);
    if(mp.shapeId !== undefined){
      const s = shapeById(mp.shapeId);
      state.selectedShapeId = s && s.mirrorOf ? s.mirrorOf.sourceId : mp.shapeId;
    }
    if(state.measurePickArmed && state.measurePoints.length>=2) state.measurePickArmed = false;
  }
  function measurePanelSectionHTML(){
    const p1=state.measurePoints[0]||{x:0,y:0}, p2=state.measurePoints[1]||{x:0,y:0};
    const armed = state.measurePickArmed;
    const measureHint = (armed || state.tool==='measure')
      ? '<b>Click two corners</b> on the canvas (or use P1/P2 fields). After both points are set you can grade with a normal click; use <b>Pick points</b> again for a new measure.'
      : '<b>Pick points</b> or <b>Alt+click</b> corners to measure. Normal click = grading when pick mode is off.';
    const measureHintGrade = ' The floating result box on the canvas updates when you change grade steps.';
    const measureHintFull = measureHint + measureHintGrade;
    return panelCardHTML('Point to point measure',
      '<label class="check-row"><input type="checkbox" id="measureEnabledChk" '+(state.measureEnabled?'checked':'')+'> '+
      '<span>Enable measure points (Alt+click / Pick points)</span></label>'+
      '<div class="btn-row"><button type="button" class="btn'+(armed?' primary':'')+'" id="measurePickBtn">'+
      (armed?'Click two corners…':'Pick points')+'</button>'+
      '<button type="button" class="btn" id="clearMeasure">Clear</button></div>'+
      '<div class="field-row"><div class="field"><label>P1 X</label><input type="number" step="0.1" id="p1x" value="'+pxToCm(p1.x).toFixed(2)+'"></div>'+
      '<div class="field"><label>P1 Y</label><input type="number" step="0.1" id="p1y" value="'+pxToCm(p1.y).toFixed(2)+'"></div></div>'+
      '<div class="field-row"><div class="field"><label>P2 X</label><input type="number" step="0.1" id="p2x" value="'+pxToCm(p2.x).toFixed(2)+'"></div>'+
      '<div class="field"><label>P2 Y</label><input type="number" step="0.1" id="p2y" value="'+pxToCm(p2.y).toFixed(2)+'"></div></div>',
      {hint: measureHintFull});
  }
  function toolClearsMeasureSession(resolved){
    return ['draw','trace','trace2','circle','ellipse','polygon','rectangle','marker','blend','mirror','merge','fold',
      'foldunfold','slash','split','offset','transform','fillet','dart','button','cutline','notch','seam'].includes(resolved);
  }
  // Walks forward along the boundary starting at the beginning of startEdgeIdx, for the given
  // distance — crossing into the next edge (and the one after, etc.) whenever the distance runs
  // past the current edge's length, instead of being confined to a single edge. For a closed piece
  // this can wrap all the way around; for an open piece it stops (clamped) at the last point.
  function boundaryTotalArcLengthPx(shape){
    let total = 0;
    for(let i=0, sc=segCount(shape); i<sc; i++) total += edgeArcLengthPx(shape,i);
    return total;
  }
  function vertexClockwiseArcOffset(shape, vertexIdx){
    let acc = 0;
    for(let i=0; i<vertexIdx; i++) acc += edgeArcLengthPx(shape,i);
    return acc;
  }
  function locatePointOnBoundaryByArcPos(shape, arcPosPx){
    const sc = segCount(shape);
    const total = boundaryTotalArcLengthPx(shape);
    if(shape.closed && total > 0){
      arcPosPx = ((arcPosPx % total) + total) % total;
    } else {
      arcPosPx = Math.max(0, Math.min(total, arcPosPx));
    }
    let acc = 0;
    for(let i=0; i<sc; i++){
      const el = edgeArcLengthPx(shape,i);
      if(acc + el >= arcPosPx - 1e-6){
        const rem = Math.max(0, arcPosPx - acc);
        const t = el > 1e-9 ? tFromArcLengthPx(shape, i, Math.min(rem, el)) : 0;
        return {edgeIdx:i, t};
      }
      acc += el;
    }
    const last = Math.max(0, sc - 1);
    return {edgeIdx:last, t:1};
  }
  /** Insert a vertex distPx along the outline from vertexIdx (clockwise next or counter prev). */
  function insertPointAlongBoundaryFromVertex(shape, vertexIdx, distPx, dirRef){
    const total = boundaryTotalArcLengthPx(shape);
    const origin = vertexClockwiseArcOffset(shape, vertexIdx);
    let arcPos;
    if(dirRef==='next'){
      arcPos = origin + distPx;
      if(shape.closed && total > 0) arcPos = ((arcPos % total) + total) % total;
      else arcPos = Math.min(arcPos, total);
    } else {
      arcPos = origin - distPx;
      if(shape.closed && total > 0) arcPos = ((arcPos % total) + total) % total;
      else arcPos = Math.max(0, arcPos);
    }
    const loc = locatePointOnBoundaryByArcPos(shape, arcPos);
    const [ea,eb] = edgeEndpoints(shape, loc.edgeIdx);
    let np, curveSplit = null;
    if(shape.segCurve[loc.edgeIdx]){
      const ctrl = shape.segControl[loc.edgeIdx] || defaultControl(ea,eb);
      curveSplit = deCasteljauSplit(ea, ctrl, eb, loc.t);
      np = curveSplit.point;
    } else {
      np = lerpPt(ea, eb, loc.t);
    }
    insertPointAfter(shape, loc.edgeIdx, np, curveSplit);
    return {edgeIdx:loc.edgeIdx, newPointIndex:loc.edgeIdx+1};
  }
  function pointAtBoundaryDistance(shape, startEdgeIdx, distancePx){
    const sc = segCount(shape);
    let remaining = Math.max(0, distancePx);
    let edgeIdx = startEdgeIdx;
    const maxSteps = shape.closed ? sc*3+2 : sc+1; // allow a couple of full wraps around a closed piece
    for(let step=0; step<maxSteps; step++){
      const edgeLen = edgeArcLengthPx(shape, edgeIdx);
      if(remaining <= edgeLen + 0.01){
        const t = edgeLen>0.0001 ? tFromArcLengthPx(shape, edgeIdx, remaining) : 0;
        return {edgeIdx, t, point: edgePointAndNormal(shape, edgeIdx, t).point, clamped:false};
      }
      remaining -= edgeLen;
      const nextIdx = edgeIdx+1;
      if(!shape.closed && nextIdx>=sc){
        return {edgeIdx, t:1, point: edgePointAndNormal(shape, edgeIdx, 1).point, clamped:true};
      }
      edgeIdx = nextIdx % sc;
    }
    return {edgeIdx, t:1, point: edgePointAndNormal(shape, edgeIdx, 1).point, clamped:true};
  }
  // Point + local outward normal + tangent at parameter t along an edge — follows the actual curve
  // (using its control point) when the edge is curved, instead of assuming a straight chord.
  function edgePointAndNormal(shape, edgeIdx, t){
    const [a,b] = edgeEndpoints(shape, edgeIdx);
    if(shape.segCurve[edgeIdx]){
      const ctrl = shape.segControl[edgeIdx]||defaultControl(a,b);
      const p = bezierPoint(a,b,ctrl,t);
      const d = bezierDerivative(a,b,ctrl,t);
      const len = Math.hypot(d.x,d.y)||1;
      return {point:p, nx:d.y/len, ny:-d.x/len, tx:d.x/len, ty:d.y/len};
    }
    const dx=b.x-a.x, dy=b.y-a.y, len=Math.hypot(dx,dy)||1;
    return {point:{x:a.x+dx*t, y:a.y+dy*t}, nx:dy/len, ny:-dx/len, tx:dx/len, ty:dy/len};
  }
  function shapeBoundarySignedArea(shape){
    const pts = shape.points;
    if(!pts || !pts.length) return 0;
    let a = 0;
    const n = pts.length;
    for(let i=0;i<n;i++){
      const p = pts[i], q = pts[(i+1)%n];
      a += p.x*q.y - q.x*p.y;
    }
    return a * 0.5;
  }
  /** Reflex corner from vertex ring only (used while building a merged outline). */
  function isReflexCornerOnData(points, cornerIdx){
    const n = points.length;
    if(n<3) return false;
    const prev = points[(cornerIdx-1+n)%n], cur = points[cornerIdx], next = points[(cornerIdx+1)%n];
    const tin = {x: cur.x-prev.x, y: cur.y-prev.y};
    const tout = {x: next.x-cur.x, y: next.y-cur.y};
    const cross = tin.x*tout.y - tin.y*tout.x;
    const ccw = polygonSignedArea2(points) >= 0;
    return ccw ? cross < -1e-5 : cross > 1e-5;
  }
  function polygonSignedArea2(pts){
    if(!pts || pts.length<3) return 0;
    let a=0;
    for(let i=0;i<pts.length;i++){
      const p=pts[i], q=pts[(i+1)%pts.length];
      a += p.x*q.y - q.x*p.y;
    }
    return a*0.5;
  }
  /** Reflex (concave) corner on a closed boundary — offset miters fold inward here. */
  function isReflexCorner(shape, cornerIdx){
    if(!shape || !shape.closed) return false;
    const n = shape.points.length;
    const sc = segCount(shape);
    const prevEdge = (cornerIdx - 1 + n) % n;
    const nextEdge = cornerIdx;
    if(prevEdge >= sc || nextEdge >= sc) return false;
    const pIn0 = edgePointAndNormal(shape, prevEdge, 0.88).point;
    const pIn1 = edgePointAndNormal(shape, prevEdge, 1).point;
    const pOut0 = edgePointAndNormal(shape, nextEdge, 0).point;
    const pOut1 = edgePointAndNormal(shape, nextEdge, Math.min(0.12, 1)).point;
    const tin = {x: pIn1.x-pIn0.x, y: pIn1.y-pIn0.y};
    const tout = {x: pOut1.x-pOut0.x, y: pOut1.y-pOut0.y};
    const cross = tin.x*tout.y - tin.y*tout.x;
    const ccw = shapeBoundarySignedArea(shape) >= 0;
    return ccw ? cross < -1e-5 : cross > 1e-5;
  }
  /** Add-dart leg positions on the edge; apex points into the piece (opposite outward normal). */
  function dartGeometryOnEdge(shape, edgeIdx, distCm, intakeCm, lengthCm){
    if(!shape || edgeIdx==null) return null;
    const edgeLenCm = pxToCm(edgeArcLengthPx(shape, edgeIdx));
    const distCmClamped = Math.max(0, Math.min(edgeLenCm, distCm));
    const distPx = cmToPx(distCmClamped);
    const halfIntakePx = cmToPx(intakeCm) / 2;
    const lengthPx = cmToPx(lengthCm);
    const edgePx = edgeArcLengthPx(shape, edgeIdx);
    const tA = tFromArcLengthPx(shape, edgeIdx, Math.max(0, distPx - halfIntakePx));
    const tB = tFromArcLengthPx(shape, edgeIdx, Math.min(edgePx, distPx + halfIntakePx));
    const tCenter = tFromArcLengthPx(shape, edgeIdx, distPx);
    if(tA <= 0 || tB >= 1 || tA >= tB) return null;
    const legA = edgePointAndNormal(shape, edgeIdx, tA).point;
    const legB = edgePointAndNormal(shape, edgeIdx, tB).point;
    const centerData = edgePointAndNormalOutward(shape, edgeIdx, tCenter);
    const inward = (sign)=> ({
      x: centerData.point.x - sign * centerData.nx * lengthPx,
      y: centerData.point.y - sign * centerData.ny * lengthPx,
    });
    let tip = inward(1);
    const polyPts = (shape.closed && shape.segCurve && shape.segCurve.some(Boolean)) ? buildNetPath(shape) : shape.points;
    if(shape.closed && polyPts.length >= 3 && !pointInPolygon(tip, polyPts)){
      const alt = inward(-1);
      if(pointInPolygon(alt, polyPts)) tip = alt;
    }
    return {legA, legB, tip, edgeIdx, tA, tB};
  }
  /** After add-dart splits one edge into four, carry seam/grade/notch metadata from the source piece. */
  function applyDartInsertArraysFromSource(src, ns, splitEdgeIdx){
    padClosedShapeSegments(src);
    padClosedShapeSegments(ns);
    const n = src.points.length;
    const insertAt = splitEdgeIdx + 1;
    const spliceArr = (arr, fill)=>{
      if(!arr) return undefined;
      const out = arr.slice(0, insertAt);
      for(let j = 0; j < 3; j++) out.push(typeof fill === 'function' ? fill(j) : fill);
      for(let k = insertAt; k < n; k++) out.push(arr[k]);
      return out;
    };
    ns.pointGrades = spliceArr(src.pointGrades, () => emptyPointGrade());
    ensureGradePointExcluded(src);
    ns.pointGradeExcluded = spliceArr(src.pointGradeExcluded, false);
    ensurePointGradeSamples(src);
    ns.pointGradeSamples = spliceArr(src.pointGradeSamples, j => ({
      x: ns.points[insertAt + j].x,
      y: ns.points[insertAt + j].y,
    }));
    ensurePointGradeBridge(src);
    ns.pointGradeBridge = spliceArr(src.pointGradeBridge, null);
    if(src.cornerStyles) ns.cornerStyles = spliceArr(src.cornerStyles, 'miter');
    padClosedShapeSegments(src);
    const seamOnEdge = (src.edgeSeam && src.edgeSeam[splitEdgeIdx]) || null;
    const sc = ns.segCurve.length;
    ns.edgeSeam = new Array(sc).fill(null);
    for(let e = 0; e < sc; e++){
      if(e < splitEdgeIdx) ns.edgeSeam[e] = src.edgeSeam && src.edgeSeam[e] != null ? src.edgeSeam[e] : null;
      else if(e < splitEdgeIdx + 4) ns.edgeSeam[e] = seamOnEdge;
      else ns.edgeSeam[e] = src.edgeSeam && src.edgeSeam[e - 3] != null ? src.edgeSeam[e - 3] : null;
    }
    ns.notches = (src.notches || []).map(nt => {
      const copy = {...nt, id: nt.id || uid()};
      if(copy.edgeIndex > splitEdgeIdx) copy.edgeIndex += 3;
      return copy;
    });
    ns.internalLines = src.internalLines ? JSON.parse(JSON.stringify(src.internalLines)) : [];
    ns.buttonPoints = src.buttonPoints
      ? src.buttonPoints.map(bp => ({
        ...bp,
        pointGrade: bp.pointGrade ? bp.pointGrade.map(g => ({...g})) : emptyPointGrade(),
      }))
      : [];
    ns.grainline = src.grainline
      ? {A: {...src.grainline.A}, B: {...src.grainline.B}}
      : ns.grainline;
    if(src.foldEdge != null) ns.foldEdge = src.foldEdge > splitEdgeIdx ? src.foldEdge + 3 : src.foldEdge;
    ns.fillColor = src.fillColor;
    ns.strokeWidth = src.strokeWidth;
    ns.fillOpacity = src.fillOpacity;
    ns.lineDash = src.lineDash;
    ns.independentSelect = src.independentSelect;
    if(src.foldInfo) ns.foldInfo = {...src.foldInfo};
  }
  /** Walk corner indices along a closed ring from `from` until `stop` (inclusive). */
  function dartRingWalkIndices(from, stop, n){
    const out = [];
    for(let k = from, guard = 0; guard <= n; guard++){
      out.push(k);
      if(k === stop) break;
      k = (k + 1) % n;
    }
    if(!out.length || out[out.length - 1] !== stop) return null;
    return out;
  }
  /** Remap per-vertex arrays after slash-and-rotate transfer (same ring walk as reference HTML). */
  function applyDartTransferArraysFromSource(src, ns, arrayA, arrayB, tipIdx){
    ensureGradePointExcluded(src);
    ensurePointGradeSamples(src);
    ensurePointGradeBridge(src);
    const pick = (arr, idx, fallback)=>{
      if(!arr || idx == null) return typeof fallback === 'function' ? fallback() : fallback;
      const v = arr[idx];
      if(v == null && typeof fallback === 'function') return fallback();
      if(Array.isArray(v)) return v.map(x=>({...x}));
      if(v && typeof v === 'object' && !Array.isArray(v)) return {...v};
      return v != null ? v : (typeof fallback === 'function' ? fallback() : fallback);
    };
    const oldForNew = [];
    arrayB.forEach((k,j)=>{ oldForNew[j] = k; });
    oldForNew[arrayB.length] = tipIdx;
    for(let j = 0; j < arrayA.length - 1; j++) oldForNew[arrayB.length + 1 + j] = arrayA[j];
    ns.pointGrades = oldForNew.map(k => pick(src.pointGrades, k, emptyPointGrade));
    ns.pointGradeExcluded = oldForNew.map(k => !!(src.pointGradeExcluded && src.pointGradeExcluded[k]));
    ns.pointGradeSamples = oldForNew.map((k, ni) => {
      const p = ns.points[ni];
      const s = src.pointGradeSamples && src.pointGradeSamples[k];
      return s ? {...s} : {x:p.x, y:p.y};
    });
    ns.pointGradeBridge = oldForNew.map(k => src.pointGradeBridge ? src.pointGradeBridge[k] : null);
    if(src.cornerStyles) ns.cornerStyles = oldForNew.map(k => src.cornerStyles[k] || 'miter');
    if(src.edgeSeam && src.edgeSeam.length === segCount(src)){
      const sc = ns.segCurve.length;
      ns.edgeSeam = new Array(sc).fill(null);
      const nv = oldForNew.length;
      for(let e = 0; e < sc; e++){
        const a = oldForNew[e];
        const b = oldForNew[(e + 1) % nv];
        const wasEdge = adjacentEdgeIndex(src, a, b);
        ns.edgeSeam[e] = wasEdge != null && src.edgeSeam[wasEdge] ? {...src.edgeSeam[wasEdge]} : null;
      }
    }
    if(src.foldEdge != null){
      const fa = src.foldEdge;
      const fb = (fa + 1) % src.points.length;
      for(let e = 0; e < ns.segCurve.length; e++){
        const na = oldForNew[e];
        const nb = oldForNew[(e + 1) % oldForNew.length];
        if(na === fa && nb === fb){ ns.foldEdge = e; break; }
      }
    }
    ns.notches = (src.notches || []).map(nt => {
      const copy = {...nt, id: nt.id || uid()};
      if(nt.cornerIndex != null){
        const ni = oldForNew.indexOf(nt.cornerIndex);
        if(ni >= 0) copy.cornerIndex = ni;
      }
      if(nt.edgeIndex != null){
        const ea = nt.edgeIndex;
        const eb = (ea + 1) % src.points.length;
        for(let e = 0; e < ns.segCurve.length; e++){
          const oa = oldForNew[e % oldForNew.length];
          const ob = oldForNew[(e + 1) % oldForNew.length];
          if(adjacentEdgeIndex(src, oa, ob) === ea
            || adjacentEdgeIndex(src, ob, oa) === ea){ copy.edgeIndex = e; break; }
        }
      }
      return copy;
    });
  }
  function carryDartPieceStyle(src, ns){
    ns.label = src.label;
    ns.color = src.color;
    ns.pieceInfo = {...src.pieceInfo};
    ns.fillColor = src.fillColor;
    ns.strokeWidth = src.strokeWidth;
    ns.fillOpacity = src.fillOpacity;
    ns.lineDash = src.lineDash;
    ns.independentSelect = src.independentSelect;
    ns.grainline = src.grainline
      ? {A: {...src.grainline.A}, B: {...src.grainline.B}}
      : ns.grainline;
    ns.internalLines = src.internalLines ? JSON.parse(JSON.stringify(src.internalLines)) : [];
    ns.buttonPoints = src.buttonPoints ? src.buttonPoints.map(bp => ({...bp})) : [];
    ns.notches = src.notches ? src.notches.map(nt => ({...nt})) : [];
    if(src.foldEdge != null) ns.foldEdge = src.foldEdge;
    if(src.foldInfo) ns.foldInfo = {...src.foldInfo};
  }
  /**
   * Outward normal from boundary winding only.
   * Right-hand normal of the tangent is outward for a positive-area (CCW in this y-down
   * coordinate system) outline and inward for the opposite winding — flip that case once.
   * Do not flip per sample toward the centroid: concave scallops and notches point
   * toward the centroid and were being pushed back into the piece.
   */
  function samplePointTangentOnPolyline(pts, t){
    if(!pts || pts.length < 2) return null;
    const lens = [0];
    for(let i=1;i<pts.length;i++) lens.push(lens[i-1] + dist(pts[i-1], pts[i]));
    const total = lens[lens.length-1] || 1;
    const target = Math.max(0, Math.min(1, t)) * total;
    let i = 1;
    while(i < pts.length && lens[i] < target) i++;
    if(i >= pts.length) i = pts.length - 1;
    const i0 = Math.max(0, i - 1);
    const segLen = lens[i] - lens[i0] || 1;
    const u = Math.max(0, Math.min(1, (target - lens[i0]) / segLen));
    const a = pts[i0], b = pts[i];
    const dx = b.x - a.x, dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    return {point:{x:a.x + dx*u, y:a.y + dy*u}, tx:dx/len, ty:dy/len};
  }
  function buildBridgeBoundaryPointSeries(shape, edgeIdx){
    const bridges = shape.fullPatternBridges;
    const G = shape.fullPatternSource;
    if(!bridges || !G || edgeIdx < 0 || edgeIdx >= bridges.length || !bridges[edgeIdx]) return null;
    if(!shape._bridgeBoundaryCache) shape._bridgeBoundaryCache = {};
    if(shape._bridgeBoundaryCache[edgeIdx]) return shape._bridgeBoundaryCache[edgeIdx];
    const br = bridges[edgeIdx];
    const pseudo = {points: G.srcPoints, closed: true};
    const path = shortBoundaryPathIndices(pseudo, br.fromV, br.toV);
    if(path.length < 2){
      shape._bridgeBoundaryCache[edgeIdx] = null;
      return null;
    }
    const mirrorSet = new Set(br.mirrorEdges || []);
    let out = [];
    for(let j=0;j<path.length-1;j++){
      const va = path[j], vb = path[j+1];
      let ei = adjacentEdgeIndex(pseudo, va, vb);
      let rev = false;
      if(ei == null){ ei = adjacentEdgeIndex(pseudo, vb, va); rev = true; }
      if(ei == null) continue;
      const mini = seamMiniShapeFromSourceEdge(G, ei, mirrorSet.has(ei), rev);
      const ts = flattenEdgeTsForOffset(mini, 0, cmToPxAbs(0.35));
      for(let ti=0;ti<ts.length;ti++){
        const p = edgePointAndNormal(mini, 0, ts[ti]).point;
        if(!out.length) out.push(p);
        else if(dist(out[out.length-1], p) > cmToPxAbs(0.008)) out.push(p);
      }
    }
    shape._bridgeBoundaryCache[edgeIdx] = out.length >= 2 ? out : null;
    return shape._bridgeBoundaryCache[edgeIdx];
  }
  function edgePointAndNormalOutward(shape, edgeIdx, t){
    let geo = null;
    if(shape.fullPatternBridges && shape.fullPatternBridges[edgeIdx]){
      const arc = buildBridgeBoundaryPointSeries(shape, edgeIdx);
      const samp = arc && arc.length >= 2 ? samplePointTangentOnPolyline(arc, t) : null;
      if(samp){
        const len = Math.hypot(samp.tx, samp.ty) || 1;
        geo = {point:samp.point, nx:samp.ty/len, ny:-samp.tx/len, tx:samp.tx/len, ty:samp.ty/len};
      }
    }
    if(!geo) geo = edgePointAndNormal(shape, edgeIdx, t);
    let nx = geo.nx, ny = geo.ny;
    if(shape.closed && shapeBoundarySignedArea(shape) < 0){
      nx = -nx; ny = -ny;
    }
    return {...geo, nx, ny};
  }
  const DEBUG_SEAM_GEOMETRY = false;
  function seamDebugOn(){ return DEBUG_SEAM_GEOMETRY || (typeof window !== 'undefined' && !!window.wcsSeamDebug); }
  /** Closest point on one edge to `pos` — used by the Notch tool for edge/body clicks. */
  function findNearestPointOnEdge(shape, edgeIdx, pos){
    const [a,b] = edgeEndpoints(shape, edgeIdx);
    const curved = shape.segCurve[edgeIdx];
    const ctrl = curved ? edgeBezierControl(shape, edgeIdx) : null;
    const steps = curved ? 48 : 16;
    let bestT = 0, bestDist = Infinity;
    let acc = 0, prev = a;
    for(let k=1;k<=steps;k++){
      const t = k/steps;
      const p = curved ? bezierPoint(a,b,ctrl, t) : {x:a.x+(b.x-a.x)*t, y:a.y+(b.y-a.y)*t};
      const segLen = dist(prev,p);
      const d = dist(p,pos);
      if(d<bestDist){ bestDist = d; bestT = t; }
      acc += segLen;
      prev = p;
    }
    const bestArc = curved ? arcLengthPxAtT(shape, edgeIdx, bestT, steps) : dist(a,b)*bestT;
    return {t:bestT, arcPx:bestArc, dist:bestDist};
  }

  function resetTraceBuffer(){
    state.trace = {points:[], segCurve:[], segControl:[]};
    state.trace2LastRef = null;
    state.trace1LastCutlineRef = null;
  }
  function finishTraceFromPanel(closed){
    const tr = state.trace;
    if(tr.points.length < 2) return;
    const ns = newShape(tr.points, closed);
    ns.segCurve = tr.segCurve.slice(0, segCount(ns));
    while(ns.segCurve.length < segCount(ns)) ns.segCurve.push(false);
    ns.segControl = tr.segControl.slice(0, segCount(ns));
    while(ns.segControl.length < segCount(ns)) ns.segControl.push(null);
    ns.independentSelect = true;
    ns.label = state.tool==='trace2'
      ? (closed ? 'Trace 2 piece ' : 'Trace 2 line ')+ns.id
      : (closed ? 'Traced piece ' : 'Traced line ')+ns.id;
    state.shapes.push(ns);
    state.selectedShapeId = ns.id;
    state.selectedPointIndex = null;
    state.selectedEdge = null;
    state.selectedCorner = null;
    state.selectedCutline = null;
    state.multiSelect = [];
    resetTraceBuffer();
    state.tool = 'select';
    state.ribbonToolId = 'select';
    rightPanelTab = 'properties';
    const stage = getStage();
    if(stage) stage.style.cursor = '';
    render();
  }
  function undoTraceEdgeFromPanel(){
    const tr = state.trace;
    if(tr.points.length > 2){ tr.points.pop(); tr.segCurve.pop(); tr.segControl.pop(); }
    else { tr.points = []; tr.segCurve = []; tr.segControl = []; }
    trace2SyncLastRefFromTrace();
    if(state.tool==='trace2') trace1SyncLastCutlineRefFromTrace();
    render();
  }
  function traceCanvasClick(pos, target, altKey){
    const preferUnder = !!altKey;
    if(target && target.getAttribute){
      const ptShapeId = target.getAttribute('data-shape-point');
      if(ptShapeId!==null && target.hasAttribute('data-point-index')){
        const shape = shapeById(+ptShapeId);
        const idx = +target.getAttribute('data-point-index');
        if(shape && shape.points[idx]){
          const ref = trace2RefFromVertex(+ptShapeId, idx, state.trace2LastRef);
          const forced = ref ? {point:{...shape.points[idx]}, ref} : null;
          if(state.tool==='trace2') trace2HandleClick(pos, target, forced, preferUnder);
          else trace1HandleBoundaryClick(pos, target, forced, preferUnder);
          return;
        }
      }
      const clShapeId = target.getAttribute('data-shape-cutline');
      if(state.tool==='trace2' && clShapeId!==null && target.hasAttribute('data-cutline-index')){
        trace1HandleCutlineClick(+clShapeId, +target.getAttribute('data-cutline-index'), pos);
        return;
      }
    }
    if(state.tool==='trace2') trace2HandleClick(pos, target, undefined, preferUnder);
    else trace1HandleBoundaryClick(pos, target, undefined, preferUnder);
  }

  function segmentIntersectParams(a, b, c, d){
    const denom = (b.x-a.x)*(d.y-c.y) - (b.y-a.y)*(d.x-c.x);
    if(Math.abs(denom) < 1e-9) return null;
    const t = ((c.x-a.x)*(d.y-c.y) - (c.y-a.y)*(d.x-c.x)) / denom;
    const u = ((c.x-a.x)*(b.y-a.y) - (c.y-a.y)*(b.x-a.x)) / denom;
    if(t < -1e-5 || t > 1+1e-5 || u < -1e-5 || u > 1+1e-5) return null;
    return {t, u};
  }

  function trace2CollectIntersections(){
    const out = [];
    const shapes = state.shapes;
    for(let ai=0; ai<shapes.length; ai++){
      for(let bi=ai+1; bi<shapes.length; bi++){
        const A = shapes[ai], B = shapes[bi];
        const scA = segCount(A), scB = segCount(B);
        for(let i=0;i<scA;i++){
          const [a0,a1] = edgeEndpoints(A,i);
          for(let j=0;j<scB;j++){
            const [b0,b1] = edgeEndpoints(B,j);
            const hit = segmentIntersectParams(a0,a1,b0,b1);
            if(!hit) continue;
            if(hit.t <= 0.008 || hit.t >= 0.992 || hit.u <= 0.008 || hit.u >= 0.992) continue;
            const point = {x:a0.x+hit.t*(a1.x-a0.x), y:a0.y+hit.t*(a1.y-a0.y)};
            out.push({point, refs:[
              {shapeId:A.id, edgeIdx:i, t:hit.t},
              {shapeId:B.id, edgeIdx:j, t:hit.u},
            ]});
          }
        }
      }
    }
    return out;
  }

  /** Overlap crossings — only for jumping between two pieces while a trace is in progress. */
  function trace2IxIsBridgeCandidate(ix, lastRef){
    if(!lastRef) return false;
    const onLast = ix.refs.some(r=>r.shapeId===lastRef.shapeId);
    const onOther = ix.refs.some(r=>r.shapeId!==lastRef.shapeId);
    return onLast && onOther;
  }

  function trace2IntersectionsForUi(){
    return [];
  }

  function trace2RefFromVertex(shapeId, pointIndex, lastRef){
    const shape = shapeById(shapeId);
    if(!shape) return null;
    const sc = segCount(shape);
    const idx = pointIndex % sc;
    const prev = (idx - 1 + sc) % sc;
    if(lastRef && lastRef.shapeId === shapeId){
      if(lastRef.edgeIdx === prev && lastRef.t > 0.35)
        return {shapeId, edgeIdx: prev, t: 1};
      if(lastRef.edgeIdx === idx && lastRef.t < 0.65)
        return {shapeId, edgeIdx: idx, t: 0};
    }
    return {shapeId, edgeIdx: idx, t: 0};
  }

  function trace2NormalizeEdgeRef(shape, edgeIdx, t, lastRef){
    const vTol = 0.025;
    if(t < vTol) t = 0;
    else if(t > 1 - vTol) t = 1;
    if(t === 0) return trace2RefFromVertex(shape.id, edgeIdx, lastRef);
    if(t === 1) return trace2RefFromVertex(shape.id, (edgeIdx + 1) % segCount(shape), lastRef);
    return {shapeId: shape.id, edgeIdx, t};
  }

  function trace2PickEdgeAt(pos, preferUnder){
    let best = null;
    state.shapes.forEach((s, z)=>{
      const pick = pickEdgeForNotchTool(s, pos);
      if(!pick) return;
      const cand = {shapeId:s.id, edgeIndex:pick.edgeIndex, t:pick.t, dist:pick.dist, z};
      if(!best || cand.dist < best.dist - 0.4) best = cand;
      else if(Math.abs(cand.dist - best.dist) <= 0.6){
        if(preferUnder && cand.z < best.z) best = cand;
        else if(state.trace2LastRef && cand.shapeId !== state.trace2LastRef.shapeId && best.shapeId === state.trace2LastRef.shapeId) best = cand;
        else if(!preferUnder && state.trace2LastRef && cand.shapeId !== state.trace2LastRef.shapeId && best.shapeId === state.trace2LastRef.shapeId) best = cand;
      }
    });
    return best;
  }

  function trace2PickNearestVertex(pos, maxPx, preferUnder){
    const hits = [];
    state.shapes.forEach((s, z)=>{
      s.points.forEach((p, idx)=>{
        const d = dist(p, pos);
        if(d <= maxPx) hits.push({shapeId:s.id, index:idx, point:p, dist:d, z});
      });
    });
    if(!hits.length) return null;
    hits.sort((a,b)=> a.dist - b.dist);
    const bestD = hits[0].dist;
    const tied = hits.filter(h=> h.dist <= bestD + 0.4);
    if(preferUnder) return tied.reduce((a,b)=> (a.z < b.z ? a : b));
    if(state.trace2LastRef){
      const other = tied.find(h=> h.shapeId !== state.trace2LastRef.shapeId);
      if(other) return other;
    }
    return tied[0];
  }

  function trace2Snap(pos, preferUnder){
    const vertSnap = cmToPxAbs(1.2);
    const edgeSnap = cmToPx(2.2);
    const nearV = trace2PickNearestVertex(pos, vertSnap, preferUnder);
    if(nearV){
      const ref = trace2RefFromVertex(nearV.shapeId, nearV.index, state.trace2LastRef);
      return {point:{...nearV.point}, ref};
    }
    const pick = trace2PickEdgeAt(pos, preferUnder);
    if(!pick || pick.dist > edgeSnap) return null;
    const shape = shapeById(pick.shapeId);
    const edgeIdx = pick.edgeIndex;
    const ref = trace2NormalizeEdgeRef(shape, edgeIdx, pick.t, state.trace2LastRef);
    const point = edgePointAndNormal(shape, ref.edgeIdx, ref.t).point;
    return {point, ref};
  }

  function trace2PushChain(pts){
    const tr = state.trace;
    pts.forEach(p=>{
      if(tr.points.length && dist(tr.points[tr.points.length-1], p) < 0.08) return;
      if(tr.points.length){
        tr.segCurve.push(false);
        tr.segControl.push(null);
      }
      tr.points.push({x:p.x, y:p.y});
    });
  }

  function trace1CloneControl(c){
    if(!c) return null;
    return Array.isArray(c) ? [{...c[0]},{...c[1]}] : {...c};
  }

  function trace1AppendChain(pts, segCurves, segControls){
    const tr = state.trace;
    if(tr.points.length===0){
      pts.forEach(p=>tr.points.push({...p}));
      segCurves.forEach(c=>tr.segCurve.push(c));
      segControls.forEach(c=>tr.segControl.push(trace1CloneControl(c)));
      return true;
    }
    const last = tr.points[tr.points.length-1];
    const first = pts[0], end = pts[pts.length-1];
    const CONNECT_SNAP = cmToPxAbs(1);
    let ptsOrdered, curvesOrdered, controlsOrdered;
    if(dist(last,first)<CONNECT_SNAP){ ptsOrdered=pts; curvesOrdered=segCurves; controlsOrdered=segControls; }
    else if(dist(last,end)<CONNECT_SNAP){
      ptsOrdered = pts.slice().reverse();
      curvesOrdered = segCurves.slice().reverse();
      controlsOrdered = segControls.slice().reverse().map(c=> Array.isArray(c) ? [c[1],c[0]] : c);
    } else {
      alert('That line doesn\'t connect to the end of your current trace — click a line that shares a point with it.');
      return false;
    }
    for(let k=1;k<ptsOrdered.length;k++){
      tr.points.push({...ptsOrdered[k]});
      tr.segCurve.push(curvesOrdered[k-1]);
      tr.segControl.push(trace1CloneControl(controlsOrdered[k-1]));
    }
    return true;
  }

  function trace1AppendFullEdge(shape, edgeIdx){
    const [a,b] = edgeEndpoints(shape, edgeIdx);
    if(shape.segCurve[edgeIdx]) ensureEdgeCubicControl(shape, edgeIdx);
    trace1AppendChain([a,b], [!!shape.segCurve[edgeIdx]], [shape.segControl[edgeIdx]||null]);
  }

  function trace1AppendEdgeSpan(shape, edgeIdx, t0, t1){
    if(Math.abs(t0-t1) < 1e-5) return;
    if(t0 > t1){ const tmp=t0; t0=t1; t1=tmp; }
    if(Math.abs(t0-t1) > 0.9999){ trace1AppendFullEdge(shape, edgeIdx); return; }
    const [a,b] = edgeEndpoints(shape, edgeIdx);
    if(shape.segCurve[edgeIdx]){
      ensureEdgeCubicControl(shape, edgeIdx);
      const sub = traceBezierSubspan(a, shape.segControl[edgeIdx], b, t0, t1);
      if(!sub) return;
      trace1AppendChain([sub.p0, sub.p1], [true], [sub.ctrl]);
    } else {
      const p0 = edgePointAndNormal(shape, edgeIdx, t0).point;
      const p1 = edgePointAndNormal(shape, edgeIdx, t1).point;
      trace1AppendChain([p0,p1], [false], [null]);
    }
  }

  function trace1AppendOnShape(shape, fromRef, toRef){
    if(!shape || !fromRef || !toRef) return;
    if(fromRef.edgeIdx === toRef.edgeIdx){
      trace1AppendEdgeSpan(shape, fromRef.edgeIdx, fromRef.t, toRef.t);
      return;
    }
    const fwd = trace2WalkParts(shape, fromRef, toRef, true);
    const bwd = trace2WalkParts(shape, fromRef, toRef, false);
    const parts = trace2PartsLength(shape, fwd) <= trace2PartsLength(shape, bwd) ? fwd : bwd;
    parts.forEach(p=> trace1AppendEdgeSpan(shape, p.edge, p.t0, p.t1));
  }

  function trace2AppendAlongEdge(shape, edgeIdx, t0, t1){
    trace1AppendEdgeSpan(shape, edgeIdx, t0, t1);
  }

  function trace2WalkParts(shape, fromRef, toRef, forward){
    const sc = segCount(shape);
    if(fromRef.edgeIdx === toRef.edgeIdx) return [{edge:fromRef.edgeIdx, t0:fromRef.t, t1:toRef.t}];
    const parts = [];
    if(forward){
      parts.push({edge:fromRef.edgeIdx, t0:fromRef.t, t1:1});
      let e = (fromRef.edgeIdx+1) % sc;
      let guard = 0;
      while(e !== toRef.edgeIdx && guard++ < sc+2){
        parts.push({edge:e, t0:0, t1:1});
        e = (e+1) % sc;
      }
      parts.push({edge:toRef.edgeIdx, t0:0, t1:toRef.t});
    } else {
      parts.push({edge:fromRef.edgeIdx, t0:fromRef.t, t1:0});
      let e = (fromRef.edgeIdx-1+sc) % sc;
      let guard = 0;
      while(e !== toRef.edgeIdx && guard++ < sc+2){
        parts.push({edge:e, t0:1, t1:0});
        e = (e-1+sc) % sc;
      }
      parts.push({edge:toRef.edgeIdx, t0:1, t1:toRef.t});
    }
    return parts;
  }

  function trace2PartsLength(shape, parts){
    let len = 0;
    parts.forEach(p=> len += trace2EdgeSpanLength(shape, p.edge, p.t0, p.t1));
    return len;
  }

  function trace2EdgeSpanLength(shape, edgeIdx, t0, t1){
    const steps = shape.segCurve[edgeIdx] ? 14 : 1;
    let acc = 0, prev = edgePointAndNormal(shape, edgeIdx, t0).point;
    for(let k=1;k<=steps;k++){
      const t = t0 + (t1-t0)*k/steps;
      const p = edgePointAndNormal(shape, edgeIdx, t).point;
      acc += dist(prev, p);
      prev = p;
    }
    return acc;
  }

  function trace2SyncLastRefFromTrace(){
    if(!state.trace.points.length){ state.trace2LastRef = null; return; }
    const p = state.trace.points[state.trace.points.length-1];
    const snap = trace2Snap(p, false);
    state.trace2LastRef = snap ? snap.ref : null;
  }

  function cutlineSegmentCtrl(line, seg){
    const a = line.points[seg], b = line.points[seg+1];
    const curved = !!(line.segCurve && line.segCurve[seg]);
    if(!curved) return null;
    let ctrl = line.segControl && line.segControl[seg];
    if(!ctrl) return straightQuadraticControl(a,b);
    if(!Array.isArray(ctrl)){
      const q = ctrl;
      return [
        {x: a.x+2/3*(q.x-a.x), y: a.y+2/3*(q.y-a.y)},
        {x: b.x+2/3*(q.x-b.x), y: b.y+2/3*(q.y-b.y)}
      ];
    }
    return ctrl;
  }

  function findNearestOnCutline(line, pos){
    let best = null;
    for(let si=0; si<line.points.length-1; si++){
      const a = line.points[si], b = line.points[si+1];
      const curved = !!(line.segCurve && line.segCurve[si]);
      const ctrl = curved ? cutlineSegmentCtrl(line, si) : null;
      const steps = curved ? 48 : 16;
      for(let k=0;k<=steps;k++){
        const t = k/steps;
        const p = curved ? bezierPoint(a,b,ctrl,t) : {x:a.x+(b.x-a.x)*t, y:a.y+(b.y-a.y)*t};
        const d = dist(p,pos);
        if(!best || d<best.dist) best = {seg:si, t, point:{x:p.x,y:p.y}, dist:d};
      }
    }
    return best;
  }

  function trace1AppendAlongCutlineSegment(line, seg, t0, t1){
    if(Math.abs(t0-t1) < 1e-5) return;
    if(t0 > t1){ const tmp=t0; t0=t1; t1=tmp; }
    const a = line.points[seg], b = line.points[seg+1];
    const curved = !!(line.segCurve && line.segCurve[seg]);
    const ctrl = curved ? cutlineSegmentCtrl(line, seg) : null;
    if(Math.abs(t0-t1) > 0.9999){
      trace1AppendChain([a,b], [curved], [curved ? ctrl : null]);
      return;
    }
    const p0 = curved ? bezierPoint(a,b,ctrl,t0) : {x:a.x+(b.x-a.x)*t0, y:a.y+(b.y-a.y)*t0};
    const p1 = curved ? bezierPoint(a,b,ctrl,t1) : {x:a.x+(b.x-a.x)*t1, y:a.y+(b.y-a.y)*t1};
    trace1AppendChain([p0,p1], [curved], [curved ? ctrl : null]);
  }

  function trace1WalkCutlineParts(line, fromRef, toRef, forward){
    if(fromRef.seg === toRef.seg) return [{seg:fromRef.seg, t0:fromRef.t, t1:toRef.t}];
    const parts = [];
    if(forward){
      if(fromRef.seg <= toRef.seg){
        parts.push({seg:fromRef.seg, t0:fromRef.t, t1:1});
        for(let s=fromRef.seg+1;s<toRef.seg;s++) parts.push({seg:s, t0:0, t1:1});
        parts.push({seg:toRef.seg, t0:0, t1:toRef.t});
      } else {
        return trace1WalkCutlineParts(line, fromRef, toRef, false);
      }
    } else if(fromRef.seg >= toRef.seg){
      parts.push({seg:fromRef.seg, t0:fromRef.t, t1:0});
      for(let s=fromRef.seg-1;s>toRef.seg;s--) parts.push({seg:s, t0:1, t1:0});
      parts.push({seg:toRef.seg, t0:1, t1:toRef.t});
    } else {
      return trace1WalkCutlineParts(line, fromRef, toRef, true);
    }
    return parts;
  }

  function trace1CutlinePartsLength(line, parts){
    let len = 0;
    parts.forEach(p=>{
      const a = line.points[p.seg], b = line.points[p.seg+1];
      const curved = !!(line.segCurve && line.segCurve[p.seg]);
      const ctrl = curved ? cutlineSegmentCtrl(line, p.seg) : null;
      const steps = curved ? 14 : 1;
      let prev = curved
        ? bezierPoint(a,b,ctrl,p.t0)
        : {x:a.x+(b.x-a.x)*p.t0, y:a.y+(b.y-a.y)*p.t0};
      for(let k=1;k<=steps;k++){
        const t = p.t0 + (p.t1-p.t0)*k/steps;
        const pt = curved ? bezierPoint(a,b,ctrl,t) : {x:a.x+(b.x-a.x)*t, y:a.y+(b.y-a.y)*t};
        len += dist(prev, pt);
        prev = pt;
      }
    });
    return len;
  }

  function trace1SyncLastCutlineRefFromTrace(){
    const ref = state.trace1LastCutlineRef;
    if(!ref || !state.trace.points.length){ state.trace1LastCutlineRef = null; return; }
    const p = state.trace.points[state.trace.points.length-1];
    const shape = shapeById(ref.shapeId);
    const line = shape && shape.internalLines && shape.internalLines[ref.lineIdx];
    if(!line){ state.trace1LastCutlineRef = null; return; }
    const pick = findNearestOnCutline(line, p);
    if(pick && pick.dist <= cmToPxAbs(1.2)){
      state.trace1LastCutlineRef = {shapeId:ref.shapeId, lineIdx:ref.lineIdx, seg:pick.seg, t:pick.t};
    } else state.trace1LastCutlineRef = null;
  }

  function trace1HandleCutlineClick(shapeId, lineIdx, pos){
    const shape = shapeById(shapeId);
    const line = shape && shape.internalLines && shape.internalLines[lineIdx];
    if(!line || line.points.length<2) return;
    const pick = findNearestOnCutline(line, pos);
    if(!pick) return;
    const snapRef = {shapeId, lineIdx, seg:pick.seg, t:pick.t};
    const tr = state.trace;
    const CONNECT = cmToPxAbs(1);
    const lastCut = state.trace1LastCutlineRef;
    const lastEdge = state.trace2LastRef;

    if(!tr.points.length){
      tr.points.push({...pick.point});
      state.trace1LastCutlineRef = snapRef;
      state.trace2LastRef = null;
      return;
    }

    const lastPt = tr.points[tr.points.length-1];

    if(lastEdge && !lastCut){
      if(dist(lastPt, pick.point) <= CONNECT){
        state.trace1LastCutlineRef = snapRef;
        state.trace2LastRef = null;
        return;
      }
      trace2PushChain([pick.point]);
      state.trace1LastCutlineRef = snapRef;
      state.trace2LastRef = null;
      return;
    }

    if(!lastCut){
      trace2PushChain([pick.point]);
      state.trace1LastCutlineRef = snapRef;
      state.trace2LastRef = null;
      return;
    }

    if(lastCut.shapeId !== shapeId || lastCut.lineIdx !== lineIdx){
      if(dist(lastPt, pick.point) <= CONNECT){
        state.trace1LastCutlineRef = snapRef;
        state.trace2LastRef = null;
        return;
      }
      trace2PushChain([pick.point]);
      state.trace1LastCutlineRef = snapRef;
      state.trace2LastRef = null;
      return;
    }

    if(lastCut.seg === snapRef.seg){
      trace1AppendAlongCutlineSegment(line, lastCut.seg, lastCut.t, snapRef.t);
    } else {
      const fwd = trace1WalkCutlineParts(line, lastCut, snapRef, true);
      const bwd = trace1WalkCutlineParts(line, lastCut, snapRef, false);
      const parts = trace1CutlinePartsLength(line, fwd) <= trace1CutlinePartsLength(line, bwd) ? fwd : bwd;
      parts.forEach(p=> trace1AppendAlongCutlineSegment(line, p.seg, p.t0, p.t1));
    }
    state.trace1LastCutlineRef = snapRef;
    state.trace2LastRef = null;
  }

  function trace2AppendOnShape(shape, fromRef, toRef){
    trace1AppendOnShape(shape, fromRef, toRef);
  }

  function trace2JunctionsBetween(idA, idB){
    return trace2CollectIntersections().filter(ix =>
      ix.refs.some(r=>r.shapeId===idA) && ix.refs.some(r=>r.shapeId===idB)
    );
  }

  function trace2PickBridgeJunction(lastRef, snap, lastPt){
    const jxs = trace2JunctionsBetween(lastRef.shapeId, snap.ref.shapeId);
    if(!jxs.length) return null;
    let best = null, bestScore = Infinity;
    jxs.forEach(ix=>{
      const score = dist(ix.point, snap.point) + dist(ix.point, lastPt) * 0.4;
      if(score < bestScore){ bestScore = score; best = ix; }
    });
    return best;
  }

  function trace2SharedVertexBridge(lastRef, snap){
    const sa = shapeById(lastRef.shapeId), sb = shapeById(snap.ref.shapeId);
    if(!sa || !sb) return false;
    const tol = cmToPxAbs(2.2);
    for(let ia=0; ia<sa.points.length; ia++){
      const pa = sa.points[ia];
      if(dist(snap.point, pa) > tol) continue;
      for(let ib=0; ib<sb.points.length; ib++){
        if(dist(pa, sb.points[ib]) > cmToPxAbs(0.2)) continue;
        const refA = trace2RefFromVertex(lastRef.shapeId, ia, lastRef);
        const refB = trace2RefFromVertex(snap.ref.shapeId, ib, snap.ref);
        if(!refA || !refB) continue;
        trace2AppendOnShape(sa, lastRef, refA);
        if(dist(snap.point, pa) > 0.1) trace2AppendOnShape(sb, refB, snap.ref);
        state.trace2LastRef = snap.ref;
        return true;
      }
    }
    return false;
  }

  function trace2TryBridgeAcross(lastRef, snap, lastPt){
    const jx = trace2PickBridgeJunction(lastRef, snap, lastPt);
    if(jx){
      const refA = jx.refs.find(r=>r.shapeId===lastRef.shapeId);
      const refB = jx.refs.find(r=>r.shapeId===snap.ref.shapeId);
      if(refA && refB){
        trace2AppendOnShape(shapeById(lastRef.shapeId), lastRef, refA);
        if(dist(snap.point, jx.point) > 0.1 || refB.edgeIdx !== snap.ref.edgeIdx || Math.abs(refB.t - snap.ref.t) > 0.02){
          trace2AppendOnShape(shapeById(snap.ref.shapeId), refB, snap.ref);
        }
        state.trace2LastRef = snap.ref;
        return true;
      }
    }
    return trace2SharedVertexBridge(lastRef, snap);
  }

  function trace2SnapFromIx(ix){
    let ref = ix.refs[0];
    const trPts = state.trace.points;
    const ixSnap = cmToPxAbs(1.5);
    const alreadyAtIx = trPts.length && dist(trPts[trPts.length-1], ix.point) < ixSnap;
    if(alreadyAtIx && state.trace2LastRef){
      const other = ix.refs.find(r=>r.shapeId !== state.trace2LastRef.shapeId);
      if(other) ref = other;
      else ref = ix.refs.find(r=>r.shapeId===state.trace2LastRef.shapeId) || ref;
    } else if(state.trace2LastRef){
      const onLast = ix.refs.find(r=>r.shapeId===state.trace2LastRef.shapeId);
      if(onLast) ref = onLast;
    }
    return {point:{...ix.point}, ref};
  }

  function trace2HandleClick(pos, target, forcedSnap, preferUnder){
    if(target && target.getAttribute){
      const jxIdx = target.getAttribute('data-trace2-jx');
      if(jxIdx != null && state.trace2IxList && state.trace2IxList[+jxIdx]){
        forcedSnap = trace2SnapFromIx(state.trace2IxList[+jxIdx]);
        pos = forcedSnap.point;
      }
    }
    const snap = forcedSnap || trace2Snap(pos, !!preferUnder);
    if(!snap) return;
    state.trace1LastCutlineRef = null;
    const tr = state.trace;
    const lastRef = state.trace2LastRef;
    const CONNECT = cmToPxAbs(1);

    if(!tr.points.length){
      tr.points.push({...snap.point});
      state.trace2LastRef = snap.ref;
      return;
    }

    const lastPt = tr.points[tr.points.length-1];

    if(lastRef && lastRef.shapeId !== snap.ref.shapeId){
      if(dist(lastPt, snap.point) <= CONNECT){
        state.trace2LastRef = snap.ref;
        return;
      }
      if(trace2TryBridgeAcross(lastRef, snap, lastPt)) return;
      const stat = document.getElementById('statSel');
      if(stat) stat.textContent = 'Trace 2: Ctrl+click a teal junction dot, or a corner on the next piece where outlines meet.';
      return;
    }

    if(!lastRef){
      trace2PushChain([snap.point]);
      state.trace2LastRef = snap.ref;
      return;
    }

    const shape = shapeById(lastRef.shapeId);
    if(!shape) return;

    if(lastRef.edgeIdx === snap.ref.edgeIdx){
      trace2AppendAlongEdge(shape, lastRef.edgeIdx, lastRef.t, snap.ref.t);
    } else {
      const fwd = trace2WalkParts(shape, lastRef, snap.ref, true);
      const bwd = trace2WalkParts(shape, lastRef, snap.ref, false);
      const parts = trace2PartsLength(shape, fwd) <= trace2PartsLength(shape, bwd) ? fwd : bwd;
      parts.forEach(p=> trace2AppendAlongEdge(shape, p.edge, p.t0, p.t1));
    }
    state.trace2LastRef = snap.ref;
  }

  function trace1SharedVertexBridge(lastRef, snap){
    const sa = shapeById(lastRef.shapeId), sb = shapeById(snap.ref.shapeId);
    if(!sa || !sb) return false;
    const tol = cmToPxAbs(2.2);
    for(let ia=0; ia<sa.points.length; ia++){
      const pa = sa.points[ia];
      if(dist(snap.point, pa) > tol) continue;
      for(let ib=0; ib<sb.points.length; ib++){
        if(dist(pa, sb.points[ib]) > cmToPxAbs(0.2)) continue;
        const refA = trace2RefFromVertex(lastRef.shapeId, ia, lastRef);
        const refB = trace2RefFromVertex(snap.ref.shapeId, ib, snap.ref);
        if(!refA || !refB) continue;
        trace1AppendOnShape(sa, lastRef, refA);
        if(dist(snap.point, pa) > 0.1) trace1AppendOnShape(sb, refB, snap.ref);
        state.trace2LastRef = snap.ref;
        return true;
      }
    }
    return false;
  }

  function trace1TryBridgeAcross(lastRef, snap, lastPt){
    const jx = trace2PickBridgeJunction(lastRef, snap, lastPt);
    if(jx){
      const refA = jx.refs.find(r=>r.shapeId===lastRef.shapeId);
      const refB = jx.refs.find(r=>r.shapeId===snap.ref.shapeId);
      if(refA && refB){
        trace1AppendOnShape(shapeById(lastRef.shapeId), lastRef, refA);
        if(dist(snap.point, jx.point) > 0.1 || refB.edgeIdx !== snap.ref.edgeIdx || Math.abs(refB.t - snap.ref.t) > 0.02){
          trace1AppendOnShape(shapeById(snap.ref.shapeId), refB, snap.ref);
        }
        state.trace2LastRef = snap.ref;
        return true;
      }
    }
    return trace1SharedVertexBridge(lastRef, snap);
  }

  function trace1HandleBoundaryClick(pos, target, forcedSnap, preferUnder){
    if(target && target.getAttribute){
      const jxIdx = target.getAttribute('data-trace2-jx');
      if(jxIdx != null && state.trace2IxList && state.trace2IxList[+jxIdx]){
        forcedSnap = trace2SnapFromIx(state.trace2IxList[+jxIdx]);
        pos = forcedSnap.point;
      }
      const edgeShapeId = target.getAttribute('data-shape-edge');
      if(edgeShapeId!==null && target.hasAttribute('data-edge-index')){
        const srcShape = shapeById(+edgeShapeId);
        const idx = +target.getAttribute('data-edge-index');
        trace1AppendFullEdge(srcShape, idx);
        state.trace2LastRef = {shapeId:srcShape.id, edgeIdx:idx, t:1};
        state.trace1LastCutlineRef = null;
        return;
      }
    }
    const snap = forcedSnap || trace2Snap(pos, !!preferUnder);
    if(!snap) return;
    state.trace1LastCutlineRef = null;
    const tr = state.trace;
    const lastRef = state.trace2LastRef;
    const CONNECT = cmToPxAbs(1);

    if(!tr.points.length){
      tr.points.push({...snap.point});
      state.trace2LastRef = snap.ref;
      return;
    }

    const lastPt = tr.points[tr.points.length-1];

    if(lastRef && lastRef.shapeId !== snap.ref.shapeId){
      if(dist(lastPt, snap.point) <= CONNECT){
        state.trace2LastRef = snap.ref;
        return;
      }
      if(trace1TryBridgeAcross(lastRef, snap, lastPt)) return;
      const stat = document.getElementById('statSel');
      if(stat) stat.textContent = 'Trace: click a teal junction dot, or a corner on the next piece where outlines meet.';
      return;
    }

    if(!lastRef){
      trace2PushChain([snap.point]);
      state.trace2LastRef = snap.ref;
      return;
    }

    const shape = shapeById(lastRef.shapeId);
    if(!shape) return;

    if(lastRef.edgeIdx === snap.ref.edgeIdx){
      trace1AppendEdgeSpan(shape, lastRef.edgeIdx, lastRef.t, snap.ref.t);
    } else {
      trace1AppendOnShape(shape, lastRef, snap.ref);
    }
    state.trace2LastRef = snap.ref;
  }

  function pickVertexAtClick(pos, preferUnder){
    const maxV = cmToPxAbs(1.8);
    const hits = [];
    state.shapes.forEach((s, z)=>{
      if(s.mirrorOf) return;
      s.points.forEach((p, idx)=>{
        const d = dist(p, pos);
        if(d <= maxV) hits.push({shapeId:s.id, index:idx, dist:d, z});
      });
    });
    if(!hits.length) return null;
    hits.sort((a,b)=> a.dist - b.dist);
    const bestD = hits[0].dist;
    const close = hits.filter(h=> h.dist <= bestD + 0.45);
    if(preferUnder) return close.reduce((a,b)=> (a.z < b.z ? a : b));
    return close.reduce((a,b)=>{
      if(a.dist < b.dist - 0.01) return a;
      if(b.dist < a.dist - 0.01) return b;
      return a.z > b.z ? a : b;
    });
  }

  function pickEdgeAtClick(pos, preferUnder){
    let best = null;
    state.shapes.forEach((s, z)=>{
      if(s.mirrorOf) return;
      const ep = pickEdgeForNotchTool(s, pos);
      if(!ep) return;
      const cand = {shapeId:s.id, edgeIndex:ep.edgeIndex, dist:ep.dist, z};
      if(!best || cand.dist < best.dist - 0.35) best = cand;
      else if(Math.abs(cand.dist - best.dist) <= 0.5){
        if(preferUnder ? cand.z < best.z : cand.z > best.z) best = cand;
      }
    });
    return best;
  }

  function pointInPolygon(pt, ring){
    let inside = false;
    for(let i=0, j=ring.length-1; i<ring.length; j=i++){
      const xi=ring[i].x, yi=ring[i].y, xj=ring[j].x, yj=ring[j].y;
      if(((yi>pt.y)!==(yj>pt.y)) && (pt.x < (xj-xi)*(pt.y-yi)/(yj-yi)+xi)) inside = !inside;
    }
    return inside;
  }

  function pickShapeBodyAt(pos, preferUnder){
    const hits = [];
    state.shapes.forEach((s, z)=>{
      if(s.mirrorOf) return;
      if(s.closed && s.points.length>=3 && pointInPolygon(pos, s.points)) hits.push({shapeId:s.id, z});
    });
    if(!hits.length) return null;
    if(preferUnder) return hits.reduce((a,b)=> (a.z < b.z ? a : b));
    return hits.reduce((a,b)=> (a.z > b.z ? a : b));
  }

  /** Tools that need clicks on piece fill (interior), not just edges. */
  function pieceBodyPointerEventsForTool(tool, shape){
    if(tool==='align') return 'none';
    // Merged half-outlines use separate paths only — body fill must not steal clicks.
    // Internal cut lines have their own hit targets drawn above the body; keep fill clickable for move/select.
    if(shape.mergeHalves && shape.mergeHalves.length && (tool==='select' || tool==='move')) return 'none';
    if(!['select','button','dart','cutline','fillet','split','offset','fold','foldunfold','slash','mirror','seam','notch','transform','distribute','align','blend','marker'].includes(tool)) return 'none';
    return shape.closed ? 'visibleFill' : 'visibleStroke';
  }

  function resolvePieceInteriorShapeId(pos, target){
    if(target && target.getAttribute){
      const body = target.getAttribute('data-shape-body');
      if(body) return +body;
    }
    const pick = pickShapeBodyAt(pos, false);
    return pick ? pick.shapeId : null;
  }

  function pickButtonAtClick(pos, preferUnder, onlyShapeId){
    const maxPx = cmToPxAbs(1.35);
    let best = null;
    state.shapes.forEach((s, zi)=>{
      if(!s.buttonPoints || !s.buttonPoints.length) return;
      if(onlyShapeId != null && s.id !== onlyShapeId) return;
      const z = zi;
      s.buttonPoints.forEach((bp, bi)=>{
        const d = dist(bp, pos);
        if(d > maxPx) return;
        const cand = {shapeId:s.id, index:bi, dist:d, z};
        if(!best) best = cand;
        else if(preferUnder){
          if(cand.z < best.z || (cand.z === best.z && cand.dist < best.dist)) best = cand;
        } else if(cand.dist < best.dist - 0.2) best = cand;
        else if(Math.abs(cand.dist - best.dist) <= 0.25 && cand.z > best.z) best = cand;
      });
    });
    return best;
  }

  /** Select tool hit test: explicit SVG target first, then vertex / edge / piece interior. */
  function resolveSelectClick(pos, target, altKey, pieceMoveOnly){
    const preferUnder = !!altKey;
    if(target && target.getAttribute){
      if(!preferUnder && !pieceMoveOnly){
        const clPt = target.getAttribute('data-cutline-point');
        if(clPt!==null && target.hasAttribute('data-cutline-pt-index')){
          return {action:'cutline-point', shapeId:+clPt, li:+target.getAttribute('data-cutline-line'),
            pi:+target.getAttribute('data-cutline-pt-index')};
        }
        const clSegSh = target.getAttribute('data-cutline-seg');
        if(clSegSh!==null && target.hasAttribute('data-cutline-seg-index')){
          return {action:'cutline-seg', shapeId:+clSegSh, li:+target.getAttribute('data-cutline-line'),
            si:+target.getAttribute('data-cutline-seg-index')};
        }
        const btnShape = target.getAttribute('data-button-point');
        if(btnShape!==null && target.hasAttribute('data-button-index')){
          return {action:'button', shapeId:+btnShape, index:+target.getAttribute('data-button-index')};
        }
        const ptShape = target.getAttribute('data-shape-point');
        if(ptShape!==null && target.hasAttribute('data-point-index')){
          const sh = shapeById(+ptShape);
          const idx = +target.getAttribute('data-point-index');
          const clNear = sh ? pickCutlinePointAt(pos, cmToPxAbs(1.6), sh.id) : null;
          const vtx = sh && sh.points[idx];
          if(clNear && vtx && dist(vtx, sh.internalLines[clNear.li].points[clNear.pi]) <= CUTLINE_VERTEX_BLOCK_PX()){
            return {action:'cutline-point', shapeId:clNear.shapeId, li:clNear.li, pi:clNear.pi};
          }
          return {action:'point', shapeId:+ptShape, index:idx};
        }
        const edgeShape = target.getAttribute('data-shape-edge');
        if(edgeShape!==null && target.hasAttribute('data-edge-index')){
          const vertex = pickVertexAtClick(pos, preferUnder);
          if(vertex && vertex.dist<=cmToPxAbs(1.35)){
            return {action:'point', shapeId:vertex.shapeId, index:vertex.index};
          }
          return {action:'edge', shapeId:+edgeShape, edgeIndex:+target.getAttribute('data-edge-index')};
        }
        const body = target.getAttribute('data-shape-body');
        if(body) return {action:'shape', shapeId:+body};
      }
    }
    const clPick = pieceMoveOnly ? null : pickCutlinePointAt(pos, cmToPxAbs(1.65));
    const bPick = pieceMoveOnly ? null : pickButtonAtClick(pos, preferUnder);
    const vPick = pickVertexAtClick(pos, preferUnder);
    const ePick = pickEdgeAtClick(pos, preferUnder);
    const bodyPick = pickShapeBodyAt(pos, preferUnder);
    const maxV = cmToPxAbs(1.35);
    const maxE = cmToPx(2.8);
    if(clPick && (!vPick || clPick.dist <= vPick.dist + 0.15)) {
      return {action:'cutline-point', shapeId:clPick.shapeId, li:clPick.li, pi:clPick.pi};
    }
    if(bPick && (!vPick || bPick.dist <= vPick.dist + 0.12) && (!clPick || bPick.dist <= clPick.dist + 0.1)){
      return {action:'button', shapeId:bPick.shapeId, index:bPick.index};
    }
    if(vPick && vPick.dist <= maxV){
      if(!pieceMoveOnly){
        const sh = shapeById(vPick.shapeId);
        const block = sh && cutlinePointsNearVertex(sh, sh.points[vPick.index]);
        if(block) return {action:'cutline-point', shapeId:vPick.shapeId, li:block.li, pi:block.pi};
      }
      return {action:'point', shapeId:vPick.shapeId, index:vPick.index};
    }
    if(ePick && ePick.dist <= maxE){
      return {action:'edge', shapeId:ePick.shapeId, edgeIndex:ePick.edgeIndex};
    }
    if(bodyPick) return {action:'shape', shapeId:bodyPick.shapeId};
    return null;
  }

  function resolveDeleteClick(pos, target, altKey){
    if(target && target.getAttribute){
      const shapeId = target.getAttribute('data-shape-point');
      if(shapeId!==null && target.hasAttribute('data-point-index')){
        return {action:'point', shapeId:+shapeId, index:+target.getAttribute('data-point-index')};
      }
    }
    const vertex = pickVertexAtClick(pos, altKey);
    if(vertex && vertex.dist<=cmToPxAbs(1.8)){
      return {action:'point', shapeId:vertex.shapeId, index:vertex.index};
    }
    return resolveSelectClick(pos, target, altKey);
  }

  function beginSelectShapeDrag(shapeId, pos, opts){
    opts = opts || {};
    const grabExtra = opts.moveGrabIndex != null ? {moveGrabIndex: opts.moveGrabIndex} : {};
    const shape = shapeById(shapeId);
    if(!shape) return false;
    if(shape.independentSelect){
      state.drag=Object.assign({type:'shape', shapeId, startMouse:pos, startPoints: shape.points.map(p=>({...p})),
        startGrainline: shape.grainline ? {a:{...shape.grainline.a}, b:{...shape.grainline.b}} : null,
        startControls: shape.segControl.map(c=> c ? (Array.isArray(c) ? [{...c[0]},{...c[1]}] : {...c}) : null),
        startCutlines: (shape.internalLines||[]).map(l=>l.points.map(p=>({...p}))),
        startCutlineControls: (shape.internalLines||[]).map(l=>(l.segControl||[]).map(c=> c ? (Array.isArray(c) ? [{...c[0]},{...c[1]}] : {...c}) : null)),
        startButtonPoints: (shape.buttonPoints||[]).map(bp=>({x:bp.x,y:bp.y})),
        startMirrorAxis: mirrorDraftDragSnapshot(shape),
        startMergeHalves: cloneMergeHalves(shape.mergeHalves),
        startFullPatternSource: cloneFullPatternDragSnapshot(shape.fullPatternSource)}, grabExtra);
      return true;
    }
    const cluster = connectedShapeCluster(shapeId);
    if(cluster.length > 1){
      beginMultiShapeDrag(pos, cluster);
      return true;
    }
    state.drag=Object.assign({type:'shape', shapeId, startMouse:pos, startPoints: shape.points.map(p=>({...p})),
      startGrainline: shape.grainline ? {a:{...shape.grainline.a}, b:{...shape.grainline.b}} : null,
      startControls: shape.segControl.map(c=> c ? (Array.isArray(c) ? [{...c[0]},{...c[1]}] : {...c}) : null),
      startCutlines: (shape.internalLines||[]).map(l=>l.points.map(p=>({...p}))),
      startCutlineControls: (shape.internalLines||[]).map(l=>(l.segControl||[]).map(c=> c ? (Array.isArray(c) ? [{...c[0]},{...c[1]}] : {...c}) : null)),
      startButtonPoints: (shape.buttonPoints||[]).map(bp=>({x:bp.x,y:bp.y})),
      startMirrorAxis: mirrorDraftDragSnapshot(shape),
      startMergeHalves: cloneMergeHalves(shape.mergeHalves),
      startFullPatternSource: cloneFullPatternDragSnapshot(shape.fullPatternSource)}, grabExtra);
    return true;
  }

  function isVertexMoveStuck(shape, idx){
    return !!(shape && shape.pointSticks && shape.pointSticks[idx]);
  }
  /** After Move-tool drag: align vertex onto a nearby corner and remember the link until next Ctrl move. */
  function recordMoveVertexStick(shape, idx){
    if(!shape || idx == null) return;
    const p = shape.points[idx];
    if(!p) return;
    const stick = findNearestStickVertex(p, shape.id, idx, cmToPxAbs(1.5));
    if(!stick) return;
    const tgtShape = shapeById(stick.shapeId);
    const tp = tgtShape && tgtShape.points[stick.index];
    if(!tp) return;
    const dx = tp.x - p.x, dy = tp.y - p.y;
    if(dx || dy) translateShape(shape, dx, dy);
    if(!shape.pointSticks) shape.pointSticks = {};
    shape.pointSticks[idx] = {shapeId: stick.shapeId, index: stick.index};
  }

  function pickSelectThroughAt(pos){
    const maxV = cmToPxAbs(1.8);
    const maxE = cmToPx(2.2);
    const verts = [];
    state.shapes.forEach((s, z)=>{
      s.points.forEach((p, idx)=>{
        const d = dist(p, pos);
        if(d <= maxV) verts.push({shapeId:s.id, index:idx, point:p, dist:d, z});
      });
    });
    if(verts.length){
      verts.sort((a,b)=> a.dist - b.dist);
      const bestD = verts[0].dist;
      const tied = verts.filter(v=> v.dist <= bestD + 0.45);
      const pick = tied.reduce((a,b)=> (a.z < b.z ? a : b));
      return {type:'point', shapeId:pick.shapeId, index:pick.index, point:pick.point};
    }
    let bestE = null;
    state.shapes.forEach((s, z)=>{
      const ep = pickEdgeForNotchTool(s, pos);
      if(!ep) return;
      const cand = {shapeId:s.id, edgeIndex:ep.edgeIndex, dist:ep.dist, z, t:ep.t};
      if(!bestE || cand.dist < bestE.dist - 0.35) bestE = cand;
      else if(Math.abs(cand.dist - bestE.dist) <= 0.5 && cand.z < bestE.z) bestE = cand;
    });
    if(bestE && bestE.dist <= maxE) return {type:'edge', shapeId:bestE.shapeId, edgeIndex:bestE.edgeIndex};
    return null;
  }

  function startSelectButtonDrag(shapeId, bi, pos){
    const shape = shapeById(shapeId);
    if(!shape || shape.mirrorOf || !shape.buttonPoints || !shape.buttonPoints[bi]) return false;
    state.selectedShapeId = shapeId;
    state.selectedPointIndex = null;
    state.selectMultiVertices = [];
    state.selectedEdge = null;
    clearGradeSubSelections();
    state.buttonSel.shapeId = shapeId;
    state.buttonSel.selectedIdx = bi;
    state.selectedGradeButton = bi;
    const bp = shape.buttonPoints[bi];
    const glued = cutlinePointsGluedToPoint(shape, bp);
    if(glued.length){
      state.selectedCutline = {shapeId, li: glued[0].li};
      state.selectedCutlineSeg = null;
      state.selectedCutlinePointIndex = glued[0].pi;
      state.selectedGradeCutline = {li: glued[0].li, pi: glued[0].pi};
      state.selectMultiCutlinePoints = glued.map(g=>({shapeId, li:g.li, pi:g.pi}));
      state.selectMultiButtons = [bi];
    } else {
      state.selectedCutline = null;
      state.selectedCutlineSeg = null;
      state.selectedCutlinePointIndex = null;
      clearSelectMultiMarkers();
    }
    state.drag = {type:'button', shapeId, index:bi, startMouse:pos, startPoint:{...bp}};
    return true;
  }

  function startSelectPointDrag(shapeId, idx, pos){
    state.selectedShapeId = shapeId;
    state.selectedPointIndex = idx;
    state.selectMultiVertices = [];
    clearSelectMultiMarkers();
    state.selectedEdge = null;
    state.selectedCutline = null;
    state.buttonSel.selectedIdx = null;
    state.selectedGradeButton = null;
    const shape = shapeById(shapeId);
    if(!shape || shape.mirrorOf) return false;
    dropMergeHalvesAfterBoundaryEdit(shape);
    const p = shape.points[idx];
    const next = shape.points[(idx+1) % shape.points.length];
    if(next && next !== p){
      state.insertForm.angle = Math.round(Math.atan2(next.y - p.y, next.x - p.x) * 180 / Math.PI);
    }
    state.drag = {type:'point', shapeId, index:idx, startMouse:pos, startPoint:{...p}};
    return true;
  }

  function pickEdgeForNotchTool(shape, pos){
    const maxPx = cmToPx(1.5);
    const sc = segCount(shape);
    let best = null;
    for(let i=0;i<sc;i++){
      const pick = findNearestPointOnEdge(shape, i, pos);
      if(pick.dist<=maxPx && (!best || pick.dist<best.dist)) best = {edgeIndex:i, ...pick};
    }
    return best;
  }
  function applyNotchEdgeSelection(shape, pick){
    if(!pick || !shape) return;
    state.selectedEdge = {shapeId:shape.id, index:pick.edgeIndex};
    state.selectedShapeId = shape.id;
    state.editingNotch = null;
    const edgeLenCm = pxToCm(edgeArcLengthPx(shape, pick.edgeIndex));
    state.notchForm.dist = +Math.max(0, Math.min(edgeLenCm, pxToCm(pick.arcPx))).toFixed(2);
  }
  /** Notch ticks/V legs on screen & export: into the piece (toward centroid), not outward from the edge. */
  function notchInwardNormal(shape, edgeIdx, t, nx, ny){
    const {point} = edgePointAndNormal(shape, edgeIdx, t);
    const c = centroid(shape.points);
    const vx = c.x - point.x, vy = c.y - point.y;
    const dot = nx*vx + ny*vy;
    if(dot >= 0) return {nx, ny};
    return {nx:-nx, ny:-ny};
  }
  function notchSeamPxOnEdge(shape, edgeIdx){
    if(!shape || shape.foldEdge === edgeIdx) return 0;
    const v = shape.edgeSeam && shape.edgeSeam[edgeIdx];
    return v != null && Math.abs(v) > 0.5 ? v : 0;
  }
  /** Notch anchor on the cut edge or on the seam-allowance offset when that edge is seamed. */
  function notchDisplayGeometry(shape, nt){
    const {edgeIndex, t} = nt;
    const seamPx = notchSeamPxOnEdge(shape, edgeIndex);
    const {point, nx, ny, tx, ty} = edgePointAndNormalOutward(shape, edgeIndex, t);
    const {nx:inx, ny:iny} = notchInwardNormal(shape, edgeIndex, t, nx, ny);
    const onSeam = seamPx > 0;
    const px = onSeam ? point.x + nx*seamPx : point.x;
    const py = onSeam ? point.y + ny*seamPx : point.y;
    const depthPx = onSeam ? Math.min(nt.depth, seamPx) : nt.depth;
    const halfW = (nt.width||cmToPx(0.25))/2;
    return {px, py, inx, iny, tx, ty, depthPx, halfW, onSeam};
  }
  /** Point + normals on a graded outline — same cubic/quadratic controls as the graded edge preview. */
  function gradedEdgePointAndNormal(base, gradedPts, edgeIdx, t){
    const n = gradedPts.length;
    const a = gradedPts[edgeIdx], b = gradedPts[(edgeIdx+1)%n];
    if(!a || !b) return null;
    if(base.segCurve[edgeIdx]){
      const ctrl0 = base.segControl[edgeIdx];
      const ba = cornerBasePointForDelta(base, edgeIdx);
      const bb = cornerBasePointForDelta(base, (edgeIdx+1)%n);
      let ctrl;
      if(Array.isArray(ctrl0)){
        ctrl = [
          {x:ctrl0[0].x+(a.x-ba.x), y:ctrl0[0].y+(a.y-ba.y)},
          {x:ctrl0[1].x+(b.x-bb.x), y:ctrl0[1].y+(b.y-bb.y)},
        ];
      } else {
        const c = ctrl0 || defaultControl(base.points[edgeIdx], base.points[(edgeIdx+1)%n]);
        ctrl = {x:c.x+(a.x-ba.x), y:c.y+(a.y-ba.y)};
      }
      const p = bezierPoint(a,b,ctrl,t);
      const d = bezierDerivative(a,b,ctrl,t);
      const len = Math.hypot(d.x,d.y)||1;
      return {point:p, nx:d.y/len, ny:-d.x/len, tx:d.x/len, ty:d.y/len};
    }
    const dx=b.x-a.x, dy=b.y-a.y, len=Math.hypot(dx,dy)||1;
    return {point:{x:a.x+dx*t, y:a.y+dy*t}, nx:dy/len, ny:-dx/len, tx:dx/len, ty:dy/len};
  }
  function notchInwardNormalAtPoint(points, point, nx, ny){
    const c = centroid(points);
    const vx = c.x - point.x, vy = c.y - point.y;
    const dot = nx*vx + ny*vy;
    if(dot >= 0) return {nx, ny};
    return {nx:-nx, ny:-ny};
  }
  /** SVG path `d` for a notch mark (preview / non-interactive). */
  function notchMarkPathD(px, py, inx, iny, tx, ty, depthPx, halfW, type){
    type = type || 'v';
    if(type==='u'){
      const p1={x:px-tx*halfW, y:py-ty*halfW};
      const p2={x:px+tx*halfW, y:py+ty*halfW};
      const p1o={x:p1.x+inx*depthPx, y:p1.y+iny*depthPx};
      const p2o={x:p2.x+inx*depthPx, y:p2.y+iny*depthPx};
      return 'M '+p1.x+' '+p1.y+' L '+p1o.x+' '+p1o.y+' L '+p2o.x+' '+p2o.y+' L '+p2.x+' '+p2.y;
    }
    if(type==='t'){
      const tip = {x:px+inx*depthPx, y:py+iny*depthPx};
      const c1 = {x:tip.x-tx*halfW, y:tip.y-ty*halfW};
      const c2 = {x:tip.x+tx*halfW, y:tip.y+ty*halfW};
      return 'M '+px+' '+py+' L '+tip.x+' '+tip.y+' M '+c1.x+' '+c1.y+' L '+c2.x+' '+c2.y;
    }
    if(type==='v'){
      const vHalfW = halfW*0.4;
      const p1={x:px-tx*vHalfW, y:py-ty*vHalfW};
      const p2={x:px+tx*vHalfW, y:py+ty*vHalfW};
      const tip={x:px+inx*depthPx, y:py+iny*depthPx};
      return 'M '+p1.x+' '+p1.y+' L '+tip.x+' '+tip.y+' L '+p2.x+' '+p2.y;
    }
    return 'M '+px+' '+py+' L '+(px+inx*depthPx)+' '+(py+iny*depthPx);
  }
  function resolveGradedNotchGeo(base, gradedPts, nt, sizeIndex){
    ensureNotchDistGrades(nt);
    if(nt.edgeIndex==null || nt.edgeIndex >= segCount(base)) return null;
    const adjust = notchSizeOnlyAdjustPx(nt, sizeIndex);
    if(Math.abs(adjust) < 1e-6){
      const along = notchProportionalDistPx(base, nt, sizeIndex);
      const gradedLen = gradedEdgeArcLengthPx(base, nt.edgeIndex, sizeIndex);
      const tGraded = gradedLen>0.0001 ? tFromArcLengthPxGraded(base, nt.edgeIndex, along, sizeIndex) : 0;
      const geo = gradedEdgePointAndNormal(base, gradedPts, nt.edgeIndex, tGraded);
      return geo ? {...geo, edgeIndex: nt.edgeIndex, t: tGraded} : null;
    }
    const along = notchDistAlongEdgePx(base, nt, sizeIndex);
    const pick = pointAtBoundaryDistanceGraded(base, nt.edgeIndex, along, sizeIndex);
    if(!pick) return gradedEdgePointAndNormal(base, gradedPts, nt.edgeIndex, nt.t);
    const geo = gradedEdgePointAndNormal(base, gradedPts, pick.edgeIdx, pick.t);
    return geo ? {...geo, edgeIndex: pick.edgeIdx, t: pick.t} : null;
  }
  function notchMarksPickableOnCanvas(){
    return state.tool==='notch' || state.tool==='grade';
  }
  function appendGradedNotchMarks(parent, base, gradedPts, color, sizeIndex){
    const pickable = notchMarksPickableOnCanvas();
    (base.notches||[]).forEach((nt,ni)=>{
      if(nt.edgeIndex==null || nt.edgeIndex >= segCount(base)) return;
      const geo = resolveGradedNotchGeo(base, gradedPts, nt, sizeIndex);
      if(!geo) return;
      const {point:{x:px,y:py}, nx, ny, tx, ty} = geo;
      const {nx:inx, ny:iny} = notchInwardNormalAtPoint(gradedPts, {x:px,y:py}, nx, ny);
      const depthPx = nt.depth;
      const halfW = (nt.width||cmToPx(0.25))/2;
      const d = notchMarkPathD(px, py, inx, iny, tx, ty, depthPx, halfW, nt.type||'v');
      const isSel = notchHighlightOnSize(base, ni, sizeIndex);
      const stroke = isSel ? '#ffd23f' : color;
      const sw = isSel ? 2.4 : 1.5;
      if(pickable){
        parent.appendChild(svgEl('path',{d, fill:'none', stroke:'transparent', 'stroke-width':16,
          'data-shape-notch':base.id,'data-notch-index':ni,'data-grade-preview-size':sizeIndex, style:'cursor:pointer'}));
      }
      parent.appendChild(svgEl('path',{d, fill:'none', stroke, 'stroke-width':sw, opacity:0.95, 'pointer-events':'none'}));
    });
  }
  function lineIntersect(p1,p2,p3,p4){
    const d1x=p2.x-p1.x, d1y=p2.y-p1.y, d2x=p4.x-p3.x, d2y=p4.y-p3.y;
    const denom = d1x*d2y - d1y*d2x;
    if(Math.abs(denom)<1e-6) return null;
    const t = ((p3.x-p1.x)*d2y - (p3.y-p1.y)*d2x)/denom;
    return {x:p1.x+d1x*t, y:p1.y+d1y*t};
  }
  function roundCornerArc(corner, ob, oa2, steps){
    // interpolate the radius along the arc (not a single averaged radius) so it connects exactly
    // to both ob and oa2 with no jump — a fixed averaged radius only looks right when both sides
    // have similar offsets, and visibly breaks (the arc lands at the wrong distance from the
    // corner entirely) whenever they differ a lot, e.g. an offset edge next to an unset one
    const rOb = dist(corner,ob), rOa2 = dist(corner,oa2);
    // If either side has (essentially) no seam allowance, that offset point *is* the corner —
    // there's no direction to measure an angle from (atan2 of a zero-length vector returns an
    // arbitrary 0 rather than "no direction"), and sweeping the arc toward that bogus angle while
    // the radius shrinks to 0 sent the curve looping out past the corner and back instead of
    // meeting it cleanly. With nothing to round on that side, just go straight there.
    if(rOb<0.01 || rOa2<0.01) return [];
    const a1 = Math.atan2(ob.y-corner.y, ob.x-corner.x);
    let a2 = Math.atan2(oa2.y-corner.y, oa2.x-corner.x);
    let diff = a2-a1;
    while(diff>Math.PI) diff-=2*Math.PI;
    while(diff<-Math.PI) diff+=2*Math.PI;
    const pts=[];
    for(let s=1;s<steps;s++){
      const t=s/steps, a=a1+diff*t;
      const r = rOb + (rOa2-rOb)*t;
      pts.push({x:corner.x+Math.cos(a)*r, y:corner.y+Math.sin(a)*r});
    }
    return pts;
  }
  function perpCorner(oa, ob, oa2, ob2, ref){
    // squares the corner off as a right-angle step, following just one edge's direction
    if(ref==='prev'){
      const dx=ob.x-oa.x, dy=ob.y-oa.y, len=Math.hypot(dx,dy)||1;
      const dir={x:dx/len,y:dy/len}, perp={x:-dir.y,y:dir.x};
      const ix = lineIntersect(ob, {x:ob.x+dir.x,y:ob.y+dir.y}, oa2, {x:oa2.x+perp.x,y:oa2.y+perp.y});
      return ix ? [ob, ix, oa2] : [ob, oa2];
    } else {
      const dx=oa2.x-ob2.x, dy=oa2.y-ob2.y, len=Math.hypot(dx,dy)||1;
      const dir={x:dx/len,y:dy/len}, perp={x:-dir.y,y:dir.x};
      const ix = lineIntersect(oa2, {x:oa2.x+dir.x,y:oa2.y+dir.y}, ob, {x:ob.x+perp.x,y:ob.y+perp.y});
      return ix ? [ob, ix, oa2] : [ob, oa2];
    }
  }
  /**
   * Flag tab join from a start point on the incoming offset —
   * extend the next edge offset backward by seamB to a peak, then follow it into oa2.
   */
  function seamFlagTabJoinPoints(start, oa2, ob2, cornerPt, seamB){
    const dx = oa2.x - ob2.x, dy = oa2.y - ob2.y, len = Math.hypot(dx, dy) || 1;
    const seamBn = Math.abs(seamB);
    if(len <= 0.01 || seamBn <= 0.01) return [start, oa2];
    const dir = {x: dx / len, y: dy / len};
    const peak = {x: oa2.x + dir.x * seamBn, y: oa2.y + dir.y * seamBn};
    return [start, peak, oa2];
  }
  function seamFlagCornerWithGuide(shape, cornerIdx, ob, oa2, ob2, cornerPt, seamA, seamB){
    const meet = shape && cornerIdx != null ? seamFlagIncomingMeetCornerAxis(shape, cornerIdx, ob, cornerPt) : null;
    const miterMax = seamMiterLimitPx(seamA, seamB);
    const spikeMax = seamAcuteMaxSpikePx(seamA, seamB);
    const meetOk = meet && dist(meet, cornerPt) <= Math.max(miterMax, spikeMax) + dist(ob, cornerPt) * 4;
    const slopeStart = meetOk ? meet : ob;
    return seamFlagTabJoinPoints(slopeStart, oa2, ob2, cornerPt, seamB);
  }
  /**
   * Perpendicular (Next): incoming offset meets the corner guide (roof slant up to that point),
   * perp step to the next-edge offset column, then straight down that column to oa2 — no extra tab
   * segments (those folded back and drew a zig-zag).
   */
  function perpCornerNextAligned(shape, cornerIdx, ob, oa2, ob2, cornerPt, seamA, seamB){
    const meet = shape && cornerIdx != null ? seamFlagIncomingMeetCornerAxis(shape, cornerIdx, ob, cornerPt) : null;
    const miterMax = seamMiterLimitPx(seamA, seamB);
    const spikeMax = seamAcuteMaxSpikePx(seamA, seamB);
    const meetOk = meet && dist(meet, cornerPt) <= Math.max(miterMax, spikeMax) + dist(ob, cornerPt) * 4;
    const slopeStart = meetOk ? meet : ob;
    const dx = oa2.x - ob2.x, dy = oa2.y - ob2.y, len = Math.hypot(dx, dy) || 1;
    if(len < 1e-9) return [slopeStart, oa2];
    const dir = {x: dx / len, y: dy / len};
    const perp = {x: -dir.y, y: dir.x};
    const ix = lineIntersect(
      oa2, {x: oa2.x + dir.x, y: oa2.y + dir.y},
      slopeStart, {x: slopeStart.x + perp.x, y: slopeStart.y + perp.y}
    );
    if(!ix) return [slopeStart, oa2];
    return [slopeStart, ix, oa2];
  }
  /** Optional stub on the offset only (never chord from piece corner — those read as stray tails). */
  function endCapTick(cornerPt, atPoint){
    return [];
  }
  function appendSeamJoinPoints(current, joinPts){
    if(!joinPts || !joinPts.length) return;
    const eps = cmToPxAbs(0.035);
    joinPts.forEach(p=>{
      const tail = current[current.length-1];
      if(!tail || dist(tail, p) > eps) current.push(p);
    });
  }
  function seamGeomLog(tag, data){
    if(seamDebugOn()) console.log('[SEAM '+tag+']', data);
  }
  /** Numeric cleanup only — not used to repair bad seam geometry. */
  function seamNumericCleanup(pts, closed){
    if(!pts || !pts.length) return pts;
    const eps = cmToPxAbs(0.035);
    let p = collapseNearDuplicatePoints(pts, eps);
    if(p.length >= 2 && closed){
      const first = p[0], last = p[p.length-1];
      if(dist(first, last) <= eps) p = p.slice(0, -1);
    }
    return p.length >= 1 ? p : pts;
  }
  function seamMiniShapeFromSourceEdge(G, ei, useMirror, reverse){
    const n = G.n;
    const src = {points: G.srcPoints, segCurve: G.segCurve, segControl: G.segControl};
    const mir = {points: G.mirrorPoints, segCurve: G.mirrorSegCurve, segControl: G.mirrorSegControl};
    const pick = useMirror ? mir : src;
    let p0 = pick.points[ei], p1 = pick.points[(ei+1)%n];
    let curved = pick.segCurve[ei];
    let ctrl = pick.segControl[ei];
    if(reverse){
      const t = p0; p0 = p1; p1 = t;
      if(ctrl && Array.isArray(ctrl)) ctrl = [{...ctrl[1]},{...ctrl[0]}];
    }
    return {
      points: [{x:p0.x,y:p0.y},{x:p1.x,y:p1.y}],
      segCurve: [!!curved],
      segControl: [ctrl ? (Array.isArray(ctrl)?ctrl.map(q=>({...q})):{...ctrl}) : null],
      closed: false
    };
  }
  /** Offset along the true boundary arc for full-pattern bridge edges (not a straight chord). */
  function seamOffsetFullPatternBridge(shape, edgeIdx, seamPx){
    const bridges = shape.fullPatternBridges;
    const G = shape.fullPatternSource;
    if(!bridges || !G || edgeIdx<0 || edgeIdx>=bridges.length) return null;
    const br = bridges[edgeIdx];
    if(!br) return null;
    const pseudo = {points: G.srcPoints, closed: true};
    const path = shortBoundaryPathIndices(pseudo, br.fromV, br.toV);
    if(path.length < 2) return null;
    const mirrorSet = new Set(br.mirrorEdges || []);
    let out = [];
    for(let j=0;j<path.length-1;j++){
      const va = path[j], vb = path[j+1];
      let ei = adjacentEdgeIndex(pseudo, va, vb);
      let rev = false;
      if(ei==null){ ei = adjacentEdgeIndex(pseudo, vb, va); rev = true; }
      if(ei==null) continue;
      const mini = seamMiniShapeFromSourceEdge(G, ei, mirrorSet.has(ei), rev);
      const chunk = seamOffsetPointsPure(mini, 0, seamPx);
      if(!chunk || !chunk.length) continue;
      if(!out.length) out = chunk.slice();
      else{
        for(let k=1;k<chunk.length;k++) out.push(chunk[k]);
      }
    }
    return out.length >= 2 ? seamNumericCleanup(out, false) : null;
  }
  function seamOffsetPointsPureChordFallback(shape, edgeIdx, seamPx){
    const ts = flattenEdgeTsForOffset(shape, edgeIdx, seamPx);
    const pts = ts.map(t=>{
      const g = edgePointAndNormalOutward(shape, edgeIdx, t);
      return {x: g.point.x + g.nx*seamPx, y: g.point.y + g.ny*seamPx};
    });
    return seamNumericCleanup(pts, false);
  }
  /** Per-edge outward offset samples (no notches) for seam preview geometry. */
  function seamOffsetPointsPure(shape, edgeIdx, seamPx){
    const bridge = seamOffsetFullPatternBridge(shape, edgeIdx, seamPx);
    if(bridge) return bridge;
    const ts = flattenEdgeTsForOffset(shape, edgeIdx, seamPx);
    const pts = ts.map(t=>{
      const g = edgePointAndNormalOutward(shape, edgeIdx, t);
      return {x: g.point.x + g.nx*seamPx, y: g.point.y + g.ny*seamPx};
    });
    return seamNumericCleanup(pts, false);
  }
  // Computes the join point(s) between two adjacent seamed edges' offset outlines, per corner style.
  function seamMiterLimitPx(seamA, seamB){
    const seamMax = Math.max(seamA, seamB, 1);
    const k = state.seamMiterLimit != null ? +state.seamMiterLimit : 15;
    return seamMax * Math.max(2, Math.min(40, k || 15));
  }
  function offsetJoinTurnRad(obTangentFrom, ob, oa2, ob2){
    const v1x = ob.x-obTangentFrom.x, v1y = ob.y-obTangentFrom.y;
    const v2x = ob2.x-oa2.x, v2y = ob2.y-oa2.y;
    const l1 = Math.hypot(v1x,v1y)||1, l2 = Math.hypot(v2x,v2y)||1;
    const cross = (v1x/l1)*(v2y/l2) - (v1y/l1)*(v2x/l2);
    const dot = (v1x/l1)*(v2x/l2) + (v1y/l1)*(v2y/l2);
    return Math.abs(Math.atan2(cross, dot));
  }
  function seamAcuteMiterRad(){
    const deg = state.seamAcuteMiterDeg != null ? +state.seamAcuteMiterDeg : 28;
    return Math.max(12, Math.min(60, deg)) * Math.PI / 180;
  }
  function seamAcuteMaxSpikePx(seamA, seamB){
    const seamMax = Math.max(seamA, seamB, 1);
    const k = state.seamAcuteMaxSpike != null ? +state.seamAcuteMaxSpike : 1.75;
    return seamMax * Math.max(1.25, Math.min(3, k));
  }
  function cornerBoundaryTurnRad(shape, cornerIdx){
    if(!shape || cornerIdx==null || !shape.closed) return null;
    const n = shape.points.length;
    const sc = segCount(shape);
    const prevE = (cornerIdx - 1 + n) % n;
    const nextE = cornerIdx;
    if(prevE >= sc || nextE >= sc) return null;
    const tin = edgePointAndNormalOutward(shape, prevE, 0.995);
    const tout = edgePointAndNormalOutward(shape, nextE, 0.005);
    const cross = tin.tx*tout.ty - tin.ty*tout.tx;
    const dot = tin.tx*tout.tx + tin.ty*tout.ty;
    return Math.abs(Math.atan2(cross, dot));
  }
  function isAcuteSeamCorner(shape, cornerIdx){
    const tr = cornerBoundaryTurnRad(shape, cornerIdx);
    return tr != null && tr < seamAcuteMiterRad();
  }
  /** Offset-line directions only — never fall back to original-boundary tangents. */
  function miterJoinLines(shape, cornerIdx, obTangentFrom, ob, oa2, ob2, seamA, seamB){
    const eps = cmToPxAbs(0.025);
    const aDx = ob.x - obTangentFrom.x, aDy = ob.y - obTangentFrom.y;
    const bDx = ob2.x - oa2.x, bDy = ob2.y - oa2.y;
    const aLen = Math.hypot(aDx, aDy);
    const bLen = Math.hypot(bDx, bDy);
    if(aLen > eps && bLen > eps){
      const atx = aDx / aLen, aty = aDy / aLen;
      const btx = bDx / bLen, bty = bDy / bLen;
      const cross = atx * bty - aty * btx;
      const dot = atx * btx + aty * bty;
      const ext = Math.max(seamA, seamB, dist(ob, oa2), cmToPx(0.5)) * 50;
      return {
        a1: ob,
        a2: {x: ob.x + atx * ext, y: ob.y + aty * ext},
        b1: oa2,
        b2: {x: oa2.x + btx * ext, y: oa2.y + bty * ext},
        turn: Math.abs(Math.atan2(cross, dot))
      };
    }
    return {
      a1: obTangentFrom, a2: ob, b1: oa2, b2: ob2,
      turn: offsetJoinTurnRad(obTangentFrom, ob, oa2, ob2)
    };
  }
  function seamMiterApexValid(apex, cornerPt, seamA, seamB, shape, cornerIdx, style, ob, oa2){
    if(!apex || !isFinite(apex.x) || !isFinite(apex.y)) return false;
    const limit = seamMiterLimitPx(seamA, seamB);
    const dCorner = dist(apex, cornerPt);
    if(dCorner > limit + cmToPxAbs(0.05)) return false;
    if(ob && dist(apex, ob) > limit + cmToPxAbs(0.05)) return false;
    if(oa2 && dist(apex, oa2) > limit + cmToPxAbs(0.05)) return false;
    const turn = cornerBoundaryTurnRad(shape, cornerIdx);
    if(turn != null && turn < seamAcuteMiterRad()){
      const acuteMax = seamAcuteMaxSpikePx(seamA, seamB);
      if(dCorner > acuteMax + cmToPxAbs(0.05)) return false;
    }
    return true;
  }
  function clampPointAlongRay(from, toward, maxDist){
    const d = dist(from, toward);
    if(d < 1e-6) return {x: toward.x, y: toward.y};
    if(d <= maxDist) return toward;
    const t = maxDist / d;
    return {x: from.x + (toward.x-from.x)*t, y: from.y + (toward.y-from.y)*t};
  }
  /** Point on the outward-offset line for the next edge (rise / drop column). */
  function seamFlagOnNextOffsetLine(oa2, dir, ref){
    if(Math.abs(dir.x) > 1e-9){
      return {x: ref.x, y: oa2.y + ((ref.x - oa2.x) / dir.x) * dir.y};
    }
    return {x: oa2.x, y: ref.y};
  }
  /**
   * Incoming offset at the corner, extended along the previous-edge tangent, ∩ the boundary line
   * through the piece vertex along the next edge (vertical guide through the corner point).
   */
  function seamFlagIncomingMeetCornerAxis(shape, cornerIdx, ob, cornerPt){
    if(!shape || cornerIdx == null || cornerIdx >= segCount(shape)) return null;
    const n = shape.points.length;
    const prevE = shape.closed ? (cornerIdx - 1 + n) % n : cornerIdx - 1;
    if(prevE < 0) return null;
    const prevG = edgePointAndNormalOutward(shape, prevE, 1);
    const nextG = edgePointAndNormalOutward(shape, cornerIdx, 0);
    const ext = Math.max(cmToPx(30), dist(ob, cornerPt) * 25, dist(shape.points[prevE], cornerPt) * 2);
    const axis2 = {x: cornerPt.x + nextG.tx * ext, y: cornerPt.y + nextG.ty * ext};
    let best = null, bestBack = -Infinity;
    for(const sign of [-1, 1]){
      const ray2 = {
        x: ob.x + prevG.tx * ext * sign,
        y: ob.y + prevG.ty * ext * sign
      };
      const meet = lineIntersect(ob, ray2, cornerPt, axis2);
      if(!meet || !isFinite(meet.x) || !isFinite(meet.y)) continue;
      const back = (meet.x - ob.x) * -prevG.tx + (meet.y - ob.y) * -prevG.ty;
      if(back > cmToPxAbs(0.01) && back > bestBack){
        best = meet;
        bestBack = back;
      }
    }
    return best;
  }
  /** Miter apex for flag corners — always returns a point (clamped), never rejects like miter validation. */
  function resolveSeamFlagPeak(shape, cornerIdx, obTangentFrom, ob, oa2, ob2, cornerPt, seamA, seamB, nextDir){
    const lines = miterJoinLines(shape, cornerIdx, obTangentFrom, ob, oa2, ob2, seamA, seamB);
    let peak = lineIntersect(lines.a1, lines.a2, lines.b1, lines.b2);
    if(!peak && shape && cornerIdx != null){
      const n = shape.points.length;
      const prevE = shape.closed ? (cornerIdx - 1 + n) % n : cornerIdx - 1;
      const nextE = cornerIdx;
      if(prevE >= 0 && nextE < segCount(shape)){
        peak = offsetTangentLineIntersect(shape, prevE, nextE, seamA, seamB);
      }
    }
    const seamBn = Math.abs(seamB);
    if(!peak && nextDir && seamBn > 0.01){
      peak = {x: oa2.x+nextDir.x*seamBn, y: oa2.y+nextDir.y*seamBn};
    }
    if(!peak) return null;
    const turn = cornerBoundaryTurnRad(shape, cornerIdx);
    const sharpRad = seamAcuteMiterRad();
    if(turn != null && turn < sharpRad){
      peak = clampPointAlongRay(cornerPt, peak, seamAcuteMaxSpikePx(seamA, seamB));
    } else {
      const miterLimit = seamMiterLimitPx(seamA, seamB);
      if(dist(peak, cornerPt) > miterLimit){
        peak = clampPointAlongRay(cornerPt, peak, miterLimit);
      }
    }
    return peak;
  }
  function offsetPerpendicularCap(at, alongFrom, seamPx){
    const dx = at.x-alongFrom.x, dy = at.y-alongFrom.y;
    const len = Math.hypot(dx,dy)||1;
    const nx = -dy/len, ny = dx/len;
    const w = Math.max((seamPx||cmToPx(1))*0.55, cmToPxAbs(0.12));
    return [{x: at.x-nx*w, y: at.y-ny*w}, {x: at.x+nx*w, y: at.y+ny*w}];
  }
  function appendMiterClipOrBevel(pts, style, obTangentFrom, ob, oa2, ob2, cornerPt, seamA, seamB, shape, cornerIdx){
    const lines = miterJoinLines(shape, cornerIdx, obTangentFrom, ob, oa2, ob2, seamA, seamB);
    const ix = lineIntersect(lines.a1, lines.a2, lines.b1, lines.b2);
    const turn = lines.turn;
    const minTurn = (10 * Math.PI) / 180;
    const sharpRad = seamAcuteMiterRad();
    const miterLimit = seamMiterLimitPx(seamA, seamB);
    const acuteMax = seamAcuteMaxSpikePx(seamA, seamB);
    const seamAvg = (seamA+seamB)/2 || 1;
    if(!ix || turn < minTurn){
      let apex = ix;
      if(!apex && shape && cornerIdx != null){
        const n = shape.points.length;
        const prevE = shape.closed ? (cornerIdx - 1 + n) % n : cornerIdx - 1;
        const nextE = cornerIdx;
        if(prevE >= 0 && nextE < segCount(shape)){
          apex = offsetTangentLineIntersect(shape, prevE, nextE, seamA, seamB);
        }
      }
      if(apex && seamMiterApexValid(apex, cornerPt, seamA, seamB, shape, cornerIdx, style, ob, oa2)){
        pts.push(ob, apex, oa2);
        return;
      }
      pts.push(ob, oa2);
      return;
    }
  if(style==='bevel'){
      pts.push(ob, oa2);
      return;
    }
    let apex = ix;
    const miterDist = dist(ix, cornerPt);
    if(turn < sharpRad) apex = clampPointAlongRay(cornerPt, ix, acuteMax);
    else if(miterDist > miterLimit){
      if(shape && cornerIdx != null){
        const n = shape.points.length;
        const prevE = shape.closed ? (cornerIdx - 1 + n) % n : cornerIdx - 1;
        const nextE = cornerIdx;
        if(prevE >= 0 && nextE < segCount(shape)){
          const trim = offsetTangentLineIntersect(shape, prevE, nextE, seamA, seamB);
          if(trim && seamMiterApexValid(trim, cornerPt, seamA, seamB, shape, cornerIdx, style, ob, oa2)){
            pts.push(ob, trim, oa2);
            return;
          }
        }
      }
      pts.push(ob, oa2);
      return;
    }
    if(!seamMiterApexValid(apex, cornerPt, seamA, seamB, shape, cornerIdx, style, ob, oa2)){
      pts.push(ob, oa2);
      return;
    }
    if(style==='clip'){
      const clip = Math.min(seamAvg*0.5, dist(apex,ob)*0.9, dist(apex,oa2)*0.9);
      const d1 = {x:ob.x-apex.x, y:ob.y-apex.y}, l1 = Math.hypot(d1.x,d1.y)||1;
      const d2 = {x:oa2.x-apex.x, y:oa2.y-apex.y}, l2 = Math.hypot(d2.x,d2.y)||1;
      pts.push(ob, {x:apex.x+d1.x/l1*clip, y:apex.y+d1.y/l1*clip}, {x:apex.x+d2.x/l2*clip, y:apex.y+d2.y/l2*clip}, oa2);
      return;
    }
    if(turn < sharpRad) pts.push(ob, apex, oa2);
    else pts.push(apex);
  }
  function seamCornerPoints(style, obTangentFrom, ob, oa2, ob2, cornerPt, seamA, seamB, shape, cornerIdx){
    const pts=[];
    if(style==='bevel'){
      pts.push(ob, oa2);
    } else if(style==='round'){
      pts.push(ob);
      roundCornerArc(cornerPt, ob, oa2, 6).forEach(p=>pts.push(p));
      pts.push(oa2);
    } else if(style==='perp-prev' || style==='perp-next'){
      const pc = style === 'perp-next'
        ? perpCornerNextAligned(shape, cornerIdx, ob, oa2, ob2, cornerPt, seamA, seamB)
        : perpCorner(obTangentFrom, ob, oa2, ob2, 'prev');
      // Same safety net as the miter case below: perpCorner extends one edge's direction until it
      // hits a perpendicular through the other side, and near-parallel edges can push that point
      // absurdly far away (a real case: a 1123-unit jump was found here on an otherwise ~30-unit-
      // scale piece). No single style should be able to blow the corner out that far, so fall back
      // to a plain bevel join when it does.
      const perpLimit = Math.max(seamA, seamB) * 4 + 10;
      const mid = pc[Math.floor(pc.length/2)] || ob;
      if(pc.length && (style === 'perp-next' || dist(mid, cornerPt) <= perpLimit)) pts.push(...pc);
      else pts.push(ob, oa2);
    } else if(style==='perp-sym'){
      // Perpendicular (Prev) and (Next) each square the corner off by following just one edge's
      // direction, which favors that edge and pulls the step off-center when the two seam amounts
      // differ. This splits the difference: compute both one-sided steps and use their midpoint, so
      // the step lands evenly between the two edges instead of favoring whichever one you picked.
      const pcPrev = perpCorner(obTangentFrom,ob,oa2,ob2,'prev');
      const pcNext = perpCorner(obTangentFrom,ob,oa2,ob2,'next');
      const perpLimit = Math.max(seamA, seamB)*4 + 10;
      const stepPrev = pcPrev.length>1 ? pcPrev[1] : null;
      const stepNext = pcNext.length>1 ? pcNext[1] : null;
      if(stepPrev && stepNext && dist(stepPrev,cornerPt)<=perpLimit && dist(stepNext,cornerPt)<=perpLimit){
        pts.push(ob, {x:(stepPrev.x+stepNext.x)/2, y:(stepPrev.y+stepNext.y)/2}, oa2);
      } else pts.push(ob, oa2); // no clean symmetric step (near-parallel edges) — plain bevel instead
    } else if(style==='reflex-bevel'){
      const lines = miterJoinLines(shape, cornerIdx, obTangentFrom, ob, oa2, ob2, seamA, seamB);
      const ix = lineIntersect(lines.a1, lines.a2, lines.b1, lines.b2);
      if(ix && seamMiterApexValid(ix, cornerPt, seamA, seamB, shape, cornerIdx, style, ob, oa2)) pts.push(ob, ix, oa2);
      else pts.push(ob, oa2);
    } else if(style==='notch'){
      // Cuts a V-shaped wedge out of the seam allowance, routing it straight into the piece's actual
      // corner point instead of building an outward apex — the technique used on concave/tight
      // corners (inside curves, dart legs, notch points) so the allowance doesn't bunch up when the
      // seam is pressed or turned. No intersection math needed since it always just goes via the
      // corner itself, so there's no degenerate/far-spike case to guard against like Miter or Clip.
      pts.push(ob, cornerPt, oa2);
    } else if(style==='square'){
      // Squares the corner off into a right-angle step tab — like a folded box or bag corner —
      // instead of a diagonal (Bevel) or a point (Miter). Built as a parallelogram completion: the
      // step point is `ob` shifted by the same vector that runs from the corner to `oa2`, so the two
      // new edges come out exactly parallel to the original ones. That's an exact right angle when
      // the piece's corner itself is 90° (the normal case this style is meant for — box/gusset
      // corners), and a reasonable straight-line approximation otherwise, with no intersection math
      // needed so there's no far-spike case to guard against.
      pts.push(ob, {x: ob.x + (oa2.x-cornerPt.x), y: ob.y + (oa2.y-cornerPt.y)}, oa2);
    } else if(style==='flag'){
      pts.push(...seamFlagCornerWithGuide(shape, cornerIdx, ob, oa2, ob2, cornerPt, seamA, seamB));
    } else {
      appendMiterClipOrBevel(pts, style==='miter'||!style ? 'miter' : style, obTangentFrom, ob, oa2, ob2, cornerPt, seamA, seamB, shape, cornerIdx);
    }
    return pts;
  }
  function segIntersect2(p1,p2,p3,p4){
    const d1x=p2.x-p1.x, d1y=p2.y-p1.y, d2x=p4.x-p3.x, d2y=p4.y-p3.y;
    const denom = d1x*d2y - d1y*d2x;
    if(Math.abs(denom)<1e-9) return null;
    const t = ((p3.x-p1.x)*d2y - (p3.y-p1.y)*d2x)/denom;
    const u = ((p3.x-p1.x)*d1y - (p3.y-p1.y)*d1x)/denom;
    if(t>0.001 && t<0.999 && u>0.001 && u<0.999) return {x:p1.x+t*d1x, y:p1.y+t*d1y};
    return null;
  }
  // Removes self-crossing loops from an offset polyline (seam allowance or cut path). A wide seam
  // allowance relative to how tightly a curve bends can make the offset line fold back over itself
  // mid-curve — not just at a corner join — which no corner style (miter/bevel/round) can prevent,
  // since those only control how two edges meet, not what happens along a curve's own length.
  // This finds the first place the polyline crosses itself and splices that loop out, repeating
  // until the line is clean (capped so a pathological shape can't hang the app).
  function removeSelfLoops(points, closed){
    let pts = points.slice();
    for(let iter=0; iter<40 && pts.length>3; iter++){
      const n = pts.length;
      const sc = closed ? n : n-1;
      let found = null;
      for(let i=0;i<sc && !found;i++){
        for(let j=i+2;j<sc;j++){
          if(closed && i===0 && j===sc-1) continue; // adjacent wraparound, not a real crossing
          const ix = segIntersect2(pts[i], pts[(i+1)%n], pts[j], pts[(j+1)%n]);
          if(ix){ found = {i,j,ix}; break; }
        }
      }
      if(!found) break;
      pts = pts.slice(0, found.i+1).concat([found.ix]).concat(pts.slice(found.j+1));
    }
    return pts;
  }
  /** Drops sharp fold-backs only (radius smaller than allowance), not gentle curve sampling. */
  function pruneOffsetInwardKinks(pts){
    if(!pts || pts.length < 3) return pts;
    const micro = cmToPxAbs(0.14);
    const out = [pts[0]];
    for(let i=1;i<pts.length-1;i++){
      const a = out[out.length-1], b = pts[i], c = pts[i+1];
      const abx = b.x-a.x, aby = b.y-a.y, bcx = c.x-b.x, bcy = c.y-b.y;
      const lab = Math.hypot(abx,aby)||1, lbc = Math.hypot(bcx,bcy)||1;
      const dot = (abx/lab)*(bcx/lbc) + (aby/lab)*(bcy/lbc);
      if(dot < -0.65 && lab < micro && lbc < micro) continue;
      out.push(b);
    }
    out.push(pts[pts.length-1]);
    return out.length >= 2 ? out : pts;
  }
  function collapseNearDuplicatePoints(pts, eps){
    if(!pts || !pts.length) return pts;
    const out = [pts[0]];
    for(let i=1;i<pts.length;i++){
      if(dist(out[out.length-1], pts[i]) > eps) out.push(pts[i]);
    }
    return out.length >= 1 ? out : pts;
  }
  function removeSpikeTails(pts){
    if(!pts || pts.length < 4) return pts;
    let out = pts.slice();
    for(let pass=0; pass<4 && out.length>=4; pass++){
      const n = out.length;
      const a = out[n-3], b = out[n-2], c = out[n-1];
      const lbc = Math.hypot(c.x-b.x, c.y-b.y);
      if(lbc < cmToPxAbs(0.04)){
        out.pop();
        continue;
      }
      const abx = b.x-a.x, aby = b.y-a.y, bcx = c.x-b.x, bcy = c.y-b.y;
      const lab = Math.hypot(abx,aby)||1;
      const dot = (abx/lab)*(bcx/lbc) + (aby/lab)*(bcy/lbc);
      if(dot < -0.4){ out.pop(); continue; }
      break;
    }
    return out;
  }
  function removeMicroSpikes(pts, closed){
    const eps = cmToPxAbs(0.045);
    let out = pts.slice();
    for(let iter=0; iter<6 && out.length>3; iter++){
      const n = out.length;
      const next = [];
      let removed = false;
      for(let i=0;i<n;i++){
        const prev = out[(i-1+n)%n], cur = out[i], nxt = out[(i+1)%n];
        if(i===0 && !closed) { next.push(cur); continue; }
        if(i===n-1 && !closed) { next.push(cur); continue; }
        const l1 = Math.hypot(cur.x-prev.x, cur.y-prev.y);
        const l2 = Math.hypot(nxt.x-cur.x, nxt.y-cur.y);
        if(l1 < eps || l2 < eps){ removed = true; continue; }
        const abx = cur.x-prev.x, aby = cur.y-prev.y, bcx = nxt.x-cur.x, bcy = nxt.y-cur.y;
        const lab = Math.hypot(abx,aby)||1, lbc = Math.hypot(bcx,bcy)||1;
        const dot = (abx/lab)*(bcx/lbc) + (aby/lab)*(bcy/lbc);
        if(l1 < cmToPxAbs(0.12) && dot < -0.25){ removed = true; continue; }
        next.push(cur);
      }
      out = next.length >= 2 ? next : out;
      if(!removed) break;
    }
    return out;
  }
  function sealClosedOffsetRing(pts, closed){
    if(!closed || !pts || pts.length < 3) return pts;
    const eps = cmToPxAbs(0.05);
    const first = pts[0], last = pts[pts.length-1];
    if(dist(first, last) <= eps) return pts.slice(0, -1);
    return pts;
  }
  function cleanupOffsetPolyline(pts, closed, opts){
    opts = opts || {};
    const eps = cmToPxAbs(0.035);
    let p = collapseNearDuplicatePoints(pts, eps);
    if(!opts.keepFlagTabs) p = removeMicroSpikes(p, closed);
    p = removeSpikeTails(p);
    p = pruneOffsetInwardKinks(p);
    p = removeSelfLoops(p, closed);
    p = sealClosedOffsetRing(p, closed);
    p = collapseNearDuplicatePoints(p, eps);
    return p;
  }
  function seamCornerNearlyTangent(obTangentFrom, ob, oa2, ob2){
    if(dist(ob, oa2) > cmToPxAbs(0.15)) return false;
    const v1x = ob.x-obTangentFrom.x, v1y = ob.y-obTangentFrom.y;
    const v2x = ob2.x-oa2.x, v2y = ob2.y-oa2.y;
    const l1 = Math.hypot(v1x,v1y)||1, l2 = Math.hypot(v2x,v2y)||1;
    const dot = (v1x/l1)*(v2x/l2) + (v1y/l1)*(v2y/l2);
    return dot > 0.992;
  }
  function offsetPolylineIsClosed(pts){
    if(!pts || pts.length < 3) return false;
    const a = pts[0], b = pts[pts.length-1];
    return Math.hypot(a.x-b.x, a.y-b.y) < Math.max(2, cmToPxAbs(0.12));
  }
  function edgeHasSeamAllowance(shape, edgeIdx, edgeAmounts){
    if(shape.foldEdge === edgeIdx) return false;
    const v = edgeAmounts != null ? edgeAmounts[edgeIdx] : shape.edgeSeam[edgeIdx];
    return v != null && Math.abs(v) > 0.5;
  }
  function seamAmountAt(shape, edgeIdx, edgeAmounts){
    return edgeAmounts != null ? (edgeAmounts[edgeIdx] || 0) : (shape.edgeSeam[edgeIdx] || 0);
  }
  /** Consecutive seamed edges; on closed pieces start at the first unseamed edge so a wrap-around run stays one group. */
  function seamEdgeRuns(shape, edgeAmounts){
    const sc = segCount(shape);
    const runs = [];
    let run = [];
    const flush = ()=>{ if(run.length){ runs.push(run.slice()); run = []; } };
    const ingest = (i)=>{
      if(edgeHasSeamAllowance(shape, i, edgeAmounts)) run.push(i);
      else flush();
    };
    if(shape.closed && sc > 0){
      let start = 0, foundGap = false;
      for(let i=0;i<sc;i++){
        if(!edgeHasSeamAllowance(shape, i, edgeAmounts)){
          start = (i+1)%sc;
          foundGap = true;
          break;
        }
      }
      if(foundGap){
        for(let k=0;k<sc;k++) ingest((start+k)%sc);
      } else {
        for(let i=0;i<sc;i++) ingest(i);
      }
    } else {
      for(let i=0;i<sc;i++) ingest(i);
    }
    flush();
    return runs;
  }
  function lightCleanupSeamPolyline(pts){
    if(!pts || !pts.length) return pts;
    const eps = cmToPxAbs(0.035);
    let p = collapseNearDuplicatePoints(pts, eps);
    p = removeMicroSpikes(p, false);
    p = removeSpikeTails(p);
    return collapseNearDuplicatePoints(p, eps);
  }
  function segmentCrossesPolyline(a, b, pts){
    if(!pts || pts.length < 2) return false;
    for(let j=0;j<pts.length-1;j++){
      if(segIntersect2(a, b, pts[j], pts[j+1])) return true;
    }
    return false;
  }
  function seamCornerJoinBevelFallback(obTangentFrom, ob, oa2, ob2, cornerPt, seamA, seamB, shape, cornerIdx){
    if(shape && cornerIdx != null){
      const n = shape.points.length;
      const prevE = shape.closed ? (cornerIdx - 1 + n) % n : cornerIdx - 1;
      const nextE = cornerIdx;
      if(prevE >= 0 && nextE < segCount(shape)){
        const ix = offsetTangentLineIntersect(shape, prevE, nextE, seamA, seamB);
        if(ix && seamMiterApexValid(ix, cornerPt, seamA, seamB, shape, cornerIdx, 'miter', ob, oa2)){
          return [ob, ix, oa2];
        }
      }
    }
    return seamCornerPoints('bevel', obTangentFrom, ob, oa2, ob2, cornerPt, seamA, seamB, shape, cornerIdx);
  }
  function sanitizeSeamCornerJoin(join, cornerPt, seamA, seamB, style, ob, oa2){
    if(!join || !join.length) return null;
    const miterish = !style || style==='miter' || style==='clip' || style==='reflex-bevel';
    if(!miterish) return join;
    const interior = join.filter(p=>dist(p, ob)>cmToPxAbs(0.03) && dist(p, oa2)>cmToPxAbs(0.03));
    for(let k=0;k<interior.length;k++){
      if(!seamMiterApexValid(interior[k], cornerPt, seamA, seamB, null, null, style, ob, oa2)) return null;
    }
    return join;
  }
  function seamBevelJoin(ob, oa2){
    return [ob, oa2];
  }
  function seamEngineAppendCornerJoin(current, style, obTangentFrom, ob, oa2, ob2, cornerPt, seamA, seamB, shape, cornerIdx){
    let join = seamCornerPoints(style, obTangentFrom, ob, oa2, ob2, cornerPt, seamA, seamB, shape, cornerIdx);
    join = sanitizeSeamCornerJoin(join, cornerPt, seamA, seamB, style, ob, oa2);
    if(!join) join = seamBevelJoin(ob, oa2);
    const trial = current.concat(join);
    if(style !== 'flag' && trial.length >= 4 && polylineSelfIntersects(trial, false)) join = seamBevelJoin(ob, oa2);
    appendSeamJoinPoints(current, join);
    seamGeomLog('join', {cornerIdx, style, seamA, seamB, joinType: style, joinCount: join.length});
  }
  function offsetSampleAt(shape, edgeIdx, t, seamPx){
    const g = edgePointAndNormalOutward(shape, edgeIdx, t);
    return {
      onOffset: {x: g.point.x + g.nx*seamPx, y: g.point.y + g.ny*seamPx},
      tx: g.tx, ty: g.ty, nx: g.nx, ny: g.ny, onBoundary: g.point
    };
  }
  function offsetTangentLineIntersect(shape, prevE, nextE, seamA, seamB){
    const tPad = 0.006;
    const a0 = offsetSampleAt(shape, prevE, Math.max(0, 1 - tPad), seamA);
    const a1 = offsetSampleAt(shape, prevE, 1, seamA);
    const b0 = offsetSampleAt(shape, nextE, 0, seamB);
    const b1 = offsetSampleAt(shape, nextE, Math.min(1, tPad), seamB);
    const ext = Math.max(seamA, seamB, cmToPx(1)) * 80;
    return lineIntersect(
      a1.onOffset, {x: a1.onOffset.x - a0.tx*ext, y: a1.onOffset.y - a0.ty*ext},
      b0.onOffset, {x: b0.onOffset.x + b1.tx*ext, y: b0.onOffset.y + b1.ty*ext}
    );
  }
  function cleanEdgeOffsetPolyline(pts){
    return seamNumericCleanup(pts, false);
  }
  /**
   * Corner trim must only adjust the edge END — never search the whole polyline for the
   * closest sample to a miter apex (that truncates curved offsets to a mid-edge stub and
   * makes the orange seam disappear).
   */
  function trimPolylineAtEnd(pts, cutPt){
    if(!pts || !pts.length) return cutPt ? [cutPt] : [];
    if(!cutPt) return pts.slice();
    const out = pts.length >= 2 ? pts.slice(0, -1) : [];
    out.push(cutPt);
    return collapseNearDuplicatePoints(out, cmToPxAbs(0.02));
  }
  /** Corner trim must only adjust the edge START — same rule as trimPolylineAtEnd. */
  function trimPolylineAtStart(pts, cutPt){
    if(!pts || !pts.length) return cutPt ? [cutPt] : [];
    if(!cutPt) return pts.slice();
    const out = [cutPt].concat(pts.length >= 2 ? pts.slice(1) : []);
    return collapseNearDuplicatePoints(out, cmToPxAbs(0.02));
  }
  function computeSeamCornerJoinMeta(shape, prevE, nextE, cornerIdx, seamA, seamB){
    const cornerPt = shape.points[cornerIdx];
    const epsT = 0.007;
    const ob = offsetSampleAt(shape, prevE, 1, seamA).onOffset;
    const obTangentFrom = offsetSampleAt(shape, prevE, Math.max(0, 1 - epsT), seamA).onOffset;
    const oa2 = offsetSampleAt(shape, nextE, 0, seamB).onOffset;
    const ob2 = offsetSampleAt(shape, nextE, Math.min(1, epsT), seamB).onOffset;
    let style = seamCornerStyleAt(shape, cornerIdx);
    const tangIx = offsetTangentLineIntersect(shape, prevE, nextE, seamA, seamB);
    if(style === 'miter' && tangIx && isReflexCorner(shape, cornerIdx)){
      style = 'reflex-bevel';
    }
    let between = seamCornerPoints(style, obTangentFrom, ob, oa2, ob2, cornerPt, seamA, seamB, shape, cornerIdx);
    between = sanitizeSeamCornerJoin(between, cornerPt, seamA, seamB, style, ob, oa2);
    if(!between) between = seamCornerJoinBevelFallback(obTangentFrom, ob, oa2, ob2, cornerPt, seamA, seamB, shape, cornerIdx);
    if((style === 'miter' || style === 'reflex-bevel' || !style) && tangIx && seamMiterApexValid(tangIx, cornerPt, seamA, seamB, shape, cornerIdx, style, ob, oa2)){
      between = [tangIx];
    }
    let trimPrev = ob, trimNext = oa2;
    if(between.length === 1){
      trimPrev = trimNext = between[0];
      between = [];
    } else if(between.length >= 2){
      trimPrev = between[0];
      trimNext = between[between.length - 1];
      between = between.length > 2 ? between.slice(1, between.length - 1) : [];
      if(style !== 'flag' && seamCornerNearlyTangent(obTangentFrom, ob, oa2, ob2)){
        trimPrev = ob;
        trimNext = oa2;
        between = [];
      }
    }
    const meta = { trimPrev, trimNext, between, cornerPt, style, ob, oa2, obTangentFrom, oa2t: oa2, ob2, seamA, seamB, prevE, nextE, cornerIdx };
    if(seamDebugOn()){
      const lines = miterJoinLines(shape, cornerIdx, obTangentFrom, ob, oa2, ob2, seamA, seamB);
      console.log('[SEAM corner]', {
        cornerIdx, previousEdge: prevE, nextEdge: nextE, seamA, seamB,
        ob, oa2, obTangentFrom, ob2,
        turn: lines.turn,
        miterDist: tangIx ? dist(tangIx, cornerPt) : null,
        miterLimit: seamMiterLimitPx(seamA, seamB),
        selectedStyle: style
      });
    }
    return meta;
  }
  function validateCornerJoinMeta(meta, existingContour, shape){
    if(!meta.between || !meta.between.length) return meta;
    if(meta.style === 'flag') return meta;
    const trial = existingContour.concat(meta.between);
    if(trial.length >= 4 && polylineSelfIntersects(trial, false)){
      let trim = null;
      if(shape && meta.prevE != null && meta.nextE != null){
        trim = offsetTangentLineIntersect(shape, meta.prevE, meta.nextE, meta.seamA, meta.seamB);
        const limit = seamMiterLimitPx(meta.seamA, meta.seamB);
        if(trim && dist(trim, meta.cornerPt) > limit + cmToPxAbs(0.1)) trim = null;
      }
      if(trim){
        return {...meta, between: [], trimPrev: trim, trimNext: trim};
      }
      return {...meta, between: [], trimPrev: meta.ob, trimNext: meta.oa2};
    }
    return meta;
  }
  /**
   * Close an open seam run at a piece vertex where the next/prev edge has no allowance —
   * line from the offset endpoint back to the stitching-line corner (inward), not a
   * perpendicular tick that sticks out past the corner.
   */
  function seamRunOpenBoundaryCap(shape, edgeIdx, which, seamPx){
    const t = which === 'start' ? 0 : 1;
    const n = shape.points.length;
    const cornerIdx = which === 'start' ? edgeIdx : (shape.closed ? (edgeIdx + 1) % n : edgeIdx + 1);
    if(cornerIdx < 0 || cornerIdx >= n) return [];
    const cornerPt = shape.points[cornerIdx];
    const s0 = offsetSampleAt(shape, edgeIdx, t, seamPx);
    if(dist(s0.onOffset, cornerPt) < cmToPxAbs(0.02)) return [];
    return [cornerPt];
  }
  /** Single authoritative seam run builder — full ring or partial run, no alternate builders. */
  function seamEngineBuildRun(shape, run, edgeAmounts, offsetPointsForEdge, closesFullRing){
    const n = shape.points.length;
    const joins = [];
    for(let ri=0; ri<run.length - 1; ri++){
      const cornerIdx = shape.closed ? (run[ri] + 1) % n : run[ri] + 1;
      joins.push(computeSeamCornerJoinMeta(shape, run[ri], run[ri + 1], cornerIdx,
        seamAmountAt(shape, run[ri], edgeAmounts), seamAmountAt(shape, run[ri + 1], edgeAmounts)));
    }
    if(closesFullRing && run.length > 1){
      joins.push(computeSeamCornerJoinMeta(shape, run[run.length - 1], run[0], 0,
        seamAmountAt(shape, run[run.length - 1], edgeAmounts), seamAmountAt(shape, run[0], edgeAmounts)));
    }
    let contour = [];
    const wrapJoin = closesFullRing && joins.length ? joins[joins.length - 1] : null;
    for(let ri=0; ri<run.length; ri++){
      const i = run[ri];
      const seamA = seamAmountAt(shape, i, edgeAmounts);
      let pl = offsetPointsForEdge(shape, i, seamA);
      if((!pl || pl.length < 2) && offsetPointsForEdge === seamOffsetPointsPure){
        pl = seamOffsetPointsPureChordFallback(shape, i, seamA);
      }
      if(!pl || pl.length < 2){
        seamGeomLog('edge-skip', {edgeIndex: i, seamPx: seamA, reason:'no-offset-points'});
        continue;
      }
      pl = seamNumericCleanup(pl, false);
      seamGeomLog('edge', {
        edgeIndex: i, seamPx: seamA, isCurve: !!shape.segCurve[i],
        sampleCount: pl.length
      });
      const joinBefore = ri > 0 ? joins[ri - 1] : (closesFullRing && wrapJoin ? wrapJoin : null);
      const joinAfter = ri < run.length - 1 ? joins[ri] : (closesFullRing && ri === run.length - 1 ? wrapJoin : null);
      if(joinBefore) pl = trimPolylineAtStart(pl, joinBefore.trimNext);
      if(joinAfter) pl = trimPolylineAtEnd(pl, joinAfter.trimPrev);
      if(joinBefore && (ri > 0 || closesFullRing)){
        const jb = validateCornerJoinMeta(joinBefore, contour, shape);
        if(jb.between && jb.between.length) appendSeamJoinPoints(contour, jb.between);
      }
      if(ri === 0 && !closesFullRing){
        appendSeamJoinPoints(contour, seamRunOpenBoundaryCap(shape, i, 'start', seamA));
      }
      appendSeamJoinPoints(contour, pl);
    }
    if(!closesFullRing && run.length){
      const lastE = run[run.length - 1];
      appendSeamJoinPoints(contour, seamRunOpenBoundaryCap(shape, lastE, 'end', seamAmountAt(shape, lastE, edgeAmounts)));
    }
    contour = seamNumericCleanup(contour, closesFullRing);
    // Never silently delete a seam run — validation may demote joins earlier, but a
    // computed contour must still be drawn.
    if(contour.length >= 4 && polylineSelfIntersects(contour, closesFullRing)){
      seamGeomLog('validate', {ok:false, reason:'self-intersect', kept:true, points:contour.length});
    }
    return contour.length > 1 ? contour : null;
  }
  function buildSeamRunPolylines(shape, edgeAmounts, offsetPointsForEdge){
    stripInertFullPatternSeamMetadata(shape);
    if(shape.fullPatternBridges && shape.fullPatternBridges.some(b=>!!b)){
      refreshFullPatternSourcePoints(shape);
      fillFullPatternEdgeSeamGaps(shape);
    }
    const sc = segCount(shape);
    const polylines = [];
    seamEdgeRuns(shape, edgeAmounts).forEach(run=>{
      const closesFullRing = shape.closed && run.length === sc;
      seamGeomLog('run', {closesFullRing, run, segCount: sc});
      const contour = seamEngineBuildRun(shape, run, edgeAmounts, offsetPointsForEdge, closesFullRing);
      if(contour && contour.length > 1) polylines.push(contour);
    });
    return polylines;
  }
  /** Authoritative seam offset geometry (preview + cut path share edge offset + join logic). */
  function buildSeamGeometry(shape, edgeAmounts, opts){
    opts = opts || {};
    const withNotches = !!opts.withNotches;
    const offsetFn = withNotches
      ? (s, i, amt)=> edgeOffsetPoints(s, i, amt)
      : (s, i, amt)=> seamOffsetPointsPure(s, i, amt);
    return buildSeamRunPolylines(shape, edgeAmounts, offsetFn);
  }
  /** Adaptive t parameters along an edge — flatness tied to seam width for smooth offset curves. */
  function flattenEdgeTsForOffset(shape, edgeIdx, seamPx){
    const [a,b] = edgeEndpoints(shape, edgeIdx);
    if(!shape.segCurve[edgeIdx]) return [0, 1];
    const ctrl = shape.segControl[edgeIdx] || defaultControl(a,b);
    const maxErr = Math.max(cmToPxAbs(0.035), Math.min(Math.abs(seamPx) * 0.1, cmToPxAbs(0.22)));
    let ts = [0, 1];
    for(let iter=0; iter<32; iter++){
      let changed = false;
      const next = [ts[0]];
      for(let i=0;i<ts.length-1;i++){
        const ta = ts[i], tb = ts[i+1];
        const pa = bezierPoint(a,b,ctrl,ta), pb = bezierPoint(a,b,ctrl,tb);
        const tm = (ta+tb)*0.5, pm = bezierPoint(a,b,ctrl,tm);
        const mid = {x:(pa.x+pb.x)*0.5, y:(pa.y+pb.y)*0.5};
        if(dist(pm, mid) > maxErr && (tb-ta) > 1/420){
          next.push(tm);
          changed = true;
        }
        next.push(tb);
      }
      ts = next;
      if(!changed || ts.length > 520) break;
    }
    const minPts = 32;
    if(ts.length < minPts){
      const uni = [];
      for(let k=1;k<minPts;k++) uni.push(k/minPts);
      return Array.from(new Set(ts.concat(uni))).sort((x,y)=>x-y);
    }
    return ts;
  }
  /** Resolve corner style for seam joins — miter default; reflex uses intersection trim unless notched. */
  function seamCornerStyleAt(shape, cornerIdx){
    const style = (shape.cornerStyles && shape.cornerStyles[cornerIdx]) || 'miter';
    if(isReflexCorner(shape, cornerIdx)){
      if(style === 'notch') return 'notch';
      if(style === 'flag') return 'flag';
      return 'reflex-bevel';
    }
    if(style === 'round'){
      const n = shape.points.length;
      const sc = segCount(shape);
      const prevEdge = shape.closed ? (cornerIdx - 1 + n) % n : cornerIdx - 1;
      const nextEdge = cornerIdx < sc ? cornerIdx : -1;
      const prevStraight = prevEdge >= 0 && prevEdge < sc && !shape.segCurve[prevEdge];
      const nextStraight = nextEdge >= 0 && !shape.segCurve[nextEdge];
      if(prevStraight && nextStraight) return 'miter';
    }
    return style;
  }

  function polylineSelfIntersects(pts, closed){
    const n = pts.length;
    if(n<4) return false;
    const sc = closed ? n : n-1;
    for(let i=0;i<sc;i++){
      for(let j=i+2;j<sc;j++){
        if(closed && i===0 && j===sc-1) continue;
        if(segIntersect2(pts[i], pts[(i+1)%n], pts[j], pts[(j+1)%n])) return true;
      }
    }
    return false;
  }
  function shapeHasFullSeamAllowance(shape){
    if(!shape || !shape.closed) return false;
    const sc = segCount(shape);
    for(let i=0;i<sc;i++){
      if(shape.foldEdge===i) return false;
      const v = shape.edgeSeam[i];
      if(v==null || Math.abs(v)<0.5) return false;
    }
    return true;
  }

  function buildSeamPolylines(shape){
    // Same V/U nicks as the cut path so notches show on the dashed seam allowance line.
    return buildSeamGeometry(shape, null, {withNotches: true});
  }

  // ---------- path building ----------
  function buildPathD(shape){
    const n = shape.points.length;
    const sc = segCount(shape);
    let d = 'M '+shape.points[0].x+' '+shape.points[0].y+' ';
    for(let i=0;i<sc;i++){
      const a = shape.points[i], b = shape.points[(i+1)%n];
      if(shape.segCurve[i]){
        const ctrl = shape.segControl[i];
        if(Array.isArray(ctrl)){
          d += 'C '+ctrl[0].x+' '+ctrl[0].y+' '+ctrl[1].x+' '+ctrl[1].y+' '+b.x+' '+b.y+' ';
        } else {
          const c = ctrl || straightQuadraticControl(a,b);
          d += 'Q '+c.x+' '+c.y+' '+b.x+' '+b.y+' ';
        }
      } else {
        d += 'L '+b.x+' '+b.y+' ';
      }
    }
    if(shape.closed) d += 'Z';
    return d;
  }

  function segmentPathD(shape, i){
    const n = shape.points.length;
    const [a,b] = edgeEndpoints(shape,i);
    let d = 'M '+a.x+' '+a.y+' ';
    if(shape.segCurve[i]){
      const ctrl = shape.segControl[i];
      if(Array.isArray(ctrl)){
        d += 'C '+ctrl[0].x+' '+ctrl[0].y+' '+ctrl[1].x+' '+ctrl[1].y+' '+b.x+' '+b.y+' ';
      } else {
        const c = ctrl || straightQuadraticControl(a,b);
        d += 'Q '+c.x+' '+c.y+' '+b.x+' '+b.y+' ';
      }
    } else {
      d += 'L '+b.x+' '+b.y+' ';
    }
    return d;
  }

  /** In-progress Trace buffer — same segment rules as buildPathD (cubic + quadratic). */
  function traceBufferPathD(tr){
    const pts = tr.points;
    if(pts.length < 2) return '';
    let d = 'M '+pts[0].x+' '+pts[0].y+' ';
    for(let i=1;i<pts.length;i++){
      const a=pts[i-1], b=pts[i];
      if(tr.segCurve[i-1]){
        const ctrl = tr.segControl[i-1];
        if(Array.isArray(ctrl)){
          d += 'C '+ctrl[0].x+' '+ctrl[0].y+' '+ctrl[1].x+' '+ctrl[1].y+' '+b.x+' '+b.y+' ';
        } else {
          const c = ctrl || straightQuadraticControl(a,b);
          d += 'Q '+c.x+' '+c.y+' '+b.x+' '+b.y+' ';
        }
      } else {
        d += 'L '+b.x+' '+b.y+' ';
      }
    }
    return d;
  }

  // ---------- rendering ----------
  /** Convert a desired on-screen radius (CSS px) to SVG user units for the current viewBox + stage size. */
  function svgScreenPxToUser(nominalPx){
    const stage = getStage();
    const rect = stage && stage.getBoundingClientRect();
    const stageW = rect && rect.width >= 2 ? rect.width : VIEW_W;
    return nominalPx * (view.w / stageW);
  }
  function svgEl(tag, attrs){
    const e=document.createElementNS(SVGNS,tag);
    for(const k in attrs){
      let v = attrs[k];
      if(tag==='circle' && k==='r') v = svgScreenPxToUser(v);
      e.setAttribute(k,v);
    }
    return e;
  }

  function renderGrid(){
    const g = svgEl('g', {});
    const wcsUi = uiColors();
    const {unitPx, scalePx, minorStep, majorStep, minorUnits, majorUnits} = adaptiveGridSteps();
    const pad = majorStep;
    const x0 = Math.floor((view.x - pad) / majorStep) * majorStep;
    const x1 = Math.ceil((view.x + view.w + pad) / majorStep) * majorStep;
    const y0 = Math.floor((view.y - pad) / majorStep) * majorStep;
    const y1 = Math.ceil((view.y + view.h + pad) / majorStep) * majorStep;
    // app.css applies vector-effect:non-scaling-stroke to svg#stage line, so stroke-width is already in screen px.
    const swMajor = 1;
    const swMinor = 0.6;
    const fontSz = +(9 * scalePx).toFixed(2);
    g.appendChild(svgEl('rect', {x:x0, y:y0, width:Math.max(majorStep, x1-x0), height:Math.max(majorStep, y1-y0), fill:wcsUi.canvasFill, 'pointer-events':'none'}));
    for(let x=x0; x<=x1+0.01; x+=minorStep){
      const u = Math.round(x / unitPx);
      const major = (u % majorUnits) === 0;
      g.appendChild(svgEl('line',{x1:x,y1:y0,x2:x,y2:y1, stroke:major?wcsUi.gridMajor:wcsUi.gridMinor,'stroke-width':major?swMajor:swMinor}));
    }
    for(let y=y0; y<=y1+0.01; y+=minorStep){
      const u = Math.round(y / unitPx);
      const major = (u % majorUnits) === 0;
      g.appendChild(svgEl('line',{x1:x0,y1:y,x2:x1,y2:y, stroke:major?wcsUi.gridMajor:wcsUi.gridMinor,'stroke-width':major?swMajor:swMinor}));
    }
    const topLabelY = Math.max(12 * scalePx, view.y + 12 * scalePx);
    const leftLabelX = Math.max(4 * scalePx, view.x + 5 * scalePx);
    for(let x=x0; x<=x1+0.01; x+=majorStep){
      if(x < view.x - majorStep*0.2 || x > view.x + view.w) continue;
      const t=svgEl('text',{x:x + 3 * scalePx, y:topLabelY, fill:wcsUi.gridLabel, 'font-size':fontSz});
      t.textContent = Math.round(x / unitPx) + state.unit;
      g.appendChild(t);
    }
    for(let y=Math.max(y0, majorStep); y<=y1+0.01; y+=majorStep){
      if(y < view.y + 18 * scalePx || y > view.y + view.h) continue;
      const t=svgEl('text',{x:leftLabelX, y:y - 2 * scalePx, fill:wcsUi.gridLabel, 'font-size':fontSz});
      t.textContent = Math.round(y / unitPx);
      g.appendChild(t);
    }
    return g;
  }

  function appendShapeCanvasLabel(g, shape, wcsUi){
    if(!g || !shape) return;
    // Skip un-renamed mirror pieces so the source piece's name covers a live-mirrored pattern piece.
    if((shape.mirrorOf || shape.isMirrorPiece) && !shape.customLabelSet) return;
    const useHalves = !!(shape.mergeHalves && shape.mergeHalves.length && !shape.customLabelSet);
    if(useHalves){
      shape.mergeHalves.forEach(half=>{
        const c = centroid(half.points);
        const lbl = svgEl('text',{x:c.x,y:c.y,fill:wcsUi.gridLabel,'font-size':10,'text-anchor':'middle','pointer-events':'none','data-shape-label':shape.id});
        lbl.textContent = half.label; g.appendChild(lbl);
      });
    } else {
      const c = centroid(shape.points);
      const lbl = svgEl('text',{x:c.x,y:c.y,fill:wcsUi.gridLabel,'font-size':10,'text-anchor':'middle','pointer-events':'none','data-shape-label':shape.id});
      lbl.textContent = shape.label; g.appendChild(lbl);
    }
    if(shape.pieceInfo && (shape.pieceInfo.fabric || shape.pieceInfo.ply>1 || shape.pieceInfo.cutQty>1) && !useHalves){
      const c = centroid(shape.points);
      const info = [shape.pieceInfo.fabric, 'Cut '+(shape.pieceInfo.cutQty||1), 'Ply '+(shape.pieceInfo.ply||1)].filter(Boolean).join(' · ');
      const lbl2 = svgEl('text',{x:c.x,y:c.y+13,fill:wcsUi.gridLabel,'font-size':8.5,'text-anchor':'middle','pointer-events':'none','data-shape-info':shape.id});
      lbl2.textContent = info; g.appendChild(lbl2);
    }
  }
  function syncShapeLabelDOM(shape){
    if(!shape) return;
    if(svg){
      const g = svg.querySelector('g[data-shape="'+shape.id+'"]');
      if(g){
        const lbls = g.querySelectorAll('[data-shape-label="'+shape.id+'"]');
        const hasInfoNeed = !!(shape.pieceInfo && (shape.pieceInfo.fabric || shape.pieceInfo.ply>1 || shape.pieceInfo.cutQty>1));
        const hasInfoEl = !!g.querySelector('[data-shape-info="'+shape.id+'"]');
        if(lbls.length === 1 && (!hasInfoNeed || hasInfoEl)){
          lbls[0].textContent = shape.label;
        } else {
          lbls.forEach(n=>n.remove());
          g.querySelectorAll('[data-shape-info="'+shape.id+'"]').forEach(n=>n.remove());
          appendShapeCanvasLabel(g, shape, uiColors());
        }
      }
    }
    const panel = document.getElementById('panelBody');
    if(panel){
      panel.querySelectorAll('.panel-piece-name').forEach(el=>{ el.textContent = shape.label; });
      panel.querySelectorAll('[data-piece-title="'+shape.id+'"]').forEach(el=>{ el.textContent = shape.label; });
      panel.querySelectorAll('[data-pick-shape="'+shape.id+'"] .name').forEach(el=>{
        el.textContent = shape.label + (shape.closed ? '' : ' (open)');
      });
    }
    updateStatus();
  }
  // render() rebuilds the side panel's HTML too, which would normally steal focus out of whatever
  // input the user is actively typing in. This wrapper remembers which field (by id) and cursor
  // position was focused, re-renders, then restores both — so a live preview can re-render on every
  // keystroke without breaking typing.
  function renderPreserveFocus(opts){
    opts = opts || {};
    const el = focusedEl();
    const id = el && el.id;
    const selStart = el && el.selectionStart, selEnd = el && el.selectionEnd;
    render(opts);
    if(id){
      const again = document.getElementById(id);
      if(again && again.focus){
        again.focus();
        if(typeof selStart==='number' && again.setSelectionRange){
          try{ again.setSelectionRange(selStart, selEnd); }catch(e){}
        }
      }
    }
  }
  /** Purple X markers — drawn above vertices/cut lines so clicks behave like corner points. */
  function appendShapeButtonMarkers(g, shape){
    const shapeActive = shape.id===state.selectedShapeId || state.multiSelect.includes(shape.id);
    (shape.buttonPoints||[]).forEach((bp,bi)=>{
      const gradeBtnSel = toolIsGradeFamily() && state.selectedShapeId===shape.id
        && (state.selectedGradeButton===bi || state.selectMultiButtons.includes(bi));
      const btnToolSel = state.tool==='button' && state.buttonSel.shapeId===shape.id && state.buttonSel.selectedIdx===bi;
      const selectBtnSel = (state.tool==='select' || state.tool==='move') && shapeActive
        && ((state.buttonSel.shapeId===shape.id && state.buttonSel.selectedIdx===bi)
          || (state.selectedShapeId===shape.id && state.selectMultiButtons.includes(bi)));
      const isSel = btnToolSel || gradeBtnSel || selectBtnSel;
      const gradeBtnExcluded = toolIsGradeFamily() && isButtonGradeExcluded(bp);
      const r = 5;
      const btnPickable = toolIsGradeFamily() || state.tool==='draw' || state.tool==='button'
        || state.tool==='select' || state.tool==='move';
      const pickR = btnPickable ? 12 : 7;
      const btnCursor = btnPickable ? 'pointer' : 'grab';
      const markColor = '#c9a4ff';
      const markWidth = 1.6;
      if(btnPickable){
        g.appendChild(svgEl('circle',{cx:bp.x,cy:bp.y,r:pickR,fill:'transparent',
          'data-button-point':shape.id,'data-button-index':bi, style:btnCursor}));
      }
      if(isSel){
        const ring = gradeBtnExcluded ? '#8fa8ff' : '#ffd23f';
        g.appendChild(svgEl('circle',{cx:bp.x,cy:bp.y,r:7,fill:'none',stroke:ring,'stroke-width':2,'pointer-events':'none'}));
      } else if(gradeBtnExcluded){
        g.appendChild(svgEl('circle',{cx:bp.x,cy:bp.y,r:6,fill:'none',stroke:'#8fa8ff','stroke-width':1.4,'pointer-events':'none'}));
      }
      g.appendChild(svgEl('circle',{cx:bp.x,cy:bp.y,r, fill:'none', stroke:markColor,'stroke-width':markWidth,'pointer-events':'none'}));
      g.appendChild(svgEl('path',{d:'M '+(bp.x-r*0.55)+' '+(bp.y-r*0.55)+' L '+(bp.x+r*0.55)+' '+(bp.y+r*0.55)+' M '+(bp.x+r*0.55)+' '+(bp.y-r*0.55)+' L '+(bp.x-r*0.55)+' '+(bp.y+r*0.55), stroke:markColor,'stroke-width':markWidth,'pointer-events':'none'}));
    });
  }

  function render(opts){
    opts = opts || {};
    syncMirroredShapes();
    ensureOpenLinesIndependent();
    syncMergePanelFromShapes();
    if(!opts.skipHistory) recordHistoryIfChanged();
    svg = getStage();
    try {
    if(!svg) throw new Error('missing #stage');
    const wcsUi = uiColors();
    svg.innerHTML='';
    if(state.view.showGrid) svg.appendChild(renderGrid());
    if(state.view.showAxis){
      const ax = svgEl('g', {'pointer-events':'none'});
      ax.appendChild(svgEl('line',{x1:0,y1:0,x2:VIEW_W,y2:0,stroke:'#94a3b8','stroke-width':1.2,'stroke-dasharray':'4,4'}));
      ax.appendChild(svgEl('line',{x1:0,y1:0,x2:0,y2:VIEW_H,stroke:'#94a3b8','stroke-width':1.2,'stroke-dasharray':'4,4'}));
      svg.appendChild(ax);
    }
    if(state.traceImage){
      svg.appendChild(svgEl('image',{x:0,y:0,width:state.traceImage.w,height:state.traceImage.h,
        href:state.traceImage.href, opacity:0.55, 'pointer-events':'none'}));
    }

    state.shapes.forEach(shape=>{
      const g = svgEl('g', state.tool==='marker' ? {'data-shape':shape.id, opacity:0.16, 'pointer-events':'none'} : {'data-shape':shape.id});
      const shapeActive = shape.id===state.selectedShapeId || state.multiSelect.includes(shape.id);
      const pieceHighlight = shapeActive && state.selectedPointIndex===null &&
        !(state.selectedEdge && state.selectedEdge.shapeId===shape.id);
      const n = shape.points.length, sc = segCount(shape);

      // seam allowance — hide while Seam tool is picking (no edge / incomplete 2-point range yet)
      const seamOverlayWhilePicking = state.tool==='seam'
        && !state.selectedEdge
        && state.seamRange.indices.length < 2
        && !state.selectedCorner;
      if(state.seamDebugEdgeOverlays && state.seamDebugEdgeOverlays.shapeId === shape.id){
        state.seamDebugEdgeOverlays.edges.forEach(seg=>{
          if(!seg.pts || seg.pts.length < 2) return;
          let d = 'M '+seg.pts[0].x+' '+seg.pts[0].y+' ';
          for(let k=1;k<seg.pts.length;k++) d += 'L '+seg.pts[k].x+' '+seg.pts[k].y+' ';
          g.appendChild(svgEl('path',{d, fill:'none', stroke:seg.color||'#e040fb','stroke-width':1.8,opacity:.95, 'pointer-events':'none'}));
        });
      }

      // main path
      const sw = shape.strokeWidth != null ? shape.strokeWidth : 1.4;
      const fo = shape.fillOpacity != null ? shape.fillOpacity : 0.13;
      const defaultFillColor = '#c5e4ff';
      const fillHex = (shape.fillColor && shape.fillColor !== defaultFillColor) ? shape.fillColor : shape.color;
      const fillAlpha = Math.round(Math.max(0, Math.min(1, fo)) * 255).toString(16).padStart(2,'0');
      const dashMap = {solid:null, dash:'6,4', dot:'2,3'};
      const dash = dashMap[shape.lineDash || 'solid'];
      const hasMergeHalves = !!(shape.mergeHalves && shape.mergeHalves.length);
      if(hasMergeHalves){
        shape.mergeHalves.forEach(half=>{
          const dHalf = pathDForMergeHalf(half);
          if(!dHalf) return;
          const hfo = half.fillOpacity != null ? half.fillOpacity : fo;
          const hsw = half.strokeWidth != null ? half.strokeWidth : sw;
          const hFillHex = (half.fillColor && half.fillColor !== defaultFillColor) ? half.fillColor : half.color;
          const hFillAlpha = Math.round(Math.max(0, Math.min(1, hfo)) * 255).toString(16).padStart(2,'0');
          const hStroke = pieceHighlight ? wcsUi.strokeSel : half.color;
          const hSw = pieceHighlight ? Math.max(hsw, 1.8) : hsw;
          g.appendChild(svgEl('path',{d:dHalf, fill:hFillHex+hFillAlpha, stroke:hStroke, 'stroke-width':hSw, 'pointer-events':'none'}));
        });
      }
      const pathAttrs = {d:buildPathD(shape), fill: (shape.closed && !hasMergeHalves) ? fillHex+fillAlpha : 'none',
        stroke: hasMergeHalves ? 'none' : (pieceHighlight?wcsUi.strokeSel:shape.color),
        'stroke-width': hasMergeHalves ? 0 : (pieceHighlight?Math.max(sw,1.8):sw), 'data-shape-body':shape.id};
      if(dash) pathAttrs['stroke-dasharray'] = dash;
      const path = svgEl('path', pathAttrs);
      path.setAttribute('pointer-events', pieceBodyPointerEventsForTool(state.tool, shape));
      g.appendChild(path);

      // Seam allowance on top of fill so dashes and notch nicks are visible (not buried under fill).
      if(!seamOverlayWhilePicking){
        buildSeamPolylines(shape).forEach(pts=>{
          let d = 'M '+pts[0].x+' '+pts[0].y+' ';
          for(let k=1;k<pts.length;k++) d += 'L '+pts[k].x+' '+pts[k].y+' ';
          g.appendChild(svgEl('path',{d, fill:'none', stroke:'#f0a960','stroke-width':1.4,'stroke-dasharray':'5,4',opacity:.9, 'pointer-events':'none'}));
        });
      }

      // fold line — the classic "place on fold" symbol (long dash / short dash), drawn over the
      // plain boundary so it reads clearly on screen and in print; that edge carries no seam
      // allowance since the fabric itself is continuous there.
      if(shape.foldEdge!==null && shape.foldEdge<sc){
        g.appendChild(svgEl('path',{d: segmentPathD(shape,shape.foldEdge), fill:'none', stroke:'#4ecdc4','stroke-width':2.4,
          'stroke-dasharray':'10,3,2,3', 'pointer-events':'none'}));
        const {point:foldMid} = edgePointAndNormal(shape, shape.foldEdge, 0.5);
        const lbl = svgEl('text',{x:foldMid.x,y:foldMid.y-8,fill:'#4ecdc4','font-size':9,'font-weight':600,'text-anchor':'middle','pointer-events':'none'});
        lbl.textContent = 'FOLD'; g.appendChild(lbl);
      }
      // fold crease left by the Fold/Unfold tool — a straight construction line between the two
      // points the fold was made on, not necessarily an existing edge of the piece
      if(shape.foldInfo){
        const A = shape.points[shape.foldInfo.axisA], B = shape.points[shape.foldInfo.axisB];
        g.appendChild(svgEl('line',{x1:A.x,y1:A.y,x2:B.x,y2:B.y, stroke:'#ffd23f','stroke-width':2.4,
          'stroke-dasharray':'10,3,2,3', 'pointer-events':'none'}));
        const mid = {x:(A.x+B.x)/2, y:(A.y+B.y)/2};
        const lbl = svgEl('text',{x:mid.x,y:mid.y-8,fill:'#ffd23f','font-size':9,'font-weight':600,'text-anchor':'middle','pointer-events':'none'});
        lbl.textContent = 'FOLDED'; g.appendChild(lbl);
      }

      // invisible-ish thicker edge hit targets + highlight for selected edge — follows the real curve, not the straight chord
      const seamRangeEdgeSet = (state.tool==='seam' && state.seamRange.shapeId===shape.id && state.seamRange.indices.length===2)
        ? new Set(seamRangeEdgeIndices(shape, state.seamRange.indices[0], state.seamRange.indices[1]))
        : null;
      const offsetRangeEdgeSet = (state.tool==='offset' && state.offsetSel.shapeId===shape.id && state.offsetSel.rangeIndices.length===2)
        ? new Set(offsetRangeEdgeIndices(shape, state.offsetSel.rangeIndices[0], state.offsetSel.rangeIndices[1]))
        : null;
      // Mirror axis uses the solid+dotted division overlay (not a thick edge paint) so outside dashes stay clear.
      for(let i=0;i<sc;i++){
        const isSelEdge = state.selectedEdge && state.selectedEdge.shapeId===shape.id && state.selectedEdge.index===i;
        const isAlignEdge = state.tool==='align' && state.alignSel.shapeId===shape.id && state.alignSel.edgeIndex===i && state.alignSel.cutlineIndex==null;
        const isDartEdge = state.tool==='dart' && state.dartSel.mode==='create'
          && state.dartSel.shapeId===shape.id && state.dartSel.edgeIdx===i;
        const isRangeEdge = (seamRangeEdgeSet && seamRangeEdgeSet.has(i)) || (offsetRangeEdgeSet && offsetRangeEdgeSet.has(i));
        const edgeColor = isDartEdge ? '#7ee6ff' : (isAlignEdge ? '#38bdf8' : (isSelEdge ? '#f0a960' : (isRangeEdge ? '#ffe066' : 'transparent')));
        g.appendChild(svgEl('path',{d: segmentPathD(shape,i), fill:'none', stroke: edgeColor,'stroke-width':(isSelEdge||isRangeEdge||isAlignEdge||isDartEdge)?4:14,
          'data-shape-edge':shape.id,'data-edge-index':i, style:'cursor:pointer'}));
      }

      // curve control handles
      for(let i=0;i<sc;i++){
        if(shape.segCurve[i]){
          const [a,b] = edgeEndpoints(shape,i);
          let ctrl = shape.segControl[i];
          if(!Array.isArray(ctrl)){
            const q = (ctrl && typeof ctrl.x==='number') ? ctrl : straightQuadraticControl(a,b);
            ctrl = [
              {x: a.x+2/3*(q.x-a.x), y: a.y+2/3*(q.y-a.y)},
              {x: b.x+2/3*(q.x-b.x), y: b.y+2/3*(q.y-b.y)}
            ];
            shape.segControl[i] = ctrl;
          }
          g.appendChild(svgEl('line',{x1:a.x,y1:a.y,x2:ctrl[0].x,y2:ctrl[0].y, stroke:'#4fb8e8','stroke-width':1.2, 'pointer-events':'none'}));
          g.appendChild(svgEl('line',{x1:b.x,y1:b.y,x2:ctrl[1].x,y2:ctrl[1].y, stroke:'#4fb8e8','stroke-width':1.2, 'pointer-events':'none'}));
          ctrl.forEach((c,sub)=>{
            g.appendChild(svgEl('circle',{cx:c.x,cy:c.y,r:4.5,fill:'#0e0f11',stroke:'#4fb8e8','stroke-width':1.6,
              'data-shape-control':shape.id,'data-control-index':i,'data-control-sub':sub, style:'cursor:grab'}));
          });
        }
      }

      // notches (on seam allowance line when the edge has seam; otherwise on the cut edge)
      (shape.notches||[]).forEach((nt,ni)=>{
        const geo = notchDisplayGeometry(shape, nt);
        const {px, py, inx, iny, tx, ty, depthPx, halfW} = geo;
        const type = nt.type||'v';
        const highlight = notchHighlightOnSize(shape, ni, state.baseSizeIndex);
        const commonAttrs = {stroke: highlight?'#ffd23f':'#e8617c', 'stroke-width': highlight?2.4:1.6, fill:'none',
          'data-shape-notch':shape.id,'data-notch-index':ni, style:'cursor:pointer'};
        if(type==='u'){
          // legacy box/U notch — no longer offered in the UI, kept so old saved files still render right
          const p1={x:px-tx*halfW, y:py-ty*halfW};
          const p2={x:px+tx*halfW, y:py+ty*halfW};
          const p1o={x:p1.x+inx*depthPx, y:p1.y+iny*depthPx};
          const p2o={x:p2.x+inx*depthPx, y:p2.y+iny*depthPx};
          const d = 'M '+p1.x+' '+p1.y+' L '+p1o.x+' '+p1o.y+' L '+p2o.x+' '+p2o.y+' L '+p2.x+' '+p2.y;
          g.appendChild(svgEl('path',{d, ...commonAttrs}));
        } else if(type==='t'){
          // legacy T notch — no longer offered in the UI, kept so old saved files still render right
          const tip = {x:px+inx*depthPx, y:py+iny*depthPx};
          const c1 = {x:tip.x-tx*halfW, y:tip.y-ty*halfW};
          const c2 = {x:tip.x+tx*halfW, y:tip.y+ty*halfW};
          const d = 'M '+px+' '+py+' L '+tip.x+' '+tip.y+' M '+c1.x+' '+c1.y+' L '+c2.x+' '+c2.y;
          g.appendChild(svgEl('path',{d, ...commonAttrs}));
        } else if(type==='v'){
          const vHalfW = halfW*0.4;
          const p1={x:px-tx*vHalfW, y:py-ty*vHalfW};
          const p2={x:px+tx*vHalfW, y:py+ty*vHalfW};
          const tip={x:px+inx*depthPx, y:py+iny*depthPx};
          const d = 'M '+p1.x+' '+p1.y+' L '+tip.x+' '+tip.y+' L '+p2.x+' '+p2.y;
          g.appendChild(svgEl('path',{d, stroke:'transparent', 'stroke-width':14, fill:'none',
            'data-shape-notch':shape.id,'data-notch-index':ni, style:'cursor:pointer'}));
          g.appendChild(svgEl('path',{d, ...commonAttrs, 'pointer-events':'none'}));
        } else {
          g.appendChild(svgEl('line',{x1:px,y1:py,x2:px+inx*depthPx,y2:py+iny*depthPx, stroke:'transparent','stroke-width':14,
            'data-shape-notch':shape.id,'data-notch-index':ni, style:'cursor:pointer'}));
          g.appendChild(svgEl('line',{x1:px,y1:py,x2:px+inx*depthPx,y2:py+iny*depthPx, ...commonAttrs, 'pointer-events':'none'}));
        }
        if(geo.onSeam){
          const cut = edgePointAndNormalOutward(shape, nt.edgeIndex, nt.t);
          const cutInward = notchInwardNormal(shape, nt.edgeIndex, nt.t, cut.nx, cut.ny);
          const cutD = notchMarkPathD(cut.point.x, cut.point.y, cutInward.nx, cutInward.ny,
            cut.tx, cut.ty, nt.depth, halfW, type);
          g.appendChild(svgEl('path',{d:cutD, stroke:'transparent', 'stroke-width':14, fill:'none',
            'data-shape-notch':shape.id,'data-notch-index':ni, style:'cursor:pointer'}));
          g.appendChild(svgEl('path',{d:cutD, ...commonAttrs, 'pointer-events':'none'}));
        }
      });

      // grainline (hidden once this piece is part of a mirror pair — the joined piece doesn't need it doubled up)
      if(shape.grainline && !shape.closed) shape.grainline = null;
      if(!shape.mirrorOf && !hasLiveMirror(shape.id)){
        if(!shape.mergeHalves) ensureShapeGrainline(shape);
        const grains = grainlinesForShape(shape);
        grains.forEach((gl, gi)=>{
          const A=gl.a, B=gl.b;
          const dx=B.x-A.x, dy=B.y-A.y, len=Math.hypot(dx,dy)||1;
          const ux=dx/len, uy=dy/len;
          const ah=9, aw=4;
          const grainStroke = pieceHighlight ? wcsUi.accent : wcsUi.strokeSel;
          const grainSw = pieceHighlight ? 1.8 : 1.3;
          g.appendChild(svgEl('line',{x1:A.x,y1:A.y,x2:B.x,y2:B.y, stroke:grainStroke,'stroke-width':grainSw,'pointer-events':'none'}));
          function arrowHead(tipX,tipY,dirx,diry){
            const perpx=-diry, perpy=dirx;
            const backX=tipX-dirx*ah, backY=tipY-diry*ah;
            const w1x=backX+perpx*aw, w1y=backY+perpy*aw;
            const w2x=backX-perpx*aw, w2y=backY-perpy*aw;
            g.appendChild(svgEl('polygon',{points:tipX+','+tipY+' '+w1x+','+w1y+' '+w2x+','+w2y, fill:grainStroke,'pointer-events':'none'}));
          }
          arrowHead(A.x,A.y,-ux,-uy);
          arrowHead(B.x,B.y,ux,uy);
          if(pieceHighlight && gi===0){
            const grabR = 10;
            g.appendChild(svgEl('circle',{cx:A.x,cy:A.y,r:grabR,fill:'transparent','data-shape-grain':shape.id,'data-grain-end':'a',style:'cursor:grab'}));
            g.appendChild(svgEl('circle',{cx:B.x,cy:B.y,r:grabR,fill:'transparent','data-shape-grain':shape.id,'data-grain-end':'b',style:'cursor:grab'}));
          }
        });
      }

      appendShapeCanvasLabel(g, shape, wcsUi);

      // Vertices: closed pieces always show small corner dots (pattern-style). Open lines stay clean
      // unless selected, a point is picked, or View → Show Points is on.
      const offsetPointPickTools = new Set(['offset','seam','split','merge','fold','foldunfold','slash','mirror','transform','align','distribute','fillet','dart','button','blend','notch','delete','removePoint','trace','trace2']);
      const vtxPickAlways = state.view.showPoints || offsetPointPickTools.has(state.tool) || toolIsGradeFamily();
      shape.points.forEach((p,idx)=>{
        const isActivePoint = shape.id===state.selectedShapeId && idx===state.selectedPointIndex;
        let showDot = vtxPickAlways || (shape.closed && !shape.mirrorOf);
        if(!showDot && (state.tool==='select' || state.tool==='move') && (pieceHighlight || isActivePoint ||
            (state.selectMultiVertices.length && state.selectedShapeId===shape.id && state.selectMultiVertices.includes(idx)))) showDot = true;
        const vtxPickable = vtxPickAlways || (showDot && (state.tool==='select' || state.tool==='move' || state.tool==='trace' || state.tool==='trace2'));
        if(!showDot && !vtxPickable) return;
        const inGradeMulti = toolIsGradeFamily() && state.selectedShapeId===shape.id && state.gradeMultiCorners.includes(idx);
        const inSelectMulti = state.selectedShapeId===shape.id && state.selectMultiVertices.includes(idx);
        const gradePinned = toolIsGradeFamily() && state.selectedShapeId===shape.id && isCornerGradeExcluded(shape, idx);
        const isSel = shapeActive && (idx===state.selectedPointIndex || inGradeMulti || inSelectMulti);
        const vtxOnlyPiece = shapeActive && state.selectedPointIndex!==null && !state.multiSelect.length;
        let isMergePick = false;
        if(state.tool==='merge'){
          const m = state.merge;
          if(shape.id===m.aShapeId && m.aIdx.includes(idx)) isMergePick=true;
          if(shape.id===m.bShapeId && m.bIdx.includes(idx)) isMergePick=true;
          if(m.joined && m.unmergePick && m.unmergePick.shapeId===shape.id && m.unmergePick.idx===idx) isMergePick=true;
        }
        let isFoldPick = false;
        if(state.tool==='fold' && shape.id===state.foldSelection.shapeId && state.foldSelection.indices.includes(idx)) isFoldPick=true;
        if(state.tool==='foldunfold' && shape.id===state.foldCrop.shapeId && state.foldCrop.indices.includes(idx)) isFoldPick=true;
        let isFoldTarget = false;
        if(state.tool==='foldunfold' && shape.id===state.foldCrop.shapeId && state.foldCrop.indices.length===2 && state.foldCrop.side){
          const {forward, backward} = foldSets(shape, state.foldCrop.indices[0], state.foldCrop.indices[1]);
          const targetSet = state.foldCrop.side==='forward' ? forward : backward;
          if(targetSet.includes(idx)) isFoldTarget = true;
        }
        let isSeamRangePt = false;
        if(state.tool==='seam' && state.seamRange.shapeId===shape.id && state.seamRange.indices.includes(idx)) isSeamRangePt = true;
        let isOffsetRangePt = false;
        if(state.tool==='offset' && state.offsetSel.shapeId===shape.id && state.offsetSel.rangeIndices.includes(idx)) isOffsetRangePt = true;
        let isSlashPick = false;
        if(state.tool==='slash' && shape.id===state.slash.shapeId && state.slash.indices.includes(idx)) isSlashPick = true;
        let isDistributePick = false;
        if(state.tool==='distribute' && shape.id===state.distributeSel.shapeId && state.distributeSel.indices.includes(idx)) isDistributePick = true;
        let isSplitPick = false;
        if(state.tool==='split' && shape.id===state.split.shapeId){
          if(idx===state.split.startIdx || idx===state.split.endIdx) isSplitPick = true;
        }
        let isDartPick = false;
        if(state.tool==='dart' && shape.id===state.dartSel.shapeId){
          const dt = state.dartSel;
          if(dt.tipIdx===idx || dt.newIdx===idx) isDartPick = true;
        }
        let isMirrorPick = state.tool==='mirror' && shape.id===state.mirrorTargetId && state.mirrorAxis.includes(idx);
        const isMirrorFinishedCorner = shape.mirrorAxisFinished && shape.mirrorAxisCorner && shape.mirrorAxisCorner.includes(idx);
        if(isMirrorFinishedCorner) isMirrorPick = true;
        const visR = (isSel||isMergePick||isFoldPick||isFoldTarget||isSeamRangePt||isOffsetRangePt||isSlashPick||isSplitPick||isDartPick||isMirrorPick||isDistributePick)?6:4;
        const mutedCorner = shape.closed && !isSel && !inGradeMulti && !inSelectMulti && (vtxOnlyPiece || !shapeActive) && !isMergePick && !isFoldPick && !isFoldTarget && !isSeamRangePt && !isOffsetRangePt && !isSlashPick && !isSplitPick && !isDartPick && !isMirrorPick && !isDistributePick;
        const dotR = mutedCorner ? 3.5 : visR;
        let fillColor = shape.color;
        if(isMirrorPick) fillColor = MIRROR_VIOLET;
        else if(gradePinned) fillColor = '#8fa8ff';
        else if(inGradeMulti) fillColor = '#ffe066';
        else if(isSplitPick) fillColor = '#ffd166';
        else if(isSlashPick) fillColor = '#e8617c';
        else if(isDartPick) fillColor = '#7ee6ff';
        else if(isDistributePick) fillColor = '#7c3aed';
        else if(isOffsetRangePt || isSeamRangePt) fillColor = '#ffe066';
        else if(isFoldPick) fillColor = '#4ecdc4';
        else if(isFoldTarget) fillColor = '#ffd23f';
        else if(isMergePick) fillColor = '#c9a4ff';
        else if(isSel) fillColor = '#5eead4';
        const dotFill = mutedCorner ? fillColor : fillColor;
        const dotStroke = mutedCorner ? '#243044' : '#0e0f11';
        const dotSw = mutedCorner ? 1 : 1.5;
        const clCoincident = (state.tool==='select' || state.tool==='move' || state.tool==='cutline')
          && cutlinePointsNearVertex(shape, p);
        if(vtxPickable && !clCoincident){
          g.appendChild(svgEl('circle',{cx:p.x,cy:p.y,r:12,fill:'transparent','pointer-events':'all',
            'data-shape-point':shape.id,'data-point-index':idx, style:'cursor:pointer'}));
        }
        if(showDot){
          g.appendChild(svgEl('circle',{cx:p.x,cy:p.y,r:dotR, fill:dotFill, stroke:dotStroke,'stroke-width':dotSw,
            'pointer-events':'none', opacity: mutedCorner ? 0.85 : 1}));
        }
      });

      // internal cut lines — rendered *after* the piece's own vertices so that a cut-line point
      // sitting exactly on a piece corner (very common now that cut-line points stick to nearby
      // corners) paints on top and wins the click, instead of the piece vertex swallowing it.
      (shape.internalLines||[]).forEach((cl,ci)=>{
        if(cl.points.length<2) return;
        if(!cl.segControl) cl.segControl = (cl.segCurve||[]).map(()=>null);
        // Any curved segment still on the legacy single-handle (quadratic) control gets upgraded
        // to two independent handles right here, using the exact quadratic-to-cubic elevation so
        // the visible curve shape doesn't jump — matching how a main piece edge behaves once you
        // work with it. From then on both ends of the curve can be shaped independently instead of
        // one shared handle pulling the whole segment, which is what was making cut-line curves
        // distort unpredictably as the surrounding points moved.
        (cl.segCurve||[]).forEach((curved,si)=>{
          if(!curved) return;
          const c = cl.segControl[si];
          if(!Array.isArray(c)){
            const a = cl.points[si], b = cl.points[si+1];
            const q = c || defaultControl(a,b);
            cl.segControl[si] = [
              {x: a.x+2/3*(q.x-a.x), y: a.y+2/3*(q.y-a.y)},
              {x: b.x+2/3*(q.x-b.x), y: b.y+2/3*(q.y-b.y)}
            ];
          }
        });
        const isAlignCutline = state.tool==='align' && state.alignSel.shapeId===shape.id && state.alignSel.cutlineIndex===ci;
        const isSelLine = isAlignCutline || (state.selectedCutline && state.selectedCutline.shapeId===shape.id && state.selectedCutline.li===ci);
        let d = 'M '+cl.points[0].x+' '+cl.points[0].y+' ';
        for(let i=1;i<cl.points.length;i++){
          const a=cl.points[i-1], b=cl.points[i];
          if(cl.segCurve && cl.segCurve[i-1]){
            const c = cl.segControl[i-1];
            d += 'C '+c[0].x+' '+c[0].y+' '+c[1].x+' '+c[1].y+' '+b.x+' '+b.y+' ';
          } else {
            d += 'L '+b.x+' '+b.y+' ';
          }
        }
        // wide invisible hit-path underneath makes the line much easier to click than the thin visible stroke
        // (kept select/trace-tool-only so it doesn't block edge/point clicks needed by other tools like Seam or Notch)
        const cutlinePickable = state.tool==='select' || state.tool==='trace2' || state.tool==='align' || state.tool==='cutline';
        const cutlineHandlesVisible = cutlinePickable || state.tool==='grade' || state.tool==='move';
        // Move tool: cut lines paint on the piece only — no separate line/point hits (whole-piece drag).
        if(cutlinePickable){
          g.appendChild(svgEl('path',{d, fill:'none', stroke:'transparent', 'stroke-width':16,
            'data-shape-cutline':shape.id, 'data-cutline-index':ci, style:'cursor:pointer'}));
        }
        g.appendChild(svgEl('path',{d, fill:'none', stroke: isSelLine?wcsUi.accent:'#ff5f5f', 'stroke-width': isSelLine?2:1.3, 'stroke-dasharray':'2,3', 'pointer-events':'none'}));
        if(state.tool==='select'){
          for(let si=0; si<cl.points.length-1; si++){
            const isSelSeg = state.selectedCutlineSeg && state.selectedCutlineSeg.shapeId===shape.id
              && state.selectedCutlineSeg.li===ci && state.selectedCutlineSeg.si===si;
            if(isSelSeg){
              g.appendChild(svgEl('path',{d:cutlineSegmentPathD(cl, si), fill:'none', stroke:wcsUi.accent,'stroke-width':3.2,'stroke-dasharray':'2,3','pointer-events':'none'}));
            }
            g.appendChild(svgEl('path',{d:cutlineSegmentPathD(cl, si), fill:'none', stroke:'transparent', 'stroke-width':14,
              'data-cutline-seg':shape.id, 'data-cutline-line':ci, 'data-cutline-seg-index':si, style:'cursor:pointer'}));
          }
        }
        if(cutlineHandlesVisible){
          cl.points.forEach((p,pi)=>{
            const isGradePt = state.tool==='grade' && state.selectedShapeId===shape.id && state.selectedGradeCutline
              && state.selectedGradeCutline.li===ci && state.selectedGradeCutline.pi===pi;
            const inMultiCl = state.selectMultiCutlinePoints.some(c=>c.shapeId===shape.id && c.li===ci && c.pi===pi);
            const isCutPtSel = isGradePt || inMultiCl
              || (state.selectedCutline && state.selectedCutline.shapeId===shape.id
                && state.selectedCutline.li===ci && state.selectedCutlinePointIndex===pi);
            if(cutlinePickable || state.tool==='grade'){
              g.appendChild(svgEl('circle',{cx:p.x,cy:p.y,r:12,fill:'transparent',
                'data-cutline-point':shape.id, 'data-cutline-line':ci, 'data-cutline-pt-index':pi, style: state.tool==='grade'?'cursor:pointer':'cursor:grab'}));
            }
            g.appendChild(svgEl('circle',{cx:p.x,cy:p.y,r:isCutPtSel?5:4,fill:isCutPtSel?'#ffd23f':'#ff5f5f',stroke:wcsUi.handleFill,'stroke-width':1,
              'pointer-events':'none'}));
          });
          (cl.segCurve||[]).forEach((curved,si)=>{
            if(!curved) return;
            const a = cl.points[si], b = cl.points[si+1];
            const c = cl.segControl[si]; // always a [h1,h2] array by this point (upgraded above)
            g.appendChild(svgEl('line',{x1:a.x,y1:a.y,x2:c[0].x,y2:c[0].y, stroke:'#ff9f9f','stroke-width':1.1, 'pointer-events':'none'}));
            g.appendChild(svgEl('line',{x1:b.x,y1:b.y,x2:c[1].x,y2:c[1].y, stroke:'#ff9f9f','stroke-width':1.1, 'pointer-events':'none'}));
            if(cutlinePickable){
              c.forEach((h,sub)=>{
                g.appendChild(svgEl('circle',{cx:h.x,cy:h.y,r:4,fill:wcsUi.handleFill,stroke:'#ff5f5f','stroke-width':1.4,
                  'data-cutline-control':shape.id, 'data-cutline-line':ci, 'data-cutline-ctrl-index':si, 'data-cutline-ctrl-sub':sub, style:'cursor:grab'}));
              });
            }
          });
        }
      });

      appendShapeButtonMarkers(g, shape);

      // Seam / Notch / Offset / Dart: edge picks on top of internal lines and vertices so one edge is always selectable.
      const dartCreatePick = state.tool==='dart' && state.dartSel.mode==='create';
      if(state.tool==='seam' || state.tool==='notch' || state.tool==='offset' || dartCreatePick){
        const seamRangeEdgeSetTop = (state.tool==='seam' && state.seamRange.shapeId===shape.id && state.seamRange.indices.length===2)
          ? new Set(seamRangeEdgeIndices(shape, state.seamRange.indices[0], state.seamRange.indices[1]))
          : null;
        const offsetRangeEdgeSetTop = (state.tool==='offset' && state.offsetSel.shapeId===shape.id && state.offsetSel.rangeIndices.length===2)
          ? new Set(offsetRangeEdgeIndices(shape, state.offsetSel.rangeIndices[0], state.offsetSel.rangeIndices[1]))
          : null;
        for(let i=0;i<sc;i++){
          const isSelEdge = state.selectedEdge && state.selectedEdge.shapeId===shape.id && state.selectedEdge.index===i;
          const isRangeEdge = (seamRangeEdgeSetTop && seamRangeEdgeSetTop.has(i)) || (offsetRangeEdgeSetTop && offsetRangeEdgeSetTop.has(i));
          const isDartEdgeTop = dartCreatePick && state.dartSel.shapeId===shape.id && state.dartSel.edgeIdx===i;
          const edgeColor = isDartEdgeTop ? '#7ee6ff' : (isSelEdge ? '#f0a960' : (isRangeEdge ? '#ffe066' : 'transparent'));
          const swPick = (isSelEdge||isRangeEdge||isDartEdgeTop) ? 5 : 18;
          g.appendChild(svgEl('path',{d: segmentPathD(shape,i), fill:'none', stroke: edgeColor,'stroke-width':swPick,
            'data-shape-edge':shape.id,'data-edge-index':i, style:'cursor:pointer'}));
        }
      }
      // Seam / offset range needs corner picks — the thick edge layer above blocks the normal vertex targets.
      if(state.tool==='seam' && !shape.mirrorOf){
        shape.points.forEach((p,idx)=>{
          g.appendChild(svgEl('circle',{cx:p.x,cy:p.y,r:15,fill:'transparent',
            'data-shape-point':shape.id,'data-point-index':idx, style:'cursor:pointer'}));
        });
      }
      if(state.tool==='dart' && state.dartSel.mode==='transfer' && !shape.mirrorOf
        && (state.dartSel.shapeId==null || state.dartSel.shapeId===shape.id)){
        shape.points.forEach((p,idx)=>{
          g.appendChild(svgEl('circle',{cx:p.x,cy:p.y,r:15,fill:'transparent',
            'data-shape-point':shape.id,'data-point-index':idx, style:'cursor:pointer'}));
        });
      }
      if(state.tool==='offset' && !shape.mirrorOf
        && (state.offsetSel.shapeId==null || state.offsetSel.shapeId===shape.id)){
        shape.points.forEach((p,idx)=>{
          g.appendChild(svgEl('circle',{cx:p.x,cy:p.y,r:15,fill:'transparent',
            'data-shape-point':shape.id,'data-point-index':idx, style:'cursor:pointer'}));
        });
      }

      svg.appendChild(g);
    });

    // Hide the offset preview while picking a range; the selected edges provide the preview.
    if(state.tool==='offset' && state.offsetSel.shapeId!==null && !state.offsetSel.rangeIndices.length){
      const src = shapeById(state.offsetSel.shapeId);
      if(src){
        const sc = segCount(src);
        let edgeAmounts = []; for(let i=0;i<sc;i++) edgeAmounts.push(state.offsetSel.edgeAmounts[i]||0);
        let anySet = edgeAmounts.some(amt=>Math.abs(amt) >= 0.5);
        if(!anySet){
          const cm = parseFloat(document.getElementById('offsetUniformVal')?.value);
          if(!isNaN(cm) && Math.abs(cm) >= 0.001){
            const px = cmToPx(cm);
            edgeAmounts = edgeAmounts.map(()=>px);
            anySet = true;
          }
        }
        if(anySet){
          const previewPolys = buildOffsetPreviewPath(src, edgeAmounts);
          if(previewPolys && previewPolys.length){
            previewPolys.forEach(pts=>{
              if(!pts || pts.length < 2) return;
              let d = 'M '+pts[0].x+' '+pts[0].y+' ';
              for(let k=1;k<pts.length;k++) d += 'L '+pts[k].x+' '+pts[k].y+' ';
              svg.appendChild(svgEl('path',{d, fill:'none', stroke:'#f0a960','stroke-width':1.4,
                'stroke-dasharray':'5,4', opacity:.9, 'pointer-events':'none'}));
            });
          }
        }
      }
    }

    if(state.tool==='dart' && state.dartSel.mode==='create'
      && state.dartSel.shapeId!=null && state.dartSel.edgeIdx!=null){
      const src = shapeById(state.dartSel.shapeId);
      const dg = src && dartGeometryOnEdge(src, state.dartSel.edgeIdx,
        state.dartSel.distVal, state.dartSel.intakeVal, state.dartSel.lengthVal);
      if(dg){
        const {legA, legB, tip} = dg;
        const d = 'M '+legA.x+' '+legA.y+' L '+tip.x+' '+tip.y+' L '+legB.x+' '+legB.y;
        svg.appendChild(svgEl('path',{d, fill:'none', stroke:'#7ee6ff','stroke-width':1.6,
          'stroke-dasharray':'5,4', 'pointer-events':'none'}));
        [legA, legB, tip].forEach(p=>{
          svg.appendChild(svgEl('circle',{cx:p.x,cy:p.y,r:4,fill:'#7ee6ff',stroke:'#0e0f11','stroke-width':1.2,
            'pointer-events':'none'}));
        });
      }
    }
    if(state.tool==='dart' && state.dartSel.mode==='transfer' && state.dartSel.shapeId!=null && state.dartSel.tipIdx!=null){
      const src = shapeById(state.dartSel.shapeId);
      if(src && !src.mirrorOf){
        const n = src.points.length;
        const tipIdx = state.dartSel.tipIdx;
        const prevEdge = (tipIdx-1+n)%n;
        const legA = src.points[prevEdge], tip = src.points[tipIdx], legB = src.points[(tipIdx+1)%n];
        [segmentPathD(src, prevEdge), segmentPathD(src, tipIdx)].forEach(d=>{
          svg.appendChild(svgEl('path',{d, fill:'none', stroke:'#7ee6ff','stroke-width':1.8,
            'stroke-dasharray':'5,4', 'pointer-events':'none'}));
        });
        [legA, legB, tip].forEach(p=>{
          svg.appendChild(svgEl('circle',{cx:p.x,cy:p.y,r:5,fill:'#7ee6ff',stroke:'#0e0f11','stroke-width':1.2,
            'pointer-events':'none'}));
        });
        if(state.dartSel.newIdx!=null){
          const np = src.points[state.dartSel.newIdx];
          svg.appendChild(svgEl('circle',{cx:np.x,cy:np.y,r:6,fill:'#ffe066',stroke:'#0e0f11','stroke-width':1.2,
            'pointer-events':'none'}));
        }
      }
    }

    // guide lines — drawn full-span across the current view so they're visible at any pan/zoom
    if(state.view.showGuides && state.guides.length){
      const interactive = (state.tool==='select' || state.tool==='guide');
      const gg = svgEl('g',{});
      state.guides.forEach(gd=>{
        const isSel = gd.id===state.selectedGuideId;
        const isSnap = state.activeSnapGuideIds.includes(gd.id);
        const color = isSnap ? '#ffe066' : (isSel ? '#7ee6ff' : '#3f7a94');
        const x1 = gd.type==='v' ? gd.pos : view.x-100;
        const y1 = gd.type==='v' ? view.y-100 : gd.pos;
        const x2 = gd.type==='v' ? gd.pos : view.x+view.w+100;
        const y2 = gd.type==='v' ? view.y+view.h+100 : gd.pos;
        if(interactive){
          // wide invisible hit target — easier to grab than the thin dashed line itself
          gg.appendChild(svgEl('line',{x1,y1,x2,y2, stroke:'transparent','stroke-width':10,
            'data-guide':gd.id, style:'cursor:'+(gd.type==='v'?'ew-resize':'ns-resize')}));
        }
        gg.appendChild(svgEl('line',{x1,y1,x2,y2, stroke:color, 'stroke-width':isSel?1.6:1,
          'stroke-dasharray':'6,4', 'pointer-events':'none'}));
        const lblX = gd.type==='v' ? gd.pos+4 : view.x+8;
        const lblY = gd.type==='v' ? view.y+14 : gd.pos-4;
        const lbl = svgEl('text',{x:lblX,y:lblY, fill:color, 'font-size':9, 'pointer-events':'none'});
        lbl.textContent = pxToCm(gd.pos).toFixed(2)+' '+state.unit;
        gg.appendChild(lbl);
      });
      svg.appendChild(gg);
    }

    // in-progress draw path
    if(state.draw && state.draw.points.length){
      const dg = svgEl('g',{});
      const pts = state.draw.points;
      let d = 'M '+pts[0].x+' '+pts[0].y+' ';
      for(let i=1;i<pts.length;i++){
        const a = pts[i-1], b = pts[i];
        if(state.draw.segCurve[i-1]){
          const c = straightQuadraticControl(a,b);
          d += 'Q '+c.x+' '+c.y+' '+b.x+' '+b.y+' ';
        } else {
          d += 'L '+pts[i].x+' '+pts[i].y+' ';
        }
      }
      dg.appendChild(svgEl('path',{d, fill:'none', stroke:wcsUi.accent,'stroke-width':1.4,'stroke-dasharray':'3,3'}));
      pts.forEach(p=>dg.appendChild(svgEl('circle',{cx:p.x,cy:p.y,r:3.5,fill:wcsUi.accent})));
      if(drawUsesPolylinePreview() && state.draw.previewPos){
        const a = pts[pts.length-1], b = state.draw.previewPos;
        dg.appendChild(svgEl('line',{x1:a.x,y1:a.y,x2:b.x,y2:b.y, stroke:wcsUi.accent,'stroke-width':1.4,'stroke-dasharray':'5,4','pointer-events':'none'}));
        dg.appendChild(svgEl('circle',{cx:b.x,cy:b.y,r:5,fill:'#0e0f11',stroke:wcsUi.accent,'stroke-width':1.6,'pointer-events':'none'}));
        const poly = state.draw.poly || {};
        const tip = svgEl('g',{'pointer-events':'none'});
        const tx = b.x + 12, ty = b.y - 14;
        tip.appendChild(svgEl('rect',{x:tx-4,y:ty-13,width:112,height:22,rx:4,fill:'#1a1d22',stroke:wcsUi.accent,'stroke-width':0.8,opacity:0.92}));
        const tipTxt = svgEl('text',{x:tx,y:ty,fill:'#e8eef5','font-size':10,'font-family':'IBM Plex Mono, monospace'});
        tipTxt.textContent = 'L '+poly.lengthCm+'  A '+poly.angleDeg+'°  '+state.unit;
        tip.appendChild(tipTxt);
        dg.appendChild(tip);
      }
      svg.appendChild(dg);
    }

    // circle / ellipse drag preview
    if(state.drag && (state.drag.type==='circle' || state.drag.type==='ellipse')){
      const pg = svgEl('g',{'pointer-events':'none'});
      if(state.drag.type==='circle'){
        const r = Math.hypot(state.drag.current.x-state.drag.start.x, state.drag.current.y-state.drag.start.y);
        const pts = pointsFromCircle(state.drag.start.x, state.drag.start.y, r);
        pg.appendChild(svgEl('path',{d:pathFromPoints(pts, true), fill:'rgba(0,180,220,0.12)', stroke:wcsUi.accent,'stroke-width':1.4,'stroke-dasharray':'4,3'}));
        pg.appendChild(svgEl('line',{x1:state.drag.start.x,y1:state.drag.start.y,x2:state.drag.current.x,y2:state.drag.current.y,stroke:wcsUi.accent,'stroke-width':1,'stroke-dasharray':'2,2'}));
        pg.appendChild(svgEl('circle',{cx:state.drag.start.x,cy:state.drag.start.y,r:4,fill:wcsUi.accent}));
      } else {
        const x0=state.drag.start.x, y0=state.drag.start.y, x1=state.drag.current.x, y1=state.drag.current.y;
        const cx=(x0+x1)/2, cy=(y0+y1)/2, rx=Math.abs(x1-x0)/2, ry=Math.abs(y1-y0)/2;
        const pts = pointsFromEllipse(cx, cy, rx, ry);
        pg.appendChild(svgEl('path',{d:pathFromPoints(pts, true), fill:'rgba(0,180,220,0.12)', stroke:wcsUi.accent,'stroke-width':1.4,'stroke-dasharray':'4,3'}));
        pg.appendChild(svgEl('rect',{x:Math.min(x0,x1),y:Math.min(y0,y1),width:Math.abs(x1-x0),height:Math.abs(y1-y0),fill:'none',stroke:wcsUi.accent,'stroke-width':1,'stroke-dasharray':'2,2'}));
      }
      svg.appendChild(pg);
    }

    // in-progress cut-line preview
    if(state.tool==='cutline' && state.cutline.points.length){
      const cg = svgEl('g',{});
      const pts = state.cutline.points;
      let d = 'M '+pts[0].x+' '+pts[0].y+' ';
      for(let i=1;i<pts.length;i++){
        const a=pts[i-1], b=pts[i];
        if(state.cutline.segCurve && state.cutline.segCurve[i-1]){
          const cc = straightCubicControls(a,b);
          d += 'C '+cc[0].x+' '+cc[0].y+' '+cc[1].x+' '+cc[1].y+' '+b.x+' '+b.y+' ';
        } else {
          d += 'L '+b.x+' '+b.y+' ';
        }
      }
      cg.appendChild(svgEl('path',{d, fill:'none', stroke:'#ff5f5f', 'stroke-width':1.4,'stroke-dasharray':'3,3'}));
      pts.forEach(p=>cg.appendChild(svgEl('circle',{cx:p.x,cy:p.y,r:3.5,fill:'#ff5f5f'})));
      svg.appendChild(cg);
    }

    // in-progress split-path preview
    if(state.tool==='split' && state.split.shapeId!==null && state.split.startIdx!==null){
      const s = shapeById(state.split.shapeId);
      if(s){
        const sp = state.split;
        const pts = [s.points[sp.startIdx], ...sp.midPoints];
        if(sp.endIdx!==null) pts.push(s.points[sp.endIdx]);
        const sg = svgEl('g',{});
        let d = 'M '+pts[0].x+' '+pts[0].y+' ';
        for(let i=1;i<pts.length;i++){
          const seg = i - 1;
          const curved = sp.curveFlags[seg];
          const a = pts[i-1], b = pts[i];
          if(curved){
            const c = defaultControl(a,b);
            d += 'Q '+c.x+' '+c.y+' '+b.x+' '+b.y+' ';
          } else d += 'L '+b.x+' '+b.y+' ';
        }
        sg.appendChild(svgEl('path',{d, fill:'none', stroke:'#ffd166', 'stroke-width':1.6,'stroke-dasharray':'3,3', 'pointer-events':'none'}));
        pts.forEach(p=>sg.appendChild(svgEl('circle',{cx:p.x,cy:p.y,r:4,fill:'#ffd166',stroke:'#0e0f11','stroke-width':1,'pointer-events':'none'})));
        svg.appendChild(sg);
      }
    }

    // slash line between two picked vertices
    if(state.tool==='slash' && state.slash.shapeId!==null && state.slash.indices.length>=2){
      const s = shapeById(state.slash.shapeId);
      if(s){
        const [i1,i2] = state.slash.indices;
        const a = s.points[i1], b = s.points[i2];
        if(a && b){
          svg.appendChild(svgEl('line',{x1:a.x,y1:a.y,x2:b.x,y2:b.y, stroke:'#e8617c','stroke-width':2,'stroke-dasharray':'5,4','pointer-events':'none'}));
        }
      }
    }

    if(state.tool==='distribute' && state.distributeSel.shapeId!==null && state.distributeSel.indices.length){
      const s = shapeById(state.distributeSel.shapeId);
      const ds = state.distributeSel;
      if(s){
        const idxs = ds.indices;
        const pts = idxs.map(i=>s.points[i]).filter(Boolean);
        if(pts.length>=1){
          const n = Math.max(1, Math.floor(ds.pointCount||1));
          const dg = svgEl('g',{});
          const a = pts[0], b = pts.length>=2 ? pts[1] : null;
          if(b){
            const edgeIdx = edgeIndexIfVerticesAdjacent(s, idxs[0], idxs[1]);
            const onCurve = edgeIdx !== null && !!s.segCurve[edgeIdx];
            const d = onCurve ? segmentPathD(s, edgeIdx) : ('M '+a.x+' '+a.y+' L '+b.x+' '+b.y);
            dg.appendChild(svgEl('path',{d, fill:'none', stroke:'#7c3aed', 'stroke-width':1.5,'stroke-dasharray':'4,3'}));
            dg.appendChild(svgEl('circle',{cx:a.x,cy:a.y,r:4,fill:'#7c3aed'}));
            dg.appendChild(svgEl('circle',{cx:b.x,cy:b.y,r:4,fill:'#7c3aed'}));
            const ts = onCurve ? distributeEdgeSampleTs(s, edgeIdx, n) : null;
            for(let k=1;k<=n;k++){
              const p = ts ? edgePointAndNormal(s, edgeIdx, ts[k-1]).point : lerpPt(a,b,k/(n+1));
              dg.appendChild(svgEl('circle',{cx:p.x,cy:p.y,r:3,fill:'#a78bfa'}));
            }
          } else {
            dg.appendChild(svgEl('circle',{cx:a.x,cy:a.y,r:4,fill:'#7c3aed'}));
          }
          svg.appendChild(dg);
        }
      }
    }

    // in-progress trace preview (Trace 1 — matches win_cad_solution.html)
    if(state.tool==='trace' && state.trace.points.length){
      const tg = svgEl('g',{});
      const pts = state.trace.points;
      const d = traceBufferPathD(state.trace);
      tg.appendChild(svgEl('path',{d, fill:'none', stroke:wcsUi.accent, 'stroke-width':1.8,'stroke-dasharray':'4,3'}));
      pts.forEach((p,pi)=>tg.appendChild(svgEl('circle',{cx:p.x,cy:p.y,r: pi===pts.length-1?5:3.5, fill:wcsUi.accent})));
      svg.appendChild(tg);
    }
    if(state.tool==='trace2' && state.trace.points.length){
      const tg = svgEl('g',{});
      const pts = state.trace.points;
      const d = traceBufferPathD(state.trace);
      tg.appendChild(svgEl('path',{d, fill:'none', stroke:wcsUi.accent, 'stroke-width':1.8,'stroke-dasharray':'4,3'}));
      pts.forEach((p,pi)=>tg.appendChild(svgEl('circle',{cx:p.x,cy:p.y,r: pi===pts.length-1?5:3.5, fill:wcsUi.accent})));
      svg.appendChild(tg);
    }

    state.trace2IxList = [];

    // nested grading preview
    const previewShapeId = nestedGradePreviewShapeId();
    if(previewShapeId){
      const base = shapeById(previewShapeId);
      if(base){
        const ng = svgEl('g',{});
        const mirrorPartner = state.shapes.find(sh=>sh.mirrorOf && sh.mirrorOf.sourceId===base.id);
        state.gradeSizes.forEach((sz,si)=>{
          if(si===state.baseSizeIndex) return;
          const pts = gradedOutlinePoints(base, si);
          const color = NEST_COLORS[si%NEST_COLORS.length];
          const d = buildGradedOutlinePathD(base, pts, base.closed);
          ng.appendChild(svgEl('path',{d, fill:'none', stroke:color, 'stroke-width':1, 'stroke-dasharray':'4,3', opacity:0.8}));
          const lbl = svgEl('text',{x:pts[0].x+4, y:pts[0].y-4, fill:color, 'font-size':8.5,'pointer-events':'none'});
          lbl.textContent = sz.name; ng.appendChild(lbl);
          appendGradedNotchMarks(ng, base, pts, color, si);

          // preview graded button points for this size only when explicitly graded
          (base.buttonPoints||[]).forEach(bp=>{
            const pos = gradedButtonPoint(base, bp, si);
            if(Math.hypot(pos.x - bp.x, pos.y - bp.y) <= 1e-3) return;
            const bx=pos.x, by=pos.y, r=3.5;
            ng.appendChild(svgEl('path',{d:'M '+(bx-r)+' '+(by-r)+' L '+(bx+r)+' '+(by+r)+' M '+(bx+r)+' '+(by-r)+' L '+(bx-r)+' '+(by+r), stroke:color,'stroke-width':1.4,'pointer-events':'none'}));
          });
          if(state.tool==='grade' && state.selectedGradeButton != null && state.selectedShapeId===base.id){
            const bp = base.buttonPoints && base.buttonPoints[state.selectedGradeButton];
            if(bp){
              const to = gradedButtonPoint(base, bp, si);
              if(Math.hypot(to.x - bp.x, to.y - bp.y) > 1e-3){
                ng.appendChild(svgEl('circle',{cx:to.x,cy:to.y,r:4,fill:color,stroke:wcsUi.handleFill,'stroke-width':1,'pointer-events':'none'}));
              }
            }
          }
          (base.internalLines||[]).forEach(l=>{
            if(!l.points || l.points.length<2) return;
            const gpts = gradedInternalLinePoints(base, l, si);
            const ld = buildGradedPolylinePathD(l, gpts);
            if(ld) ng.appendChild(svgEl('path',{d:ld, fill:'none', stroke:color,'stroke-width':1.2,'stroke-dasharray':'2,3', opacity:0.65,'pointer-events':'none'}));
          });
          if(state.tool==='grade' && state.selectedGradeCutline && state.selectedShapeId===base.id){
            const {li, pi} = state.selectedGradeCutline;
            const selLine = base.internalLines && base.internalLines[li];
            if(selLine && selLine.points[pi]){
              const gpts = gradedInternalLinePoints(base, selLine, si);
              const to = gpts[pi];
              ng.appendChild(svgEl('circle',{cx:to.x,cy:to.y,r:4,fill:color,stroke:wcsUi.handleFill,'stroke-width':1,'pointer-events':'none'}));
            }
          }

          // mirror this size's outline onto the linked mirror piece too, using that size's own graded axis points
          if(mirrorPartner){
            const axisEnds = mirrorAxisEndpointsFromMeta(base, mirrorPartner.mirrorOf);
            if(axisEnds){
              const A = axisEnds[0], B = axisEnds[1];
              const mpts = pts.map(p=>reflectPoint(p,A,B));
              let md = 'M '+mpts[0].x+' '+mpts[0].y+' ';
              for(let i=1;i<mpts.length;i++) md += 'L '+mpts[i].x+' '+mpts[i].y+' ';
              if(base.closed) md += 'Z';
              ng.appendChild(svgEl('path',{d: md, fill:'none', stroke:color, 'stroke-width':1, 'stroke-dasharray':'4,3', opacity:0.8}));
            }
          }
        });
        svg.appendChild(ng);
      }
    }

    // marquee selection box
    if(state.drag && (state.drag.type==='marquee' || state.drag.type==='grade-marquee')){
      const a=state.drag.startMouse, b=state.drag.current;
      const x=Math.min(a.x,b.x), y=Math.min(a.y,b.y), w=Math.abs(b.x-a.x), h=Math.abs(b.y-a.y);
      svg.appendChild(svgEl('rect',{x,y,width:w,height:h, fill:wcsUi.accent, 'fill-opacity':0.08, stroke:wcsUi.accent,'stroke-width':1,'stroke-dasharray':'4,3'}));
    }

    // measure overlay (Measure / Grade only — not Select)
    if((state.tool==='measure' || state.tool==='grade') && state.measureEnabled && state.measurePoints.length){
      const mg=svgEl('g',{});
      state.measurePoints.forEach(p=>mg.appendChild(svgEl('circle',{cx:p.x,cy:p.y,r:5,fill:'#8fa8ff',stroke:wcsUi.handleFill,'stroke-width':1})));
      if(state.measurePoints.length===2){
        const [a,b]=state.measurePoints;
        mg.appendChild(svgEl('line',{x1:a.x,y1:a.y,x2:b.x,y2:b.y,stroke:'#8fa8ff','stroke-width':1.3,'stroke-dasharray':'4,3'}));
      }
      svg.appendChild(mg);
    }

    // Permanent mirror mark (images 2/3): solid violet on axis edge + dotted violet past the piece.
    // Drawn last so it stays visible in every tool — patternmasters can see it is a mirror axis.
    try {
      const mgTop = svgEl('g',{'pointer-events':'none','class':'mirror-division-top','data-mirror-division':'1'});
      const handleStroke = wcsUi.handleFill || '#ffffff';
      state.shapes.forEach(shape=>{
        if(shape.mirrorOf || !shape.mirrorAxisFinished) return;
        if(state.tool==='mirror' && shape.id===state.mirrorTargetId && state.mirrorAxisEditing) return;
        const ends = mirrorRepresentationEndpoints(shape);
        if(!ends) return;
        appendMirrorAxisDivisionLine(mgTop, ends[0], ends[1], {
          stroke:MIRROR_DIVISION_STROKE, opacity:1, strokeWidth:2.2, r:5.5, handleStroke
        });
      });
      if(state.tool==='mirror' && state.mirrorTargetId){
        const shape = shapeById(state.mirrorTargetId);
        if(shape && !shape.mirrorOf && (!shape.mirrorAxisFinished || state.mirrorAxisEditing)){
          let a=null, b=null;
          if(state.drag && state.drag.type==='mirror-axis'){
            a = state.drag.start; b = state.drag.current;
          } else {
            const storedLine = activeMirrorAxisLine();
            if(storedLine) [a,b]=[storedLine.A, storedLine.B];
            else if(state.mirrorAxis.length===2){
              const p0 = shape.points[state.mirrorAxis[0]], p1 = shape.points[state.mirrorAxis[1]];
              if(p0 && p1) [a,b]=[p0,p1];
            }
          }
          if(a && b) appendMirrorAxisDivisionLine(mgTop, a, b, {
            stroke:MIRROR_VIOLET, opacity:1, strokeWidth:2.2, r:5.5, handleStroke
          });
        }
      }
      if(mgTop.childNodes.length) svg.appendChild(mgTop);
    } catch(err){
      console.error('mirror division overlay', err);
    }

    } catch(canvasErr){
      console.error('Canvas render failed:', canvasErr);
    }
    syncMeasureFloatPopup();
    syncMarkerFloatPopup();
    renderChrome();
  }

  // ---------- toolbar ----------
  const SHAPE_MENU_TOOL_IDS = ['rectangle','line','curve','arc','circle','ellipse','polygon'];
  const MARKER_MENU_TOOL_IDS = ['marker','autoArrange','markerRotate','markerMirror','fabricWidth'];
  const PRODUCTION_EXPORT_MENU_ACTS = ['exportPdf','exportPdfTiled','exportHpgl','exportDxf','print'];
  const FILE_EXPORT_MENU_ACTS = ['exportPdf','exportPdfTiled','exportHpgl','exportDxf','printPreview','print'];
  const RIBBON_COMING_SOON_TITLE = 'Coming soon';
  /** Ribbon / sidebar entries that are not implemented yet — shown disabled with a hover hint. */
  const RIBBON_COMING_SOON_TOOLS = new Set([
    'freehand','point','text',
    'addPoint','removePoint',
    'lock','unlock','visibility','group','ungroup',
    'sizeTable','gradeRules',
    'dimension','angle','area','calibrate','transparency',
    'autoArrange','markerRotate','markerMirror',
  ]);
  const RIBBON_COMING_SOON_ACTS = new Set([
    'print','printPreview',
    'importDxf','importPlt',
    'zoomWindow','zoomPrev','zoomNext','orbit',
  ]);
  function ribbonToolComingSoon(toolId){ return RIBBON_COMING_SOON_TOOLS.has(toolId); }
  function ribbonActComingSoon(actId){ return RIBBON_COMING_SOON_ACTS.has(actId); }
  function markRibbonBtnComingSoon(b){
    b.disabled = true;
    b.classList.add('ribbon-btn--soon');
    b.setAttribute('aria-disabled','true');
    b.title = RIBBON_COMING_SOON_TITLE;
    b.dataset.comingSoon = '1';
  }
  const DRAW_RIBBON_IDS = new Set(['line','curve','arc','closedPiece','openLine']);
  const DRAG_SHAPE_TOOLS = new Set(['circle','ellipse']);
  const PLACE_SHAPE_TOOLS = new Set(['rectangle','circle','ellipse','polygon']);
  function shapeMenuActiveToolId(){
    const id = ribbonActiveToolId();
    return SHAPE_MENU_TOOL_IDS.includes(id) ? id : state.shapeMenuPinnedTool;
  }
  function markerMenuActiveToolId(){
    const id = ribbonActiveToolId();
    return MARKER_MENU_TOOL_IDS.includes(id) ? id : state.markerMenuPinnedTool;
  }
  function teardownRibbonMenuPortal(portalId){
    const el = document.getElementById(portalId);
    if(el) el.remove();
  }
  function mountRibbonMenuPortal(portalId, menuSelector, ids, onPick){
    teardownRibbonMenuPortal(portalId);
    const menu = document.querySelector(menuSelector);
    if(!menu) return;
    const host = document.createElement('div');
    host.id = portalId;
    host.className = 'ribbon-shape-menu-portal';
    const popup = document.createElement('div');
    popup.className = 'ribbon-shape-menu-popup open';
    popup.setAttribute('role', 'menu');
    ids.forEach(id=>{
      const t = TOOL_BY_ID[id];
      if(!t) return;
      const b = makeRibbonToolBtn(t);
      b.classList.add('ribbon-shape-menu-item');
      if(ribbonActiveToolId()===id) b.classList.add('active');
      b.addEventListener('click', (e)=>{
        e.stopPropagation();
        if(b.disabled || b.dataset.comingSoon) return;
        onPick(id);
      });
      popup.appendChild(b);
    });
    host.appendChild(popup);
    document.body.appendChild(host);
    requestAnimationFrame(()=>{
      const rect = menu.getBoundingClientRect();
      const pad = 8;
      const popupW = popup.getBoundingClientRect().width || 420;
      let left = rect.left;
      if(left + popupW > window.innerWidth - pad) left = Math.max(pad, window.innerWidth - pad - popupW);
      popup.style.left = left + 'px';
      popup.style.top = (rect.bottom + 4) + 'px';
    });
  }
  function mountRibbonActMenuPortal(portalId, menuSelector, actIds, onPick){
    teardownRibbonMenuPortal(portalId);
    const menu = document.querySelector(menuSelector);
    if(!menu) return;
    const host = document.createElement('div');
    host.id = portalId;
    host.className = 'ribbon-shape-menu-portal';
    const popup = document.createElement('div');
    popup.className = 'ribbon-shape-menu-popup open';
    popup.setAttribute('role', 'menu');
    actIds.forEach(act=>{
      const b = makeRibbonActBtn(act);
      if(!b) return;
      b.classList.add('ribbon-shape-menu-item');
      if(act===state.exportMenuPinnedAct) b.classList.add('active');
      b.addEventListener('click', (e)=>{
        e.stopPropagation();
        if(b.disabled || b.dataset.comingSoon) return;
        onPick(act);
      });
      popup.appendChild(b);
    });
    host.appendChild(popup);
    document.body.appendChild(host);
    requestAnimationFrame(()=>{
      const rect = menu.getBoundingClientRect();
      const pad = 8;
      const popupW = popup.getBoundingClientRect().width || 420;
      let left = rect.left;
      if(left + popupW > window.innerWidth - pad) left = Math.max(pad, window.innerWidth - pad - popupW);
      popup.style.left = left + 'px';
      popup.style.top = (rect.bottom + 4) + 'px';
    });
  }
  function mountExportMenuPortal(actIds){
    if(!state.exportMenuOpen) return;
    mountRibbonActMenuPortal('ribbonExportMenuPortal', '.ribbon-export-menu', actIds, (act)=>{
      state.exportMenuPinnedAct = act;
      state.exportMenuOpen = false;
      if(typeof MENU_ACTIONS !== 'undefined' && MENU_ACTIONS[act]) MENU_ACTIONS[act]();
      else {
        const b = document.querySelector('[data-act="'+act+'"]');
        b?.click();
      }
      renderRibbon();
    });
  }
  function mountShapeMenuPortal(ids){
    if(!state.shapeMenuOpen) return;
    mountRibbonMenuPortal('ribbonShapeMenuPortal', '.ribbon-shape-menu', ids, (id)=>{
      const keepDrawTab = ribbonTab==='draw';
      selectTool(id);
      state.shapeMenuPinnedTool = id;
      state.shapeMenuOpen = false;
      if(keepDrawTab) ribbonTab='draw';
      renderRibbon();
    });
  }
  function mountMarkerMenuPortal(ids){
    if(!state.markerMenuOpen) return;
    mountRibbonMenuPortal('ribbonMarkerMenuPortal', '.ribbon-marker-menu', ids, (id)=>{
      selectTool(id);
      state.markerMenuPinnedTool = id;
      state.markerMenuOpen = false;
      ribbonTab = 'production';
      renderRibbon();
    });
  }
  function ribbonActiveToolId(){
    if(state.tool==='trace2') return 'trace2';
    if(state.tool==='trace') return 'trace';
    return state.ribbonToolId || state.tool;
  }
  function beginDrawFromRibbon(toolId){
    state.tool = 'draw';
    state.drawRibbonKind = toolId;
    state.draw = freshDrawBuffer(toolId==='curve' || toolId==='arc');
    state.drawPreset = 'open';
    if(toolId==='curve' || toolId==='arc') state.draw.curveMode = true;
    if(toolId==='closedPiece' || toolId==='polygon') state.drawPreset = 'closed';
    if(toolId==='openLine' || toolId==='line') state.drawPreset = 'open';
  }
  function activateCanvasDrawTool(){
    showCanvasWorkspace();
    rightPanelTab = 'properties';
  }
  const TOOL_ALIASES = {
    move:'move', rotate:'transform', scale:'transform', pivot:'transform',
    parallel:'offset', extend:'split', trim:'split', break:'split',
    chamfer:'fillet', smooth:'blend', simplify:'blend', spread:'slash', closeDart:'dart',
    addPoint:'select', removePoint:'select',
    seamAllowance:'seam', editPerEdge:'seam', walkSeams:'seam', trueEdge:'seam',
    notchPlacement:'grade',
    sizeTable:'grade', gradeRules:'grade',
    dimension:'measure', distance:'measure', angle:'measure', area:'measure',
    autoArrange:'marker', markerRotate:'marker', markerMirror:'marker', fabricWidth:'marker',
    insertPiece:'marker', pieceInfo:'select',
    flip:'flipHorizontal', flipH:'flipHorizontal',
  };
  function selectTool(toolId){
    if(ribbonToolComingSoon(toolId)) return;
    if(toolId==='flip') toolId = 'flipHorizontal';
    if(toolId==='flipH') toolId = 'flipHorizontal';
    if(toolId==='flipHorizontal' || toolId==='flipVertical'){
      state.ribbonToolId = toolId;
      ribbonTab = 'modify';
      if(flipSelectedPiece(toolId==='flipVertical' ? 'v' : 'h')){
        state.tool = 'select';
        state.ribbonToolId = 'select';
      }
      render();
      return;
    }
    state.ribbonToolId = toolId;
    if(toolId==='duplicate'){
      ribbonTab = 'modify';
      duplicateSelectedShape();
      return;
    }
    if(toolId==='clearSelection'){
      ribbonTab = 'modify';
      clearCanvasSelection();
      return;
    }
    if(toolId==='reverse'){
      ribbonTab = 'modify';
      reverseSelectedPieceWinding();
      return;
    }
    if(toolId==='align'){
      ribbonTab = 'modify';
      rightPanelTab = 'properties';
      state.view.showRightPanel = true;
      applyViewDisplay();
    }
    if(toolId==='distribute'){
      ribbonTab = 'modify';
      rightPanelTab = 'properties';
      state.view.showRightPanel = true;
      applyViewDisplay();
    }
    if(toolId==='array'){
      ribbonTab = 'modify';
      rightPanelTab = 'properties';
      state.view.showRightPanel = true;
      applyViewDisplay();
    }
    if(toolId==='lock' || toolId==='unlock' || toolId==='visibility' ||
       toolId==='group' || toolId==='ungroup'){
      ribbonTab = 'modify';
      modifyRibbonStub(TOOL_BY_ID[toolId]?.label || toolId);
      return;
    }
    if(toolId==='pieceInfo'){
      ribbonTab = 'production';
      rightPanelTab = 'properties';
      state.ribbonToolId = 'pieceInfo';
      state.tool = 'select';
      render();
      return;
    }
    if(toolId==='gradeCredits' || toolId==='applyGrade'){
      ribbonTab = 'production';
      selectTool('grade');
      return;
    }
    if(toolId==='sizeTable' || toolId==='gradeRules' || toolId==='dimension' ||
       toolId==='angle' || toolId==='area' || toolId==='calibrate' || toolId==='transparency' ||
       toolId==='autoArrange' || toolId==='markerRotate' || toolId==='markerMirror'){
      ribbonTab = 'production';
      modifyRibbonStub(TOOL_BY_ID[toolId]?.label || toolId);
      return;
    }
    if(toolId==='distance'){
      ribbonTab = 'production';
      state.measureEnabled = true;
      state.measurePickArmed = true;
      selectTool('measure');
      return;
    }
    if(toolId==='fabricWidth'){
      ribbonTab = 'production';
      selectTool('marker');
      return;
    }
    if(toolId==='insertPiece'){
      ribbonTab = 'production';
      selectTool('marker');
      return;
    }
    const resolved = TOOL_ALIASES[toolId] || toolId;
    const stayInDraw = resolved==='draw' || DRAW_RIBBON_IDS.has(resolved) || DRAG_SHAPE_TOOLS.has(resolved);
    if(state.tool==='draw' && state.draw && state.draw.points.length>1 && !stayInDraw) finishDraw(false);
    if(resolved==='circle' || resolved==='ellipse' || resolved==='polygon'){
      state.tool = resolved;
      state.draw = null;
      ribbonTab = 'draw';
      activateCanvasDrawTool();
      clearMeasureSession();
      state.mirrorAxis=[]; state.mirrorAxisLine=null; state.selectedEdge=null; state.selectedCorner=null; state.selectedCutline=null;
      state.trace={points:[],segCurve:[],segControl:[]};
      state.trace2LastRef=null;
      state.multiSelect=[];
      if(svg) svg.style.cursor = 'crosshair';
      render();
      return;
    }
    if(resolved==='transform' || toolId==='rotate' || toolId==='scale' || toolId==='pivot'){
      ribbonTab = 'modify';
      rightPanelTab = 'properties';
      state.view.showRightPanel = true;
      applyViewDisplay();
    }
    if(DRAW_RIBBON_IDS.has(resolved)){
      beginDrawFromRibbon(resolved);
      ribbonTab='draw';
      activateCanvasDrawTool();
      if(svg) svg.style.cursor='crosshair';
      clearMeasureSession();
      state.mirrorAxis=[]; state.mirrorAxisLine=null; state.selectedEdge=null; state.selectedCorner=null; state.selectedCutline=null;
      resetTraceBuffer();
      state.multiSelect=[];
      render();
      return;
    }
    if(resolved==='imageTrace'){
      ribbonTab='production';
      showCanvasWorkspace();
      document.getElementById('openWcsBtn')?.click();
      return;
    }
    if(resolved==='spline'){ state.tool='blend'; ribbonTab='draw'; render(); return; }
    if(resolved==='point' || resolved==='text'){ state.tool='select'; ribbonTab='draw'; render(); return; }
    if(['notch','seam','dart','button','fillet','cutline','trace','trace2','measure','grade','marker',
      'offset','transform','align','distribute','array','split','slash','fold','foldunfold','mirror','merge','blend','delete','move','pan'].includes(resolved)){
      if(resolved!=='grade' && resolved!=='measure') rightPanelTab = 'properties';
      if(resolved==='grade') rightPanelTab = 'grading';
      showCanvasWorkspace();
    }
    if(toolId==='notchPlacement'){
      state.measureEnabled = false;
      state.measurePickArmed = false;
      clearGradeSubSelections();
    }
    if(state.tool==='draw' && state.draw && state.draw.points.length>1 && resolved!=='draw') finishDraw(false);
    if(toolClearsMeasureSession(resolved)) clearMeasureSession();
    else if(resolved==='select') clearMeasureSession();
    if(resolved==='measure'){
      state.measureEnabled = true;
      state.measurePickArmed = true;
      rightPanelTab = 'grading';
      state.view.showRightPanel = true;
      applyViewDisplay();
    }
    state.tool=resolved; state.mirrorAxis=[]; state.mirrorAxisLine=null; state.selectedEdge=null; state.selectedCorner=null; state.selectedCutline=null;
    if(resolved==='mirror' && state.selectedShapeId){
      const sel = shapeById(state.selectedShapeId);
      if(sel){
        const srcId = sel.mirrorOf ? sel.mirrorOf.sourceId : sel.id;
        state.mirrorTargetId = srcId;
        restoreMirrorAxisForTarget(srcId);
      }
    }
    resetTraceBuffer();
    state.merge={aShapeId:null,aIdx:[],bShapeId:null,bIdx:[],joined:false,movingBId:null,bUndoSnapshot:null,combineTouch:[],unmergePick:null};
    state.foldSelection={shapeId:null,indices:[]};
    state.blendSelection={shapeId:null,indices:[]};
    const distributeCount = state.distributeSel?.pointCount ?? 5;
    state.distributeSel={shapeId:null,indices:[],pointCount:distributeCount};
    state.seamRange={shapeId:null,indices:[]};
    state.slash={shapeId:null,indices:[],amount:state.slash.amount};
    state.foldCrop={shapeId:null,indices:[],side:null};
    if(resolved==='foldunfold'){
      const folded = state.shapes.find(sh=>sh.foldInfo);
      if(folded){
        const sel = state.selectedShapeId ? shapeById(state.selectedShapeId) : null;
        state.foldCrop.shapeId = (sel && sel.foldInfo) ? sel.id : folded.id;
      } else if(state.selectedShapeId){
        state.foldCrop.shapeId = state.selectedShapeId;
      }
    }
    state.split={shapeId:null,startIdx:null,endIdx:null,midPoints:[],curveFlags:[],curveMode:false};
    const offsetUniformCm = state.offsetSel?.uniformCm ?? 1.5;
    state.offsetSel={shapeId:null,edgeAmounts:{},rangeIndices:[],uniformCm:offsetUniformCm};
    if(resolved==='align'){
      state.alignSel={
        shapeId: state.selectedShapeId || state.alignSel.shapeId || null,
        edgeIndex: state.alignSel.edgeIndex,
        cutlineIndex: state.alignSel.cutlineIndex,
        targetDeg: state.alignSel.targetDeg || 0,
      };
    } else {
      state.alignSel={shapeId:null, edgeIndex:null, cutlineIndex:null, targetDeg:state.alignSel.targetDeg||0};
    }
    if(resolved==='transform'){
      state.transformSel={
        shapeId: state.selectedShapeId || null,
        pivotIdx: null,
        angle: state.transformSel.angle || 0,
        scale: state.transformSel.scale || 100,
      };
    } else {
      state.transformSel={shapeId:null,pivotIdx:null,angle:0,scale:100};
    }
    state.filletSel={shapeId:null,pointIdx:null,radius:state.filletSel.radius};
    state.dartSel={shapeId:null,tipIdx:null,newIdx:null,mode:(toolId==='closeDart'?'transfer':'create'),edgeIdx:null,distVal:2,intakeVal:2,lengthVal:8};
    state.buttonSel={shapeId:null,selectedIdx:null,refEdgeIdx:null,travelVal:2};
    state.cutline={shapeId:null,points:[],segCurve:[],curveMode:false};
    state.multiSelect=[];
    if(resolved==='draw' && !state.draw) state.draw = freshDrawBuffer(false);
    const tabForTool = TOOL_RIBBON_TAB[toolId] || TOOL_RIBBON_TAB[resolved];
    if(tabForTool) ribbonTab = tabForTool;
    if(PLACE_SHAPE_TOOLS.has(resolved) || resolved==='draw' || DRAG_SHAPE_TOOLS.has(resolved)){
      activateCanvasDrawTool();
    }
    if(svg) svg.style.cursor = resolved==='pan' ? 'grab' : (PLACE_SHAPE_TOOLS.has(resolved) || resolved==='draw' || DRAG_SHAPE_TOOLS.has(resolved) ? 'crosshair' : '');
    if(resolved==='marker'){ state.markerPopupHidden = false; state.markerPopupPos = null; }
    render();
  }
  const TOOLS = [
    {id:'select', label:'Select', img:'select.svg', icon:'<path d="M4 3l7 15 2-6 6-2z"/>'},
    {id:'pan', label:'Pan', img:'pan.svg', icon:'<path d="M4 11c0-2 2-4 4-4 1 0 2 .5 3 1.5C12 7 13 6 15 6c3 0 5 2 5 5 0 4-3 7-7 9l-1 4-2-3-3-1"/>'},
    {id:'guide', label:'Guide', icon:'<path d="M11 2v18" stroke-dasharray="2.5,2.5"/><path d="M2 11h18" stroke-dasharray="2.5,2.5"/><circle cx="11" cy="11" r="1.6" fill="currentColor"/>'},
    {id:'rectangle', label:'Rectangle', icon:'<rect x="4" y="7.5" width="14" height="8" rx="0.5"/>'},
    {id:'line', label:'Line', icon:'<path d="M5 17L17 5"/>'},
    {id:'curve', label:'Curve', icon:'<path d="M4 15c2-5 5-8 9-5s5 3 6-1 2-4 0-6"/>'},
    {id:'arc', label:'Arc', icon:'<path d="M5 14a8 8 0 0 1 14-4"/>'},
    {id:'circle', label:'Circle', icon:'<circle cx="11" cy="11" r="6.5"/>'},
    {id:'ellipse', label:'Ellipse', icon:'<ellipse cx="11" cy="11" rx="7.5" ry="4.5"/>'},
    {id:'polygon', label:'Polygon', icon:'<path d="M11 5l6.5 11h-13z"/>'},
    {id:'closedPiece', label:'Closed Piece', icon:'<path d="M5 9h12v9H5z"/><path d="M5 9l6-5 6 5"/>'},
    {id:'openLine', label:'Open Line', icon:'<path d="M4 12h14"/><circle cx="4" cy="12" r="1.6" fill="currentColor"/><circle cx="18" cy="12" r="1.6" fill="currentColor"/>'},
    {id:'draw', label:'Line/Curve', icon:'<path d="M3 17c4 0 4-13 8-13s2 11 6 11 3-5 3-5"/>'},
    {id:'freehand', label:'Freehand', icon:'<path d="M4 15c2-5 5-7 9-4 3 2 5 1 8-3"/>'},
    {id:'spline', label:'Spline', icon:'<circle cx="5" cy="14" r="1.5" fill="currentColor"/><circle cx="11" cy="7" r="1.5" fill="currentColor"/><circle cx="17" cy="15" r="1.5" fill="currentColor"/><path d="M5 14c3-5 8-5 12 1"/>'},
    {id:'point', label:'Point', icon:'<circle cx="11" cy="11" r="2.2" fill="currentColor"/>'},
    {id:'text', label:'Text', icon:'<path d="M7 6h8M11 6v12M8 18h6"/>'},
    {id:'imageTrace', label:'Image Trace', icon:'<rect x="4" y="5" width="14" height="12" rx="1"/><path d="M7 14l2-3 2 2 3-4 3 5"/>'},
    {id:'seam', label:'Seam', icon:'<path d="M3 12c2-4 4 4 6 0s4 4 6 0 4 4 6 0"/>'},
    {id:'notch', label:'Notch', icon:'<path d="M3 11h16M11 11v-5M11 6l-3 3M11 6l3 3"/>'},
    {id:'blend', label:'Blend', icon:'<circle cx="4" cy="17" r="1.6"/><circle cx="11" cy="8" r="1.6"/><circle cx="18" cy="17" r="1.6"/><path d="M4 17c3-9 10-9 14 0" fill="none"/>'},
    {id:'grade', label:'Grade', icon:'<rect x="3" y="14" width="6" height="6"/><rect x="9" y="9" width="6" height="6"/><rect x="15" y="4" width="6" height="6"/>'},
    {id:'measure', label:'Measure', icon:'<path d="M3 17l14-14M3 17h4M3 17v-4M7 13l2 2M10 10l2 2M13 7l2 2"/>'},
    {id:'fold', label:'Fold', icon:'<path d="M11 2v18" stroke-dasharray="3,2"/><path d="M6 6l5 5-5 5M16 6l-5 5 5 5"/>'},
    {id:'mirror', label:'Mirror', icon:'<path d="M11 3v18M5 6l6 3M5 18l6-3M17 6l-6 3M17 18l-6-3"/>'},
    {id:'merge', label:'Merge', icon:'<circle cx="6" cy="6" r="3"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="18" r="3"/><path d="M8 8l8 8M8 16l8-8"/>'},
    {id:'slash', label:'Slash', icon:'<path d="M4 18L18 4M4 4l4 4M18 18l-4-4"/>'},
    {id:'foldunfold', label:'Fold/Unfold', icon:'<path d="M4 12h16M9 6l-5 6 5 6M15 6l5 6-5 6"/>'},
    {id:'split', label:'Split', icon:'<path d="M4 4l14 14M8 4H4v4M18 16v4h-4"/>'},
    {id:'offset', label:'Offset', icon:'<rect x="4" y="7" width="10" height="10" rx="1"/><path d="M8 3h10v10" fill="none"/>'},
    {id:'transform', label:'Rot/Scale', icon:'<path d="M11 3a8 8 0 1 1-6 3"/><path d="M5 3v4h4"/>'},
    {id:'fillet', label:'Fillet', icon:'<path d="M4 18V10a6 6 0 0 1 6-6h8"/>'},
    {id:'dart', label:'Dart', icon:'<path d="M4 6l8 5-8 5"/><path d="M12 11h6"/>'},
    {id:'button', label:'Button', icon:'<circle cx="11" cy="11" r="7"/><path d="M8 8l6 6M14 8l-6 6"/>'},
    {id:'cutline', label:'Cut Line', icon:'<path d="M3 11h16" stroke-dasharray="3,2"/><circle cx="3" cy="11" r="1.6" fill="currentColor"/><circle cx="19" cy="11" r="1.6" fill="currentColor"/>'},
    {id:'trace', label:'Trace', icon:'<circle cx="4" cy="17" r="1.8" fill="currentColor"/><circle cx="18" cy="6" r="1.8" fill="currentColor"/><path d="M4 17L18 6" stroke-dasharray="2,2"/>'},
    {id:'trace2', label:'Trace 2', icon:'<rect x="3" y="8" width="8" height="7" rx="0.5" opacity=".55"/><rect x="11" y="5" width="8" height="7" rx="0.5"/><circle cx="5" cy="17" r="1.5" fill="currentColor"/><circle cx="17" cy="6" r="1.5" fill="currentColor"/><path d="M5 17L17 6" stroke-dasharray="2,2"/>'},
    {id:'marker', label:'Marker', icon:'<rect x="2" y="4" width="19" height="14" rx="1"/><rect x="5" y="7" width="6" height="4" fill="currentColor" stroke="none"/><rect x="13" y="12" width="5" height="4" fill="currentColor" stroke="none"/>'},
    {id:'delete', label:'Delete', icon:'<path d="M4 6h14M9 6V4h4v2M6 6l1 13h8l1-13"/>'},
    {id:'move', label:'Move', icon:'<path d="M11 3v16M3 11h16M8 8l3-3 3 3M8 14l3 3 3-3"/>'},
    {id:'rotate', label:'Rotate', icon:'<path d="M11 3a8 8 0 1 1-6 3"/><path d="M5 3v4h4"/>'},
    {id:'scale', label:'Scale', icon:'<path d="M6 16l10-10M14 6h4v4M6 16H2v-4"/>'},
    {id:'flipHorizontal', label:'Flip Horizontal', img:'flipH.svg', icon:'<path d="M11 3v18M6 7l5 4-5 4M16 7l-5 4 5 4"/>'},
    {id:'flipVertical', label:'Flip Vertical', img:'flipHorizontal.svg', icon:'<path d="M3 11h18M7 6l4 5-4 5M7 16l4-5 5-4"/>'},
    {id:'align', label:'Align', icon:'<path d="M4 6h14M7 10h8M9 14h4"/>'},
    {id:'distribute', label:'Distribute', icon:'<path d="M4 11h3M9 11h3M15 11h3M6 6v10M12 8v6M18 6v10"/>'},
    {id:'duplicate', label:'Duplicate', icon:'<rect x="5" y="7" width="8" height="8" rx="1"/><rect x="9" y="5" width="8" height="8" rx="1"/>'},
    {id:'array', label:'Array', icon:'<rect x="3" y="5" width="5" height="5"/><rect x="9" y="5" width="5" height="5"/><rect x="15" y="5" width="5" height="5"/><rect x="3" y="12" width="5" height="5"/><rect x="9" y="12" width="5" height="5"/><rect x="15" y="12" width="5" height="5"/>'},
    {id:'parallel', label:'Parallel', icon:'<path d="M4 8h12M4 14h12"/>'},
    {id:'extend', label:'Extend', icon:'<path d="M4 11h10M14 11l4-3v6l-4-3"/>'},
    {id:'trim', label:'Trim', icon:'<path d="M5 17L17 5"/><path d="M5 5l3 3M17 17l-3-3"/>'},
    {id:'break', label:'Break', icon:'<path d="M4 11h6M12 11h6"/><circle cx="11" cy="11" r="1.5" fill="currentColor"/>'},
    {id:'chamfer', label:'Chamfer', icon:'<path d="M4 18V12h6"/>'},
    {id:'smooth', label:'Smooth', icon:'<path d="M4 14c3-6 11-6 14 0"/>'},
    {id:'simplify', label:'Simplify', icon:'<path d="M4 12c2-4 6-4 8 0s6 4 8 0"/>'},
    {id:'pivot', label:'Pivot', icon:'<circle cx="11" cy="11" r="2" fill="currentColor"/><path d="M11 3v3M11 16v3M3 11h3M16 11h3"/>'},
    {id:'spread', label:'Spread', icon:'<path d="M4 11h14M11 4v14"/><path d="M8 8l3-3 3 3M8 14l3 3 3-3"/>'},
    {id:'closeDart', label:'Close Dart', icon:'<path d="M6 6l5 5-5 5M12 11h6"/><path d="M6 6l5 5M6 16l5-5"/>'},
    {id:'addPoint', label:'Add Point', icon:'<circle cx="11" cy="11" r="2" fill="currentColor"/><path d="M11 6v10M6 11h10"/>'},
    {id:'removePoint', label:'Remove Pt', icon:'<circle cx="11" cy="11" r="2" fill="currentColor"/><path d="M7 11h8"/>'},
    {id:'reverse', label:'Reverse', icon:'<path d="M6 7h10M6 15h10M16 7l-3 3 3 3M6 15l3-3-3-3"/>'},
    {id:'seamAllowance', label:'Seam Allow.', icon:'<path d="M3 12c2-4 4 4 6 0s4 4 6 0 4 4 6 0"/>'},
    {id:'editPerEdge', label:'Per Edge', icon:'<path d="M4 8h14M4 14h8"/><circle cx="17" cy="14" r="1.5" fill="currentColor"/>'},
    {id:'walkSeams', label:'Walk Seams', icon:'<path d="M4 6l4 4-4 4M12 6l4 4-4 4M18 10h-6"/>'},
    {id:'trueEdge', label:'True Edge', icon:'<path d="M4 11h14"/><path d="M4 11l3-2M4 11l3 2M20 11l-3-2M20 11l-3 2"/>'},
    {id:'notchPlacement', label:'Notch Place', icon:'<path d="M3 11h16M11 11v-5M11 6l-3 3M11 6l3 3"/><circle cx="17" cy="11" r="1.2" fill="currentColor"/>'},
    {id:'lock', label:'Lock', icon:'<rect x="6" y="10" width="10" height="9" rx="1"/><path d="M8 10V8a3 3 0 0 1 6 0v2"/>'},
    {id:'unlock', label:'Unlock', icon:'<rect x="6" y="10" width="10" height="9" rx="1"/><path d="M8 10V8a3 3 0 0 1 6 0"/>'},
    {id:'visibility', label:'Visibility', icon:'<path d="M2 11s3-5 9-5 9 5 9 5-3 5-9 5-9-5-9-5z"/><circle cx="11" cy="11" r="2.5"/>'},
    {id:'group', label:'Group', icon:'<rect x="4" y="6" width="7" height="7" rx="1"/><rect x="11" y="9" width="7" height="7" rx="1"/>'},
    {id:'ungroup', label:'Ungroup', icon:'<rect x="4" y="6" width="7" height="7" rx="1"/><rect x="11" y="9" width="7" height="7" rx="1"/><path d="M8 9V6M15 12V9"/>'},
    {id:'clearSelection', label:'Clear Sel.', icon:'<path d="M6 6l10 10M16 6L6 16"/>'},
    {id:'sizeTable', label:'Size Table', icon:'<rect x="4" y="5" width="5" height="5"/><rect x="10" y="5" width="5" height="5"/><rect x="16" y="5" width="3" height="5"/><rect x="4" y="12" width="5" height="5"/><rect x="10" y="12" width="5" height="5"/><rect x="16" y="12" width="3" height="5"/>'},
    {id:'gradeRules', label:'Grade Rules', icon:'<path d="M4 6h14M4 11h10M4 16h14"/><path d="M16 8l2 3-2 3"/>'},
    {id:'dimension', label:'Dimension', icon:'<path d="M4 16h14M4 16V6M18 6v10"/><path d="M4 16l2-2M4 6l2 2M18 6l-2 2M18 16l-2-2"/>'},
    {id:'distance', label:'Distance', icon:'<path d="M4 11h14"/><circle cx="4" cy="11" r="1.5" fill="currentColor"/><circle cx="18" cy="11" r="1.5" fill="currentColor"/>'},
    {id:'angle', label:'Angle', icon:'<path d="M6 16a8 8 0 0 1 10-10"/><path d="M14 6h4v4"/>'},
    {id:'area', label:'Area', icon:'<path d="M5 8h12v9H5z"/><path d="M8 12h6M8 15h4"/>'},
    {id:'calibrate', label:'Calibrate', icon:'<path d="M4 11h14M11 4v14"/><path d="M8 8l3 3M14 14l3 3"/>'},
    {id:'transparency', label:'Transparency', icon:'<rect x="5" y="7" width="12" height="10" rx="1" opacity=".45"/><rect x="7" y="5" width="12" height="10" rx="1"/>'},
    {id:'autoArrange', label:'Auto Arrange', icon:'<rect x="3" y="5" width="6" height="5"/><rect x="10" y="5" width="6" height="5"/><rect x="3" y="12" width="6" height="5"/><rect x="10" y="12" width="6" height="5"/>'},
    {id:'markerRotate', label:'Rotate', icon:'<path d="M11 3a8 8 0 1 1-6 3"/><path d="M5 3v4h4"/>'},
    {id:'markerMirror', label:'Mirror', icon:'<path d="M11 3v18M5 6l6 3M5 18l6-3M17 6l-6 3M17 18l-6-3"/>'},
    {id:'fabricWidth', label:'Fabric Width', icon:'<path d="M3 8h16M3 14h16"/><path d="M6 8v6M18 8v6"/>'},
    {id:'insertPiece', label:'Insert Piece', icon:'<path d="M5 9h12v9H5z"/><path d="M5 9l6-5 6 5"/>'},
    {id:'pieceInfo', label:'Piece Info', icon:'<circle cx="11" cy="11" r="7"/><path d="M11 10v4M11 7h.01"/>'},
    {id:'gradeCredits', label:'Grade Credits', icon:'<path d="M4 6h14M8 6v12M14 6v12"/>'},
    {id:'applyGrade', label:'Apply Grade', icon:'<path d="M5 11l4 4 8-8"/><path d="M5 11h6"/>'},
  ];
  const TOOL_BY_ID = Object.fromEntries(TOOLS.map(t=>[t.id,t]));
  const UI_ICON_BASE = 'images/';
  function toolIconFile(t){ return t.img || (t.id + '.svg'); }
  function actIconFile(act, a){ return a.img || (act + '.svg'); }
  function uiIconMarkup(iconFile, svgInner){
    if(iconFile){
      return '<img class="ui-icon-img" src="'+UI_ICON_BASE+encodeURIComponent(iconFile)+'" alt="" draggable="false">';
    }
    const inner = svgInner || '<circle cx="11" cy="11" r="1.5" fill="currentColor"/>';
    return '<svg class="ui-icon-svg ui-icon-svg--fallback" viewBox="0 0 22 22" aria-hidden="true">'+inner+'</svg>';
  }
  let ribbonTab = 'file';
  const TOOL_RIBBON_TAB = {
    select:'home', pan:'home', guide:'home',
    rectangle:'draw', line:'draw', curve:'draw', arc:'draw', circle:'draw', ellipse:'draw', polygon:'draw',
    closedPiece:'draw', openLine:'draw', draw:'draw',
    freehand:'draw', spline:'draw', point:'draw', text:'draw', imageTrace:'draw',
    seam:'draw', notch:'draw', cutline:'draw', dart:'draw', fillet:'draw', button:'draw',
    slash:'modify', split:'modify', offset:'modify', foldunfold:'modify',
    transform:'modify', fold:'modify', mirror:'modify', merge:'modify', blend:'modify', delete:'modify',
    move:'modify', rotate:'modify', scale:'modify', flipHorizontal:'modify', flipVertical:'modify', align:'modify', distribute:'modify',
    duplicate:'modify', array:'modify', parallel:'modify', extend:'modify', trim:'modify', break:'modify',
    chamfer:'modify', smooth:'modify', simplify:'modify', pivot:'modify', spread:'modify', closeDart:'modify',
    addPoint:'modify', removePoint:'modify', reverse:'modify',
    seamAllowance:'modify', editPerEdge:'modify', walkSeams:'modify', trueEdge:'modify', notchPlacement:'modify',
    lock:'modify', unlock:'modify', visibility:'modify', group:'modify', ungroup:'modify', clearSelection:'modify',
    grade:'production', measure:'production', trace:'production', trace2:'production', marker:'production',
    sizeTable:'production', gradeRules:'production',
    dimension:'production', distance:'production', angle:'production', area:'production',
    calibrate:'production', transparency:'production',
    autoArrange:'production', markerRotate:'production', markerMirror:'production', fabricWidth:'production',
    insertPiece:'production', pieceInfo:'production', text:'production',
    gradeCredits:'production', applyGrade:'production',
    print:'production',
  };
  const RIBBON_ACTS = {
    newProject:{label:'New',img:'new.svg',icon:'<path d="M5 5h12v12H5z"/><path d="M11 3v6M8 6h6"/>'},
    blankProject:{label:'Blank Project',img:'new.svg',icon:'<path d="M5 5h12v12H5z"/><path d="M11 3v6M8 6h6"/>'},
    open:{label:'Open',img:'open.svg',icon:'<path d="M4 8h7l2 2h9v10H4z"/>'},
    save:{label:'Save',img:'save.svg',icon:'<path d="M5 5h10v14H5z"/><path d="M7 5v4h6V5"/>'},
    saveAs:{label:'Save As',img:'saveas.svg',icon:'<path d="M5 5h10v14H5z"/><path d="M12 3v4h4"/>'},
    addVGuide:{label:'Vertical Guide',img:'vertical-guide.svg',icon:'<path d="M11 3v16" stroke-dasharray="2,2"/>'},
    addHGuide:{label:'Horizontal Guide',img:'horizontal-guide.svg',icon:'<path d="M3 11h16" stroke-dasharray="2,2"/>'},
    zoomFit:{label:'Zoom fit',img:'zoomFit.svg',icon:'<path d="M4 8V4h4M14 4h4v4M14 16h4v4M4 16v-4h4"/><circle cx="10" cy="10" r="3.2"/><path d="M12.4 12.4l2.1 2.1"/>'},
    zoomIn:{label:'Zoom in',img:'zoom-in.svg',icon:'<circle cx="9.25" cy="9.25" r="5.25"/><path d="M13.5 13.5L17 17"/><path d="M9.25 7v4.5M7 9.25h4.5"/>'},
    zoomOut:{label:'Zoom out',img:'zoomout.svg',icon:'<circle cx="9.25" cy="9.25" r="5.25"/><path d="M13.5 13.5L17 17"/><path d="M7 9.25h4.5"/>'},
    pan:{label:'Pan',img:'pan.svg',icon:'<path d="M8.5 5.5c0-1.2 1-2 2.2-2 .8 0 1.5.4 1.9 1"/><path d="M7 11V7.2c0-1.1.9-2 2-2 .6 0 1.1.3 1.4.7"/><path d="M10 11V5.8c0-1 .8-1.8 1.8-1.8.5 0 1 .2 1.3.6"/><path d="M13 11V7c0-1 .8-1.8 1.8-1.8 1.2 0 2.2 1 2.2 2.2V12c0 2.6-2 4.8-4.6 5.2l-1.2 2.3-1.8-2.7-2.4-.8C5.8 15.4 5 13.8 5 12.2V9.5c0-1 .7-1.8 1.6-2"/>'},
    undo:{label:'Undo',img:'undo.svg',icon:'<path d="M7 7H4v3"/><path d="M4 10c2-4 10-4 12 0"/>'},
    redo:{label:'Redo',img:'redo.svg',icon:'<path d="M15 7h3v3"/><path d="M18 10c-2 4-10 4-12 0"/>'},
    exportPdf:{label:'Export PDF',img:'exportPdf.svg',icon:'<path d="M6 4h8l3 3v13H6z"/>'},
    exportPdfTiled:{label:'Tiled PDF',img:'exportPdfTiled.svg',icon:'<rect x="5" y="4" width="6" height="8"/><rect x="12" y="4" width="6" height="8"/><rect x="5" y="13" width="6" height="6"/><rect x="12" y="13" width="6" height="6"/>'},
    exportHpgl:{label:'Export HPGL/PLT',img:'exportHpgl.svg',icon:'<path d="M4 11h14"/><circle cx="4" cy="11" r="1.5" fill="currentColor"/><circle cx="18" cy="11" r="1.5" fill="currentColor"/>'},
    exportDxf:{label:'Export DXF',img:'exportDxf.svg',icon:'<path d="M4 6l7 5-7 5"/><path d="M12 11h7"/>'},
    importDxf:{label:'Import DXF',img:'exportDxf.svg',icon:'<path d="M4 6l7 5-7 5"/><path d="M12 11h7"/>'},
    importPlt:{label:'Import PLT',img:'exportHpgl.svg',icon:'<path d="M4 11h14"/><circle cx="4" cy="11" r="1.5" fill="currentColor"/><circle cx="18" cy="11" r="1.5" fill="currentColor"/>'},
    importImage:{label:'Import Image',img:'imageTrace.svg',icon:'<rect x="4" y="6" width="14" height="11" rx="1"/><circle cx="8" cy="10" r="1.5"/><path d="M4 15l4-4 3 3 4-5 5 6"/>'},
    print:{label:'Print',img:'print.svg',icon:'<path d="M5 8h12v8H5z"/><path d="M7 8V5h8v3"/><path d="M7 16h8v3H7z"/>'},
    printPreview:{label:'Print Preview',img:'print.svg',icon:'<circle cx="9" cy="9" r="5"/><path d="M13 13l3 3"/><rect x="5" y="4" width="10" height="12" rx="1" opacity=".4"/>'},
    projectInfo:{label:'Project Info',img:'pieceInfo.svg',icon:'<circle cx="11" cy="11" r="8"/><path d="M11 10v5M11 7h.01"/>'},
    projectSettings:{label:'Project Settings',img:'openSettings.svg',icon:'<circle cx="11" cy="11" r="3"/><path d="M11 2v2M11 18v2M2 11h2M18 11h2"/>'},
    unitsGrid:{label:'Units & Grid',img:'gridSettings.svg',icon:'<path d="M4 4h14v14H4z"/><path d="M4 11h14M11 4v14"/>'},
    preferences:{label:'Preferences',img:'openSettings.svg',icon:'<path d="M4 8h16M4 12h10M4 16h14"/>'},
    recentFiles:{label:'Recent Files',img:'open.svg',icon:'<circle cx="11" cy="11" r="8"/><path d="M11 7v4l3 2"/>'},
    addText:{label:'Add Text',icon:'<path d="M7 6h8M11 6v12M8 18h6"/>'},
    insertPiece:{label:'Insert Piece',icon:'<path d="M5 9h12v9H5z"/><path d="M5 9l6-5 6 5"/>'},
    pieceInfo:{label:'Piece Info',icon:'<circle cx="11" cy="11" r="8"/><path d="M11 10v5M11 7h.01"/>'},
    clearBg:{label:'Clear BG',icon:'<rect x="4" y="6" width="14" height="11" rx="1"/><path d="M7 17l10-10"/>'},
    addRect:{label:'Add rect',icon:'<rect x="5" y="7" width="12" height="9" rx="1"/>'},
    openSettings:{label:'Settings',icon:'<circle cx="11" cy="11" r="3"/><path d="M11 2v2M11 18v2M2 11h2M18 11h2"/>'},
    about:{label:'About',icon:'<circle cx="11" cy="11" r="8"/><path d="M11 10v5M11 7h.01"/>'},
    duplicatePiece:{label:'Duplicate',icon:'<rect x="5" y="7" width="8" height="8" rx="1"/><rect x="9" y="5" width="8" height="8" rx="1"/>'},
    clearSelection:{label:'Clear Sel.',icon:'<path d="M6 6l10 10M16 6L6 16"/>'},
    flipHorizontal:{label:'Flip Horizontal',img:'flipH.svg',icon:'<path d="M11 3v18M6 7l5 4-5 4M16 7l-5 4 5 4"/>'},
    flipVertical:{label:'Flip Vertical',img:'flipHorizontal.svg',icon:'<path d="M3 11h18M7 6l4 5-4 5M7 16l4-5 5-4"/>'},
    reverseWinding:{label:'Reverse',icon:'<path d="M6 7h10M6 15h10M16 7l-3 3 3 3M6 15l3-3-3-3"/>'},
    zoomWindow:{label:'Window',icon:'<rect x="5" y="7" width="12" height="10" rx="1"/><path d="M5 7h12"/>'},
    zoom100:{label:'100%',icon:'<circle cx="11" cy="11" r="7"/><path d="M8 11h6M11 8v6"/>'},
    zoomPrev:{label:'Prev',icon:'<path d="M8 6l-4 5 4 5M14 6l-4 5 4 5"/>'},
    zoomNext:{label:'Next',icon:'<path d="M6 6l4 5-4 5M12 6l4 5-4 5"/>'},
    orbit:{label:'Orbit',icon:'<ellipse cx="11" cy="11" rx="7" ry="4"/><path d="M4 11h14"/>'},
    fullscreen:{label:'Full Screen',icon:'<path d="M4 9V4h5M18 9V4h-5M4 13v5h5M18 13v5h-5"/>'},
    gridSettings:{label:'Grid Settings',icon:'<path d="M4 4h14v14H4z"/><path d="M4 11h14M11 4v14"/>'},
    canvasBackground:{label:'Background',icon:'<rect x="4" y="6" width="14" height="11" rx="1"/><path d="M7 17l10-10"/>'},
    resetLayout:{label:'Reset Layout',icon:'<path d="M6 4h10v4H6zM6 14h10v4H6z"/><path d="M11 8v8"/>'},
    toggleLeftToolbar:{label:'Left Toolbar',icon:'<rect x="4" y="5" width="5" height="14" rx="1"/><rect x="11" y="5" width="9" height="14" rx="1" opacity=".35"/>'},
    toggleRightPanel:{label:'Right Panel',icon:'<rect x="4" y="5" width="9" height="14" rx="1" opacity=".35"/><rect x="15" y="5" width="5" height="14" rx="1"/>'},
    toggleStatusBar:{label:'Bottom Bar',icon:'<rect x="4" y="4" width="14" height="11" rx="1"/><path d="M4 17h14"/>'},
  };
  const RIBBON_PAGES = {
    home:{
      groups:[
        {label:'Project',acts:['newProject','open','save','saveAs']},
        {label:'Edit',acts:['undo','redo']},
        {label:'Selection',tools:['select']},
        {label:'Guides',acts:['addVGuide','addHGuide']},
        {label:'View',acts:['zoomIn','zoomOut','zoomFit','pan']},
        {label:'Settings',kind:'homeSettings'},
      ]
    },
    draw:{
      groups:[
        {label:'Select',tools:['select','guide']},
        {label:'Shape Menu',kind:'shapeMenu',tools:SHAPE_MENU_TOOL_IDS},
        {label:'Apparel Tools',tools:['seam','notch','dart','button','cutline','fillet']},
        {label:'Path Edit',tools:['slash','foldunfold','split','offset']},
        {label:'Advanced Draw',tools:['freehand','spline','point','text','imageTrace']},
      ]
    },
    modify:{
      groups:[
        {label:'Transform', rows:[
          ['move','rotate','scale','mirror'],
          ['flipHorizontal','flipVertical','align','distribute','duplicate','array'],
        ]},
        {label:'Geometry', rows:[
          ['offset','parallel','extend','trim','merge','split'],
          ['break','fillet','chamfer','smooth','simplify'],
        ]},
        {label:'Pattern', rows:[
          ['slash','pivot','spread','foldunfold','dart','closeDart'],
          ['addPoint','removePoint','reverse'],
        ]},
        {label:'Seam & Edge', rows:[
          ['seamAllowance','editPerEdge','walkSeams'],
          ['trueEdge','notch','notchPlacement'],
        ]},
        {label:'Utility', rows:[
          ['delete','clearSelection','lock','unlock','visibility'],
          ['group','ungroup','measure','trace','trace2'],
        ]},
      ]
    },
    production:{
      groups:[
        {label:'Grading', tools:['grade','sizeTable','gradeRules','gradeCredits','applyGrade']},
        {label:'Measure', tools:['measure','dimension','distance','angle','area']},
        {label:'Trace', tools:['trace','trace2','imageTrace','calibrate','transparency']},
        {label:'Marker', kind:'markerMenu', tools:MARKER_MENU_TOOL_IDS},
        {label:'Add / Insert', tools:['addRect','text','insertPiece','pieceInfo']},
        {label:'Export / Output', kind:'exportMenu', acts:PRODUCTION_EXPORT_MENU_ACTS},
      ]
    },
    view:{
      groups:[
        {label:'Zoom', kind:'viewZoom'},
        {label:'Pan & Navigate', acts:['pan','orbit','fullscreen']},
        {label:'Display', kind:'viewDisplay'},
        {label:'Canvas', kind:'viewCanvas'},
        {label:'Windows', kind:'viewWindows'},
      ]
    },
    file:{
      groups:[
        {label:'Project',acts:['blankProject','open','save','saveAs']},
        {label:'Import',acts:['importDxf','importPlt','importImage']},
        {label:'Export / Output', kind:'exportMenu', acts:FILE_EXPORT_MENU_ACTS},
        {label:'Project Management',acts:['projectInfo','projectSettings','unitsGrid','preferences']},
        {label:'Recent',acts:['recentFiles']},
      ]
    },
  };
  function makeRibbonActBtn(act){
    const a = RIBBON_ACTS[act];
    if(!a) return null;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ribbon-btn ribbon-btn-wide'+(act==='pan' && state.tool==='pan'?' active':'');
    b.dataset.act = act;
    b.title = a.label;
    b.innerHTML = uiIconMarkup(actIconFile(act, a), a.icon)+'<span class="ribbon-btn-label">'+a.label+'</span>';
    if(ribbonActComingSoon(act)) markRibbonBtnComingSoon(b);
    return b;
  }
  function makeRibbonToolBtn(t){
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ribbon-btn ribbon-btn-wide'+(ribbonActiveToolId()===t.id?' active':'');
    b.dataset.tool = t.id;
    b.title = t.label;
    b.innerHTML = uiIconMarkup(toolIconFile(t), t.icon)+'<span class="ribbon-btn-label">'+t.label+'</span>';
    if(ribbonToolComingSoon(t.id)) markRibbonBtnComingSoon(b);
    return b;
  }
  const RIBBON_GUIDES_GLYPH =
    '<svg class="ribbon-guides-glyph" viewBox="0 0 24 24" width="26" height="26" aria-hidden="true">'+
    '<path fill="none" stroke="currentColor" stroke-width="1.2" d="M5 5h14v14H5z"/>'+
    '<circle cx="5" cy="5" r="1.35" fill="currentColor"/>'+
    '<circle cx="19" cy="5" r="1.35" fill="currentColor"/>'+
    '<circle cx="5" cy="19" r="1.35" fill="currentColor"/>'+
    '<circle cx="19" cy="19" r="1.35" fill="currentColor"/>'+
    '</svg>';
  function makeRibbonDisplayToggle(key, label, opts){
    const on = !!state.view[key];
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ribbon-display-btn'+(on?' is-on':'');
    b.dataset.viewToggle = key;
    b.title = label+(on?' (on)':' (off)');
    const icon = document.createElement('span');
    icon.className = 'ribbon-display-btn__icon';
    if(opts && opts.icon==='guides'){
      icon.innerHTML = RIBBON_GUIDES_GLYPH;
    } else {
      icon.innerHTML =
        '<span class="ribbon-toggle-glyph" aria-hidden="true">'+
        '<span class="ribbon-toggle-track"></span><span class="ribbon-toggle-knob"></span></span>';
    }
    const lab = document.createElement('span');
    lab.className = 'ribbon-display-btn__label';
    lab.textContent = label;
    b.append(icon, lab);
    return b;
  }
  function makeRibbonViewCheckbox(key, label){
    const on = !!state.view[key];
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ribbon-view-check'+(on?' is-on':'');
    b.dataset.viewToggle = key;
    b.title = label;
    const box = document.createElement('span');
    box.className = 'ribbon-view-check__box';
    box.setAttribute('aria-hidden', 'true');
    box.innerHTML =
      '<svg class="ribbon-view-check__tick" viewBox="0 0 10 10" width="9" height="9">'+
      '<path fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" d="M2 5.2 4.2 7.4 8 2.8"/>'+
      '</svg>';
    const lab = document.createElement('span');
    lab.className = 'ribbon-view-check__label';
    lab.textContent = label;
    b.append(box, lab);
    return b;
  }
  function appendRibbonItem(parent, id){
    const t = TOOL_BY_ID[id];
    if(t) parent.appendChild(makeRibbonToolBtn(t));
    else { const b = makeRibbonActBtn(id); if(b) parent.appendChild(b); }
  }
  function makeTemplatePiece(id, label, color, fabric, ptsCm, curveMap, opts){
    opts = opts || {};
    const pts = ptsCm.map(([x,y])=>({x: cmToPxAbs(x), y: cmToPxAbs(y)}));
    const n = pts.length;
    const segCurve = new Array(n).fill(false);
    const segControl = new Array(n).fill(null);
    if(curveMap){
      Object.keys(curveMap).forEach(k=>{
        const i = +k;
        const spec = curveMap[k];
        if(i>=0 && i<n && Array.isArray(spec) && spec.length===2){
          segCurve[i] = true;
          segControl[i] = [
            {x: cmToPxAbs(spec[0][0]), y: cmToPxAbs(spec[0][1])},
            {x: cmToPxAbs(spec[1][0]), y: cmToPxAbs(spec[1][1])}
          ];
        }
      });
    }
    const shape = {
      id,
      label,
      color,
      closed: true,
      independentSelect: true,
      points: pts,
      segCurve,
      segControl,
      edgeSeam: new Array(n).fill(null),
      pointGrades: pts.map(()=>emptyPointGrade()),
      pointGradeExcluded: pts.map(()=>false),
      pointGradeSamples: pts.map(p=>({x:p.x, y:p.y})),
      pointGradeBridge: pts.map(()=>null),
      notches: (opts.notches||[]).map(nt=>({edgeIndex:nt.edgeIndex, t:nt.t, type:nt.type||'v', depth:cmToPxAbs(nt.depth||0.5), width:cmToPxAbs(nt.width||0.35), distGrade:emptyNotchDistGrade()})),
      internalLines: [],
      buttonPoints: [],
      grainline: opts.grainCm
        ? {a:{x:cmToPxAbs(opts.grainCm[0][0]), y:cmToPxAbs(opts.grainCm[0][1])}, b:{x:cmToPxAbs(opts.grainCm[1][0]), y:cmToPxAbs(opts.grainCm[1][1])}}
        : defaultGrainline(pts),
      pieceInfo: {fabric: fabric || 'Main shell', ply: opts.ply || 1, cutQty: opts.cutQty || 1},
      fillColor: color,
      strokeWidth: 1.4,
      fillOpacity: 0.14,
      lineDash: 'solid',
      cornerStyles: pts.map(()=>'miter'),
      foldEdge: opts.foldEdge != null ? opts.foldEdge : null,
    };
    return shape;
  }
  function buildTemplateProjectData(templateId){
    const shapes = [];
    if(templateId==='shirt'){
      shapes.push(makeTemplatePiece(1, 'Shirt Front', '#22a699', 'Shirting', [
        [4, 10], [11.5, 4], [21.5, 6.5], [26.5, 22], [25, 44], [26, 62], [4, 62]
      ], {
        0: [[6.5, 10.2], [10.5, 8.2]],
        2: [[20.5, 13.5], [22.2, 21.5]],
        3: [[25.5, 30], [25.0, 38]]
      }, {foldEdge: 6, grainCm: [[13, 18], [13, 54]], notches:[{edgeIndex:2, t:0.55, depth:0.5}]}));
      shapes.push(makeTemplatePiece(2, 'Shirt Back', '#3b82f6', 'Shirting', [
        [32, 6.2], [39.5, 4], [49.5, 6.8], [54.5, 22], [53, 44], [54, 62], [32, 62]
      ], {
        0: [[35, 6.4], [38, 5.6]],
        2: [[49.2, 13], [50.8, 21.2]],
        3: [[53.5, 30], [53.0, 38]]
      }, {foldEdge: 6, grainCm: [[41, 16], [41, 54]], notches:[{edgeIndex:2, t:0.5, depth:0.5}]}));
    } else if(templateId==='pants'){
      shapes.push(makeTemplatePiece(1, 'Trouser Front', '#0ea5e9', 'Suiting', [
        [8, 4], [28, 4.8], [30.5, 24], [27, 56], [24.5, 98], [9.5, 98], [7, 56], [4, 24], [8, 16]
      ], {
        1: [[30.2, 10], [30.8, 17]],
        6: [[6.5, 40], [5.0, 30]],
        7: [[4.2, 20.5], [7.8, 19]]
      }, {cutQty: 2, grainCm: [[17, 16], [17, 88]], notches:[{edgeIndex:2, t:0.45, depth:0.5}]}));
      shapes.push(makeTemplatePiece(2, 'Trouser Back', '#8b5cf6', 'Suiting', [
        [40, 2], [62, 4.8], [65.5, 25], [61.5, 56], [58.5, 98], [41.5, 98], [38.5, 56], [34, 26], [38.5, 16]
      ], {
        1: [[65.2, 11], [65.8, 18]],
        6: [[37.5, 41], [35.5, 31]],
        7: [[34.5, 21.5], [38.5, 20]]
      }, {cutQty: 2, grainCm: [[50, 16], [50, 88]], notches:[{edgeIndex:2, t:0.45, depth:0.5}]}));
    } else if(templateId==='dress'){
      shapes.push(makeTemplatePiece(1, 'Dress Front', '#ec4899', 'Crepe', [
        [4, 11.5], [11.5, 4], [21, 6.2], [25.5, 21], [23, 39], [28.5, 94], [4, 94]
      ], {
        0: [[7, 11.6], [10.8, 9]],
        2: [[20.2, 13], [21.5, 20.5]],
        3: [[24.2, 28], [23.2, 34]],
        4: [[24.5, 55], [27.2, 76]]
      }, {foldEdge: 6, grainCm: [[14, 20], [14, 84]]}));
      shapes.push(makeTemplatePiece(2, 'Dress Back', '#6366f1', 'Crepe', [
        [34, 6.5], [41.5, 4], [51, 6.5], [55.5, 21], [53, 39], [58.5, 94], [34, 94]
      ], {
        0: [[37, 6.6], [40, 5.8]],
        2: [[50.6, 12.5], [51.8, 20.5]],
        3: [[54.2, 28], [53.2, 34]],
        4: [[54.5, 55], [57.2, 76]]
      }, {cutQty: 2, grainCm: [[44, 20], [44, 84]]}));
    } else if(templateId==='skirt'){
      shapes.push(makeTemplatePiece(1, 'Skirt Front', '#10b981', 'Twill', [
        [4, 5], [22, 4], [25, 22], [29, 62], [4, 63]
      ], {
        0: [[10, 5.3], [16, 4.9]],
        1: [[24.5, 10], [25.2, 16]],
        3: [[20, 63.2], [11, 63.2]]
      }, {foldEdge: 4, grainCm: [[14, 14], [14, 54]]}));
      shapes.push(makeTemplatePiece(2, 'Skirt Back', '#14b8a6', 'Twill', [
        [34, 5.4], [52, 4], [55, 22], [59, 62], [34, 63]
      ], {
        0: [[40, 5.6], [46, 5.0]],
        1: [[54.5, 10], [55.2, 16]],
        3: [[50, 63.2], [41, 63.2]]
      }, {cutQty: 2, grainCm: [[44, 14], [44, 54]]}));
      shapes.push(makeTemplatePiece(3, 'Waistband', '#f59e0b', 'Twill', [
        [4, 69], [76, 69], [76, 77], [4, 77]
      ], null, {grainCm: [[14, 73], [66, 73]], notches:[{edgeIndex:0, t:0.5, depth:0.4}]}));
    } else if(templateId==='sleeve'){
      shapes.push(makeTemplatePiece(1, 'Set-In Sleeve', '#0d9488', 'Shirting', [
        [4, 19], [22, 4], [40, 19], [34, 60], [10, 60]
      ], {
        0: [[11, 18.5], [14.5, 4.2]],
        1: [[29.5, 4.2], [33, 18.5]]
      }, {cutQty: 2, grainCm: [[22, 12], [22, 54]], notches:[{edgeIndex:0, t:0.98, depth:0.5},{edgeIndex:0, t:0.45, depth:0.45},{edgeIndex:1, t:0.55, depth:0.45}]}));
    } else if(templateId==='collar'){
      shapes.push(makeTemplatePiece(1, 'Upper Collar', '#6366f1', 'Shirting', [
        [4, 12], [24, 10.5], [44, 12], [47, 4], [24, 5.2], [1, 4]
      ], {
        0: [[11, 10.8], [17, 10.5]],
        1: [[31, 10.5], [37, 10.8]],
        3: [[38, 4.6], [31, 5.0]],
        4: [[17, 5.0], [10, 4.6]]
      }, {cutQty: 2, grainCm: [[16, 8.2], [32, 8.2]], notches:[{edgeIndex:0, t:0.99, depth:0.4}]}));
      shapes.push(makeTemplatePiece(2, 'Collar Stand', '#0ea5e9', 'Shirting', [
        [3, 25], [24, 23.2], [45, 25], [44.5, 20], [24, 18.5], [3.5, 20]
      ], {
        0: [[10, 23.8], [17, 23.2]],
        1: [[31, 23.2], [38, 23.8]],
        2: [[47.5, 24.5], [47.2, 20.4]],
        3: [[37, 18.8], [31, 18.5]],
        4: [[17, 18.5], [11, 18.8]],
        5: [[0.8, 20.4], [0.5, 24.5]]
      }, {cutQty: 2, grainCm: [[16, 21.4], [32, 21.4]]}));
    }
    return {
      wcsVersion: 1,
      unit: 'cm',
      nextId: shapes.length + 1,
      baseSizeIndex: DEFAULT_BASE_SIZE_INDEX,
      gradeSizes: makeDefaultGradeSizes(),
      shapes,
      guides: [],
      traceImage: null
    };
  }
  const HOME_TEMPLATE_SVGS = {
    shirt: '<svg class="home-template-svg" viewBox="0 0 36 36" aria-hidden="true"><path d="M9 10c2.2 2.4 5.5 2.4 7.5 0L21 7l6 3c-2.2 4-1.5 8 1.5 11l-1 10H9V10z" fill="currentColor" fill-opacity=".12" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>',
    pants: '<svg class="home-template-svg" viewBox="0 0 36 36" aria-hidden="true"><path d="M11 6h14l1.5 10L24 31h-4.5l-1.5-13-1.5 13H12L9.5 16 11 6z" fill="currentColor" fill-opacity=".12" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>',
    dress: '<svg class="home-template-svg" viewBox="0 0 36 36" aria-hidden="true"><path d="M12 6c2 2.5 5 2.5 7 0l4 2.5c-1.8 3.2-1.6 6.2.8 8.5L27 30H9l3.2-13c2.4-2.3 2.6-5.3.8-8.5L12 6z" fill="currentColor" fill-opacity=".12" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>',
    skirt: '<svg class="home-template-svg" viewBox="0 0 36 36" aria-hidden="true"><path d="M11 8c4.5 1.2 9.5 1.2 14 0l4 20c-7 1.5-15 1.5-22 0l4-20z" fill="currentColor" fill-opacity=".12" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>',
    sleeve: '<svg class="home-template-svg" viewBox="0 0 36 36" aria-hidden="true"><path d="M7 15c3.5-8 7.5-10 11-10s7.5 2 11 10l-3.5 16h-15L7 15z" fill="currentColor" fill-opacity=".12" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>',
    collar: '<svg class="home-template-svg" viewBox="0 0 36 36" aria-hidden="true"><path d="M5 13c8-2.5 18-2.5 26 0l2.5 6.5c-9.5-2.2-21.5-2.2-31 0L5 13z" fill="currentColor" fill-opacity=".12" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M7 24c7-1.6 15-1.6 22 0v4.5c-7-1.5-15-1.5-22 0V24z" fill="currentColor" fill-opacity=".12" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>',
  };
  const HOME_TEMPLATES = [
    {id:'blank', label:'Blank Project', fileName:'Untitled.wcs', iconFile:'new.svg'},
    {id:'shirt', label:'Shirt Block', fileName:'Shirt_Block.wcs', desc:'Front & back bodice block with curved neckline and armholes'},
    {id:'pants', label:'Pants Block', fileName:'Trouser_Base.wcs', desc:'Front & back tailored trouser block with crotch curves'},
    {id:'dress', label:'Dress Block', fileName:'Dress_Block_v2.wcs', desc:'Fitted torso dress block flaring smoothly to knee hem'},
    {id:'skirt', label:'Skirt Block', fileName:'Skirt_A_Line.wcs', desc:'Front, back A-line skirt panels and contoured waistband'},
    {id:'sleeve', label:'Sleeve Block', fileName:'Sleeve_Block.wcs', desc:'One-piece set-in sleeve with balanced bell cap & notches'},
    {id:'collar', label:'Collar Block', fileName:'Collar_Stand.wcs', desc:'Two-piece shirt collar leaf and curved collar stand'},
    {id:'custom', label:'Custom Size', iconFile:'openSettings.svg'},
  ];
  function startProjectFromTemplate(t, btnEl){
    document.querySelectorAll('.home-template-btn').forEach(x=>x.classList.remove('active'));
    if(btnEl) btnEl.classList.add('active');
    if(t.id==='custom'){ openSettingsPopup(); return; }
    if(t.id==='blank'){ openBlankProjectWorkspace(); return; }
    const proj = buildTemplateProjectData(t.id);
    applyWcsProject(proj);
    const fname = t.fileName || (t.label.replace(/\s+/g,'_')+'.wcs');
    setDocumentTitle(fname);
    const kb = Math.max(1, Math.round(JSON.stringify(proj).length / 1024));
    touchHomeRecent(fname, 'Documents\\WinCAD\\Projects\\', kb+' KB', proj, t.desc || (t.label+' pattern'));
    workspaceScreen = 'canvas';
    ribbonTab = 'home';
    applyWorkspaceScreen();
    syncRibbonTabUi();
    renderChrome();
    zoomFitAll();
  }
  const RECENT_STORE_KEY = 'wcs_recent_files_v2';
  function buildStarterRecentList(){
    const seeds = [
      {id:'r1', tpl:'shirt', name:'Sample_Bodice.wcs', modified:'Today, 10:25 AM', desc:'Shirt front & back bodice block (Base size)'},
      {id:'r2', tpl:'pants', name:'Trouser_Base.wcs', modified:'Yesterday, 4:10 PM', desc:'Tailored front & back trouser block'},
      {id:'r3', tpl:'dress', name:'Dress_Block_v2.wcs', modified:'2 days ago', desc:'Full-length dress block development'},
      {id:'r4', tpl:'skirt', name:'Skirt_A_Line.wcs', modified:'4 days ago', desc:'A-line skirt front, back & waistband'},
    ];
    return seeds.map(s=>{
      const proj = buildTemplateProjectData(s.tpl);
      const kb = Math.max(2, Math.round(JSON.stringify(proj).length / 1024));
      return {
        id: s.id,
        name: s.name,
        path: 'Documents\\WinCAD\\Projects\\',
        modified: s.modified,
        size: kb+' KB',
        pieces: proj.shapes.length,
        desc: s.desc,
        project: proj
      };
    });
  }
  function loadHomeRecentList(){
    try{
      const raw = localStorage.getItem(RECENT_STORE_KEY);
      if(raw){
        const parsed = JSON.parse(raw);
        if(Array.isArray(parsed) && parsed.length){
          let migrated = false;
          parsed.forEach(r=>{
            if(r && r.project && migrateLegacyGradeProject(r.project)) migrated = true;
          });
          if(migrated){
            try{ localStorage.setItem(RECENT_STORE_KEY, JSON.stringify(parsed)); }
            catch(err){ console.error('Could not save migrated recent projects', err); }
          }
          return parsed;
        }
      }
    }catch(_e){}
    return buildStarterRecentList();
  }
  function saveHomeRecentList(list){
    try{ localStorage.setItem(RECENT_STORE_KEY, JSON.stringify(list.slice(0, 16))); }catch(_e){}
  }
  function touchHomeRecent(name, path, sizeLabel, projectData, desc){
    const existing = loadHomeRecentList().find(r=>r.name===name);
    const list = loadHomeRecentList().filter(r=>r.name!==name);
    const proj = projectData || buildWcsProject();
    const kb = Math.max(1, Math.round(JSON.stringify(proj).length / 1024));
    const entry = {
      id:'r'+Date.now(),
      name,
      path: path || (existing && existing.path) || 'Documents\\WinCAD\\Projects\\',
      modified: new Date().toLocaleString([], {month:'short', day:'numeric', hour:'2-digit', minute:'2-digit'}),
      size: sizeLabel || (kb+' KB'),
      pieces: proj.shapes ? proj.shapes.length : state.shapes.length,
      desc: desc != null ? desc : (existing ? existing.desc : ''),
      project: proj
    };
    list.unshift(entry);
    saveHomeRecentList(list);
    homeRecentSelectedId = entry.id;
    return entry;
  }
  function openRecentEntryInWorkspace(row){
    if(!row) return;
    if(row.project && Array.isArray(row.project.shapes)){
      openWcsProjectAndShowHome(JSON.parse(JSON.stringify(row.project)), {
        fileName: row.name,
        filePath: row.path,
        sizeLabel: row.size,
        desc: row.desc
      });
    } else {
      MENU_ACTIONS.open();
    }
  }
  function renderProjectPreviewSvg(project){
    const shapes = (project && Array.isArray(project.shapes)) ? project.shapes : [];
    if(!shapes.length){
      return '<svg viewBox="0 0 100 100"><text x="50" y="54" text-anchor="middle" font-size="9" fill="#94a3b8">Empty canvas</text></svg>';
    }
    let minX=Infinity, minY=Infinity, maxX=-Infinity, maxY=-Infinity;
    shapes.forEach(s=>{
      (s.points||[]).forEach(p=>{
        if(p.x<minX) minX=p.x;
        if(p.y<minY) minY=p.y;
        if(p.x>maxX) maxX=p.x;
        if(p.y>maxY) maxY=p.y;
      });
    });
    if(!Number.isFinite(minX)) return '<svg viewBox="0 0 100 100"></svg>';
    const w = Math.max(1, maxX - minX), h = Math.max(1, maxY - minY);
    const pad = Math.max(w, h) * 0.12;
    const vbX = minX - pad, vbY = minY - pad, vbW = w + pad * 2, vbH = h + pad * 2;
    const sw = Math.max(vbW, vbH) * 0.014;
    let inner = '';
    shapes.forEach(s=>{
      const d = buildPathD(s);
      if(!d) return;
      const stroke = s.color || '#22a699';
      const fill = s.fillColor || stroke;
      inner += '<path d="'+d+'" fill="'+fill+'" fill-opacity="0.22" stroke="'+stroke+'" stroke-width="'+sw.toFixed(2)+'" stroke-linejoin="round"/>';
      if(s.grainline && s.grainline.a && s.grainline.b){
        inner += '<line x1="'+s.grainline.a.x+'" y1="'+s.grainline.a.y+'" x2="'+s.grainline.b.x+'" y2="'+s.grainline.b.y+'" stroke="'+stroke+'" stroke-opacity="0.55" stroke-width="'+(sw*0.7).toFixed(2)+'"/>';
      }
    });
    return '<svg viewBox="'+vbX.toFixed(1)+' '+vbY.toFixed(1)+' '+vbW.toFixed(1)+' '+vbH.toFixed(1)+'" preserveAspectRatio="xMidYMid meet">'+inner+'</svg>';
  }
  function syncRibbonTabUi(){
    document.querySelectorAll('#ribbonTabs .ribbon-tab').forEach(t=>{
      t.classList.toggle('active', t.dataset.ribbon===ribbonTab);
    });
  }
  function showHomeHub(preferredRibbon){
    workspaceScreen = 'hub';
    ribbonTab = preferredRibbon || 'home';
    applyWorkspaceScreen();
    renderHomeHub();
    syncRibbonTabUi();
    renderChrome();
  }
  function showFileLanding(){
    workspaceScreen = 'hub';
    ribbonTab = 'file';
    const recent = loadHomeRecentList();
    if(recent[0] && !homeRecentSelectedId) homeRecentSelectedId = recent[0].id;
    applyWorkspaceScreen();
    syncRibbonTabUi();
    renderChrome();
  }
  function showCanvasWorkspace(){
    workspaceScreen = 'canvas';
    if(ribbonTab==='file') ribbonTab = 'home';
    applyWorkspaceScreen();
    syncRibbonTabUi();
    renderChrome();
    applyView({refreshCanvas:false});
    render();
  }
  function applyWorkspaceScreen(){
    const body = document.getElementById('workspaceBody');
    const shell = document.getElementById('workspaceShell');
    const onHub = workspaceScreen==='hub';
    const showFileMenu = onHub && ribbonTab==='file';
    if(body){
      body.classList.toggle('workspace-body--hub', onHub);
      body.classList.toggle('workspace-body--canvas', !onHub);
    }
    if(shell) shell.classList.toggle('workspace-shell--file-menu', showFileMenu);
    const fileNav = document.getElementById('fileNav');
    if(fileNav) fileNav.hidden = !showFileMenu;
    if(showFileMenu){
      document.querySelectorAll('#fileNav .file-nav-item').forEach(btn=>{
        btn.classList.toggle('active', btn.dataset.fnav==='home');
      });
    }
  }
  function homeRecentRow(rec){
    return loadHomeRecentList().find(r=>r.id===rec) || loadHomeRecentList()[0];
  }
  function renderHomeFileInfo(rec){
    const side = document.getElementById('homeFileInfo');
    if(!side) return;
    const row = typeof rec==='object' ? rec : homeRecentRow(homeRecentSelectedId);
    if(!row){ side.innerHTML = '<p class="home-hub-section-title">Select a recent file</p>'; return; }
    const projUnit = (row.project && row.project.unit) || state.unit;
    const units = projUnit==='in' ? 'in (Inch)' : 'cm (Centimeter)';
    const pieceCnt = (row.project && Array.isArray(row.project.shapes)) ? row.project.shapes.length : (row.pieces ?? '—');
    const esc = s => String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/"/g,'&quot;');
    side.innerHTML =
      '<h2 class="home-file-info-title">File Information</h2>'+
      '<div class="home-file-preview" aria-hidden="true">'+renderProjectPreviewSvg(row.project)+'</div>'+
      '<dl class="home-file-meta">'+
      '<dt>File Name</dt><dd><input type="text" id="homeFileNameInput" class="home-file-name-inp" value="'+esc(row.name)+'" title="Click to rename"></dd>'+
      '<dt>Location</dt><dd>'+esc(row.path)+'</dd>'+
      '<dt>File Size</dt><dd>'+esc(row.size)+'</dd>'+
      '<dt>Last Modified</dt><dd>'+esc(row.modified)+'</dd>'+
      '<dt>Pieces</dt><dd>'+pieceCnt+'</dd>'+
      '<dt>Units</dt><dd>'+units+'</dd>'+
      '<dt>Grid Size</dt><dd>0.5 '+projUnit+'</dd>'+
      '</dl>'+
      '<label class="home-hub-section-title" for="homeFileDesc">Description</label>'+
      '<textarea id="homeFileDesc" class="home-file-desc" rows="3" placeholder="Add pattern notes…">'+esc(row.desc)+'</textarea>'+
      '<div class="home-file-info-actions">'+
        '<button type="button" class="btn primary" id="homeOpenProjectBtn">Open in Workspace</button>'+
        '<button type="button" class="home-file-info-btn" id="homeEditProjectInfoBtn">Rename / Notes</button>'+
      '</div>';
    side.querySelector('#homeOpenProjectBtn')?.addEventListener('click', ()=>{
      openRecentEntryInWorkspace(row);
    });
    const nameInp = side.querySelector('#homeFileNameInput');
    nameInp?.addEventListener('change', ()=>{
      const val = nameInp.value.trim();
      if(!val) return;
      const cleanName = val.endsWith('.wcs') ? val : val+'.wcs';
      const list = loadHomeRecentList();
      const target = list.find(x=>x.id===row.id);
      if(target){ target.name = cleanName; saveHomeRecentList(list); renderHomeHub(); }
    });
    const descEl = side.querySelector('#homeFileDesc');
    descEl?.addEventListener('input', ()=>{
      const list = loadHomeRecentList();
      const target = list.find(x=>x.id===row.id);
      if(target){ target.desc = descEl.value; saveHomeRecentList(list); }
    });
    side.querySelector('#homeEditProjectInfoBtn')?.addEventListener('click', ()=>{
      if(nameInp){ nameInp.focus(); nameInp.select(); }
    });
  }
  function renderHomeHub(){
    const tpl = document.getElementById('homeTemplates');
    const body = document.getElementById('homeRecentBody');
    const hubTitle = document.getElementById('homeHubTitle');
    if(hubTitle) hubTitle.textContent = 'Home';
    const side = document.getElementById('homeFileInfo');
    if(side) side.hidden = false;
    if(!tpl || !body) return;
    tpl.innerHTML = '';
    HOME_TEMPLATES.forEach((t, i)=>{
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'home-template-btn'+(i===0 && t.id==='blank'?' active':'');
      const iconHtml = HOME_TEMPLATE_SVGS[t.id] || uiIconMarkup(t.iconFile, '');
      b.innerHTML = iconHtml+'<span>'+t.label+'</span>';
      b.title = t.desc || t.label;
      b.addEventListener('click', ()=> startProjectFromTemplate(t, b));
      tpl.appendChild(b);
    });
    const q = (homeRecentFilter||'').toLowerCase();
    const rows = loadHomeRecentList().filter(r=>!q || r.name.toLowerCase().includes(q) || r.path.toLowerCase().includes(q) || (r.desc||'').toLowerCase().includes(q));
    if(!homeRecentSelectedId && rows[0]) homeRecentSelectedId = rows[0].id;
    body.innerHTML = '';
    if(!rows.length){
      const emptyTr = document.createElement('tr');
      emptyTr.innerHTML = '<td colspan="4" style="text-align:center;color:var(--muted);padding:18px">No matching projects found.</td>';
      body.appendChild(emptyTr);
    }
    rows.forEach(row=>{
      const tr = document.createElement('tr');
      if(row.id===homeRecentSelectedId) tr.classList.add('selected');
      const piecesCount = (row.project && Array.isArray(row.project.shapes)) ? row.project.shapes.length : (row.pieces ?? 0);
      tr.innerHTML = '<td><b>'+row.name+'</b> <span class="home-rec-pieces">'+piecesCount+' pcs</span></td><td>'+row.path+'</td><td>'+row.modified+'</td><td>'+row.size+'</td>';
      tr.addEventListener('click', ()=>{
        homeRecentSelectedId = row.id;
        renderHomeHub();
      });
      tr.addEventListener('dblclick', ()=>{
        openRecentEntryInWorkspace(row);
      });
      body.appendChild(tr);
    });
    renderHomeFileInfo(rows.find(r=>r.id===homeRecentSelectedId) || rows[0]);
  }
  function runFileNavAction(id){
    const goFileTab = ()=>{ ribbonTab='file'; renderChrome(); };
    switch(id){
      case 'home': showFileLanding(); return;
      case 'blankProject': openBlankProjectWorkspace(); return;
      case 'newProject': openBlankProjectWorkspace(); return;
      case 'open': MENU_ACTIONS.open(); return;
      case 'save': MENU_ACTIONS.save(); return;
      case 'saveAs': MENU_ACTIONS.saveAs(); return;
      case 'import': goFileTab(); MENU_ACTIONS.importDxf(); return;
      case 'export': goFileTab(); return;
      case 'print': MENU_ACTIONS.print(); return;
      case 'projectInfo': showHomeHub(); return;
      case 'settings': MENU_ACTIONS.openSettings(); return;
      case 'exit':
        document.getElementById('winCloseBtn')?.click();
        return;
      default: return;
    }
  }
  function applyViewDisplay(){
    const v = state.view;
    if(!v) return;
    document.getElementById('canvas-area')?.classList.toggle('canvas-rulers-hidden', !v.showRulers);
    const statusEl = document.getElementById('status');
    if(statusEl) statusEl.style.display = v.showStatusBar ? '' : 'none';
    updateSideHandlesFromView();
  }
  function updateSideHandlesFromView(){
    const v = state.view;
    const sideToolbarEl = document.getElementById('sideToolbar');
    const panelEl = document.getElementById('panel');
    const toolbarHandle = document.getElementById('toolbarHandle');
    const panelHandle = document.getElementById('panelHandle');
    if(sideToolbarEl) sideToolbarEl.classList.toggle('collapsed', !v.showLeftToolbar);
    if(panelEl) panelEl.classList.toggle('collapsed', !v.showRightPanel);
    if(toolbarHandle) toolbarHandle.textContent = v.showLeftToolbar ? '‹' : '›';
    if(panelHandle) panelHandle.textContent = v.showRightPanel ? '›' : '‹';
  }
  function resetWorkspaceLayout(){
    state.view.showLeftToolbar = true;
    state.view.showRightPanel = true;
    state.view.showStatusBar = true;
    const sideToolbarEl = document.getElementById('sideToolbar');
    const panelEl = document.getElementById('panel');
    if(sideToolbarEl){ sideToolbarEl.style.width = ''; localStorage.removeItem('draft_sideToolbar_width'); }
    if(panelEl){ panelEl.style.width = ''; localStorage.removeItem('draft_panel_width'); }
    applyViewDisplay();
    render();
  }
  function renderRibbon(){
    const tb = document.getElementById('toolbar');
    if(!tb) return;
    if(ribbonTab!=='draw' && state.shapeMenuOpen) state.shapeMenuOpen = false;
    if(ribbonTab!=='production' && state.markerMenuOpen) state.markerMenuOpen = false;
    if(ribbonTab!=='production' && ribbonTab!=='file' && state.exportMenuOpen) state.exportMenuOpen = false;
    if(state.shapeMenuOpen && state.markerMenuOpen) state.markerMenuOpen = false;
    if(state.exportMenuOpen && (state.shapeMenuOpen || state.markerMenuOpen)) state.exportMenuOpen = false;
    const page = RIBBON_PAGES[ribbonTab];
    tb.innerHTML = '';
    if(!page) return;
    page.groups.forEach(grp=>{
      const gEl = document.createElement('div');
      gEl.className = 'ribbon-group';
      const items = document.createElement('div');
      items.className = 'ribbon-group-items';
      if(grp.kind==='zoom'){
        const wrap = document.createElement('div');
        wrap.className = 'ribbon-view-cluster ribbon-zoom';
        const pct = currentZoomPercent();
        const zOut = document.createElement('button');
        zOut.type = 'button';
        zOut.dataset.act = 'zoomOut';
        zOut.title = 'Zoom out';
        zOut.innerHTML = uiIconMarkup('zoomout.svg');
        wrap.appendChild(zOut);
        const zPct = document.createElement('button');
        zPct.type = 'button';
        zPct.className = 'zoom-pct';
        zPct.dataset.zoomPct = '';
        zPct.dataset.act = 'zoom100';
        zPct.title = '100% zoom';
        zPct.textContent = pct+'%';
        wrap.appendChild(zPct);
        const zIn = document.createElement('button');
        zIn.type = 'button';
        zIn.dataset.act = 'zoomIn';
        zIn.title = 'Zoom in';
        zIn.innerHTML = uiIconMarkup('zoom-in.svg');
        wrap.appendChild(zIn);
        items.appendChild(wrap);
      } else if(grp.kind==='viewZoom'){
        ['zoomIn','zoomOut','zoomFit','zoomWindow','zoom100','zoomPrev','zoomNext'].forEach(act=>{
          const b = makeRibbonActBtn(act);
          if(b) items.appendChild(b);
        });
      } else if(grp.kind==='viewDisplay'){
        const wrap = document.createElement('div');
        wrap.className = 'ribbon-view-toggles ribbon-view-toggles--display';
        const toggles = [
          ['showRulers','Ruler',null],['showGrid','Grid',null],['showGuides','Guides',{icon:'guides'}],
          ['showSnap','Snap',null],['showAxis','Axis',null],['showPoints','Show Points',null],
        ];
        toggles.forEach(([key,label,opts])=>{
          wrap.appendChild(makeRibbonDisplayToggle(key, label, opts));
        });
        items.appendChild(wrap);
      } else if(grp.kind==='viewCanvas'){
        const gs = makeRibbonActBtn('gridSettings');
        if(gs) items.appendChild(gs);
        const bg = makeRibbonActBtn('canvasBackground');
        if(bg) items.appendChild(bg);
        const ut = document.createElement('div');
        ut.className = 'unit-toggle';
        ut.id = 'unitToggle';
        ut.innerHTML = '<button type="button" data-u="cm" class="'+(state.unit==='cm'?'active':'')+'">cm</button>'+
          '<button type="button" data-u="in" class="'+(state.unit==='in'?'active':'')+'">in</button>';
        items.appendChild(ut);
        const hint = document.createElement('div');
        hint.className = 'ribbon-grid-hint';
        hint.textContent = 'Grid: 0.5 '+state.unit;
        items.appendChild(hint);
      } else if(grp.kind==='viewWindows'){
        const cluster = document.createElement('div');
        cluster.className = 'ribbon-view-windows';
        const reset = makeRibbonActBtn('resetLayout');
        if(reset) cluster.appendChild(reset);
        const wins = document.createElement('div');
        wins.className = 'ribbon-view-checks';
        [
          ['showLeftToolbar','Left Toolbar'],
          ['showRightPanel','Right Panel'],
          ['showStatusBar','Bottom Bar'],
        ].forEach(([key,label])=>{
          wins.appendChild(makeRibbonViewCheckbox(key, label));
        });
        cluster.appendChild(wins);
        items.appendChild(cluster);
      } else if(grp.kind==='snap'){
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.id = 'snapToggleBtn';
        btn.textContent = 'Snap to grid';
        if(state.snapEnabled) btn.classList.add('active');
        items.appendChild(btn);
      } else if(grp.kind==='unit'){
        const ut = document.createElement('div');
        ut.className = 'unit-toggle';
        ut.id = 'unitToggle';
        ut.innerHTML = '<button type="button" data-u="cm" class="'+(state.unit==='cm'?'active':'')+'">cm</button>'+
          '<button type="button" data-u="in" class="'+(state.unit==='in'?'active':'')+'">in</button>';
        items.appendChild(ut);
      } else if(grp.kind==='homeSettings'){
        const wrap = document.createElement('div');
        wrap.className = 'ribbon-view-cluster ribbon-home-settings';
        const snapBtn = document.createElement('button');
        snapBtn.type = 'button';
        snapBtn.id = 'snapToggleBtn';
        snapBtn.textContent = 'Snap to grid';
        if(state.snapEnabled) snapBtn.classList.add('active');
        wrap.appendChild(snapBtn);
        const ut = document.createElement('div');
        ut.className = 'unit-toggle';
        ut.id = 'unitToggle';
        ut.innerHTML = '<button type="button" data-u="cm" class="'+(state.unit==='cm'?'active':'')+'">cm</button>'+
          '<button type="button" data-u="in" class="'+(state.unit==='in'?'active':'')+'">in</button>';
        wrap.appendChild(ut);
        items.appendChild(wrap);
        const hint = document.createElement('div');
        hint.className = 'ribbon-grid-hint';
        hint.textContent = 'Grid: 0.5 '+state.unit;
        items.appendChild(hint);
      } else if(grp.kind==='shapeMenu'){
        const ids = grp.tools || SHAPE_MENU_TOOL_IDS;
        const menu = document.createElement('div');
        menu.className = 'ribbon-shape-menu';
        const pinnedId = shapeMenuActiveToolId();
        const pinned = TOOL_BY_ID[pinnedId] || TOOL_BY_ID.rectangle;
        const mainBtn = makeRibbonToolBtn(pinned);
        mainBtn.classList.add('ribbon-shape-menu-main');
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'ribbon-shape-menu-toggle'+(state.shapeMenuOpen?' open':'');
        toggle.title = 'All shapes';
        toggle.setAttribute('aria-expanded', state.shapeMenuOpen?'true':'false');
        toggle.innerHTML = '▾';
        toggle.addEventListener('click', (e)=>{
          e.stopPropagation();
          state.shapeMenuOpen = !state.shapeMenuOpen;
          if(state.shapeMenuOpen) state.markerMenuOpen = false;
          renderRibbon();
        });
        menu.appendChild(mainBtn);
        menu.appendChild(toggle);
        items.appendChild(menu);
      } else if(grp.kind==='markerMenu'){
        const ids = grp.tools || MARKER_MENU_TOOL_IDS;
        const menu = document.createElement('div');
        menu.className = 'ribbon-marker-menu ribbon-shape-menu';
        const pinnedId = markerMenuActiveToolId();
        const pinned = TOOL_BY_ID[pinnedId] || TOOL_BY_ID.marker;
        const mainBtn = makeRibbonToolBtn(pinned);
        mainBtn.classList.add('ribbon-shape-menu-main');
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'ribbon-shape-menu-toggle'+(state.markerMenuOpen?' open':'');
        toggle.title = 'Marker tools';
        toggle.setAttribute('aria-expanded', state.markerMenuOpen?'true':'false');
        toggle.innerHTML = '▾';
        toggle.addEventListener('click', (e)=>{
          e.stopPropagation();
          state.markerMenuOpen = !state.markerMenuOpen;
          if(state.markerMenuOpen) state.shapeMenuOpen = false;
          renderRibbon();
        });
        menu.appendChild(mainBtn);
        menu.appendChild(toggle);
        items.appendChild(menu);
      } else if(grp.kind==='exportMenu'){
        const actIds = grp.acts || PRODUCTION_EXPORT_MENU_ACTS;
        const menu = document.createElement('div');
        menu.className = 'ribbon-export-menu ribbon-shape-menu';
        const pinnedAct = actIds.includes(state.exportMenuPinnedAct) ? state.exportMenuPinnedAct : actIds[0];
        state.exportMenuPinnedAct = pinnedAct;
        const mainBtn = makeRibbonActBtn(pinnedAct);
        if(mainBtn){
          mainBtn.classList.add('ribbon-shape-menu-main');
          mainBtn.addEventListener('click', (e)=>{
            e.stopPropagation();
            if(MENU_ACTIONS[pinnedAct]) MENU_ACTIONS[pinnedAct]();
          });
          const toggle = document.createElement('button');
          toggle.type = 'button';
          toggle.className = 'ribbon-shape-menu-toggle'+(state.exportMenuOpen?' open':'');
          toggle.title = 'Export / output options';
          toggle.setAttribute('aria-expanded', state.exportMenuOpen?'true':'false');
          toggle.innerHTML = '▾';
          toggle.addEventListener('click', (e)=>{
            e.stopPropagation();
            state.exportMenuOpen = !state.exportMenuOpen;
            if(state.exportMenuOpen){
              state.shapeMenuOpen = false;
              state.markerMenuOpen = false;
            }
            renderRibbon();
          });
          menu.appendChild(mainBtn);
          menu.appendChild(toggle);
          items.appendChild(menu);
        }
      } else if(grp.rows){
        const rowsEl = document.createElement('div');
        rowsEl.className = 'ribbon-group-rows';
        grp.rows.forEach(rowIds=>{
          const row = document.createElement('div');
          row.className = 'ribbon-group-row';
          rowIds.forEach(id=> appendRibbonItem(row, id));
          rowsEl.appendChild(row);
        });
        items.appendChild(rowsEl);
      } else {
        if(grp.tools) grp.tools.forEach(id=> appendRibbonItem(items, id));
        if(grp.acts) grp.acts.forEach(act=>{ const b=makeRibbonActBtn(act); if(b) items.appendChild(b); });
      }
      const lab = document.createElement('div');
      lab.className = 'ribbon-group-label';
      lab.textContent = grp.label;
      const dragItems = ribbonGroupDraggableItems(grp);
      if(dragItems.length){
        gEl.dataset.ribbonGroupLabel = grp.label;
        gEl._sideGroupItems = dragItems;
        lab.classList.add('is-draggable');
        lab.title = 'Drag "'+grp.label+'" to side menu';
      }
      gEl.appendChild(items);
      gEl.appendChild(lab);
      tb.appendChild(gEl);
    });
    document.querySelectorAll('#ribbonTabs .ribbon-tab').forEach(tab=>{
      tab.classList.toggle('active', tab.dataset.ribbon===ribbonTab);
    });
    if(state.shapeMenuOpen) requestAnimationFrame(()=> mountShapeMenuPortal(SHAPE_MENU_TOOL_IDS));
    else teardownRibbonMenuPortal('ribbonShapeMenuPortal');
    if(state.markerMenuOpen) requestAnimationFrame(()=> mountMarkerMenuPortal(MARKER_MENU_TOOL_IDS));
    else teardownRibbonMenuPortal('ribbonMarkerMenuPortal');
    const exportActs = ribbonTab==='file' ? FILE_EXPORT_MENU_ACTS : PRODUCTION_EXPORT_MENU_ACTS;
    if(state.exportMenuOpen) requestAnimationFrame(()=> mountExportMenuPortal(exportActs));
    else teardownRibbonMenuPortal('ribbonExportMenuPortal');
    const dropdownOpen = state.shapeMenuOpen || state.markerMenuOpen || state.exportMenuOpen;
    document.getElementById('ribbonPanel')?.classList.toggle('shape-menu-open', dropdownOpen);
    document.getElementById('ribbon')?.classList.toggle('shape-menu-open', dropdownOpen);
    const ribbonPanelEl = document.getElementById('ribbonPanel');
    ribbonPanelEl?.classList.toggle('ribbon-panel--modify', ribbonTab==='modify');
    ribbonPanelEl?.classList.toggle('ribbon-panel--view', ribbonTab==='view');
    ribbonPanelEl?.classList.toggle('ribbon-panel--compact', ribbonTab!=='modify');
    applyViewDisplay();
  }
  const SIDE_TOOL_STORE_KEY = 'wcs_side_toolbar_groups_v1';
  const DEFAULT_SIDE_TOOL_GROUPS = [
    {label:'Navigate', ids:['select','pan','guide']},
    {label:'Draw', ids:['rectangle','line','curve','arc']},
    {label:'Modify', ids:['rotate','flipHorizontal','flipVertical','offset','mirror','delete']},
    {label:'Apparel', ids:['seam','notch','dart','button','fillet']},
    {label:'Path', ids:['slash','foldunfold']},
    {label:'Tools', ids:['measure','trace','trace2']},
  ];
  function normalizeSideItem(entry){
    if(!entry) return null;
    if(typeof entry === 'string'){
      if(TOOL_BY_ID[entry]) return {kind:'tool', id:entry};
      if(RIBBON_ACTS[entry]) return {kind:'act', id:entry};
      return null;
    }
    const kind = entry.kind==='act' ? 'act' : 'tool';
    const id = String(entry.id || '');
    if(kind==='tool' && TOOL_BY_ID[id]) return {kind:'tool', id};
    if(kind==='act' && RIBBON_ACTS[id]) return {kind:'act', id};
    return null;
  }
  function defaultSideGroupsClone(){
    return DEFAULT_SIDE_TOOL_GROUPS.map(g=>({
      label: g.label,
      items: g.ids.map(normalizeSideItem).filter(Boolean)
    }));
  }
  function loadSideToolGroups(){
    try{
      const raw = localStorage.getItem(SIDE_TOOL_STORE_KEY);
      if(raw){
        const parsed = JSON.parse(raw);
        if(Array.isArray(parsed)){
          const cleaned = parsed.map(g=>({
            label: String((g && g.label) || 'Tools').slice(0, 28),
            items: Array.isArray(g && g.items) ? g.items.map(normalizeSideItem).filter(Boolean) : []
          })).filter(g=>g.items.length>0 || parsed.length===0);
          if(cleaned.length) return cleaned;
        }
      }
    }catch(_e){}
    return defaultSideGroupsClone();
  }
  let sideToolGroups = loadSideToolGroups();
  let sideLastDroppedKey = '';
  function saveSideToolGroups(){
    try{ localStorage.setItem(SIDE_TOOL_STORE_KEY, JSON.stringify(sideToolGroups)); }catch(_e){}
  }
  function resetSideToolGroups(){
    sideToolGroups = defaultSideGroupsClone();
    try{ localStorage.removeItem(SIDE_TOOL_STORE_KEY); }catch(_e){}
    renderSideToolbar();
  }
  function ribbonGroupDraggableItems(grp){
    if(!grp) return [];
    const out = [];
    const add = (id, forcedKind)=>{
      const kind = forcedKind || (TOOL_BY_ID[id] ? 'tool' : (RIBBON_ACTS[id] ? 'act' : null));
      if(!kind) return;
      if((kind==='tool' && ribbonToolComingSoon(id)) || (kind==='act' && ribbonActComingSoon(id))) return;
      if(out.some(it=>it.kind===kind && it.id===id)) return;
      out.push({kind, id});
    };
    if(grp.kind === 'shapeMenu') (grp.tools || SHAPE_MENU_TOOL_IDS).forEach(id=> add(id, 'tool'));
    else if(grp.kind === 'markerMenu') (grp.tools || MARKER_MENU_TOOL_IDS).forEach(id=> add(id, 'tool'));
    else if(grp.kind === 'exportMenu') (grp.acts || (ribbonTab==='file' ? FILE_EXPORT_MENU_ACTS : PRODUCTION_EXPORT_MENU_ACTS)).forEach(id=> add(id, 'act'));
    else if(grp.kind === 'viewZoom') ['zoomIn','zoomOut','zoomFit','zoomWindow','zoom100','zoomPrev','zoomNext'].forEach(id=> add(id, 'act'));
    else if(grp.rows) grp.rows.forEach(row=> row.forEach(id=> add(id)));
    else {
      (grp.tools || []).forEach(id=> add(id, 'tool'));
      (grp.acts || []).forEach(id=> add(id, 'act'));
    }
    return out;
  }
  function sideToolbarIsDefault(){
    const def = defaultSideGroupsClone();
    if(sideToolGroups.length !== def.length) return false;
    for(let i=0; i<def.length; i++){
      if(sideToolGroups[i].label !== def[i].label) return false;
      const curItems = sideToolGroups[i].items;
      const defItems = def[i].items;
      if(curItems.length !== defItems.length) return false;
      for(let j=0; j<curItems.length; j++){
        if(curItems[j].kind !== defItems[j].kind || curItems[j].id !== defItems[j].id) return false;
      }
    }
    return true;
  }
  function renderSideToolbar(){
    const grid = document.getElementById('sideToolbarGrid');
    if(!grid) return;
    grid.innerHTML = '';
    if(!sideToolGroups.length){
      const empty = document.createElement('div');
      empty.className = 'side-tool-empty';
      empty.textContent = 'Drag tools or groups here from the top menu';
      grid.appendChild(empty);
    }
    sideToolGroups.forEach((grp, gi)=>{
      const lab = document.createElement('div');
      lab.className = 'side-tool-section-label';
      lab.dataset.sideGroupIdx = String(gi);
      lab.title = 'Drag to reorder section';
      const txt = document.createElement('span');
      txt.className = 'side-tool-section-txt';
      txt.textContent = grp.label;
      const rmSec = document.createElement('button');
      rmSec.type = 'button';
      rmSec.className = 'side-sec-rm';
      rmSec.title = 'Remove section "'+grp.label+'"';
      rmSec.setAttribute('aria-label', 'Remove section '+grp.label);
      rmSec.textContent = '×';
      rmSec.addEventListener('click', (e)=>{
        e.stopPropagation();
        sideToolGroups.splice(gi, 1);
        saveSideToolGroups();
        renderSideToolbar();
      });
      lab.append(txt, rmSec);
      grid.appendChild(lab);
      grp.items.forEach((item, ii)=>{
        const isTool = item.kind === 'tool';
        const def = isTool ? TOOL_BY_ID[item.id] : RIBBON_ACTS[item.id];
        if(!def) return;
        const b = document.createElement('button');
        b.type = 'button';
        const actActive = !isTool && item.id === 'pan' && state.tool === 'pan';
        const toolActive = isTool && ribbonActiveToolId() === def.id;
        const key = item.kind + ':' + item.id;
        b.className = 'tool-btn' + (toolActive || actActive ? ' active' : '') + (sideLastDroppedKey === key ? ' just-dropped' : '');
        if(isTool) b.dataset.tool = def.id;
        else b.dataset.act = item.id;
        b.dataset.sideGi = String(gi);
        b.dataset.sideIi = String(ii);
        b.dataset.sideKind = item.kind;
        b.dataset.sideId = item.id;
        const iconFile = isTool ? toolIconFile(def) : actIconFile(item.id, def);
        b.innerHTML = uiIconMarkup(iconFile, def.icon) + '<span>' + def.label + '</span>';
        const soon = isTool ? ribbonToolComingSoon(def.id) : ribbonActComingSoon(item.id);
        if(soon){
          b.disabled = true;
          b.classList.add('tool-btn--soon');
          b.title = RIBBON_COMING_SOON_TITLE;
          b.setAttribute('aria-disabled', 'true');
        } else {
          b.title = def.label + ' (drag to reorder)';
          b.onclick = ()=>{
            if(isTool) selectTool(def.id);
            else if(MENU_ACTIONS[item.id]) MENU_ACTIONS[item.id]();
          };
        }
        const rm = document.createElement('span');
        rm.className = 'side-item-rm';
        rm.title = 'Remove from side menu';
        rm.textContent = '×';
        rm.addEventListener('click', (e)=>{
          e.preventDefault();
          e.stopPropagation();
          grp.items.splice(ii, 1);
          if(!grp.items.length) sideToolGroups.splice(gi, 1);
          saveSideToolGroups();
          renderSideToolbar();
        });
        b.appendChild(rm);
        grid.appendChild(b);
      });
    });
    const foot = document.createElement('div');
    foot.className = 'side-toolbar-foot';
    foot.innerHTML = '<span class="side-toolbar-hint">Drag from top menu</span>';
    if(!sideToolbarIsDefault()){
      const resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      resetBtn.className = 'side-toolbar-reset';
      resetBtn.id = 'sideToolbarResetBtn';
      resetBtn.textContent = 'Reset default';
      resetBtn.addEventListener('click', resetSideToolGroups);
      foot.appendChild(resetBtn);
    }
    grid.appendChild(foot);
    if(sideLastDroppedKey){
      setTimeout(()=>{ sideLastDroppedKey = ''; }, 450);
    }
  }
  function renderToolbar(){ renderRibbon(); renderSideToolbar(); }

  function renderChrome(){
    applyWorkspaceScreen();
    if(workspaceScreen==='hub'){
      try { renderHomeHub(); } catch(err) { console.error('renderHomeHub failed', err); }
    }
    try { renderRibbon(); } catch(err) { console.error('renderRibbon failed', err); }
    try { renderSideToolbar(); } catch(err) { console.error('renderSideToolbar failed', err); }
    try { renderPanel(); } catch(err) { console.error('renderPanel failed', err); }
    try { updateStatus(); } catch(err) { console.error('updateStatus failed', err); }
    document.querySelectorAll('.right-panel-tabs .rpanel-tab').forEach(t=>{
      t.classList.toggle('active', t.dataset.rpanel===rightPanelTab);
    });
    const clearBgBtnEl = document.getElementById('clearBgBtn');
    if(clearBgBtnEl) clearBgBtnEl.style.display = state.traceImage ? '' : 'none';
    const snapRibbon = document.getElementById('snapToggleBtn');
    if(snapRibbon) snapRibbon.classList.toggle('active', state.snapEnabled);
  }
  // ---------- draw tool helpers ----------
  const DRAW_CONNECT_PX = ()=> cmToPxAbs(1.5);
  const POLYLINE_RUBBER_KINDS = new Set(['line','openLine','closedPiece','polygon']);

  function freshDrawBuffer(curveMode){
    return {points:[], segCurve:[], curveMode:!!curveMode, attaches:[], joinToPiece:false,
      previewPos:null, poly:{pinLength:false, pinAngle:false, lengthCm:0, angleDeg:0, angleSnap:'off'}};
  }
  function drawUsesPolylinePreview(){
    if(state.tool!=='draw' || !state.draw || state.draw.curveMode) return false;
    return POLYLINE_RUBBER_KINDS.has(state.drawRibbonKind || 'line');
  }
  function angleSnapCanvasDeg(deg, mode){
    if(mode==='off') return deg;
    const step = mode==='15' ? 15 : mode==='45' ? 45 : 90;
    return Math.round(deg/step)*step;
  }
  function computePolylinePreview(from, raw, poly){
    const dx = raw.x - from.x, dy = raw.y - from.y;
    let lenPx = Math.hypot(dx, dy);
    let angleDeg = lenPx > 0.001 ? unitVectorToAngleDeg(dx, dy) : poly.angleDeg;
    if(poly.pinAngle) angleDeg = poly.angleDeg;
    else angleDeg = angleSnapCanvasDeg(angleDeg, poly.angleSnap);
    const rad = angleDeg * Math.PI / 180;
    const ux = Math.cos(rad), uy = -Math.sin(rad);
    if(poly.pinLength) lenPx = cmToPx(poly.lengthCm);
    else lenPx = Math.max(1, Math.abs(dx*ux + dy*uy));
    const pt = pointAtAngle(from, lenPx, angleDeg);
    const angleNorm = ((angleDeg % 360) + 360) % 360;
    return {x:pt.x, y:pt.y, lengthCm:+pxToCm(lenPx).toFixed(1), angleDeg:+angleNorm.toFixed(1)};
  }
  function snapDrawMovePoint(pos){
    const near = findNearestVertexWithin(pos, DRAW_CONNECT_PX());
    if(near){
      const s = shapeById(near.shapeId);
      if(s && s.points[near.index]) return {x:s.points[near.index].x, y:s.points[near.index].y};
    }
    let pt = {x:pos.x, y:pos.y};
    if(state.snapEnabled) pt = snapToGrid(pt);
    if(state.guides.length) pt = snapToGuides(pt);
    return pt;
  }
  function polylinePathLengthCm(points, previewPos){
    let px = 0;
    for(let i=1;i<points.length;i++) px += dist(points[i-1], points[i]);
    if(previewPos && points.length) px += dist(points[points.length-1], previewPos);
    return +pxToCm(px).toFixed(1);
  }
  function undoLastDrawPoint(){
    if(!state.draw || !state.draw.points.length) return;
    state.draw.points.pop();
    if(state.draw.segCurve.length) state.draw.segCurve.pop();
    if(state.draw.attaches && state.draw.attaches.length) state.draw.attaches.pop();
    state.draw.previewPos = null;
  }
  function updatePolylinePreviewFromMouse(pos){
    if(!drawUsesPolylinePreview() || !state.draw.points.length) return false;
    const last = state.draw.points[state.draw.points.length-1];
    const prev = computePolylinePreview(last, snapDrawMovePoint(pos), state.draw.poly);
    state.draw.previewPos = {x:prev.x, y:prev.y};
    state.draw.poly.lengthCm = prev.lengthCm;
    state.draw.poly.angleDeg = prev.angleDeg;
    return true;
  }

  function shapesShareConnection(shapeA, shapeB){
    if(!shapeA || !shapeB || shapeA.id === shapeB.id) return false;
    // Trace 2 / open lines / rectangles-on-canvas move and select alone.
    if(shapeA.independentSelect || shapeB.independentSelect) return false;
    if(!shapeA.closed || !shapeB.closed) return false;
    const tol = DRAW_CONNECT_PX();
    const testPointOnShape = (pt, host)=>{
      for(let i=0;i<host.points.length;i++){
        if(dist(pt, host.points[i]) <= tol) return true;
      }
      const sc = segCount(host);
      for(let i=0;i<sc;i++){
        if(findNearestPointOnEdge(host, i, pt).dist <= tol) return true;
      }
      return false;
    };
    for(const pa of shapeA.points){
      if(testPointOnShape(pa, shapeB)) return true;
    }
    for(const pb of shapeB.points){
      if(testPointOnShape(pb, shapeA)) return true;
    }
    return false;
  }

  function connectedShapeCluster(seedId){
    const seed = shapeById(seedId);
    if(!seed) return [seedId];
    const ids = new Set([seedId]);
    let changed = true;
    while(changed){
      changed = false;
      state.shapes.forEach(s=>{
        if(ids.has(s.id)) return;
        for(const id of ids){
          const other = shapeById(id);
          if(other && shapesShareConnection(other, s)){
            ids.add(s.id);
            changed = true;
            break;
          }
        }
      });
    }
    return [...ids];
  }

  function applyShapeSelection(shapeId, clearEdge){
    const shape = shapeById(shapeId);
    state.selectMultiVertices = [];
    clearSelectMultiMarkers();
    if(shape && shape.independentSelect){
      state.selectedShapeId = shapeId;
      state.selectedPointIndex = null;
      if(clearEdge !== false) state.selectedEdge = null;
      state.selectedCutline = null;
      state.selectedCutlineSeg = null;
      state.multiSelect = [];
      clearGradeSubSelections();
      return;
    }
    const cluster = connectedShapeCluster(shapeId);
    state.selectedShapeId = shapeId;
    state.selectedPointIndex = null;
    if(clearEdge !== false) state.selectedEdge = null;
    state.selectedCutline = null;
    state.selectedCutlineSeg = null;
    state.multiSelect = cluster.length > 1 ? cluster : [];
    clearGradeSubSelections();
  }

  function beginMultiShapeDrag(pos, ids){
    const snaps = {};
    ids.forEach(id=>{
      const s = shapeById(id);
      if(!s) return;
      snaps[id] = {points: s.points.map(p=>({...p})),
        grainline: s.grainline ? {a:{...s.grainline.a}, b:{...s.grainline.b}} : null,
        controls: s.segControl.map(c=> c ? (Array.isArray(c) ? [{...c[0]},{...c[1]}] : {...c}) : null),
        cutlines: (s.internalLines||[]).map(l=>l.points.map(p=>({...p}))),
        cutlineControls: (s.internalLines||[]).map(l=>(l.segControl||[]).map(c=> c ? (Array.isArray(c) ? [{...c[0]},{...c[1]}] : {...c}) : null)),
        buttonPoints: (s.buttonPoints||[]).map(bp=>({x:bp.x,y:bp.y})),
        fullPatternSource: cloneFullPatternDragSnapshot(s.fullPatternSource)};
    });
    state.drag = {type:'multishape', startMouse:pos, snaps};
  }

  function resolveDrawPointAttachment(pos, target){
    if(target && target.getAttribute){
      const ptShape = target.getAttribute('data-shape-point');
      if(ptShape!==null && target.hasAttribute('data-point-index')){
        return {kind:'vertex', shapeId:+ptShape, index:+target.getAttribute('data-point-index')};
      }
      const edgeShape = target.getAttribute('data-shape-edge');
      if(edgeShape!==null && target.hasAttribute('data-edge-index')){
        const s = shapeById(+edgeShape);
        const edgeIdx = +target.getAttribute('data-edge-index');
        if(s){
          const pick = findNearestPointOnEdge(s, edgeIdx, pos);
          if(pick.dist <= cmToPx(1.5)){
            const p = edgePointAndNormal(s, edgeIdx, pick.t).point;
            return {kind:'edge', shapeId:s.id, edgeIndex:edgeIdx, t:pick.t, point:{x:p.x,y:p.y}};
          }
        }
      }
    }
    const near = findNearestVertexWithin(pos, DRAW_CONNECT_PX());
    if(near) return {kind:'vertex', shapeId:near.shapeId, index:near.index};
    let bestEdge = null;
    state.shapes.forEach(s=>{
      const pick = pickEdgeForNotchTool(s, pos);
      if(pick && (!bestEdge || pick.dist < bestEdge.dist)) bestEdge = {shapeId:s.id, edgeIndex:pick.edgeIndex, t:pick.t, dist:pick.dist, point: edgePointAndNormal(s, pick.edgeIndex, pick.t).point};
    });
    if(bestEdge) return {kind:'edge', shapeId:bestEdge.shapeId, edgeIndex:bestEdge.edgeIndex, t:bestEdge.t, point:{x:bestEdge.point.x,y:bestEdge.point.y}};
    return null;
  }

  /** Snap draw clicks to buttons and piece corners without joining into the host piece. */
  function snapDrawClickPoint(pos, target){
    if(target && target.getAttribute){
      const btnShape = target.getAttribute('data-button-point');
      if(btnShape!==null && target.hasAttribute('data-button-index')){
        const s = shapeById(+btnShape);
        const bi = +target.getAttribute('data-button-index');
        const bp = s && s.buttonPoints && s.buttonPoints[bi];
        if(bp) return {x:bp.x, y:bp.y};
      }
      const ptShape = target.getAttribute('data-shape-point');
      if(ptShape!==null && target.hasAttribute('data-point-index')){
        const s = shapeById(+ptShape);
        const idx = +target.getAttribute('data-point-index');
        if(s && s.points[idx]) return {x:s.points[idx].x, y:s.points[idx].y};
      }
    }
    const near = findNearestCutlineSnapWithin(pos, DRAW_CONNECT_PX(), null);
    if(near) return {x:near.point.x, y:near.point.y};
    let pt = {x:pos.x, y:pos.y};
    if(state.guides.length) pt = snapToGuides(pt);
    return pt;
  }

  function vertexAttachmentAtPos(pos, onlyShapeId){
    const near = findNearestVertexWithin(pos, DRAW_CONNECT_PX());
    if(!near) return null;
    if(onlyShapeId && near.shapeId !== onlyShapeId) return null;
    return {kind:'vertex', shapeId:near.shapeId, index:near.index};
  }

  function splitShapeEdgeAtAttachment(shape, attach){
    if(!attach || attach.kind!=='edge') return null;
    const edgeIdx = attach.edgeIndex;
    const [a,b] = edgeEndpoints(shape, edgeIdx);
    const atEndA = dist(attach.point, a) <= DRAW_CONNECT_PX();
    const atEndB = dist(attach.point, b) <= DRAW_CONNECT_PX();
    if(atEndA) return {kind:'vertex', shapeId:shape.id, index: edgeIdx};
    if(atEndB) return {kind:'vertex', shapeId:shape.id, index: shape.closed ? (edgeIdx+1)%shape.points.length : edgeIdx+1};
    if(shape.segCurve[edgeIdx]){
      const ctrl = edgeBezierControl(shape, edgeIdx) || straightQuadraticControl(a,b);
      const split = deCasteljauSplit(a, ctrl, b, attach.t);
      insertPointAfter(shape, edgeIdx, split.point, split);
      return {kind:'vertex', shapeId:shape.id, index: edgeIdx+1};
    }
    insertPointAfter(shape, edgeIdx, {x:attach.point.x, y:attach.point.y}, null);
    return {kind:'vertex', shapeId:shape.id, index: edgeIdx+1};
  }

  /** When i1 is the next vertex after i0 along the piece outline. */
  function edgeIndexIfVerticesAdjacent(shape, i0, i1){
    const n = shape.points.length;
    const next = shape.closed ? (i0+1)%n : i0+1;
    if(next === i1) return i0;
    const prev = shape.closed ? (i0-1+n)%n : i0-1;
    if(prev === i1) return i1;
    return null;
  }

  function distributeEdgeSampleTs(shape, edgeIdx, pointCount){
    const n = Math.max(1, Math.floor(pointCount));
    const ts = [];
    if(shape && shape.segCurve && shape.segCurve[edgeIdx]){
      const [ea, eb] = edgeEndpoints(shape, edgeIdx);
      const ctrl = edgeBezierControl(shape, edgeIdx) || straightQuadraticControl(ea, eb);
      const SAMPLES = 96;
      const pts = [ea];
      const cum = [0];
      for(let i=1;i<=SAMPLES;i++){
        const p = bezierPoint(ea, eb, ctrl, i/SAMPLES);
        pts.push(p);
        cum.push(cum[i-1] + dist(pts[i-1], p));
      }
      const total = cum[SAMPLES];
      if(total > 1e-6){
        for(let k=1;k<=n;k++){
          const target = total * (k / (n + 1));
          let t = k / (n + 1);
          for(let i=1;i<=SAMPLES;i++){
            if(cum[i] >= target){
              const span = cum[i] - cum[i-1];
              const f = span > 1e-9 ? (target - cum[i-1]) / span : 0;
              t = ((i - 1) + f) / SAMPLES;
              break;
            }
          }
          ts.push(Math.max(1e-4, Math.min(1 - 1e-4, t)));
        }
        return ts;
      }
    }
    for(let k=1;k<=n;k++) ts.push(k / (n + 1));
    return ts;
  }

  function insertSplitPointsOnEdge(shape, edgeIdx, ts){
    if(!shape || !ts || !ts.length) return 0;
    const sorted = ts.slice().sort((a,b)=>a-b);
    let endT = 1;
    let count = 0;
    for(let k=sorted.length-1; k>=0; k--){
      const globalT = sorted[k];
      const u = Math.max(1e-4, Math.min(1 - 1e-4, globalT / endT));
      const [ea, eb] = edgeEndpoints(shape, edgeIdx);
      if(shape.segCurve[edgeIdx]){
        const ctrl = edgeBezierControl(shape, edgeIdx) || straightQuadraticControl(ea, eb);
        const split = deCasteljauSplit(ea, ctrl, eb, u);
        insertPointAfter(shape, edgeIdx, split.point, split);
      } else {
        insertPointAfter(shape, edgeIdx, lerpPt(ea, eb, u), null);
      }
      endT = globalT;
      count++;
    }
    return count;
  }

  /** Insert `pointCount` new vertices evenly between two existing corners (ends are not counted). */
  function applyDistributePointsAlongLine(shape, i0, i1, pointCount){
    if(!shape || shape.mirrorOf) return 0;
    const n = Math.max(1, Math.floor(pointCount));
    const A = shape.points[i0], B = shape.points[i1];
    if(!A || !B || i0 === i1) return 0;
    const edgeIdx = edgeIndexIfVerticesAdjacent(shape, i0, i1);
    const spanPx = dist(A, B);
    const tol = Math.max(cmToPx(1.25), spanPx * 0.08);
    if(edgeIdx !== null){
      const ts = distributeEdgeSampleTs(shape, edgeIdx, n);
      return insertSplitPointsOnEdge(shape, edgeIdx, ts);
    }
    for(let k=1;k<=n;k++){
      const t = k/(n+1);
      const pt = lerpPt(A, B, t);
      const sc = segCount(shape);
      let best = null;
      for(let ei=0;ei<sc;ei++){
        const pick = findNearestPointOnEdge(shape, ei, pt);
        if(pick.dist <= tol && (!best || pick.dist < best.dist)){
          const p = edgePointAndNormal(shape, ei, pick.t).point;
          best = {edgeIdx:ei, t:pick.t, point:{x:p.x,y:p.y}, orderT:t};
        }
      }
      if(best) inserts.push(best);
    }
    inserts.sort((a,b)=> a.edgeIdx!==b.edgeIdx ? b.edgeIdx-a.edgeIdx : b.t-a.t);
    for(const ins of inserts){
      splitShapeEdgeAtAttachment(shape, {kind:'edge', shapeId:shape.id, edgeIndex:ins.edgeIdx, t:ins.t, point:ins.point});
    }
    return inserts.length;
  }

  function materializeVertexAttachment(attach, pos){
    if(attach && attach.kind==='vertex') return attach;
    if(attach && attach.kind==='edge'){
      const shape = shapeById(attach.shapeId);
      if(shape) return splitShapeEdgeAtAttachment(shape, attach);
    }
    const v = vertexAttachmentAtPos(pos);
    if(v) return v;
    let best = null;
    state.shapes.forEach(s=>{
      const pick = pickEdgeForNotchTool(s, pos);
      if(pick && pick.dist <= DRAW_CONNECT_PX()){
        if(!best || pick.dist < best.dist){
          const p = edgePointAndNormal(s, pick.edgeIndex, pick.t).point;
          best = {kind:'edge', shapeId:s.id, edgeIndex:pick.edgeIndex, t:pick.t, point:{x:p.x,y:p.y}, dist:pick.dist};
        }
      }
    });
    if(best){
      const shape = shapeById(best.shapeId);
      if(shape) return splitShapeEdgeAtAttachment(shape, best);
    }
    return null;
  }

  function drawEndpointHost(points, attaches, index){
    const pos = points[index];
    const attach = attaches && attaches[index];
    return materializeVertexAttachment(attach, pos);
  }

  function insertDrawPointAfter(shape, index, newPt, isCurve){
    const ga = shape.pointGrades[index];
    const newGrade = ga ? ga.map(g=>({...g})) : emptyPointGrade();
    shape.points.splice(index+1, 0, {x:newPt.x, y:newPt.y});
    shape.segCurve.splice(index+1, 0, false);
    shape.segControl.splice(index+1, 0, null);
    shape.edgeSeam.splice(index+1, 0, null);
    shape.pointGrades.splice(index+1, 0, newGrade);
    if(shape.cornerStyles) shape.cornerStyles.splice(index+1, 0, 'miter');
    shape.segCurve[index] = !!isCurve;
    shape.segControl[index] = isCurve ? null : null;
  }

  function indicesBetween(shape, startIdx, endIdx, forward){
    const n = shape.points.length;
    const out = [];
    if(forward){
      let k = (startIdx+1)%n;
      while(k !== endIdx){ out.push(k); k = (k+1)%n; }
    } else {
      let k = (startIdx-1+n)%n;
      while(k !== endIdx){ out.push(k); k = (k-1+n)%n; }
    }
    return out;
  }

  function spliceDrawAcrossShape(shape, startIdx, endIdx, points, segCurve){
    if(!shape.closed || startIdx === endIdx) return false;
    const n = shape.points.length;
    const fwd = indicesBetween(shape, startIdx, endIdx, true);
    const bwd = indicesBetween(shape, startIdx, endIdx, false);
    const removeList = (fwd.length <= bwd.length ? fwd : bwd).slice().sort((a,b)=>b-a);
    const startRef = shape.points[startIdx];
    const endRef = shape.points[endIdx];
    removeList.forEach(idx=> deletePointAt(shape, idx));
    const newStartIdx = shape.points.indexOf(startRef);
    const newEndIdx = shape.points.indexOf(endRef);
    if(newStartIdx === -1 || newEndIdx === -1) return false;
    const midPts = points.slice(1, points.length-1);
    let insertAt = newStartIdx;
    for(let m=0; m<midPts.length; m++){
      insertDrawPointAfter(shape, insertAt, midPts[m], !!segCurve[m]);
      insertAt++;
    }
    return true;
  }

  function insertDrawLoopAtVertex(shape, startIdx, points, segCurve, close){
    let mid = points.slice(1);
    if(close && mid.length && dist(mid[mid.length-1], points[0]) <= DRAW_CONNECT_PX()) mid = mid.slice(0, -1);
    if(!mid.length) return false;
    let insertAt = startIdx;
    for(let m=0; m<mid.length; m++){
      insertDrawPointAfter(shape, insertAt, mid[m], !!segCurve[m]);
      insertAt++;
    }
    return true;
  }

  function addDrawAsInternalLine(shape, startIdx, points, segCurve){
    const linePts = points.map(p=>({x:p.x,y:p.y}));
    linePts[0] = {x:shape.points[startIdx].x, y:shape.points[startIdx].y};
    const sc = segCurve.slice(0, Math.max(0, linePts.length-1));
    while(sc.length < linePts.length-1) sc.push(false);
    shape.internalLines = shape.internalLines || [];
    shape.internalLines.push({
      points: linePts.map(p=>({x:p.x, y:p.y, pointGrade: emptyPointGrade()})),
      segCurve: sc, segControl: sc.map(()=>null),
    });
    return true;
  }

  function tryMergeDrawIntoExisting(close){
    const points = state.draw.points;
    const segCurve = state.draw.segCurve || [];
    const attaches = state.draw.attaches || [];
    if(points.length < 2) return false;

    let workPts = points;
    let workSeg = segCurve;
    let startV = drawEndpointHost(workPts, attaches, 0);
    let endV = drawEndpointHost(workPts, attaches, workPts.length-1);

    if(!startV && endV){
      workPts = points.slice().reverse();
      workSeg = segCurve.slice().reverse();
      startV = endV;
      endV = drawEndpointHost(points, attaches, 0);
    }
    if(!startV) return false;

    const host = shapeById(startV.shapeId);
    if(!host) return false;

    if(close && dist(workPts[workPts.length-1], workPts[0]) <= DRAW_CONNECT_PX()){
      endV = startV;
    }

    if(endV && endV.shapeId === host.id){
      if(startV.index === endV.index){
        if(insertDrawLoopAtVertex(host, startV.index, workPts, workSeg, close)){
          applyShapeSelection(host.id);
          return true;
        }
      } else if(spliceDrawAcrossShape(host, startV.index, endV.index, workPts, workSeg)){
        applyShapeSelection(host.id);
        return true;
      }
    }

    if(!close && endV && endV.shapeId === host.id && startV.index !== endV.index){
      if(spliceDrawAcrossShape(host, startV.index, endV.index, workPts, workSeg)){
        applyShapeSelection(host.id);
        return true;
      }
    }

    if(!close && (!endV || endV.shapeId !== host.id)){
      if(addDrawAsInternalLine(host, startV.index, workPts, workSeg)){
        applyShapeSelection(host.id);
        return true;
      }
    }

    return false;
  }

  function finishDraw(close){
    if(!state.draw || state.draw.points.length<2){ state.draw=null; return; }
    if(state.draw.joinToPiece && tryMergeDrawIntoExisting(close)){
      state.draw = null;
      return;
    }
    const shape = newShape(state.draw.points, close);
    shape.segCurve = state.draw.segCurve.slice(0, segCount(shape));
    while(shape.segCurve.length < segCount(shape)) shape.segCurve.push(false);
    shape.segControl = shape.segCurve.map(()=>null);
    shape.edgeSeam = shape.segCurve.map(()=>null);
    shape.label = close ? 'Piece '+shape.id : 'Line '+shape.id;
    if(!close) shape.independentSelect = true;
    state.shapes.push(shape);
    state.selectedShapeId = shape.id;
    state.draw = null;
  }
  function ensureOpenLinesIndependent(){
    state.shapes.forEach(s=>{
      if(!s.closed) s.independentSelect = true;
    });
  }
  function finishDrawAndContinueDrawing(close){
    finishDraw(close);
    beginDrawFromRibbon(state.drawRibbonKind || 'line');
    if(svg) svg.style.cursor = 'crosshair';
  }

  // ---------- panel ----------
  function shapeListHTML(){
    if(!state.shapes.length) return '<div class="empty-hint">No pieces yet. Use the Rectangle or Line/Curve tool to create one.</div>';
    return '<div class="shape-list">'+state.shapes.map(s=>{
      const sel = s.id===state.selectedShapeId?' selected':'';
      return '<div class="shape-row'+sel+'" data-pick-shape="'+s.id+'">'+
        '<span class="swatch" style="background:'+s.color+'"></span>'+
        '<span class="name">'+escHtml(s.label)+(s.closed?'':' (open)')+'</span>'+
        '<button class="del" data-del-shape="'+s.id+'">✕</button></div>';
    }).join('')+'</div>';
  }
  function guidePanelHTML(gd){
    const isV = gd.type==='v';
    return panelCardHTML((isV?'Vertical':'Horizontal')+' guide',
      panelKV('Current position', (isV?'X ':'Y ')+pxToCm(gd.pos).toFixed(2)+' '+state.unit, {accent:true})+
      '<div class="field"><label>Move '+(isV?'X':'Y')+' ('+state.unit+')</label>'+
      '<input type="number" step="0.1" id="guidePos" value="0"></div>'+
      '<button class="btn primary" id="applyGuidePos">Apply</button>'+
      '<div class="btn-row"><button class="btn danger" id="deleteGuide">Delete guide</button>'+
      '<button class="btn" id="clearGuideSel">Clear</button></div>',
      {hint:'Moves the guide by that amount from its current position, positive or negative. The field resets to 0 after each apply so you can keep nudging. Points snap to this line automatically when drawn or dragged within a few pixels of it — you can also just drag the line itself on canvas.'});
  }
  function panelInfoIcon(html){
    if(html == null || html === '') return '';
    return '<span class="panel-info-wrap" role="note">'+
      '<button type="button" class="panel-info-btn" aria-label="Instructions" tabindex="0">i</button>'+
      '<div class="panel-info-tip">'+html+'</div></span>';
  }
  function panelKV(k, v, opts){
    opts = opts || {};
    return '<div class="panel-kv"><span class="panel-kv-k">'+k+'</span><span class="panel-kv-v'+(opts.warn?' is-warn':opts.accent?' is-accent':'')+'">'+v+'</span></div>';
  }
  function panelCardHTML(title, body, opts){
    opts = opts || {};
    const badge = opts.badge != null && opts.badge !== '' ? '<span class="panel-head-badge">'+opts.badge+'</span>' : '';
    const hint = opts.hint ? panelInfoIcon(opts.hint) : '';
    const meta = (badge || hint) ? '<span class="panel-head-meta">'+badge+hint+'</span>' : '';
    return '<div class="panel-section'+(opts.cardClass?' '+opts.cardClass:'')+'">'+
      '<div class="panel-section-head panel-section-head--row"><span>'+title+'</span>'+meta+'</div>'+
      '<div class="panel-section-body'+(opts.bodyClass?' '+opts.bodyClass:'')+'">'+body+'</div></div>';
  }
  function piecesCardHTML(title){
    return panelCardHTML(title || 'Pieces', shapeListHTML(), {badge: state.shapes.length});
  }

  let panelInfoTipUid = 0;
  let panelInfoScrollBound = false;
  function hidePanelInfoTipElement(wrap, tip){
    if(!tip) return;
    tip.classList.remove('panel-info-tip--show');
    tip.style.cssText = '';
    if(wrap){
      wrap.classList.remove('panel-info-open');
      if(tip.parentNode === document.body) wrap.appendChild(tip);
    } else if(tip.parentNode === document.body) tip.remove();
  }
  function hideAllPanelInfoTips(){
    document.querySelectorAll('.panel-info-wrap.panel-info-open').forEach(w=>{
      const tip = w.querySelector('.panel-info-tip');
      hidePanelInfoTipElement(w, tip);
    });
    document.querySelectorAll('body > .panel-info-tip.panel-info-tip--show').forEach(tip=>{
      const home = tip.dataset.panelInfoHome ? document.getElementById(tip.dataset.panelInfoHome) : null;
      hidePanelInfoTipElement(home, tip);
    });
  }
  function cleanupOrphanPanelInfoTips(){
    document.querySelectorAll('body > .panel-info-tip').forEach(t=>t.remove());
    hideAllPanelInfoTips();
  }
  function showPanelInfoTip(wrap, btn, tip){
    hideAllPanelInfoTips();
    if(!wrap.id) wrap.id = 'panel-info-wrap-'+(++panelInfoTipUid);
    tip.dataset.panelInfoHome = wrap.id;
    document.body.appendChild(tip);
    wrap.classList.add('panel-info-open');
    tip.classList.add('panel-info-tip--show');
    positionPanelInfoTip(btn, tip);
  }
  function positionPanelInfoTip(btn, tip){
    const panel = document.getElementById('panelBody');
    const pr = panel ? panel.getBoundingClientRect() : btn.getBoundingClientRect();
    const br = btn.getBoundingClientRect();
    const pad = 10;
    const w = Math.max(200, Math.floor(pr.width - pad * 2));
    tip.style.position = 'fixed';
    tip.style.zIndex = '10050';
    tip.style.boxSizing = 'border-box';
    tip.style.width = w + 'px';
    tip.style.maxWidth = w + 'px';
    tip.style.left = Math.max(8, pr.left + pad) + 'px';
    tip.style.top = (br.bottom + 8) + 'px';
    tip.style.right = 'auto';
    const tr = tip.getBoundingClientRect();
    if(tr.bottom > window.innerHeight - 12){
      tip.style.top = Math.max(8, br.top - tr.height - 8) + 'px';
    }
  }
  function wirePanelInfoTooltips(panel){
    if(!panel) return;
    if(!panelInfoScrollBound){
      panelInfoScrollBound = true;
      panel.addEventListener('scroll', ()=>hideAllPanelInfoTips(), {passive:true});
    }
    panel.querySelectorAll('.panel-info-wrap').forEach(wrap=>{
      if(wrap.dataset.infoTipWired === '1') return;
      wrap.dataset.infoTipWired = '1';
      const btn = wrap.querySelector('.panel-info-btn');
      let tip = wrap.querySelector('.panel-info-tip');
      if(!btn || !tip) return;
      let hideTimer = null;
      const cancelHide = ()=>{ if(hideTimer){ clearTimeout(hideTimer); hideTimer = null; } };
      const scheduleHide = ()=>{
        cancelHide();
        hideTimer = setTimeout(()=>hidePanelInfoTipElement(wrap, tip), 280);
      };
      const show = ()=>{
        cancelHide();
        if(!wrap.contains(tip) && tip.parentNode !== document.body) tip = wrap.querySelector('.panel-info-tip');
        if(!tip) return;
        showPanelInfoTip(wrap, btn, tip);
      };
      btn.addEventListener('mouseenter', show);
      btn.addEventListener('mouseleave', scheduleHide);
      btn.addEventListener('focus', show);
      btn.addEventListener('blur', scheduleHide);
      tip.addEventListener('mouseenter', cancelHide);
      tip.addEventListener('mouseleave', scheduleHide);
    });
  }
  const gradeSecOpen = { sizeRange: null, layoutYield: false, pieces: false };

  function renderPanel(){
    const panel = document.getElementById('panelBody');
    if(!panel) return;
    cleanupOrphanPanelInfoTips();
    let html = '';
    const shape = state.selectedShapeId ? shapeById(state.selectedShapeId) : null;
    if(rightPanelTab === 'pieces'){
      html = piecesCardHTML('Piece list');
      panel.innerHTML = '<div class="panel-properties-body">'+html+'</div>';
      bindPanelEvents();
      return;
    }
    if(rightPanelTab === 'grading' && state.tool !== 'grade' && state.tool !== 'measure' && state.tool !== 'transform' && state.tool !== 'align'){
      html = panelCardHTML('Grading',
        '<div class="empty-hint">Switch to the Grade tool to edit per-size steps on any corner, edge, notch, or button.</div>'+
        '<button class="btn primary" type="button" id="goGradeTool">Open Grade tool</button>',
        {hint:'The <b>Grading</b> tab works with the <b>Grade</b> tool. Click below, then click a corner or edge on the piece.'}) +
        piecesCardHTML();
      panel.innerHTML = '<div class="panel-properties-body">'+html+'</div>';
      bindPanelEvents();
      const goBtn = document.getElementById('goGradeTool');
      if(goBtn) goBtn.addEventListener('click', ()=>{ ribbonTab = 'production'; rightPanelTab = 'grading'; selectTool('grade'); });
      return;
    }
    if(state.tool === 'move'){
      let moveBody = '';
      if(shape && state.selectedPointIndex !== null){
        const pt = shape.points[state.selectedPointIndex];
        moveBody += panelKV('Piece', shape.label+' · pt '+(state.selectedPointIndex+1), {accent:true})+
          panelKV('Position', 'X '+pxToCm(pt.x).toFixed(2)+' · Y '+pxToCm(pt.y).toFixed(2)+' '+state.unit);
      } else if(shape){
        moveBody += panelKV('Piece', shape.label, {accent:true});
      } else {
        moveBody += '<div class="empty-hint">Click a piece, then Ctrl+drag a corner or drag inside the piece to move it.</div>';
      }
      html += panelCardHTML('Move piece', moveBody, {
        hint:'Hold <b>Ctrl</b> and drag from a corner to move the <b>whole piece</b>. When that corner gets within ~1.5 '+state.unit+' of another corner, it <b>snaps and stays stuck</b> until you Ctrl+drag again. Without Ctrl, drag one corner only (stuck corners won’t drag until you move with Ctrl). Drag inside the piece to move the whole piece.'
      }) + piecesCardHTML();
      panel.innerHTML = '<div class="panel-properties-head"><span class="panel-properties-label">Properties</span><span class="panel-properties-tool">'+(TOOL_BY_ID.move && TOOL_BY_ID.move.label || 'Move')+'</span></div><div class="panel-properties-body">'+html+'</div>';
      bindPanelEvents();
      return;
    }
    if(state.tool === 'select'){
      html += '<div class="panel-properties-head"><span class="panel-properties-label">Properties</span><span class="panel-properties-tool">Select &amp; Move</span></div>';
      if(state.multiSelect.length > 1){
        html += panelCardHTML(state.multiSelect.length+' pieces selected',
          '<div class="btn-row"><button class="btn danger" id="deleteMulti">Delete selected</button><button class="btn" id="clearMulti">Clear</button></div>',
          {hint:'These pieces share a connected point or edge (within 1.5 cm). Drag any selected piece to move them all together.'});
      } else if((state.selectMultiButtons.length || (shape && state.buttonSel.shapeId === shape.id && state.buttonSel.selectedIdx != null)) &&
                (state.selectMultiCutlinePoints.length || state.selectedGradeCutline || (state.selectedCutline && state.selectedCutlinePointIndex != null))){
        const bi = state.buttonSel.selectedIdx;
        const bp = shape && shape.buttonPoints && shape.buttonPoints[bi];
        const bCount = state.selectMultiButtons.length || (bi != null ? 1 : 0);
        const cCount = state.selectMultiCutlinePoints.length || 1;
        html += panelCardHTML('Button + cut-line point',
          '<div class="empty-hint">Square-select keeps the purple button marker and the coincident cut-line point selected together'+
          (bCount+cCount>2 ? ' ('+bCount+' button'+(bCount===1?'':'s')+', '+cCount+' cut-line point'+(cCount===1?'':'s')+')' : '')+
          '. Drag either to move both.</div>'+
          (bp ? panelKV('Button', (shape ? shape.label : '')+' — '+bp.label, {accent:true}) : '')+
          '<button type="button" class="btn primary" id="openGradingFromButton">Edit grade steps</button>');
      } else if(state.selectedCutlineSeg){
        const cs = shapeById(state.selectedCutlineSeg.shapeId);
        const li = state.selectedCutlineSeg.li, si = state.selectedCutlineSeg.si;
        const line = cs && cs.internalLines ? cs.internalLines[li] : null;
        if(cs && line && line.points.length > si + 1){
          html += cutlineSegmentCurvePanelHTML(cs, li, si);
        }
        html += panelCardHTML('Cut line actions',
          (cs ? panelKV('Piece', cs.label+' · seg '+(si+1)+' / line '+(li+1), {accent:true}) : '')+
          '<div class="btn-row"><button class="btn danger" id="deleteSelectedCutline">Delete line</button><button class="btn" id="clearCutlineSel">Clear</button></div>');
      } else if(state.selectedCutline){
        const cs = shapeById(state.selectedCutline.shapeId);
        const line = cs ? cs.internalLines[state.selectedCutline.li] : null;
        const clBody = (cs ? panelKV('Piece', cs.label+' ('+(line?line.points.length:0)+' pts)', {accent:true}) : '')+
          '<div class="empty-hint">Drag the line to move it, drag a point to reshape it, or drag a curve handle to bow a segment.</div>'+
          (line && line.points.length >= 2 ? panelKV('Total length', formatLengthInDisplayUnit(pxToCm(cutlinePolylineLengthPx(line))), {accent:true}) : '')+
          '<div class="btn-row"><button class="btn danger" id="deleteSelectedCutline">Delete line</button><button class="btn" id="clearCutlineSel">Clear</button></div>';
        html += panelCardHTML('Cut line selected', clBody);
        if(line && line.points.length >= 2){
          let segHtml = '';
          for(let si=0; si<line.points.length-1; si++){
            const isC = !!(line.segCurve && line.segCurve[si]);
            const lenTxt = formatLengthInDisplayUnit(pxToCm(segmentArcLengthPx(line.points[si], line.points[si+1], isC, line.segControl && line.segControl[si])));
            segHtml += '<div class="panel-kv" style="margin-bottom:5px"><span class="panel-kv-k">Seg '+(si+1)+' ('+(isC?'curved':'straight')+')</span><span class="panel-kv-v">'+lenTxt+'</span></div>'+
              '<div class="btn-row"><button class="btn" data-cutseg-edit="'+si+'">Edit curve</button><button class="btn" data-cutseg-toggle="'+si+'">'+(isC?'Make straight':'Make curved')+'</button></div>';
          }
          html += panelCardHTML('Segments', segHtml, {hint:'Click a segment on the canvas to edit curves with the same handle/angle controls as a piece edge, or use the buttons below.'});
        }
      } else if(shape && state.buttonSel.shapeId === shape.id && state.buttonSel.selectedIdx != null && shape.buttonPoints && shape.buttonPoints[state.buttonSel.selectedIdx]){
        const bp = shape.buttonPoints[state.buttonSel.selectedIdx];
        html += panelCardHTML('Button marker',
          panelKV('Piece', shape.label+' — '+bp.label, {accent:true})+
          panelKV('Position', pxToCm(bp.x).toFixed(2)+', '+pxToCm(bp.y).toFixed(2)+' '+state.unit)+
          '<button type="button" class="btn primary" id="openGradingFromButton">Edit grade steps</button>'+
          '<div class="empty-hint" style="margin-top:8px">Drag the purple X to move it. Same marker as the Button tool — grading is on the <b>Grade</b> tab.</div>');
      } else if(shape && shape.mirrorOf){
        const src = shapeById(shape.mirrorOf.sourceId);
        html += panelCardHTML('<span data-piece-title="'+shape.id+'">'+escHtml(shape.label)+'</span>',
          '<div class="field"><label>Name</label><input type="text" id="pieceLabel" value="'+escHtml(shape.label)+'"></div>'+
          '<div class="btn-row"><button class="btn" id="toFront">Bring to front</button><button class="btn" id="toBack">Send to back</button></div>'+
          '<div class="empty-hint">Live mirror of <b>'+(src?escHtml(src.label):'another piece')+'</b>. Edit the source piece instead, or use the Mirror tool to open it into one full pattern.</div>',
          {badge:'Live mirror'});
      } else if(shape){
        const showInspector = state.selectedPointIndex === null && !(state.selectedEdge && state.selectedEdge.shapeId === shape.id);
        const swatch = '<span class="panel-piece-swatch" style="background:'+(shape.color || '#1a2230')+'"></span>';
        const info = shape.closed ? panelInfoIcon('Click a vertex to edit its position and insert points, click a line to convert it between straight and curved (or double\u2011click an edge), or drag the shape body to move the whole piece.') : '';
        const dims = shape.closed ? (()=>{
          const bb = getBBox(shape.points);
          return pxToCm(bb.w).toFixed(1)+' × '+pxToCm(bb.h).toFixed(1)+' '+state.unit;
        })() : shape.points.length+' pts';
        html += '<div class="panel-piece-banner"><div class="panel-piece-banner-main">'+swatch+'<span class="panel-piece-name">'+escHtml(shape.label)+'</span></div><div class="panel-piece-banner-meta"><span class="panel-piece-dims">'+dims+'</span>'+info+'</div></div>';
        if(shape.closed){
          ensureShapeGrainline(shape);
          html += grainlinePanelHTML();
        }
        if(showInspector){
          html += shapeInspectorHTML(shape);
          if(hasLiveMirror(shape.id)) html += liveMirrorPanelHTML(shape);
          html += '<details class="panel-more"><summary>More options</summary><div class="panel-more-body">';
        }
        let moreBody = '<div class="field"><label>Name</label><input type="text" id="pieceLabel" value="'+escHtml(shape.label)+'"></div>';
        if(!state.drag && shapeSelfIntersects(shape)){
          moreBody += '<div class="panel-alert panel-alert--danger">⚠ This piece\'s boundary crosses itself — check its edges and curve handles before exporting.</div>';
        }
        if(shape.foldInfo){
          moreBody += '<div class="panel-alert panel-alert--warn">This piece is folded. Unfold mirrors the flap back flat while keeping your edits.</div>'+
            '<button class="btn primary" id="doUnfoldCrop">Unfold</button>';
        }
        moreBody += '<div class="btn-row"><button class="btn" id="toFront">Bring to front</button><button class="btn" id="toBack">Send to back</button></div>'+
          '<button class="btn" id="duplicatePiece">Duplicate this piece</button>'+
          '<div class="btn-row"><button class="btn" id="flipH">Flip horizontal</button><button class="btn" id="flipV">Flip vertical</button></div>';
        if(shape.closed){
          moreBody += '<div class="panel-subhead">Piece Info</div>'+
            '<div class="field"><label>Fabric</label><input type="text" id="pieceFabric" value="'+(shape.pieceInfo.fabric||'')+'" placeholder="e.g. Main shell"></div>'+
            '<div class="field-row"><div class="field"><label>Cut qty</label><input type="number" step="1" min="1" id="pieceCutQty" value="'+shape.pieceInfo.cutQty+'"></div>'+
            '<div class="field"><label>Ply</label><input type="number" step="1" min="1" id="piecePly" value="'+shape.pieceInfo.ply+'"></div></div>';
        } else {
          moreBody += '<div class="empty-hint" style="margin-top:6px">Open reference line — use <b>Finish (closed)</b> when drawing for grainline and piece info.</div>';
        }
        html += showInspector ? moreBody : panelCardHTML('Piece options', moreBody);
        if(state.selectedPointIndex !== null){
          const pt = shape.points[state.selectedPointIndex];
          html += panelCardHTML('Vertex '+(state.selectedPointIndex+1),
            panelKV('Position', 'X '+pxToCm(pt.x).toFixed(2)+' · Y '+pxToCm(pt.y).toFixed(2)+' '+state.unit, {accent:true})+
            '<div class="btn-row" style="margin-bottom:6px">'+
              '<label class="check-row" style="margin:0;flex:1"><input type="checkbox" id="useX" '+(state.applyForm.useX?'checked':'')+'> Apply X</label>'+
              '<label class="check-row" style="margin:0;flex:1"><input type="checkbox" id="useY" '+(state.applyForm.useY?'checked':'')+'> Apply Y</label></div>'+
            '<div class="field-row"><div class="field"><label>Move X ('+state.unit+')</label><input type="number" step="0.1" id="ptX" value="0" '+(state.applyForm.useX?'':'disabled')+'></div>'+
            '<div class="field"><label>Move Y ('+state.unit+')</label><input type="number" step="0.1" id="ptY" value="0" '+(state.applyForm.useY?'':'disabled')+'></div></div>'+
            '<button class="btn primary" id="applyPt">Apply</button>',
            {hint:'Choose X, Y, or both, then <b>Apply</b> — moves this vertex by that amount from its current position, positive or negative. The fields reset to 0 after each apply so you can keep nudging.'})+
            panelCardHTML('Insert point',
              '<div class="toggle2"><button id="dirNext" class="'+(state.insertForm.dirRef==='next'?'active':'')+'">Toward next (CW)</button>'+
              '<button id="dirPrev" class="'+(state.insertForm.dirRef==='prev'?'active':'')+'">Toward prev (CCW)</button></div>'+
              '<div class="field"><label>Distance along outline ('+state.unit+')</label><input type="number" step="0.1" id="insDist" value="'+state.insertForm.distance+'" title="Follows the piece edge; distances longer than one side continue around the boundary."></div>'+
              '<button class="btn" id="insPt">Add point after vertex</button>',
              {hint:'The new point travels along the edge toward the chosen neighbour. Positive = toward it, negative = away from it.'})+
            panelCardHTML('Delete vertex', '<button class="btn danger" id="delPt">Delete this vertex</button>',
              {hint:'Removes this corner only. The <b>Delete</b> tool does the same when you click a point.'});
        } else if(state.selectedEdge && state.selectedEdge.shapeId === shape.id){
          const idx = state.selectedEdge.index;
          const isCurve = shape.segCurve[idx];
          const [ea, eb] = edgeEndpoints(shape, idx);
          const gradeLink = state.gradeSizes.length > 1 ? 'Per-size lengths and grade rules live in <button type="button" class="btn-link" id="openGradingFromEdge">Grading</button>.' : '';
          const edgeHint = (isCurve ? 'Curved edge — drag handles on canvas or use the fields below. Angles are relative to each corner&apos;s straight edge (0° = along edge, 90° = perpendicular). Handle 1 shapes the curve near the start point; Handle 2 shapes the curve near the end point.' : 'Straight edge — convert to a curve to edit Bezier handles and angles.') + (gradeLink ? '<br><br>'+gradeLink : '');
          let edgeBody = edgeLengthResultBoxHTML(shape, idx, {compact:true, hideNote:true}) +
            '<button class="btn primary" id="toggleCurve">'+(isCurve?'Convert to straight line':'Convert to curve')+'</button>';
          if(isCurve){
            let ctrl = shape.segControl[idx];
            if(!Array.isArray(ctrl)){
              const q = ctrl || defaultControl(ea, eb);
              ctrl = [
                {x: ea.x+2/3*(q.x-ea.x), y: ea.y+2/3*(q.y-ea.y)},
                {x: eb.x+2/3*(q.x-eb.x), y: eb.y+2/3*(q.y-eb.y)}
              ];
              shape.segControl[idx] = ctrl;
            }
            const h1a = curveHandleRelativeUiAngle(shape, idx, 0);
            const h2a = curveHandleRelativeUiAngle(shape, idx, 1);
            const angleBtn = (which, deg, uiAngle)=>'<button type="button" class="btn handle-angle-btn'+(handleAngleMatchesPreset(uiAngle, deg)?' active':'')+'" data-handle-which="'+which+'" data-handle-angle="'+deg+'">'+deg+'°</button>';
            const bothBtn = (deg)=>'<button type="button" class="btn'+(handleAngleMatchesPreset(h1a, deg) && handleAngleMatchesPreset(h2a, deg)?' active':'')+'" data-handle-which="both" data-handle-angle="'+deg+'">Both '+deg+'°</button>';
            edgeBody += '<div class="field-row"><div class="field"><label>Handle 1 X</label><input type="number" step="0.1" id="h1x" value="'+pxToCm(ctrl[0].x).toFixed(2)+'"></div>'+
              '<div class="field"><label>Handle 1 Y</label><input type="number" step="0.1" id="h1y" value="'+pxToCm(ctrl[0].y).toFixed(2)+'"></div></div>'+
              '<div class="field"><label>Handle 1 angle (°)</label><input type="number" step="0.1" id="h1angle" value="'+h1a.toFixed(1)+'"></div>'+
              '<div class="btn-row handle-angle-row">'+angleBtn(0,0,h1a)+angleBtn(0,90,h1a)+angleBtn(0,180,h1a)+angleBtn(0,270,h1a)+'</div>'+
              '<div class="field-row"><div class="field"><label>Handle 2 X</label><input type="number" step="0.1" id="h2x" value="'+pxToCm(ctrl[1].x).toFixed(2)+'"></div>'+
              '<div class="field"><label>Handle 2 Y</label><input type="number" step="0.1" id="h2y" value="'+pxToCm(ctrl[1].y).toFixed(2)+'"></div></div>'+
              '<div class="field"><label>Handle 2 angle (°)</label><input type="number" step="0.1" id="h2angle" value="'+h2a.toFixed(1)+'"></div>'+
              '<div class="btn-row handle-angle-row">'+angleBtn(1,0,h2a)+angleBtn(1,90,h2a)+angleBtn(1,180,h2a)+angleBtn(1,270,h2a)+'</div>'+
              '<div class="btn-row handle-angle-row">'+bothBtn(0)+bothBtn(90)+bothBtn(180)+bothBtn(270)+'</div>'+
              '<div class="btn-row"><button class="btn primary" id="applyHandles">Apply coords</button><button class="btn" id="applyHandleAngles">Apply angles</button></div>'+
              '<button class="btn" id="resetHandles">Reset handles</button>';
          }
          html += panelCardHTML('Edge '+(idx+1), edgeBody, {badge: isCurve?'Curved':'Straight', hint: edgeHint});
        }
        if(showInspector) html += '</div></details>';
      } else {
        html += panelCardHTML('Selection',
          '<div class="empty-hint">'+(state.shapes.length?'Click a piece on the canvas to edit transform, appearance, corners, or edges.':'No pieces yet. Use Rectangle or Line/Curve to create one.')+'</div>') +
          piecesCardHTML();
      }
      if(state.selectedGuideId !== null){
        const gd = state.guides.find(g=>g.id===state.selectedGuideId);
        if(gd) html += guidePanelHTML(gd);
      }
      panel.innerHTML = '<div class="panel-properties-body">'+html+'</div>';
      bindPanelEvents();
      return;
    }
    if(state.tool === 'guide'){
      html += panelCardHTML('Guide lines',
        '<div class="btn-row"><button class="btn" id="addVGuide">+ Vertical</button><button class="btn" id="addHGuide">+ Horizontal</button></div>',
        {hint:'Click for vertical · Shift+click for horizontal · Drag to move · Points snap when nearby.'})+
        panelCardHTML('Active guides',
          state.guides.length ? '<div class="shape-list">'+state.guides.map(g=>{
            const sel = g.id===state.selectedGuideId?' selected':'';
            const lbl = (g.type==='v'?'Vertical':'Horizontal')+' @ '+pxToCm(g.pos).toFixed(2)+' '+state.unit;
            return '<div class="shape-row'+sel+'" data-pick-guide="'+g.id+'"><span class="swatch" style="background:#4fd1ff"></span><span class="name">'+lbl+'</span><button class="del" data-del-guide="'+g.id+'">✕</button></div>';
          }).join('')+'</div>' : '<div class="empty-hint">No guides yet. Click the canvas to drop one (Shift-click for horizontal).</div>',
          {badge: state.guides.length});
      if(state.selectedGuideId !== null){
        const gd = state.guides.find(g=>g.id===state.selectedGuideId);
        if(gd) html += guidePanelHTML(gd);
      }
    } else if(state.tool === 'rectangle'){
      html += panelCardHTML('Rectangle dimensions',
        '<div class="field-row"><div class="field"><label>Length ('+state.unit+')</label><input type="number" step="0.5" id="rectLen" value="'+state.rectForm.length+'"></div>'+
        '<div class="field"><label>Width ('+state.unit+')</label><input type="number" step="0.5" id="rectWid" value="'+state.rectForm.width+'"></div></div>',
        {hint:'Click the canvas to place a rectangle at the top-left corner using these dimensions.'}) + piecesCardHTML();
    } else if(state.tool === 'circle'){
      html += panelCardHTML('Circle dimensions',
        '<div class="field"><label>Radius ('+state.unit+')</label><input type="number" step="0.5" min="0.25" id="circleRad" value="'+state.circleForm.radius+'"></div>',
        {hint:'Click the canvas to place a circle — top-left corner of its bounding box, same as Rectangle.'}) + piecesCardHTML();
    } else if(state.tool === 'ellipse'){
      html += panelCardHTML('Ellipse dimensions',
        '<div class="field-row"><div class="field"><label>Radius X ('+state.unit+')</label><input type="number" step="0.5" min="0.25" id="ellipseRx" value="'+state.ellipseForm.rx+'"></div>'+
        '<div class="field"><label>Radius Y ('+state.unit+')</label><input type="number" step="0.5" min="0.25" id="ellipseRy" value="'+state.ellipseForm.ry+'"></div></div>',
        {hint:'Click the canvas to place an ellipse — top-left corner of its bounding box.'}) + piecesCardHTML();
    } else if(state.tool === 'polygon'){
      html += panelCardHTML('Polygon settings',
        '<div class="field-row"><div class="field"><label>Sides</label><input type="number" step="1" min="3" max="64" id="polySides" value="'+state.polygonForm.sides+'"></div>'+
        '<div class="field"><label>Radius ('+state.unit+')</label><input type="number" step="0.5" min="0.25" id="polyRad" value="'+state.polygonForm.radius+'"></div></div>',
        {hint:'Click the canvas to place a regular polygon — top-left corner of its bounding box.'}) + piecesCardHTML();
    } else if(state.tool === 'draw'){
      const dr = state.draw || {points:[], curveMode:false};
      const rk = state.drawRibbonKind || 'line';
      const titles = {line:'Line Tool', curve:'Curve Tool', arc:'Arc Tool', polygon:'Polygon Tool', closedPiece:'Closed Piece', openLine:'Open Line'};
      const hints = {
        line:'Click to place points — snaps to <b>buttons</b> (purple X) and <b>corners</b> when you click near them. Finish creates a separate line/piece. Hold <b>Ctrl</b> while clicking a corner or edge only when you want to join into that piece.',
        curve:'Each new segment is a smooth curve (straight until you drag handles). Double-click to finish.',
        arc:'Place points along the arc; segments are curved. Double-click to finish.',
        polygon:'Click each corner. Double-click or Finish (closed) when you have at least 3 points.',
        closedPiece:'Click points around the piece outline, then Finish (closed).',
        openLine:'Click points for an open path, then Finish (open).'
      };
      const isClosed = state.drawPreset === 'closed';
      const polyOn = POLYLINE_RUBBER_KINDS.has(rk) && !dr.curveMode;
      const poly = dr.poly || {pinLength:false, pinAngle:false, lengthCm:0, angleDeg:0, angleSnap:'off'};
      const totalCm = polylinePathLengthCm(dr.points, dr.previewPos);
      const cardTitle = polyOn ? 'Polyline' : (titles[rk] || 'Line / Curve');
      const cardHint = polyOn
        ? 'Free drawing. Tick a box to pin the length or the angle. Click back on the first point to close the shape. Pins come off on their own once the line is finished.<br><br><b>Enter</b> finishes the line · <b>Backspace</b> removes the last point · <b>Esc</b> starts over'
        : (hints[rk] || hints.line);
      let body = '<div class="toggle2"><button id="segStraight" class="'+(dr.curveMode?'':'active')+'">Straight</button><button id="segCurve" class="'+(dr.curveMode?'active':'')+'">Smooth curve</button></div>';
      if(polyOn){
        const snaps = ['off','15','45','90'].map(s=>'<button type="button" class="poly-ang-snap'+(poly.angleSnap===s?' active':'')+'" data-poly-snap="'+s+'">'+(s==='off'?'Off':s+'°')+'</button>').join('');
        body += '<div class="field-row"><div class="field"><label class="check-row" style="margin-bottom:4px"><input type="checkbox" id="polyPinLen" '+(poly.pinLength?'checked':'')+'><span>Length ('+state.unit+')</span></label><input type="number" step="0.1" min="0" id="polyLenIn" value="'+poly.lengthCm+'"'+(poly.pinLength?'':' disabled')+'></div>'+
          '<div class="field"><label class="check-row" style="margin-bottom:4px"><input type="checkbox" id="polyPinAng" '+(poly.pinAngle?'checked':'')+'><span>Angle (°)</span></label><input type="number" step="0.1" id="polyAngIn" value="'+poly.angleDeg+'"'+(poly.pinAngle?'':' disabled')+'></div></div>'+
          '<div class="field"><label>Snap angle</label><div class="toggle2">'+snaps+'</div></div>'+
          panelKV('Live segment', 'L '+poly.lengthCm+' · A '+poly.angleDeg+'° · Total '+totalCm+' '+state.unit, {accent:true});
      }
      body += panelKV('Points placed', dr.points.length, {accent: dr.points.length>0})+
        '<button class="btn" id="undoPt" '+(dr.points.length?'':'disabled')+'>Undo last point</button>'+
        '<div class="btn-row"><button class="btn'+(isClosed?'':' primary')+'" id="finishOpen">Finish (open)</button>'+
        '<button class="btn'+(isClosed?' primary':'')+'" id="finishClosed">Finish (closed)</button></div>';
      html += panelCardHTML(cardTitle, body, {hint: cardHint}) + piecesCardHTML();
    } else if(state.tool === 'seam'){
      html += panelCardHTML('Corner clamp settings',
        '<div class="field"><label>Miter limit (× seam width)</label><input type="number" step="1" min="2" max="40" id="seamMiterLimit" value="'+(state.seamMiterLimit!=null?state.seamMiterLimit:15)+'"></div>'+
        '<div class="field-row"><div class="field"><label>Min turn (°)</label><input type="number" step="1" min="12" max="60" id="seamAcuteMiterDeg" value="'+(state.seamAcuteMiterDeg!=null?state.seamAcuteMiterDeg:28)+'"></div>'+
        '<div class="field"><label>Max spike (×)</label><input type="number" step="0.1" min="1.25" max="3" id="seamAcuteMaxSpike" value="'+(state.seamAcuteMaxSpike!=null?state.seamAcuteMaxSpike:1.75)+'"></div></div>'+
        '<div class="empty-hint">Turns ≥ min angle use full miter (up to limit). Sharper joins clamp to max spike × allowance.</div>',
        {hint:'Click an edge to set just that edge\'s allowance, or click a first point then a second point along the same piece to set the allowance across every edge between them, going clockwise.'});
      if(state.selectedEdge){
        const es = shapeById(state.selectedEdge.shapeId);
        const ei = state.selectedEdge.index;
        const isFold = es.foldEdge === ei;
        let sb = panelKV('Target', es.label+' — edge '+(ei+1), {accent:true});
        sb += isFold
          ? '<div class="panel-alert panel-alert--warn">This edge is marked <b>place on fold</b> — seam allowance is not used here. Use <b>Unfold</b> first if needed.</div>'
          : '<div class="field"><label>Seam allowance ('+state.unit+')</label><input type="number" step="0.1" min="0" id="seamVal" value="'+pxToCm(es.edgeSeam[ei]||cmToPx(1)).toFixed(2)+'"></div>'+
            '<button class="btn primary" id="applySeam">Apply to this edge</button>'+
            (es.edgeSeam[ei]?'<button class="btn danger" id="removeSeam">Remove from this edge</button>':'')+
            '<button class="btn" id="applySeamAll">Apply to all edges</button>';
        html += panelCardHTML('Edge seam', sb);
      }
      if(state.seamRange.shapeId !== null){
        const sr = state.seamRange, s = shapeById(sr.shapeId);
        let rb = panelKV('Piece', s?s.label:'—', {accent:true}) + panelKV('Points selected', sr.indices.length+' / 2');
        if(s && sr.indices.length === 2){
          const edges = seamRangeEdgeIndices(s, sr.indices[0], sr.indices[1]);
          rb += panelKV('Edges covered', edges.length+' edge'+(edges.length===1?'':'s')+' (CW)')+
            '<div class="field"><label>Seam allowance ('+state.unit+')</label><input type="number" step="0.1" min="0" id="seamRangeVal" value="1"></div>'+
            '<button class="btn primary" id="applySeamRange">Apply to '+edges.length+' edges</button>';
        }
        rb += '<button class="btn" id="resetSeamRange">Reset range</button>';
        html += panelCardHTML('Seam range', rb);
      }
      if(state.selectedCorner){
        const cs = shapeById(state.selectedCorner.shapeId);
        const ci = state.selectedCorner.pointIndex;
        const st = (cs.cornerStyles && cs.cornerStyles[ci]) || 'miter';
        const miterCount = (cs.cornerStyles || []).filter(c=>c==='miter').length;
        let cb = isAcuteSeamCorner(cs, ci)
          ? '<div class="panel-alert panel-alert--warn">Very acute angle — seam is clamped so it won&apos;t spike. Adjust the curve handle for a wider turn if needed.</div>' : '';
        cb += '<div class="toggle2"><button id="cornerMiter" class="'+(st==='miter'?'active':'')+'">Miter</button><button id="cornerBevel" class="'+(st==='bevel'?'active':'')+'">Bevel</button><button id="cornerRound" class="'+(st==='round'?'active':'')+'">Rounded</button></div>'+
          '<div class="toggle2"><button id="cornerPerpPrev" class="'+(st==='perp-prev'?'active':'')+'">Perp (Prev)</button><button id="cornerPerpNext" class="'+(st==='perp-next'?'active':'')+'">Perp (Next)</button></div>'+
          '<div class="toggle2"><button id="cornerPerpSym" class="'+(st==='perp-sym'?'active':'')+'">Perpendicular (Symmetric)</button></div>'+
          '<div class="toggle2"><button id="cornerClip" class="'+(st==='clip'?'active':'')+'">Clipped (bulk-reducing notch)</button></div>'+
          '<div class="toggle2"><button id="cornerNotch" class="'+(st==='notch'?'active':'')+'">Notched (concave / tight)</button></div>'+
          '<div class="toggle2"><button id="cornerSquare" class="'+(st==='square'?'active':'')+'">Square / Boxed (folded corner)</button></div>'+
          '<div class="toggle2"><button id="cornerFlag" class="'+(st==='flag'?'active':'')+'">Flagged (extend &amp; drop)</button></div>'+
          '<button class="btn" id="applyCornerAll">Set all corners to “'+st+'”</button>'+
          (miterCount>0 ? '<div class="panel-alert panel-alert--warn" style="margin-top:7px">'+miterCount+' corner(s) still use Miter, which can overlap at sharp turns. Bevel or Rounded avoid that.</div>' : '');
        html += panelCardHTML('Corner style · pt '+(ci+1), cb, {badge:st, hint:'How the seam allowance corner is drawn at just this point — other corners on this piece are unaffected.'});
      }
      html += piecesCardHTML();
    } else if(state.tool === 'notch'){
      if(state.selectedEdge){
        const s = shapeById(state.selectedEdge.shapeId);
        const ei = state.selectedEdge.index;
        const edgeLenCm = pxToCm(edgeArcLengthPx(s, ei));
        const edgeSeamCm = s.edgeSeam[ei] ? pxToCm(s.edgeSeam[ei]) : null;
        const ed = (state.editingNotch && state.editingNotch.shapeId === s.id && s.notches[state.editingNotch.index] && s.notches[state.editingNotch.index].edgeIndex === ei) ? state.editingNotch : null;
        const edSz = ed && state.editingNotchGradeSize != null ? state.gradeSizes[state.editingNotchGradeSize] : null;
        const distLbl = edSz && state.editingNotchGradeSize !== state.baseSizeIndex ? 'Distance — '+edSz.name+' ('+state.unit+')' : 'Distance ('+state.unit+')';
        let nb = panelKV('Edge', s.label+' · edge '+(ei+1)+' ('+edgeLenCm.toFixed(1)+' '+state.unit+')', {accent:true});
        if(ed){
          nb += '<div class="panel-alert panel-alert--info">Editing notch'+(edSz && state.editingNotchGradeSize!==state.baseSizeIndex ? ' on <b>'+edSz.name+'</b>' : '')+
            ' — <a href="#" id="cancelEditNotch" style="color:var(--accent-hover);font-weight:700">cancel</a>'+
            (state.editingNotchGradeSize!=null && state.editingNotchGradeSize!==state.baseSizeIndex ? '<div style="margin-top:4px;font-size:10.5px">Changes apply to this dashed grade line only.</div>' : '')+'</div>';
        }
        nb += edgeSeamCm !== null
          ? panelKV('Edge seam', edgeSeamCm.toFixed(2)+' '+state.unit+' · <a href="#" id="matchSeamDepth" style="color:var(--accent-hover)">use depth</a>', {accent:true})
          : '<div class="panel-alert panel-alert--danger">No seam allowance on this edge — add one with Seam first.</div>';
        nb += '<div class="field"><label>Notch shape</label><div class="toggle2">'+
          '<button data-notch-type="v" class="'+(state.notchForm.type==='v'?'active':'')+'">V (cuts nick)</button>'+
          '<button data-notch-type="i" class="'+(state.notchForm.type==='i'?'active':'')+'">I (mark only)</button></div></div>'+
          '<div class="field-row"><div class="field"><label>'+distLbl+'</label><input type="number" step="0.1" min="0" id="notchDist" value="'+state.notchForm.dist+'"></div>'+
          '<div class="field"><label>Depth ('+state.unit+')</label><input type="number" step="0.01" min="0.01" id="notchDepth" value="'+state.notchForm.depth+'"></div></div>'+
          (state.notchForm.type==='v' ? '<div class="field"><label>Width ('+state.unit+')</label><input type="number" step="0.01" min="0.01" id="notchWidth" value="'+state.notchForm.width+'"></div>' : '')+
          '<div class="empty-hint">Distance is measured from the chosen end of this edge.</div>'+
          '<div class="btn-row"><button class="btn primary" id="addNotchFromLeft">'+(ed?'Save left':'Add from left')+'</button>'+
          '<button class="btn primary" id="addNotchFromRight">'+(ed?'Save right':'Add from right')+'</button></div>';
        html += panelCardHTML('Notch placement', nb, {hint:'Click an edge to place a notch, or click an existing notch to edit it.'});
        if(ed && state.gradeSizes.length > 1){
          html += panelCardHTML('Notch grading', gradeNotchRuleTableHTML(s, ed.index), {hint:'Distance adjustment per size along this edge.'});
        }
        const edgeNotches = s.notches.map((nt, ni)=>({nt, ni})).filter(({nt})=>nt.edgeIndex===ei);
        if(edgeNotches.length){
          let nlHtml = '';
          if(edgeSeamCm !== null && edgeNotches.some(({nt})=>Math.abs(pxToCm(nt.depth)-edgeSeamCm)>0.01)){
            nlHtml += '<button class="btn" id="matchAllNotchDepths">Set all to seam depth ('+edgeSeamCm.toFixed(2)+' '+state.unit+')</button>';
          }
          nlHtml += '<div class="shape-list">'+edgeNotches.map(({nt, ni})=>{
            const tChar = {v:'V', u:'U', t:'T', i:'I'}[nt.type||'v'];
            const mismatch = edgeSeamCm !== null && Math.abs(pxToCm(nt.depth)-edgeSeamCm)>0.01;
            return '<div class="shape-row'+(ed && ed.index===ni?' selected':'')+'"><a href="#" data-edit-notch="'+ni+'" class="name" style="cursor:pointer;text-decoration:none;color:inherit">'+
              tChar+' — '+pxToCm(arcLengthPxAtT(s, ei, nt.t)).toFixed(1)+' '+state.unit+' in, depth '+pxToCm(nt.depth).toFixed(2)+'</a>'+
              (mismatch?' <a href="#" data-match-notch="'+ni+'" style="color:var(--accent-hover);font-size:10.5px;font-weight:600;flex-shrink:0">match</a>':'')+
              '<button class="del" data-rm-notch="'+ni+'" data-rm-notch-shape="'+s.id+'">✕</button></div>';
          }).join('')+'</div>';
          html += panelCardHTML('Notches on this edge', nlHtml, {badge: edgeNotches.length});
        }
      } else {
        html += panelCardHTML('Notches', '<div class="empty-hint">Click an edge on a piece to place a notch, or click an existing notch on the canvas to edit or grade it.</div>',
          {hint:'Use <b>Distance from corner</b> for the base size and the grading table for other sizes.'});
      }
      html += piecesCardHTML();
    } else if(state.tool === 'blend'){
      const bs = state.blendSelection;
      let bb = '';
      if(bs.shapeId){
        const s = shapeById(bs.shapeId);
        bb += panelKV('Piece', s?s.label:'—', {accent:true}) +
          panelKV('Points selected', bs.indices.length+' / 2') +
          '<button class="btn primary" id="doBlend" '+(bs.indices.length===2?'':'disabled')+'>Blend into smooth curve</button>'+
          '<button class="btn" id="resetBlend">Reset selection</button>';
      } else {
        bb += '<div class="empty-hint">Click a piece, then click a start point and an end point along it to blend segments into one smooth curve.</div>';
      }
      html += panelCardHTML('Blend curve', bb, {hint:'Click a piece, then click a start point and an end point along it. Every segment in between will be blended into one smooth flowing curve through all the points.'}) + piecesCardHTML();
    } else if(toolIsGradeFamily()){
      if(state.tool === 'measure' || (state.measureEnabled && (state.measurePickArmed || state.measurePoints.length > 0))){
        html += measurePanelSectionHTML();
      }
      const hasSel = shape && (
        (state.selectedEdge && state.selectedEdge.shapeId === shape.id) ||
        state.selectedGradeButton != null ||
        state.selectedGradeCutline ||
        state.selectedGradeNotch != null ||
        state.selectedPointIndex !== null ||
        (state.gradeMultiCorners.length && state.selectedShapeId === shape.id)
      );
      const gradeTip = shape
        ? (hasSel ? 'Edit Step X/Y for the selected corner, button, cut-line point, edge, or notch below.'
          : 'Click a corner, <b>button marker</b> (purple X), cut-line point, notch, edge, or drag a box to select multiple corners (or a button and its cut-line point together).')
        : 'Click a piece, then click a <b>corner</b>, <b>notch</b>, <b>button marker</b> (purple X), <b>cut-line point</b>, or an <b>edge</b> to edit grade steps.<br><br>Use <b>Exclude from grading</b> on any point to keep it fixed at the base size (e.g. the middle point of a 3-point line) while other points grade.<br><br>Drag a <b>selection box</b> on empty canvas (or over the piece) to select several corners at once — Step X/Y applies to every selected point. A box around a <b>button</b> and a coincident <b>cut-line point</b> selects both together. Hold <b>Shift</b> and click to add/remove a corner.<br><br>Dashed coloured <b>loops</b> = piece outline — grade <b>corners</b> to scale the piece.';
      let ruleBadge = 'Rule Editor';
      let ruleCard = '';
      if(shape){
        if(state.selectedEdge && state.selectedEdge.shapeId === shape.id){
          const ei = state.selectedEdge.index;
          const nPts = shape.points.length;
          const endIdx = shape.closed ? (ei + 1) % nPts : (ei + 1);
          ruleBadge = 'Edge '+(ei+1);
          let eb = edgeLengthResultBoxHTML(shape, ei);
          if(!shape.closed && endIdx >= nPts){
            eb += '<div class="empty-hint" style="color:var(--warn)">Open pieces have no closing edge — pick an interior edge or click a corner point instead.</div>';
          } else {
            eb += '<h3 class="grade-subhead">Start corner — point '+(ei+1)+'</h3>' +
              gradePointRuleTableHTML(shape, ei, {withCopy:false}) +
              '<h3 class="grade-subhead">End corner — point '+(endIdx+1)+'</h3>' +
              gradePointRuleTableHTML(shape, endIdx, {withCopy:false});
          }
          eb += '<button class="btn" id="clearGradeEdgeSel" style="margin-top:8px;margin-bottom:0">Clear edge selection</button>';
          ruleCard = '<div class="panel-section"><div class="panel-section-head panel-section-head--row"><span>Edge '+(ei+1)+' grading</span>'+panelInfoIcon('Edit Step X/Y on both endpoints of this edge.')+'</div><div class="panel-section-body">'+eb+'</div></div>';
        } else if(state.selectedGradeButton != null && shape.buttonPoints && shape.buttonPoints[state.selectedGradeButton]){
          const bp = shape.buttonPoints[state.selectedGradeButton];
          const paired = state.selectedGradeCutline || state.selectMultiCutlinePoints[0] || null;
          ruleBadge = bp.label + (paired ? ' + cut pt' : '');
          const bTip = (paired ? '<b>Button and cut-line point are selected together.</b> Step X/Y applies to both.<br><br>' : '')+
            'Same Step X/Y convention as corner grading. With all steps at <b>0</b>, this button follows the nearest <b>corner</b> grade and moves with the piece. Coloured X marks on the canvas show each size.';
          let bb = gradePointRuleTableHTML(shape, null, {buttonIdx: state.selectedGradeButton, withCopy:false}) +
            '<button class="btn" id="clearGradeSubSel" style="margin-top:8px;margin-bottom:0">Clear selection</button>';
          ruleCard = '<div class="panel-section"><div class="panel-section-head panel-section-head--row"><span>'+bp.label+'</span>'+panelInfoIcon(bTip)+'</div><div class="panel-section-body">'+bb+'</div></div>';
        } else if(state.selectedGradeCutline && shape.internalLines && shape.internalLines[state.selectedGradeCutline.li]){
          const {li, pi} = state.selectedGradeCutline;
          ruleBadge = 'Cut '+(li+1)+' · pt '+(pi+1);
          const cTip = 'Same Step X/Y convention as corner grading. Only <b>this</b> cut-line point moves when you add steps here. Points with all steps at 0 follow the nearest <b>corner</b> (or piece proportion). Use <b>Exclude from grading</b> to pin a point at base size.';
          let cb = gradePointRuleTableHTML(shape, null, {cutline:{li, pi}, withCopy:false}) +
            '<button class="btn" id="clearGradeSubSel" style="margin-top:8px;margin-bottom:0">Clear selection</button>';
          ruleCard = '<div class="panel-section"><div class="panel-section-head panel-section-head--row"><span>Cut line '+(li+1)+' · point '+(pi+1)+'</span>'+panelInfoIcon(cTip)+'</div><div class="panel-section-body">'+cb+'</div></div>';
        } else if(state.selectedGradeNotch != null && shape.notches && shape.notches[state.selectedGradeNotch]){
          const ni = state.selectedGradeNotch;
          const nt = shape.notches[ni];
          const edgeLenCm = pxToCm(edgeArcLengthPx(shape, nt.edgeIndex));
          const basePos = +(nt.t * edgeLenCm).toFixed(2);
          const fromStart = pxToCm(arcLengthPxAtT(shape, nt.edgeIndex, nt.t));
          ruleBadge = 'Notch · edge '+(nt.edgeIndex+1);
          const nTip = 'Base/sample uses <b>Distance from edge start</b> in the notch form ('+fromStart.toFixed(2)+' '+state.unit+'). <b>Adjust size</b> moves the notch on <b>that dashed grade line only</b> — leave <b>0</b> to follow corner grading.';
          const nBody = '<div class="grade-meta-row"><span>Base position</span><strong>'+basePos+' '+state.unit+'</strong></div>'+
            gradeNotchRuleTableHTML(shape, ni) +
            '<button class="btn" id="clearGradeSubSel" style="margin-top:8px;margin-bottom:0">Clear selection</button>';
          ruleCard = '<div class="panel-section"><div class="panel-section-head panel-section-head--row"><span>Notch distance grading</span>'+panelInfoIcon(nTip)+'</div><div class="panel-section-body">'+nBody+'</div></div>';
        } else if(state.selectedPointIndex !== null || (state.gradeMultiCorners.length && state.selectedShapeId === shape.id)){
          const corners = gradeCornerEditIndices(shape);
          const lead = corners.length ? corners[0] : state.selectedPointIndex;
          ruleBadge = corners.length > 1 ? corners.length+' points' : 'Point '+(lead+1);
          const title = corners.length > 1 ? 'Points '+corners.map(i=>i+1).join(', ') : 'Point '+(lead+1);
          const pTip = 'Step X/Y is the increment from the <b>neighbouring size</b> in the list (not from base). The Total column is cumulative from base.<br><br>Tick sizes, click <b>Copy X &amp; Y</b>, select another point, then <b>Paste</b>.';
          let pb = gradePointRuleTableHTML(shape, lead);
          if(corners.length > 1) pb += '<button class="btn" id="clearGradeMulti" style="margin-top:8px;margin-bottom:0">Clear point selection</button>';
          ruleCard = '<div class="panel-section"><div class="panel-section-head panel-section-head--row"><span>'+title+'</span>'+panelInfoIcon(pTip)+'</div><div class="panel-section-body">'+pb+'</div></div>';
        }
      }
      if(shape){
        const swatch = '<span class="panel-piece-swatch" style="background:'+(shape.color || '#1a2230')+'"></span>';
        html += '<div class="panel-piece-banner"><div class="panel-piece-banner-main">'+swatch+'<span class="panel-piece-name">'+shape.label+'</span></div><div class="panel-piece-banner-meta"><span class="panel-head-badge">'+ruleBadge+'</span>'+panelInfoIcon(gradeTip)+'</div></div>';
      } else {
        html += '<div class="panel-piece-banner panel-piece-banner--empty"><div class="panel-piece-banner-main"><span class="panel-piece-name">Grading — Rule Editor</span></div><div class="panel-piece-banner-meta"><span class="panel-piece-dims">No piece</span>'+panelInfoIcon(gradeTip)+'</div></div>';
      }
      html += ruleCard;
      const baseSz = state.gradeSizes[state.baseSizeIndex];
      const baseBadge = baseSz ? 'Base: '+escHtml(baseSz.name) : state.gradeSizes.length+' sizes';
      const srOpen = gradeSecOpen.sizeRange !== null ? gradeSecOpen.sizeRange : !hasSel;
      html += '<details class="panel-more panel-section-details" data-grade-sec="sizeRange"'+(srOpen?' open':'')+'>'+
        '<summary><span>Size range</span><span class="panel-head-meta"><span class="panel-head-badge" data-grade-base-badge="1">'+baseBadge+'</span>'+panelInfoIcon('Select the radio button to set which size is the base/sample — its grade values are fixed at 0/0.')+'</span></summary>'+
        '<div class="panel-more-body"><div class="grade-size-list">';
      state.gradeSizes.forEach((sz, si)=>{
        const isB = si === state.baseSizeIndex;
        html += '<div class="grade-size-row'+(isB?' is-base':'')+'">'+
          '<input type="radio" class="grade-size-radio" name="baseSize" data-base-pick="'+si+'" '+(isB?'checked':'')+' title="Set as base size">'+
          '<input type="text" class="grade-size-input" data-size-name="'+si+'" value="'+escHtml(sz.name)+'" aria-label="Size name">'+
          (isB ? '<span class="grade-size-base-pill">Base</span>' : '')+
          '<button type="button" class="grade-size-rm" data-size-rm="'+si+'" title="Remove size">✕</button></div>';
      });
      html += '</div><div class="btn-row grade-size-actions"><button type="button" class="btn grade-size-add-btn" id="addSizeAbove">+ Add above</button><button type="button" class="btn grade-size-add-btn" id="addSizeBelow">+ Add below</button></div></div></details>';
      if(shape){
        html += '<div class="panel-section"><div class="panel-section-head panel-section-head--row"><span>Cut pieces</span><span class="panel-head-meta"><span class="panel-head-badge">Optional</span>'+
          panelInfoIcon('The nested outlines above are just a preview. If you actually need separate, individually-cuttable pieces for each size (e.g. to lay out on fabric), generate them here.')+'</span></div>'+
          '<div class="panel-section-body"><button class="btn primary" id="genGrade" style="margin-bottom:0">Generate separate cut pieces</button></div></div>';
      }
      const lyOpen = !!gradeSecOpen.layoutYield || !!state.yieldResult;
      html += '<details class="panel-more panel-section-details" data-grade-sec="layoutYield"'+(lyOpen?' open':'')+'>'+
        '<summary><span>Cutting layout &amp; yield</span><span class="panel-head-meta">'+
        panelInfoIcon("<b>Pack pieces into rows</b> arranges actual pieces tightly into rows to preview fabric-efficient layout.<br><br><b>Calculate fabric yield</b> estimates efficiency from the pieces' current layout footprint on the canvas — pack them first for a meaningful number.")+
        '</span></summary><div class="panel-more-body">'+
        '<button class="btn" id="nestAll">Pack pieces into rows</button>'+
        '<button class="btn" id="calcYield" style="margin-bottom:0">Calculate fabric yield</button>';
      if(state.yieldResult){
        const yr = state.yieldResult;
        html += '<div class="result-box" style="margin-top:8px">'+
          '<div class="metric"><span class="k">Total piece area</span><span class="v">'+yr.pieceArea.toFixed(1)+' '+state.unit+'²</span></div>'+
          '<div class="metric"><span class="k">Layout footprint</span><span class="v">'+yr.layoutW.toFixed(1)+' × '+yr.layoutH.toFixed(1)+' '+state.unit+'</span></div>'+
          '<div class="metric"><span class="k">Footprint area</span><span class="v">'+yr.layoutArea.toFixed(1)+' '+state.unit+'²</span></div>'+
          '<div class="metric"><span class="k">Efficiency</span><span class="v">'+yr.efficiency.toFixed(1)+'%</span></div></div>';
      }
      html += '</div></details>';
      const pcOpen = !!gradeSecOpen.pieces || !shape;
      html += '<details class="panel-more panel-section-details" data-grade-sec="pieces"'+(pcOpen?' open':'')+'>'+
        '<summary><span>Pieces</span><span class="panel-head-meta"><span class="panel-head-badge">'+state.shapes.length+'</span></span></summary>'+
        '<div class="panel-more-body">'+shapeListHTML()+'</div></details>';
    } else if(state.tool === 'mirror'){
      const src = mirrorToolSourceShape();
      let mb = '';
      if(src){
        const ln = activeMirrorAxisLine();
        const finished = !!(src && src.mirrorAxisFinished);
        const axisLabel = finished ? 'Finished' : (ln ? 'Drawn line' : (state.mirrorAxis.length ? 'Corners ('+state.mirrorAxis.length+'/2)' : '—'));
        const axisReady = state.mirrorAxis.length === 2 || !!ln;
        mb += panelKV('Piece', src?src.label:'—', {accent:true}) + panelKV('Mirror axis', axisLabel);
        if(finished){
          mb += '<div class="panel-alert panel-alert--info">Mirror mark locked: solid violet on fold edge, dotted violet outside.</div>'+
            '<button type="button" class="btn" id="editMirrorAxis">Edit axis line</button>';
        } else if(axisReady){
          if(ln) mb += '<div class="empty-hint">Line length '+pxToCm(Math.hypot(ln.B.x-ln.A.x, ln.B.y-ln.A.y)).toFixed(2)+' '+state.unit+'. Click <b>Finish</b> to lock it in place.</div>';
          mb += '<button type="button" class="btn primary" id="finishMirrorAxis">Finish axis line</button>';
        } else {
          mb += '<div class="empty-hint">Click two corners on the fold edge or drag on canvas to draw the axis.</div>';
        }
        mb += '<button class="btn primary" id="doMirrorLinked" '+(axisReady && !hasLiveMirror(src.id)?'':'disabled')+'>Mirror (linked — live)</button>'+
          '<div class="btn-row"><button class="btn" id="doMirrorCopy" '+(axisReady?'':'disabled')+'>One-off copy</button><button class="btn" id="resetMirror">Reset axis</button></div>';
      } else {
        mb += '<div class="empty-hint">Click a piece, then pick two fold corners or drag a mirror axis line.</div>';
      }
      const mHint = state.mirrorAxisLine
        ? '1. Click a piece, then click <b>two corners</b> or drag to draw the axis.<br>2. Click <b>Finish axis line</b>, then mirror.<br><br>To open the full pattern later, draw the axis along the fold edge.'
        : '1. Click a piece, then click <b>two corners</b> on the fold/mirror axis (violet points).<br>2. Or drag to draw the axis.<br>3. Click <b>Finish axis line</b>, then mirror live or one-off copy.';
      html += panelCardHTML('Mirror pattern', mb, {hint: mHint});
      if(src && hasLiveMirror(src.id)) html += liveMirrorPanelHTML(src);
      html += piecesCardHTML();
    } else if(state.tool === 'merge'){
      const mg = state.merge;
      const aLbl = mg.aShapeId && shapeById(mg.aShapeId) ? shapeById(mg.aShapeId).label : '—';
      const bLbl = mg.bShapeId && shapeById(mg.bShapeId) ? shapeById(mg.bShapeId).label : '—';
      let mgb = panelKV('Piece A', aLbl+' · '+(mg.aIdx.length ? mg.aIdx.map(i=>i+1).join(' → ') : 'click 2 pts'), {accent:true})+
        panelKV('Piece B', bLbl+' · '+(mg.bIdx.length ? mg.bIdx.map(i=>i+1).join(' → ') : 'click 2 pts'), {accent:true});
      if(mg.mergeError) mgb += '<div class="panel-alert panel-alert--danger">'+mg.mergeError+'</div>';
      const canComb = mergeSeamPicksValid(mg);
      const canJoin = mg.aIdx.length === 2 && mg.bIdx.length === 2 && !mg.joined;
      const joinedPair = findJoinedMergePair(mg.aShapeId || state.selectedShapeId);
      const isJoined = !!(mg.joined || (joinedPair && joinedPair.A.mergePartnerId === joinedPair.B.id));
      const curSel = shapeById(state.selectedShapeId);
      if(curSel && curSel.uncombinePair){
        mgb += '<div class="panel-alert panel-alert--info">Combined outline — click <b>Uncombine</b> to restore the two original pieces.</div>'+
          '<button type="button" class="btn primary" id="doUncombine">Uncombine (2 pieces)</button>';
      } else if(isJoined){
        const hasUnmPick = !!(mg.unmergePick && shapeById(mg.unmergePick.shapeId));
        mgb += '<div class="panel-alert panel-alert--info">Stuck — <b>Combine</b> welds one outline. '+(hasUnmPick?'Corner '+(mg.unmergePick.idx+1)+' selected for Unmerge.':'Click a corner first to Unmerge.')+'</div>'+
          '<button type="button" class="btn primary" id="doMergeCombine" '+(canComb?'':'disabled')+'>Combine (weld outline)</button>'+
          '<button type="button" class="btn" id="doUnmerge" '+(hasUnmPick?'':'disabled')+'>Unmerge alignment</button>';
      } else {
        mgb += '<button type="button" class="btn primary" id="doMergeJoin" '+(canJoin?'':'disabled')+'>Merge (stick pieces)</button>';
        if(mg.aIdx.length === 2 && mg.bIdx.length === 2 && !mg.joined){
          mgb += '<div class="empty-hint">Merge moves B to the seam only. Use <b>Combine</b> after that for one piece.</div>';
        }
      }
      mgb += '<button type="button" class="btn" id="resetMerge">Reset selection</button>';
      html += panelCardHTML('Merge pieces', mgb, {hint:'On each piece, click the shared seam <b>1st corner</b> then <b>2nd</b>. <b>Merge</b> sticks A 1st↔B 1st (and 2nd↔2nd). <b>Combine</b> welds one outline.'}) + piecesCardHTML();
    } else if(state.tool === 'fold'){
      const fs = state.foldSelection, s = fs.shapeId ? shapeById(fs.shapeId) : null;
      let fb = '';
      if(s){
        fb += panelKV('Piece', s.label+' ('+fs.indices.length+'/2 pts)', {accent:true});
        if(fs.foldError) fb += '<div class="panel-alert panel-alert--danger">'+fs.foldError+'</div>';
        fb += '<button class="btn primary" id="doFold" '+(fs.indices.length===2?'':'disabled')+'>Mark as fold line</button>'+
          '<button class="btn" id="resetFold">Reset selection</button>';
      } else {
        fb += '<div class="empty-hint">Click a piece, then click two adjacent corners to mark the fold edge.</div>';
      }
      html += panelCardHTML('Fold line', fb, {hint:'Mark an edge as "place on fold" — that edge gets a fold symbol, carries no seam allowance, and needs no mirrored copy.'});
      if(s && s.foldEdge !== null){
        html += panelCardHTML('Active fold edge',
          panelKV('Fold edge', 'Edge '+(s.foldEdge+1), {accent:true})+
          '<button class="btn primary" id="openFoldedPattern">Open full pattern</button>'+
          '<button class="btn" id="doUnfold">Unfold (remove fold line)</button>');
      }
      html += piecesCardHTML();
    } else if(state.tool === 'foldunfold'){
      const fc = state.foldCrop;
      const folded = shapeWithFoldInfo(fc.shapeId);
      const s = folded || (fc.shapeId !== null ? shapeById(fc.shapeId) : null);
      let fcb = '';
      if(folded){
        fcb += panelKV('Piece', folded.label, {accent:true})+
          '<div class="panel-alert panel-alert--warn">This piece is currently folded.</div>'+
          (!state.drag && shapeSelfIntersects(folded) ? '<div class="panel-alert panel-alert--danger">⚠ The folded boundary crosses itself — use <b>Unfold</b>, then fold again with the other side selected.</div>' : '')+
          '<button class="btn primary" id="doUnfoldCrop">Unfold</button>';
      } else if(s){
        fcb += panelKV('Piece', s.label+' ('+fc.indices.length+'/2 pts)', {accent:true})+
          (fc.foldError ? '<div class="panel-alert panel-alert--danger">'+fc.foldError+'</div>' : '');
        if(fc.indices.length === 2){
          const {forward, backward} = foldSets(s, fc.indices[0], fc.indices[1]);
          fcb += '<div class="field"><label>Side to fold over</label><div class="toggle2">'+
            '<button data-fold-side="forward" class="'+(fc.side==='forward'?'active':'')+'">This side ('+forward.length+')</button>'+
            '<button data-fold-side="backward" class="'+(fc.side==='backward'?'active':'')+'">Other side ('+backward.length+')</button></div></div>';
        }
        fcb += '<div class="btn-row"><button class="btn primary" id="doFoldCrop" '+(fc.indices.length===2 && fc.side?'':'disabled')+'>Fold</button><button class="btn" id="resetFoldCrop">Reset</button></div>';
      } else {
        fcb += '<div class="empty-hint">Click a piece, then click two of its points to set a fold line.</div>';
      }
      html += panelCardHTML('Fold / Unfold', fcb, {hint:'Fold mirrors one side over the picked line. Adjust the flap while folded, then <b>Unfold</b> back flat keeping edits.'}) + piecesCardHTML();
    } else if(state.tool === 'slash'){
      const sl = state.slash, sLabel = sl.shapeId && shapeById(sl.shapeId) ? shapeById(sl.shapeId).label : '—';
      const slb = sl.shapeId
        ? panelKV('Piece', sLabel+' ('+sl.indices.length+'/2 pts)', {accent:true})+
          '<div class="field"><label>Spread amount ('+state.unit+')</label><input type="number" step="0.1" id="slashAmount" value="'+sl.amount+'"></div>'+
          '<div class="btn-row"><button class="btn primary" id="doSlash" '+(sl.indices.length===2?'':'disabled')+'>Slash &amp; spread</button><button class="btn" id="resetSlash">Reset</button></div>'
        : '<div class="empty-hint">Click a piece, then click two of its points to define the slash line.</div>';
      html += panelCardHTML('Slash & spread', slb, {hint:'Positive spreads one way, negative the other to add fullness (flare, pleat, gathers).'}) + piecesCardHTML();
    } else if(state.tool === 'split'){
      const sp = state.split, sLabel = sp.shapeId && shapeById(sp.shapeId) ? shapeById(sp.shapeId).label : '—';
      let spb = '';
      if(sp.shapeId){
        spb += panelKV('Piece', sLabel, {accent:true})+
          panelKV('Start point', sp.startIdx!==null ? 'Vertex '+(sp.startIdx+1) : 'Click a vertex');
        if(sp.startIdx!==null && sp.endIdx===null){
          spb += '<div class="toggle2"><button id="splitSegStraight" class="'+(sp.curveMode?'':'active')+'">Straight</button><button id="splitSegCurve" class="'+(sp.curveMode?'active':'')+'">Smooth curve</button></div>'+
            panelKV('Shape points', sp.midPoints.length)+
            '<button class="btn" id="undoSplitPt" '+(sp.midPoints.length?'':'disabled')+'>Undo last point</button>';
        }
        if(sp.endIdx!==null){
          spb += panelKV('End point', 'Vertex '+(sp.endIdx+1), {accent:true})+
            '<button class="btn primary" id="doSplit">Split into two pieces</button>';
        }
        spb += '<button class="btn" id="resetSplit">Reset selection</button>';
      } else {
        spb += '<div class="empty-hint">Click a piece, pick a start vertex, optionally add shape points, then click an end vertex.</div>';
      }
      html += panelCardHTML('Split piece', spb, {hint:'Click a piece, start point, optional curve/shape points, and an end point on the same piece to split it.'}) + piecesCardHTML();
    } else if(state.tool === 'offset'){
      const os = state.offsetSel;
      if(!os.shapeId && !(state.selectedEdge && os.shapeId === state.selectedEdge.shapeId) && !os.rangeIndices.length){
        html += panelCardHTML('Offset / parallel copy', '<div class="empty-hint">Click an edge or pick two points on a piece to set per-edge or uniform offset amounts.</div>',
          {hint:'Positive expands outward, negative shrinks inward.'});
      }
      if(state.selectedEdge && os.shapeId === state.selectedEdge.shapeId){
        const s = shapeById(state.selectedEdge.shapeId), ei = state.selectedEdge.index, amt = os.edgeAmounts[ei];
        html += panelCardHTML('Edge offset',
          panelKV('Edge', s.label+' — edge '+(ei+1), {accent:true})+
          '<div class="field"><label>Offset ('+state.unit+')</label><input type="number" step="0.1" id="offsetEdgeVal" value="'+(amt?pxToCm(amt).toFixed(2):'1.5')+'"></div>'+
          '<button class="btn primary" id="applyOffsetEdge">Apply to this edge</button>'+
          (amt?'<button class="btn danger" id="removeOffsetEdge">Remove edge offset</button>':''));
      }
      if(os.rangeIndices.length){
        const s = shapeById(os.shapeId);
        let orb = panelKV('Piece', s?s.label:'—', {accent:true}) + panelKV('Points', os.rangeIndices.length+' / 2');
        if(s && os.rangeIndices.length === 2){
          const edges = offsetRangeEdgeIndices(s, os.rangeIndices[0], os.rangeIndices[1]);
          orb += panelKV('Edges covered', edges.length+' (CW)')+
            '<div class="field"><label>Offset ('+state.unit+')</label><input type="number" step="0.1" id="offsetRangeVal" value="1.5"></div>'+
            '<button class="btn primary" id="applyOffsetRange">Apply to '+edges.length+' edges</button>';
        }
        orb += '<button class="btn" id="resetOffsetRange">Reset range</button>';
        html += panelCardHTML('Offset range', orb);
      }
      if(os.shapeId){
        const s = shapeById(os.shapeId), cnt = Object.keys(os.edgeAmounts).length;
        html += panelCardHTML('Offset copy',
          panelKV('Edges configured', cnt+' / '+(s?segCount(s):0))+
          '<div class="field"><label>Offset all edges ('+state.unit+')</label><input type="number" step="0.1" id="offsetUniformVal" value="'+(state.offsetSel.uniformCm??1.5)+'"></div>'+
          '<button class="btn" id="applyOffsetAll">Apply to every edge</button>'+
          '<button class="btn primary" id="doOffset">Create offset copy</button>'+
          (cnt?'<button class="btn" id="clearOffsetAmounts">Clear all amounts</button>':''),
          {hint:'Positive expands outward, negative shrinks inward. Unset edges get 0 offset.'});
      }
      html += piecesCardHTML();
    } else if(state.tool === 'align'){
      const al = state.alignSel;
      let ab = '';
      if(al.shapeId === null || (al.edgeIndex === null && al.cutlineIndex == null)){
        ab += '<div class="empty-hint">Click directly on an edge or cut line on the canvas to set its target angle.</div>';
      } else {
        const s = shapeById(al.shapeId);
        const curDeg = s ? currentAlignLineDeg(s, al) : 0;
        const curRound = Math.round(curDeg * 10) / 10;
        if(!Number.isFinite(al.targetDeg)) al.targetDeg = curRound;
        const what = al.cutlineIndex != null ? 'cut line '+(al.cutlineIndex+1) : 'edge '+(al.edgeIndex+1);
        ab += panelKV('Target', (s?s.label:'—')+' · '+what, {accent:true})+
          panelKV('Current angle', curRound+'°')+
          '<div class="field"><label>Target angle (°)</label><input type="number" step="0.1" id="alignTargetDeg" value="'+(al.targetDeg!=null?al.targetDeg:curRound)+'"></div>'+
          '<div class="btn-grid-3">'+[0,45,90,135,180,-90].map(d=>'<button type="button" class="btn" data-align-preset="'+d+'">'+d+'°</button>').join('')+'</div>'+
          '<div class="btn-row"><button class="btn primary" id="doAlign">Apply</button><button class="btn" id="resetAlignEdge">Clear</button></div>';
      }
      html += panelCardHTML('Align line', ab, {hint:'Click a <b>corner</b>, <b>edge</b>, or <b>internal cut line</b>. Enter the target angle (°), then <b>Apply</b>. 0° = horizontal right, 90° = down.'}) + piecesCardHTML();
    } else if(state.tool === 'distribute'){
      const ds = state.distributeSel;
      let db = '';
      if(ds.shapeId){
        const s = shapeById(ds.shapeId);
        db += panelKV('Piece', (s?s.label:'—')+' ('+ds.indices.length+'/2 pts)', {accent:true});
        if(ds.indices.length === 2) db += panelKV('Span length', pxToCm(dist(s.points[ds.indices[0]], s.points[ds.indices[1]])).toFixed(2)+' '+state.unit);
        db += '<div class="field"><label>New points (between ends)</label><input type="number" step="1" min="1" id="distributePointCount" value="'+ds.pointCount+'"></div>'+
          '<div class="btn-row"><button class="btn primary" id="doDistribute" '+(ds.indices.length===2?'':'disabled')+'>Distribute</button><button class="btn" id="resetDistribute">Reset</button></div>';
      } else {
        db += '<div class="empty-hint">Click a piece, then click <b>two corners</b> to add evenly spaced points between them.</div>';
      }
      html += panelCardHTML('Distribute points', db, {hint:'Spacing is equal along the edge or straight line between the two picked corners.'}) + piecesCardHTML();
    } else if(state.tool === 'array'){
      const af = state.arrayForm;
      const totalCount = state.shapes.filter(s=>s.points?.length && !s.mirrorOf).length;
      const selCount = state.multiSelect.length > 1 ? state.multiSelect.length : (state.selectedShapeId ? 1 : 0);
      let arb = '<label class="check-row"><input type="checkbox" id="arrayPinOrigin" '+(af.pinCanvasOrigin?'checked':'')+'><span>Place at canvas origin (0, 0)</span></label>';
      if(af.pinCanvasOrigin){
        arb += '<div class="field-row"><div class="field"><label>Start X ('+state.unit+')</label><input type="number" step="0.1" id="arrayStartX" value="'+(af.startXcm??0)+'"></div>'+
          '<div class="field"><label>Start Y ('+state.unit+')</label><input type="number" step="0.1" id="arrayStartY" value="'+(af.startYcm??0)+'"></div></div>';
      }
      arb += '<div class="field-row"><div class="field"><label>Piece gap ('+state.unit+')</label><input type="number" step="0.1" min="0" id="arrayGap" value="'+(af.gapCm??2)+'"></div>'+
        '<div class="field"><label>Row gap ('+state.unit+')</label><input type="number" step="0.1" min="0" id="arrayRowGap" value="'+(af.rowGapCm??3)+'"></div></div>'+
        '<div class="field"><label>Max row width ('+state.unit+')</label><input type="number" step="1" min="1" id="arrayRowWidth" value="'+(af.rowWidthCm??200)+'"></div>';
      if(selCount > 0){
        arb += '<label class="check-row"><input type="checkbox" id="arrayOnlySel" '+(af.onlySelection?'checked':'')+'><span>Selected pieces only ('+selCount+')</span></label>';
      } else af.onlySelection = false;
      const effCount = af.onlySelection && selCount ? selCount : totalCount;
      arb += '<button class="btn primary" id="doArray" '+(effCount?'':'disabled')+'>Assemble '+effCount+' piece'+(effCount===1?'':'s')+'</button>';
      html += panelCardHTML('Array / Assemble', arb, {hint:'Lay pieces out left-to-right into rows. Order follows the piece list below.'}) + piecesCardHTML();
    } else if(state.tool === 'transform'){
      const tf = state.transformSel;
      const tHint = tf.shapeId ? 'Set rotate / scale below, then <b>Apply</b>. Click any corner on this piece to move the pivot.' : '<b>Step 1 —</b> Click a piece.<br><b>Step 2 —</b> Set angle and scale, then press <b>Apply</b>. Optional: click a corner to change the pivot.';
      const tfb = tf.shapeId
        ? panelKV('Piece', shapeById(tf.shapeId)?shapeById(tf.shapeId).label:'—', {accent:true})+
          panelKV('Pivot', tf.pivotIdx!==null?'Vertex '+(tf.pivotIdx+1):'Centre')+
          '<div class="field-row"><div class="field"><label>Rotate (°)</label><input type="number" step="1" id="transAngle" value="'+tf.angle+'"></div>'+
          '<div class="field"><label>Scale (%)</label><input type="number" step="1" id="transScale" value="'+tf.scale+'"></div></div>'+
          '<div class="btn-row"><button class="btn primary" id="doTransform">Apply</button><button class="btn" id="resetPivot">Reset pivot</button></div>'
        : '<div class="empty-hint">Click a piece on the canvas or choose one below to rotate or scale it.</div>';
      html += panelCardHTML('Rotate &amp; scale', tfb, {hint: tHint}) + piecesCardHTML();
    } else if(state.tool === 'fillet'){
      const fl = state.filletSel, sLabel = fl.shapeId && shapeById(fl.shapeId) ? shapeById(fl.shapeId).label : '—';
      const flb = (fl.shapeId && fl.pointIdx !== null)
        ? panelKV('Corner', sLabel+' · pt '+(fl.pointIdx+1), {accent:true})+
          '<div class="field"><label>Radius ('+state.unit+')</label><input type="number" step="0.1" min="0.1" id="filletRadius" value="'+fl.radius+'"></div>'+
          '<button class="btn primary" id="doFillet">Round this corner</button>'
        : '<div class="empty-hint">Click a piece, then click a sharp corner (vertex) to round it by a radius.</div>';
      html += panelCardHTML('Fillet corner', flb, {hint:'Click a piece, then click a sharp corner (vertex) to round it off by a radius.'}) + piecesCardHTML();
    } else if(state.tool === 'dart'){
      const dt = state.dartSel;
      if(!dt.mode) dt.mode = 'transfer';
      const title = state.ribbonToolId === 'closeDart' ? 'Close / transfer dart' : 'Dart';
      let dtb = '<div class="toggle2"><button type="button" class="'+(dt.mode==='transfer'?'active':'')+'" data-dart-mode="transfer">Transfer existing</button>'+
        '<button type="button" class="'+(dt.mode==='create'?'active':'')+'" data-dart-mode="create">Add new</button></div>';
      let dHint = '';
      if(dt.mode === 'transfer'){
        dHint = "Click a piece, click the existing dart's tip apex, then click a boundary point where the new dart should open.";
        const sLabel = dt.shapeId && shapeById(dt.shapeId) ? shapeById(dt.shapeId).label : '—';
        if(dt.shapeId){
          dtb += panelKV('Piece', sLabel, {accent:true})+
            panelKV('Dart tip', dt.tipIdx!==null?'Vertex '+(dt.tipIdx+1):'Click tip vertex')+
            panelKV('New location', dt.newIdx!==null?'Vertex '+(dt.newIdx+1):'Click boundary')+
            '<div class="btn-row"><button class="btn primary" id="doDart" '+(dt.tipIdx!==null && dt.newIdx!==null?'':'disabled')+'>Transfer dart</button><button class="btn" id="resetDart">Reset</button></div>';
        } else {
          dtb += '<div class="empty-hint">Click a piece, then pick the dart apex and new boundary opening.</div>';
        }
      } else {
        dHint = 'Click an edge on a piece to place a new dart on it, then set position, intake width, and length.';
        if(dt.shapeId !== null && dt.edgeIdx !== null){
          const s = shapeById(dt.shapeId), edgeLenCm = s ? +pxToCm(edgeArcLengthPx(s, dt.edgeIdx)).toFixed(2) : 0;
          dtb += panelKV('Piece', s?s.label:'—', {accent:true})+
            panelKV('Edge length', edgeLenCm+' '+state.unit)+
            '<div class="field"><label>Position from start ('+state.unit+')</label><input type="number" id="dartDist" step="0.1" value="'+dt.distVal+'"></div>'+
            '<div class="field-row"><div class="field"><label>Intake ('+state.unit+')</label><input type="number" id="dartIntake" step="0.1" value="'+dt.intakeVal+'"></div>'+
            '<div class="field"><label>Length ('+state.unit+')</label><input type="number" id="dartLength" step="0.1" value="'+dt.lengthVal+'"></div></div>'+
            '<div class="btn-row"><button class="btn primary" id="addDart">Add dart</button><button class="btn" id="resetDartCreate">Reset</button></div>';
        } else {
          dtb += '<div class="empty-hint">Click an edge on a piece to place a new dart.</div>';
        }
      }
      html += panelCardHTML(title, dtb, {hint: dHint}) + piecesCardHTML();
    } else if(state.tool === 'button'){
      const bs = state.buttonSel, s = bs.shapeId ? shapeById(bs.shapeId) : null;
      let btb = '';
      if(s){
        if(!s.buttonPoints) s.buttonPoints = [];
        btb += panelKV('Piece', s.label, {accent:true});
        if(bs.refEdgeIdx !== null){
          const edgeLenCm = +pxToCm(edgeArcLengthPx(s, bs.refEdgeIdx)).toFixed(2);
          const preview = locatePointOnBoundaryByArcPos(s, bs.refEdgeIdx, cmToPx(bs.travelVal));
          btb += panelKV('Edge length', edgeLenCm+' '+state.unit)+
            '<div class="field"><label>Travel from edge start ('+state.unit+')</label><input type="number" id="buttonTravel" step="0.1" value="'+bs.travelVal+'"></div>'+
            (preview.clamped ? '<div class="panel-alert panel-alert--warn">Past end of boundary — will clamp to the end.</div>' : (preview.edgeIdx !== bs.refEdgeIdx ? '<div class="panel-alert panel-alert--info">Crosses onto a later edge at this distance.</div>' : ''))+
            '<div class="btn-row"><button class="btn primary" id="addButtonAtDistance">Add point</button><button class="btn" id="cancelButtonTravel">Cancel</button></div>';
        }
        if(s.buttonPoints.length){
          btb += '<div class="panel-subhead">Points on piece</div><div class="shape-list">'+
            s.buttonPoints.map((bp, bi)=>'<div class="shape-row'+(bs.selectedIdx===bi?' selected':'')+'" data-select-button="'+bi+'"><span class="name">'+bp.label+'</span><button class="del" data-rm-button="'+bi+'">✕</button></div>').join('')+'</div>';
        } else {
          btb += '<div class="empty-hint">No points yet — click inside this piece on the canvas to add one.</div>';
        }
      } else {
        btb += '<div class="empty-hint">Click inside a piece to drop a marker, or click its boundary for an exact distance.</div>';
      }
      html += panelCardHTML('Button / internal points', btb, {hint:'Each button marker is gradable with its own X/Y step per size.'});
      const selBp = s && bs.selectedIdx !== null ? s.buttonPoints[bs.selectedIdx] : null;
      if(selBp){
        let bg = '<div class="field"><label>Label</label><input type="text" id="buttonLabel" value="'+selBp.label+'"></div>'+
          panelKV('Origin pos', pxToCm(selBp.x).toFixed(2)+', '+pxToCm(selBp.y).toFixed(2)+' '+state.unit, {accent:true})+
          '<div class="gr-matrix"><div class="gr-matrix-head"><span class="gr-mh-size">Size</span><span class="gr-mh-x"><i class="gr-dot gr-dot--x"></i>Step X</span><span class="gr-mh-y"><i class="gr-dot gr-dot--y"></i>Step Y</span><span class="gr-mh-tot">Total</span></div>';
        state.gradeSizes.forEach((sz, si)=>{
          const g = selBp.pointGrade[si] || {dx:0, dy:0};
          const isB = si === state.baseSizeIndex;
          const cum = cumulativeGrade(selBp.pointGrade, si, state.baseSizeIndex);
          const tot = pxToCm(cum.dx).toFixed(1)+', '+pxToCm(-cum.dy).toFixed(1);
          bg += isB
            ? '<div class="gr-mrow is-base"><span class="gr-mr-size"><span>'+sz.name+'</span><span class="gr-base-pill">Base</span></span><span class="gr-mr-base-note">Anchor · '+tot+'</span></div>'
            : '<div class="gr-mrow"><span class="gr-mr-size"><span>'+sz.name+'</span></span><span class="gr-mr-x"><input type="number" step="0.1" id="gs-btn'+bs.selectedIdx+'-dx-'+si+'" data-bpg-dx="'+si+'" value="'+pxToCm(g.dx).toFixed(2)+'"></span><span class="gr-mr-y"><input type="number" step="0.1" id="gs-btn'+bs.selectedIdx+'-dy-'+si+'" data-bpg-dy="'+si+'" value="'+pxToCm(-g.dy).toFixed(2)+'"></span><span class="gr-mr-tot">'+tot+'</span></div>';
        });
        bg += '</div>';
        html += panelCardHTML(selBp.label+' · grading', bg, {hint:'Step X/Y is the increment from the neighbouring size; Total is cumulative from base.'});
      }
      html += piecesCardHTML();
    } else if(state.tool === 'cutline'){
      const cl = state.cutline, sLabel = cl.shapeId && shapeById(cl.shapeId) ? shapeById(cl.shapeId).label : '—';
      if(cl.shapeId){
        const s = shapeById(cl.shapeId);
        const clb = panelKV('Piece', sLabel, {accent:true})+
          '<div class="toggle2"><button id="cutlineSegStraight" class="'+(cl.curveMode?'':'active')+'">Straight</button><button id="cutlineSegCurve" class="'+(cl.curveMode?'active':'')+'">Smooth curve</button></div>'+
          panelKV('Points placed', cl.points.length)+
          '<div class="btn-row"><button class="btn" id="undoCutPt" '+(cl.points.length?'':'disabled')+'>Undo pt</button><button class="btn primary" id="finishCutline" '+(cl.points.length>=2?'':'disabled')+'>Finish line</button></div>'+
          '<button class="btn" id="cancelCutline">Cancel</button>';
        html += panelCardHTML('Internal cut line', clb, {hint:'Construction only — click points inside a piece, then Finish line. Drag red handles to adjust.'});
        if(s && s.internalLines && s.internalLines.length){
          let linesHtml = '';
          s.internalLines.forEach((line, li)=>{
            const matchIdx = matchLineToBoundary(s, line);
            linesHtml += '<div class="shape-row" style="margin-bottom:5px"><span class="name">Cut line '+(li+1)+' ('+line.points.length+' pts)'+(matchIdx?'':' · open ends')+'</span><button class="del" data-rm-cutline="'+li+'" data-rm-cutline-shape="'+s.id+'">✕</button></div>'+
              '<button class="btn" data-split-cutline="'+li+'" data-split-cutline-shape="'+s.id+'" '+(matchIdx?'':'disabled')+'>Split piece along line '+(li+1)+'</button>';
          });
          html += panelCardHTML('Lines on this piece', linesHtml, {badge: s.internalLines.length});
        }
      } else {
        html += panelCardHTML('Internal cut line', '<div class="empty-hint">Click a piece, then click points inside it to draw an internal construction line.</div>',
          {hint:'Construction only — does not alter the piece outline unless you split along it.'});
      }
      html += piecesCardHTML();
    } else if(state.tool === 'trace2' || state.tool === 'trace'){
      const tr = state.trace, isT2 = state.tool === 'trace2';
      const tHint = isT2 ? 'Click corners or edges on existing pieces or red cut lines to trace them. Hold <b>Alt</b> to target a piece underneath.'
        : 'Follow the piece outline only (not internal cut lines). Hold <b>Alt</b> to trace a piece underneath another.';
      html += panelCardHTML(isT2?'Trace 2':'Trace',
        panelKV('Points traced', tr.points.length, {accent: tr.points.length>0})+
        '<button class="btn" id="undoTraceEdge" '+(tr.points.length?'':'disabled')+'>Undo last edge</button>'+
        '<div class="btn-row"><button class="btn" id="finishTraceOpen" '+(tr.points.length>=2?'':'disabled')+'>Finish (open)</button>'+
        '<button class="btn primary" id="finishTraceClosed" '+(tr.points.length>=2?'':'disabled')+'>Finish (closed)</button></div>'+
        '<button class="btn" id="cancelTrace" '+(tr.points.length?'':'disabled')+'>Cancel</button>',
        {hint: tHint}) + piecesCardHTML();
    } else if(state.tool === 'marker'){
      const util = markerUtilization();
      let mkTop = '';
      if(state.markerPopupHidden){
        mkTop += '<div class="panel-alert panel-alert--info">Marker popup is hidden.</div><button type="button" class="btn" id="showMarkerPopupBtn">Show marker layout</button>';
      }
      mkTop += '<div class="field-row"><div class="field"><label>Fabric width ('+state.unit+')</label><input type="number" step="0.1" min="1" id="markerWidth" value="'+cmToDisplayUnit(state.marker.widthCm).toFixed(2)+'"></div>'+
        '<div class="field"><label>Length ('+state.unit+')</label><input type="number" step="0.1" min="1" id="markerLength" value="'+cmToDisplayUnit(state.marker.lengthCm).toFixed(2)+'" '+(state.marker.lengthMode==='auto'?'disabled':'')+'></div></div>'+
        '<label class="check-row"><input type="checkbox" id="markerAutoLength" '+(state.marker.lengthMode==='auto'?'checked':'')+'><span>Auto-fit length to layout</span></label>';
      if(util){
        mkTop += panelKV('Fabric used', util.pct.toFixed(1)+'%', {accent:true})+
          panelKV('Marker size', cmToDisplayUnit(state.marker.widthCm).toFixed(1)+' × '+cmToDisplayUnit(state.marker.lengthCm).toFixed(1)+' '+state.unit);
      }
      html += panelCardHTML('Marker layout', mkTop, {hint:'Set fabric width, add pieces below or click them on canvas, then nest inside the marker popup.'});
      const closedPieces = state.shapes.filter(s=>s.closed && !s.mirrorOf);
      const addHtml = closedPieces.length
        ? '<div class="shape-list marker-add-list" style="max-height:150px">'+closedPieces.map(s=>'<div class="shape-row" style="cursor:pointer" data-add-to-marker="'+s.id+'" title="Add to marker"><span class="swatch" style="background:'+s.color+'"></span><span class="name">'+s.label+'</span><span class="del" style="color:var(--accent);font-size:15px;pointer-events:none">+</span></div>').join('')+'</div>'
        : '<div class="empty-hint">No closed pattern pieces yet.</div>';
      html += panelCardHTML('Add pieces', addHtml, {badge: closedPieces.length});
      const placedHtml = state.marker.placements.length
        ? '<div class="shape-list" style="max-height:150px">'+state.marker.placements.map(p=>{
            const sh = shapeById(p.shapeId);
            return '<div class="shape-row'+(p.id===state.marker.selectedId?' selected':'')+'" data-pick-placement="'+p.id+'"><span class="swatch" style="background:'+(sh?sh.color:'#888')+'"></span><span class="name">'+(sh?sh.label:'(missing piece)')+(p.mirror?' ⇄':'')+(p.rot?' '+p.rot+'°':'')+'</span><button class="del" data-del-placement="'+p.id+'">✕</button></div>';
          }).join('')+'</div>'
        : '<div class="empty-hint">Nothing placed yet — add a piece above to start nesting.</div>';
      html += panelCardHTML('Placed on marker', placedHtml, {badge: state.marker.placements.length});
      const selP = state.marker.selectedId ? markerPlacementById(state.marker.selectedId) : null;
      if(selP){
        html += panelCardHTML('Selected piece',
          '<div class="field"><label>Rotation (°)</label><input type="number" step="1" id="placementRot" value="'+selP.rot+'"></div>'+
          '<div class="btn-row"><button class="btn" id="rotL90">↺ 90°</button><button class="btn" id="rotR90">↻ 90°</button></div>'+
          '<label class="check-row"><input type="checkbox" id="placementMirror" '+(selP.mirror?'checked':'')+'><span>Mirror (flip)</span></label>'+
          '<div class="btn-row"><button class="btn" id="duplicatePlacement">Duplicate</button><button class="btn danger" id="deletePlacementBtn">Delete</button></div>');
      }
      html += panelCardHTML('Plot &amp; export',
        '<button class="btn primary" id="exportMarkerPdfBtn">Export Marker PDF</button>'+
        '<button class="btn" id="exportMarkerHpglBtn">Export Cut Path (.plt / HPGL)</button>'+
        '<button class="btn danger" id="resetMarkerBtn">Clear marker layout</button>');
    } else if(state.tool === 'delete'){
      html += panelCardHTML('Delete', '<div class="empty-hint">Click a vertex on the canvas to remove that point, or click a piece body/line to delete the whole piece.</div>',
        {hint:'Removes the clicked vertex or entire piece.'}) + piecesCardHTML();
    }
    const activeToolDef = TOOL_BY_ID[ribbonActiveToolId()] || TOOL_BY_ID[state.tool];
    const toolLabel = activeToolDef ? activeToolDef.label : (state.tool || '');
    panel.innerHTML = '<div class="panel-properties-head"><span class="panel-properties-label">Properties</span><span class="panel-properties-tool">'+toolLabel+'</span></div><div class="panel-properties-body">'+html+'</div>';
    bindPanelEvents();
  }
  function bindPanelEvents(){
    const panel = document.getElementById('panelBody');
    if(!panel) return;
    if(!panel.dataset.mirrorPanelWire){
      panel.dataset.mirrorPanelWire = '1';
      panel.addEventListener('click', (e)=>{
        if(e.target.closest('#finishMirrorAxis')){ e.preventDefault(); runFinishMirrorAxis(); return; }
        if(e.target.closest('#editMirrorAxis')){ e.preventDefault(); runEditMirrorAxis(); }
      });
    }
    if(!panel.dataset.alignPanelWire){
      panel.dataset.alignPanelWire = '1';
      panel.addEventListener('click', (e)=>{
        const preset = e.target.closest('[data-align-preset]');
        if(preset){
          e.preventDefault();
          const deg = parseFloat(preset.getAttribute('data-align-preset'))||0;
          state.alignSel.targetDeg = deg;
          const inp = document.getElementById('alignTargetDeg');
          if(inp) inp.value = String(deg);
          render();
          return;
        }
        if(e.target.closest('#doAlign')){
          e.preventDefault();
          const al = state.alignSel;
          const shape = shapeById(al.shapeId);
          const inp = document.getElementById('alignTargetDeg');
          const target = parseFloat(inp && inp.value ? inp.value : al.targetDeg) || 0;
          if(!shape) return;
          al.targetDeg = target;
          let ok = false;
          if(al.cutlineIndex!=null) ok = applyAlignCutlineToDegrees(shape, al.cutlineIndex, target);
          else if(al.edgeIndex!=null) ok = applyAlignEdgeToDegrees(shape, al.edgeIndex, target);
          if(!ok){ const el = document.getElementById('statSel'); if(el) el.textContent = 'Align — already at '+target+'° (or no line selected)'; }
          else state.selectedShapeId = shape.id;
          render();
          return;
        }
        if(e.target.closest('#resetAlignEdge')){
          e.preventDefault();
          state.alignSel.edgeIndex = null;
          state.alignSel.cutlineIndex = null;
          state.selectedEdge = null;
          render();
        }
      });
    }
    wirePanelInfoTooltips(panel);
    panel.querySelectorAll('details[data-grade-sec]').forEach(det=>{
      det.addEventListener('toggle', ()=>{
        const k = det.getAttribute('data-grade-sec');
        if(k) gradeSecOpen[k] = det.open;
      });
    });
    panel.querySelectorAll('.panel-section-details summary .panel-info-btn').forEach(btn=>{
      btn.addEventListener('click', (e)=>{ e.preventDefault(); e.stopPropagation(); });
    });
    const openGradingFromEdge = document.getElementById('openGradingFromEdge');
    if(openGradingFromEdge) openGradingFromEdge.addEventListener('click', ()=>{
      ribbonTab = 'production';
      rightPanelTab = 'grading';
      selectTool('grade');
    });
    const openGradingFromButton = document.getElementById('openGradingFromButton');
    if(openGradingFromButton) openGradingFromButton.addEventListener('click', ()=>{
      if(state.buttonSel.shapeId != null && state.buttonSel.selectedIdx != null){
        state.selectedShapeId = state.buttonSel.shapeId;
        state.selectedGradeButton = state.buttonSel.selectedIdx;
        state.selectedPointIndex = null;
        clearGradeMultiCorners();
      }
      ribbonTab = 'production';
      rightPanelTab = 'grading';
      selectTool('grade');
    });
    panel.querySelectorAll('[data-pick-shape]').forEach(el=>el.addEventListener('click', ()=>{
      const id = +el.getAttribute('data-pick-shape');
      if(state.tool==='transform'){
        state.transformSel.shapeId = id;
        state.transformSel.pivotIdx = null;
        state.selectedShapeId = id;
        state.selectedPointIndex = null;
        state.selectedEdge = null;
      } else if(state.tool==='align'){
        state.alignSel.shapeId = id;
        state.alignSel.edgeIndex = null;
        state.alignSel.cutlineIndex = null;
        state.selectedShapeId = id;
        state.selectedPointIndex = null;
        state.selectedEdge = null;
      } else {
        applyShapeSelection(id);
      }
      render();
    }));
    panel.querySelectorAll('[data-del-shape]').forEach(el=>el.addEventListener('click', (e)=>{
      e.stopPropagation();
      const id=+el.getAttribute('data-del-shape');
      state.shapes = state.shapes.filter(s=>s.id!==id);
      if(state.selectedShapeId===id){ state.selectedShapeId=null; state.selectedPointIndex=null; }
      render();
    }));

    panel.querySelectorAll('[data-pick-guide]').forEach(el=>el.addEventListener('click', ()=>{ state.selectedGuideId=+el.getAttribute('data-pick-guide'); render(); }));
    panel.querySelectorAll('[data-del-guide]').forEach(el=>el.addEventListener('click', (e)=>{
      e.stopPropagation();
      const id=+el.getAttribute('data-del-guide');
      state.guides = state.guides.filter(g=>g.id!==id);
      if(state.selectedGuideId===id) state.selectedGuideId=null;
      render();
    }));
    const addVGuide = document.getElementById('addVGuide');
    if(addVGuide) addVGuide.addEventListener('click', ()=>{
      let pos = view.x+view.w/2;
      if(state.snapEnabled) pos = snapToGrid1D(pos);
      const ng = {id:uid(), type:'v', pos};
      state.guides.push(ng); state.selectedGuideId=ng.id; render();
    });
    const addHGuide = document.getElementById('addHGuide');
    if(addHGuide) addHGuide.addEventListener('click', ()=>{
      let pos = view.y+view.h/2;
      if(state.snapEnabled) pos = snapToGrid1D(pos);
      const ng = {id:uid(), type:'h', pos};
      state.guides.push(ng); state.selectedGuideId=ng.id; render();
    });
    const applyGuidePos = document.getElementById('applyGuidePos');
    if(applyGuidePos) applyGuidePos.addEventListener('click', ()=>{
      const gd = state.guides.find(g=>g.id===state.selectedGuideId);
      if(!gd) return;
      const v = parseFloat(document.getElementById('guidePos').value)||0;
      gd.pos += cmToPx(v);
      render();
    });
    const deleteGuide = document.getElementById('deleteGuide');
    if(deleteGuide) deleteGuide.addEventListener('click', ()=>{
      state.guides = state.guides.filter(g=>g.id!==state.selectedGuideId);
      state.selectedGuideId=null; render();
    });
    const clearGuideSel = document.getElementById('clearGuideSel');
    if(clearGuideSel) clearGuideSel.addEventListener('click', ()=>{ state.selectedGuideId=null; render(); });

    const useX=document.getElementById('useX'), useY=document.getElementById('useY');
    if(useX) useX.addEventListener('change', ()=>{ state.applyForm.useX=useX.checked; render(); });
    if(useY) useY.addEventListener('change', ()=>{ state.applyForm.useY=useY.checked; render(); });
    const applyPt = document.getElementById('applyPt');
    if(applyPt) applyPt.addEventListener('click', ()=>{
      const shape = shapeById(state.selectedShapeId);
      if(!shape || state.selectedPointIndex===null) return;
      const p = {...shape.points[state.selectedPointIndex]};
      if(state.applyForm.useX) p.x += cmToPx(parseFloat(document.getElementById('ptX').value)||0);
      if(state.applyForm.useY) p.y += cmToPx(parseFloat(document.getElementById('ptY').value)||0);
      shape.points[state.selectedPointIndex] = p;
      render();
    });
    const deleteMulti = document.getElementById('deleteMulti');
    if(deleteMulti) deleteMulti.addEventListener('click', ()=>{
      state.shapes = state.shapes.filter(s=>!state.multiSelect.includes(s.id));
      state.multiSelect=[]; render();
    });
    const clearMulti = document.getElementById('clearMulti');
    if(clearMulti) clearMulti.addEventListener('click', ()=>{ state.multiSelect=[]; render(); });
    const deleteSelectedCutline = document.getElementById('deleteSelectedCutline');
    if(deleteSelectedCutline) deleteSelectedCutline.addEventListener('click', ()=>{
      const sel = state.selectedCutlineSeg || state.selectedCutline;
      if(!sel) return;
      const s = shapeById(sel.shapeId);
      if(s) s.internalLines.splice(sel.li,1);
      state.selectedCutline = null;
      state.selectedCutlineSeg = null;
      render();
    });
    const clearCutlineSel = document.getElementById('clearCutlineSel');
    if(clearCutlineSel) clearCutlineSel.addEventListener('click', ()=>{ state.selectedCutline=null; state.selectedCutlineSeg=null; render(); });
    panel.querySelectorAll('[data-cutseg-edit]').forEach(el=>el.addEventListener('click', ()=>{
      if(!state.selectedCutline) return;
      const si = +el.getAttribute('data-cutseg-edit');
      state.selectedCutlineSeg = {shapeId: state.selectedCutline.shapeId, li: state.selectedCutline.li, si};
      render();
    }));
    panel.querySelectorAll('[data-cutseg-toggle]').forEach(el=>el.addEventListener('click', ()=>{
      const s = shapeById(state.selectedCutline.shapeId);
      const cline = s.internalLines[state.selectedCutline.li];
      const si = +el.getAttribute('data-cutseg-toggle');
      toggleCutlineSegmentCurve(s, state.selectedCutline.li, si);
      state.selectedCutlineSeg = {shapeId: state.selectedCutline.shapeId, li: state.selectedCutline.li, si};
      render();
    }));
    const toggleCutlineSegCurve = document.getElementById('toggleCutlineSegCurve');
    if(toggleCutlineSegCurve && state.selectedCutlineSeg){
      toggleCutlineSegCurve.addEventListener('click', ()=>{
        const {shapeId, li, si} = state.selectedCutlineSeg;
        const s = shapeById(shapeId);
        if(s) toggleCutlineSegmentCurve(s, li, si);
        render();
      });
    }
    const applyCutlineHandles = document.getElementById('applyCutlineHandles');
    if(applyCutlineHandles && state.selectedCutlineSeg){
      applyCutlineHandles.addEventListener('click', ()=>{
        const {shapeId, li, si} = state.selectedCutlineSeg;
        const s = shapeById(shapeId);
        const line = s && s.internalLines[li];
        if(!line) return;
        const h1x=cmToPx(parseFloat(document.getElementById('cl-h1x').value)||0), h1y=cmToPx(parseFloat(document.getElementById('cl-h1y').value)||0);
        const h2x=cmToPx(parseFloat(document.getElementById('cl-h2x').value)||0), h2y=cmToPx(parseFloat(document.getElementById('cl-h2y').value)||0);
        line.segControl[si] = [{x:h1x,y:h1y},{x:h2x,y:h2y}];
        render();
      });
    }
    const applyCutlineHandleAngles = document.getElementById('applyCutlineHandleAngles');
    if(applyCutlineHandleAngles && state.selectedCutlineSeg){
      applyCutlineHandleAngles.addEventListener('click', ()=>{
        const {shapeId, li, si} = state.selectedCutlineSeg;
        const s = shapeById(shapeId);
        if(!s) return;
        const h1a = document.getElementById('cl-h1angle');
        const h2a = document.getElementById('cl-h2angle');
        if(h1a) applyCutlineCurveHandleRelativeUiAngle(s, li, si, 0, parseFloat(h1a.value) || 0);
        if(h2a) applyCutlineCurveHandleRelativeUiAngle(s, li, si, 1, parseFloat(h2a.value) || 0);
        render();
      });
    }
    ['cl-h1angle','cl-h2angle'].forEach((id, idx)=>{
      const el = document.getElementById(id);
      if(!el || !state.selectedCutlineSeg) return;
      el.addEventListener('change', ()=>{
        const {shapeId, li, si} = state.selectedCutlineSeg;
        const s = shapeById(shapeId);
        if(!s) return;
        applyCutlineCurveHandleRelativeUiAngle(s, li, si, idx, parseFloat(el.value) || 0);
        render();
      });
    });
    panel.querySelectorAll('[data-cutline-handle-angle]').forEach(btn=>{
      btn.addEventListener('click', ()=>{
        if(!state.selectedCutlineSeg) return;
        const {shapeId, li, si} = state.selectedCutlineSeg;
        const s = shapeById(shapeId);
        if(!s) return;
        const angleDeg = Number(btn.getAttribute('data-cutline-handle-angle'));
        const which = btn.getAttribute('data-cutline-handle-which') || 'both';
        if(which === 'both') applyBothCutlineCurveHandleRelativeAngles(s, li, si, angleDeg);
        else applyCutlineCurveHandleRelativeAngle(s, li, si, +which, curveHandleRelativeAngleFromButton(angleDeg));
        render();
      });
    });
    const resetCutlineHandles = document.getElementById('resetCutlineHandles');
    if(resetCutlineHandles && state.selectedCutlineSeg){
      resetCutlineHandles.addEventListener('click', ()=>{
        const {shapeId, li, si} = state.selectedCutlineSeg;
        const s = shapeById(shapeId);
        const line = s && s.internalLines[li];
        if(!line) return;
        const [ea, eb] = cutlineSegmentEndpoints(line, si);
        line.segControl[si] = straightCubicControls(ea, eb);
        render();
      });
    }
    const toFront=document.getElementById('toFront'), toBack=document.getElementById('toBack');
    if(toFront) toFront.addEventListener('click', ()=>{
      const i = state.shapes.findIndex(s=>s.id===state.selectedShapeId);
      if(i>-1){ const [s]=state.shapes.splice(i,1); state.shapes.push(s); render(); }
    });
    if(toBack) toBack.addEventListener('click', ()=>{
      const i = state.shapes.findIndex(s=>s.id===state.selectedShapeId);
      if(i>-1){ const [s]=state.shapes.splice(i,1); state.shapes.unshift(s); render(); }
    });
    const pieceLabel = document.getElementById('pieceLabel');
    if(pieceLabel){
      pieceLabel.addEventListener('input', ()=>{
        const shape = shapeById(state.selectedShapeId);
        if(!shape || !pieceLabel.value.trim()) return;
        shape.label = pieceLabel.value;
        shape.customLabelSet = true;
        syncShapeLabelDOM(shape);
      });
      pieceLabel.addEventListener('change', ()=>{
        const shape = shapeById(state.selectedShapeId);
        if(!shape) return;
        if(!pieceLabel.value.trim()){
          pieceLabel.value = shape.label;
          return;
        }
        shape.label = pieceLabel.value;
        shape.customLabelSet = true;
        render();
      });
    }
    function applyInspectorTransform(){
      const shape = shapeById(state.selectedShapeId);
      if(!shape || !shape.closed) return;
      const bb = getBBox(shape.points);
      const nx = cmToPx(parseFloat(document.getElementById('inspX')?.value)||0);
      const ny = cmToPx(parseFloat(document.getElementById('inspY')?.value)||0);
      const nw = cmToPx(parseFloat(document.getElementById('inspW')?.value)||0);
      const nh = cmToPx(parseFloat(document.getElementById('inspH')?.value)||0);
      translateShape(shape, nx - bb.x, ny - bb.y);
      scaleShapeToBBox(shape, {x:nx, y:ny, w:nw, h:nh}, state.inspector.anchor, state.inspector.maintainAspect);
      render();
    }
    function applyInspectorAppearance(){
      const shape = shapeById(state.selectedShapeId);
      if(!shape) return;
      const stroke = document.getElementById('inspStroke');
      const fill = document.getElementById('inspFill');
      const lineType = document.getElementById('inspLineType');
      const lineW = document.getElementById('inspLineWidth');
      const op = document.getElementById('inspOpacity');
      if(stroke) shape.color = stroke.value;
      if(fill) shape.fillColor = fill.value;
      if(lineType) shape.lineDash = lineType.value;
      if(lineW) shape.strokeWidth = cmToPx(parseFloat(lineW.value)||0.01);
      if(op) shape.fillOpacity = Math.max(0, Math.min(1, (parseFloat(op.value)||0) / 100));
      render();
    }
    const inspMaintain = document.getElementById('inspMaintain');
    if(inspMaintain) inspMaintain.addEventListener('change', ()=>{
      state.inspector.maintainAspect = inspMaintain.checked;
    });
    panel.querySelectorAll('.anchor-btn[data-anchor]').forEach(btn=>{
      btn.addEventListener('click', ()=>{
        state.inspector.anchor = btn.getAttribute('data-anchor');
        panel.querySelectorAll('.anchor-btn').forEach(b=>b.classList.toggle('active', b===btn));
      });
    });
    ['inspX','inspY','inspW','inspH'].forEach(id=>{
      const el = document.getElementById(id);
      if(el) el.addEventListener('change', applyInspectorTransform);
    });
    ['inspStroke','inspFill','inspLineType','inspLineWidth'].forEach(id=>{
      const el = document.getElementById(id);
      if(el) el.addEventListener('change', applyInspectorAppearance);
    });
    const inspOpacity = document.getElementById('inspOpacity');
    if(inspOpacity){
      inspOpacity.addEventListener('input', ()=>{
        const v = document.querySelector('.insp-opacity-val');
        if(v) v.textContent = inspOpacity.value + '%';
        applyInspectorAppearance();
      });
    }
    const duplicatePiece = document.getElementById('duplicatePiece');
    if(duplicatePiece) duplicatePiece.addEventListener('click', ()=> duplicateSelectedShape());
    const flipH=document.getElementById('flipH'), flipV=document.getElementById('flipV');
    if(flipH) flipH.addEventListener('click', ()=>{ flipShapeAxis(shapeById(state.selectedShapeId),'h'); render(); });
    if(flipV) flipV.addEventListener('click', ()=>{ flipShapeAxis(shapeById(state.selectedShapeId),'v'); render(); });
    const dirNext=document.getElementById('dirNext'), dirPrev=document.getElementById('dirPrev');
    if(dirNext) dirNext.addEventListener('click', ()=>{ state.insertForm.dirRef='next'; render(); });
    if(dirPrev) dirPrev.addEventListener('click', ()=>{ state.insertForm.dirRef='prev'; render(); });
    const insPt = document.getElementById('insPt');
    if(insPt) insPt.addEventListener('click', ()=>{
      const shape = shapeById(state.selectedShapeId);
      if(!shape || state.selectedPointIndex===null) return;
      const dcm = Math.max(0, parseFloat(document.getElementById('insDist').value)||0);
      state.insertForm.distance = dcm;
      const baseIdx = state.selectedPointIndex;
      const distPx = cmToPx(dcm);
      const dir = state.insertForm.dirRef||'next';
      const ins = insertPointAlongBoundaryFromVertex(shape, baseIdx, distPx, dir);
      const n = shape.points.length;
      const prevEdge = shape.closed ? (baseIdx-1+n)%n : Math.max(0, baseIdx-1);
      if(dir==='next' && ins.edgeIdx===baseIdx) state.selectedPointIndex = baseIdx;
      else if(dir==='prev' && ins.edgeIdx===prevEdge) state.selectedPointIndex = baseIdx + 1;
      else state.selectedPointIndex = ins.newPointIndex;
      render();
    });
    const delPt = document.getElementById('delPt');
    if(delPt) delPt.addEventListener('click', ()=>{
      const shape = shapeById(state.selectedShapeId);
      if(!shape || state.selectedPointIndex===null) return;
      deletePointAt(shape, state.selectedPointIndex);
      render();
    });
    const toggleCurve = document.getElementById('toggleCurve');
    if(toggleCurve) toggleCurve.addEventListener('click', ()=>{
      const shape = shapeById(state.selectedEdge.shapeId);
      toggleShapeEdgeCurve(shape, state.selectedEdge.index);
      render();
    });

    const applyHandles = document.getElementById('applyHandles');
    if(applyHandles) applyHandles.addEventListener('click', ()=>{
      const shape = shapeById(state.selectedEdge.shapeId); const i = state.selectedEdge.index;
      const h1x=cmToPx(parseFloat(document.getElementById('h1x').value)||0), h1y=cmToPx(parseFloat(document.getElementById('h1y').value)||0);
      const h2x=cmToPx(parseFloat(document.getElementById('h2x').value)||0), h2y=cmToPx(parseFloat(document.getElementById('h2y').value)||0);
      shape.segControl[i] = [{x:h1x,y:h1y},{x:h2x,y:h2y}];
      render();
    });
    const applyHandleAngles = document.getElementById('applyHandleAngles');
    if(applyHandleAngles) applyHandleAngles.addEventListener('click', ()=>{
      const shape = shapeById(state.selectedEdge.shapeId);
      if(!shape || !state.selectedEdge) return;
      const i = state.selectedEdge.index;
      const h1a = document.getElementById('h1angle');
      const h2a = document.getElementById('h2angle');
      if(h1a) applyCurveHandleRelativeUiAngle(shape, i, 0, parseFloat(h1a.value) || 0);
      if(h2a) applyCurveHandleRelativeUiAngle(shape, i, 1, parseFloat(h2a.value) || 0);
      render();
    });
    ['h1angle','h2angle'].forEach((id, idx)=>{
      const el = document.getElementById(id);
      if(!el) return;
      el.addEventListener('change', ()=>{
        if(!state.selectedEdge) return;
        const shape = shapeById(state.selectedEdge.shapeId);
        if(!shape) return;
        applyCurveHandleRelativeUiAngle(shape, state.selectedEdge.index, idx, parseFloat(el.value) || 0);
        render();
      });
    });
    document.querySelectorAll('[data-handle-angle]').forEach(btn=>{
      btn.addEventListener('click', ()=>{
        if(!state.selectedEdge) return;
        const angleDeg = Number(btn.getAttribute('data-handle-angle'));
        const which = btn.getAttribute('data-handle-which') || 'both';
        const shape = shapeById(state.selectedEdge.shapeId);
        if(!shape) return;
        const i = state.selectedEdge.index;
        if(which === 'both') applyBothCurveHandleRelativeAngles(shape, i, angleDeg);
        else applyCurveHandleRelativeAngle(shape, i, +which, curveHandleRelativeAngleFromButton(angleDeg));
        render();
      });
    });
    const resetHandles = document.getElementById('resetHandles');
    if(resetHandles) resetHandles.addEventListener('click', ()=>{
      const shape = shapeById(state.selectedEdge.shapeId); const i = state.selectedEdge.index;
      const [ea,eb] = edgeEndpoints(shape,i);
      shape.segControl[i] = straightCubicControls(ea,eb);
      render();
    });

    const pieceFabric=document.getElementById('pieceFabric'), pieceCutQty=document.getElementById('pieceCutQty'), piecePly=document.getElementById('piecePly');
    if(pieceFabric) pieceFabric.addEventListener('change', ()=>{ shapeById(state.selectedShapeId).pieceInfo.fabric = pieceFabric.value; render(); });
    if(pieceCutQty) pieceCutQty.addEventListener('change', ()=>{ shapeById(state.selectedShapeId).pieceInfo.cutQty = Math.max(1, parseInt(pieceCutQty.value)||1); render(); });
    if(piecePly) piecePly.addEventListener('change', ()=>{ shapeById(state.selectedShapeId).pieceInfo.ply = Math.max(1, parseInt(piecePly.value)||1); render(); });
    const resetGrainline = document.getElementById('resetGrainline');
    if(resetGrainline) resetGrainline.addEventListener('click', ()=>{
      const shape = shapeById(state.selectedShapeId);
      if(!shape || !shape.closed) return;
      shape.grainline = defaultGrainline(shape.points);
      render();
    });
    const resetGrainlineH = document.getElementById('resetGrainlineH');
    if(resetGrainlineH) resetGrainlineH.addEventListener('click', ()=>{
      const shape = shapeById(state.selectedShapeId);
      if(!shape || !shape.closed) return;
      shape.grainline = defaultGrainlineHorizontal(shape.points);
      render();
    });

    panel.querySelectorAll('[data-notch-type]').forEach(btn=>btn.addEventListener('click', ()=>{
      state.notchForm.type = btn.getAttribute('data-notch-type');
      render();
    }));
    const matchSeamDepth = document.getElementById('matchSeamDepth');
    if(matchSeamDepth) matchSeamDepth.addEventListener('click', (ev)=>{
      ev.preventDefault();
      const s = shapeById(state.selectedEdge.shapeId);
      const i = state.selectedEdge.index;
      if(s.edgeSeam[i]){ state.notchForm.depth = pxToCm(s.edgeSeam[i]); render(); }
    });
    panel.querySelectorAll('[data-match-notch]').forEach(el=>el.addEventListener('click', (ev)=>{
      ev.preventDefault();
      const s = shapeById(state.selectedEdge.shapeId);
      const i = state.selectedEdge.index;
      if(!s.edgeSeam[i]) return;
      s.notches[+el.getAttribute('data-match-notch')].depth = s.edgeSeam[i];
      render();
    }));
    const matchAllNotchDepths = document.getElementById('matchAllNotchDepths');
    if(matchAllNotchDepths) matchAllNotchDepths.addEventListener('click', ()=>{
      const s = shapeById(state.selectedEdge.shapeId);
      const i = state.selectedEdge.index;
      if(!s.edgeSeam[i]) return;
      s.notches.forEach(nt=>{ if(nt.edgeIndex===i) nt.depth = s.edgeSeam[i]; });
      render();
    });
    const cancelEditNotch = document.getElementById('cancelEditNotch');
    if(cancelEditNotch) cancelEditNotch.addEventListener('click', (ev)=>{ ev.preventDefault(); state.editingNotch=null; state.editingNotchGradeSize=null; render(); });
    panel.querySelectorAll('[data-edit-notch]').forEach(el=>el.addEventListener('click', (ev)=>{
      ev.preventDefault();
      const s = shapeById(state.selectedEdge.shapeId);
      const ni = +el.getAttribute('data-edit-notch');
      const nt = s.notches[ni];
      if(!nt) return;
      state.editingNotch = {shapeId:s.id, index:ni};
      state.editingNotchGradeSize = state.baseSizeIndex;
      state.selectedEdge = {shapeId:s.id, index:nt.edgeIndex};
      state.selectedShapeId = s.id;
      syncNotchFormForEditTarget(s, nt);
      render();
    }));
    function activeNotchEditRef(){
      if(!state.editingNotch) return null;
      const s = shapeById(state.editingNotch.shapeId);
      if(!s || !s.notches[state.editingNotch.index]) return null;
      return state.editingNotch;
    }
    function commitNotchFromPanel(fromEnd){
      const distFromChosenEnd = Math.max(0, parseFloat(document.getElementById('notchDist').value)||0);
      const depth = cmToPx(parseFloat(document.getElementById('notchDepth').value)||0.6);
      const type = state.notchForm.type||'v';
      const widthInput = document.getElementById('notchWidth');
      const widthCm = widthInput ? (parseFloat(widthInput.value)||0.25) : state.notchForm.width;
      const width = cmToPx(widthCm);
      state.notchForm = {dist:distFromChosenEnd, depth: pxToCm(depth), width: widthCm, type};
      const editRef = activeNotchEditRef();
      if(editRef){
        const s = shapeById(editRef.shapeId);
        const nt = s.notches[editRef.index];
        const i = nt.edgeIndex;
        const edgeLenCm = pxToCm(edgeArcLengthPx(s,i));
        const alongCm = fromEnd
          ? Math.max(0, Math.min(edgeLenCm, edgeLenCm - distFromChosenEnd))
          : Math.min(edgeLenCm, distFromChosenEnd);
        const gsi = state.editingNotchGradeSize != null ? state.editingNotchGradeSize : state.baseSizeIndex;
        applyNotchDistanceForSize(s, nt, gsi, alongCm);
        nt.depth = depth;
        nt.width = width;
        nt.type = type;
        state.selectedEdge = {shapeId:s.id, index:i};
        state.selectedShapeId = s.id;
      } else {
        if(!state.selectedEdge){ render(); return; }
        const s = shapeById(state.selectedEdge.shapeId);
        const i = state.selectedEdge.index;
        const edgeLenCm = pxToCm(edgeArcLengthPx(s,i));
        const alongCm = fromEnd
          ? Math.max(0, Math.min(edgeLenCm, edgeLenCm - distFromChosenEnd))
          : Math.min(edgeLenCm, distFromChosenEnd);
        const t = tFromArcLengthPx(s, i, cmToPx(alongCm));
        s.notches.push({edgeIndex:i, t, depth, width, type, distGrade: emptyNotchDistGrade()});
      }
      state.editingNotch = null;
      state.editingNotchGradeSize = null;
      render();
    }
    const addNotchFromLeft = document.getElementById('addNotchFromLeft');
    if(addNotchFromLeft) addNotchFromLeft.addEventListener('click', ()=>commitNotchFromPanel(false));
    const addNotchFromRight = document.getElementById('addNotchFromRight');
    if(addNotchFromRight) addNotchFromRight.addEventListener('click', ()=>commitNotchFromPanel(true));
    panel.querySelectorAll('[data-rm-notch]').forEach(el=>el.addEventListener('click', ()=>{
      const s = shapeById(+el.getAttribute('data-rm-notch-shape'));
      s.notches.splice(+el.getAttribute('data-rm-notch'),1);
      state.editingNotch = null;
      state.editingNotchGradeSize = null; // indices shift after a delete, so drop any in-progress edit
      render();
    }));

    const doBlend = document.getElementById('doBlend');
    if(doBlend) doBlend.addEventListener('click', ()=>{
      const bsel = state.blendSelection;
      const s = shapeById(bsel.shapeId);
      let [i1,i2] = bsel.indices;
      if(i1>i2){ const t=i1; i1=i2; i2=t; }
      for(let i=i1;i<i2;i++){
        const P0 = s.points[i-1] ?? s.points[i];
        const P1 = s.points[i];
        const P2 = s.points[i+1];
        const P3 = s.points[i+2] ?? s.points[i+1];
        const C1 = {x:P1.x+(P2.x-P0.x)/6, y:P1.y+(P2.y-P0.y)/6};
        const C2 = {x:P2.x-(P3.x-P1.x)/6, y:P2.y-(P3.y-P1.y)/6};
        s.segCurve[i] = true;
        s.segControl[i] = [C1,C2];
      }
      state.blendSelection = {shapeId:null, indices:[]};
      render();
    });
    const resetBlend = document.getElementById('resetBlend');
    if(resetBlend) resetBlend.addEventListener('click', ()=>{ state.blendSelection={shapeId:null,indices:[]}; render(); });

    const distributePointCount = document.getElementById('distributePointCount');
    if(distributePointCount) distributePointCount.addEventListener('change', ()=>{
      const v = parseInt(distributePointCount.value, 10);
      state.distributeSel.pointCount = Number.isFinite(v) && v>=1 ? v : 1;
      render();
    });
    const doDistribute = document.getElementById('doDistribute');
    if(doDistribute) doDistribute.addEventListener('click', ()=>{
      const ds = state.distributeSel;
      const s = shapeById(ds.shapeId);
      if(!s || ds.indices.length!==2) return;
      const [i0,i1] = ds.indices;
      const added = applyDistributePointsAlongLine(s, i0, i1, ds.pointCount);
      if(!added){
        alert('Could not add points between those corners. Pick two corners on the same edge, or two corners whose connecting line crosses the outline.');
        render();
        return;
      }
      dropMergeHalvesAfterBoundaryEdit(s);
      if(s.fullPatternSource) refreshFullPatternSourcePoints(s);
      clearFullPatternSeamCache(s);
      syncMirroredShapes();
      ds.indices = [];
      render();
    });
    const resetDistribute = document.getElementById('resetDistribute');
    if(resetDistribute) resetDistribute.addEventListener('click', ()=>{
      const n = state.distributeSel.pointCount;
      state.distributeSel = {shapeId:null, indices:[], pointCount:n};
      render();
    });

    const arrayPinOrigin = document.getElementById('arrayPinOrigin');
    if(arrayPinOrigin) arrayPinOrigin.addEventListener('change', ()=>{
      state.arrayForm.pinCanvasOrigin = arrayPinOrigin.checked;
      render();
    });
    const arrayStartX = document.getElementById('arrayStartX');
    const arrayStartY = document.getElementById('arrayStartY');
    const arrayGap = document.getElementById('arrayGap');
    if(arrayStartX) arrayStartX.addEventListener('change', ()=>{ state.arrayForm.startXcm = parseFloat(arrayStartX.value)||0; });
    if(arrayStartY) arrayStartY.addEventListener('change', ()=>{ state.arrayForm.startYcm = parseFloat(arrayStartY.value)||0; });
    if(arrayGap) arrayGap.addEventListener('change', ()=>{ state.arrayForm.gapCm = Math.max(0, parseFloat(arrayGap.value)||0); });
    const arrayRowWidth = document.getElementById('arrayRowWidth');
    const arrayRowGap = document.getElementById('arrayRowGap');
    if(arrayRowWidth) arrayRowWidth.addEventListener('change', ()=>{ state.arrayForm.rowWidthCm = Math.max(1, parseFloat(arrayRowWidth.value)||200); });
    if(arrayRowGap) arrayRowGap.addEventListener('change', ()=>{ state.arrayForm.rowGapCm = Math.max(0, parseFloat(arrayRowGap.value)||0); });
    const arrayOnlySel = document.getElementById('arrayOnlySel');
    if(arrayOnlySel) arrayOnlySel.addEventListener('change', ()=>{ state.arrayForm.onlySelection = arrayOnlySel.checked; render(); });
    const doArray = document.getElementById('doArray');
    if(doArray) doArray.addEventListener('click', ()=>{
      assemblePiecesHorizontalArray();
      const el = document.getElementById('statSel');
      if(el) el.textContent = 'Array: pieces assembled';
      render();
    });

    const rectLen=document.getElementById('rectLen'), rectWid=document.getElementById('rectWid');
    if(rectLen) rectLen.addEventListener('change', ()=>{ state.rectForm.length=parseFloat(rectLen.value)||1; });
    if(rectWid) rectWid.addEventListener('change', ()=>{ state.rectForm.width=parseFloat(rectWid.value)||1; });
    const circleRad = document.getElementById('circleRad');
    if(circleRad) circleRad.addEventListener('change', ()=>{ state.circleForm.radius=parseFloat(circleRad.value)||1; });
    const ellipseRx = document.getElementById('ellipseRx');
    const ellipseRy = document.getElementById('ellipseRy');
    if(ellipseRx) ellipseRx.addEventListener('change', ()=>{ state.ellipseForm.rx=parseFloat(ellipseRx.value)||1; });
    if(ellipseRy) ellipseRy.addEventListener('change', ()=>{ state.ellipseForm.ry=parseFloat(ellipseRy.value)||1; });
    const polySides = document.getElementById('polySides');
    const polyRad = document.getElementById('polyRad');
    if(polySides) polySides.addEventListener('change', ()=>{ state.polygonForm.sides=Math.max(3, Math.min(64, parseInt(polySides.value,10)||3)); });
    if(polyRad) polyRad.addEventListener('change', ()=>{ state.polygonForm.radius=parseFloat(polyRad.value)||1; });

    const segStraight=document.getElementById('segStraight'), segCurveBtn=document.getElementById('segCurve');
    if(segStraight) segStraight.addEventListener('click', ()=>{ if(!state.draw) state.draw=freshDrawBuffer(false); state.draw.curveMode=false; render(); });
    if(segCurveBtn) segCurveBtn.addEventListener('click', ()=>{ if(!state.draw) state.draw=freshDrawBuffer(true); state.draw.curveMode=true; render(); });
    const undoPt=document.getElementById('undoPt');
    if(undoPt) undoPt.addEventListener('click', ()=>{ undoLastDrawPoint(); render(); });
    const polyPinLen=document.getElementById('polyPinLen');
    const polyLenIn=document.getElementById('polyLenIn');
    if(polyPinLen && polyLenIn && state.draw){
      if(!state.draw.poly) state.draw.poly={pinLength:false,pinAngle:false,lengthCm:0,angleDeg:0,angleSnap:'off'};
      polyPinLen.addEventListener('change', ()=>{
        state.draw.poly.pinLength = polyPinLen.checked;
        polyLenIn.disabled = !polyPinLen.checked;
        render();
      });
      polyLenIn.addEventListener('change', ()=>{
        state.draw.poly.lengthCm = parseFloat(polyLenIn.value)||0;
        render();
      });
    }
    const polyPinAng=document.getElementById('polyPinAng');
    const polyAngIn=document.getElementById('polyAngIn');
    if(polyPinAng && polyAngIn && state.draw){
      if(!state.draw.poly) state.draw.poly={pinLength:false,pinAngle:false,lengthCm:0,angleDeg:0,angleSnap:'off'};
      polyPinAng.addEventListener('change', ()=>{
        state.draw.poly.pinAngle = polyPinAng.checked;
        polyAngIn.disabled = !polyPinAng.checked;
        render();
      });
      polyAngIn.addEventListener('change', ()=>{
        state.draw.poly.angleDeg = parseFloat(polyAngIn.value)||0;
        render();
      });
    }
    panel.querySelectorAll('[data-poly-snap]').forEach(btn=>btn.addEventListener('click', ()=>{
      if(!state.draw) return;
      if(!state.draw.poly) state.draw.poly={pinLength:false,pinAngle:false,lengthCm:0,angleDeg:0,angleSnap:'off'};
      state.draw.poly.angleSnap = btn.getAttribute('data-poly-snap');
      render();
    }));
    const finOpen=document.getElementById('finishOpen'), finClosed=document.getElementById('finishClosed');
    if(finOpen) finOpen.addEventListener('click', ()=>{ finishDrawAndContinueDrawing(false); render(); });
    if(finClosed) finClosed.addEventListener('click', ()=>{ finishDrawAndContinueDrawing(true); render(); });

    const resetFold = document.getElementById('resetFold');
    if(resetFold) resetFold.addEventListener('click', ()=>{ state.foldSelection={shapeId:null,indices:[]}; render(); });
    const doFold = document.getElementById('doFold');
    if(doFold) doFold.addEventListener('click', ()=>{
      const fs = state.foldSelection;
      const s = shapeById(fs.shapeId);
      fs.foldError = null;
      if(!s){ fs.foldError='Piece not found.'; render(); return; }
      const iE = adjacentEdgeIndex(s, fs.indices[0], fs.indices[1]);
      if(iE===null){ fs.foldError='Selected points must be adjacent (form a single edge).'; render(); return; }
      s.foldEdge = iE;
      s.edgeSeam[iE] = null; // fold edges are continuous fabric — no seam allowance there
      fs.indices = []; // keep the piece selected so the panel still shows it (and the Unfold option)
      render();
    });
    const doUnfold = document.getElementById('doUnfold');
    if(doUnfold) doUnfold.addEventListener('click', ()=>{
      const s = shapeById(state.foldSelection.shapeId);
      if(s) s.foldEdge = null;
      render();
    });
    const openFoldedPattern = document.getElementById('openFoldedPattern');
    if(openFoldedPattern) openFoldedPattern.addEventListener('click', ()=>{
      const s = shapeById(state.foldSelection.shapeId);
      if(!s || s.foldEdge===null) return;
      const axisA = s.foldEdge, axisB = (s.foldEdge+1)%s.points.length;
      const mirror = buildSyntheticMirror(s, axisA, axisB);
      const merged = buildMergedOpenPattern(s, mirror, axisA, axisB);
      if(!merged){ alert('Could not determine the fold edge.'); return; }
      state.shapes = state.shapes.filter(sh=>sh.id!==s.id);
      state.shapes.push(merged);
      state.foldSelection = {shapeId:null, indices:[]};
      state.selectedShapeId = merged.id;
      render();
    });

    panel.querySelectorAll('[data-fold-side]').forEach(btn=>btn.addEventListener('click', ()=>{
      state.foldCrop.side = btn.getAttribute('data-fold-side');
      render();
    }));
    const resetFoldCrop = document.getElementById('resetFoldCrop');
    if(resetFoldCrop) resetFoldCrop.addEventListener('click', ()=>{ state.foldCrop={shapeId:null,indices:[],side:null}; render(); });
    const doFoldCrop = document.getElementById('doFoldCrop');
    if(doFoldCrop) doFoldCrop.addEventListener('click', ()=>{
      const fc = state.foldCrop;
      const s = shapeById(fc.shapeId);
      fc.foldError = null;
      if(!s || fc.indices.length!==2 || !fc.side){ return; }
      const [i1,i2] = fc.indices;
      if(i1===i2){ fc.foldError='Pick two different points.'; render(); return; }
      const {forward, backward} = foldSets(s, i1, i2);
      const pathBIdx = fc.side==='forward' ? forward : backward;
      if(!pathBIdx.length){ fc.foldError='Pick two points that actually split the piece into two sides.'; render(); return; }
      const n = s.points.length;
      const A = s.points[i1], B = s.points[i2];
      const pathBSet = new Set(pathBIdx);
      const originals = {};
      pathBIdx.forEach(idx=>{ originals[idx] = {...s.points[idx]}; });
      pathBIdx.forEach(idx=>{ s.points[idx] = reflectPoint(originals[idx], A, B); });
      // Every edge whose endpoints straddle the "moving" side always has its OTHER endpoint be one
      // of the two axis points themselves — because the moving side is always the contiguous run of
      // points between the two clicked fold points, so its boundary edges connect right back to them.
      // A point sitting exactly on the fold axis reflects to itself (reflectPoint is a no-op there),
      // so reflecting the whole edge — both anchors and both curve handles — as one rigid transform
      // is always the exact, physically-correct fold shape here, never an approximation. That's what
      // was actually wrong before: this edge was getting a freshly-invented, guessed-at bow instead
      // of its own true mirror image, and the guess could bow the wrong way and self-intersect.
      const origControls = {};
      const sc = segCount(s);
      for(let i=0;i<sc;i++){
        const startFolded = pathBSet.has(i), endFolded = pathBSet.has((i+1)%n);
        if(!startFolded && !endFolded) continue;
        const [ea,eb] = edgeEndpoints(s,i);
        const c = s.segControl[i] || (s.segCurve[i] ? defaultControl(ea,eb) : null);
        if(c){
          origControls[i] = Array.isArray(c) ? [{...c[0]},{...c[1]}] : {...c};
          s.segControl[i] = Array.isArray(c) ? [reflectPoint(c[0],A,B), reflectPoint(c[1],A,B)] : reflectPoint(c,A,B);
        }
      }
      s.foldInfo = {indices: pathBIdx, originals, origControls, axisA:i1, axisB:i2};
      fc.indices = []; fc.side = null; fc.foldError = null;
      render();
    });
    const doUnfoldCrop = document.getElementById('doUnfoldCrop');
    if(doUnfoldCrop) doUnfoldCrop.addEventListener('click', ()=>{
      const s = shapeWithFoldInfo(state.foldCrop.shapeId);
      if(!s || !unfoldFoldedShape(s)) return;
      state.foldCrop = {shapeId:s.id, indices:[], side:null, foldError:null};
      state.selectedShapeId = s.id;
      render();
    });

    const resetSlash = document.getElementById('resetSlash');
    if(resetSlash) resetSlash.addEventListener('click', ()=>{ state.slash={shapeId:null,indices:[],amount:state.slash.amount}; render(); });
    const doSlash = document.getElementById('doSlash');
    if(doSlash) doSlash.addEventListener('click', ()=>{
      const sl = state.slash;
      const shape = shapeById(sl.shapeId);
      const amountCm = parseFloat(document.getElementById('slashAmount').value)||0;
      sl.amount = amountCm;
      let [i1,i2] = sl.indices;
      if(i1===i2 || !shape) return;
      const n = shape.points.length;
      const arcA = []; for(let k=i1;;k=(k+1)%n){ arcA.push(shape.points[k]); if(k===i2) break; }
      const arcBinterior = []; for(let k=(i2+1)%n; k!==i1; k=(k+1)%n){ arcBinterior.push(shape.points[k]); }
      const A=shape.points[i1], B=shape.points[i2];
      const dx=B.x-A.x, dy=B.y-A.y, len=Math.hypot(dx,dy)||1;
      const nx=dy/len, ny=-dx/len;
      const spreadPx = cmToPx(amountCm);
      const shift = {x:nx*spreadPx, y:ny*spreadPx};
      const arcBtranslated = arcBinterior.map(p=>({x:p.x+shift.x,y:p.y+shift.y}));
      const bTranslated = {x:B.x+shift.x,y:B.y+shift.y};
      const aTranslated = {x:A.x+shift.x,y:A.y+shift.y};
      const newPoints = arcA.concat([bTranslated], arcBtranslated, [aTranslated]);
      const ns = newShape(newPoints, true);
      ns.label = shape.label; ns.color = shape.color; ns.pieceInfo = {...shape.pieceInfo};
      state.shapes = state.shapes.filter(s=>s.id!==shape.id);
      state.shapes.push(ns);
      state.slash = {shapeId:null, indices:[], amount:amountCm};
      state.selectedShapeId = ns.id;
      render();
    });

    const resetSplit = document.getElementById('resetSplit');
    if(resetSplit) resetSplit.addEventListener('click', ()=>{ state.split={shapeId:null,startIdx:null,endIdx:null,midPoints:[],curveFlags:[],curveMode:false}; render(); });
    const splitSegStraight = document.getElementById('splitSegStraight'), splitSegCurve = document.getElementById('splitSegCurve');
    if(splitSegStraight) splitSegStraight.addEventListener('click', ()=>{ state.split.curveMode=false; render(); });
    if(splitSegCurve) splitSegCurve.addEventListener('click', ()=>{ state.split.curveMode=true; render(); });
    const undoSplitPt = document.getElementById('undoSplitPt');
    if(undoSplitPt) undoSplitPt.addEventListener('click', ()=>{
      const sp = state.split;
      if(sp.midPoints.length){ sp.midPoints.pop(); sp.curveFlags.pop(); }
      render();
    });
    const doSplit = document.getElementById('doSplit');
    if(doSplit) doSplit.addEventListener('click', ()=>{
      const sp = state.split;
      const shape = shapeById(sp.shapeId);
      const i1 = sp.startIdx, i2 = sp.endIdx;
      if(!shape || i1===null || i2===null || i1===i2) return;
      const n = shape.points.length;
      const arcA = []; for(let k=i1;;k=(k+1)%n){ arcA.push(shape.points[k]); if(k===i2) break; }
      const arcB = []; for(let k=i2;;k=(k+1)%n){ arcB.push(shape.points[k]); if(k===i1) break; }
      const mid = sp.midPoints;
      const cf = sp.curveFlags; // length = mid.length+1, one per cut segment

      // carry the ORIGINAL shape's curve data forward for the edges each arc inherits from it —
      // walking arcA/arcB above visits the same original edges in the same order, so this just
      // reads shape.segCurve/segControl in step. Only the brand-new cut-line segments (cf) should
      // start fresh; the inherited edges must keep whatever curve they already had.
      const cloneControl = c => c==null ? null : (Array.isArray(c) ? [{...c[0]},{...c[1]}] : {...c});
      const arcSegData = (startIdx, len)=>{
        const curves=[], controls=[];
        let k = startIdx;
        for(let j=0;j<len;j++){
          curves.push(!!shape.segCurve[k]);
          controls.push(cloneControl(shape.segControl[k]));
          k=(k+1)%n;
        }
        return {curves, controls};
      };
      const arcAData = arcSegData(i1, arcA.length-1);
      const arcBData = arcSegData(i2, arcB.length-1);

      const pieceAPoints = arcA.concat(mid.slice().reverse());
      const pieceA = newShape(pieceAPoints, true);
      pieceA.independentSelect = true;
      pieceA.segCurve = arcAData.curves.concat(cf.slice().reverse());
      pieceA.segControl = arcAData.controls.concat(cf.slice().reverse().map(()=>null));

      const pieceBPoints = arcB.concat(mid);
      const pieceB = newShape(pieceBPoints, true);
      pieceB.independentSelect = true;
      pieceB.segCurve = arcBData.curves.concat(cf.slice());
      pieceB.segControl = arcBData.controls.concat(cf.map(()=>null));

      const splitEps = cmToPxAbs(0.04);
      dedupeClosedMergeRing(pieceA.points, pieceA.segCurve, pieceA.segControl, pieceA.edgeSeam, pieceA.pointGrades, pieceA.cornerStyles, splitEps);
      dedupeClosedMergeRing(pieceB.points, pieceB.segCurve, pieceB.segControl, pieceB.edgeSeam, pieceB.pointGrades, pieceB.cornerStyles, splitEps);
      padClosedShapeSegments(pieceA);
      padClosedShapeSegments(pieceB);

      pieceA.label = shape.label+' A'; pieceB.label = shape.label+' B';
      pieceA.color = shape.color; pieceB.color = shape.color;
      state.shapes = state.shapes.filter(s=>s.id!==shape.id);
      state.shapes.push(pieceA, pieceB);
      state.split = {shapeId:null, startIdx:null, endIdx:null, midPoints:[], curveFlags:[], curveMode:false};
      state.selectedShapeId = pieceA.id;
      render();
    });

    const applyOffsetEdge = document.getElementById('applyOffsetEdge');
    if(applyOffsetEdge) applyOffsetEdge.addEventListener('click', ()=>{
      const se = state.selectedEdge;
      const of = state.offsetSel;
      if(!se || se.shapeId !== of.shapeId) return;
      const i = se.index;
      const cm = parseFloat(document.getElementById('offsetEdgeVal').value);
      if(!isNaN(cm)) of.edgeAmounts[i] = cmToPx(cm);
      render();
    });
    const removeOffsetEdge = document.getElementById('removeOffsetEdge');
    if(removeOffsetEdge) removeOffsetEdge.addEventListener('click', ()=>{
      const se = state.selectedEdge;
      if(!se) return;
      delete state.offsetSel.edgeAmounts[se.index];
      render();
    });
    const applyOffsetRange = document.getElementById('applyOffsetRange');
    if(applyOffsetRange) applyOffsetRange.addEventListener('click', ()=>{
      const of = state.offsetSel;
      const s = shapeById(of.shapeId);
      const cm = parseFloat(document.getElementById('offsetRangeVal').value);
      if(s && !isNaN(cm)){
        const edges = offsetRangeEdgeIndices(s, of.rangeIndices[0], of.rangeIndices[1]);
        edges.forEach(i=> of.edgeAmounts[i] = cmToPx(cm));
      }
      of.rangeIndices = [];
      render();
    });
    const resetOffsetRange = document.getElementById('resetOffsetRange');
    if(resetOffsetRange) resetOffsetRange.addEventListener('click', ()=>{ state.offsetSel.rangeIndices=[]; render(); });
    const clearOffsetAmounts = document.getElementById('clearOffsetAmounts');
    if(clearOffsetAmounts) clearOffsetAmounts.addEventListener('click', ()=>{ state.offsetSel.edgeAmounts={}; render(); });
    const offsetUniformVal = document.getElementById('offsetUniformVal');
    if(offsetUniformVal) offsetUniformVal.addEventListener('change', ()=>{
      const cm = parseFloat(offsetUniformVal.value);
      if(!isNaN(cm)) state.offsetSel.uniformCm = cm;
      render();
    });
    const applyOffsetAll = document.getElementById('applyOffsetAll');
    if(applyOffsetAll) applyOffsetAll.addEventListener('click', ()=>{
      const of = state.offsetSel;
      const s = shapeById(of.shapeId);
      const cm = parseFloat(document.getElementById('offsetUniformVal')?.value);
      if(!s || isNaN(cm)) return;
      const px = cmToPx(cm);
      const sc = segCount(s);
      of.edgeAmounts = {};
      for(let i=0;i<sc;i++) of.edgeAmounts[i] = px;
      render();
    });
    const doOffset = document.getElementById('doOffset');
    if(doOffset) doOffset.addEventListener('click', ()=>{
      const of = state.offsetSel;
      const shape = shapeById(of.shapeId);
      if(!shape) return;
      const sc = segCount(shape);
      let edgeAmounts = []; for(let i=0;i<sc;i++) edgeAmounts.push(of.edgeAmounts[i]||0);
      const anySet = edgeAmounts.some(amt=>Math.abs(amt) >= 0.5);
      if(!anySet){
        const cm = parseFloat(document.getElementById('offsetUniformVal')?.value);
        if(isNaN(cm) || Math.abs(cm) < 0.001){
          alert('Set an offset on at least one edge, or enter a non-zero amount under “Offset all edges”.');
          return;
        }
        const px = cmToPx(cm);
        edgeAmounts = edgeAmounts.map(()=>px);
      }
      padClosedShapeSegments(shape);
      const built = buildOffsetShapeData(shape, edgeAmounts);
      if(!built || !built.points || built.points.length < 2){
        alert('Offset did not produce a valid outline — set at least one edge amount and try again.');
        return;
      }
      const ns = newShape(built.points, shape.closed);
      ns.segCurve = built.segCurve;
      ns.segControl = built.segControl;
      ns.cornerStyles = built.cornerStyles;
      padClosedShapeSegments(ns);
      if(shape.grainline){
        const c = centroid(shape.points);
        const c2 = centroid(built.points);
        const dx = c2.x - c.x, dy = c2.y - c.y;
        ns.grainline = {a:{x:shape.grainline.a.x+dx, y:shape.grainline.a.y+dy}, b:{x:shape.grainline.b.x+dx, y:shape.grainline.b.y+dy}};
      }
      ns.label = shape.label+' (offset)';
      ns.color = shape.color;
      ns.independentSelect = true;
      state.shapes.push(ns);
      state.selectedShapeId = ns.id;
      state.selectedPointIndex = null;
      state.selectedEdge = null;
      state.multiSelect = [];
      state.tool = 'select';
      state.ribbonToolId = 'select';
      rightPanelTab = 'properties';
      render();
    });

    const resetPivot = document.getElementById('resetPivot');
    if(resetPivot) resetPivot.addEventListener('click', ()=>{ state.transformSel.pivotIdx=null; render(); });
    const transAngle = document.getElementById('transAngle');
    const transScale = document.getElementById('transScale');
    if(transAngle) transAngle.addEventListener('change', ()=>{ state.transformSel.angle = parseFloat(transAngle.value)||0; });
    if(transScale) transScale.addEventListener('change', ()=>{ state.transformSel.scale = parseFloat(transScale.value)||100; });
    const doTransform = document.getElementById('doTransform');
    if(doTransform) doTransform.addEventListener('click', ()=>{
      const tr = state.transformSel;
      const shape = shapeById(tr.shapeId);
      if(!shape) return;
      const angleDeg = parseFloat(transAngle?.value ?? tr.angle) || 0;
      const scalePct = parseFloat(transScale?.value ?? tr.scale) || 100;
      tr.angle = angleDeg;
      tr.scale = scalePct;
      const pivot = transformPivotForShape(shape, tr.pivotIdx);
      applyRotateScaleToShape(shape, pivot, angleDeg, scalePct);
      state.selectedShapeId = shape.id;
      state.selectedPointIndex = null;
      render();
    });

    const alignTargetDeg = document.getElementById('alignTargetDeg');
    if(alignTargetDeg) alignTargetDeg.addEventListener('change', ()=>{
      state.alignSel.targetDeg = parseFloat(alignTargetDeg.value)||0;
    });

    const filletRadius = document.getElementById('filletRadius');
    if(filletRadius) filletRadius.addEventListener('change', ()=>{ state.filletSel.radius = parseFloat(filletRadius.value)||1; });
    const doFillet = document.getElementById('doFillet');
    if(doFillet) doFillet.addEventListener('click', ()=>{
      const fl = state.filletSel;
      const shape = shapeById(fl.shapeId);
      if(!shape || fl.pointIdx===null) return;
      const radiusCm = parseFloat(document.getElementById('filletRadius').value)||1;
      fl.radius = radiusCm;
      const ok = filletCorner(shape, fl.pointIdx, radiusCm);
      if(!ok) alert('Could not fillet this corner (radius too large or invalid point).');
      state.filletSel = {shapeId: shape.id, pointIdx:null, radius: radiusCm};
      render();
    });

    panel.querySelectorAll('[data-dart-mode]').forEach(btn=>btn.addEventListener('click', ()=>{
      state.dartSel.mode = btn.getAttribute('data-dart-mode');
      state.dartSel.shapeId=null; state.dartSel.tipIdx=null; state.dartSel.newIdx=null; state.dartSel.edgeIdx=null;
      render();
    }));
    ['dartDist','dartIntake','dartLength'].forEach(id=>{
      const el = document.getElementById(id);
      if(el) el.addEventListener('input', ()=>{
        const dt = state.dartSel;
        if(id==='dartDist') dt.distVal = parseFloat(el.value) || dt.distVal;
        else if(id==='dartIntake') dt.intakeVal = parseFloat(el.value) || dt.intakeVal;
        else if(id==='dartLength') dt.lengthVal = parseFloat(el.value) || dt.lengthVal;
        render();
      });
    });
    const resetDart = document.getElementById('resetDart');
    if(resetDart) resetDart.addEventListener('click', ()=>{ state.dartSel={shapeId:state.dartSel.shapeId,tipIdx:null,newIdx:null,mode:'transfer',edgeIdx:null,distVal:2,intakeVal:2,lengthVal:8}; render(); });
    const resetDartCreate = document.getElementById('resetDartCreate');
    if(resetDartCreate) resetDartCreate.addEventListener('click', ()=>{ state.dartSel.shapeId=null; state.dartSel.edgeIdx=null; render(); });
    const addDart = document.getElementById('addDart');
    if(addDart) addDart.addEventListener('click', ()=>{
      const dt = state.dartSel;
      const s = shapeById(dt.shapeId);
      if(!s || s.mirrorOf || dt.edgeIdx===null) return;
      const i = dt.edgeIdx;
      const edgeLenCm = pxToCm(edgeArcLengthPx(s,i));
      const distCm = Math.max(0, Math.min(edgeLenCm, parseFloat(document.getElementById('dartDist').value)||edgeLenCm/2));
      const intakeCm = Math.max(0.1, parseFloat(document.getElementById('dartIntake').value)||2);
      const lengthCm = Math.max(0.1, parseFloat(document.getElementById('dartLength').value)||8);
      dt.distVal=distCm; dt.intakeVal=intakeCm; dt.lengthVal=lengthCm;
      const geom = dartGeometryOnEdge(s, i, distCm, intakeCm, lengthCm);
      if(!geom){
        alert('The dart doesn\u2019t fit on this edge at that position/width \u2014 try a smaller intake or move it away from the edge\u2019s corners.');
        return;
      }
      const {legA, legB, tip} = geom;
      const [origA, origB] = edgeEndpoints(s, i);
      const wasCurved = !!s.segCurve[i];

      const n = s.points.length;
      const newPoints=[], newSegCurve=[], newSegControl=[];
      const cloneControl = c => c==null?null:(Array.isArray(c)?[{...c[0]},{...c[1]}]:{...c});
      for(let k=0;k<n;k++){
        newPoints.push(s.points[k]);
        if(k===i){
          newSegCurve.push(wasCurved); newSegControl.push(wasCurved ? defaultControl(origA, legA) : null);
          newPoints.push(legA);
          newSegCurve.push(false); newSegControl.push(null);
          newPoints.push(tip);
          newSegCurve.push(false); newSegControl.push(null);
          newPoints.push(legB);
          newSegCurve.push(wasCurved); newSegControl.push(wasCurved ? defaultControl(legB, origB) : null);
        } else {
          newSegCurve.push(!!s.segCurve[k]); newSegControl.push(cloneControl(s.segControl[k]));
        }
      }
      if(newPoints.some(p=>!p || !isFinite(p.x) || !isFinite(p.y))){
        alert('Dart geometry was invalid — try different position, intake, or length.');
        return;
      }
      if(segCount({closed:s.closed, points:newPoints}) !== newSegCurve.length){
        alert('Dart could not be built — edge segment count mismatch.');
        return;
      }
      const patch = {points: newPoints, segCurve: newSegCurve, segControl: newSegControl};
      applyDartInsertArraysFromSource(s, patch, i);
      dropMergeHalvesAfterBoundaryEdit(s);
      mergeDartPatchOntoShape(s, patch);
      state.dartSel = {shapeId:null, tipIdx:null, newIdx:null, mode:'create', edgeIdx:null, distVal:2, intakeVal:intakeCm, lengthVal:lengthCm};
      state.selectedShapeId = s.id;
      render();
    });
    const doDart = document.getElementById('doDart');
    if(doDart) doDart.addEventListener('click', ()=>{
      const dt = state.dartSel;
      const shape = shapeById(dt.shapeId);
      if(!shape || shape.mirrorOf || dt.tipIdx===null || dt.newIdx===null) return;
      if(!shape.closed || shape.points.length < 4){
        alert('Transfer dart needs a closed piece that already has a dart (apex plus two leg corners).');
        return;
      }
      dropMergeHalvesAfterBoundaryEdit(shape);
      const n = shape.points.length;
      const tipIdx = dt.tipIdx;
      const legAIdx = (tipIdx-1+n)%n, legBIdx = (tipIdx+1)%n;
      if(dt.newIdx===tipIdx || dt.newIdx===legAIdx || dt.newIdx===legBIdx){
        alert('Pick a boundary point outside the existing dart to open the new one there.');
        return;
      }
      const pivot = shape.points[tipIdx]; // the dart's apex — the fixed pivot the whole rotation happens around
      const legA = shape.points[legAIdx], legB = shape.points[legBIdx];

      // True "slash and rotate" dart transfer, same method used on paper: cut from the new dart
      // point straight to the apex, then swing that flap closed around the apex by the old dart's
      // own angle. The old dart closes exactly (legA lands on legB) and a new dart with the SAME
      // angle and leg length opens automatically at the cut — no averaging, no guessing direction.
      const angA = Math.atan2(legA.y-pivot.y, legA.x-pivot.x);
      const angB = Math.atan2(legB.y-pivot.y, legB.x-pivot.x);
      let theta = angB-angA;
      while(theta<=-Math.PI) theta+=2*Math.PI;
      while(theta>Math.PI) theta-=2*Math.PI;
      const cosT=Math.cos(theta), sinT=Math.sin(theta);
      const rotate = p=>({
        x: pivot.x + (p.x-pivot.x)*cosT - (p.y-pivot.y)*sinT,
        y: pivot.y + (p.x-pivot.x)*sinT + (p.y-pivot.y)*cosT
      });

      // walk the boundary the long way around (through every point except the dart tip), split
      // into two flaps at the new dart location: B-side stays put, A-side gets rotated
      const arrayA = dartRingWalkIndices(dt.newIdx, legAIdx, n);
      const arrayB = dartRingWalkIndices(legBIdx, dt.newIdx, n);
      if(!arrayA || !arrayB){
        alert('Could not walk the outline between the dart and the new location — check that the tip is a real dart apex (two straight leg edges).');
        return;
      }
      const cloneControl = c => c==null ? null : (Array.isArray(c) ? [{...c[0]},{...c[1]}] : {...c});

      const newPoints=[], newSegCurve=[], newSegControl=[];
      // B-side: legB through the new dart point, unrotated, keeping its own real edges (curved or not)
      arrayB.forEach((k,j)=>{
        newPoints.push(shape.points[k]);
        if(j<arrayB.length-1){ newSegCurve.push(!!shape.segCurve[k]); newSegControl.push(cloneControl(shape.segControl[k])); }
      });
      // the new dart itself: two straight legs meeting at the same apex, like any dart
      newPoints.push(pivot);
      newSegCurve.push(false); newSegControl.push(null); // new-dart-point(fixed) -> apex
      newSegCurve.push(false); newSegControl.push(null); // apex -> new-dart-point(rotated)
      // A-side: the new dart point through legA, rotated — legA is dropped since it now lands
      // exactly on legB, which is already the first point of this list, closing the loop
      arrayA.forEach((k,j)=>{
        if(j===arrayA.length-1) return;
        newPoints.push(rotate(shape.points[k]));
        newSegCurve.push(!!shape.segCurve[k]);
        const c = shape.segControl[k];
        newSegControl.push(c==null?null:(Array.isArray(c)?[rotate(c[0]),rotate(c[1])]:rotate(c)));
      });

      if(newPoints.some(p=>!p || !isFinite(p.x) || !isFinite(p.y))){
        alert('Transfer dart produced invalid geometry — check tip and new location picks.');
        return;
      }
      if(segCount({closed:shape.closed, points:newPoints}) !== newSegCurve.length){
        alert('Transfer dart could not be built — boundary segment mismatch.');
        return;
      }
      const patch = {points: newPoints, segCurve: newSegCurve, segControl: newSegControl};
      applyDartTransferArraysFromSource(shape, patch, arrayA, arrayB, tipIdx);
      dropMergeHalvesAfterBoundaryEdit(shape);
      mergeDartPatchOntoShape(shape, patch);
      state.dartSel = {shapeId:null, tipIdx:null, newIdx:null, mode:'transfer', edgeIdx:null, distVal:2, intakeVal:2, lengthVal:8};
      state.selectedShapeId = shape.id;
      render();
    });

    const cutlineSegStraight = document.getElementById('cutlineSegStraight'), cutlineSegCurve = document.getElementById('cutlineSegCurve');
    if(cutlineSegStraight) cutlineSegStraight.addEventListener('click', ()=>{ state.cutline.curveMode=false; render(); });
    if(cutlineSegCurve) cutlineSegCurve.addEventListener('click', ()=>{ state.cutline.curveMode=true; render(); });
    const undoCutPt = document.getElementById('undoCutPt');
    if(undoCutPt) undoCutPt.addEventListener('click', ()=>{
      if(state.cutline.points.length){ state.cutline.points.pop(); if(state.cutline.segCurve.length) state.cutline.segCurve.pop(); }
      render();
    });
    const finishCutline = document.getElementById('finishCutline');
    if(finishCutline) finishCutline.addEventListener('click', ()=>{
      const cl = state.cutline;
      const shape = shapeById(cl.shapeId);
      if(shape && cl.points.length>=2){
        dropMergeHalvesAfterBoundaryEdit(shape);
        shape.internalLines = shape.internalLines || [];
        const newLine = {
          points: cl.points.map(p=>({x:+p.x, y:+p.y, pointGrade: emptyPointGrade()})),
          segCurve: cl.segCurve.slice(),
          segControl: cl.segCurve.map((curved, i)=> curved ? straightCubicControls(cl.points[i], cl.points[i+1]) : null),
        };
        shape.internalLines.push(newLine);
        const li = shape.internalLines.length - 1;
        newLine.points.forEach((p, pi)=>{
          const bi = buttonIndexGluedToPoint(shape, p);
          if(bi != null){
            const bp = shape.buttonPoints[bi];
            ensureButtonPointGrades(bp);
            p.pointGrade = clonePointGrade(bp.pointGrade);
            p.gradeExcluded = !!bp.gradeExcluded;
          } else syncGluedButtonCutlineGrades(shape, {cutline:{li, pi}});
        });
      }
      state.cutline = {shapeId:null, points:[], segCurve:[], curveMode:false};
      render();
    });
    const cancelCutline = document.getElementById('cancelCutline');
    if(cancelCutline) cancelCutline.addEventListener('click', ()=>{ state.cutline={shapeId:null,points:[],segCurve:[],curveMode:false}; render(); });

    panel.querySelectorAll('[data-rm-cutline]').forEach(el=>el.addEventListener('click', ()=>{
      const s = shapeById(+el.getAttribute('data-rm-cutline-shape'));
      s.internalLines.splice(+el.getAttribute('data-rm-cutline'),1);
      render();
    }));
    panel.querySelectorAll('[data-split-cutline]').forEach(el=>el.addEventListener('click', ()=>{
      const shape = shapeById(+el.getAttribute('data-split-cutline-shape'));
      const li = +el.getAttribute('data-split-cutline');
      const line = shape.internalLines[li];
      const m = matchLineToBoundary(shape, line);
      if(!m){ alert('This line\'s ends are not close enough to the piece boundary to split along it.'); return; }
      const {startIdx:i1, endIdx:i2} = m;
      const n = shape.points.length;
      const arcA = []; for(let k=i1;;k=(k+1)%n){ arcA.push(shape.points[k]); if(k===i2) break; }
      const arcB = []; for(let k=i2;;k=(k+1)%n){ arcB.push(shape.points[k]); if(k===i1) break; }
      const mid = line.points.slice(1, -1); // interior points of the cut line, excluding the matched boundary ends
      const cf = line.segCurve || new Array(Math.max(0,line.points.length-1)).fill(false); // one flag per segment along the cut line

      const pieceA = newShape(arcA.concat(mid.slice().reverse()), true);
      pieceA.segCurve = new Array(arcA.length-1).fill(false).concat(cf.slice().reverse());
      pieceA.segControl = pieceA.segCurve.map(()=>null);

      const pieceB = newShape(arcB.concat(mid), true);
      pieceB.segCurve = new Array(arcB.length-1).fill(false).concat(cf.slice());
      pieceB.segControl = pieceB.segCurve.map(()=>null);

      pieceA.label = shape.label+' A'; pieceB.label = shape.label+' B';
      pieceA.color = shape.color; pieceB.color = shape.color;
      state.shapes = state.shapes.filter(s=>s.id!==shape.id);
      state.shapes.push(pieceA, pieceB);
      state.selectedShapeId = pieceA.id;
      render();
    }));

    const applySeam=document.getElementById('applySeam');
    if(applySeam) applySeam.addEventListener('click', ()=>{
      if(!state.selectedEdge) return;
      const s = shapeById(state.selectedEdge.shapeId);
      if(!s) return;
      const i = state.selectedEdge.index;
      if(s.foldEdge === i) return;
      stripInertFullPatternSeamMetadata(s);
      padClosedShapeSegments(s);
      if(i < 0 || i >= s.edgeSeam.length) return;
      s.edgeSeam[i] = cmToPx(parseFloat(document.getElementById('seamVal').value)||0);
      clearFullPatternSeamCache(s);
      render();
    });
    const removeSeam=document.getElementById('removeSeam');
    if(removeSeam) removeSeam.addEventListener('click', ()=>{
      if(!state.selectedEdge) return;
      const s = shapeById(state.selectedEdge.shapeId);
      if(!s) return;
      const i = state.selectedEdge.index;
      padClosedShapeSegments(s);
      if(i >= 0 && i < s.edgeSeam.length) s.edgeSeam[i] = null;
      clearFullPatternSeamCache(s);
      render();
    });
    const applySeamAll=document.getElementById('applySeamAll');
    if(applySeamAll) applySeamAll.addEventListener('click', ()=>{
      if(!state.selectedEdge) return;
      const s = shapeById(state.selectedEdge.shapeId);
      if(!s) return;
      padClosedShapeSegments(s);
      const val = cmToPx(parseFloat(document.getElementById('seamVal').value)||0);
      const sc = segCount(s);
      for(let i=0;i<sc;i++){
        if(s.foldEdge === i) continue;
        s.edgeSeam[i] = val;
      }
      clearFullPatternSeamCache(s);
      render();
    });
    const applySeamRange = document.getElementById('applySeamRange');
    if(applySeamRange) applySeamRange.addEventListener('click', ()=>{
      const sr = state.seamRange;
      const s = shapeById(sr.shapeId);
      if(!s || sr.indices.length!==2) return;
      const val = cmToPx(parseFloat(document.getElementById('seamRangeVal').value)||0);
      seamRangeEdgeIndices(s, sr.indices[0], sr.indices[1]).forEach(i=>{ s.edgeSeam[i]=val; });
      state.seamRange = {shapeId:null, indices:[]};
      render();
    });
    const resetSeamRange = document.getElementById('resetSeamRange');
    if(resetSeamRange) resetSeamRange.addEventListener('click', ()=>{ state.seamRange={shapeId:null,indices:[]}; render(); });
    const seamMiterLimitIn = document.getElementById('seamMiterLimit');
    if(seamMiterLimitIn) seamMiterLimitIn.addEventListener('change', ()=>{
      const v = parseFloat(seamMiterLimitIn.value);
      state.seamMiterLimit = Number.isFinite(v) ? Math.max(2, Math.min(40, v)) : 15;
      render();
    });
    const seamAcuteMiterDegIn = document.getElementById('seamAcuteMiterDeg');
    if(seamAcuteMiterDegIn) seamAcuteMiterDegIn.addEventListener('change', ()=>{
      const v = parseFloat(seamAcuteMiterDegIn.value);
      state.seamAcuteMiterDeg = Number.isFinite(v) ? Math.max(12, Math.min(60, v)) : 28;
      render();
    });
    const seamAcuteMaxSpikeIn = document.getElementById('seamAcuteMaxSpike');
    if(seamAcuteMaxSpikeIn) seamAcuteMaxSpikeIn.addEventListener('change', ()=>{
      const v = parseFloat(seamAcuteMaxSpikeIn.value);
      state.seamAcuteMaxSpike = Number.isFinite(v) ? Math.max(1.25, Math.min(3, v)) : 1.75;
      render();
    });
    function setCornerStyle(val){
      const s = shapeById(state.selectedCorner.shapeId);
      if(!s.cornerStyles) s.cornerStyles = s.points.map(()=>'miter');
      s.cornerStyles[state.selectedCorner.pointIndex] = val;
      clearFullPatternSeamCache(s);
      render();
    }
    const cornerMiter=document.getElementById('cornerMiter'), cornerBevel=document.getElementById('cornerBevel'), cornerRound=document.getElementById('cornerRound');
    if(cornerMiter) cornerMiter.addEventListener('click', ()=>setCornerStyle('miter'));
    if(cornerBevel) cornerBevel.addEventListener('click', ()=>setCornerStyle('bevel'));
    if(cornerRound) cornerRound.addEventListener('click', ()=>setCornerStyle('round'));
    const cornerPerpPrev=document.getElementById('cornerPerpPrev'), cornerPerpNext=document.getElementById('cornerPerpNext');
    if(cornerPerpPrev) cornerPerpPrev.addEventListener('click', ()=>setCornerStyle('perp-prev'));
    if(cornerPerpNext) cornerPerpNext.addEventListener('click', ()=>setCornerStyle('perp-next'));
    const cornerPerpSym=document.getElementById('cornerPerpSym');
    if(cornerPerpSym) cornerPerpSym.addEventListener('click', ()=>setCornerStyle('perp-sym'));
    const cornerClip=document.getElementById('cornerClip');
    if(cornerClip) cornerClip.addEventListener('click', ()=>setCornerStyle('clip'));
    const cornerNotch=document.getElementById('cornerNotch');
    if(cornerNotch) cornerNotch.addEventListener('click', ()=>setCornerStyle('notch'));
    const cornerSquare=document.getElementById('cornerSquare');
    if(cornerSquare) cornerSquare.addEventListener('click', ()=>setCornerStyle('square'));
    const cornerFlag=document.getElementById('cornerFlag');
    if(cornerFlag) cornerFlag.addEventListener('click', ()=>setCornerStyle('flag'));
    const applyCornerAll = document.getElementById('applyCornerAll');
    if(applyCornerAll) applyCornerAll.addEventListener('click', ()=>{
      const s = shapeById(state.selectedCorner.shapeId);
      const cur = (s.cornerStyles && s.cornerStyles[state.selectedCorner.pointIndex]) || 'round';
      s.cornerStyles = s.cornerStyles.map(()=>cur);
      render();
    });

    panel.querySelectorAll('[data-pg-dx]').forEach(el=>bindPointGradeStepInput(el, 'dx'));
    panel.querySelectorAll('[data-pg-dy]').forEach(el=>bindPointGradeStepInput(el, 'dy'));
    panel.querySelectorAll('[data-ng-dist]').forEach(el=>{
      const apply = ()=>{
        const target = notchGradeEditTarget();
        if(!target) return false;
        const nt = target.shape.notches[target.ni];
        if(!nt) return false;
        ensureNotchDistGrades(nt);
        const si = +el.getAttribute('data-ng-dist');
        if(si===state.baseSizeIndex) return false;
        nt.distGrade[si].dd = cmToPx(parseFloat(el.value)||0);
        return true;
      };
      el.addEventListener('input', ()=>{ if(apply()) renderPreserveFocus({skipHistory:true}); });
      el.addEventListener('change', ()=>{ if(apply()) renderPreserveFocus(); });
    });
    const clearGradeEdgeSel = document.getElementById('clearGradeEdgeSel');
    if(clearGradeEdgeSel) clearGradeEdgeSel.addEventListener('click', ()=>{ state.selectedEdge = null; render(); });
    const clearGradeSubSel = document.getElementById('clearGradeSubSel');
    if(clearGradeSubSel) clearGradeSubSel.addEventListener('click', ()=>{ clearGradeSubSelections(); render(); });
    const clearGradeMulti = document.getElementById('clearGradeMulti');
    if(clearGradeMulti) clearGradeMulti.addEventListener('click', ()=>{ clearGradeMultiCorners(); state.selectedPointIndex = null; render(); });
    panel.querySelectorAll('[data-select-button]').forEach(el=>el.addEventListener('click', ()=>{
      const bi = +el.getAttribute('data-select-button');
      state.buttonSel.selectedIdx = bi;
      if(state.buttonSel.shapeId){
        state.selectedShapeId = state.buttonSel.shapeId;
        state.selectedGradeButton = bi;
        state.selectedPointIndex = null;
        state.selectedEdge = null;
        state.selectedGradeCutline = null;
        state.selectedGradeNotch = null;
        clearGradeMultiCorners();
      }
      render();
    }));
    const buttonTravel = document.getElementById('buttonTravel');
    if(buttonTravel) buttonTravel.addEventListener('change', ()=>{
      state.buttonSel.travelVal = parseFloat(buttonTravel.value)||0;
      render();
    });
    const addButtonAtDistance = document.getElementById('addButtonAtDistance');
    if(addButtonAtDistance) addButtonAtDistance.addEventListener('click', ()=>{
      const bs = state.buttonSel;
      const s = shapeById(bs.shapeId);
      if(!s || bs.refEdgeIdx===null) return;
      const result = pointAtBoundaryDistance(s, bs.refEdgeIdx, cmToPx(bs.travelVal));
      if(!s.buttonPoints) s.buttonPoints = [];
      s.buttonPoints.push({id:uid(), x:result.point.x, y:result.point.y, label:'Button '+(s.buttonPoints.length+1), pointGrade:emptyPointGrade()});
      bs.selectedIdx = s.buttonPoints.length-1;
      bs.refEdgeIdx = null;
      render();
    });
    const cancelButtonTravel = document.getElementById('cancelButtonTravel');
    if(cancelButtonTravel) cancelButtonTravel.addEventListener('click', ()=>{
      state.buttonSel.refEdgeIdx = null;
      render();
    });
    panel.querySelectorAll('[data-rm-button]').forEach(el=>el.addEventListener('click', ()=>{
      const s = shapeById(state.buttonSel.shapeId); if(!s) return;
      const bi = +el.getAttribute('data-rm-button');
      s.buttonPoints.splice(bi,1);
      if(state.buttonSel.selectedIdx===bi) state.buttonSel.selectedIdx = null;
      else if(state.buttonSel.selectedIdx>bi) state.buttonSel.selectedIdx -= 1;
      render();
    }));
    const buttonLabel = document.getElementById('buttonLabel');
    if(buttonLabel) buttonLabel.addEventListener('change', ()=>{
      const s = shapeById(state.buttonSel.shapeId);
      if(s && state.buttonSel.selectedIdx!==null) s.buttonPoints[state.buttonSel.selectedIdx].label = buttonLabel.value;
      render();
    });
    function bindButtonGradeStepInput(el, axis){
      el.addEventListener('input', ()=>{
        const s = shapeById(state.buttonSel.shapeId);
        if(!s || state.buttonSel.selectedIdx===null) return;
        const si = +(axis==='dx' ? el.getAttribute('data-bpg-dx') : el.getAttribute('data-bpg-dy'));
        if(si===state.baseSizeIndex) return;
        ensureButtonPointGrades(s.buttonPoints[state.buttonSel.selectedIdx]);
        const arr = s.buttonPoints[state.buttonSel.selectedIdx].pointGrade;
        if(!arr[si]) arr[si] = {dx:0,dy:0};
        if(axis==='dx') arr[si].dx = cmToPx(parseFloat(el.value)||0);
        else arr[si].dy = -cmToPx(parseFloat(el.value)||0);
        renderPreserveFocus({skipHistory:true});
      });
      el.addEventListener('change', ()=>{
        const s = shapeById(state.buttonSel.shapeId);
        if(!s || state.buttonSel.selectedIdx===null) return;
        const si = +(axis==='dx' ? el.getAttribute('data-bpg-dx') : el.getAttribute('data-bpg-dy'));
        if(si===state.baseSizeIndex) return;
        ensureButtonPointGrades(s.buttonPoints[state.buttonSel.selectedIdx]);
        const arr = s.buttonPoints[state.buttonSel.selectedIdx].pointGrade;
        if(!arr[si]) arr[si] = {dx:0,dy:0};
        if(axis==='dx') arr[si].dx = cmToPx(parseFloat(el.value)||0);
        else arr[si].dy = -cmToPx(parseFloat(el.value)||0);
        renderPreserveFocus();
      });
    }
    panel.querySelectorAll('[data-bpg-dx]').forEach(el=>bindButtonGradeStepInput(el, 'dx'));
    panel.querySelectorAll('[data-bpg-dy]').forEach(el=>bindButtonGradeStepInput(el, 'dy'));
    const applyToAllPoints = document.getElementById('applyToAllPoints');
    if(applyToAllPoints) applyToAllPoints.addEventListener('click', ()=>{
      const shape = shapeById(state.selectedShapeId);
      const rule = shape.pointGrades[state.selectedPointIndex].map(g=>({...g}));
      ensureGradePointExcluded(shape);
      shape.pointGrades = shape.points.map((_,pi)=> isCornerGradeExcluded(shape, pi)
        ? (shape.pointGrades[pi] || rule).map(g=>({...g}))
        : rule.map(g=>({...g})));
      render();
    });
    panel.querySelectorAll('[data-grade-exclude-corner]').forEach(el=>{
      el.addEventListener('change', ()=>{
        const shape = shapeById(state.selectedShapeId);
        if(!shape) return;
        ensureGradePointExcluded(shape);
        const multi = gradeCornerEditIndices(shape);
        const attrIdx = el.getAttribute('data-grade-exclude-corner');
        const pIdx = attrIdx != null ? +attrIdx : state.selectedPointIndex;
        if(pIdx == null || Number.isNaN(pIdx)) return;
        const targets = multi.length > 1 && multi.includes(pIdx) ? multi : [pIdx];
        ensurePointGradeSamples(shape);
        targets.forEach(i=>{
          shape.pointGradeExcluded[i] = !!el.checked;
          if(el.checked) shape.pointGradeSamples[i] = {x:shape.points[i].x, y:shape.points[i].y};
        });
        render();
      });
    });
    panel.querySelectorAll('[data-grade-exclude-cutline]').forEach(el=>{
      el.addEventListener('change', ()=>{
        const shape = shapeById(state.selectedShapeId);
        if(!shape) return;
        const li = +el.getAttribute('data-grade-exclude-cutline');
        const pi = +el.getAttribute('data-grade-exclude-cpt');
        const line = shape.internalLines && shape.internalLines[li];
        if(line && line.points[pi]){
          line.points[pi].gradeExcluded = el.checked;
          if(el.checked && line.points[pi].pointGrade){
            line.points[pi].pointGrade = line.points[pi].pointGrade.map(()=>({dx:0,dy:0}));
          }
          syncGluedButtonCutlineGrades(shape, {cutline:{li, pi}});
        }
        render();
      });
    });
    panel.querySelectorAll('[data-grade-exclude-button]').forEach(el=>{
      el.addEventListener('change', ()=>{
        const shape = shapeById(state.selectedShapeId);
        if(!shape) return;
        const bi = +el.getAttribute('data-grade-exclude-button');
        if(shape.buttonPoints && shape.buttonPoints[bi]){
          shape.buttonPoints[bi].gradeExcluded = el.checked;
          syncGluedButtonCutlineGrades(shape, {buttonIdx: bi});
        }
        render();
      });
    });

    const gradeSelectAll = document.getElementById('gradeSelectAll');
    if(gradeSelectAll) gradeSelectAll.addEventListener('change', ()=>{
      state.gradeSelectedSizes = gradeSelectAll.checked ? state.gradeSizes.map((sz,si)=>si) : [];
      render();
    });
    panel.querySelectorAll('[data-pg-sel]').forEach(el=>el.addEventListener('change', ()=>{
      const si = +el.getAttribute('data-pg-sel');
      if(el.checked){
        if(!state.gradeSelectedSizes.includes(si)) state.gradeSelectedSizes.push(si);
      } else {
        state.gradeSelectedSizes = state.gradeSelectedSizes.filter(x=>x!==si);
      }
      render();
    }));
    const gradeCopyXY = document.getElementById('gradeCopyXY');
    if(gradeCopyXY) gradeCopyXY.addEventListener('click', ()=>{
      const shape = shapeById(state.selectedShapeId);
      const ctx = getGradeEditContext(shape);
      if(!ctx || ctx.pIdx==null) return;
      const pIdx = ctx.pIdx;
      const sizesToCopy = state.gradeSelectedSizes.length ? state.gradeSelectedSizes : state.gradeSizes.map((sz,si)=>si);
      const clip = {};
      sizesToCopy.forEach(si=>{
        const g = shape.pointGrades[pIdx][si] || {dx:0,dy:0};
        clip[si] = {dx:g.dx, dy:g.dy};
      });
      state.gradeClipboard = clip;
      render();
    });
    function pasteGrade(useX, useY){
      const shape = shapeById(state.selectedShapeId);
      const ctx = getGradeEditContext(shape);
      if(!state.gradeClipboard || !ctx) return;
      const multi = ctx.multiCornerIndices;
      if(multi && multi.length > 1){
        Object.keys(state.gradeClipboard).forEach(key=>{
          const si = +key;
          if(si===state.baseSizeIndex) return;
          const clip = state.gradeClipboard[si];
          multi.forEach(pIdx=>{
            const cur = shape.pointGrades[pIdx][si] || {dx:0,dy:0};
            shape.pointGrades[pIdx][si] = {
              dx: useX ? clip.dx : cur.dx,
              dy: useY ? clip.dy : cur.dy
            };
          });
        });
        render();
        return;
      }
      const arr = ctx.pointGrade;
      Object.keys(state.gradeClipboard).forEach(key=>{
        const si = +key;
        if(si===state.baseSizeIndex) return;
        const cur = arr[si] || {dx:0,dy:0};
        const clip = state.gradeClipboard[si];
        arr[si] = {
          dx: useX ? clip.dx : cur.dx,
          dy: useY ? clip.dy : cur.dy
        };
      });
      if(shape){
        if(state.selectedGradeButton != null) syncGluedButtonCutlineGrades(shape, {buttonIdx: state.selectedGradeButton});
        else if(state.selectedGradeCutline) syncGluedButtonCutlineGrades(shape, {cutline: state.selectedGradeCutline});
      }
      render();
    }
    const gradePasteX = document.getElementById('gradePasteX');
    if(gradePasteX) gradePasteX.addEventListener('click', ()=>pasteGrade(true, false));
    const gradePasteY = document.getElementById('gradePasteY');
    if(gradePasteY) gradePasteY.addEventListener('click', ()=>pasteGrade(false, true));
    const gradePasteXY = document.getElementById('gradePasteXY');
    if(gradePasteXY) gradePasteXY.addEventListener('click', ()=>pasteGrade(true, true));
    panel.querySelectorAll('[data-base-pick]').forEach(el=>el.addEventListener('change', ()=>{
      const si = +el.getAttribute('data-base-pick');
      if(si !== state.baseSizeIndex){
        state.shapes.forEach(s=>{
          ensureGradePointExcluded(s);
          const shifts = s.points.map((p,pi)=> isCornerGradeExcluded(s, pi)
            ? {dx:0, dy:0}
            : cumulativeGrade(s.pointGrades[pi], si, state.baseSizeIndex)); // new base's offset from the old base, already in internal px
          ensurePointGradeSamples(s);
          s.points.forEach((p,pi)=>{
            p.x += shifts[pi].dx; p.y += shifts[pi].dy;
            if(!isCornerGradeExcluded(s, pi)){
              s.pointGradeSamples[pi].x += shifts[pi].dx;
              s.pointGradeSamples[pi].y += shifts[pi].dy;
            }
          });
          // curve handles and grainline are anchored to specific points — approximate their shift using
          // the average of the two points that define them, so they move along with the size swap instead
          // of staying put and warping the curve / misaligning the grainline
          const n = s.points.length;
          s.segControl = s.segControl.map((c,i)=>{
            if(!c) return c;
            const shiftFor = (idx)=>{
              const a=idx, b=(idx+1)%n;
              return {dx:(shifts[a].dx+shifts[b].dx)/2, dy:(shifts[a].dy+shifts[b].dy)/2};
            };
            const sh = shiftFor(i);
            return Array.isArray(c) ? [{x:c[0].x+sh.dx,y:c[0].y+sh.dy},{x:c[1].x+sh.dx,y:c[1].y+sh.dy}] : {x:c.x+sh.dx,y:c.y+sh.dy};
          });
          if(s.grainline && shifts.length){
            const avg = shifts.reduce((acc,sh)=>({dx:acc.dx+sh.dx,dy:acc.dy+sh.dy}),{dx:0,dy:0});
            avg.dx/=shifts.length; avg.dy/=shifts.length;
            s.grainline = {a:{x:s.grainline.a.x+avg.dx,y:s.grainline.a.y+avg.dy}, b:{x:s.grainline.b.x+avg.dx,y:s.grainline.b.y+avg.dy}};
          }
          (s.buttonPoints||[]).forEach(bp=>{
            ensureButtonPointGrades(bp);
            const g = cumulativeGrade(bp.pointGrade, si, state.baseSizeIndex);
            bp.x += g.dx; bp.y += g.dy;
          });
          (s.internalLines||[]).forEach(l=>{
            ensureCutlinePointGrades(l);
            l.points.forEach(p=>{
              const g = cumulativeGrade(p.pointGrade, si, state.baseSizeIndex);
              p.x += g.dx; p.y += g.dy;
            });
          });
        });
        state.baseSizeIndex = si;
      }
      render();
    }));
    panel.querySelectorAll('[data-size-name]').forEach(el=>{
      const si = +el.getAttribute('data-size-name');
      el.addEventListener('input', ()=>{
        const sz = state.gradeSizes[si];
        if(!sz || !el.value.trim()) return;
        sz.name = el.value;
        if(si === state.baseSizeIndex){
          const badge = panel.querySelector('[data-grade-base-badge]');
          if(badge) badge.textContent = 'Base: ' + sz.name;
        }
        syncMeasureFloatPopup();
      });
      el.addEventListener('change', ()=>{
        const sz = state.gradeSizes[si];
        if(!sz) return;
        if(!el.value.trim()){
          el.value = sz.name;
          return;
        }
        sz.name = el.value;
        render();
      });
    });
    panel.querySelectorAll('[data-size-rm]').forEach(el=>el.addEventListener('click', ()=>{
      const si = +el.getAttribute('data-size-rm');
      state.gradeSizes.splice(si,1);
      state.shapes.forEach(s=>{
        s.pointGrades.forEach(pg=>pg.splice(si,1));
        (s.buttonPoints||[]).forEach(bp=>bp.pointGrade.splice(si,1));
        (s.internalLines||[]).forEach(l=> l.points.forEach(p=>{ if(p.pointGrade) p.pointGrade.splice(si,1); }));
      });
      if(state.baseSizeIndex>=state.gradeSizes.length) state.baseSizeIndex = Math.max(0, state.gradeSizes.length-1);
      else if(si < state.baseSizeIndex) state.baseSizeIndex -= 1;
      render();
    }));
    const addSizeAbove = document.getElementById('addSizeAbove');
    const addSizeBelow = document.getElementById('addSizeBelow');
    if(addSizeAbove) addSizeAbove.addEventListener('click', ()=>{
      insertGradeSizeAt(0);
      render();
    });
    if(addSizeBelow) addSizeBelow.addEventListener('click', ()=>{
      insertGradeSizeAt(state.gradeSizes.length);
      render();
    });
    const genGrade=document.getElementById('genGrade');
    if(genGrade) genGrade.addEventListener('click', ()=>{
      const base = shapeById(state.selectedShapeId);
      if(!base){ alert('Select a piece on the canvas or in the piece list first.'); return; }
      const mirrorPartner = state.shapes.find(sh=>sh.mirrorOf && sh.mirrorOf.sourceId===base.id);
      const bbox = getBBox(base.points);
      let offsetX = pxToCm(bbox.x+bbox.w) + 8;
      state.gradeSizes.forEach((sz,si)=>{
        const gradedPts = gradedOutlinePoints(base, si);
        const s = newShape(gradedPts.map(p=>({...p})), base.closed);
        s.color = base.color;
        s.segCurve=[...base.segCurve]; s.segControl=gradedBoundarySegControls(base, si); s.edgeSeam=[...base.edgeSeam];
        s.pointGradeExcluded = (base.pointGradeExcluded||[]).slice();
        s.label = sz.name;
        const sbbox = getBBox(s.points);
        const dx = cmToPx(offsetX) - sbbox.x, dy = bbox.y - sbbox.y;
        s.points = s.points.map(p=>({x:p.x+dx,y:p.y+dy}));
        s.segControl = s.segControl.map(c=>{
          if(!c) return null;
          if(Array.isArray(c)) return [{x:c[0].x+dx,y:c[0].y+dy},{x:c[1].x+dx,y:c[1].y+dy}];
          return {x:c.x+dx,y:c.y+dy};
        });
        s.buttonPoints = (base.buttonPoints||[]).map(bp=>{
          const pos = bp.gradeExcluded ? {x:bp.x, y:bp.y}
            : gradedInternalLineMarkerPoint(base, bp, bp.pointGrade, si);
          return {id:uid(), x:pos.x+dx, y:pos.y+dy, label:bp.label, pointGrade:bp.pointGrade.map(gg=>({...gg}))};
        });
        s.internalLines = bakeGradedInternalLines(base, si, dx, dy);
        s.grainline = bakeGradedGrainline(base, si, dx, dy) || defaultGrainline(s.points);
        s.notches = (base.notches||[]).map(nt=>{
          const geo = resolveGradedNotchGeo(base, gradedPts, nt, si);
          return {
            edgeIndex: geo ? geo.edgeIndex : nt.edgeIndex,
            t: geo ? geo.t : nt.t,
            depth: nt.depth, width: nt.width, type: nt.type||'v',
            distGrade: (nt.distGrade||emptyNotchDistGrade()).map(g=>({...g}))
          };
        });
        s.pieceInfo = {...(base.pieceInfo||{fabric:'', ply:1, cutQty:1})};
        state.shapes.push(s);
        let rowWidth = pxToCm(sbbox.w);

        // if this piece has a live mirror, generate its graded-and-reflected counterpart alongside it
        if(mirrorPartner){
          const axisEnds = mirrorAxisEndpointsFromMeta(base, mirrorPartner.mirrorOf);
          if(axisEnds){
            const A = axisEnds[0], B = axisEnds[1];
            const mirroredPts = gradedPts.map(p=>reflectPoint(p,A,B));
            const ms = newShape(mirroredPts.map(p=>({...p})), base.closed);
            ms.color = mirrorPartner.color;
            ms.segCurve=[...base.segCurve]; ms.segControl=gradedBoundarySegControls(base, si).map(c=>{
              if(!c) return null;
              if(Array.isArray(c)) return c.map(p=>reflectPoint(p,A,B));
              return reflectPoint(c,A,B);
            }); ms.edgeSeam=[...base.edgeSeam];
            ms.label = sz.name+' (mirror)';
            ms.points = ms.points.map(p=>({x:p.x+dx,y:p.y+dy}));
            ms.segControl = ms.segControl.map(c=>{
              if(!c) return null;
              if(Array.isArray(c)) return [{x:c[0].x+dx,y:c[0].y+dy},{x:c[1].x+dx,y:c[1].y+dy}];
              return {x:c.x+dx,y:c.y+dy};
            });
            ms.internalLines = bakeGradedInternalLines(base, si, dx, dy, p=>reflectPoint(p,A,B));
            ms.grainline = bakeGradedGrainline(base, si, dx, dy, p=>reflectPoint(p,A,B)) || defaultGrainline(ms.points);
            ms.buttonPoints = (base.buttonPoints||[]).map(bp=>{
              const g = cumulativeGrade(bp.pointGrade, si, state.baseSizeIndex);
              const reflected = reflectPoint({x:bp.x+g.dx, y:bp.y+g.dy}, A, B);
              return {id:uid(), x:reflected.x+dx, y:reflected.y+dy, label:bp.label, pointGrade:bp.pointGrade.map(gg=>({...gg}))};
            });
            ms.notches = (base.notches||[]).map(nt=>{
              const geo = resolveGradedNotchGeo(base, gradedPts, nt, si);
              const mEdge = geo ? geo.edgeIndex : nt.edgeIndex;
              const mT = geo ? geo.t : nt.t;
              return {
                edgeIndex:mEdge, t:mT, depth:nt.depth, width:nt.width, type:nt.type||'v',
                distGrade: (nt.distGrade||emptyNotchDistGrade()).map(g=>({...g}))
              };
            });
            state.shapes.push(ms);
            const mbbox = getBBox(ms.points);
            rowWidth = Math.max(rowWidth, pxToCm(mbbox.x+mbbox.w-sbbox.x));
          }
        }
        offsetX += rowWidth + 5;
      });
      render();
    });
    const nestAll=document.getElementById('nestAll');
    if(nestAll) nestAll.addEventListener('click', ()=>{ nestShapes(); render(); });
    const calcYield = document.getElementById('calcYield');
    if(calcYield) calcYield.addEventListener('click', ()=>{ state.yieldResult = computeYield(); render(); });

    ['p1x','p1y','p2x','p2y'].forEach(id=>{
      const el=document.getElementById(id);
      if(!el) return;
      el.addEventListener('change', ()=>{
        const p1x=parseFloat(document.getElementById('p1x').value)||0, p1y=parseFloat(document.getElementById('p1y').value)||0;
        const p2x=parseFloat(document.getElementById('p2x').value)||0, p2y=parseFloat(document.getElementById('p2y').value)||0;
        state.measurePoints=[{x:cmToPx(p1x),y:cmToPx(p1y)},{x:cmToPx(p2x),y:cmToPx(p2y)}]; render();
      });
    });
    const clearM=document.getElementById('clearMeasure');
    if(clearM) clearM.addEventListener('click', ()=>{ clearMeasureSession(); render(); });
    const measureEnabledChk = document.getElementById('measureEnabledChk');
    if(measureEnabledChk) measureEnabledChk.addEventListener('change', ()=>{
      state.measureEnabled = measureEnabledChk.checked;
      if(!state.measureEnabled) state.measurePickArmed = false;
      render();
    });
    const measurePickBtn = document.getElementById('measurePickBtn');
    if(measurePickBtn) measurePickBtn.addEventListener('click', ()=>{
      state.measureEnabled = true;
      state.measurePickArmed = !state.measurePickArmed;
      if(!toolIsGradeFamily()) selectTool('measure');
      else { state.tool = 'measure'; rightPanelTab = 'grading'; }
      render();
    });

    const doMirrorLinked=document.getElementById('doMirrorLinked');
    if(doMirrorLinked) doMirrorLinked.addEventListener('click', ()=>{
      const s = mirrorToolSourceShape();
      if(!s){ alert('Select a piece to mirror first.'); return; }
      if(hasLiveMirror(s.id)){ alert('This piece already has a live mirror. Use Open full pattern to merge, or delete the mirror piece first.'); return; }
      state.mirrorTargetId = s.id;
      const ends = currentMirrorToolAxisEndpoints(s);
      if(!ends){ alert('Draw a mirror line or pick two corner points on the axis.'); return; }
      const A = ends[0], B = ends[1];
      if(state.mirrorAxis.length===2){
        const [i1,i2] = state.mirrorAxis;
        if(adjacentEdgeIndex(s, i1, i2)===null){
          alert('Axis points must be adjacent (one edge) for a linked mirror — draw a line along the fold edge instead.');
          return;
        }
      }
      const mirrored = newShape(s.points.map(p=>reflectPoint(p,A,B)), s.closed);
      mirrored.segCurve = [...s.segCurve];
      mirrored.edgeSeam = [...s.edgeSeam];
      mirrored.segControl = s.segControl.map(c=> c ? (Array.isArray(c) ? [reflectPoint(c[0],A,B), reflectPoint(c[1],A,B)] : reflectPoint(c,A,B)) : null);
      mirrored.cornerStyles = [...s.cornerStyles];
      mirrored.pointGrades = s.pointGrades.map(pg=>pg.map(g=>({...g})));
      mirrored.mirrorOf = state.mirrorAxisLine
        ? {sourceId: s.id, axisLine: {A:{...A}, B:{...B}}}
        : {sourceId: s.id, axisA: state.mirrorAxis[0], axisB: state.mirrorAxis[1]};
      mirrored.grainline = null;
      mirrored.internalLines = mirrorInternalLinesFromSource(s, A, B);
      mirrored.label = s.label+' (mirror)';
      mirrored.color = s.color;
      state.shapes.push(mirrored);
      state.mirrorAxis = [];
      persistMirrorAxisOnShape(s);
      finishMirrorAxisOnShape(s);
      if(mirrored.mirrorOf.axisLine) state.mirrorAxisLine = {A:{...A}, B:{...B}};
      render();
    });
    const doMirrorCopy=document.getElementById('doMirrorCopy');
    if(doMirrorCopy) doMirrorCopy.addEventListener('click', ()=>{
      const s = shapeById(state.mirrorTargetId);
      if(!s) return;
      const ends = currentMirrorToolAxisEndpoints(s);
      if(!ends) return;
      const A = ends[0], B = ends[1];
      const mirrored = newShape(s.points.map(p=>reflectPoint(p,A,B)), s.closed);
      mirrored.segCurve = [...s.segCurve]; mirrored.edgeSeam = [...s.edgeSeam];
      mirrored.segControl = s.segControl.map(c=> c? (Array.isArray(c) ? [reflectPoint(c[0],A,B), reflectPoint(c[1],A,B)] : reflectPoint(c,A,B)) : null);
      mirrored.grainline = null;
      mirrored.internalLines = mirrorInternalLinesFromSource(s, A, B);
      mirrored.label = s.label+' (mirrored copy)';
      mirrored.isMirrorPiece = true;
      state.shapes.push(mirrored);
      state.mirrorAxis=[];
      state.mirrorAxisLine = null;
      state.selectedShapeId=mirrored.id;
      render();
    });
    const openFullPattern=document.getElementById('openFullPattern');
    if(openFullPattern) openFullPattern.addEventListener('click', ()=>{ runOpenFullPattern(); });
    const finishMirrorAxis=document.getElementById('finishMirrorAxis');
    if(finishMirrorAxis) finishMirrorAxis.addEventListener('click', (e)=>{ e.preventDefault(); runFinishMirrorAxis(); });
    const editMirrorAxis=document.getElementById('editMirrorAxis');
    if(editMirrorAxis) editMirrorAxis.addEventListener('click', (e)=>{ e.preventDefault(); runEditMirrorAxis(); });
    const resetMirror=document.getElementById('resetMirror');
    if(resetMirror) resetMirror.addEventListener('click', ()=>{
      const s = shapeById(state.mirrorTargetId);
      state.mirrorAxis=[]; state.mirrorAxisLine=null; state.mirrorAxisEditing=true;
      if(s){ s.mirrorDraftAxis=null; s.mirrorAxisFinished=false; s.mirrorAxisCorner=null; }
      render();
    });

    // ---------- marker panel ----------
    panel.querySelectorAll('.marker-add-list [data-add-to-marker]').forEach(el=>el.addEventListener('click', ()=>{
      addPieceToMarker(+el.getAttribute('data-add-to-marker'), 1); render();
    }));
    panel.querySelectorAll('[data-pick-placement]').forEach(el=>el.addEventListener('click', ()=>{
      state.marker.selectedId = +el.getAttribute('data-pick-placement'); render();
    }));
    panel.querySelectorAll('[data-del-placement]').forEach(el=>el.addEventListener('click', (e)=>{
      e.stopPropagation(); deleteMarkerPlacement(+el.getAttribute('data-del-placement')); render();
    }));
    const showMarkerPopupBtn = document.getElementById('showMarkerPopupBtn');
    if(showMarkerPopupBtn) showMarkerPopupBtn.addEventListener('click', ()=>{
      state.markerPopupHidden = false;
      render();
    });
    const markerWidth = document.getElementById('markerWidth');
    if(markerWidth) markerWidth.addEventListener('change', ()=>{
      const v = parseFloat(markerWidth.value);
      if(!isNaN(v) && v>0) state.marker.widthCm = displayUnitToCm(v);
      state.marker.packCursor = {x:0,y:0,rowH:0};
      if(state.marker.lengthMode==='auto') fitMarkerLength();
      render();
    });
    const markerLength = document.getElementById('markerLength');
    if(markerLength) markerLength.addEventListener('change', ()=>{
      const v = parseFloat(markerLength.value);
      if(!isNaN(v) && v>0) state.marker.lengthCm = displayUnitToCm(v);
      render();
    });
    const markerAutoLength = document.getElementById('markerAutoLength');
    if(markerAutoLength) markerAutoLength.addEventListener('change', ()=>{
      state.marker.lengthMode = markerAutoLength.checked ? 'auto' : 'fixed';
      if(state.marker.lengthMode==='auto') fitMarkerLength();
      render();
    });
    const placementRot = document.getElementById('placementRot');
    if(placementRot) placementRot.addEventListener('change', ()=>{
      const p = markerPlacementById(state.marker.selectedId);
      if(p){ let v = parseFloat(placementRot.value); if(isNaN(v)) v=0; p.rot = ((v%360)+360)%360; if(state.marker.lengthMode==='auto') fitMarkerLength(); }
      render();
    });
    const rotL90 = document.getElementById('rotL90');
    if(rotL90) rotL90.addEventListener('click', ()=>{
      const p = markerPlacementById(state.marker.selectedId);
      if(p){ p.rot = ((p.rot-90)%360+360)%360; if(state.marker.lengthMode==='auto') fitMarkerLength(); }
      render();
    });
    const rotR90 = document.getElementById('rotR90');
    if(rotR90) rotR90.addEventListener('click', ()=>{
      const p = markerPlacementById(state.marker.selectedId);
      if(p){ p.rot = (p.rot+90)%360; if(state.marker.lengthMode==='auto') fitMarkerLength(); }
      render();
    });
    const placementMirror = document.getElementById('placementMirror');
    if(placementMirror) placementMirror.addEventListener('change', ()=>{
      const p = markerPlacementById(state.marker.selectedId);
      if(p) p.mirror = placementMirror.checked;
      render();
    });
    const duplicatePlacement = document.getElementById('duplicatePlacement');
    if(duplicatePlacement) duplicatePlacement.addEventListener('click', ()=>{ duplicateMarkerPlacement(state.marker.selectedId); render(); });
    const deletePlacementBtn = document.getElementById('deletePlacementBtn');
    if(deletePlacementBtn) deletePlacementBtn.addEventListener('click', ()=>{ deleteMarkerPlacement(state.marker.selectedId); render(); });
    const exportMarkerPdfBtn = document.getElementById('exportMarkerPdfBtn');
    if(exportMarkerPdfBtn) exportMarkerPdfBtn.addEventListener('click', exportMarkerPdf);
    const exportMarkerHpglBtn = document.getElementById('exportMarkerHpglBtn');
    if(exportMarkerHpglBtn) exportMarkerHpglBtn.addEventListener('click', exportMarkerHpgl);
    const resetMarkerBtn = document.getElementById('resetMarkerBtn');
    if(resetMarkerBtn) resetMarkerBtn.addEventListener('click', ()=>{
      if(!confirm('Clear all pieces placed on the marker? This does not delete the pattern pieces themselves.')) return;
      state.marker.placements = []; state.marker.selectedId=null; state.marker.packCursor={x:0,y:0,rowH:0};
      render();
    });
  }

  function arrayToolTargetShapes(){
    const af = state.arrayForm;
    if(af.onlySelection){
      if(state.multiSelect.length > 1){
        const set = new Set(state.multiSelect);
        return state.shapes.filter(s=>set.has(s.id));
      }
      if(state.selectedShapeId){
        const s = shapeById(state.selectedShapeId);
        return s ? [s] : [];
      }
    }
    return state.shapes.filter(s=>s.points && s.points.length && !s.mirrorOf);
  }

  /** Place pieces in rows, left to right; wrap to the next row when a row would exceed `rowWidthCm`. */
  function assemblePiecesHorizontalArray(){
    const af = state.arrayForm;
    const list = arrayToolTargetShapes().filter(s=>!s.mirrorOf);
    if(!list.length) return;
    const gapPx = cmToPx(Math.max(0, af.gapCm ?? 0));
    const rowGapPx = cmToPx(Math.max(0, af.rowGapCm ?? 3));
    const maxRowW = cmToPx(Math.max(1, af.rowWidthCm ?? 200));
    const sheetMargin = cmToPx(4);
    let startX, startY;
    if(af.pinCanvasOrigin){
      startX = Math.max(0, cmToPx(af.startXcm ?? 0));
      startY = Math.max(0, cmToPx(af.startYcm ?? 0));
    } else {
      const pts = [];
      list.forEach(s=>s.points.forEach(p=>pts.push(p)));
      const groupBb = getBBox(pts);
      startX = groupBb.x < sheetMargin ? sheetMargin : groupBb.x;
      startY = groupBb.y < sheetMargin ? sheetMargin : groupBb.y;
    }
    const rowLeft = startX;
    let cursorX = startX;
    let cursorY = startY;
    let rowH = 0;
    list.forEach(s=>{
      if(!s.points.length) return;
      const bb = getBBox(s.points);
      const usedW = cursorX - rowLeft;
      if(usedW > 0.5 && usedW + bb.w > maxRowW + 0.5){
        cursorX = rowLeft;
        cursorY += rowH + rowGapPx;
        rowH = 0;
      }
      const dx = cursorX - bb.x;
      const dy = cursorY - bb.y;
      translateShape(s, dx, dy);
      rowH = Math.max(rowH, bb.h);
      cursorX += bb.w + gapPx;
    });
  }

  function nestShapes(){
    const maxW = cmToPx(140);
    let cursorX = cmToPx(4), cursorY = cmToPx(4), rowH = 0;
    state.shapes.forEach((s,i)=>{
      const bbox = getBBox(s.points);
      if(cursorX + bbox.w > maxW && cursorX > cmToPx(4)){ cursorX=cmToPx(4); cursorY += rowH + cmToPx(3); rowH=0; }
      const dx = cursorX - bbox.x, dy = cursorY - bbox.y;
      s.points = s.points.map(p=>({x:p.x+dx, y:p.y+dy}));
      if(s.grainline) s.grainline = {a:{x:s.grainline.a.x+dx,y:s.grainline.a.y+dy}, b:{x:s.grainline.b.x+dx,y:s.grainline.b.y+dy}};
      s.segControl = s.segControl.map(c=>{
        if(!c) return null;
        return Array.isArray(c) ? [{x:c[0].x+dx,y:c[0].y+dy},{x:c[1].x+dx,y:c[1].y+dy}] : {x:c.x+dx,y:c.y+dy};
      });
      if(s.internalLines) s.internalLines.forEach(l=>{
        l.points = l.points.map(p=>({x:p.x+dx,y:p.y+dy}));
        if(l.segControl) l.segControl = l.segControl.map(c=>{
          if(!c) return null;
          return Array.isArray(c) ? [{x:c[0].x+dx,y:c[0].y+dy},{x:c[1].x+dx,y:c[1].y+dy}] : {x:c.x+dx,y:c.y+dy};
        });
      });
      if(s.buttonPoints) s.buttonPoints.forEach(bp=>{ bp.x+=dx; bp.y+=dy; });
      rowH = Math.max(rowH, bbox.h);
      cursorX += bbox.w + cmToPx(2.5);
    });
  }
  function polygonAreaPx(points){
    let a=0; const n=points.length;
    for(let i=0;i<n;i++){ const p1=points[i], p2=points[(i+1)%n]; a += p1.x*p2.y - p2.x*p1.y; }
    return Math.abs(a)/2;
  }
  function pxAreaToUnit(areaPx){
    const cmFactor = PX_PER_CM*PX_PER_CM;
    const areaCm2 = areaPx/cmFactor;
    return state.unit==='in' ? areaCm2/(CM_PER_INCH*CM_PER_INCH) : areaCm2;
  }
  function computeYield(){
    const closedShapes = state.shapes.filter(s=>s.closed && s.points.length>=3);
    if(!closedShapes.length) return null;
    const totalPieceArea = closedShapes.reduce((sum,s)=>sum+polygonAreaPx(s.points), 0);
    let allPts = []; state.shapes.forEach(s=>s.points.forEach(p=>allPts.push(p)));
    const bb = getBBox(allPts);
    const layoutArea = bb.w*bb.h;
    const efficiency = layoutArea>0 ? (totalPieceArea/layoutArea*100) : 0;
    return {
      pieceArea: pxAreaToUnit(totalPieceArea),
      layoutArea: pxAreaToUnit(layoutArea),
      layoutW: pxToCm(bb.w), layoutH: pxToCm(bb.h),
      efficiency
    };
  }

  // ---------- marker (fabric layout) ----------
  // Marker geometry lives in its own cm-based space (originPx padding). The dashed fabric rectangle
  // is drawn in a draggable popup over the draft canvas — not below the pattern pieces.
  function ensureMarkerOrigin(){
    if(state.marker.originSet) return;
    const pad = cmToPxAbs(0.6);
    state.marker.originPx = {x:pad, y:pad};
    state.marker.originSet = true;
  }
  function markerLayoutFramePx(){
    ensureMarkerOrigin();
    const pad = state.marker.originPx.x;
    const wPx = cmToPxAbs(state.marker.widthCm);
    const hPx = cmToPxAbs(state.marker.lengthCm);
    return {ox:state.marker.originPx.x, oy:state.marker.originPx.y, wPx, hPx, pad, vbW:wPx+pad*2, vbH:hPx+pad*2};
  }
  function buildMarkerLayoutSvgContent(wcsUi){
    const frame = markerLayoutFramePx();
    const {ox, oy, wPx, hPx, vbW, vbH} = frame;
    const g = svgEl('g', {});
    g.appendChild(svgEl('rect',{x:0,y:0,width:vbW,height:vbH, fill:'#f8fafc', stroke:'none'}));
    g.appendChild(svgEl('rect',{x:ox,y:oy,width:wPx,height:hPx, fill:wcsUi.accent, 'fill-opacity':0.06, stroke:wcsUi.accent,'stroke-width':1.4,'stroke-dasharray':'8,5'}));
    state.marker.placements.forEach(p=>{
      const geo = markerPlacementGeometry(p);
      if(!geo || !geo.cut.length) return;
      const isSel = p.id===state.marker.selectedId;
      let d = 'M '+geo.cut[0].x+' '+geo.cut[0].y+' ';
      for(let k=1;k<geo.cut.length;k++) d += 'L '+geo.cut[k].x+' '+geo.cut[k].y+' ';
      if(geo.shape.closed) d += 'Z';
      g.appendChild(svgEl('path',{d, fill:geo.shape.color+'44', stroke:isSel?wcsUi.strokeSel:geo.shape.color, 'stroke-width':isSel?2:1.2, 'data-placement':p.id, style:'cursor:move'}));
      if(geo.grain){
        g.appendChild(svgEl('line',{x1:geo.grain.a.x,y1:geo.grain.a.y,x2:geo.grain.b.x,y2:geo.grain.b.y,stroke:wcsUi.strokeSel,'stroke-width':1.4,'pointer-events':'none',opacity:.85}));
      }
      const c = centroid(geo.cut);
      const lbl = svgEl('text',{x:c.x,y:c.y,fill:wcsUi.strokeSel,'font-size':10,'font-weight':600,'text-anchor':'middle','pointer-events':'none'});
      lbl.textContent = geo.shape.label;
      g.appendChild(lbl);
    });
    if(state.marker.lengthMode==='fixed'){
      const usedY = state.marker.placements.reduce((m,p)=>{
        const geo = markerPlacementGeometry(p);
        if(!geo) return m;
        return Math.max(m, ...geo.cut.map(pt=>pxToCmAbs(pt.y-oy)));
      }, 0);
      if(usedY > state.marker.lengthCm){
        const warn = svgEl('text',{x:ox+wPx/2,y:Math.min(vbH-6, oy+hPx+16),fill:'#e8617c','font-size':10,'text-anchor':'middle','font-weight':600});
        warn.textContent = '\u26a0 Overflow \u2014 shorten layout or Auto-fit length';
        g.appendChild(warn);
      }
    }
    return {g, frame};
  }
  function markerFloatStageEl(){ return document.getElementById('markerFloatStage'); }
  function markerSvgPointFromClient(clientX, clientY){
    const stage = markerFloatStageEl();
    if(!stage) return null;
    const pt = stage.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const m = stage.getScreenCTM();
    if(!m) return null;
    const p = pt.matrixTransform(m.inverse());
    return {x:p.x, y:p.y};
  }
  function markerPlacementById(id){ return state.marker.placements.find(p=>p.id===id); }
  function syncFullPatternSourceTranslation(shape){
    const G = shape && shape.fullPatternSource;
    if(!G || !G.vertexTags || !G.vertexTags.length) return;
    let offset = null;
    for(let i=0; i<Math.min(shape.points.length, G.vertexTags.length); i++){
      const tag = G.vertexTags[i];
      if(!tag) continue;
      const sourcePoints = tag.side==='A' ? G.srcPoints : G.mirrorPoints;
      const p = shape.points[i], source = sourcePoints && sourcePoints[tag.idx];
      if(!p || !source) continue;
      const current = {x:p.x-source.x, y:p.y-source.y};
      if(!offset) offset = current;
      else if(Math.hypot(current.x-offset.x, current.y-offset.y) > cmToPxAbs(0.02)) return;
    }
    if(offset && Math.hypot(offset.x, offset.y) > cmToPxAbs(0.02)){
      translateFullPatternSourceSnapshot(shape, offset.x, offset.y);
    }
  }
  function shapeFootprint(shape){
    syncFullPatternSourceTranslation(shape);
    const cut = buildCutPath(shape);
    return {
      cut, net: buildNetPath(shape),
      grain: shape.grainline ? {a:{...shape.grainline.a}, b:{...shape.grainline.b}} : null,
      pivot: centroid(shape.points),
      bbox: getBBox(cut.length ? cut : shape.points),
    };
  }
  // Maps one point from a piece's own absolute canvas space onto the marker: rotate/mirror about
  // the piece's centroid, then translate so that centroid lands at the placement's stored x/y (cm
  // from the marker's top-left corner).
  function markerTransformPoint(pt, pivot, placement){
    let dx = pt.x - pivot.x, dy = pt.y - pivot.y;
    if(placement.mirror) dx = -dx;
    const rad = placement.rot*Math.PI/180;
    const rx = dx*Math.cos(rad) - dy*Math.sin(rad);
    const ry = dx*Math.sin(rad) + dy*Math.cos(rad);
    return {
      x: state.marker.originPx.x + cmToPxAbs(placement.x) + rx,
      y: state.marker.originPx.y + cmToPxAbs(placement.y) + ry
    };
  }
  function markerPlacementGeometry(placement){
    const shape = shapeById(placement.shapeId);
    if(!shape) return null;
    const fp = shapeFootprint(shape);
    const map = pt => markerTransformPoint(pt, fp.pivot, placement);
    const notches = (shape.notches||[]).map(nt=>{
      const {point, nx, ny} = edgePointAndNormal(shape, nt.edgeIndex, nt.t);
      const {nx:inx, ny:iny} = notchInwardNormal(shape, nt.edgeIndex, nt.t, nx, ny);
      return {a: map(point), b: map({x:point.x+inx*nt.depth, y:point.y+iny*nt.depth})};
    });
    const internal = (shape.internalLines||[]).map(l=> sampleInternalLine(l).map(map));
    const buttons = (shape.buttonPoints||[]).map(bp=> map({x:bp.x,y:bp.y}));
    return {
      shape, cut: fp.cut.map(map), net: fp.net.map(map),
      grain: fp.grain ? {a:map(fp.grain.a), b:map(fp.grain.b)} : null,
      notches, internal, buttons,
      labelPos: map(fp.pivot)
    };
  }
  function fitMarkerLength(){
    let maxY = 0;
    state.marker.placements.forEach(p=>{
      const geo = markerPlacementGeometry(p);
      if(!geo) return;
      geo.cut.forEach(pt=>{ maxY = Math.max(maxY, pxToCmAbs(pt.y - state.marker.originPx.y)); });
    });
    state.marker.lengthCm = Math.max(20, maxY + 5);
  }
  function addPieceToMarker(shapeId, copies){
    const shape = shapeById(shapeId);
    if(!shape) return;
    ensureMarkerOrigin();
    copies = Math.max(1, copies||1);
    for(let k=0;k<copies;k++){
      const fp = shapeFootprint(shape);
      const wCm = pxToCmAbs(fp.bbox.w), hCm = pxToCmAbs(fp.bbox.h);
      const gap = 1.5; // cm between pieces on the marker
      const cur = state.marker.packCursor;
      if(cur.x>0 && cur.x+wCm > state.marker.widthCm){ cur.x=0; cur.y+=cur.rowH+gap; cur.rowH=0; }
      const pivotOffX = pxToCmAbs(fp.pivot.x - fp.bbox.x), pivotOffY = pxToCmAbs(fp.pivot.y - fp.bbox.y);
      const placement = {id: uid(), shapeId, rot:0, mirror:false, x: cur.x+pivotOffX, y: cur.y+pivotOffY};
      clampMarkerPlacementToFabric(placement);
      state.marker.placements.push(placement);
      state.marker.selectedId = placement.id;
      cur.x += wCm + gap;
      cur.rowH = Math.max(cur.rowH, hCm);
    }
    if(state.marker.lengthMode==='auto') fitMarkerLength();
  }
  function duplicateMarkerPlacement(id){
    const p = markerPlacementById(id);
    if(!p) return;
    const np = {...p, id:uid(), x:p.x+3, y:p.y+3};
    clampMarkerPlacementToFabric(np);
    state.marker.placements.push(np);
    state.marker.selectedId = np.id;
    if(state.marker.lengthMode==='auto') fitMarkerLength();
  }
  function deleteMarkerPlacement(id){
    state.marker.placements = state.marker.placements.filter(p=>p.id!==id);
    if(state.marker.selectedId===id) state.marker.selectedId=null;
    if(state.marker.lengthMode==='auto') fitMarkerLength();
  }
  function markerUtilization(){
    if(!state.marker.placements.length) return null;
    let pieceAreaPx = 0;
    state.marker.placements.forEach(p=>{
      const shape = shapeById(p.shapeId);
      if(shape && shape.closed) pieceAreaPx += polygonAreaPx(buildCutPath(shape));
    });
    const pieceAreaCm2 = pieceAreaPx/(PX_PER_CM*PX_PER_CM);
    const markerAreaCm2 = state.marker.widthCm * state.marker.lengthCm;
    return {pieceAreaCm2, markerAreaCm2, pct: markerAreaCm2>0 ? (pieceAreaCm2/markerAreaCm2*100) : 0};
  }
  function clampMarkerPlacementToFabric(p){
    if(!p) return;
    ensureMarkerOrigin();
    const geo = markerPlacementGeometry(p);
    if(!geo || !geo.cut.length) return;
    const ox = state.marker.originPx.x, oy = state.marker.originPx.y;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    geo.cut.forEach(pt=>{
      const xCm = pxToCmAbs(pt.x - ox), yCm = pxToCmAbs(pt.y - oy);
      if(xCm < minX) minX = xCm;
      if(xCm > maxX) maxX = xCm;
      if(yCm < minY) minY = yCm;
      if(yCm > maxY) maxY = yCm;
    });
    const hCm = maxY - minY;
    if(maxX - minX <= state.marker.widthCm){
      if(minX < 0) p.x += -minX;
      else if(maxX > state.marker.widthCm) p.x -= (maxX - state.marker.widthCm);
    } else if(minX < 0){
      p.x += -minX;
    }
    if(minY < 0) p.y += -minY;
    else if(state.marker.lengthMode === 'fixed' && hCm <= state.marker.lengthCm && maxY > state.marker.lengthCm){
      p.y -= (maxY - state.marker.lengthCm);
    }
  }
  function projectFileBaseName(){
    return (documentName || 'pattern').trim().replace(/\.wcs$/i, '') || 'pattern';
  }
  function arrayBufferToBase64(buf){
    const bytes = new Uint8Array(buf);
    let bin = '';
    for(let i=0; i<bytes.length; i+=32768) bin += String.fromCharCode.apply(null, bytes.subarray(i, i+32768));
    return btoa(bin);
  }
  async function saveFileViaHost(opts){
    if(window.chrome && window.chrome.webview){
      window.chrome.webview.postMessage({
        type: 'exportFile',
        title: opts.title || 'Save file',
        filter: opts.filter || 'All files (*.*)|*.*',
        defaultExt: opts.defaultExt || '',
        suggestedName: opts.suggestedName || 'export',
        isBase64: !!opts.isBase64,
        content: opts.content
      });
      return;
    }
    const blob = opts.blob || new Blob([opts.content], {type: opts.mime || 'application/octet-stream'});
    if(typeof window.showSaveFilePicker === 'function'){
      try{
        const ext = opts.defaultExt || '';
        const handle = await window.showSaveFilePicker({
          suggestedName: opts.suggestedName,
          types: ext ? [{description: opts.title || 'Export file', accept: {[opts.mime || 'application/octet-stream']: [ext]}}] : undefined
        });
        const w = await handle.createWritable();
        await w.write(blob);
        await w.close();
        return;
      }catch(err){
        if(err && err.name === 'AbortError') return;
      }
    }
    const name = prompt('Save file as:', opts.suggestedName);
    if(!name) return;
    const dlName = opts.defaultExt && !name.toLowerCase().endsWith(opts.defaultExt.toLowerCase()) ? name + opts.defaultExt : name;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = dlName;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }
  function savePdfViaHost(doc, suggestedName, title){
    const ab = doc.output('arraybuffer');
    saveFileViaHost({
      title: title || 'Export PDF',
      filter: 'PDF document (*.pdf)|*.pdf|All files (*.*)|*.*',
      defaultExt: '.pdf',
      suggestedName,
      mime: 'application/pdf',
      isBase64: true,
      content: arrayBufferToBase64(ab),
      blob: new Blob([ab], {type:'application/pdf'})
    });
  }
  function ensureMarkerHasPlacementsForExport(){
    if(state.marker.placements.length) return true;
    const sid = state.selectedShapeId;
    const sh = sid ? shapeById(sid) : null;
    if(sh && sh.closed && !sh.mirrorOf){ addPieceToMarker(sh.id, 1); return true; }
    const first = state.shapes.find(s=>s.closed && !s.mirrorOf);
    if(first){ addPieceToMarker(first.id, 1); return true; }
    alert('Add at least one piece to the marker first — click + in the list or click a piece on the canvas.');
    return false;
  }
  function exportMarkerPdf(){
    if(!window.jspdf){ alert('PDF library did not load — check your internet connection and try again.'); return; }
    if(!ensureMarkerHasPlacementsForExport()) return;
    render();
    const { jsPDF } = window.jspdf;
    const wCm = state.marker.widthCm, hCm = state.marker.lengthCm;
    const doc = new jsPDF({unit:'cm', format:[wCm,hCm]});
    doc.setLineWidth(0.02);
    doc.setDrawColor(40,40,40);
    doc.rect(0,0,wCm,hCm);
    state.marker.placements.forEach(p=>{
      const geo = markerPlacementGeometry(p);
      if(!geo) return;
      const rel = pt => [pxToCmAbs(pt.x-state.marker.originPx.x), pxToCmAbs(pt.y-state.marker.originPx.y)];
      doc.setDrawColor(20,20,20); doc.setLineWidth(0.035);
      if(geo.cut.length>1){
        for(let i=1;i<geo.cut.length;i++) doc.line(...rel(geo.cut[i-1]), ...rel(geo.cut[i]));
        if(geo.shape.closed) doc.line(...rel(geo.cut[geo.cut.length-1]), ...rel(geo.cut[0]));
      }
      doc.setDrawColor(140,140,140); doc.setLineWidth(0.018);
      if(geo.net.length>1){
        for(let i=1;i<geo.net.length;i++) doc.line(...rel(geo.net[i-1]), ...rel(geo.net[i]));
        if(geo.shape.closed) doc.line(...rel(geo.net[geo.net.length-1]), ...rel(geo.net[0]));
      }
      if(geo.grain){ doc.setDrawColor(80,80,80); doc.setLineWidth(0.02); doc.line(...rel(geo.grain.a), ...rel(geo.grain.b)); }
      doc.setDrawColor(200,60,60); doc.setLineWidth(0.02);
      geo.notches.forEach(nt=> doc.line(...rel(nt.a), ...rel(nt.b)));
      doc.setDrawColor(90,90,90); doc.setLineWidth(0.016);
      geo.internal.forEach(pts=>{ for(let i=1;i<pts.length;i++) doc.line(...rel(pts[i-1]), ...rel(pts[i])); });
      const [cx,cy] = rel(geo.labelPos);
      doc.setFontSize(9); doc.setTextColor(40,40,40);
      doc.text(geo.shape.label+(p.mirror?' (mirrored)':'')+(p.rot?' '+p.rot+'°':''), cx, cy, {align:'center'});
    });
    savePdfViaHost(doc, projectFileBaseName()+'-marker.pdf', 'Export Marker PDF');
  }
  function exportMarkerHpgl(){
    if(!ensureMarkerHasPlacementsForExport()) return;
    render();
    const HU_PER_MM = 40;
    const ox = state.marker.originPx.x, oy = state.marker.originPx.y;
    const pathCmds = (pts, closed)=>{
      if(!pts || pts.length<2) return [];
      const rel = p => ({x:pxToCmAbs(p.x-ox), y:pxToCmAbs(p.y-oy)});
      const r0 = rel(pts[0]);
      const out = ['PU'+Math.round(r0.x*10*HU_PER_MM)+','+Math.round(-r0.y*10*HU_PER_MM)+';'];
      pts.slice(1).forEach(p=>{ const r=rel(p); out.push('PD'+Math.round(r.x*10*HU_PER_MM)+','+Math.round(-r.y*10*HU_PER_MM)+';'); });
      if(closed) out.push('PD'+Math.round(r0.x*10*HU_PER_MM)+','+Math.round(-r0.y*10*HU_PER_MM)+';');
      return out;
    };
    const LABEL_STEP_PX = cmToPxAbs(0.7);
    const labelCmds = (pos, lines)=>{
      const out = [];
      lines.forEach((text, li)=>{
        const r = {x:pxToCmAbs(pos.x-ox), y:pxToCmAbs((pos.y+li*LABEL_STEP_PX)-oy)};
        out.push('PU'+Math.round(r.x*10*HU_PER_MM)+','+Math.round(-r.y*10*HU_PER_MM)+';', 'LB'+text+'\u0003;');
      });
      return out;
    };
    const L = state.hpglLayers;
    const byPen = {};
    const emit = (pen, pts, closed)=>{
      if(pen===0) return;
      const c = pathCmds(pts, closed);
      if(c.length) (byPen[pen]=byPen[pen]||[]).push(...c);
    };
    state.marker.placements.forEach(p=>{
      const geo = markerPlacementGeometry(p);
      if(!geo) return;
      emit(L.cut, geo.cut, !!geo.shape.closed);
      emit(L.seam, geo.net, !!geo.shape.closed);
      geo.notches.forEach(nt=> emit(L.notch, [nt.a, nt.b], false));
      if(geo.grain) emit(L.grain, [geo.grain.a, geo.grain.b], false);
      geo.internal.forEach(pts=> emit(L.internal, pts, false));
      const crossPx = cmToPxAbs(0.35);
      (geo.buttons||[]).forEach(pt=>{
        emit(L.button, [{x:pt.x-crossPx,y:pt.y-crossPx},{x:pt.x+crossPx,y:pt.y+crossPx}], false);
        emit(L.button, [{x:pt.x+crossPx,y:pt.y-crossPx},{x:pt.x-crossPx,y:pt.y+crossPx}], false);
      });
      if(L.text!==0){
        const labelLines = [(geo.shape.label||('Piece '+geo.shape.id)).replace(/[\r\n;]/g,' ')];
        if(geo.shape.pieceInfo){
          const info = [geo.shape.pieceInfo.fabric, geo.shape.pieceInfo.cutQty>1?('Cut '+geo.shape.pieceInfo.cutQty):'', geo.shape.pieceInfo.ply>1?('Ply '+geo.shape.pieceInfo.ply):'']
            .filter(Boolean).join(' · ').replace(/[\r\n;]/g,' ');
          if(info) labelLines.push(info);
        }
        (byPen[L.text]=byPen[L.text]||[]).push(...labelCmds(geo.labelPos, labelLines));
      }
    });
    let out = 'IN;';
    Object.keys(byPen).sort((a,b)=>a-b).forEach(pen=>{ out += 'SP'+pen+';\n'+byPen[pen].join('\n')+'\n'; });
    out += 'PU;SP0;\n';
    saveFileViaHost({
      title: 'Export Marker Cut Path (.plt / HPGL)',
      filter: 'HPGL Cut Path (*.plt)|*.plt|HPGL (*.hpgl)|*.hpgl|All files (*.*)|*.*',
      defaultExt: '.plt',
      suggestedName: projectFileBaseName()+'-marker-cut-path.plt',
      mime: 'text/plain',
      content: out,
      isBase64: false
    });
  }
  function updateStatus(){
    const toolDef = TOOL_BY_ID[state.tool];
    const toolLabel = toolDef ? toolDef.label : (state.tool || '');
    document.getElementById('statTool').textContent = toolLabel;
    const shape = state.selectedShapeId ? shapeById(state.selectedShapeId) : null;
    let selText = 'No selection';
    if(state.multiSelect.length>1) selText = 'Selected: '+state.multiSelect.length+' pieces';
    else if(shape){
      const pts = shape.points.length;
      selText = 'Selected: '+shape.label+(shape.closed?' ('+pts+' points)':'');
      if(state.selectMultiVertices.length>1) selText += ' · vertices '+state.selectMultiVertices.map(i=>i+1).join(', ')+' ('+state.selectMultiVertices.length+')';
      else if(state.selectedPointIndex!==null) selText += ' · vertex '+(state.selectedPointIndex+1);
      if(state.selectMultiButtons.length || state.selectMultiCutlinePoints.length){
        if(state.selectMultiButtons.length) selText += ' · '+state.selectMultiButtons.length+' button'+(state.selectMultiButtons.length===1?'':'s');
        if(state.selectMultiCutlinePoints.length) selText += ' · '+state.selectMultiCutlinePoints.length+' cut-line point'+(state.selectMultiCutlinePoints.length===1?'':'s');
      }
    }
    document.getElementById('statSel').textContent = selText;
    const snapEl = document.getElementById('statSnap');
    if(snapEl) snapEl.textContent = 'Snap: '+(state.snapEnabled?'ON':'OFF');
    const unitsEl = document.getElementById('statUnits');
    if(unitsEl) unitsEl.textContent = 'Units: '+state.unit;
    const cu = document.getElementById('statCoordUnit');
    const cu2 = document.getElementById('statCoordUnit2');
    if(cu) cu.textContent = state.unit;
    if(cu2) cu2.textContent = state.unit;
  }

  // ---------- mouse ----------
  function svgPointFromClient(clientX, clientY){
    const stage = getStage();
    if(!stage) return {x:view.x,y:view.y};
    const pt = stage.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const m = stage.getScreenCTM();
    if(!m) return {x:view.x,y:view.y};
    const p = pt.matrixTransform(m.inverse());
    return {x:p.x, y:p.y};
  }
  function mousePos(e){
    return svgPointFromClient(e.clientX, e.clientY);
  }
  function svgViewPointToClient(svgX, svgY){
    const stage = getStage();
    if(!stage) return {x:0,y:0};
    const pt = stage.createSVGPoint();
    pt.x = svgX;
    pt.y = svgY;
    const m = stage.getScreenCTM();
    if(!m) return {x:0,y:0};
    const p = pt.matrixTransform(m);
    return {x:p.x, y:p.y};
  }
  let measurePopupDrag = null;
  let measurePopupHooksBound = false;
  function ensureMeasureFloatPopup(){
    const vp = document.getElementById('canvas-viewport');
    if(!vp) return null;
    let el = document.getElementById('measureFloatPopup');
    if(!el){
      el = document.createElement('div');
      el.id = 'measureFloatPopup';
      el.className = 'measure-float-popup';
      el.hidden = true;
      el.innerHTML =
        '<div class="measure-float-head">'+
        '<div class="measure-float-head-text"><span class="measure-float-title">Measure</span>'+
        '<span class="measure-float-sub">Point to point</span></div>'+
        '<button type="button" class="measure-float-close" title="Clear measurement" aria-label="Clear measurement">&times;</button></div>'+
        '<div class="measure-float-body"></div>';
      vp.appendChild(el);
    }
    if(!measurePopupHooksBound){
      measurePopupHooksBound = true;
      const head = el.querySelector('.measure-float-head');
      head.addEventListener('mousedown', (e)=>{
        if(e.button!==0 || e.target.closest('.measure-float-close')) return;
        e.preventDefault();
        const box = el.getBoundingClientRect();
        const vpR = vp.getBoundingClientRect();
        measurePopupDrag = {
          startX: e.clientX, startY: e.clientY,
          origLeft: box.left - vpR.left, origTop: box.top - vpR.top,
        };
      });
      document.addEventListener('mousemove', (e)=>{
        if(!measurePopupDrag) return;
        const vpEl = document.getElementById('canvas-viewport');
        if(!vpEl) return;
        const dx = e.clientX - measurePopupDrag.startX;
        const dy = e.clientY - measurePopupDrag.startY;
        state.measurePopupPos = {
          x: Math.max(0, measurePopupDrag.origLeft + dx),
          y: Math.max(0, measurePopupDrag.origTop + dy),
        };
        const pop = document.getElementById('measureFloatPopup');
        if(pop){
          pop.style.left = state.measurePopupPos.x + 'px';
          pop.style.top = state.measurePopupPos.y + 'px';
        }
      });
      document.addEventListener('mouseup', ()=>{ measurePopupDrag = null; });
      el.querySelector('.measure-float-close').addEventListener('click', (e)=>{
        e.stopPropagation();
        dismissMeasurePopup();
        render();
      });
    }
    return el;
  }
  function syncMeasureFloatPopup(){
    const el = ensureMeasureFloatPopup();
    if(!el) return;
    const show = state.tool!=='select' && state.measurePoints.length===2 &&
      (state.tool==='measure' || (state.tool==='grade' && state.measureEnabled));
    el.hidden = !show;
    if(!show) return;
    const [a,b] = state.measurePoints;
    const body = el.querySelector('.measure-float-body');
    if(body) body.innerHTML = measureResultMetricsInnerHTML(a,b);
    el.classList.toggle('measure-float-popup--compact', !measureResultIsGradedTable(a,b));
    el.classList.toggle('measure-float-popup--wide', measureResultIsGradedTable(a,b));
    const vp = document.getElementById('canvas-viewport');
    if(!vp) return;
    const vpR = vp.getBoundingClientRect();
    if(state.measurePopupPos){
      el.style.left = state.measurePopupPos.x + 'px';
      el.style.top = state.measurePopupPos.y + 'px';
      return;
    }
    const midClient = svgViewPointToClient((a.x+b.x)/2, (a.y+b.y)/2);
    const w = el.offsetWidth || 220;
    const h = el.offsetHeight || 120;
    let left = midClient.x - vpR.left - w/2;
    let top = midClient.y - vpR.top - h - 12;
    left = Math.max(8, Math.min(vpR.width - w - 8, left));
    top = Math.max(8, Math.min(vpR.height - h - 8, top));
    state.measurePopupPos = {x:left, y:top};
    el.style.left = left + 'px';
    el.style.top = top + 'px';
  }
  let markerPopupDrag = null;
  let markerPopupHooksBound = false;
  function ensureMarkerFloatPopup(){
    const vp = document.getElementById('canvas-viewport');
    if(!vp) return null;
    let el = document.getElementById('markerFloatPopup');
    if(!el){
      el = document.createElement('div');
      el.id = 'markerFloatPopup';
      el.className = 'marker-float-popup measure-float-popup';
      el.hidden = true;
      el.innerHTML =
        '<div class="measure-float-head">'+
        '<div class="measure-float-head-text"><span class="measure-float-title">Fabric marker</span>'+
        '<span class="measure-float-sub">Drag pieces inside the dashed area</span></div>'+
        '<button type="button" class="measure-float-close" title="Hide marker layout" aria-label="Hide marker layout">&times;</button></div>'+
        '<div class="marker-float-body"><svg id="markerFloatStage" class="marker-float-stage" xmlns="http://www.w3.org/2000/svg"></svg></div>';
      vp.appendChild(el);
    }
    if(!markerPopupHooksBound){
      markerPopupHooksBound = true;
      const head = el.querySelector('.measure-float-head');
      const stage = markerFloatStageEl();
      head.addEventListener('mousedown', (e)=>{
        if(e.button!==0 || e.target.closest('.measure-float-close')) return;
        e.preventDefault();
        const box = el.getBoundingClientRect();
        const vpR = vp.getBoundingClientRect();
        markerPopupDrag = {
          startX: e.clientX, startY: e.clientY,
          origLeft: box.left - vpR.left, origTop: box.top - vpR.top,
        };
      });
      document.addEventListener('mousemove', (e)=>{
        if(!markerPopupDrag) return;
        const vpEl = document.getElementById('canvas-viewport');
        if(!vpEl) return;
        const dx = e.clientX - markerPopupDrag.startX;
        const dy = e.clientY - markerPopupDrag.startY;
        state.markerPopupPos = {
          x: Math.max(0, markerPopupDrag.origLeft + dx),
          y: Math.max(0, markerPopupDrag.origTop + dy),
        };
        const pop = document.getElementById('markerFloatPopup');
        if(pop){
          pop.style.left = state.markerPopupPos.x + 'px';
          pop.style.top = state.markerPopupPos.y + 'px';
        }
      });
      document.addEventListener('mouseup', ()=>{ markerPopupDrag = null; });
      document.addEventListener('mousemove', (e)=>{
        if(!state.drag || state.drag.type!=='placement' || !state.drag.useMarkerSvg) return;
        const pos = markerSvgPointFromClient(e.clientX, e.clientY);
        if(!pos) return;
        const p = markerPlacementById(state.drag.placementId);
        if(p){
          const dxm = pos.x - state.drag.startMouse.x;
          const dym = pos.y - state.drag.startMouse.y;
          p.x = state.drag.startX + pxToCmAbs(dxm);
          p.y = state.drag.startY + pxToCmAbs(dym);
          clampMarkerPlacementToFabric(p);
          if(state.marker.lengthMode==='auto') fitMarkerLength();
        }
        scheduleRender();
      });
      el.querySelector('.measure-float-close').addEventListener('click', (e)=>{
        e.stopPropagation();
        state.markerPopupHidden = true;
        render();
      });
      if(stage){
        stage.addEventListener('mousedown', (e)=>{
          if(state.tool!=='marker' || e.button!==0) return;
          const placementAttr = e.target.getAttribute && e.target.getAttribute('data-placement');
          if(placementAttr===null) return;
          e.preventDefault();
          e.stopPropagation();
          const p = markerPlacementById(+placementAttr);
          if(!p) return;
          const pos = markerSvgPointFromClient(e.clientX, e.clientY);
          if(!pos) return;
          state.marker.selectedId = p.id;
          state.drag = {type:'placement', placementId:p.id, startMouse:pos, startX:p.x, startY:p.y, useMarkerSvg:true};
          render();
        });
      }
    }
    return el;
  }
  function syncMarkerFloatPopup(){
    const el = ensureMarkerFloatPopup();
    if(!el) return;
    const show = state.tool==='marker' && !state.markerPopupHidden;
    el.hidden = !show;
    if(!show) return;
    const wcsUi = uiColors();
    const stage = markerFloatStageEl();
    if(!stage) return;
    const {g, frame} = buildMarkerLayoutSvgContent(wcsUi);
    stage.setAttribute('viewBox', '0 0 '+frame.vbW+' '+frame.vbH);
    stage.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    stage.innerHTML = '';
    stage.appendChild(g);
    const sizeLine = cmToDisplayUnit(state.marker.widthCm).toFixed(1)+' \u00d7 '+cmToDisplayUnit(state.marker.lengthCm).toFixed(1)+' '+state.unit;
    const sub = el.querySelector('.measure-float-sub');
    if(sub) sub.textContent = sizeLine+' \u2014 drag pieces inside the dashed fabric';
    const vp = document.getElementById('canvas-viewport');
    if(!vp) return;
    const vpR = vp.getBoundingClientRect();
    if(state.markerPopupPos){
      el.style.left = state.markerPopupPos.x + 'px';
      el.style.top = state.markerPopupPos.y + 'px';
      return;
    }
    const w = Math.min(frame.vbW + 28, vpR.width - 24);
    let left = Math.max(12, vpR.width - w - 16);
    let top = Math.max(12, vpR.height * 0.38);
    left = Math.max(8, Math.min(vpR.width - w - 8, left));
    top = Math.max(8, Math.min(vpR.height - 120, top));
    state.markerPopupPos = {x:left, y:top};
    el.style.left = left + 'px';
    el.style.top = top + 'px';
    el.style.width = w + 'px';
  }
  function findNearestVertex(pos){
    let best=null,bestD=SNAP;
    state.shapes.forEach(s=>s.points.forEach((p,idx)=>{ const d=dist(p,pos); if(d<bestD){ bestD=d; best={shapeId:s.id,index:idx,point:p}; } }));
    return best;
  }
  function findNearestVertexOnShape(shape, pos, maxPx){
    if(!shape || !shape.points) return null;
    let best=null, bestD=maxPx!=null?maxPx:SNAP;
    shape.points.forEach((p,idx)=>{
      const d = dist(p,pos);
      if(d<=bestD){ bestD=d; best={shapeId:shape.id, index:idx, point:{...p}}; }
    });
    return best;
  }
  function measurePointFromVertex(shape, idx){
    const p = shape.points[idx];
    return {x:p.x, y:p.y, shapeId:shape.id, index:idx};
  }
  /** Measure tool: prefer the vertex/control actually clicked, then cm-based snap (not the tiny SNAP px radius). */
  function resolveMeasureClick(pos, target){
    if(target && target.getAttribute){
      const ptShape = target.getAttribute('data-shape-point');
      if(ptShape!==null && target.hasAttribute('data-point-index')){
        const s = shapeById(+ptShape);
        const idx = +target.getAttribute('data-point-index');
        if(s && s.points[idx]) return measurePointFromVertex(s, idx);
      }
      const btnShape = target.getAttribute('data-button-point');
      if(btnShape!==null && target.hasAttribute('data-button-index')){
        const s = shapeById(+btnShape);
        const bi = +target.getAttribute('data-button-index');
        const bp = s && s.buttonPoints && s.buttonPoints[bi];
        if(bp) return {x:bp.x, y:bp.y, shapeId:s.id, buttonIndex:bi};
      }
    }
    const vPick = pickVertexAtClick(pos, false);
    if(vPick){
      const s = shapeById(vPick.shapeId);
      if(s && s.points[vPick.index]) return measurePointFromVertex(s, vPick.index);
    }
    const markerSnap = findNearestCutlineSnapWithin(pos, cmToPxAbs(1.35), null);
    if(markerSnap){
      const pt = markerSnap.point;
      if(markerSnap.kind==='vertex') return {x:pt.x, y:pt.y, shapeId:markerSnap.shapeId, index:markerSnap.index};
      return {x:pt.x, y:pt.y, shapeId:markerSnap.shapeId, buttonIndex:markerSnap.index};
    }
    let bestEdge = null;
    state.shapes.forEach(s=>{
      if(s.mirrorOf) return;
      const ep = pickEdgeForNotchTool(s, pos);
      if(!ep) return;
      const cand = {shapeId:s.id, edgeIndex:ep.edgeIndex, t:ep.t, dist:ep.dist};
      if(!bestEdge || cand.dist < bestEdge.dist) bestEdge = cand;
    });
    if(bestEdge && bestEdge.dist <= cmToPxAbs(1.25)){
      const s = shapeById(bestEdge.shapeId);
      const {point} = edgePointAndNormal(s, bestEdge.edgeIndex, bestEdge.t);
      return {x:point.x, y:point.y, shapeId:s.id, edgeIndex:bestEdge.edgeIndex, edgeT:bestEdge.t};
    }
    let pt = {x:pos.x, y:pos.y};
    if(state.snapEnabled) pt = snapToGrid(pt);
    if(state.guides.length) pt = snapToGuides(pt);
    return pt;
  }
  // Same idea as findNearestVertex but with a caller-chosen radius — used to stick a dragged cut-line
  // point onto a nearby piece vertex once it gets within that distance.
  function findNearestVertexWithin(pos, maxPx){
    let best=null,bestD=maxPx;
    state.shapes.forEach(s=>s.points.forEach((p,idx)=>{ const d=dist(p,pos); if(d<bestD){ bestD=d; best={shapeId:s.id,index:idx,point:p}; } }));
    return best;
  }
  /** Snap a moved vertex onto another corner (any piece) — skips the dragged point. */
  function findNearestStickVertex(pos, fromShapeId, skipIdx, maxPx){
    let best=null, bestD=maxPx;
    state.shapes.forEach(s=>{
      s.points.forEach((p,idx)=>{
        if(s.id===fromShapeId && idx===skipIdx) return;
        const d = dist(p, pos);
        if(d<bestD){ bestD=d; best={shapeId:s.id, index:idx, point:{x:p.x,y:p.y}}; }
      });
    });
    return best;
  }
  /** Nearest piece vertex or button/internal marker — for cut-line snapping on one piece. */
  function findNearestCutlineSnapWithin(pos, maxPx, onlyShapeId){
    let best=null, bestD=maxPx;
    state.shapes.forEach(s=>{
      if(onlyShapeId!=null && s.id!==onlyShapeId) return;
      s.points.forEach((p,idx)=>{
        const d=dist(p,pos);
        if(d<bestD) bestD=d, best={shapeId:s.id, kind:'vertex', index:idx, point:{x:p.x,y:p.y}};
      });
      (s.buttonPoints||[]).forEach((bp,bi)=>{
        const d=dist(bp,pos);
        if(d<bestD) bestD=d, best={shapeId:s.id, kind:'button', index:bi, point:{x:bp.x,y:bp.y}};
      });
    });
    return best;
  }
  /** Cut-line points coincident with a boundary vertex move with that vertex (piece-local glue). */
  function moveGluedCutlinePoints(shape, oldPt, newPt, gluePx){
    if(!shape || !shape.internalLines || !oldPt || !newPt) return;
    const ddx = newPt.x - oldPt.x, ddy = newPt.y - oldPt.y;
    if(!ddx && !ddy) return;
    const glue = gluePx != null ? gluePx : CUTLINE_VERTEX_BLOCK_PX();
    shape.internalLines.forEach(line=>{
      if(!line.points) return;
      line.points.forEach(p=>{
        if(dist(p, oldPt) <= glue){ p.x += ddx; p.y += ddy; }
      });
      if(line.segControl){
        line.segControl.forEach(c=>{
          if(!c) return;
          if(Array.isArray(c)){
            c.forEach(h=>{ if(dist(h, oldPt) <= glue){ h.x += ddx; h.y += ddy; } });
          } else if(dist(c, oldPt) <= glue){
            c.x += ddx; c.y += ddy;
          }
        });
      }
    });
  }
  function distPointToSegment(p, a, b){
    const dx=b.x-a.x, dy=b.y-a.y;
    const len2=dx*dx+dy*dy;
    if(len2<1e-12) return dist(p,a);
    let t=((p.x-a.x)*dx+(p.y-a.y)*dy)/len2;
    t=Math.max(0, Math.min(1, t));
    const qx=a.x+t*dx, qy=a.y+t*dy;
    return Math.hypot(p.x-qx, p.y-qy);
  }
  /** Prefer dragging an internal cut line when the click is on or near it (avoids moving the whole piece). */
  function pickNearestInternalCutline(shape, pos, maxPx){
    if(!shape || !shape.internalLines) return null;
    let best=null;
    shape.internalLines.forEach((line, li)=>{
      if(!line.points || line.points.length<2) return;
      for(let i=0;i<line.points.length-1;i++){
        const d = distPointToSegment(pos, line.points[i], line.points[i+1]);
        if(d<=maxPx && (!best || d<best.dist)) best = {li, dist:d};
      }
    });
    return best;
  }
  function beginCutlineLineDrag(shapeId, li, pos){
    const shape = shapeById(shapeId);
    if(!shape || !shape.internalLines || !shape.internalLines[li]) return false;
    const line = shape.internalLines[li];
    state.selectedShapeId = shapeId;
    state.selectedCutline = {shapeId, li};
    state.selectedCutlineSeg = null;
    rightPanelTab = 'properties';
    state.drag = {type:'cutline-move', shapeId, li,
      startMouse:pos,
      startPoints: line.points.map(p=>({...p})),
      startControls: line.segControl ? line.segControl.map(c=> c ? (Array.isArray(c)?[{...c[0]},{...c[1]}]:{...c}) : null) : []};
    return true;
  }
  /** Merged pieces keep old half-outline snapshots; drop them once the outer boundary is edited. */
  function dropMergeHalvesAfterBoundaryEdit(shape){
    if(shape && shape.mergeHalves && shape.mergeHalves.length) shape.mergeHalves = null;
  }
  const CUTLINE_VERTEX_BLOCK_PX = ()=> cmToPxAbs(0.55);
  const BUTTON_CUTLINE_GRADE_GLUE_PX = ()=> CUTLINE_VERTEX_BLOCK_PX();
  function clonePointGrade(pg){ return ensurePointGradeArray(pg).map(g=>({dx:g.dx, dy:g.dy})); }
  function cutlinePointsGluedToPoint(shape, pt, eps){
    if(!shape || !shape.internalLines || !pt) return [];
    eps = eps != null ? eps : BUTTON_CUTLINE_GRADE_GLUE_PX();
    const hits = [];
    shape.internalLines.forEach((line, li)=>{
      (line.points||[]).forEach((p, pi)=>{
        if(dist(p, pt) <= eps) hits.push({li, pi, point: p});
      });
    });
    return hits;
  }
  function buttonIndexGluedToPoint(shape, pt, eps){
    if(!shape || !shape.buttonPoints || !pt) return null;
    eps = eps != null ? eps : BUTTON_CUTLINE_GRADE_GLUE_PX();
    let best = null, bestD = eps;
    shape.buttonPoints.forEach((bp, bi)=>{
      const d = dist(bp, pt);
      if(d <= bestD){ bestD = d; best = bi; }
    });
    return best;
  }
  /** Cut-line points stuck on a button share the same grade rules (and pin state). */
  function syncGluedButtonCutlineGrades(shape, source){
    if(!shape || !source) return;
    const eps = BUTTON_CUTLINE_GRADE_GLUE_PX();
    const copyToCutlinePt = (pt, pg, excluded)=>{
      pt.pointGrade = clonePointGrade(pg);
      pt.gradeExcluded = !!excluded;
      if(pt.gradeExcluded) pt.pointGrade = pt.pointGrade.map(()=>({dx:0,dy:0}));
    };
    const copyToButton = (bp, pg, excluded)=>{
      ensureButtonPointGrades(bp);
      bp.gradeExcluded = !!excluded;
      bp.pointGrade = clonePointGrade(pg);
      if(bp.gradeExcluded) bp.pointGrade = bp.pointGrade.map(()=>({dx:0,dy:0}));
    };
    if(source.buttonIdx != null){
      const bp = shape.buttonPoints && shape.buttonPoints[source.buttonIdx];
      if(!bp) return;
      ensureButtonPointGrades(bp);
      cutlinePointsGluedToPoint(shape, bp, eps).forEach(({point})=> copyToCutlinePt(point, bp.pointGrade, bp.gradeExcluded));
    } else if(source.cutline){
      const line = shape.internalLines && shape.internalLines[source.cutline.li];
      const pt = line && line.points[source.cutline.pi];
      if(!pt) return;
      ensureCutlinePointGrades(line);
      const bi = buttonIndexGluedToPoint(shape, pt, eps);
      if(bi != null) copyToButton(shape.buttonPoints[bi], pt.pointGrade, pt.gradeExcluded);
      cutlinePointsGluedToPoint(shape, pt, eps).forEach(({point})=>{
        if(point === pt) return;
        copyToCutlinePt(point, pt.pointGrade, pt.gradeExcluded);
      });
    }
  }
  /** Preview/bake: use a glued button or cut-line partner's rules when this marker has none. */
  function gluedPartnerPointGrade(shape, pt, selfPg){
    const eps = BUTTON_CUTLINE_GRADE_GLUE_PX();
    if(markerGradeHasOwnRules(ensurePointGradeArray(selfPg))){
      return {pg: selfPg, excluded: !!(pt && pt.gradeExcluded)};
    }
    const bi = buttonIndexGluedToPoint(shape, pt, eps);
    if(bi != null){
      const bp = shape.buttonPoints[bi];
      ensureButtonPointGrades(bp);
      if(bp.gradeExcluded) return {pg: selfPg, excluded: true};
      if(markerGradeHasOwnRules(bp.pointGrade)) return {pg: bp.pointGrade, excluded: false};
    }
    for(const {point} of cutlinePointsGluedToPoint(shape, pt, eps)){
      if(point === pt) continue;
      ensurePointGradeArray(point.pointGrade);
      if(point.gradeExcluded) return {pg: selfPg, excluded: true};
      if(markerGradeHasOwnRules(point.pointGrade)) return {pg: point.pointGrade, excluded: false};
    }
    return {pg: selfPg, excluded: !!(pt && pt.gradeExcluded)};
  }
  function cutlinePointsNearVertex(shape, vtx, eps){
    if(!shape || !shape.internalLines) return false;
    eps = eps != null ? eps : CUTLINE_VERTEX_BLOCK_PX();
    for(let li=0; li<shape.internalLines.length; li++){
      const line = shape.internalLines[li];
      if(!line.points) continue;
      for(let pi=0; pi<line.points.length; pi++){
        if(dist(line.points[pi], vtx) <= eps) return {li, pi};
      }
    }
    return null;
  }
  function pickCutlinePointAt(pos, maxPx, onlyShapeId){
    let best=null;
    state.shapes.forEach(s=>{
      if(s.mirrorOf) return;
      if(onlyShapeId!=null && s.id!==onlyShapeId) return;
      (s.internalLines||[]).forEach((line, li)=>{
        if(!line.points) return;
        line.points.forEach((p, pi)=>{
          const d = dist(p, pos);
          if(d<=maxPx && (!best || d<best.dist)) best = {shapeId:s.id, li, pi, dist:d};
        });
      });
    });
    return best;
  }
  function beginCutlinePointDrag(shapeId, li, pi, pos){
    const shape = shapeById(shapeId);
    if(!shape || !shape.internalLines || !shape.internalLines[li]) return false;
    const p = shape.internalLines[li].points[pi];
    state.selectedShapeId = shapeId;
    state.selectedPointIndex = null;
    state.selectedCutline = {shapeId, li};
    state.selectedCutlinePointIndex = pi;
    state.selectedGradeCutline = {li, pi};
    const bi = buttonIndexGluedToPoint(shape, p);
    if(bi != null){
      state.buttonSel.shapeId = shapeId;
      state.buttonSel.selectedIdx = bi;
      state.selectedGradeButton = bi;
      state.selectMultiButtons = [bi];
      state.selectMultiCutlinePoints = [{shapeId, li, pi}];
    } else {
      state.buttonSel.selectedIdx = null;
      state.selectedGradeButton = null;
      state.selectMultiButtons = [];
      state.selectMultiCutlinePoints = [{shapeId, li, pi}];
    }
    state.drag = {type:'cutline-point', shapeId, li, pi, startMouse:pos, start:{...p},
      startPointGrade: p.pointGrade ? p.pointGrade.map(g=>({...g})) : null};
    return true;
  }
  function matchLineToBoundary(shape, line){
    if(line.points.length<2) return null;
    const startP = line.points[0], endP = line.points[line.points.length-1];
    let startIdx=-1, endIdx=-1, bestS=SNAP, bestE=SNAP;
    shape.points.forEach((p,idx)=>{
      const ds = dist(p,startP); if(ds<bestS){ bestS=ds; startIdx=idx; }
      const de = dist(p,endP); if(de<bestE){ bestE=de; endIdx=idx; }
    });
    if(startIdx===-1 || endIdx===-1 || startIdx===endIdx) return null;
    return {startIdx, endIdx};
  }

  let panWindowMoveAttached = false;
  function onPanWindowMove(e){
    if(!state.drag || state.drag.type!=='pan') return;
    const p0 = svgPointFromClient(state.drag.startClient.x, state.drag.startClient.y);
    const p1 = svgPointFromClient(e.clientX, e.clientY);
    view.x = state.drag.startView.x - (p1.x - p0.x);
    view.y = state.drag.startView.y - (p1.y - p0.y);
    applyView();
  }
  function detachPanWindowMove(){
    if(!panWindowMoveAttached) return;
    window.removeEventListener('mousemove', onPanWindowMove);
    panWindowMoveAttached = false;
  }
  function attachPanWindowMove(){
    if(panWindowMoveAttached) return;
    window.addEventListener('mousemove', onPanWindowMove);
    panWindowMoveAttached = true;
  }
  function targetIsCanvasBackground(target){
    if(!target) return true;
    if(target === svg || target.id === 'stage') return true;
    const tag = (target.tagName||'').toLowerCase();
    if(tag === 'svg') return true;
    if((tag === 'line' || tag === 'rect' || tag === 'text') && target.getAttribute('pointer-events') === 'none') return true;
    return false;
  }
  function canvasPointerOnEmptySpace(pos, target, altKey){
    if(state.tool==='draw' && state.draw && state.draw.points.length) return false;
    if(targetIsCanvasBackground(target)) return true;
    return !resolveSelectClick(pos, target, altKey);
  }
  function beginPanDrag(e){
    state.drag = {type:'pan', startClient:{x:e.clientX,y:e.clientY}, startView:{x:view.x,y:view.y}};
    attachPanWindowMove();
    if(svg) svg.style.cursor = 'grabbing';
    if(e && e.preventDefault) e.preventDefault();
  }
  function tryBeginPanFromPointer(e, pos, target){
    if(e.button !== 0 && e.button !== 1 && e.button !== 2) return false;
    if(e.button===1 || e.button===2){
      beginPanDrag(e);
      return true;
    }
    const onEmpty = canvasPointerOnEmptySpace(pos, target, e.altKey);
    const panActive = state.tool==='pan' || state.spacePanHeld;
    if(panActive){
      beginPanDrag(e);
      return true;
    }
    if(onEmpty){
      const now = performance.now();
      const quick = now - state.lastEmptyPanClick.t < 550 &&
        Math.hypot(pos.x - state.lastEmptyPanClick.x, pos.y - state.lastEmptyPanClick.y) < cmToPx(2);
      state.lastEmptyPanClick = {t:now, x:pos.x, y:pos.y};
      if(quick || (e.detail && e.detail >= 2)){
        if(state.tool !== 'pan') selectTool('pan');
        beginPanDrag(e);
        return true;
      }
    }
    return false;
  }

  svg = getStage();
  if(svg){
  svg.addEventListener('mousedown',(e)=>{
    const pos = mousePos(e);
    const target = e.target;

    if(tryBeginPanFromPointer(e, pos, target)) return;

    if(state.tool==='marker'){
      const bodyId = target.getAttribute('data-shape-body');
      const edgeId = target.getAttribute('data-shape-edge');
      const pickId = bodyId ? +bodyId : (edgeId ? +edgeId : resolvePieceInteriorShapeId(pos, target));
      if(pickId != null){
        const sh = shapeById(pickId);
        if(sh && sh.closed && !sh.mirrorOf){
          addPieceToMarker(sh.id, 1);
          state.selectedShapeId = sh.id;
          render();
          return;
        }
      }
      state.marker.selectedId = null;
      render();
      return;
    }

    if(state.tool==='select' || state.tool==='guide'){
      const guideAttr = target.getAttribute('data-guide');
      if(guideAttr!==null){
        const gd = state.guides.find(g=>g.id===+guideAttr);
        if(gd){
          state.selectedGuideId = gd.id;
          state.drag = {type:'guide', guideId:gd.id, startMouse:pos, startPos:gd.pos};
          render();
          return;
        }
      }
      if(state.tool==='guide'){
        // clicked empty canvas while in the Guide tool — drop a new one. Shift+click for horizontal, plain click for vertical.
        const type = e.shiftKey ? 'h' : 'v';
        let gpos = type==='v' ? pos.x : pos.y;
        if(state.snapEnabled) gpos = snapToGrid1D(gpos);
        const ng = {id:uid(), type, pos:gpos};
        state.guides.push(ng);
        state.selectedGuideId = ng.id;
        state.drag = {type:'guide', guideId:ng.id, startMouse:pos, startPos:gpos};
        render();
        return;
      }
    }

    if(state.tool==='rectangle'){
      addRectangle(pxToCm(pos.x), pxToCm(pos.y), state.rectForm.length, state.rectForm.width);
      render();
      return;
    }
    if(state.tool==='circle'){
      addCircleAtPlacement(pxToCm(pos.x), pxToCm(pos.y), state.circleForm.radius);
      render();
      return;
    }
    if(state.tool==='ellipse'){
      addEllipseAtPlacement(pxToCm(pos.x), pxToCm(pos.y), state.ellipseForm.rx, state.ellipseForm.ry);
      render();
      return;
    }
    if(state.tool==='polygon'){
      addRegularPolygonAtPlacement(pxToCm(pos.x), pxToCm(pos.y), state.polygonForm.sides, state.polygonForm.radius);
      render();
      return;
    }

    if(state.tool==='mirror' && e.button===0 && state.mirrorTargetId){
      const tgt = shapeById(state.mirrorTargetId);
      if(tgt && tgt.mirrorAxisFinished && !state.mirrorAxisEditing) { /* locked until Edit axis */ }
      else {
      const ptShapeId = target.getAttribute('data-shape-point');
      const bodyId = target.getAttribute('data-shape-body') || target.getAttribute('data-shape-edge');
      const onTargetBody = bodyId && +bodyId===state.mirrorTargetId;
      const drawFromPiece = onTargetBody && (!ptShapeId || !e.shiftKey);
      if(drawFromPiece || (!ptShapeId && !bodyId)){
        let start = {x:pos.x, y:pos.y};
        if(state.snapEnabled) start = snapToGrid(start);
        state.drag = {type:'mirror-axis', start, current: {...start}};
        return;
      }
      }
    }

    if(state.tool==='draw'){
      if(e.detail>1) return;
      if(!state.draw) state.draw = freshDrawBuffer(false);
      const joinToPiece = e.ctrlKey || e.metaKey;
      let attach = null;
      let pt;
      if(joinToPiece){
        state.draw.joinToPiece = true;
        attach = resolveDrawPointAttachment(pos, target);
        if(attach && attach.kind==='vertex'){
          const s = shapeById(attach.shapeId);
          pt = s ? {x:s.points[attach.index].x, y:s.points[attach.index].y} : {x:pos.x,y:pos.y};
        } else if(attach && attach.kind==='edge'){
          pt = {x:attach.point.x, y:attach.point.y};
        } else {
          pt = {x:pos.x,y:pos.y};
          if(state.guides.length) pt = snapToGuides(pt);
        }
      } else if(drawUsesPolylinePreview() && state.draw.points.length && state.draw.previewPos){
        pt = {x:state.draw.previewPos.x, y:state.draw.previewPos.y};
      } else {
        pt = snapDrawClickPoint(pos, target);
      }
      if(state.draw.points.length>=3 && (state.drawPreset==='closed' || state.drawRibbonKind==='polygon' || state.drawRibbonKind==='closedPiece')){
        const first = state.draw.points[0];
        if(dist(pt, first) <= DRAW_CONNECT_PX()){
          state.draw.points.push({x:first.x, y:first.y});
          finishDrawAndContinueDrawing(true);
          render();
          return;
        }
      }
      if(state.draw.points.length>0) state.draw.segCurve.push(state.draw.curveMode);
      state.draw.points.push(pt);
      state.draw.attaches.push(attach);
      state.draw.previewPos = null;
      render(); return;
    }

    if(state.tool==='seam'){
      const ptShapeId = target.getAttribute('data-shape-point');
      if(ptShapeId!==null && target.hasAttribute('data-point-index')){
        const idx = +target.getAttribute('data-point-index');
        const sid = +ptShapeId;
        const sh = shapeById(sid);
        if(sh && sh.mirrorOf){ render(); return; }
        state.selectedCorner = {shapeId:sid, pointIndex:idx};
        state.selectedShapeId = sid;
        state.selectedPointIndex = idx;
        state.selectedEdge = null;
        const sr = state.seamRange;
        if(sr.shapeId!==sid || sr.indices.length>=2){
          state.seamRange = {shapeId:sid, indices:[idx]};
        } else if(!sr.indices.includes(idx)){
          sr.indices.push(idx);
        }
        render();
        return;
      }
      const edgeId = target.getAttribute('data-shape-edge');
      if(edgeId!==null && target.hasAttribute('data-edge-index')){
        const sh = shapeById(+edgeId);
        if(sh && sh.mirrorOf){ render(); return; }
        state.selectedEdge = {shapeId:+edgeId, index:+target.getAttribute('data-edge-index')};
        state.selectedShapeId = +edgeId;
        state.selectedPointIndex = null;
        state.selectedCorner = null;
        render();
        return;
      }
      const bodyId = target.getAttribute('data-shape-body') || target.getAttribute('data-shape-edge');
      if(bodyId){
        const s = shapeById(+bodyId);
        if(s && !s.mirrorOf){
          const snapV = findNearestVertexOnShape(s, pos, cmToPx(1.45));
          if(snapV){
            const idx = snapV.index;
            state.selectedCorner = {shapeId:s.id, pointIndex:idx};
            state.selectedShapeId = s.id;
            state.selectedPointIndex = idx;
            state.selectedEdge = null;
            const sr = state.seamRange;
            if(sr.shapeId!==s.id || sr.indices.length>=2){
              state.seamRange = {shapeId:s.id, indices:[idx]};
            } else if(!sr.indices.includes(idx)){
              sr.indices.push(idx);
            }
            render();
            return;
          }
          const pick = pickEdgeForNotchTool(s, pos);
          if(pick){
            state.selectedEdge = {shapeId:s.id, index:pick.edgeIndex};
            state.selectedShapeId = s.id;
            state.selectedPointIndex = null;
            state.selectedCorner = null;
          }
          render();
        }
      }
      return;
    }

    if(state.tool==='notch'){
      const notchShapeId = target.getAttribute('data-shape-notch');
      if(notchShapeId!==null && target.hasAttribute('data-notch-index')){
        const s = shapeById(+notchShapeId);
        const ni = +target.getAttribute('data-notch-index');
        const nt = s.notches[ni];
        if(nt){
          state.selectedEdge = {shapeId:+notchShapeId, index:nt.edgeIndex};
          state.selectedShapeId = +notchShapeId;
          state.editingNotch = {shapeId:+notchShapeId, index:ni};
          const previewSi = target.getAttribute('data-grade-preview-size');
          state.editingNotchGradeSize = previewSi != null ? +previewSi : state.baseSizeIndex;
          syncNotchFormForEditTarget(s, nt);
          render();
        }
        return;
      }
      const edgeId = target.getAttribute('data-shape-edge');
      if(edgeId!==null && target.hasAttribute('data-edge-index')){
        const s = shapeById(+edgeId);
        const idx = +target.getAttribute('data-edge-index');
        if(s) applyNotchEdgeSelection(s, {edgeIndex:idx, ...findNearestPointOnEdge(s, idx, pos)});
        render();
        return;
      }
      const bodyId = target.getAttribute('data-shape-body');
      if(bodyId){
        const s = shapeById(+bodyId);
        if(s){
          const pick = pickEdgeForNotchTool(s, pos);
          if(pick) applyNotchEdgeSelection(s, pick);
        }
        render();
        return;
      }
      return;
    }

    if(state.tool==='blend'){
      const ptShapeId = target.getAttribute('data-shape-point');
      const bodyId = target.getAttribute('data-shape-body') || target.getAttribute('data-shape-edge');
      const bsel = state.blendSelection;
      if(ptShapeId!==null && +ptShapeId===bsel.shapeId){
        const idx = +target.getAttribute('data-point-index');
        if(bsel.indices.length>=2) bsel.indices=[];
        if(!bsel.indices.includes(idx)) bsel.indices.push(idx);
      } else if(bodyId){
        state.blendSelection = {shapeId:+bodyId, indices:[]};
      }
      render(); return;
    }

    if(toolIsGradeFamily()){
      const wantMeasure = state.measureEnabled && (state.measurePickArmed || e.altKey);
      if(wantMeasure){
        pushMeasurePoint(pos, target);
        render();
        return;
      }
      const notchShapeId = target.getAttribute('data-shape-notch');
      if(notchShapeId!==null && target.hasAttribute('data-notch-index')){
        const sid = +notchShapeId;
        const s = shapeById(sid);
        const ni = +target.getAttribute('data-notch-index');
        const nt = s && s.notches[ni];
        if(nt){
          state.tool = 'notch';
          state.ribbonToolId = 'notch';
          rightPanelTab = 'properties';
          state.selectedShapeId = s.mirrorOf ? s.mirrorOf.sourceId : sid;
          state.selectedEdge = {shapeId: sid, index: nt.edgeIndex};
          state.editingNotch = {shapeId: sid, index: ni};
          state.selectedGradeNotch = null;
          const previewSi = target.getAttribute('data-grade-preview-size');
          state.editingNotchGradeSize = previewSi != null ? +previewSi : state.baseSizeIndex;
          syncNotchFormForEditTarget(s, nt);
          clearGradeSubSelections();
          clearGradeMultiCorners();
        }
        render(); return;
      }
      const btnShapeId = target.getAttribute('data-button-point');
      if(btnShapeId!==null && target.hasAttribute('data-button-index')){
        const clicked = shapeById(+btnShapeId);
        const bi = +target.getAttribute('data-button-index');
        const sid = clicked && clicked.mirrorOf ? clicked.mirrorOf.sourceId : +btnShapeId;
        state.selectedShapeId = sid;
        state.selectedGradeButton = bi;
        state.buttonSel.shapeId = sid;
        state.buttonSel.selectedIdx = bi;
        if(clicked && clicked.mirrorOf && sid !== clicked.id){
          const src = shapeById(sid);
          if(src && src.buttonPoints && bi >= src.buttonPoints.length) state.selectedGradeButton = null;
        }
        state.selectedPointIndex = null;
        state.selectedEdge = null;
        state.selectedGradeNotch = null;
        clearGradeMultiCorners();
        const srcShape = shapeById(sid);
        const bp = srcShape && srcShape.buttonPoints && srcShape.buttonPoints[bi];
        const glued = bp ? cutlinePointsGluedToPoint(srcShape, bp) : [];
        if(glued.length){
          state.selectedGradeCutline = {li: glued[0].li, pi: glued[0].pi};
          state.selectMultiCutlinePoints = glued.map(g=>({shapeId:sid, li:g.li, pi:g.pi}));
          state.selectMultiButtons = [bi];
        } else {
          state.selectedGradeCutline = null;
          clearSelectMultiMarkers();
        }
        rightPanelTab = 'grading';
        state.tool = 'grade';
        state.ribbonToolId = 'grade';
        render(); return;
      }
      const clPtShape = target.getAttribute('data-cutline-point');
      if(clPtShape!==null && target.hasAttribute('data-cutline-line') && target.hasAttribute('data-cutline-pt-index')){
        const clicked = shapeById(+clPtShape);
        state.selectedShapeId = clicked && clicked.mirrorOf ? clicked.mirrorOf.sourceId : +clPtShape;
        state.selectedGradeCutline = {li:+target.getAttribute('data-cutline-line'), pi:+target.getAttribute('data-cutline-pt-index')};
        state.selectedPointIndex = null;
        state.selectedEdge = null;
        state.selectedGradeNotch = null;
        clearGradeMultiCorners();
        const srcShape = shapeById(state.selectedShapeId);
        const line = srcShape && srcShape.internalLines && srcShape.internalLines[state.selectedGradeCutline.li];
        const pt = line && line.points[state.selectedGradeCutline.pi];
        const gbi = buttonIndexGluedToPoint(srcShape, pt);
        if(gbi != null){
          state.selectedGradeButton = gbi;
          state.buttonSel.shapeId = state.selectedShapeId;
          state.buttonSel.selectedIdx = gbi;
          state.selectMultiButtons = [gbi];
          state.selectMultiCutlinePoints = [{shapeId:state.selectedShapeId, li:state.selectedGradeCutline.li, pi:state.selectedGradeCutline.pi}];
        } else {
          state.selectedGradeButton = null;
          clearSelectMultiMarkers();
        }
        render(); return;
      }
      const ptShapeId = target.getAttribute('data-shape-point');
      if(ptShapeId!==null && target.hasAttribute('data-point-index')){
        const clicked = shapeById(+ptShapeId);
        const sid = clicked && clicked.mirrorOf ? clicked.mirrorOf.sourceId : +ptShapeId;
        const idx = +target.getAttribute('data-point-index');
        state.selectedShapeId = sid;
        state.selectedEdge = null;
        clearGradeSubSelections();
        if(e.shiftKey){
          const list = state.gradeMultiCorners.slice();
          const pos = list.indexOf(idx);
          if(pos >= 0) list.splice(pos, 1);
          else list.push(idx);
          state.gradeMultiCorners = list.sort((a,b)=>a-b);
          state.selectedPointIndex = list.length ? list[0] : null;
          if(!list.length) clearGradeMultiCorners();
        } else {
          state.selectedPointIndex = idx;
          state.gradeMultiCorners = [idx];
        }
        render(); return;
      }
      const edgeShapeId = target.getAttribute('data-shape-edge');
      if(edgeShapeId!==null && target.hasAttribute('data-edge-index')){
        const clicked = shapeById(+edgeShapeId);
        state.selectedShapeId = clicked && clicked.mirrorOf ? clicked.mirrorOf.sourceId : +edgeShapeId;
        state.selectedEdge = {shapeId: state.selectedShapeId, index: +target.getAttribute('data-edge-index')};
        state.selectedPointIndex = null;
        clearGradeSubSelections();
        clearGradeMultiCorners();
        render(); return;
      }
      const bodyId = target.getAttribute('data-shape-body');
      if(bodyId){
        const clicked = shapeById(+bodyId);
        state.selectedShapeId = clicked && clicked.mirrorOf ? clicked.mirrorOf.sourceId : +bodyId;
        state.selectedPointIndex = null;
        state.selectedEdge = null;
        clearGradeSubSelections();
        clearGradeMultiCorners();
        render();
        return;
      }
      state.drag = {type:'grade-marquee', startMouse:pos, current:pos};
      render();
      return;
    }

    if(state.tool==='mirror'){
      if(state.drag && state.drag.type==='mirror-axis') return;
      const bodyId = target.getAttribute('data-shape-body') || target.getAttribute('data-shape-edge');
      const ptShapeId = target.getAttribute('data-shape-point');
      if(ptShapeId){
        const sid = +ptShapeId;
        const sh = shapeById(sid);
        if(sh && !sh.mirrorOf){
          if(state.mirrorTargetId !== sid){
            state.mirrorTargetId = sid;
            state.mirrorAxis = [];
            state.mirrorAxisLine = null;
            state.mirrorAxisEditing = true;
            sh.mirrorDraftAxis = null;
            sh.mirrorAxisFinished = false;
            sh.mirrorAxisCorner = null;
          }
          const idx = +target.getAttribute('data-point-index');
          if(state.mirrorAxis.length>=2) state.mirrorAxis=[];
          if(!state.mirrorAxis.includes(idx)) state.mirrorAxis.push(idx);
          state.mirrorAxisLine = null;
          sh.mirrorDraftAxis = null;
          sh.mirrorAxisFinished = false;
          sh.mirrorAxisCorner = null;
          state.mirrorAxisEditing = true;
          if(state.mirrorAxis.length===2){
            const A = sh.points[state.mirrorAxis[0]], B = sh.points[state.mirrorAxis[1]];
            if(A && B) state.mirrorAxisLine = {A:{...A}, B:{...B}};
          }
        }
      } else if(bodyId){
        const shapeId = +bodyId;
        const hit = shapeById(shapeId);
        if(hit && hit.mirrorOf){
          const srcId = hit.mirrorOf.sourceId;
          state.mirrorTargetId = srcId;
          restoreMirrorAxisForTarget(srcId);
        } else if(state.mirrorTargetId !== shapeId){
          state.mirrorTargetId = shapeId;
          restoreMirrorAxisForTarget(shapeId);
        }
      }
      render(); return;
    }

    if(state.tool==='merge'){
      const ptShapeId = target.getAttribute('data-shape-point');
      if(ptShapeId!==null && target.hasAttribute('data-point-index')){
        const shapeId=+ptShapeId, idx=+target.getAttribute('data-point-index');
        const m = state.merge;
        m.mergeError = null;
        const alignPair = findJoinedMergePair(shapeId);
        const alignedHere = !!(m.joined || (alignPair && alignPair.A.mergePartnerId === alignPair.B.id));
        if(alignedHere){
          const pair = alignPair;
          if(!pair || (shapeId !== pair.A.id && shapeId !== pair.B.id)) { render(); return; }
          m.unmergePick = {shapeId, idx};
          state.selectedShapeId = shapeId;
          state.selectedPointIndex = idx;
          if(!m.joined) m.joined = true;
          if(!m.combineTouch) m.combineTouch = [];
          if(m.combineTouch.length >= 2) m.combineTouch = [];
          const side = shapeId === pair.A.id ? 'A' : 'B';
          if(m.combineTouch.some(t=>t.side === side)) { render(); return; }
          m.combineTouch.push({side, idx, shapeId});
          render(); return;
        }
        if(m.aShapeId===null){ m.joined=false; m.aShapeId=shapeId; m.aIdx=[idx]; m.bShapeId=null; m.bIdx=[]; m.combineTouch=[]; m.unmergePick=null; }
        else if(shapeId===m.aShapeId){
          if(m.aIdx.length>=2){ m.joined=false; m.aIdx=[idx]; m.bShapeId=null; m.bIdx=[]; m.combineTouch=[]; m.unmergePick=null; }
          else if(!m.aIdx.includes(idx)) m.aIdx.push(idx);
        } else if(m.aIdx.length===2 && m.bShapeId===null && shapeId!==m.aShapeId){
          m.bShapeId=shapeId; m.bIdx=[idx]; m.combineTouch=[]; m.unmergePick=null;
        } else if(shapeId===m.bShapeId){
          if(m.bIdx.length>=2) m.bIdx=[idx];
          else if(!m.bIdx.includes(idx)) m.bIdx.push(idx);
        }
      }
      render(); return;
    }

    if(state.tool==='fold'){
      const ptShapeId = target.getAttribute('data-shape-point');
      const bodyId = target.getAttribute('data-shape-body') || target.getAttribute('data-shape-edge');
      const fs = state.foldSelection;
      if(ptShapeId!==null && +ptShapeId===fs.shapeId){
        const idx = +target.getAttribute('data-point-index');
        if(fs.indices.length>=2) fs.indices=[];
        if(!fs.indices.includes(idx)) fs.indices.push(idx);
      } else if(bodyId){ fs.shapeId=+bodyId; fs.indices=[]; }
      render(); return;
    }

    if(state.tool==='distribute'){
      const ptShapeId = target.getAttribute('data-shape-point');
      const bodyId = target.getAttribute('data-shape-body') || target.getAttribute('data-shape-edge');
      const ds = state.distributeSel;
      if(ptShapeId!==null && target.hasAttribute('data-point-index')){
        const sid = +ptShapeId;
        const sh = shapeById(sid);
        if(sh && sh.mirrorOf){ render(); return; }
        if(ds.shapeId===null || ds.shapeId!==sid){
          ds.shapeId = sid;
          ds.indices = [];
        }
        const idx = +target.getAttribute('data-point-index');
        if(ds.indices.length>=2) ds.indices=[];
        if(!ds.indices.includes(idx)) ds.indices.push(idx);
        state.selectedShapeId = sid;
        state.selectedPointIndex = idx;
      } else if(bodyId){
        const sh = shapeById(+bodyId);
        if(sh && !sh.mirrorOf){
          ds.shapeId = +bodyId;
          ds.indices = [];
          state.selectedShapeId = sh.id;
          state.selectedPointIndex = null;
        } else {
          ds.shapeId = null;
          ds.indices = [];
        }
      }
      render();
      return;
    }

    if(state.tool==='slash'){
      const ptShapeId = target.getAttribute('data-shape-point');
      const bodyId = target.getAttribute('data-shape-body') || target.getAttribute('data-shape-edge');
      const sl = state.slash;
      if(ptShapeId!==null && target.hasAttribute('data-point-index')){
        const sid = +ptShapeId;
        const sh = shapeById(sid);
        if(sh && sh.mirrorOf){ render(); return; }
        const idx = +target.getAttribute('data-point-index');
        if(sl.shapeId===null || sl.shapeId!==sid){
          sl.shapeId = sid;
          sl.indices = [];
        }
        if(sl.indices.length>=2) sl.indices=[];
        if(!sl.indices.includes(idx)) sl.indices.push(idx);
        state.selectedShapeId = sid;
        state.selectedPointIndex = idx;
      } else if(bodyId){
        const sid = +bodyId;
        const sh = shapeById(sid);
        if(sh && !sh.mirrorOf){
          sl.shapeId = sid;
          sl.indices = [];
          state.selectedShapeId = sid;
          state.selectedPointIndex = null;
        }
      }
      render(); return;
    }

    if(state.tool==='foldunfold'){
      const ptShapeId = target.getAttribute('data-shape-point');
      const bodyId = target.getAttribute('data-shape-body') || target.getAttribute('data-shape-edge');
      const fc = state.foldCrop;
      if(bodyId && fc.shapeId!==null && +bodyId!==fc.shapeId){
        fc.shapeId=+bodyId; fc.indices=[]; fc.side=null; fc.foldError=null; render(); return;
      }
      if(ptShapeId!==null){
        const sid = +ptShapeId;
        if(fc.shapeId===null || fc.shapeId!==sid){
          fc.shapeId = sid;
          fc.indices = [];
          fc.side = null;
          fc.foldError = null;
        }
      } else if(bodyId && fc.shapeId===null){
        fc.shapeId=+bodyId; fc.indices=[]; fc.side=null; fc.foldError=null;
      }
      const s = fc.shapeId!==null ? shapeById(fc.shapeId) : null;
      if(s && s.foldInfo){
        fc.shapeId = s.id;
        render();
        return;
      }
      if(ptShapeId!==null && fc.shapeId!==null && +ptShapeId===fc.shapeId){
        const idx = +target.getAttribute('data-point-index');
        if(fc.indices.length>=2){ fc.indices=[]; fc.side=null; }
        if(!fc.indices.includes(idx)) fc.indices.push(idx);
        if(fc.indices.length===2 && s){
          const {forward, backward} = foldSets(s, fc.indices[0], fc.indices[1]);
          fc.side = forward.length<=backward.length ? 'forward' : 'backward';
        }
      } else if(bodyId && fc.shapeId!==null && +bodyId===fc.shapeId){
        fc.indices=[]; fc.side=null; fc.foldError=null;
      }
      render(); return;
    }

    if(state.tool==='split'){
      const ptShapeId = target.getAttribute('data-shape-point');
      const bodyId = target.getAttribute('data-shape-body') || target.getAttribute('data-shape-edge');
      const sp = state.split;
      if(sp.endIdx!==null){ render(); return; }
      if(ptShapeId!==null && target.hasAttribute('data-point-index')){
        const sid = +ptShapeId;
        const sh = shapeById(sid);
        if(sh && sh.mirrorOf){ render(); return; }
        const idx = +target.getAttribute('data-point-index');
        if(sp.shapeId===null || sp.shapeId!==sid){
          sp.shapeId = sid;
          sp.startIdx = null;
          sp.endIdx = null;
          sp.midPoints = [];
          sp.curveFlags = [];
        }
        if(sp.startIdx===null){
          sp.startIdx = idx;
          state.selectedShapeId = sid;
          state.selectedPointIndex = idx;
        } else if(idx!==sp.startIdx){
          sp.curveFlags.push(sp.curveMode);
          sp.endIdx = idx;
          state.selectedPointIndex = idx;
        }
        render();
        return;
      }
      if(sp.shapeId===null){
        if(bodyId){
          const sh = shapeById(+bodyId);
          if(sh && !sh.mirrorOf){
            sp.shapeId = +bodyId;
            sp.startIdx = null;
            sp.endIdx = null;
            sp.midPoints = [];
            sp.curveFlags = [];
            state.selectedShapeId = sp.shapeId;
            state.selectedPointIndex = null;
          }
        }
        render();
        return;
      }
      if(sp.startIdx!==null){
        const sh = shapeById(sp.shapeId);
        let pt = {x:pos.x, y:pos.y};
        if(sh){
          const snapV = findNearestVertexOnShape(sh, pos, cmToPx(1.25));
          if(snapV && snapV.index !== sp.startIdx) pt = {x:snapV.point.x, y:snapV.point.y};
          else pt = snapDrawClickPoint(pos, target);
        }
        sp.curveFlags.push(sp.curveMode);
        sp.midPoints.push(pt);
      }
      render(); return;
    }

    if(state.tool==='align'){
      const ptShapeId = target.getAttribute('data-shape-point');
      if(ptShapeId!==null && target.hasAttribute('data-point-index')){
        const sid = +ptShapeId;
        const sh = shapeById(sid);
        const vtx = +target.getAttribute('data-point-index');
        if(sh && !sh.mirrorOf){
          const sc = segCount(sh);
          let ei = vtx;
          if(!sh.closed){
            if(vtx <= 0) ei = 0;
            else if(vtx >= sh.points.length - 1) ei = Math.max(0, sc - 1);
            else ei = vtx;
          } else {
            ei = ((vtx % sc) + sc) % sc;
          }
          state.alignSel.shapeId = sid;
          state.alignSel.edgeIndex = ei;
          state.alignSel.cutlineIndex = null;
          state.selectedShapeId = sid;
          state.selectedEdge = {shapeId:sid, index:ei};
          state.selectedPointIndex = null;
          state.selectedCutline = null;
          state.alignSel.targetDeg = Math.round(edgeDirectionDeg(sh, ei) * 10) / 10;
        }
        render();
        return;
      }
      const clShape = target.getAttribute('data-shape-cutline');
      if(clShape!==null && target.hasAttribute('data-cutline-index')){
        const sid = +clShape, li = +target.getAttribute('data-cutline-index');
        const sh = shapeById(sid);
        state.alignSel.shapeId = sid;
        state.alignSel.cutlineIndex = li;
        state.alignSel.edgeIndex = null;
        state.selectedShapeId = sid;
        state.selectedEdge = null;
        state.selectedCutline = {shapeId:sid, li};
        state.selectedPointIndex = null;
        if(sh && sh.internalLines && sh.internalLines[li]){
          state.alignSel.targetDeg = Math.round(cutlineDirectionDeg(sh.internalLines[li]) * 10) / 10;
        }
        render();
        return;
      }
      let sid = null, ei = null;
      const edgeId = target.getAttribute('data-shape-edge');
      if(edgeId!==null && target.hasAttribute('data-edge-index')){
        sid = +edgeId;
        ei = +target.getAttribute('data-edge-index');
      } else {
        const ep = pickEdgeAtClick(pos, false);
        if(ep && ep.dist <= cmToPx(3.5)) { sid = ep.shapeId; ei = ep.edgeIndex; }
      }
      if(sid!=null && ei!=null){
        state.alignSel.shapeId = sid;
        state.alignSel.edgeIndex = ei;
        state.alignSel.cutlineIndex = null;
        state.selectedShapeId = sid;
        state.selectedEdge = {shapeId:sid, index:ei};
        state.selectedPointIndex = null;
        state.selectedCutline = null;
        const sh = shapeById(sid);
        if(sh) state.alignSel.targetDeg = Math.round(edgeDirectionDeg(sh, ei) * 10) / 10;
        render();
        return;
      }
      const bodyId = target.getAttribute('data-shape-body');
      if(bodyId){
        state.alignSel.shapeId = +bodyId;
        state.selectedShapeId = +bodyId;
        state.alignSel.edgeIndex = null;
        state.alignSel.cutlineIndex = null;
        state.selectedEdge = null;
        render();
        return;
      }
      render();
      return;
    }

    if(state.tool==='offset'){
      const ptShapeId = target.getAttribute('data-shape-point');
      if(ptShapeId!==null && target.hasAttribute('data-point-index')){
        const idx = +target.getAttribute('data-point-index');
        const sid = +ptShapeId;
        const of = state.offsetSel;
        if(of.shapeId!==sid){ of.shapeId=sid; of.edgeAmounts={}; of.rangeIndices=[idx]; }
        else if(of.rangeIndices.length>=2){ of.rangeIndices=[idx]; }
        else if(!of.rangeIndices.includes(idx)){ of.rangeIndices.push(idx); }
        state.selectedShapeId = sid;
        state.selectedPointIndex = null;
        state.selectedEdge = null;
        render();
        return;
      }
      const edgeId = target.getAttribute('data-shape-edge');
      if(edgeId!==null && target.hasAttribute('data-edge-index')){
        const sid = +edgeId;
        if(state.offsetSel.shapeId!==sid){ state.offsetSel = {shapeId:sid, edgeAmounts:{}, rangeIndices:[]}; }
        state.selectedShapeId = sid;
        state.selectedEdge = {shapeId:sid, index:+target.getAttribute('data-edge-index')};
        state.selectedPointIndex = null;
        render();
        return;
      }
      const bodyId = target.getAttribute('data-shape-body');
      if(bodyId && +bodyId!==state.offsetSel.shapeId){
        state.offsetSel = {shapeId:+bodyId, edgeAmounts:{}, rangeIndices:[]};
        state.selectedShapeId = +bodyId;
        state.selectedEdge = null;
      }
      render(); return;
    }

    if(state.tool==='transform'){
      const ptShapeId = target.getAttribute('data-shape-point');
      const bodyId = target.getAttribute('data-shape-body') || target.getAttribute('data-shape-edge');
      const tr = state.transformSel;
      if(ptShapeId!==null && tr.shapeId===+ptShapeId){
        tr.pivotIdx = +target.getAttribute('data-point-index');
        state.selectedPointIndex = null;
        state.selectedEdge = null;
      } else if(bodyId){
        tr.shapeId = +bodyId;
        tr.pivotIdx = null;
        state.selectedShapeId = tr.shapeId;
        state.selectedPointIndex = null;
        state.selectedEdge = null;
      }
      rightPanelTab = 'properties';
      render(); return;
    }

    if(state.tool==='fillet'){
      const ptShapeId = target.getAttribute('data-shape-point');
      const bodyId = target.getAttribute('data-shape-body') || target.getAttribute('data-shape-edge');
      const fl = state.filletSel;
      if(ptShapeId!==null && +ptShapeId===fl.shapeId){
        fl.pointIdx = +target.getAttribute('data-point-index');
      } else if(bodyId){ fl.shapeId=+bodyId; fl.pointIdx=null; }
      render(); return;
    }

    if(state.tool==='dart'){
      const dt = state.dartSel;
      const dartShapeId = id=>{
        const sh = shapeById(id);
        return sh && !sh.mirrorOf ? sh.id : null;
      };
      if(dt.mode==='create'){
        const edgeId = target.getAttribute('data-shape-edge');
        if(edgeId!==null && target.hasAttribute('data-edge-index')){
          const sid = dartShapeId(+edgeId);
          if(sid != null){
            const s = shapeById(sid);
            const i = +target.getAttribute('data-edge-index');
            dt.shapeId = sid;
            dt.edgeIdx = i;
            dt.distVal = +(pxToCm(edgeArcLengthPx(s, i)) / 2).toFixed(2);
            state.selectedShapeId = sid;
          }
        }
        render();
        return;
      }
      const ptShapeId = target.getAttribute('data-shape-point');
      const bodyId = target.getAttribute('data-shape-body') || target.getAttribute('data-shape-edge');
      if(ptShapeId!==null){
        const sid = dartShapeId(+ptShapeId);
        if(sid == null){ render(); return; }
        const sh = shapeById(sid);
        const idx = +target.getAttribute('data-point-index');
        const nn = sh ? sh.points.length : 0;
        const legA = sh && nn ? (dt.tipIdx != null ? (dt.tipIdx - 1 + nn) % nn : -1) : -1;
        const legB = sh && nn ? (dt.tipIdx != null ? (dt.tipIdx + 1) % nn : -1) : -1;
        if(dt.shapeId == null || dt.shapeId !== sid){
          dt.shapeId = sid;
          dt.tipIdx = idx;
          dt.newIdx = null;
        } else if(dt.tipIdx === null){
          dt.tipIdx = idx;
        } else if(dt.newIdx === null && idx !== dt.tipIdx && idx !== legA && idx !== legB){
          dt.newIdx = idx;
        }
        state.selectedShapeId = sid;
        state.selectedPointIndex = idx;
      } else if(bodyId){
        const sid = dartShapeId(+bodyId);
        if(sid == null){ render(); return; }
        const sh = shapeById(sid);
        if(dt.shapeId === sid && dt.tipIdx != null && dt.newIdx == null && sh){
          const snapV = findNearestVertexOnShape(sh, pos, cmToPx(1.65));
          if(snapV){
            const nn = sh.points.length;
            const legA = (dt.tipIdx - 1 + nn) % nn;
            const legB = (dt.tipIdx + 1) % nn;
            if(snapV.index !== dt.tipIdx && snapV.index !== legA && snapV.index !== legB){
              dt.newIdx = snapV.index;
              state.selectedPointIndex = snapV.index;
            }
          }
        } else if(dt.shapeId !== sid || dt.tipIdx == null){
          dt.shapeId = sid;
          dt.tipIdx = null;
          dt.newIdx = null;
          state.selectedPointIndex = null;
        }
        state.selectedShapeId = sid;
      }
      render();
      return;
    }

    if(state.tool==='button'){
      const bs = state.buttonSel;
      const existingId = target.getAttribute('data-button-point');
      if(existingId!==null && target.hasAttribute('data-button-index')){
        const s = shapeById(+existingId);
        const bi = +target.getAttribute('data-button-index');
        bs.shapeId = +existingId;
        bs.selectedIdx = bi;
        state.selectedShapeId = +existingId;
        state.selectedGradeButton = bi;
        state.selectedPointIndex = null;
        state.selectedEdge = null;
        state.selectedGradeCutline = null;
        state.selectedGradeNotch = null;
        clearGradeMultiCorners();
        if(s && s.buttonPoints[bi]) state.drag = {type:'button', shapeId:+existingId, index:bi, startMouse:pos, startPoint:{...s.buttonPoints[bi]}};
        render(); return;
      }
      const edgeId = target.getAttribute('data-shape-edge');
      if(edgeId!==null && target.hasAttribute('data-edge-index')){
        const s = shapeById(+edgeId);
        bs.shapeId = +edgeId;
        bs.refEdgeIdx = +target.getAttribute('data-edge-index');
        bs.travelVal = s ? +pxToCm(edgeArcLengthPx(s, bs.refEdgeIdx)/2).toFixed(2) : 0;
        bs.selectedIdx = null;
        render(); return;
      }
      const shapeId = resolvePieceInteriorShapeId(pos, target);
      if(shapeId){
        const s = shapeById(shapeId);
        if(s && !s.mirrorOf){
          if(!s.buttonPoints) s.buttonPoints = [];
          let pt = {x:pos.x, y:pos.y};
          if(state.snapEnabled) pt = snapToGrid(pt);
          if(state.guides.length) pt = snapToGuides(pt);
          s.buttonPoints.push({id:uid(), x:pt.x, y:pt.y, label:'Button '+(s.buttonPoints.length+1), pointGrade:emptyPointGrade()});
          bs.shapeId = s.id;
          bs.selectedIdx = s.buttonPoints.length-1;
          bs.refEdgeIdx = null;
        }
      }
      render(); return;
    }

    if(state.tool==='cutline'){
      const onExistingCutline = target && target.getAttribute && (
        target.hasAttribute('data-cutline-point') ||
        target.hasAttribute('data-shape-cutline') ||
        target.hasAttribute('data-cutline-control'));
      if(!onExistingCutline){
      const bodyId = target.getAttribute('data-shape-body') || target.getAttribute('data-shape-edge');
      const cl = state.cutline;
      if(cl.shapeId===null){
        const sid = resolvePieceInteriorShapeId(pos, target) || (bodyId ? +bodyId : null);
        if(sid){ cl.shapeId=sid; cl.points=[]; cl.segCurve=[]; }
        render(); return;
      }
      let pt;
      const btnShapeId = target.getAttribute('data-button-point');
      if(btnShapeId!==null && +btnShapeId===cl.shapeId && target.hasAttribute('data-button-index')){
        const s = shapeById(cl.shapeId);
        const bi = +target.getAttribute('data-button-index');
        const bp = s && s.buttonPoints && s.buttonPoints[bi];
        pt = bp ? {x:bp.x, y:bp.y} : {x:pos.x, y:pos.y};
      } else {
        const near = findNearestCutlineSnapWithin(pos, cmToPxAbs(1.2), cl.shapeId);
        pt = near ? {x:near.point.x, y:near.point.y} : {x:pos.x, y:pos.y};
      }
      if(cl.points.length>0) cl.segCurve.push(cl.curveMode);
      cl.points.push(pt);
      render(); return;
      }
    }

    if(state.tool==='trace2' || state.tool==='trace'){
      traceCanvasClick(pos, target, e.altKey);
      render();
      return;
    }

    if(state.tool==='delete'){
      const pick = resolveDeleteClick(pos, target, e.altKey);
      if(pick && pick.action==='point'){
        const sh = shapeById(pick.shapeId);
        if(sh) deletePointAt(sh, pick.index);
        render();
        return;
      }
      const bodyId = (pick && pick.action==='shape' ? pick.shapeId
        : (target && target.getAttribute && (target.getAttribute('data-shape-body') || target.getAttribute('data-shape-edge'))));
      if(bodyId!=null && bodyId!==''){
        state.shapes = state.shapes.filter(s=>s.id!==+bodyId);
        state.selectedShapeId = null;
        state.selectedPointIndex = null;
        render();
      }
      return;
    }

    const controlShapeId = target.getAttribute('data-shape-control');
    if(controlShapeId){
      const shape = shapeById(+controlShapeId); const idx = +target.getAttribute('data-control-index');
      if(shape.mirrorOf) return;
      ensureEdgeCubicControl(shape, idx);
      const ctrl = shape.segControl[idx];
      state.selectedShapeId = +controlShapeId;
      state.selectedEdge = {shapeId:+controlShapeId, index:idx};
      state.selectedPointIndex = null;
      state.selectedCutline = null;
      rightPanelTab = 'properties';
      if(Array.isArray(ctrl)){
        const sub = target.hasAttribute('data-control-sub') ? +target.getAttribute('data-control-sub') : 0;
        state.drag = {type:'control', shapeId:+controlShapeId, index:idx, sub, startMouse:pos, start:{...ctrl[sub]}};
      } else {
        state.drag = {type:'control', shapeId:+controlShapeId, index:idx, sub:null, startMouse:pos, start:{...(ctrl||defaultControl(...edgeEndpoints(shape,idx)))}};
      }
      render();
      return;
    }
    const grainShapeId = target.getAttribute('data-shape-grain');
    if(grainShapeId){
      const shape = shapeById(+grainShapeId);
      if(shape.mirrorOf) return;
      ensureShapeGrainline(shape);
      const end = target.getAttribute('data-grain-end');
      state.selectedShapeId = +grainShapeId;
      state.selectedPointIndex = null;
      state.selectedEdge = null;
      rightPanelTab = 'properties';
      if(state.tool !== 'select'){ state.tool = 'select'; state.ribbonToolId = 'select'; }
      state.drag = {type:'grain', shapeId:+grainShapeId, end, startMouse:pos, start:{...shape.grainline[end]}};
      return;
    }
    const clPointShapeId = state.tool!=='move' && target.getAttribute('data-cutline-point');
    if(clPointShapeId){
      beginCutlinePointDrag(+clPointShapeId, +target.getAttribute('data-cutline-line'),
        +target.getAttribute('data-cutline-pt-index'), pos);
      render();
      return;
    }
    const clCtrlShapeId = state.tool!=='move' && target.getAttribute('data-cutline-control');
    if(clCtrlShapeId){
      const shape = shapeById(+clCtrlShapeId);
      const li = +target.getAttribute('data-cutline-line'), si = +target.getAttribute('data-cutline-ctrl-index');
      const sub = +target.getAttribute('data-cutline-ctrl-sub');
      const c = shape.internalLines[li].segControl[si][sub];
      state.selectedShapeId = +clCtrlShapeId;
      state.selectedEdge = null;
      state.selectedPointIndex = null;
      state.selectedCutline = {shapeId:+clCtrlShapeId, li};
      state.selectedCutlineSeg = {shapeId:+clCtrlShapeId, li, si};
      rightPanelTab = 'properties';
      state.drag = {type:'cutline-control', shapeId:+clCtrlShapeId, li, si, sub, startMouse:pos, start:{...c}};
      return;
    }
    const clLineShapeId = target.getAttribute('data-shape-cutline');
    if(clLineShapeId && (state.tool==='select' || state.tool==='cutline')){
      if(beginCutlineLineDrag(+clLineShapeId, +target.getAttribute('data-cutline-index'), pos)){
        render();
        return;
      }
    }

    if(state.tool==='move'){
      const pick = resolveSelectClick(pos, target, e.altKey, true);
      if(pick){
        const shape = shapeById(pick.shapeId);
        if(shape && shape.mirrorOf){ render(); return; }
        if(pick.action==='cutline-point'){
          if(beginCutlinePointDrag(pick.shapeId, pick.li, pick.pi, pos)){
            render();
            return;
          }
        }
        if(pick.action==='button'){
          if(startSelectButtonDrag(pick.shapeId, pick.index, pos)){
            rightPanelTab = 'properties';
            render();
            return;
          }
        }
        if(pick.action==='point'){
          state.selectedShapeId = pick.shapeId;
          state.selectedPointIndex = pick.index;
          state.selectedEdge = null;
          state.selectedCutline = null;
          rightPanelTab = 'properties';
          if(e.ctrlKey || e.metaKey){
            if(shape.pointSticks) delete shape.pointSticks[pick.index];
            if(beginSelectShapeDrag(pick.shapeId, pos, {moveGrabIndex: pick.index})){
              render();
              return;
            }
          } else if(isVertexMoveStuck(shape, pick.index)){
            render();
            return;
          } else if(startSelectPointDrag(pick.shapeId, pick.index, pos)){
            render();
            return;
          }
          render();
          return;
        }
        if(pick.action==='shape'){
          applyShapeSelection(pick.shapeId);
          state.selectedPointIndex = null;
          state.selectedEdge = null;
          state.selectedCutline = null;
          rightPanelTab = 'properties';
          beginSelectShapeDrag(pick.shapeId, pos);
          render();
          return;
        }
      }
      state.drag = {type:'marquee', startMouse:pos, current:pos};
      render();
      return;
    }

    if(state.tool==='select'){
      const pick = resolveSelectClick(pos, target, e.altKey);
      if(pick){
        const shape = shapeById(pick.shapeId);
        if(shape && shape.mirrorOf){ render(); return; }
        if(pick.action==='cutline-point'){
          if(beginCutlinePointDrag(pick.shapeId, pick.li, pick.pi, pos)){
            rightPanelTab = 'properties';
            render();
            return;
          }
        }
        if(pick.action==='button'){
          if(startSelectButtonDrag(pick.shapeId, pick.index, pos)){
            rightPanelTab = 'properties';
            render();
            return;
          }
        }
        if(pick.action==='cutline-seg'){
          state.selectedShapeId = pick.shapeId;
          state.selectedPointIndex = null;
          state.selectedEdge = null;
          state.selectedCutline = {shapeId:pick.shapeId, li:pick.li};
          state.selectedCutlineSeg = {shapeId:pick.shapeId, li:pick.li, si:pick.si};
          rightPanelTab = 'properties';
          render();
          return;
        }
        if(pick.action==='point'){
          if(startSelectPointDrag(pick.shapeId, pick.index, pos)){
            rightPanelTab = 'properties';
            render();
            return;
          }
        } else if(pick.action==='edge'){
          state.selectedPointIndex = null;
          state.selectedCutline = null;
          state.selectedCutlineSeg = null;
          applyShapeSelection(pick.shapeId, false);
          state.selectedEdge = {shapeId:pick.shapeId, index:pick.edgeIndex};
          rightPanelTab = 'properties';
          beginSelectShapeDrag(pick.shapeId, pos);
          render();
          return;
        } else if(pick.action==='shape'){
          applyShapeSelection(pick.shapeId);
          state.selectedPointIndex = null;
          state.selectedEdge = null;
          state.selectedCutline = null;
          state.buttonSel.selectedIdx = null;
          state.selectedGradeButton = null;
          rightPanelTab = 'properties';
          beginSelectShapeDrag(pick.shapeId, pos);
          render();
          return;
        }
      }
      state.selectedShapeId=null; state.selectedPointIndex=null; state.selectedEdge=null; state.selectedCutline=null;
      state.buttonSel.selectedIdx = null;
      state.selectedGradeButton = null;
      state.selectedGradeCutline = null;
      state.multiSelect = [];
      state.selectMultiVertices = [];
      clearSelectMultiMarkers();
      state.drag = {type:'marquee', startMouse:pos, current:pos};
      render();
      return;
    }
  });

  svg.addEventListener('dblclick',(e)=>{
    const pos = mousePos(e);
    if(canvasPointerOnEmptySpace(pos, e.target, e.altKey)){
      selectTool('pan');
      e.preventDefault();
      return;
    }
    if(state.tool==='select'){
      const pos = mousePos(e);
      const pick = resolveSelectClick(pos, e.target, e.altKey);
      if(pick && pick.action==='edge'){
        e.preventDefault();
        const shape = shapeById(pick.shapeId);
        if(shape && !shape.mirrorOf){
          toggleShapeEdgeCurve(shape, pick.edgeIndex);
          applyShapeSelection(shape.id, false);
          state.selectedEdge = {shapeId:shape.id, index:pick.edgeIndex};
          state.selectedPointIndex = null;
          rightPanelTab = 'properties';
          render();
        }
        return;
      }
      if(pick && pick.action==='cutline-seg'){
        e.preventDefault();
        const shape = shapeById(pick.shapeId);
        if(shape && !shape.mirrorOf){
          toggleCutlineSegmentCurve(shape, pick.li, pick.si);
          state.selectedShapeId = pick.shapeId;
          state.selectedPointIndex = null;
          state.selectedEdge = null;
          state.selectedCutline = {shapeId:pick.shapeId, li:pick.li};
          state.selectedCutlineSeg = {shapeId:pick.shapeId, li:pick.li, si:pick.si};
          rightPanelTab = 'properties';
          render();
        }
        return;
      }
    }
    if(state.tool!=='draw' || !state.draw || state.draw.points.length<2) return;
    e.preventDefault();
    const wantClosed = state.drawPreset==='closed' || state.drawRibbonKind==='polygon';
    if(wantClosed && state.draw.points.length>=3) finishDrawAndContinueDrawing(true);
    else finishDrawAndContinueDrawing(false);
    render();
  });

  svg.addEventListener('mousemove',(e)=>{
    const pos = mousePos(e);
    document.getElementById('statX').textContent = pxToCm(pos.x).toFixed(1);
    document.getElementById('statY').textContent = pxToCm(pos.y).toFixed(1);
    if(updatePolylinePreviewFromMouse(pos) && !state.drag){
      scheduleRender();
      return;
    }
    if(!state.drag) return;
    const dx=pos.x-state.drag.startMouse.x, dy=pos.y-state.drag.startMouse.y;
    if(state.drag.type==='marquee' || state.drag.type==='grade-marquee'){ state.drag.current = pos; scheduleRender(); return; }
    if(state.drag.type==='circle' || state.drag.type==='ellipse'){
      state.drag.current = pos;
      scheduleRender();
      return;
    }
    if(state.drag.type==='mirror-axis'){
      let cur = {x:pos.x, y:pos.y};
      if(state.snapEnabled) cur = snapToGrid(cur);
      if(state.guides.length) cur = snapToGuides(cur);
      state.drag.current = cur;
      scheduleRender();
      return;
    }
    if(state.drag.type==='pan'){
      const p0 = svgPointFromClient(state.drag.startClient.x, state.drag.startClient.y);
      const p1 = svgPointFromClient(e.clientX, e.clientY);
      view.x = state.drag.startView.x - (p1.x - p0.x);
      view.y = state.drag.startView.y - (p1.y - p0.y);
      applyView();
      return;
    }
    if(state.drag.type==='placement'){
      if(state.drag.useMarkerSvg) return;
      const p = markerPlacementById(state.drag.placementId);
      if(p){
        p.x = state.drag.startX + pxToCmAbs(dx);
        p.y = state.drag.startY + pxToCmAbs(dy);
        clampMarkerPlacementToFabric(p);
        if(state.marker.lengthMode==='auto') fitMarkerLength();
      }
      scheduleRender(); return;
    }
    if(state.drag.type==='guide'){
      const gd = state.guides.find(g=>g.id===state.drag.guideId);
      if(gd){
        let newPos = gd.type==='v' ? state.drag.startPos+dx : state.drag.startPos+dy;
        // stick to the nearest pattern point's x (for a vertical guide) or y (for a horizontal
        // guide) once the guide gets within 0.5cm of it, so guides can be placed exactly on a
        // point without needing to zoom in and eyeball it
        const stickPx = cmToPx(0.5);
        let stuck = null, stuckDist = Infinity;
        state.shapes.forEach(s=>{
          s.points.forEach(p=>{
            const coord = gd.type==='v' ? p.x : p.y;
            const d = Math.abs(coord-newPos);
            if(d<=stickPx && d<stuckDist){ stuck = coord; stuckDist = d; }
          });
        });
        if(stuck!==null) newPos = stuck;
        else if(state.snapEnabled) newPos = snapToGrid1D(newPos);
        gd.pos = newPos;
      }
      scheduleRender(); return;
    }
    if(state.drag.type==='multishape'){
      Object.keys(state.drag.snaps).forEach(id=>{
        const s = shapeById(+id);
        const snap = state.drag.snaps[id];
        s.points = snap.points.map(p=>({x:p.x+dx,y:p.y+dy}));
        s.grainline = snap.grainline ? {a:{x:snap.grainline.a.x+dx,y:snap.grainline.a.y+dy}, b:{x:snap.grainline.b.x+dx,y:snap.grainline.b.y+dy}} : null;
        s.segControl = snap.controls.map(c=>{
          if(!c) return null;
          return Array.isArray(c) ? [{x:c[0].x+dx,y:c[0].y+dy},{x:c[1].x+dx,y:c[1].y+dy}] : {x:c.x+dx,y:c.y+dy};
        });
        if(s.internalLines && snap.cutlines){
          s.internalLines.forEach((l,li)=>{
            const start = snap.cutlines[li];
            if(start) l.points = start.map(p=>({x:p.x+dx,y:p.y+dy}));
            const startCtrl = snap.cutlineControls && snap.cutlineControls[li];
            if(startCtrl) l.segControl = startCtrl.map(c=>{
              if(!c) return null;
              return Array.isArray(c) ? [{x:c[0].x+dx,y:c[0].y+dy},{x:c[1].x+dx,y:c[1].y+dy}] : {x:c.x+dx,y:c.y+dy};
            });
          });
        }
        if(s.buttonPoints && snap.buttonPoints){
          s.buttonPoints.forEach((bp,bi)=>{
            const start = snap.buttonPoints[bi];
            if(start){ bp.x = start.x+dx; bp.y = start.y+dy; }
          });
        }
        ensurePointGradeSamples(s);
        ensureGradePointExcluded(s);
        s.points.forEach((p,pi)=>{
          if(isCornerGradeExcluded(s, pi)) s.pointGradeSamples[pi] = {x:p.x, y:p.y};
        });
        invalidatePointGradeBridge(s);
        applyFullPatternSourceFromDrag(s, snap.fullPatternSource, dx, dy);
      });
      scheduleRender(); return;
    }
    const shape = shapeById(state.drag.shapeId);
    if(state.drag.type==='button'){
      let np = {x:state.drag.startPoint.x+dx, y:state.drag.startPoint.y+dy};
      if(state.snapEnabled) np = snapToGrid(np);
      if(state.guides.length) np = snapToGuides(np); else state.activeSnapGuideIds=[];
      if(shape && shape.buttonPoints && shape.buttonPoints[state.drag.index]){
        const old = {x:shape.buttonPoints[state.drag.index].x, y:shape.buttonPoints[state.drag.index].y};
        shape.buttonPoints[state.drag.index].x = np.x;
        shape.buttonPoints[state.drag.index].y = np.y;
        moveGluedCutlinePoints(shape, old, np, cmToPxAbs(0.2));
      }
      scheduleRender(); return;
    }
    if(state.drag.type==='point'){
      let np = {x:state.drag.startPoint.x+dx, y:state.drag.startPoint.y+dy};
      if(e.shiftKey) np = angleSnapPoint(shape, state.drag.index, np);
      if(state.snapEnabled) np = snapToGrid(np);
      if(state.guides.length) np = snapToGuides(np); else state.activeSnapGuideIds=[];
      if(state.tool==='move'){
        const stick = findNearestStickVertex(np, shape.id, state.drag.index, cmToPxAbs(1.5));
        if(stick) np = {x:stick.point.x, y:stick.point.y};
      }
      const actualDx = np.x - shape.points[state.drag.index].x, actualDy = np.y - shape.points[state.drag.index].y;
      const oldVtx = {x:shape.points[state.drag.index].x, y:shape.points[state.drag.index].y};
      shape.points[state.drag.index] = np;
      ensurePointGradeSamples(shape);
      if(isCornerGradeExcluded(shape, state.drag.index))
        shape.pointGradeSamples[state.drag.index] = {x:np.x, y:np.y};
      invalidatePointGradeBridge(shape);
      moveGluedCutlinePoints(shape, oldVtx, np, cmToPxAbs(0.2));
      // Carry this point's curve handles along with it on both adjacent edges — otherwise a handle
      // stays behind at its old absolute position while the point it's supposed to shape moves away,
      // which is what made the curve look like it wasn't responding to the drag at all. For a two-
      // handle (cubic) curve only the one handle nearest this point moves; for a legacy single
      // (quadratic) handle — shared by both ends of that edge — the whole handle moves with it.
      const n = shape.points.length, idx = state.drag.index;
      if(shape.segControl){
        const nSegs = segCount(shape);
        const inSeg = (idx-1+n)%n; // edge ending at this point
        if((shape.closed || idx>0) && inSeg<nSegs && shape.segCurve && shape.segCurve[inSeg]){
          const c = shape.segControl[inSeg];
          if(Array.isArray(c)) c[1] = {x:c[1].x+actualDx, y:c[1].y+actualDy};
          else if(c) shape.segControl[inSeg] = {x:c.x+actualDx, y:c.y+actualDy};
        }
        const outSeg = idx; // edge starting at this point
        if((shape.closed || idx<n-1) && outSeg<nSegs && shape.segCurve && shape.segCurve[outSeg]){
          const c = shape.segControl[outSeg];
          if(Array.isArray(c)) c[0] = {x:c[0].x+actualDx, y:c[0].y+actualDy};
          else if(c) shape.segControl[outSeg] = {x:c.x+actualDx, y:c.y+actualDy};
        }
      }
    }
    else if(state.drag.type==='shape'){
      let sdx = dx, sdy = dy;
      if(state.tool==='move' && state.drag.moveGrabIndex != null){
        const gi = state.drag.moveGrabIndex;
        const gs = state.drag.startPoints[gi];
        if(gs){
          const stick = findNearestStickVertex({x:gs.x+sdx, y:gs.y+sdy}, state.drag.shapeId, gi, cmToPxAbs(1.5));
          if(stick){
            sdx = stick.point.x - gs.x;
            sdy = stick.point.y - gs.y;
          }
        }
      }
      shape.points = state.drag.startPoints.map(p=>({x:p.x+sdx,y:p.y+sdy}));
      ensurePointGradeSamples(shape);
      ensureGradePointExcluded(shape);
      shape.points.forEach((p,pi)=>{
        if(isCornerGradeExcluded(shape, pi))
          shape.pointGradeSamples[pi] = {x:p.x, y:p.y};
      });
      invalidatePointGradeBridge(shape);
      shape.grainline = state.drag.startGrainline ? {
        a: {x:state.drag.startGrainline.a.x+sdx, y:state.drag.startGrainline.a.y+sdy},
        b: {x:state.drag.startGrainline.b.x+sdx, y:state.drag.startGrainline.b.y+sdy}
      } : null;
      shape.segControl = state.drag.startControls.map(c=>{
        if(!c) return null;
        if(Array.isArray(c)) return [{x:c[0].x+sdx,y:c[0].y+sdy},{x:c[1].x+sdx,y:c[1].y+sdy}];
        return {x:c.x+sdx, y:c.y+sdy};
      });
      if(shape.internalLines && state.drag.startCutlines){
        shape.internalLines.forEach((l,li)=>{
          const start = state.drag.startCutlines[li];
          if(start) l.points = start.map(p=>({x:p.x+sdx,y:p.y+sdy}));
          const startCtrl = state.drag.startCutlineControls && state.drag.startCutlineControls[li];
          if(startCtrl) l.segControl = startCtrl.map(c=>{
            if(!c) return null;
            return Array.isArray(c) ? [{x:c[0].x+sdx,y:c[0].y+sdy},{x:c[1].x+sdx,y:c[1].y+sdy}] : {x:c.x+sdx, y:c.y+sdy};
          });
        });
      }
      if(shape.buttonPoints && state.drag.startButtonPoints){
        shape.buttonPoints.forEach((bp,bi)=>{
          const start = state.drag.startButtonPoints[bi];
          if(start){ bp.x = start.x+sdx; bp.y = start.y+sdy; }
        });
      }
      if(shape.mergeHalves && state.drag.startMergeHalves){
        shiftMergeHalvesFromSnapshot(shape.mergeHalves, state.drag.startMergeHalves, sdx, sdy);
      }
      applyMirrorDraftDrag(shape, sdx, sdy, state.drag.startMirrorAxis);
      applyFullPatternSourceFromDrag(shape, state.drag.startFullPatternSource, sdx, sdy);
    }
    else if(state.drag.type==='control'){
      const np = {x:state.drag.start.x+dx, y:state.drag.start.y+dy};
      if(state.drag.sub!==null) shape.segControl[state.drag.index][state.drag.sub] = np;
      else shape.segControl[state.drag.index] = np;
      invalidatePointGradeBridge(shape);
    }
    else if(state.drag.type==='grain'){
      shape.grainline[state.drag.end] = {x:state.drag.start.x+dx, y:state.drag.start.y+dy};
    }
    else if(state.drag.type==='cutline-point'){
      let np = {x:state.drag.start.x+dx, y:state.drag.start.y+dy};
      if(state.snapEnabled) np = snapToGrid(np);
      if(state.guides.length) np = snapToGuides(np); else state.activeSnapGuideIds=[];
      if(e.shiftKey){
        const stick = findNearestCutlineSnapWithin(np, cmToPxAbs(1.2), shape.id);
        if(stick) np = {x:stick.point.x, y:stick.point.y};
      }
      const pi = state.drag.pi;
      const line = shape.internalLines[state.drag.li];
      const oldP = line.points[pi];
      line.points[pi] = {x:np.x, y:np.y, pointGrade: state.drag.startPointGrade || emptyPointGrade()};
      if(oldP){
        (shape.buttonPoints||[]).forEach(bp=>{
          if(dist(bp, oldP) <= BUTTON_CUTLINE_GRADE_GLUE_PX()){
            bp.x += np.x - oldP.x;
            bp.y += np.y - oldP.y;
          }
        });
      }
    }
    else if(state.drag.type==='cutline-control'){
      shape.internalLines[state.drag.li].segControl[state.drag.si][state.drag.sub] = {x:state.drag.start.x+dx, y:state.drag.start.y+dy};
    }
    else if(state.drag.type==='cutline-move'){
      const line = shape.internalLines[state.drag.li];
      line.points = state.drag.startPoints.map(p=>({x:p.x+dx, y:p.y+dy}));
      if(line.segControl) line.segControl = state.drag.startControls.map(c=>{
        if(!c) return null;
        return Array.isArray(c) ? [{x:c[0].x+dx,y:c[0].y+dy},{x:c[1].x+dx,y:c[1].y+dy}] : {x:c.x+dx,y:c.y+dy};
      });
    }
    scheduleRender();
  });
  window.addEventListener('mouseup', ()=>{
    if(state.drag && state.drag.type==='marquee'){
      const a=state.drag.startMouse, b=state.drag.current;
      const dragDist = Math.hypot(b.x-a.x, b.y-a.y);
      if(dragDist>8){
        const minX=Math.min(a.x,b.x), maxX=Math.max(a.x,b.x), minY=Math.min(a.y,b.y), maxY=Math.max(a.y,b.y);
        const vtxSel = (state.tool==='select' || state.tool==='move') && applyVertexMarqueeSelection(minX, maxX, minY, maxY);
        if(vtxSel){
          rightPanelTab = 'properties';
        } else {
          state.selectMultiVertices = [];
          clearSelectMultiMarkers();
          const hit = state.shapes.filter(s=>{
            const bb = getBBox(s.points);
            return bb.x < maxX && bb.x+bb.w > minX && bb.y < maxY && bb.y+bb.h > minY;
          }).map(s=>s.id);
          state.multiSelect = hit;
          state.selectedShapeId = hit.length===1 ? hit[0] : null;
          state.selectedPointIndex = null;
          state.selectedEdge = null;
          state.selectedCutline = null;
          state.buttonSel.selectedIdx = null;
          state.selectedGradeButton = null;
          state.selectedGradeCutline = null;
        }
      }
      state.drag = null;
      commitDragHistory();
      render();
      return;
    }
    if(state.drag && state.drag.type==='grade-marquee'){
      const a=state.drag.startMouse, b=state.drag.current;
      const dragDist = Math.hypot(b.x-a.x, b.y-a.y);
      if(dragDist>8){
        const minX=Math.min(a.x,b.x), maxX=Math.max(a.x,b.x), minY=Math.min(a.y,b.y), maxY=Math.max(a.y,b.y);
        let shape = state.selectedShapeId ? shapeById(state.selectedShapeId) : null;
        if(!shape){
          const hit = state.shapes.filter(s=>{
            if(s.mirrorOf) return false;
            const bb = getBBox(s.points);
            return bb.x < maxX && bb.x+bb.w > minX && bb.y < maxY && bb.y+bb.h > minY;
          });
          if(hit.length) shape = hit[0];
        }
        if(shape){
          state.selectedShapeId = shape.mirrorOf ? shape.mirrorOf.sourceId : shape.id;
          shape = shapeById(state.selectedShapeId);
          if(!applyGradeMarqueeSelection(shape, minX, maxX, minY, maxY)){
            const markerShapeId = pickMarqueeFocusShape([],
              collectButtonsInMarquee(minX, maxX, minY, maxY),
              collectCutlinePointsInMarquee(minX, maxX, minY, maxY));
            if(markerShapeId != null){
              state.selectedShapeId = markerShapeId;
              applyGradeMarqueeSelection(shapeById(markerShapeId), minX, maxX, minY, maxY);
            }
          }
        } else {
          const markerShapeId = pickMarqueeFocusShape([],
            collectButtonsInMarquee(minX, maxX, minY, maxY),
            collectCutlinePointsInMarquee(minX, maxX, minY, maxY));
          if(markerShapeId != null){
            state.selectedShapeId = markerShapeId;
            applyGradeMarqueeSelection(shapeById(markerShapeId), minX, maxX, minY, maxY);
          }
        }
      }
      state.drag = null;
      render();
      return;
    }
    if(state.drag && state.drag.type==='pan'){
      detachPanWindowMove();
      state.drag = null;
      if(svg) svg.style.cursor = (state.tool==='pan' || state.spacePanHeld) ? 'grab' : '';
      return;
    }
    if(state.drag && (state.drag.type==='circle' || state.drag.type==='ellipse')){
      const d = state.drag;
      state.drag = null;
      if(d.type==='circle'){
        addCircleFromDrag(d.start.x, d.start.y, Math.hypot(d.current.x-d.start.x, d.current.y-d.start.y));
      } else {
        addEllipseFromDrag(d.start.x, d.start.y, d.current.x, d.current.y);
      }
      state.tool = 'select';
      if(svg) svg.style.cursor = '';
      render();
      return;
    }
    if(state.drag && state.drag.type==='mirror-axis'){
      const d = state.drag;
      state.drag = null;
      const segLen = Math.hypot(d.current.x-d.start.x, d.current.y-d.start.y);
      if(segLen > 5){
        state.mirrorAxisLine = {A:{...d.start}, B:{...d.current}};
        state.mirrorAxis = [];
        const s = shapeById(state.mirrorTargetId);
        persistMirrorAxisOnShape(s);
      }
      render();
      return;
    }
    const endedDrag = state.drag;
    if(endedDrag && state.tool==='move'){
      if(endedDrag.type==='point'){
        const sh = shapeById(endedDrag.shapeId);
        if(sh) recordMoveVertexStick(sh, endedDrag.index);
      } else if(endedDrag.type==='shape' && endedDrag.moveGrabIndex != null){
        const sh = shapeById(endedDrag.shapeId);
        if(sh) recordMoveVertexStick(sh, endedDrag.moveGrabIndex);
      }
    }
    if(endedDrag && endedDrag.type==='cutline-point'){
      const sh = shapeById(endedDrag.shapeId);
      const line = sh && sh.internalLines && sh.internalLines[endedDrag.li];
      const pt = line && line.points[endedDrag.pi];
      if(pt){
        const bi = buttonIndexGluedToPoint(sh, pt);
        if(bi != null){
          const bp = sh.buttonPoints[bi];
          ensureButtonPointGrades(bp);
          pt.pointGrade = clonePointGrade(bp.pointGrade);
          pt.gradeExcluded = !!bp.gradeExcluded;
        } else syncGluedButtonCutlineGrades(sh, {cutline:{li: endedDrag.li, pi: endedDrag.pi}});
      }
    }
    state.drag=null;
    if(endedDrag && endedDrag.type !== 'pan') commitDragHistory();
    if(state.activeSnapGuideIds.length){ state.activeSnapGuideIds=[]; render(); }
  });

  document.addEventListener('click',(e)=>{
    const uBtn = e.target.closest('#unitToggle button[data-u]');
    if(!uBtn) return;
    document.querySelectorAll('#unitToggle button').forEach(b=>b.classList.remove('active'));
    uBtn.classList.add('active');
    state.unit = uBtn.getAttribute('data-u');
    render();
  });

  // ---------- export to scale (PDF) ----------
  function sampleQuad(a,c,b,steps){
    const pts=[];
    for(let s=1;s<=steps;s++){
      const t=s/steps, mt=1-t;
      pts.push({x: mt*mt*a.x+2*mt*t*c.x+t*t*b.x, y: mt*mt*a.y+2*mt*t*c.y+t*t*b.y});
    }
    return pts;
  }
  function sampleCubic(a,c1,c2,b,steps){
    const pts=[];
    for(let s=1;s<=steps;s++){
      const t=s/steps, mt=1-t;
      pts.push({
        x: mt*mt*mt*a.x + 3*mt*mt*t*c1.x + 3*mt*t*t*c2.x + t*t*t*b.x,
        y: mt*mt*mt*a.y + 3*mt*mt*t*c1.y + 3*mt*t*t*c2.y + t*t*t*b.y
      });
    }
    return pts;
  }
  function shapeOutlineCm(shape, offX, offY){
    // returns array of {x,y} in cm (already offset), tracing the full outline including sampled curves
    const n = shape.points.length, sc = segCount(shape);
    const out = [{x:pxToCmAbs(shape.points[0].x)+offX, y:pxToCmAbs(shape.points[0].y)+offY}];
    for(let i=0;i<sc;i++){
      const a=shape.points[i], b=shape.points[(i+1)%n];
      if(shape.segCurve[i]){
        const ctrl = shape.segControl[i];
        let pts;
        if(Array.isArray(ctrl)) pts = sampleCubic(a,ctrl[0],ctrl[1],b,14);
        else pts = sampleQuad(a, ctrl||defaultControl(a,b), b, 14);
        pts.forEach(p=>out.push({x:pxToCmAbs(p.x)+offX, y:pxToCmAbs(p.y)+offY}));
      } else {
        out.push({x:pxToCmAbs(b.x)+offX, y:pxToCmAbs(b.y)+offY});
      }
    }
    return out;
  }
  function drawShapesOnDoc(doc, offX, offY){
    state.shapes.forEach(shape=>{
      const outline = shapeOutlineCm(shape, offX, offY);
      doc.setDrawColor(30,30,30);
      doc.setLineWidth(0.025);
      doc.setLineDashPattern([],0);
      for(let i=0;i<outline.length-1;i++) doc.line(outline[i].x,outline[i].y,outline[i+1].x,outline[i+1].y);
      if(shape.closed) doc.line(outline[outline.length-1].x,outline[outline.length-1].y,outline[0].x,outline[0].y);

      doc.setDrawColor(210,140,60);
      doc.setLineDashPattern([0.15,0.12],0);
      buildSeamPolylines(shape).forEach(pts=>{
        for(let k=0;k<pts.length-1;k++){
          doc.line(pxToCmAbs(pts[k].x)+offX, pxToCmAbs(pts[k].y)+offY, pxToCmAbs(pts[k+1].x)+offX, pxToCmAbs(pts[k+1].y)+offY);
        }
      });
      doc.setLineDashPattern([],0);

      doc.setDrawColor(200,60,90);
      doc.setLineWidth(0.03);
      (shape.notches||[]).forEach(nt=>{
        const {px, py, inx, iny, tx, ty, depthPx, halfW} = notchDisplayGeometry(shape, nt);
        const type = nt.type||'v';
        const P = (x,y)=>[pxToCmAbs(x)+offX, pxToCmAbs(y)+offY];
        if(type==='u'){
          const p1={x:px-tx*halfW, y:py-ty*halfW}, p2={x:px+tx*halfW, y:py+ty*halfW};
          const p1o={x:p1.x+inx*depthPx, y:p1.y+iny*depthPx}, p2o={x:p2.x+inx*depthPx, y:p2.y+iny*depthPx};
          doc.line(...P(p1.x,p1.y), ...P(p1o.x,p1o.y));
          doc.line(...P(p1o.x,p1o.y), ...P(p2o.x,p2o.y));
          doc.line(...P(p2o.x,p2o.y), ...P(p2.x,p2.y));
        } else if(type==='t'){
          const tip = {x:px+inx*depthPx, y:py+iny*depthPx};
          const c1 = {x:tip.x-tx*halfW, y:tip.y-ty*halfW}, c2 = {x:tip.x+tx*halfW, y:tip.y+ty*halfW};
          doc.line(...P(px,py), ...P(tip.x,tip.y));
          doc.line(...P(c1.x,c1.y), ...P(c2.x,c2.y));
        } else if(type==='v'){
          const vHalfW = halfW*0.4;
          const p1={x:px-tx*vHalfW, y:py-ty*vHalfW}, p2={x:px+tx*vHalfW, y:py+ty*vHalfW};
          const tip={x:px+inx*depthPx, y:py+iny*depthPx};
          doc.line(...P(p1.x,p1.y), ...P(tip.x,tip.y));
          doc.line(...P(tip.x,tip.y), ...P(p2.x,p2.y));
        } else {
          doc.line(...P(px,py), ...P(px+inx*depthPx, py+iny*depthPx));
        }
      });

      if(shape.grainline && !shape.mirrorOf && !hasLiveMirror(shape.id)){
        const A=shape.grainline.a, B=shape.grainline.b;
        doc.setDrawColor(20,20,20);
        doc.setLineWidth(0.02);
        doc.line(pxToCmAbs(A.x)+offX,pxToCmAbs(A.y)+offY,pxToCmAbs(B.x)+offX,pxToCmAbs(B.y)+offY);
      }

      if((!shape.mirrorOf && !shape.isMirrorPiece) || shape.customLabelSet){
        const c = centroid(shape.points);
        doc.setFontSize(10);
        doc.setTextColor(60,60,60);
        doc.text(shape.label, pxToCmAbs(c.x)+offX, pxToCmAbs(c.y)+offY, {align:'center'});
        const info = [shape.pieceInfo.fabric, 'Cut '+(shape.pieceInfo.cutQty||1), 'Ply '+(shape.pieceInfo.ply||1)].filter(Boolean).join(' \u00b7 ');
        if(shape.pieceInfo.fabric || shape.pieceInfo.cutQty>1 || shape.pieceInfo.ply>1){
          doc.setFontSize(7.5);
          doc.text(info, pxToCmAbs(c.x)+offX, pxToCmAbs(c.y)+offY+0.4, {align:'center'});
        }
      }
    });
  }
  function getOverallBBoxCm(){
    let allPts = [];
    state.shapes.forEach(s=>s.points.forEach(p=>allPts.push({x:pxToCmAbs(p.x), y:pxToCmAbs(p.y)})));
    const xs=allPts.map(p=>p.x), ys=allPts.map(p=>p.y);
    return {minX:Math.min(...xs), minY:Math.min(...ys), maxX:Math.max(...xs), maxY:Math.max(...ys)};
  }
  function exportPdf(){
    if(!window.jspdf){ alert('PDF library did not load — check your internet connection and try again.'); return; }
    if(!state.shapes.length){ alert('No pattern pieces to export.'); return; }
    const { jsPDF } = window.jspdf;
    const bb = getOverallBBoxCm();
    const margin = 2;
    const wCm = (bb.maxX-bb.minX)+margin*2, hCm = (bb.maxY-bb.minY)+margin*2;
    const offX = margin-bb.minX, offY = margin-bb.minY;
    const doc = new jsPDF({unit:'cm', format:[wCm,hCm]});
    drawShapesOnDoc(doc, offX, offY);
    savePdfViaHost(doc, projectFileBaseName()+'.pdf', 'Export PDF');
  }
  function exportPdfTiled(){
    if(!window.jspdf){ alert('PDF library did not load — check your internet connection and try again.'); return; }
    if(!state.shapes.length){ alert('No pattern pieces to export.'); return; }
    const { jsPDF } = window.jspdf;
    const bb = getOverallBBoxCm();
    const margin = 2;
    const wCm = (bb.maxX-bb.minX)+margin*2, hCm = (bb.maxY-bb.minY)+margin*2;
    const offX = margin-bb.minX, offY = margin-bb.minY;
    const pageW = 21, pageH = 29.7;
    const overlap = 1.5;
    const usableW = pageW - overlap, usableH = pageH - overlap;
    const cols = Math.max(1, Math.ceil(wCm/usableW)), rows = Math.max(1, Math.ceil(hCm/usableH));
    const doc = new jsPDF({unit:'cm', format:[pageW,pageH]});
    let first = true;
    for(let r=0;r<rows;r++){
      for(let c=0;c<cols;c++){
        if(!first) doc.addPage([pageW,pageH]);
        first = false;
        drawShapesOnDoc(doc, offX - c*usableW, offY - r*usableH);
        doc.setDrawColor(150,150,150); doc.setLineWidth(0.01); doc.setLineDashPattern([], 0);
        [[0.5,0.5],[pageW-0.5,0.5],[0.5,pageH-0.5],[pageW-0.5,pageH-0.5]].forEach(([x,y])=>{
          doc.line(x-0.2,y,x+0.2,y); doc.line(x,y-0.2,x,y+0.2);
        });
        doc.setFontSize(8); doc.setTextColor(120,120,120);
        doc.text('Row '+(r+1)+' / Col '+(c+1)+'  ('+(rows+'x'+cols)+' pages total)', 0.5, pageH-0.6);
      }
    }
    savePdfViaHost(doc, projectFileBaseName()+'-tiled.pdf', 'Export Tiled PDF');
  }
  // ---------- cut path (seam-allowance line as the actual boundary, with notches carved in) ----------
  // Builds the real cutting outline for one piece: wherever an edge carries a seam allowance, the
  // outline follows that offset line (curved edges sampled along the true curve, not the chord);
  // wherever an edge has none, it follows the raw edge itself. Notches are inserted as an actual
  // inward deviation of this path — not a separate floating mark — because a cutting knife/laser
  // has to physically dip in and back out as part of one continuous stroke to cut a notch.
  function edgeOffsetPoints(shape, i, seamPx){
    const notches = (shape.notches||[]).filter(nt=>nt.edgeIndex===i).slice().sort((a,b)=>a.t-b.t);
    if(!notches.length){
      const bridge = seamOffsetFullPatternBridge(shape, i, seamPx);
      if(bridge) return bridge;
    }
    const baseTs = flattenEdgeTsForOffset(shape, i, seamPx);
    const allTs = Array.from(new Set([...baseTs, ...notches.map(nt=>nt.t)])).sort((a,b)=>a-b);
    const pts = [];
    const notchAtT = t=> notches.find(n=> Math.abs(n.t - t) < 1e-5);
    allTs.forEach(t=>{
      const {point, nx, ny, tx, ty} = edgePointAndNormalOutward(shape, i, t);
      const cx = point.x+nx*seamPx, cy = point.y+ny*seamPx;
      const nt = notchAtT(t);
      if(!nt){ pts.push({x:cx,y:cy}); return; }
      const {nx:inx, ny:iny} = notchInwardNormal(shape, i, t, nx, ny);
      const eff = seamPx>0 ? Math.min(nt.depth, seamPx) : nt.depth;
      if(nt.type==='u'){
        const halfW = (nt.width||cmToPx(0.25))/2;
        const p1={x:cx-tx*halfW,y:cy-ty*halfW}, p2={x:cx+tx*halfW,y:cy+ty*halfW};
        pts.push(p1, {x:p1.x+inx*eff,y:p1.y+iny*eff}, {x:p2.x+inx*eff,y:p2.y+iny*eff}, p2);
      } else if(nt.type==='i'){
        pts.push({x:cx,y:cy});
      } else {
        const vHalfW = ((nt.width||cmToPx(0.25))/2)*0.4;
        pts.push(
          {x:cx-tx*vHalfW,y:cy-ty*vHalfW},
          {x:cx+inx*eff,y:cy+iny*eff},
          {x:cx+tx*vHalfW,y:cy+ty*vHalfW}
        );
      }
    });
    return seamNumericCleanup(pts, false);
  }
  function edgeCutPoints(shape, i){ return edgeOffsetPoints(shape, i, shape.edgeSeam[i]||0); }
  // The net/sew line (no seam allowance) — follows curves properly instead of just connecting the
  // shape's raw anchor points with straight chords, which is what was producing a zigzag between
  // the smooth cut line and a chord-based net line on any piece with curved edges.
  // Checks whether a shape's own boundary crosses itself — reusable after any edit (dragging a
  // curve handle too far, folding, merging, etc.), not tied to any one tool. Samples the actual
  // curve shape (not just the anchor points) so a curve bulging into another edge is caught too.
  function shapeSelfIntersects(shape){
    if(!shape.closed || shape.points.length<4) return false;
    const net = buildNetPath(shape);
    const n = net.length;
    for(let i=0;i<n;i++){
      for(let j=i+2;j<n;j++){
        if(i===0 && j===n-1) continue;
        if(segIntersect2(net[i], net[(i+1)%n], net[j], net[(j+1)%n])) return true;
      }
    }
    return false;
  }
  // Internal cut-lines carry per-segment curve data the same way a piece's own boundary does
  // (segCurve/segControl), but they're a separate points array, not a "shape" — so sample them the
  // same way buildNetPath samples boundary edges, instead of ever using the raw anchor points
  // directly as a path (which silently straightens any curved segment).
  function sampleInternalLine(l){
    const pts = l.points||[];
    const sc = pts.length-1;
    if(sc<1) return pts.slice();
    let path = [];
    for(let i=0;i<sc;i++){
      const a=pts[i], b=pts[i+1];
      const curved = l.segCurve && l.segCurve[i];
      const steps = curved ? 20 : 1;
      const ctrl = curved ? ((l.segControl && l.segControl[i]) || defaultControl(a,b)) : null;
      const seg = [];
      for(let k=0;k<=steps;k++){
        const t=k/steps;
        seg.push(curved ? bezierPoint(a,b,ctrl,t) : {x:a.x+(b.x-a.x)*t, y:a.y+(b.y-a.y)*t});
      }
      path = path.concat(i===0 ? seg : seg.slice(1));
    }
    return path;
  }
  function buildNetPath(shape){
    const sc = segCount(shape);
    let path = [];
    for(let i=0;i<sc;i++){
      const steps = shape.segCurve[i] ? 20 : 1;
      const pts = [];
      for(let k=0;k<=steps;k++) pts.push(edgePointAndNormal(shape, i, k/steps).point);
      path = path.concat(i===0 ? pts : pts.slice(1));
    }
    if(shape.closed && path.length){
      const first=path[0], last=path[path.length-1];
      if(Math.abs(first.x-last.x)<0.01 && Math.abs(first.y-last.y)<0.01) path.pop();
    }
    return path;
  }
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

  /** Live offset preview — same geometry engine as seam allowance (not offset copy). */
  function buildOffsetPreviewPath(shape, edgeAmounts){
    return buildOffsetPolylines(shape, edgeAmounts);
  }


  function buildOffsetPolylines(shape, edgeAmounts){
    return buildSeamGeometry(shape, edgeAmounts, {withNotches: false});
  }

  /** Closed or open cut perimeter — same offset + join engine as dashed seam preview (with notches). */
  function seamEngineBuildCutPerimeter(shape, edgeAmounts){
    const sc = segCount(shape);
    const n = shape.points.length;
    let path = [];
    for(let i=0;i<sc;i++){
      const amt = edgeAmounts[i]||0;
      const cur = edgeOffsetPoints(shape, i, amt);
      if(!cur.length) continue;
      const oa = cur[0], ob = cur[cur.length-1];
      const obTangentFrom = cur.length>2 ? cur[cur.length-2] : oa;
      if(path.length === 0) appendSeamJoinPoints(path, [oa]);
      for(let k=1;k<cur.length-1;k++) appendSeamJoinPoints(path, [cur[k]]);
      if(!shape.closed && i>=sc-1) continue;
      const nextIdx = shape.closed ? (i+1)%sc : i+1;
      if(nextIdx >= sc) continue;
      const nxt = edgeOffsetPoints(shape, nextIdx, edgeAmounts[nextIdx]||0);
      const oa2 = nxt[0], ob2 = nxt.length>1 ? nxt[1] : nxt[0];
      const cornerIdx = shape.closed ? (i+1)%n : i+1;
      const cornerPt = shape.points[cornerIdx];
      const seamA = amt, seamB = edgeAmounts[nextIdx]||0;
      const cornerStyle = seamCornerStyleAt(shape, cornerIdx);
      const bothSeamed = Math.abs(seamA) >= 0.5 && Math.abs(seamB) >= 0.5;
      if(seamCornerNearlyTangent(obTangentFrom, ob, oa2, ob2)){
        appendSeamJoinPoints(path, [oa2]);
      } else if(bothSeamed){
        seamEngineAppendCornerJoin(path, cornerStyle, obTangentFrom, ob, oa2, ob2, cornerPt, seamA, seamB, shape, cornerIdx);
      } else {
        appendSeamJoinPoints(path, seamBevelJoin(ob, oa2));
      }
    }
    return seamNumericCleanup(path, !!shape.closed);
  }

  function buildOffsetPath(shape, edgeAmounts){
    const amounts = edgeAmounts || shape.edgeSeam.map(v=>v||0);
    padClosedShapeSegments(shape);
    const sc = segCount(shape);
    const n = shape.points.length;
    const offsets = [];
    for(let i=0;i<sc;i++) offsets.push(edgeOffsetPoints(shape, i, amounts[i]||0));
    if(!shape.closed){
      let path = [];
      for(let i=0;i<sc;i++){
        const ep = offsets[i];
        if(!ep || !ep.length) continue;
        if(i===0){ path = path.concat(ep); continue; }
        const prevLast = path[path.length-1], curFirst = ep[0];
        const same = prevLast && curFirst && Math.abs(prevLast.x-curFirst.x)<0.01 && Math.abs(prevLast.y-curFirst.y)<0.01;
        path = path.concat(same ? ep.slice(1) : ep);
      }
      return removeSelfLoops(path, false);
    }
    let path = [];
    for(let i=0;i<sc;i++){
      const cur = offsets[i];
      if(!cur || !cur.length) continue;
      const oa = cur[0], ob = cur[cur.length-1];
      const obTangentFrom = cur.length>2 ? cur[cur.length-2] : oa;
      if(!path.length) path.push(oa);
      else if(dist(path[path.length-1], oa) > 0.01) path.push(oa);
      for(let k=1;k<cur.length-1;k++) path.push(cur[k]);
      const nextIdx = (i+1)%sc;
      const nxt = offsets[nextIdx];
      if(!nxt || !nxt.length) continue;
      const oa2 = nxt[0], ob2 = nxt.length>1 ? nxt[1] : nxt[0];
      const cornerIdx = (i+1)%n;
      const cornerPt = shape.points[cornerIdx];
      const cornerStyle = (shape.cornerStyles && shape.cornerStyles[cornerIdx]) || 'round';
      const join = seamCornerPoints(cornerStyle, obTangentFrom, ob, oa2, ob2, cornerPt,
        amounts[i]||0, amounts[nextIdx]||0, shape, cornerIdx);
      if(join) join.forEach(p=>path.push(p));
    }
    if(path.length){
      const first=path[0], last=path[path.length-1];
      if(Math.abs(first.x-last.x)<0.01 && Math.abs(first.y-last.y)<0.01) path.pop();
    }
    return removeSelfLoops(path, true);
  }
  function buildCutPath(shape){ return buildOffsetPath(shape, shape.edgeSeam.map(v=>v||0)); }
  const HPGL_PEN_COLORS = ['#8b909a','#3ddc97','#4ecdc4','#ffd23f','#e8617c','#c9a4ff','#ff9f5a','#5eead4','#a8e063'];
  function previewHpgl(){
    if(!state.shapes.length){ alert('No pattern pieces to export.'); return; }
    const L = state.hpglLayers;
    const w = window.open('', 'patternToolHpglPreview', 'width=760,height=640,resizable=yes,scrollbars=yes');
    if(!w){ alert('Your browser blocked the preview popup. Please allow popups for this page and try again.'); return; }
    const ELEMENT_COLORS = { cut:'#ffffff', seam:'#4ecdc4', notch:'#e8617c', grain:'#ffd23f', internal:'#c9a4ff', button:'#ffd23f' };
    let minX=Infinity, minY=Infinity, maxX=-Infinity, maxY=-Infinity;
    const paths = [];
    const seenTypes = new Set();
    const addPath = (type, pts, closed)=>{
      if(!pts || pts.length<2) return;
      seenTypes.add(type);
      pts.forEach(p=>{ minX=Math.min(minX,p.x); minY=Math.min(minY,p.y); maxX=Math.max(maxX,p.x); maxY=Math.max(maxY,p.y); });
      let d = 'M '+pts.map(p=>p.x+' '+p.y).join(' L ');
      if(closed) d += ' Z';
      paths.push({type, pen:L[type], d});
    };
    state.shapes.forEach(s=>{
      addPath('cut', buildCutPath(s), !!s.closed);
      addPath('seam', buildNetPath(s), !!s.closed);
      s.notches.forEach(nt=>{
        const {point, nx, ny} = edgePointAndNormal(s, nt.edgeIndex, nt.t);
        const {nx:inx, ny:iny} = notchInwardNormal(s, nt.edgeIndex, nt.t, nx, ny);
        addPath('notch', [point, {x:point.x+inx*nt.depth, y:point.y+iny*nt.depth}], false);
      });
      if(s.grainline) addPath('grain', [s.grainline.a, s.grainline.b], false);
      (s.internalLines||[]).forEach(l=> addPath('internal', sampleInternalLine(l), false));
      (s.buttonPoints||[]).forEach(bp=>{
        const r = cmToPxAbs(0.3);
        addPath('button', [{x:bp.x-r,y:bp.y-r},{x:bp.x+r,y:bp.y+r}], false);
        addPath('button', [{x:bp.x+r,y:bp.y-r},{x:bp.x-r,y:bp.y+r}], false);
      });
    });
    const vw = maxX-minX+40, vh = maxY-minY+40;
    const pathTags = paths.map(p=>'<path d="'+p.d+'" stroke="'+ELEMENT_COLORS[p.type]+'" stroke-width="2" fill="none" vector-effect="non-scaling-stroke"/>').join('');
    const labels = { cut:'Cut line', seam:'Internal seam line', notch:'Notches', grain:'Grain axis', internal:'Internal lines', button:'Button points' };
    const legend = Object.keys(labels).filter(t=>seenTypes.has(t)).map(t=>'<div class="lg-row"><span class="lg-swatch" style="background:'+ELEMENT_COLORS[t]+'"></span>'+labels[t]+' <span class="lg-pen">(pen '+L[t]+')</span></div>').join('');
    w.document.write('<!DOCTYPE html><html><head><title>HPGL Preview — Pattern Tool</title><style>'+popupThemeCss()+'*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font-family:\'Space Grotesk\',system-ui,sans-serif;font-size:12px;}h2{margin:0;font-size:14px;font-weight:600;padding:14px 16px;border-bottom:1px solid var(--line);background:var(--panel-2);display:flex;justify-content:space-between;align-items:center;}.wrap{display:flex;height:calc(100vh - 47px);}.canvas-area{flex:1;background:#e8ecf2;display:flex;align-items:center;justify-content:center;overflow:auto;}.side{width:200px;border-left:1px solid var(--line);padding:14px;flex-shrink:0;}.side h3{margin:0 0 10px;font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--muted);}.lg-row{display:flex;align-items:center;gap:8px;padding:5px 0;font-size:11.5px;}.lg-swatch{width:12px;height:12px;border-radius:3px;flex-shrink:0;}.lg-pen{color:var(--muted);}button{background:var(--accent);color:var(--on-accent);border:none;border-radius:6px;padding:7px 14px;font-family:inherit;font-size:11px;font-weight:600;cursor:pointer;}</style></head><body><h2><span>HPGL Preview</span></h2><div class="wrap"><div class="canvas-area"><svg viewBox="'+(minX-20)+' '+(minY-20)+' '+vw+' '+vh+'" style="width:95%;height:95%">'+pathTags+'</svg></div><div class="side"><h3>Pens used</h3>'+legend+'<div style="margin-top:16px"><button id="dl">Save .plt…</button></div><div style="margin-top:10px;font-size:10.5px;color:var(--muted)">Colors here are by element type, for clarity. Types on the same machine number will plot in one physical color on the actual machine — pen → machine numbers are set in Settings → Export machine settings.</div></div></div></body></html>');
    w.document.close();
    w.document.getElementById('dl').addEventListener('click', ()=>{ exportHpgl(); });
  }
  function exportHpgl(){
    if(!state.shapes.length){ alert('No pattern pieces to export.'); return; }
    const toHu = px => Math.round(pxToCmAbs(px)*10*40);
    const L = state.hpglLayers;
    const byPen = {};
    const emitPoly = (pen, pts, closed)=>{
      if(pen===0) return;
      if(!pts || pts.length<2) return;
      (byPen[pen]=byPen[pen]||[]).push(
        'PU'+toHu(pts[0].x)+','+toHu(-pts[0].y)+';',
        ...pts.slice(1).map(p=>'PD'+toHu(p.x)+','+toHu(-p.y)+';'),
        ...(closed ? ['PD'+toHu(pts[0].x)+','+toHu(-pts[0].y)+';'] : [])
      );
    };
    const emitLabel = (pen, xPx, yPx, text)=>{
      if(pen===0) return;
      (byPen[pen]=byPen[pen]||[]).push('PU'+toHu(xPx)+','+toHu(-yPx)+';', 'LB'+text+'\u0003;');
    };
    state.shapes.forEach(s=>{
      emitPoly(L.cut, buildCutPath(s), !!s.closed);
      emitPoly(L.seam, buildNetPath(s), !!s.closed);
      s.notches.forEach(nt=>{
        const {point, nx, ny} = edgePointAndNormal(s, nt.edgeIndex, nt.t);
        const {nx:inx, ny:iny} = notchInwardNormal(s, nt.edgeIndex, nt.t, nx, ny);
        emitPoly(L.notch, [point, {x:point.x+inx*nt.depth, y:point.y+iny*nt.depth}], false);
      });
      if(s.grainline) emitPoly(L.grain, [s.grainline.a, s.grainline.b], false);
      if(s.points.length && L.text!==0){
        const cx = s.points.reduce((a,p)=>a+p.x,0)/s.points.length;
        const cy = s.points.reduce((a,p)=>a+p.y,0)/s.points.length;
        const step = cmToPxAbs(0.7);
        const lines = [(s.label||('Piece '+s.id)).replace(/[\r\n;]/g,' ')];
        if(s.pieceInfo){
          const info = [s.pieceInfo.fabric, s.pieceInfo.cutQty>1?('Cut '+s.pieceInfo.cutQty):'', s.pieceInfo.ply>1?('Ply '+s.pieceInfo.ply):'']
            .filter(Boolean).join(' · ').replace(/[\r\n;]/g,' ');
          if(info) lines.push(info);
        }
        lines.forEach((line, li)=> emitLabel(L.text, cx, cy+li*step, line));
      }
      (s.internalLines||[]).forEach(l=> emitPoly(L.internal, sampleInternalLine(l), false));
      (s.buttonPoints||[]).forEach(bp=>{
        const r = cmToPxAbs(0.3);
        emitPoly(L.button, [{x:bp.x-r,y:bp.y-r},{x:bp.x+r,y:bp.y+r}], false);
        emitPoly(L.button, [{x:bp.x+r,y:bp.y-r},{x:bp.x-r,y:bp.y+r}], false);
      });
    });
    let out = 'IN;';
    Object.keys(byPen).sort((a,b)=>a-b).forEach(pen=>{ out += 'SP'+pen+';\n'+byPen[pen].join('\n')+'\n'; });
    out += 'PU;SP0;\n';
    saveFileViaHost({
      title: 'Export Cut Path (.plt / HPGL)',
      filter: 'HPGL Cut Path (*.plt)|*.plt|HPGL (*.hpgl)|*.hpgl|All files (*.*)|*.*',
      defaultExt: '.plt',
      suggestedName: projectFileBaseName()+'-cut-path.plt',
      mime: 'text/plain',
      content: out,
      isBase64: false
    });
  }
  function dxfPolyline(ptsMm, layer, closed){
    let s = '0\nPOLYLINE\n8\n'+layer+'\n66\n1\n70\n'+(closed?1:0)+'\n';
    ptsMm.forEach(p=>{ s += '0\nVERTEX\n8\n'+layer+'\n10\n'+p.x.toFixed(3)+'\n20\n'+p.y.toFixed(3)+'\n'; });
    s += '0\nSEQEND\n';
    return s;
  }
  function dxfLine(aMm, bMm, layer){
    return '0\nLINE\n8\n'+layer+'\n10\n'+aMm.x.toFixed(3)+'\n20\n'+aMm.y.toFixed(3)+'\n11\n'+bMm.x.toFixed(3)+'\n21\n'+bMm.y.toFixed(3)+'\n';
  }
  function dxfText(ptMm, text, layer, heightMm){
    return '0\nTEXT\n8\n'+layer+'\n10\n'+ptMm.x.toFixed(3)+'\n20\n'+ptMm.y.toFixed(3)+'\n30\n0.0\n40\n'+heightMm.toFixed(2)+'\n50\n0.0\n51\n0.0\n71\n0\n1\n'+text+'\n';
  }
  function exportDxf(){
    if(!state.shapes.length){ alert('No pattern pieces to export.'); return; }
    const toMm = px => pxToCmAbs(px)*10;
    const pt = (x,y)=>({x:toMm(x), y:-toMm(y)});
    let entities = '';
    state.shapes.forEach(s=>{
      const cut = buildCutPath(s);
      if(cut.length>=2) entities += dxfPolyline(cut.map(p=>pt(p.x,p.y)), '1', !!s.closed);
      const net = buildNetPath(s);
      if(net.length>=2) entities += dxfPolyline(net.map(p=>pt(p.x,p.y)), '14', !!s.closed);
      if(s.grainline) entities += dxfLine(pt(s.grainline.a.x,s.grainline.a.y), pt(s.grainline.b.x,s.grainline.b.y), '7');
      s.notches.forEach(nt=>{
        const {point, nx, ny} = edgePointAndNormal(s, nt.edgeIndex, nt.t);
        const {nx:inx, ny:iny} = notchInwardNormal(s, nt.edgeIndex, nt.t, nx, ny);
        const tip = {x:point.x+inx*nt.depth, y:point.y+iny*nt.depth};
        entities += dxfLine(pt(point.x,point.y), pt(tip.x,tip.y), '8');
      });
      if(s.points.length){
        const cx = s.points.reduce((a,p)=>a+p.x,0)/s.points.length;
        const cy = s.points.reduce((a,p)=>a+p.y,0)/s.points.length;
        const lines = ['Piece Name: '+(s.label||('Piece '+s.id)).replace(/[\r\n]/g,' ')];
        if(s.pieceInfo){
          if(s.pieceInfo.fabric) lines.push('Material: '+s.pieceInfo.fabric);
          if(s.pieceInfo.cutQty>1) lines.push('Quantity: '+s.pieceInfo.cutQty);
          if(s.pieceInfo.ply>1) lines.push('Ply: '+s.pieceInfo.ply);
        }
        lines.forEach((line, li)=>{
          const p = pt(cx, cy - li*toMm(cmToPxAbs(0.7)));
          entities += dxfText(p, line, '1', 5);
        });
      }
    });
    const dxf = '0\nSECTION\n2\nENTITIES\n'+entities+'0\nENDSEC\n0\nEOF\n';
    saveFileViaHost({
      title: 'Export DXF',
      filter: 'AutoCAD DXF (*.dxf)|*.dxf|All files (*.*)|*.*',
      defaultExt: '.dxf',
      suggestedName: projectFileBaseName()+'.dxf',
      mime: 'application/dxf',
      content: dxf,
      isBase64: false
    });
  }

  const exportBtn = document.getElementById('exportPdfBtn');
  if(exportBtn) exportBtn.addEventListener('click', exportPdf);
  const exportTiledBtn = document.getElementById('exportPdfTiledBtn');
  if(exportTiledBtn) exportTiledBtn.addEventListener('click', exportPdfTiled);
  const exportHpglBtn = document.getElementById('exportHpglBtn');
  if(exportHpglBtn) exportHpglBtn.addEventListener('click', previewHpgl);
  const exportDxfBtn = document.getElementById('exportDxfBtn');
  if(exportDxfBtn) exportDxfBtn.addEventListener('click', exportDxf);

  function buildWcsProject(){
    return {
      wcsVersion: 1,
      unit: state.unit,
      nextId: state.nextId,
      baseSizeIndex: state.baseSizeIndex,
      gradeSizes: state.gradeSizes,
      shapes: state.shapes,
      guides: state.guides,
      traceImage: state.traceImage,
    };
  }
  function applyWcsProject(project, meta){
    const name = meta && meta.fileName ? meta.fileName : 'Opened.wcs';
    if(project.format==='wcs-pattern-tracer' || Array.isArray(project.contours)){
      loadTracerProject(project);
      setDocumentTitle(name);
      render();
      return true;
    }
    if(!project.shapes){ alert('This does not look like a valid .wcs project file.'); return false; }
    migrateLegacyGradeProject(project);
    state.shapes = project.shapes;
    state.gradeSizes = project.gradeSizes || makeDefaultGradeSizes();
    state.baseSizeIndex = project.baseSizeIndex != null ? project.baseSizeIndex : DEFAULT_BASE_SIZE_INDEX;
    state.shapes.forEach(s=>{
      if(!s.buttonPoints) s.buttonPoints = [];
      if(s.fillOpacity == null) s.fillOpacity = 0.13;
      ensureShapeFeatureGrades(s);
    });
    state.nextId = project.nextId || (Math.max(0,...state.shapes.map(s=>s.id))+1);
    state.unit = project.unit || 'cm';
    state.guides = project.guides || [];
    state.selectedGuideId = null;
    state.traceImage = project.traceImage || null;
    state.selectedShapeId = null; state.selectedPointIndex = null; state.selectedEdge = null;
    document.querySelectorAll('#unitToggle button').forEach(b=>b.classList.toggle('active', b.getAttribute('data-u')===state.unit));
    setDocumentTitle(name);
    render();
    return true;
  }
  function saveWcs(){
    const proj = buildWcsProject();
    const json = JSON.stringify(proj, null, 2);
    const kb = Math.max(1, Math.round(json.length/1024));
    const el = document.getElementById('appDocTitle');
    const rawTitle = (el && el.textContent.trim()) || 'pattern.wcs';
    const suggested = rawTitle.endsWith('.wcs') ? rawTitle : 'pattern.wcs';
    if(window.chrome && window.chrome.webview){
      touchHomeRecent(suggested, 'Documents\\WinCAD\\Projects\\', kb+' KB', proj);
      window.chrome.webview.postMessage({type:'saveWcs', content: json, suggestedName: suggested});
      return;
    }
    const blob = new Blob([json], {type:'application/octet-stream'});
    const url = URL.createObjectURL(blob);
    const name = prompt('File name:', suggested) || suggested;
    const a = document.createElement('a');
    a.href = url; a.download = name.endsWith('.wcs') ? name : name+'.wcs';
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    URL.revokeObjectURL(url);
    setDocumentTitle(a.download);
    touchHomeRecent(a.download, 'Documents\\WinCAD\\Projects\\', kb+' KB', proj);
  }
  function openWcsProjectAndShowHome(project, meta){
    meta = meta || {};
    if(!applyWcsProject(project, meta)) return;
    const name = meta.fileName || documentName || 'Opened.wcs';
    setDocumentTitle(name);
    const proj = buildWcsProject();
    let sizeLabel = meta.sizeLabel;
    if(!sizeLabel && typeof meta.sizeBytes === 'number'){
      sizeLabel = Math.max(1, Math.round(meta.sizeBytes/1024))+' KB';
    }
    touchHomeRecent(name, meta.filePath || 'Documents\\WinCAD\\Projects\\', sizeLabel, proj, meta.desc);
    workspaceScreen = 'canvas';
    ribbonTab = 'home';
    applyWorkspaceScreen();
    syncRibbonTabUi();
    renderChrome();
    zoomFitAll();
  }
  function loadTracerProject(project){
    const scalePxPerCm = project.scale || 1;
    function conv(p){ return {x: cmToPxAbs((p.x||0)/scalePxPerCm), y: cmToPxAbs((p.y||0)/scalePxPerCm)}; }
    const shapes = [];
    (project.contours||[]).forEach(c=>{
      if(!c.pts || c.pts.length<2) return;
      const rawPts = c.pts, segsRaw = c.segs || [];
      const n0 = rawPts.length;
      const first = rawPts[0], last = rawPts[n0-1];
      const xs = rawPts.map(p=>p.x), ys = rawPts.map(p=>p.y);
      const diag = Math.hypot(Math.max(...xs)-Math.min(...xs), Math.max(...ys)-Math.min(...ys)) || 1;
      const gapDist = Math.hypot(first.x-last.x, first.y-last.y);
      const isClosed = n0>2 && gapDist < diag*0.02;
      const pts = isClosed ? rawPts.slice(0, n0-1) : rawPts;
      const shape = newShape(pts.map(conv), isClosed);
      const sc = segCount(shape);
      for(let i=0;i<sc;i++){
        const s = segsRaw[i];
        if(s && s.type==='curve' && s.cp1 && s.cp2){
          shape.segCurve[i] = true;
          shape.segControl[i] = [conv(s.cp1), conv(s.cp2)];
        }
      }
      if(c.color) shape.color = c.color;
      shape.label = (isClosed ? 'Piece ' : 'Line ')+shape.id;
      shapes.push(shape);
    });
    state.shapes = shapes;
    state.guides = []; state.selectedGuideId = null;
    state.selectedShapeId = shapes.length ? shapes[0].id : null;
    state.selectedPointIndex = null; state.selectedEdge = null; state.multiSelect = [];
    state.traceImage = null;
    state.unit = 'cm';
    document.querySelectorAll('#unitToggle button').forEach(b=>b.classList.toggle('active', b.getAttribute('data-u')===state.unit));
  }
  function openWcs(file){
    const reader = new FileReader();
    reader.onload = ()=>{
      try{
        const szLbl = file && typeof file.size === 'number' ? Math.max(1, Math.round(file.size/1024))+' KB' : null;
        openWcsProjectAndShowHome(JSON.parse(reader.result), {fileName: (file && file.name) || 'Opened.wcs', sizeLabel: szLbl});
      } catch(err){
        alert('Could not open this file: '+err.message);
      }
    };
    reader.readAsText(file);
  }
  function openWcsFromHost(text, meta){
    try{
      openWcsProjectAndShowHome(JSON.parse(text), meta);
    }catch(err){
      alert('Could not open this file: '+err.message);
    }
  }
  const saveWcsBtn = document.getElementById('saveWcsBtn');
  if(saveWcsBtn) saveWcsBtn.addEventListener('click', saveWcs);
  const openWcsBtn = document.getElementById('openWcsBtn');
  const openWcsInput = document.getElementById('openWcsInput');
  if(openWcsBtn) openWcsBtn.addEventListener('click', ()=>{
    if(window.chrome && window.chrome.webview){
      window.chrome.webview.postMessage({type:'openWcs'});
      return;
    }
    openWcsInput.click();
  });
  if(openWcsInput) openWcsInput.addEventListener('change', ()=>{
    if(openWcsInput.files[0]) openWcs(openWcsInput.files[0]);
    openWcsInput.value = '';
  });
  const clearBgBtn = document.getElementById('clearBgBtn');
  if(clearBgBtn) clearBgBtn.addEventListener('click', ()=>{ state.traceImage = null; render(); });

  // ---------- zoom / pan ----------
  svg.addEventListener('wheel', (e)=>{
    e.preventDefault();
    const mp = svgPointFromClient(e.clientX, e.clientY);
    const mx = mp.x, my = mp.y;
    const factor = e.deltaY > 0 ? 1.12 : 1/1.12;
    let newW = view.w*factor, newH = view.h*factor;
    newW = Math.max(150, Math.min(VIEW_W*4, newW));
    newH = Math.max(105, Math.min(VIEW_H*4, newH));
    const ratioX = (mx-view.x)/view.w, ratioY = (my-view.y)/view.h;
    view = {x: mx-ratioX*newW, y: my-ratioY*newH, w:newW, h:newH};
    applyView();
  }, {passive:false});
  }

  function zoomBy(factor){
    const cx=view.x+view.w/2, cy=view.y+view.h/2;
    let newW=view.w*factor, newH=view.h*factor;
    newW = Math.max(150, Math.min(VIEW_W*4, newW));
    newH = Math.max(105, Math.min(VIEW_H*4, newH));
    view = {x:cx-newW/2, y:cy-newH/2, w:newW, h:newH};
    applyView();
  }
  function toggleSnap(){
    state.snapEnabled = !state.snapEnabled;
    if(state.view) state.view.showSnap = state.snapEnabled;
    document.querySelectorAll('#snapToggleBtn').forEach(b=>b.classList.toggle('active', state.snapEnabled));
  }

  // ---------- settings (in-page modal) ----------
  let settingsModalWired = false;
  function syncSettingsModal(){
    const overlay = document.getElementById('settingsOverlay');
    if(!overlay) return;
    overlay.querySelectorAll('#settingsUnitToggle button').forEach(b=>b.classList.toggle('active', b.getAttribute('data-u')===state.unit));
    const snapBtn = document.getElementById('settingsSnapBtn');
    if(snapBtn){
      snapBtn.classList.toggle('active', state.snapEnabled);
      snapBtn.textContent = state.snapEnabled ? 'On' : 'Off';
    }
    overlay.querySelectorAll('#settingsNotchTypeToggle button').forEach(b=>b.classList.toggle('active', b.getAttribute('data-nt')===(state.notchForm.type||'v')));
    const ndUnit = document.getElementById('settingsNotchDepthUnit');
    if(ndUnit) ndUnit.textContent = state.unit;
    const ndInput = document.getElementById('settingsNotchDepth');
    if(ndInput) ndInput.value = state.notchForm.depth;
    overlay.querySelectorAll('[data-settings-pen]').forEach(sel=>{
      sel.value = state.hpglLayers[sel.getAttribute('data-settings-pen')];
    });
  }
  function closeSettingsModal(){
    const overlay = document.getElementById('settingsOverlay');
    if(overlay) overlay.classList.remove('open');
  }
  function openSettingsPopup(){
    const overlay = document.getElementById('settingsOverlay');
    if(!overlay) return;
    if(!settingsModalWired){
      settingsModalWired = true;
      const layersEl = document.getElementById('settingsExportLayers');
      if(layersEl && !layersEl.children.length){
        layersEl.innerHTML = ['cut:Cut line','seam:Internal seam line','notch:Notches','grain:Grain axis','text:Piece text','internal:Internal lines','button:Button points']
          .map(pair=>{
            const [key,label] = pair.split(':');
            return '<div class="sw-row"><label>'+label+'</label><select data-settings-pen="'+key+'">'+
              [0,1,2,3,4,5,6,7,8].map(p=>'<option value="'+p+'">'+(p===0?'Off (not exported)':'Machine '+p)+'</option>').join('')+
              '</select></div>';
          }).join('')+
          '<div class="sw-hint" style="margin-top:8px">Matching points, auxiliary pieces, and text-axis lines aren’t in this format’s data model — there’s nothing to export for them, so they’re left out rather than shown as settings that wouldn’t do anything.</div>';
      }
      document.getElementById('settingsCloseBtn')?.addEventListener('click', closeSettingsModal);
      overlay.addEventListener('click', (e)=>{ if(e.target === overlay) closeSettingsModal(); });
      window.addEventListener('keydown', (e)=>{
        if(e.key === 'Escape' && overlay.classList.contains('open')){ e.stopPropagation(); closeSettingsModal(); }
      });
      overlay.querySelectorAll('#settingsUnitToggle button').forEach(b=>b.addEventListener('click', ()=>{
        state.unit = b.getAttribute('data-u');
        document.querySelectorAll('#unitToggle button').forEach(mb=>mb.classList.toggle('active', mb.getAttribute('data-u')===state.unit));
        render(); syncSettingsModal();
      }));
      document.getElementById('settingsSnapBtn')?.addEventListener('click', ()=>{
        state.snapEnabled = !state.snapEnabled;
        if(state.view) state.view.showSnap = state.snapEnabled;
        document.querySelectorAll('#snapToggleBtn').forEach(b=>b.classList.toggle('active', state.snapEnabled));
        render(); syncSettingsModal();
      });
      overlay.querySelectorAll('#settingsNotchTypeToggle button').forEach(b=>b.addEventListener('click', ()=>{
        state.notchForm.type = b.getAttribute('data-nt');
        render(); syncSettingsModal();
      }));
      document.getElementById('settingsNotchDepth')?.addEventListener('change', (ev)=>{
        const v = parseFloat(ev.target.value);
        if(!isNaN(v) && v>0) state.notchForm.depth = v;
        render(); syncSettingsModal();
      });
      overlay.querySelectorAll('[data-settings-pen]').forEach(sel=>sel.addEventListener('change', ()=>{
        state.hpglLayers[sel.getAttribute('data-settings-pen')] = +sel.value;
      }));
      document.getElementById('settingsResetPens')?.addEventListener('click', ()=>{
        state.hpglLayers = {cut:1, seam:2, notch:1, grain:1, text:1, internal:0, button:1};
        syncSettingsModal();
      });
    }
    syncSettingsModal();
    overlay.classList.add('open');
  }
  const settingsBtn = document.getElementById('settingsBtn');
  if(settingsBtn) settingsBtn.addEventListener('click', openSettingsPopup);
  // ---------- title bar window controls ----------
  // This runs in a browser tab, not a real OS window, so these are best-effort:
  // maximize toggles the Fullscreen API, minimize/close have no real browser equivalent
  // when the tab wasn't opened by a script, so they no-op gracefully rather than error.
  function postToHost(type){
    if(window.chrome && window.chrome.webview) window.chrome.webview.postMessage({type});
  }
  const winMinBtn = document.getElementById('winMinBtn');
  if(winMinBtn) winMinBtn.addEventListener('click', ()=>{
    if(window.chrome && window.chrome.webview) postToHost('windowMinimize');
  });
  function setWinMaxButton(maximized){
    const btn = document.getElementById('winMaxBtn');
    const minBtn = document.getElementById('winMinBtn');
    if(btn){
      btn.textContent = maximized ? '❐' : '▢';
      btn.title = maximized ? 'Restore to 50% size' : 'Maximize';
    }
    if(minBtn) minBtn.title = maximized ? 'Shrink to 50% size' : 'Minimize to taskbar';
  }
  const winMaxBtn = document.getElementById('winMaxBtn');
  if(winMaxBtn) winMaxBtn.addEventListener('click', (e)=>{
    e.preventDefault();
    e.stopPropagation();
    if(window.chrome && window.chrome.webview) postToHost('windowMaximize');
    else if(document.fullscreenElement) document.exitFullscreen();
    else if(document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(()=>{});
  });
  const appHeaderEl = document.getElementById('appHeader');
  if(appHeaderEl && window.chrome && window.chrome.webview){
    appHeaderEl.addEventListener('mousedown', (e)=>{
      if(e.button!==0) return;
      if(e.target.closest('button,.hdr-user,.hdr-btn,.win-controls')) return;
      postToHost('windowDrag');
    });
    appHeaderEl.addEventListener('dblclick', (e)=>{
      if(e.target.closest('button,.hdr-user,.hdr-btn,.win-controls')) return;
      postToHost('windowMaximize');
    });
  }
  const winCloseBtn = document.getElementById('winCloseBtn');
  if(winCloseBtn) winCloseBtn.addEventListener('click', ()=>{
    if(window.chrome && window.chrome.webview){
      window.chrome.webview.postMessage({type:'closeApp'});
      return;
    }
    window.close();
  });

  // ---------- menu bar (File/Edit/View/... dropdowns) ----------
  // Each dropdown item reuses the same buttons/logic already wired up elsewhere in the app —
  // this just gives them a menu-bar home and a dropdown UI on top.
  const MENU_ACTIONS = {
    open: ()=> document.getElementById('openWcsBtn')?.click(),
    save: ()=> document.getElementById('saveWcsBtn')?.click(),
    exportPdf: ()=> document.getElementById('exportPdfBtn')?.click(),
    exportPdfTiled: ()=> document.getElementById('exportPdfTiledBtn')?.click(),
    exportHpgl: ()=> document.getElementById('exportHpglBtn')?.click(),
    exportDxf: ()=> document.getElementById('exportDxfBtn')?.click(),
    undo: ()=> document.getElementById('undoBtn')?.click(),
    redo: ()=> document.getElementById('redoBtn')?.click(),
    zoomIn: ()=> zoomBy(1/1.25),
    zoomOut: ()=> zoomBy(1.25),
    zoomReset: ()=> viewFromOriginCm(42, 28),
    zoomFit: ()=> zoomFitAll(),
    toggleSnap: ()=> toggleSnap(),
    newProject: ()=> openBlankProjectWorkspace(),
    blankProject: ()=> openBlankProjectWorkspace(),
    saveAs: ()=> saveWcs(),
    addVGuide: ()=> addVerticalGuide(),
    addHGuide: ()=> addHorizontalGuide(),
    pan: ()=> selectTool('pan'),
    clearBg: ()=> document.getElementById('clearBgBtn')?.click(),
    addRect: ()=> selectTool('rectangle'),
    openSettings: ()=> openSettingsPopup(),
    about: ()=> openSettingsPopup(),
    duplicatePiece: ()=> duplicateSelectedShape(),
    clearSelection: ()=> clearCanvasSelection(),
    flipHorizontal: ()=>{ if(flipSelectedPiece('h')) render(); },
    flipVertical: ()=>{ if(flipSelectedPiece('v')) render(); },
    reverseWinding: ()=> reverseSelectedPieceWinding(),
    print: ()=> modifyRibbonStub('Print'),
    printPreview: ()=> modifyRibbonStub('Print preview'),
    importDxf: ()=> modifyRibbonStub('Import DXF'),
    importPlt: ()=> modifyRibbonStub('Import PLT'),
    importImage: ()=>{ showCanvasWorkspace(); document.getElementById('openWcsBtn')?.click(); },
    projectInfo: ()=> showHomeHub(),
    projectSettings: ()=> openSettingsPopup(),
    unitsGrid: ()=> openSettingsPopup(),
    preferences: ()=> openSettingsPopup(),
    recentFiles: ()=> showHomeHub(),
    addText: ()=>{ ribbonTab='production'; selectTool('text'); },
    insertPiece: ()=>{ ribbonTab='production'; selectTool('marker'); },
    pieceInfo: ()=>{ ribbonTab='production'; rightPanelTab='properties'; selectTool('select'); },
    zoom100: ()=> setZoomFromPercent(100),
    zoomWindow: ()=> modifyRibbonStub('Zoom window'),
    zoomPrev: ()=> modifyRibbonStub('Previous view'),
    zoomNext: ()=> modifyRibbonStub('Next view'),
    orbit: ()=> modifyRibbonStub('Orbit'),
    fullscreen: ()=>{
      if(window.chrome && window.chrome.webview) return;
      if(document.fullscreenElement) document.exitFullscreen();
      else document.documentElement.requestFullscreen?.().catch(()=>{});
    },
    gridSettings: ()=> openSettingsPopup(),
    canvasBackground: ()=> document.getElementById('clearBgBtn')?.click(),
    resetLayout: ()=> resetWorkspaceLayout(),
    toggleLeftToolbar: ()=>{ state.view.showLeftToolbar = !state.view.showLeftToolbar; applyViewDisplay(); renderRibbon(); },
    toggleRightPanel: ()=>{ state.view.showRightPanel = !state.view.showRightPanel; applyViewDisplay(); renderRibbon(); },
    toggleStatusBar: ()=>{ state.view.showStatusBar = !state.view.showStatusBar; applyViewDisplay(); renderRibbon(); },
  };
  const ribbonTabsEl = document.getElementById('ribbonTabs');
  if(ribbonTabsEl){
    ribbonTabsEl.addEventListener('click', (e)=>{
      const tab = e.target.closest('.ribbon-tab[data-ribbon]');
      if(!tab) return;
      ribbonTab = tab.dataset.ribbon;
      if(ribbonTab==='home') showCanvasWorkspace();
      else if(ribbonTab==='file') showFileLanding();
      else showCanvasWorkspace();
    });
  }
  const fileNavEl = document.getElementById('fileNav');
  if(fileNavEl){
    fileNavEl.addEventListener('click', (e)=>{
      const btn = e.target.closest('.file-nav-item[data-fnav]');
      if(!btn) return;
      runFileNavAction(btn.dataset.fnav);
    });
  }
  const homeRecentSearchEl = document.getElementById('homeRecentSearch');
  if(homeRecentSearchEl){
    homeRecentSearchEl.addEventListener('input', ()=>{
      homeRecentFilter = homeRecentSearchEl.value;
      renderHomeHub();
    });
  }
  const hdrHelpBtn = document.getElementById('hdrHelpBtn');
  if(hdrHelpBtn) hdrHelpBtn.addEventListener('click', ()=> openSettingsPopup());
  document.querySelectorAll('.right-panel-tabs .rpanel-tab').forEach(tab=>{
    tab.addEventListener('click', ()=>{
      rightPanelTab = tab.dataset.rpanel || 'properties';
      document.querySelectorAll('.right-panel-tabs .rpanel-tab').forEach(t=>{
        t.classList.toggle('active', t===tab);
      });
      if(rightPanelTab==='grading' && state.tool!=='grade' && state.tool!=='measure'){
        ribbonTab = 'production';
        selectTool('grade');
        rightPanelTab = 'grading';
      }
      renderChrome();
    });
  });

  function bootWorkspace(){
    setDocumentTitle('Untitled.wcs');
    showFileLanding();
    const demoPiece = addRectangle(4,4,30,20);
    if(demoPiece){
      demoPiece.label = 'Piece 1';
      demoPiece.fillColor = demoPiece.color;
      demoPiece.fillOpacity = 0.13;
      state.selectedShapeId = null;
      state.selectedPointIndex = null;
    }
    viewFromOriginCm(42, 28);
    render();
    window.__WCS_APP_READY = true;
    window.__draftRenderChrome = renderChrome;
  }
  bootWorkspace();

  if(!window.__wcsTracePanelWire){
    window.__wcsTracePanelWire = true;
    document.addEventListener('click', (e)=>{
      if(state.tool !== 'trace' && state.tool !== 'trace2') return;
      const hit = (id)=>{
        const el = e.target.closest('#'+id);
        return el && !el.disabled ? el : null;
      };
      if(hit('undoTraceEdge')){ e.preventDefault(); undoTraceEdgeFromPanel(); return; }
      if(hit('finishTraceOpen')){ e.preventDefault(); finishTraceFromPanel(false); return; }
      if(hit('finishTraceClosed')){ e.preventDefault(); finishTraceFromPanel(true); return; }
      if(hit('cancelTrace')){ e.preventDefault(); resetTraceBuffer(); render(); }
    }, true);
  }
  if(!window.__wcsMergeUndoWire){
    window.__wcsMergeUndoWire = true;
    document.addEventListener('click', (e)=>{
      if(state.tool !== 'merge') return;
      const hit = (id)=>{
        const el = e.target.closest('#'+id);
        return el && !el.disabled ? el : null;
      };
      if(hit('doMergeJoin')){ e.preventDefault(); runDoMergeJoin(); return; }
      if(hit('doMergeCombine')){ e.preventDefault(); runDoMergeCombine(); return; }
      if(hit('doUnmerge')){ e.preventDefault(); runDoUnmerge(); return; }
      if(hit('doUncombine')){ e.preventDefault(); runDoUncombine(); return; }
      if(hit('resetMerge')){ e.preventDefault(); runResetMerge(); }
    }, true);
  }

  const statusBarEl = document.getElementById('status');
  if(statusBarEl){
    statusBarEl.addEventListener('click', (e)=>{
      const actBtn = e.target.closest('[data-act]');
      if(actBtn && MENU_ACTIONS[actBtn.dataset.act]) MENU_ACTIONS[actBtn.dataset.act]();
    });
  }
  const statusZoomSlider = document.getElementById('statusZoomSlider');
  if(statusZoomSlider){
    statusZoomSlider.addEventListener('input', ()=> setZoomFromPercent(statusZoomSlider.value));
  }
  document.querySelectorAll('.status-zoom-btn[data-act="zoomOut"]').forEach(b=>{ b.innerHTML = uiIconMarkup('zoomout.svg'); });
  document.querySelectorAll('.status-zoom-btn[data-act="zoomIn"]').forEach(b=>{ b.innerHTML = uiIconMarkup('zoom-in.svg'); });
  const ribbonPanelEl = document.getElementById('ribbonPanel');
  if(ribbonPanelEl){
    ribbonPanelEl.addEventListener('click', (e)=>{
      if(e.target.closest('#snapToggleBtn')){
        toggleSnap();
        return;
      }
      const actBtn = e.target.closest('[data-act]');
      if(actBtn){
        if(actBtn.disabled || actBtn.dataset.comingSoon) return;
        if(MENU_ACTIONS[actBtn.dataset.act]){ MENU_ACTIONS[actBtn.dataset.act](); return; }
      }
      const toolBtn = e.target.closest('[data-tool]');
      if(toolBtn){
        if(toolBtn.disabled || toolBtn.dataset.comingSoon) return;
        const keepDrawTab = ribbonTab==='draw';
        const tid = toolBtn.dataset.tool;
        selectTool(tid);
        if(SHAPE_MENU_TOOL_IDS.includes(tid)){
          state.shapeMenuPinnedTool = tid;
          state.shapeMenuOpen = false;
        }
        if(MARKER_MENU_TOOL_IDS.includes(tid)){
          state.markerMenuPinnedTool = tid;
          state.markerMenuOpen = false;
          ribbonTab = 'production';
        }
        if(keepDrawTab) ribbonTab='draw';
        renderRibbon();
      }
      if(state.shapeMenuOpen && !e.target.closest('.ribbon-shape-menu') && !e.target.closest('#ribbonShapeMenuPortal')){
        state.shapeMenuOpen = false;
        renderRibbon();
      }
      if(state.markerMenuOpen && !e.target.closest('.ribbon-marker-menu') && !e.target.closest('#ribbonMarkerMenuPortal')){
        state.markerMenuOpen = false;
        renderRibbon();
      }
      if(state.exportMenuOpen && !e.target.closest('.ribbon-export-menu') && !e.target.closest('#ribbonExportMenuPortal')){
        state.exportMenuOpen = false;
        renderRibbon();
      }
      const viewTog = e.target.closest('[data-view-toggle]');
      if(viewTog){
        const key = viewTog.dataset.viewToggle;
        if(key && state.view && key in state.view){
          state.view[key] = !state.view[key];
          if(key==='showSnap') state.snapEnabled = state.view.showSnap;
          applyViewDisplay();
          render();
          renderRibbon();
        }
        return;
      }
    });
  }

  // ---------- undo / redo ----------
  const undoBtn = document.getElementById('undoBtn');
  if(undoBtn) undoBtn.addEventListener('click', undo);
  const redoBtn = document.getElementById('redoBtn');
  if(redoBtn) redoBtn.addEventListener('click', redo);
  window.addEventListener('keydown', (e)=>{
    const focusedTag = focusedEl() && focusedEl().tagName;
    if(e.code==='Space' && workspaceScreen==='canvas' && !e.repeat &&
       focusedTag!=='INPUT' && focusedTag!=='TEXTAREA' && focusedTag!=='SELECT'){
      e.preventDefault();
      state.spacePanHeld = true;
      if(svg) svg.style.cursor = 'grab';
      return;
    }
    if((e.ctrlKey||e.metaKey) && (e.key==='q' || e.key==='Q')){
      const search = document.getElementById('hdrSearchInput');
      if(search){ e.preventDefault(); search.focus(); search.select(); }
      return;
    }
    if((e.ctrlKey||e.metaKey) && !e.shiftKey && e.key==='z'){ e.preventDefault(); undo(); }
    if((e.ctrlKey||e.metaKey) && (e.key==='y' || (e.shiftKey && e.key==='Z'))){ e.preventDefault(); redo(); }
    if(state.tool==='draw' && state.draw && focusedTag!=='INPUT' && focusedTag!=='TEXTAREA'){
      if(e.key==='Enter'){
        if(state.draw.points.length>=2){
          e.preventDefault();
          const wantClosed = state.drawPreset==='closed' || state.drawRibbonKind==='polygon';
          if(wantClosed && state.draw.points.length>=3) finishDrawAndContinueDrawing(true);
          else finishDrawAndContinueDrawing(false);
          render();
        }
        return;
      }
      if(e.key==='Backspace' && !e.ctrlKey && !e.metaKey){
        e.preventDefault();
        undoLastDrawPoint();
        render();
        return;
      }
      if(e.key==='Escape'){
        e.preventDefault();
        beginDrawFromRibbon(state.drawRibbonKind || 'line');
        if(svg) svg.style.cursor='crosshair';
        render();
        return;
      }
    }
    if((e.key==='Delete' || e.key==='Backspace') && (state.tool==='select'||state.tool==='guide') && focusedTag!=='INPUT'){
      if(state.selectedGuideId!==null){
        state.guides = state.guides.filter(g=>g.id!==state.selectedGuideId);
        state.selectedGuideId = null; render();
      } else if(state.multiSelect && state.multiSelect.length){
        state.shapes = state.shapes.filter(s=>!state.multiSelect.includes(s.id));
        state.multiSelect=[]; render();
      } else if(state.selectedShapeId!==null && state.selectedPointIndex!==null){
        const shape = shapeById(state.selectedShapeId);
        if(shape) deletePointAt(shape, state.selectedPointIndex);
        render();
      } else if(state.selectedShapeId!==null){
        state.shapes = state.shapes.filter(s=>s.id!==state.selectedShapeId);
        state.selectedShapeId=null; render();
      }
    }
  });

  window.addEventListener('keyup', (e)=>{
    if(e.code!=='Space') return;
    state.spacePanHeld = false;
    if(state.drag && state.drag.type==='pan' && state.tool!=='pan'){
      detachPanWindowMove();
      state.drag = null;
    }
    if(svg) svg.style.cursor = state.tool==='pan' ? 'grab' : '';
  });

  // ---------- collapsible side bars ----------
  const sideToolbarEl = document.getElementById('sideToolbar');
  const toolbarHandle = document.getElementById('toolbarHandle');
  const panelEl = document.getElementById('panel');
  const panelHandle = document.getElementById('panelHandle');
  if(toolbarHandle) toolbarHandle.addEventListener('click', ()=>{
    state.view.showLeftToolbar = !state.view.showLeftToolbar;
    applyViewDisplay();
    renderRibbon();
  });
  if(panelHandle) panelHandle.addEventListener('click', ()=>{
    state.view.showRightPanel = !state.view.showRightPanel;
    applyViewDisplay();
    renderRibbon();
  });
  applyViewDisplay();

  // ---------- drag-to-resize side bars ----------
  function initResizer(resizerEl, targetEl, opts){
    if(!resizerEl || !targetEl) return;
    const min = opts.min, max = opts.max, grow = opts.grow; // grow: 'left' or 'right' — which way dragging increases width
    const storeKey = 'draft_'+targetEl.id+'_width';
    const saved = localStorage.getItem(storeKey);
    if(saved){
      const w = Math.max(min, Math.min(max, parseFloat(saved)));
      if(!isNaN(w)) targetEl.style.width = w+'px';
    }
    let dragging = false, startX = 0, startWidth = 0;
    resizerEl.addEventListener('pointerdown', (e)=>{
      dragging = true;
      startX = e.clientX;
      startWidth = targetEl.getBoundingClientRect().width;
      resizerEl.classList.add('dragging');
      resizerEl.setPointerCapture(e.pointerId);
      targetEl.style.transition = 'none';
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';
      e.preventDefault();
    });
    resizerEl.addEventListener('pointermove', (e)=>{
      if(!dragging) return;
      const dx = e.clientX - startX;
      let w = grow==='left' ? startWidth - dx : startWidth + dx;
      w = Math.max(min, Math.min(max, w));
      targetEl.style.width = w+'px';
    });
    function endDrag(e){
      if(!dragging) return;
      dragging = false;
      resizerEl.classList.remove('dragging');
      targetEl.style.transition = '';
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      localStorage.setItem(storeKey, parseFloat(targetEl.style.width) || '');
    }
    resizerEl.addEventListener('pointerup', endDrag);
    resizerEl.addEventListener('pointercancel', endDrag);
    resizerEl.addEventListener('dblclick', ()=>{
      targetEl.style.width = '';
      localStorage.removeItem(storeKey);
    });
  }
  initResizer(document.getElementById('toolbarResizer'), sideToolbarEl, {min:96, max:160, grow:'right'});
  initResizer(document.getElementById('panelResizer'), panelEl, {min:220, max:640, grow:'left'});

  (function(){
    let pending = null;
    let active = null;
    let blockClickUntil = 0;

    function clearDropMarkers(){
      const grid = document.getElementById('sideToolbarGrid');
      if(!grid) return;
      grid.querySelectorAll('.is-drop-before,.is-drop-after,.is-drop-section').forEach(el=>{
        el.classList.remove('is-drop-before','is-drop-after','is-drop-section');
      });
    }
    function makeGhost(payload){
      const g = document.createElement('div');
      g.id = 'dndDragGhost';
      g.className = 'dnd-drag-ghost';
      if(payload.source === 'ribbon-group' || payload.source === 'side-group'){
        const cnt = payload.items ? payload.items.length : (sideToolGroups[payload.fromGi]?.items.length || 0);
        g.innerHTML = '<span class="dnd-ghost-grp">⊞</span><span class="dnd-ghost-lbl">'+payload.label+'</span><span class="dnd-ghost-cnt">'+cnt+'</span>';
      } else {
        g.innerHTML = (payload.iconHtml || '') + '<span class="dnd-ghost-lbl">'+payload.label+'</span>';
      }
      document.body.appendChild(g);
      return g;
    }
    function cleanupDnd(){
      clearDropMarkers();
      if(active && active.ghost && active.ghost.parentNode) active.ghost.parentNode.removeChild(active.ghost);
      document.body.classList.remove('is-side-dnd-active');
      const st = document.getElementById('sideToolbar');
      if(st) st.classList.remove('is-dnd-target');
      pending = null;
      active = null;
    }

    document.addEventListener('click', (e)=>{
      if(Date.now() < blockClickUntil){ e.preventDefault(); e.stopPropagation(); }
    }, true);

    document.addEventListener('pointerdown', (e)=>{
      if(e.button !== 0 || workspaceScreen !== 'canvas') return;
      if(e.target.closest('.side-item-rm,.side-sec-rm,.ribbon-shape-menu-toggle,input,select,textarea')) return;

      const rBtn = e.target.closest('#toolbar .ribbon-btn:not(.ribbon-btn--soon), #ribbonShapeMenuPortal .ribbon-btn:not(.ribbon-btn--soon), #ribbonMarkerMenuPortal .ribbon-btn:not(.ribbon-btn--soon), #ribbonExportMenuPortal .ribbon-btn:not(.ribbon-btn--soon)');
      if(rBtn && (rBtn.dataset.tool || rBtn.dataset.act)){
        const isTool = !!rBtn.dataset.tool;
        const id = isTool ? rBtn.dataset.tool : rBtn.dataset.act;
        const def = isTool ? TOOL_BY_ID[id] : RIBBON_ACTS[id];
        if(!def) return;
        const iconFile = isTool ? toolIconFile(def) : actIconFile(id, def);
        pending = {
          startX: e.clientX, startY: e.clientY,
          payload: {source:'ribbon-item', kind: isTool?'tool':'act', id, label: def.label, iconHtml: uiIconMarkup(iconFile, def.icon)}
        };
        return;
      }

      const rGrpLbl = e.target.closest('#toolbar .ribbon-group-label.is-draggable');
      if(rGrpLbl){
        const rGrp = rGrpLbl.closest('.ribbon-group');
        const items = rGrp && rGrp._sideGroupItems;
        if(items && items.length){
          pending = {
            startX: e.clientX, startY: e.clientY,
            payload: {source:'ribbon-group', label: rGrp.dataset.ribbonGroupLabel || rGrpLbl.textContent, items: items.map(it=>({...it}))}
          };
          return;
        }
      }

      const sBtn = e.target.closest('#sideToolbarGrid .tool-btn[data-side-gi]:not(.tool-btn--soon)');
      if(sBtn){
        const gi = +sBtn.dataset.sideGi, ii = +sBtn.dataset.sideIi;
        const kind = sBtn.dataset.sideKind, id = sBtn.dataset.sideId;
        const def = kind === 'tool' ? TOOL_BY_ID[id] : RIBBON_ACTS[id];
        if(!def) return;
        const iconFile = kind === 'tool' ? toolIconFile(def) : actIconFile(id, def);
        pending = {
          startX: e.clientX, startY: e.clientY,
          payload: {source:'side-item', fromGi: gi, fromIi: ii, kind, id, label: def.label, iconHtml: uiIconMarkup(iconFile, def.icon)}
        };
        return;
      }

      const sLbl = e.target.closest('#sideToolbarGrid .side-tool-section-label[data-side-group-idx]');
      if(sLbl){
        const gi = +sLbl.dataset.sideGroupIdx;
        const grp = sideToolGroups[gi];
        if(grp){
          pending = {
            startX: e.clientX, startY: e.clientY,
            payload: {source:'side-group', fromGi: gi, label: grp.label}
          };
        }
      }
    });

    document.addEventListener('pointermove', (e)=>{
      if(pending && !active){
        if((e.clientX - pending.startX)**2 + (e.clientY - pending.startY)**2 < 36) return;
        if(state.shapeMenuOpen || state.markerMenuOpen || state.exportMenuOpen){
          state.shapeMenuOpen = false;
          state.markerMenuOpen = false;
          state.exportMenuOpen = false;
          renderRibbon();
        }
        active = {
          payload: pending.payload,
          ghost: makeGhost(pending.payload),
          target: null,
          overSide: false,
          removeZone: false
        };
        document.body.classList.add('is-side-dnd-active');
        const st = document.getElementById('sideToolbar');
        if(st) st.classList.add('is-dnd-target');
      }
      if(!active) return;

      active.ghost.style.left = (e.clientX + 12) + 'px';
      active.ghost.style.top = (e.clientY + 12) + 'px';
      if(state.view && !state.view.showLeftToolbar && e.clientX < 48){
        state.view.showLeftToolbar = true;
        applyViewDisplay();
      }

      const st = document.getElementById('sideToolbar');
      const rect = st && !st.classList.contains('collapsed') ? st.getBoundingClientRect() : null;
      const overSide = !!(rect && e.clientX >= rect.left - 8 && e.clientX <= rect.right + 16 && e.clientY >= rect.top - 12 && e.clientY <= rect.bottom + 12);
      active.overSide = overSide;
      active.removeZone = !overSide && active.payload.source === 'side-item' && !!rect && e.clientX > rect.right + 28;
      active.ghost.classList.toggle('is-valid', overSide);
      active.ghost.classList.toggle('is-remove', active.removeZone);
      clearDropMarkers();

      if(!overSide){
        active.target = null;
        return;
      }

      if(rect && e.clientY < rect.top + 28) st.scrollTop -= 8;
      else if(rect && e.clientY > rect.bottom - 28) st.scrollTop += 8;

      if(active.payload.source === 'ribbon-group' || active.payload.source === 'side-group'){
        const tgt = (function(clientY){
          const grid = document.getElementById('sideToolbarGrid');
          if(!grid) return {gi:0, el:null};
          const labels = Array.from(grid.querySelectorAll('.side-tool-section-label[data-side-group-idx]'));
          if(!labels.length) return {gi:0, el:null};
          for(let i=0; i<labels.length; i++){
            const r = labels[i].getBoundingClientRect();
            if(clientY < r.top + 0.65 * r.height) return {gi: +labels[i].dataset.sideGroupIdx, el: labels[i]};
          }
          return {gi: sideToolGroups.length, el: null};
        })(e.clientY);
        active.target = tgt;
        if(tgt.el) tgt.el.classList.add('is-drop-before');
      } else {
        const tgt = (function(clientX, clientY){
          const grid = document.getElementById('sideToolbarGrid');
          if(!grid) return {gi:0, ii:0, el:null, mode:'end'};
          const btns = Array.from(grid.querySelectorAll('.tool-btn[data-side-gi]'));
          const labels = Array.from(grid.querySelectorAll('.side-tool-section-label[data-side-group-idx]'));
          for(const lbl of labels){
            const r = lbl.getBoundingClientRect();
            if(clientY >= r.top - 4 && clientY <= r.bottom + 4){
              const gi = +lbl.dataset.sideGroupIdx;
              return {gi, ii: sideToolGroups[gi] ? sideToolGroups[gi].items.length : 0, el: lbl, mode:'section'};
            }
          }
          if(!btns.length) return {gi:0, ii:0, el: labels[0] || grid, mode:'end'};
          let best = null, bestScore = Infinity;
          for(const b of btns){
            const r = b.getBoundingClientRect();
            const dx = clientX - (r.left + r.width/2);
            const dy = clientY - (r.top + r.height/2);
            const score = dy*dy*2.2 + dx*dx;
            if(score < bestScore){ bestScore = score; best = {b, r}; }
          }
          if(!best) return {gi: Math.max(0, sideToolGroups.length-1), ii:0, el:null, mode:'end'};
          const gi = +best.b.dataset.sideGi, ii = +best.b.dataset.sideIi, r = best.r;
          const after = clientY > r.bottom + 4 || (clientY >= r.top - 4 && clientX > r.left + r.width/2);
          return {gi, ii: after ? ii+1 : ii, el: best.b, mode: after ? 'after' : 'before'};
        })(e.clientX, e.clientY);
        active.target = tgt;
        if(tgt.el){
          if(tgt.mode === 'section') tgt.el.classList.add('is-drop-section');
          else if(tgt.mode === 'before') tgt.el.classList.add('is-drop-before');
          else if(tgt.mode === 'after') tgt.el.classList.add('is-drop-after');
        }
      }
    });

    document.addEventListener('pointerup', ()=>{
      if(!active){ pending = null; return; }
      blockClickUntil = Date.now() + 260;
      const {payload, overSide, removeZone, target} = active;
      if(overSide && target){
        if(payload.source === 'ribbon-item'){
          if(!sideToolGroups.length) sideToolGroups.push({label:'Custom', items:[]});
          const gi = Math.max(0, Math.min(sideToolGroups.length - 1, target.gi));
          let ii = Math.max(0, target.ii);
          for(let g=0; g<sideToolGroups.length; g++){
            const idx = sideToolGroups[g].items.findIndex(it=>it.kind===payload.kind && it.id===payload.id);
            if(idx !== -1){
              sideToolGroups[g].items.splice(idx, 1);
              if(g === gi && idx < ii) ii = Math.max(0, ii - 1);
            }
          }
          const grp = sideToolGroups[gi];
          ii = Math.min(grp.items.length, ii);
          grp.items.splice(ii, 0, {kind: payload.kind, id: payload.id});
          sideLastDroppedKey = payload.kind + ':' + payload.id;
          sideToolGroups = sideToolGroups.filter(g=>g.items.length > 0);
          saveSideToolGroups();
          renderSideToolbar();
        } else if(payload.source === 'ribbon-group'){
          let gi = Math.max(0, Math.min(sideToolGroups.length, target.gi));
          const existingIdx = sideToolGroups.findIndex(g=>g.label.toLowerCase() === payload.label.toLowerCase());
          if(existingIdx !== -1){
            const grp = sideToolGroups[existingIdx];
            payload.items.forEach(it=>{
              if(!grp.items.some(x=>x.kind===it.kind && x.id===it.id)) grp.items.push({...it});
            });
            const [moved] = sideToolGroups.splice(existingIdx, 1);
            if(existingIdx < gi) gi = Math.max(0, gi - 1);
            sideToolGroups.splice(Math.min(sideToolGroups.length, gi), 0, moved);
          } else {
            sideToolGroups.splice(gi, 0, {label: payload.label, items: payload.items.map(it=>({...it}))});
          }
          if(payload.items[0]) sideLastDroppedKey = payload.items[0].kind + ':' + payload.items[0].id;
          saveSideToolGroups();
          renderSideToolbar();
        } else if(payload.source === 'side-item'){
          const fromGrp = sideToolGroups[payload.fromGi];
          if(fromGrp && fromGrp.items[payload.fromIi]){
            const [moved] = fromGrp.items.splice(payload.fromIi, 1);
            const gi = Math.max(0, Math.min(sideToolGroups.length - 1, target.gi));
            let ii = Math.max(0, target.ii);
            if(payload.fromGi === gi && payload.fromIi < ii) ii = Math.max(0, ii - 1);
            const dstGrp = sideToolGroups[gi];
            dstGrp.items.splice(Math.min(dstGrp.items.length, ii), 0, moved);
            sideLastDroppedKey = moved.kind + ':' + moved.id;
            sideToolGroups = sideToolGroups.filter(g=>g.items.length > 0);
            saveSideToolGroups();
            renderSideToolbar();
          }
        } else if(payload.source === 'side-group'){
          const fromGi = payload.fromGi;
          let toGi = Math.max(0, Math.min(sideToolGroups.length, target.gi));
          if(fromGi >= 0 && fromGi < sideToolGroups.length){
            const [moved] = sideToolGroups.splice(fromGi, 1);
            if(fromGi < toGi) toGi = Math.max(0, toGi - 1);
            sideToolGroups.splice(Math.min(sideToolGroups.length, toGi), 0, moved);
            saveSideToolGroups();
            renderSideToolbar();
          }
        }
      } else if(removeZone && payload.source === 'side-item'){
        const fromGrp = sideToolGroups[payload.fromGi];
        if(fromGrp && fromGrp.items[payload.fromIi]){
          fromGrp.items.splice(payload.fromIi, 1);
          sideToolGroups = sideToolGroups.filter(g=>g.items.length > 0);
          saveSideToolGroups();
          renderSideToolbar();
        }
      }
      cleanupDnd();
    });
    document.addEventListener('pointercancel', cleanupDnd);
  })();

  // ---------- pop the workspace (toolbar + canvas + marker panel) out into its own window ----------
  // The app looks elements up with document.getElementById()/querySelectorAll() throughout, so once
  // #workspaceRoot is physically moved into the popup's document, those calls need to also check the
  // popup document — patched once here rather than touching every call site.
  let popupWin = null, popupDoc = null;
  function focusedEl(){
    if(popupDoc && popupDoc.activeElement && popupDoc.activeElement !== popupDoc.body) return popupDoc.activeElement;
    return document.activeElement;
  }
  const _nativeGetById = Document.prototype.getElementById;
  const _nativeQSA = Document.prototype.querySelectorAll;
  document.getElementById = function(id){
    let el = _nativeGetById.call(document, id);
    if(!el && popupDoc) el = _nativeGetById.call(popupDoc, id);
    return el;
  };
  document.querySelectorAll = function(sel){
    const mainList = Array.prototype.slice.call(_nativeQSA.call(document, sel));
    if(!popupDoc) return mainList;
    const popList = Array.prototype.slice.call(_nativeQSA.call(popupDoc, sel));
    return mainList.concat(popList);
  };

  const workspaceRoot = document.getElementById('workspaceRoot');
  const workspacePlaceholder = document.createComment('workspace-root-placeholder');
  const popoutBtn = document.getElementById('popoutBtn');

  function bringWorkspaceBack(){
    if(!popupWin) return;
    if(workspaceRoot.parentNode === popupDoc.body){
      workspacePlaceholder.parentNode.insertBefore(workspaceRoot, workspacePlaceholder);
    }
    if(workspacePlaceholder.parentNode) workspacePlaceholder.parentNode.removeChild(workspacePlaceholder);
    const w = popupWin;
    popupWin = null; popupDoc = null;
    if(popoutBtn) popoutBtn.textContent = '⧉ Open in New Window';
    if(w && !w.closed) w.close();
    render();
    renderToolbar();
  }

  function openWorkspacePopup(){
    if(popupWin && !popupWin.closed){ popupWin.focus(); return; }
    const left = window.screen.availLeft ?? 0;
    const top = window.screen.availTop ?? 0;
    const width = window.screen.availWidth || 1400;
    const height = window.screen.availHeight || 900;
    const features = `left=${left},top=${top},width=${width},height=${height},resizable=yes,scrollbars=no`;
    const w = window.open('', 'draft_workspace_window', features);
    if(!w){
      alert('Your browser blocked the pop-up. Please allow pop-ups for this page and try again.');
      return;
    }
    popupWin = w;
    popupDoc = w.document;
    popupDoc.open();
    popupDoc.write('<!DOCTYPE html><html><head><meta charset="UTF-8"><title>DRAFT — Workspace</title>'+document.head.innerHTML+'</head><body></body></html>');
    popupDoc.close();
    popupDoc.body.style.margin = '0';
    popupDoc.body.style.height = '100vh';
    popupDoc.body.style.overflow = 'hidden';
    popupDoc.body.style.background = 'var(--bg)';

    workspaceRoot.parentNode.insertBefore(workspacePlaceholder, workspaceRoot);
    popupDoc.body.appendChild(workspaceRoot);

    // window-level listeners in the main document (drag-release, keyboard shortcuts) don't fire for
    // events that originate in the popup, since each window dispatches its own events — relay them.
    popupWin.addEventListener('mouseup', (e)=>{ window.dispatchEvent(new MouseEvent('mouseup', e)); });
    popupWin.addEventListener('keydown', (e)=>{
      if(popupDoc.activeElement && popupDoc.activeElement.tagName==='INPUT') return;
      window.dispatchEvent(new KeyboardEvent('keydown', e));
    });
    popupWin.addEventListener('unload', ()=>{ bringWorkspaceBack(); });

    if(popoutBtn) popoutBtn.textContent = '⧉ Bring Back';
    render();
    renderToolbar();
  }

  if(popoutBtn) popoutBtn.addEventListener('click', ()=>{
    if(popupWin && !popupWin.closed) bringWorkspaceBack(); else openWorkspacePopup();
  });

  let currentAuthUser = null;
  function finishAuth(){
    const ov = document.getElementById('loginOverlay');
    if(ov) ov.classList.remove('open');
    const app = document.getElementById('app');
    if(app) app.style.display = '';
    setTimeout(()=> applyView({refreshCanvas:false}), 0);
  }
  window.addEventListener('message', (e)=>{
    const msg = e && e.data;
    if(msg && typeof msg === 'object' && msg.type === 'wcsAuthSuccess' && msg.user){
      currentAuthUser = msg.user || null;
      const nameEl = document.querySelector('#appHeader .hdr-user-name');
      const avatarEl = document.querySelector('#appHeader .hdr-avatar');
      const userBtn = document.querySelector('#appHeader .hdr-user');
      const label = (msg.user && (msg.user.fullName || msg.user.email)) || 'Designer';
      if(nameEl) nameEl.textContent = label;
      if(avatarEl) avatarEl.textContent = label.trim().charAt(0).toUpperCase() || 'D';
      if(userBtn) userBtn.title = (msg.user && msg.user.role === 'ADMIN') ? label+' (Admin) — Click for Admin Portal / Sign Out' : label+' — Click to Sign Out';
      finishAuth();
    }
  });
  const hdrUserBtn = document.querySelector('#appHeader .hdr-user');
  if(hdrUserBtn) hdrUserBtn.addEventListener('click', ()=>{});

  if(typeof ResizeObserver !== 'undefined'){
    const ro = new ResizeObserver(()=> applyView({refreshCanvas:false}));
    const cw = document.getElementById('canvas-wrap');
    if(cw) ro.observe(cw);
  } else {
    window.addEventListener('resize', ()=> applyView({refreshCanvas:false}));
  }

  if(window.chrome && window.chrome.webview){
    window.chrome.webview.addEventListener('message', (e)=>{
      const msg = e.data;
      if(!msg || typeof msg !== 'object') return;
      if(msg.type === 'openWcsContent' && typeof msg.content === 'string'){
        openWcsFromHost(msg.content, {fileName: msg.fileName, filePath: msg.filePath, sizeBytes: msg.sizeBytes});
      }
      if(msg.type === 'wcsSaved' && msg.fileName){
        setDocumentTitle(msg.fileName);
        const sizeLabel = typeof msg.sizeBytes === 'number' ? Math.max(1, Math.round(msg.sizeBytes/1024))+' KB' : null;
        touchHomeRecent(msg.fileName, msg.filePath || 'Documents\\WinCAD\\Projects\\', sizeLabel, buildWcsProject());
        if(workspaceScreen === 'hub') renderHomeHub();
      }
      if(msg.type === 'windowStateChanged') setWinMaxButton(!!msg.maximized);
      if(msg.type === 'hostResize') applyView({refreshCanvas:false});
    });
    window.chrome.webview.postMessage({type:'appReady'});
  }

  function applyUniformSeam(shape, seamCm){
    const sc = segCount(shape);
    const px = cmToPx(seamCm);
    for(let i=0;i<sc;i++) shape.edgeSeam[i] = px;
  }
  function runSeamAllowanceShapeTests(){
    const seam = 1.2;
    const cx = cmToPx(40), cy = cmToPx(40), u = cmToPx(1);
    const cases = [];
    const addCase = (name, build)=>{
      const shape = build();
      applyUniformSeam(shape, seam);
      const pls = buildSeamPolylines(shape);
      const bad = !pls || !pls.length || pls.some(pts=>!pts || pts.length<4 || polylineSelfIntersects(pts, true));
      const ptCount = pls && pls[0] ? pls[0].length : 0;
      cases.push({name, ok:!bad, points: ptCount, ringCount: pls ? pls.length : 0});
    };
    addCase('rectangle', ()=> newShape([{x:cx,y:cy},{x:cx+20*u,y:cy},{x:cx+20*u,y:cy+12*u},{x:cx,y:cy+12*u}], true));
    addCase('triangle', ()=> newShape([{x:cx,y:cy+14*u},{x:cx+18*u,y:cy+14*u},{x:cx+9*u,y:cy}], true));
    addCase('circle', ()=>{ const s=newShape(pointsFromCircle(cx+10*u,cy+10*u,10*u,48),true); return s; });
    addCase('star', ()=>{
      const pts=[];
      for(let i=0;i<10;i++){
        const r = i%2 ? 4*u : 11*u;
        const a = -Math.PI/2 + i*Math.PI/5;
        pts.push({x:cx+10*u+Math.cos(a)*r, y:cy+10*u+Math.sin(a)*r});
      }
      return newShape(pts, true);
    });
    addCase('L-shape', ()=> newShape([{x:cx,y:cy},{x:cx+16*u,y:cy},{x:cx+16*u,y:cy+6*u},{x:cx+8*u,y:cy+6*u},{x:cx+8*u,y:cy+16*u},{x:cx,y:cy+16*u}], true));
    addCase('U-notch', ()=> newShape([{x:cx,y:cy},{x:cx+16*u,y:cy},{x:cx+16*u,y:cy+14*u},{x:cx+12*u,y:cy+14*u},{x:cx+12*u,y:cy+6*u},{x:cx+4*u,y:cy+6*u},{x:cx+4*u,y:cy+14*u},{x:cx,y:cy+14*u}], true));
    addCase('scalloped', ()=>{
      const pts=[{x:cx,y:cy}];
      for(let i=0;i<=8;i++){
        const t=i/8;
        pts.push({x:cx+t*20*u, y:cy + Math.sin(t*Math.PI*4)*2*u});
      }
      pts.push({x:cx+20*u,y:cy+14*u},{x:cx,y:cy+14*u});
      const s = newShape(pts, true);
      for(let i=0;i<pts.length-1;i++) if(i%2===1) toggleShapeEdgeCurve(s, i);
      return s;
    });
    addCase('hook-curve', ()=>{
      const s = newShape([{x:cx,y:cy+10*u},{x:cx+4*u,y:cy},{x:cx+16*u,y:cy+2*u},{x:cx+18*u,y:cy+12*u},{x:cx+2*u,y:cy+16*u}], true);
      toggleShapeEdgeCurve(s, 1);
      s.segControl[1] = straightCubicControls(s.points[1], s.points[2]);
      s.segControl[1][0].x -= 8*u; s.segControl[1][0].y -= 6*u;
      return s;
    });
    addCase('acute-point', ()=> newShape([{x:cx,y:cy+14*u},{x:cx+18*u,y:cy+14*u},{x:cx+9*u,y:cy+0.3*u}], true));
    addCase('with-hole', ()=>{
      const s = newShape([{x:cx,y:cy},{x:cx+22*u,y:cy},{x:cx+22*u,y:cy+18*u},{x:cx,y:cy+18*u}], true);
      const holePts = pointsFromCircle(cx+11*u, cy+9*u, 4*u, 32);
      s.holes = [{points: holePts, segCurve: new Array(holePts.length).fill(false), segControl: new Array(holePts.length).fill(null), seamPx: cmToPx(seam)}];
      return s;
    });
  addCase('per-edge-hem', ()=>{
      const s = newShape([{x:cx,y:cy},{x:cx+20*u,y:cy},{x:cx+20*u,y:cy+12*u},{x:cx,y:cy+12*u}], true);
      const sc = segCount(s);
      const base = cmToPx(seam);
      for(let i=0;i<sc;i++) s.edgeSeam[i]=base;
      s.edgeSeam[2] = base*2.2;
      return s;
    });
    const failed = cases.filter(c=>!c.ok);
    const summary = {ok: failed.length===0, passed: cases.filter(c=>c.ok).length, total: cases.length, cases};
    console.log('[wcs seam tests]', summary);
    return summary;
  }
  window.wcsRunSeamAllowanceTests = runSeamAllowanceShapeTests;
  /** Enable `window.wcsSeamDebug = true` then redraw — logs builder path + per-edge/corner data in console. */
  window.wcsSeamDebugDrawEdgeOffsets = function(shapeId){
    const shape = state.shapes.find(s=>s.id === (shapeId != null ? shapeId : state.selectedShapeId));
    if(!shape){ console.warn('[SEAM debug] no shape'); return; }
    const sc = segCount(shape);
    const edges = [];
    for(let i=0;i<sc;i++){
      if(!edgeHasSeamAllowance(shape, i, null)) continue;
      const seamPx = shape.edgeSeam[i]||0;
      const pts = edgeOffsetPoints(shape, i, seamPx);
      edges.push({edgeIndex:i, color:'#e040fb', pts});
      if(window.wcsSeamDebug){
        console.log('[SEAM edgeOffsetPoints]', {
          edgeIndex:i, seamPx, isCurve: !!shape.segCurve[i],
          pointCount: pts && pts.length, firstPoint: pts && pts[0], lastPoint: pts && pts[pts.length-1]
        });
      }
    }
    state.seamDebugEdgeOverlays = {shapeId: shape.id, edges};
    if(typeof render === 'function') render();
    else if(typeof syncCanvas === 'function') syncCanvas();
  };
  window.wcsSeamDebugClearOverlays = function(){
    state.seamDebugEdgeOverlays = null;
    if(typeof render === 'function') render();
    else if(typeof syncCanvas === 'function') syncCanvas();
  };

  finishAuth();
})();
