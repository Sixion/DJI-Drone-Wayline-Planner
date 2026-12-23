(function () {
  const K = window.RouteKit;
  const $ = (id) => document.getElementById(id);
  const ROLE_COLORS = { survey: '#38bdf8', survey2: '#22d3ee', boundary: '#f59e0b', orbit: '#a78bfa', hand: '#34d399', transit: '#94a3b8' };
  const ROLE_LABEL = { survey: '航测', survey2: '航测', boundary: '边界立面', orbit: '环绕', hand: '手绘', transit: '转场（对准机头）' };
  const TYPE_LABEL = { waypoint: '手绘航点', survey: '区域航测', orbit: '环绕航线' };

  let current = null;
  let savedRoutes = [];
  const ui = { tab: 'hand', drawing: null, areaTemp: [], selectedWp: -1, surveyError: '', orbitError: '' };
  let map, canvasRenderer;
  const layers = {};
  let fitNext = false;
  let surveyTimer = null, orbitTimer = null, draftTimer = null, toastTimer = null;

  // ------------------------------------------------------------------ helpers
  const esc = (s) => String(s == null ? '' : s).replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&#39;', '"': '&quot;' }[c]));
  const numOr = (v, def) => { const n = parseFloat(v); return isFinite(n) ? n : def; };
  const clampNum = (v, lo, hi, def) => { const n = parseFloat(v); if (!isFinite(n)) return def; return Math.max(lo, Math.min(hi, n)); };
  const fmtMB = (mb) => (mb >= 1024 ? (mb / 1024).toFixed(1) + ' GB' : Math.round(mb) + ' MB');
  const fmtTime = (ts) => { if (!ts) return ''; const d = new Date(ts); const p = (n) => String(n).padStart(2, '0'); return `${d.getMonth() + 1}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; };

  function toast(msg, isErr) {
    const t = $('toast');
    t.textContent = msg;
    t.className = 'toast ' + (isErr ? 'err' : 'ok');
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, isErr ? 4200 : 2600);
  }

  function newRoute(keepSettings) {
    const settings = keepSettings && current ? JSON.parse(JSON.stringify(current.settings)) : K.defaultSettings();
    return K.normalizeRoute({ name: '未命名航线', type: 'waypoint', settings, waypoints: [] });
  }

  // ------------------------------------------------------------------ map
  function initMap() {
    map = L.map('map', { zoomControl: true, doubleClickZoom: true }).setView([34.5, 108.9], 5);
    const esri = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
      maxZoom: 19, attribution: 'Tiles &copy; Esri, Maxar, Earthstar Geographics',
    });
    const amapSat = L.tileLayer('https://webst0{s}.is.autonavi.com/appmaptile?style=6&x={x}&y={y}&z={z}', {
      subdomains: '1234', maxZoom: 18, attribution: '高德地图影像（GCJ-02，与 WGS-84 存在偏移）',
    });
    const osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, attribution: '&copy; OpenStreetMap contributors',
    });
    const amapRoad = L.tileLayer('https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}', {
      subdomains: '1234', maxZoom: 18, attribution: '高德地图（GCJ-02，与 WGS-84 存在偏移）',
    });
    esri.addTo(map);
    L.control.layers({
      '卫星影像 · Esri (WGS-84)': esri,
      '卫星影像 · 高德 (GCJ-02 偏移)': amapSat,
      '街道地图 · OSM': osm,
      '街道地图 · 高德 (GCJ-02 偏移)': amapRoad,
    }, null, { position: 'topright', collapsed: true }).addTo(map);
    L.control.scale({ imperial: false, position: 'bottomright' }).addTo(map);

    // locate button
    const LocateControl = L.Control.extend({
      options: { position: 'topleft' },
      onAdd() {
        const div = document.createElement('div');
        div.className = 'leaflet-bar leaflet-control';
        const a = document.createElement('a');
        a.href = '#';
        a.title = '定位到当前位置';
        a.textContent = '◎';
        a.style.cssText = 'font-size:17px;line-height:26px;font-weight:700;text-align:center';
        L.DomEvent.on(a, 'click', (e) => { L.DomEvent.preventDefault(e); locateMe(); });
        div.appendChild(a);
        return div;
      },
    });
    new LocateControl().addTo(map);

    canvasRenderer = L.canvas({ padding: 0.5 });
    layers.route = L.layerGroup().addTo(map);
    layers.overlay = L.layerGroup().addTo(map);
    layers.draw = L.layerGroup().addTo(map);

    map.on('click', onMapClick);
    map.on('dblclick', onMapDblClick);
    map.on('mousemove', (e) => {
      $('mapCoords').textContent = '纬度 ' + e.latlng.lat.toFixed(6) + '   经度 ' + e.latlng.lng.toFixed(6) + '   缩放 ' + map.getZoom();
    });
    map.on('moveend', () => {
      try { localStorage.setItem('wayline.view', JSON.stringify({ center: [map.getCenter().lat, map.getCenter().lng], zoom: map.getZoom() })); } catch (e) { /* ignore */ }
    });
    try {
      const v = JSON.parse(localStorage.getItem('wayline.view') || 'null');
      if (v && Array.isArray(v.center)) map.setView(v.center, v.zoom || 10);
    } catch (e) { /* ignore */ }
  }

  function locateMe() {
    map.locate({ setView: true, maxZoom: 17 });
    map.once('locationfound', (e) => {
      L.circleMarker(e.latlng, { renderer: canvasRenderer, radius: 7, color: '#ffffff', weight: 2, fillColor: '#22d3ee', fillOpacity: 1 }).addTo(layers.overlay);
      toast('已定位到当前位置');
    });
    map.once('locationerror', () => toast('定位失败：请检查浏览器定位权限', true));
  }

  // ------------------------------------------------------------------ map interaction
  function onMapClick(e) {
    const ll = { lat: +e.latlng.lat.toFixed(7), lng: +e.latlng.lng.toFixed(7) };
    if (ui.drawing === 'hand') { addHandWaypoint(ll); return; }
    if (ui.drawing === 'area') {
      ui.areaTemp.push(ll);
      renderDraw();
      $('mapHint').textContent = `已添加 ${ui.areaTemp.length} 个顶点 · 双击或按 Enter 完成 · Esc 取消`;
      return;
    }
    if (ui.drawing === 'poi') { pickPoi(ll); return; }
    if (ui.drawing === 'takeoff') {
      current.settings.takeoff = ll;
      setDrawing(null);
      syncSettingsUI();
      renderOverlays();
      renderStats();
      currentUpdated();
      toast('已设置起飞点');
    }
  }

  function onMapDblClick() {
    if (ui.drawing === 'area') finishArea();
  }

  function setDrawing(mode) {
    if (mode === 'area' && ui.drawing !== 'area') ui.areaTemp = [];
    if (mode === 'hand' && ui.drawing !== 'hand' && current.type !== 'waypoint') current.type = 'waypoint';
    ui.drawing = mode || null;
    const d = ui.drawing;
    $('map').classList.toggle('crosshair', !!d);
    if (d === 'area') map.doubleClickZoom.disable(); else map.doubleClickZoom.enable();

    const bh = $('btnDrawHand');
    bh.classList.toggle('active', d === 'hand');
    bh.textContent = d === 'hand' ? '结束添加航点（点击中…）' : '开始点击添加航点';
    const ba = $('btnDrawArea');
    ba.classList.toggle('active', d === 'area');
    ba.textContent = d === 'area' ? '完成绘制（双击 / Enter）' : '绘制测区';
    const bp = $('btnPickPoi');
    bp.classList.toggle('active', d === 'poi');
    bp.textContent = d === 'poi' ? '点击地图选择兴趣点…（Esc 取消）' : '在地图上点选兴趣点';
    const bt = $('gsTakeoffBtn');
    bt.classList.toggle('active', d === 'takeoff');
    bt.textContent = d === 'takeoff' ? '请点击地图…' : '地图选择';

    const hints = {
      hand: '点击地图逐个添加航点 · 拖动航点可调整位置 · 按 Esc 结束',
      area: '在地图上逐点点击绘制测区边界 · 双击或按 Enter 完成 · Esc 取消',
      poi: '在地图上点击选择兴趣点位置 · Esc 取消',
      takeoff: '在地图上点击设置起飞点位置 · Esc 取消',
    };
    const mh = $('mapHint');
    if (d && hints[d]) { mh.textContent = hints[d]; mh.hidden = false; } else mh.hidden = true;
    renderDraw();
    renderTopbar();
  }

  function cancelDrawing() {
    if (!ui.drawing) return;
    if (ui.drawing === 'area') ui.areaTemp = [];
    setDrawing(null);
    toast('已取消');
  }

  // ------------------------------------------------------------------ hand drawing
  function addHandWaypoint(ll) {
    const alt = clampNum($('handAlt').value, 5, 1500, 80);
    const gimbal = clampNum($('handGimbal').value, -90, 30, -90);
    const wp = K.normalizeWaypoint({
      lat: ll.lat, lng: ll.lng, alt, speed: 0,
      headingMode: 'followWayline', headingAngle: 0, stop: true,
      gimbalPitch: gimbal,
      actions: [{ func: 'takePhoto', suffix: 'P' + (current.waypoints.length + 1) }],
      role: 'hand',
    });
    current.waypoints.push(wp);
    current.type = 'waypoint';
    if (current.params) current.params = null;
    ui.selectedWp = current.waypoints.length - 1;
    currentUpdated();
    renderTopbar(); renderMap(); renderStats(); renderWpPanel(); renderMetaBoxes();
  }

  function selectWaypoint(i) {
    ui.selectedWp = i;
    renderRouteOnMap();
    renderWpPanel();
  }

  // ------------------------------------------------------------------ survey
  function readSurveyParams() {
    const prev = current.params && current.params.kind === 'survey' ? current.params : {};
    const polygon = prev.polygon && prev.polygon.length >= 3 ? prev.polygon : (current.area && current.area.length >= 3 ? current.area : []);
    const angleRaw = $('svAngle').value.trim();
    return {
      kind: 'survey',
      polygon,
      altitude: clampNum($('svAlt').value, 5, 1500, 100),
      forwardOverlap: clampNum($('svFwd').value, 10, 95, 80),
      sideOverlap: clampNum($('svSide').value, 10, 95, 70),
      speed: clampNum($('svSpeed').value, 1, 15, 5),
      angleDeg: angleRaw === '' ? null : ((clampNum(angleRaw, 0, 360, 0)) % 360 + 360) % 360,
      obliqueMode: $('svOblique').value,
      tiltDeg: clampNum($('svTilt').value, 15, 80, 45),
      orientMode: $('svOrient').value === 'gimbal' ? 'gimbal' : 'aircraft',
      crossAngle: clampNum($('svCrossAngle').value, 30, 90, 90),
      crossShots: ['sides', 'sidesNadir', 'single'].includes($('svCrossShots').value) ? $('svCrossShots').value : 'sidesNadir',
      margin: $('svMarginAuto').checked ? null : clampNum($('svMargin').value, 0, 500, 0),
      boundary: {
        enabled: $('svBoundary').checked,
        dist: clampNum($('svBdist').value, 1, 500, 30),
        pitch: clampNum($('svBPitch').value, -90, 0, -45),
        overlap: clampNum($('svBov').value, 10, 90, 60),
        altitude: null,
      },
    };
  }

  function generateSurvey(silent, fit) {
    try {
      const params = readSurveyParams();
      if (!params.polygon || params.polygon.length < 3) {
        ui.surveyError = '请先在测区内绘制至少 3 个顶点的多边形边界';
        renderMetaBoxes();
        if (!silent) toast(ui.surveyError, true);
        return false;
      }
      const res = K.buildSurvey(params, current.settings);
      ui.surveyError = '';
      current.type = 'survey';
      current.params = params;
      current.area = res.area;
      current.poi = null;
      current.waypoints = res.waypoints.map(K.normalizeWaypoint);
      current.meta = res.meta;
      current.warnings = res.warnings;
      ui.selectedWp = -1;
      currentUpdated();
      if (fit) fitNext = true;
      renderAll();
      if (!silent) toast('已生成航测航线：' + res.waypoints.length + ' 个航点，预计 ' + res.meta.totalPhotos + ' 张照片');
      return true;
    } catch (err) {
      ui.surveyError = err.message;
      renderMetaBoxes();
      if (!silent) toast(err.message, true);
      return false;
    }
  }

  function scheduleSurveyGen() {
    clearTimeout(surveyTimer);
    surveyTimer = setTimeout(() => {
      const hasPoly = readSurveyParams().polygon.length >= 3;
      if (!hasPoly) {
        renderSurveyDerived(); renderCameraInfo(); renderMetaBoxes();
        return;
      }
      ui.surveyError = '';
      const ok = generateSurvey(true, false);
      if (ok) {
        toast('已按当前参数重新生成：测区外扩 ' + (current.meta.margin || 0) + ' m · ' + current.waypoints.length + ' 个航点');
      } else if (ui.surveyError) {
        toast('未更新：' + ui.surveyError, true);
      }
    }, 380);
  }

  function finishArea() {
    if (ui.drawing !== 'area') return;
    if (ui.areaTemp.length < 3) { toast('至少需要 3 个顶点才能构成测区', true); return; }
    const poly = ui.areaTemp.slice();
    ui.areaTemp = [];
    setDrawing(null);
    const form = readSurveyParams();
    form.polygon = poly;
    current.params = form;
    current.area = poly;
    if (current.type === 'orbit') { /* keep type until generated */ }
    renderSurveyDerived();
    renderOverlays();
    generateSurvey(false, true);
  }

  function syncGsdFromAlt() {
    const cam = K.getCamera(current.settings);
    const alt = clampNum($('svAlt').value, 5, 1500, 100);
    $('svGsd').value = K.gsdCm(alt, cam).toFixed(2);
  }

  function syncAltFromGsd() {
    const cam = K.getCamera(current.settings);
    const gsd = clampNum($('svGsd').value, 0.1, 50, 3);
    const alt = K.heightForGsd(gsd, cam);
    $('svAlt').value = Math.round(alt * 10) / 10;
  }

  function syncSurveyFormFromParams() {
    const p = current.params && current.params.kind === 'survey' ? current.params : null;
    if (!p) return;
    $('svOblique').value = p.obliqueMode || 'nadir';
    $('svFwd').value = p.forwardOverlap ?? 80;
    $('svSide').value = p.sideOverlap ?? 70;
    $('svAlt').value = p.altitude ?? 100;
    $('svSpeed').value = p.speed ?? 5;
    $('svAngle').value = p.angleDeg == null ? '' : p.angleDeg;
    $('svTilt').value = p.tiltDeg ?? 45;
    $('svOrient').value = p.orientMode === 'gimbal' ? 'gimbal' : 'aircraft';
    $('svCrossAngle').value = p.crossAngle ?? 90;
    $('svCrossShots').value = ['sides', 'sidesNadir', 'single'].includes(p.crossShots) ? p.crossShots : 'sidesNadir';
    $('svMarginAuto').checked = p.margin == null;
    $('svMargin').value = p.margin == null ? autoMarginValue() : p.margin;
    const b = p.boundary || {};
    $('svBoundary').checked = !!b.enabled;
    $('svBdist').value = b.dist ?? 30;
    $('svBPitch').value = b.pitch ?? -45;
    $('svBov').value = b.overlap ?? 60;
    syncGsdFromAlt();
    toggleBoundaryOpts();
    toggleObliqueOpts();
    syncSpacingFields();
    renderSurveyDerived();
  }

  function toggleObliqueOpts() {
    const mode = $('svOblique').value;
    $('svCrossRow').hidden = mode !== 'cross';
    const tiltOn = mode === 'swing' || mode === 'cross';
    $('svTilt').disabled = !tiltOn;
    $('svTiltLabel').style.opacity = tiltOn ? '1' : '0.45';
    $('svOrient').disabled = !tiltOn;
    $('svOrientLabel').style.opacity = tiltOn ? '1' : '0.45';
    refreshMarginInput();
  }

  // Auto margin = half footprint for oblique modes, 0 for nadir (mirrors planner.buildSurvey)
  function autoMarginValue() {
    const mode = $('svOblique').value;
    if (mode === 'nadir') return 0;
    const cam = K.getCamera(current.settings);
    const alt = clampNum($('svAlt').value, 5, 1500, 100);
    const fp = K.footprint(alt, cam);
    return Math.round((Math.max(fp.across, fp.along) / 2) * 10) / 10;
  }

  function refreshMarginInput() {
    const auto = $('svMarginAuto').checked;
    const el = $('svMargin');
    el.classList.toggle('auto-calc', auto);
    if (auto) el.value = String(autoMarginValue());
  }

  // 拍照间距 / 航带间距 与 航向/旁向重叠率 双向换算：间距 = 像幅 × (1 − 重叠率)
  function syncSpacingFields() {
    const cam = K.getCamera(current.settings);
    const alt = clampNum($('svAlt').value, 5, 1500, 100);
    const fp = K.footprint(alt, cam);
    const fwd = clampNum($('svFwd').value, 10, 95, 80);
    const side = clampNum($('svSide').value, 10, 95, 70);
    $('svPhotoSpacing').value = (fp.along * (1 - fwd / 100)).toFixed(2);
    $('svLineSpacing').value = (fp.across * (1 - side / 100)).toFixed(2);
  }

  function toggleBoundaryOpts() {
    $('svBoundaryOpts').style.opacity = $('svBoundary').checked ? '1' : '0.45';
  }

  function renderSurveyDerived() {
    const ai = $('areaInfo');
    const poly = (current.params && current.params.kind === 'survey' && current.params.polygon && current.params.polygon.length >= 3)
      ? current.params.polygon
      : (ui.areaTemp.length >= 3 ? ui.areaTemp : null);
    if (poly) {
      let sLat = 0, sLng = 0;
      poly.forEach((p) => { sLat += p.lat; sLng += p.lng; });
      const pr = K.makeProjection({ lat: sLat / poly.length, lng: sLng / poly.length });
      const xy = poly.map((p) => pr.toXY(p));
      const area = K.polygonArea(xy);
      ai.textContent = '测区：' + poly.length + ' 个顶点 · 面积约 ' + (area >= 10000 ? (area / 10000).toFixed(2) + ' 公顷' : Math.round(area) + ' ㎡') + ' · 周长约 ' + Math.round(K.polygonPerimeter(xy)) + ' m';
    } else {
      ai.textContent = '未绘制测区。点击“绘制测区”后在地图上逐点点击，双击或按 Enter 完成。';
    }
  }

  // ------------------------------------------------------------------ orbit
  function readOrbitParams() {
    const lat = parseFloat($('orbLat').value), lng = parseFloat($('orbLng').value);
    const center = isFinite(lat) && isFinite(lng) ? { lat, lng } : (current.poi ? { lat: current.poi.lat, lng: current.poi.lng } : null);
    const countRaw = $('orbCount').value.trim();
    return {
      kind: 'orbit',
      center,
      radius: clampNum($('orbRadius').value, 2, 5000, 50),
      altitude: clampNum($('orbAlt').value, 5, 1500, 80),
      poiHeight: numOr($('orbPoiH').value, 0),
      speed: clampNum($('orbSpeed').value, 1, 15, 5),
      startAngle: numOr($('orbStart').value, 0),
      endAngle: numOr($('orbEnd').value, 360),
      count: countRaw === '' ? 0 : clampNum(countRaw, 2, 360, 0),
      gimbalAuto: $('orbAutoPitch').checked,
      gimbalPitch: clampNum($('orbPitch').value, -90, 30, -30),
    };
  }

  function generateOrbit(silent, fit) {
    try {
      const params = readOrbitParams();
      if (!params.center) throw new Error('请先在地图上点选兴趣点或输入中心经纬度');
      const res = K.buildOrbit(params, current.settings);
      ui.orbitError = '';
      current.type = 'orbit';
      current.params = params;
      current.poi = res.poi;
      current.area = null;
      current.waypoints = res.waypoints.map(K.normalizeWaypoint);
      current.meta = res.meta;
      current.warnings = res.warnings;
      ui.selectedWp = -1;
      currentUpdated();
      if (fit) fitNext = true;
      renderAll();
      if (!silent) toast('已生成环绕航线：' + res.waypoints.length + ' 个航点');
      return true;
    } catch (err) {
      ui.orbitError = err.message;
      renderMetaBoxes();
      if (!silent) toast(err.message, true);
      return false;
    }
  }

  function scheduleOrbitGen() {
    clearTimeout(orbitTimer);
    orbitTimer = setTimeout(() => {
      if (current.type === 'orbit' && current.params && current.params.kind === 'orbit') generateOrbit(true, false);
      else renderMetaBoxes();
    }, 380);
  }

  function pickPoi(ll) {
    $('orbLat').value = ll.lat.toFixed(6);
    $('orbLng').value = ll.lng.toFixed(6);
    const radius = clampNum($('orbRadius').value, 2, 5000, 50);
    current.poi = { lat: ll.lat, lng: ll.lng, radius };
    setDrawing(null);
    renderOverlays();
    if (current.type === 'orbit') scheduleOrbitGen();
    toast('已选择兴趣点，调整参数后点击“生成环绕航线”');
  }

  function syncOrbitFormFromParams() {
    const p = current.params && current.params.kind === 'orbit' ? current.params : null;
    if (!p) return;
    const c = p.center || (current.poi ? { lat: current.poi.lat, lng: current.poi.lng } : null);
    $('orbLat').value = c ? c.lat.toFixed(6) : '';
    $('orbLng').value = c ? c.lng.toFixed(6) : '';
    $('orbRadius').value = p.radius ?? 50;
    $('orbAlt').value = p.altitude ?? 80;
    $('orbPoiH').value = p.poiHeight ?? 0;
    $('orbSpeed').value = p.speed ?? 5;
    $('orbStart').value = p.startAngle ?? 0;
    $('orbEnd').value = p.endAngle ?? 360;
    $('orbCount').value = p.count > 0 ? p.count : '';
    $('orbAutoPitch').checked = p.gimbalAuto !== false;
    $('orbPitch').value = p.gimbalPitch ?? -30;
    toggleOrbitPitchRow();
  }

  function toggleOrbitPitchRow() {
    $('orbManualPitchRow').hidden = $('orbAutoPitch').checked;
  }

  // ------------------------------------------------------------------ camera / settings UI
  function renderCameraInfo() {
    const cam = K.getCamera(current.settings);
    const alt = clampNum($('svAlt').value, 1, 1500, 100);
    const fp = K.footprint(alt, cam);
    $('svCamInfo').innerHTML = `<b>${esc(cam.short || cam.name)}</b> · ${cam.sensorW}×${cam.sensorH} mm · f=${cam.focal} mm<br>${cam.imgW}×${cam.imgH}px · 像幅 ${fp.across.toFixed(1)}×${fp.along.toFixed(1)} m<br>GSD ${K.gsdCm(alt, cam).toFixed(2)} cm/px @ ${alt} m`;
    const preset = K.getPreset(current.settings.cameraId);
    $('gsCamNote').textContent = preset.note || '';
    const isCustom = current.settings.cameraId === 'custom';
    $('gsCamCustom').hidden = !isCustom;
    refreshMarginInput();
    syncSpacingFields();
  }

  function syncSettingsUI() {
    const s = current.settings;
    $('gsCamera').value = s.cameraId;
    $('gsAutoSpeed').value = s.autoFlightSpeed;
    $('gsSecHeight').value = s.takeOffSecurityHeight;
    $('gsTransSpeed').value = s.globalTransitionalSpeed;
    $('gsFinish').value = s.finishAction;
    $('gsLost').value = s.executeRCLostAction;
    $('gsEndurance').value = s.enduranceMin;
    $('gsReserve').value = s.batteryReserve;
    $('gsDroneEnum').value = s.droneEnum;
    $('gsDroneSub').value = s.droneSub;
    $('gsPayloadEnum').value = s.payloadEnum;
    $('gsPayloadSub').value = s.payloadSub ?? 0;
    $('gsLensIndex').value = s.payloadLensIndex;
    const c = s.customCamera || {};
    $('gsSensorW').value = c.sensorW ?? '';
    $('gsSensorH').value = c.sensorH ?? '';
    $('gsFocal').value = c.focal ?? '';
    $('gsImgW').value = c.imgW ?? '';
    $('gsImgH').value = c.imgH ?? '';
    $('gsPhotoMB').value = c.photoMB ?? '';
    $('gsTakeoffInfo').textContent = s.takeoff ? s.takeoff.lat.toFixed(6) + ', ' + s.takeoff.lng.toFixed(6) : '未设置';
    renderCameraInfo();
  }

  // ------------------------------------------------------------------ render: topbar / route list
  function renderTopbar() {
    $('routeName').value = current.name || '';
    const b = $('routeTypeBadge');
    b.textContent = TYPE_LABEL[current.type] || '航线';
    b.className = 'badge ' + current.type;
  }

  function renderRouteList() {
    $('routeCount').textContent = savedRoutes.length ? '(' + savedRoutes.length + ')' : '';
    if (!savedRoutes.length) {
      $('routeList').innerHTML = '<div class="muted small">暂无保存的航线，点击顶部“保存航线”保存当前航线。</div>';
      return;
    }
    $('routeList').innerHTML = savedRoutes.map((r) => {
      const n = Array.isArray(r.waypoints) ? r.waypoints.length : 0;
      return `<div class="route-item ${r.id === current.id ? 'active' : ''}" data-id="${esc(r.id)}">
        <div class="ri-main">
          <div class="ri-name">${esc(r.name)}</div>
          <div class="ri-sub">${TYPE_LABEL[r.type] || '航线'} · ${n} 航点 · ${fmtTime(r.updatedAt)}</div>
        </div>
        <button class="ri-del" data-act="del" title="删除">×</button>
      </div>`;
    }).join('');
  }

  // 无 Node 后端时（GitHub Pages / 静态托管 / file:// / ?demo）使用 localStorage 保存航线
  const IS_DEMO = location.protocol === 'file:' || /\.github\.io$/i.test(location.hostname) || new URLSearchParams(location.search).has('demo');
  const LOCAL_ROUTES_KEY = 'wayline.saved.routes';

  function loadLocalRoutes() {
    try {
      const arr = JSON.parse(localStorage.getItem(LOCAL_ROUTES_KEY) || '[]');
      return Array.isArray(arr) ? arr : [];
    } catch (e) { return []; }
  }

  function saveLocalRoutes(arr) {
    try { localStorage.setItem(LOCAL_ROUTES_KEY, JSON.stringify(arr)); } catch (e) { /* ignore */ }
  }

  async function refreshRoutes() {
    if (IS_DEMO) {
      savedRoutes = loadLocalRoutes().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      renderRouteList();
      return;
    }
    try {
      const res = await fetch('/api/routes');
      const data = await res.json();
      savedRoutes = Array.isArray(data.routes) ? data.routes : [];
    } catch (e) { savedRoutes = []; }
    renderRouteList();
  }

  async function saveRoute() {
    try {
      current.name = $('routeName').value.trim() || '未命名航线';
      if (IS_DEMO) {
        const now = Date.now();
        if (!current.id) current.id = 'local_' + now.toString(36) + '_' + Math.random().toString(36).slice(2, 6);
        current.createdAt = current.createdAt || now;
        current.updatedAt = now;
        const arr = loadLocalRoutes();
        const idx = arr.findIndex((r) => r.id === current.id);
        if (idx >= 0) arr[idx] = JSON.parse(JSON.stringify(current)); else arr.push(JSON.parse(JSON.stringify(current)));
        saveLocalRoutes(arr);
        savedRoutes = arr.slice().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
        renderRouteList();
        renderTopbar();
        toast('已保存到浏览器本地：' + current.name + '（演示模式，无服务器后端）');
        return;
      }
      const res = await fetch('/api/routes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(current) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '保存失败');
      current = K.normalizeRoute(data.route);
      await refreshRoutes();
      renderTopbar();
      toast('已保存：' + current.name);
    } catch (e) {
      toast('保存失败：' + e.message, true);
    }
  }

  async function deleteSaved(id) {
    const r = savedRoutes.find((x) => x.id === id);
    if (!r) return;
    if (!confirm('确定删除已保存的航线“' + r.name + '”？')) return;
    if (IS_DEMO) {
      saveLocalRoutes(loadLocalRoutes().filter((x) => x.id !== id));
      await refreshRoutes();
      toast('已删除：' + r.name);
      return;
    }
    try {
      const res = await fetch('/api/routes/' + encodeURIComponent(id), { method: 'DELETE' });
      if (!res.ok) throw new Error('删除失败');
      await refreshRoutes();
      toast('已删除：' + r.name);
    } catch (e) { toast(e.message, true); }
  }

  // ------------------------------------------------------------------ render: map layers
  function renderRouteOnMap() {
    layers.route.clearLayers();
    const wps = current.waypoints || [];
    if (!wps.length) return;

    // polylines grouped by consecutive role
    let run = [], role = null, prev = null;
    const drawRun = (pts, r) => {
      if (pts.length < 2) return;
      L.polyline(pts, { color: ROLE_COLORS[r] || '#38bdf8', weight: 3, opacity: 0.92, interactive: false }).addTo(layers.route);
    };
    for (let i = 0; i < wps.length; i++) {
      const wp = wps[i];
      const r = wp.role || 'hand';
      const ll = [wp.lat, wp.lng];
      if (role === null) role = r;
      if (r !== role) {
        if (run.length >= 2) drawRun(run, role);
        run = prev ? [prev] : [];
        role = r;
      }
      run.push(ll);
      prev = ll;
    }
    if (run.length >= 2) drawRun(run, role);

    const editable = current.type === 'waypoint' && wps.length <= 400;
    if (editable) {
      wps.forEach((wp, i) => {
        const sel = i === ui.selectedWp;
        const m = L.marker([wp.lat, wp.lng], {
          draggable: true,
          icon: L.divIcon({
            className: 'wp-div',
            html: `<div class="wp-dot ${wp.role || 'hand'} ${sel ? 'sel' : ''}"><span>${i + 1}</span></div>`,
            iconSize: [26, 26], iconAnchor: [13, 13],
          }),
          zIndexOffset: sel ? 1000 : 0,
        });
        m.on('click', (e) => { L.DomEvent.stopPropagation(e); selectWaypoint(i); });
        m.on('dragend', (e) => {
          const p = e.target.getLatLng();
          current.waypoints[i].lat = +p.lat.toFixed(7);
          current.waypoints[i].lng = +p.lng.toFixed(7);
          currentUpdated();
          renderRouteOnMap(); renderOverlays(); renderStats(); renderWpEditor();
        });
        m.addTo(layers.route);
      });
    } else {
      wps.forEach((wp, i) => {
        const sel = i === ui.selectedWp;
        const c = L.circleMarker([wp.lat, wp.lng], {
          renderer: canvasRenderer,
          radius: sel ? 7.5 : 4.5,
          color: sel ? '#ffffff' : '#0a1120',
          weight: sel ? 2.5 : 1,
          fillColor: ROLE_COLORS[wp.role] || '#38bdf8',
          fillOpacity: 1,
        });
        c.on('click', (e) => { L.DomEvent.stopPropagation(e); selectWaypoint(i); });
        c.addTo(layers.route);
      });
    }
  }

  function renderOverlays() {
    layers.overlay.clearLayers();
    if (current.area && current.area.length >= 3) {
      L.polygon(current.area.map((p) => [p.lat, p.lng]), {
        color: '#38bdf8', weight: 2, dashArray: '6 6', fillColor: '#38bdf8', fillOpacity: 0.07, interactive: false,
      }).addTo(layers.overlay);
    }
    if (current.poi) {
      L.circle([current.poi.lat, current.poi.lng], {
        radius: Math.max(1, current.poi.radius || 10), color: '#a78bfa', weight: 2, dashArray: '5 5', fillColor: '#a78bfa', fillOpacity: 0.08, interactive: false,
      }).addTo(layers.overlay);
      L.marker([current.poi.lat, current.poi.lng], {
        icon: L.divIcon({ className: 'wp-div', html: '<div class="poi-pin"><span>P</span></div>', iconSize: [26, 26], iconAnchor: [13, 26] }),
        interactive: false, zIndexOffset: 500,
      }).addTo(layers.overlay);
    }
    if (current.settings.takeoff) {
      L.marker([current.settings.takeoff.lat, current.settings.takeoff.lng], {
        icon: L.divIcon({ className: 'wp-div', html: '<div class="takeoff-pin">起</div>', iconSize: [26, 26], iconAnchor: [13, 13] }),
        interactive: false, zIndexOffset: 600,
      }).addTo(layers.overlay);
    }
  }

  function renderDraw() {
    layers.draw.clearLayers();
    if (ui.drawing === 'area' && ui.areaTemp.length) {
      const pts = ui.areaTemp.map((p) => [p.lat, p.lng]);
      if (pts.length >= 3) {
        L.polygon(pts, { color: '#38bdf8', weight: 2, dashArray: '4 6', fillColor: '#38bdf8', fillOpacity: 0.06, interactive: false }).addTo(layers.draw);
      } else {
        L.polyline(pts, { color: '#38bdf8', weight: 2.5, dashArray: '4 6', interactive: false }).addTo(layers.draw);
      }
      ui.areaTemp.forEach((p) => {
        L.circleMarker([p.lat, p.lng], { renderer: canvasRenderer, radius: 5, color: '#ffffff', weight: 2, fillColor: '#38bdf8', fillOpacity: 1, interactive: false }).addTo(layers.draw);
      });
    }
  }

  function renderMap() {
    renderRouteOnMap();
    renderOverlays();
    renderDraw();
    if (fitNext) { fitNext = false; fitToRoute(); }
  }

  function fitToRoute() {
    const pts = [];
    (current.waypoints || []).forEach((w) => pts.push([w.lat, w.lng]));
    if (current.area) current.area.forEach((p) => pts.push([p.lat, p.lng]));
    if (current.poi) {
      pts.push([current.poi.lat, current.poi.lng]);
      const d = K.destination({ lat: current.poi.lat, lng: current.poi.lng }, current.poi.radius || 10, 90);
      pts.push([d.lat, d.lng]);
    }
    if (current.settings.takeoff) pts.push([current.settings.takeoff.lat, current.settings.takeoff.lng]);
    if (!pts.length) return;
    const b = L.latLngBounds(pts);
    if (b.isValid()) map.fitBounds(b.pad(0.18), { maxZoom: 18 });
  }

  // ------------------------------------------------------------------ render: stats & meta
  const kpi = (k, v, s) => `<div class="kpi"><div class="k">${k}</div><div class="v">${v}</div>${s ? `<div class="s">${s}</div>` : ''}</div>`;

  function renderStats() {
    const st = K.computeStats(current);
    if (!st.waypointCount) {
      $('kpis').innerHTML = '<div class="kpi" style="grid-column:1/3"><div class="k">暂无航线</div><div class="s" style="margin-top:4px">在地图上绘制航点，或使用“区域航测”“环绕航线”自动生成。</div></div>';
    } else {
      $('kpis').innerHTML = [
        kpi('航点数', st.waypointCount, st.photoWaypoints ? st.photoWaypoints + ' 个拍照点' : ''),
        kpi('航程', (st.distanceM / 1000).toFixed(2) + ' km', st.distanceM.toLocaleString() + ' m'),
        kpi('预计用时', K.formatDuration(st.totalSec), '航线 ' + K.formatDuration(st.routeTimeSec) + ' + 起降返航 ' + K.formatDuration(st.overheadSec)),
        kpi('耗电估算', st.batteryPct + '%', '续航 ' + st.enduranceMin + ' 分钟 · 预留 ' + st.reserve + '% · 建议 ' + st.batteries + ' 块电池'),
        kpi('照片', st.images + ' 张', st.triggers + ' 次拍照触发'),
        kpi('预计存储', fmtMB(st.storageMB), '按单张约 ' + K.getCamera(current.settings).photoMB + ' MB 估算'),
      ].join('');
    }
    const meta = current.meta;
    let basis = '';
    if (meta && meta.kind === 'survey') {
      basis = `GSD ${meta.gsd} cm/px · 像幅 ${meta.footprint.across}×${meta.footprint.along} m · 航带间距 ${meta.lineSpacing} m · 拍照间距 ${meta.photoSpacing} m · ${meta.lineCount} 条航带（方向 ${meta.gridAngles && meta.gridAngles.length > 1 ? meta.gridAngles.join('° / ') + '°' : meta.angleDeg + '°'}）` + (meta.margin ? ` · 外扩 ${meta.margin} m` : '') + ` · ${meta.cameraName}`;
    } else if (meta && meta.kind === 'orbit') {
      basis = `半径 ${meta.radius} m · 环线长 ${meta.arcLength} m · 相邻间距 ${meta.spacing} m · ${meta.fullCircle ? '整圈' : '弧段'} ${meta.startAngle}°→${meta.endAngle}° · 云台 ${meta.gimbalPitch}° · ${meta.cameraName}`;
    }
    $('statBasis').textContent = basis;
    const warns = (current.warnings || []).concat(K.djiFlyWarnings(current));
    $('statWarnings').innerHTML = warns.map((w) => `<div class="wi">${esc(w)}</div>`).join('');
  }

  function renderMetaBoxes() {
    const meta = current.meta;
    let svHtml = '';
    if (meta && meta.kind === 'survey') {
      const items = [
        ['地面分辨率 GSD', meta.gsd + ' cm/px'],
        ['地面像幅', meta.footprint.across + ' × ' + meta.footprint.along + ' m'],
        ['航带间距', meta.lineSpacing + ' m'],
        ['拍照间距', meta.photoSpacing + ' m'],
        ['航带数', meta.lineCount + ' 条' + (meta.gridLineCounts && meta.gridLineCounts.length > 1 ? '（' + meta.gridLineCounts.join(' + ') + '）' : '')],
        ['航线方向', (meta.gridAngles && meta.gridAngles.length > 1 ? meta.gridAngles.join('° / ') + '°' : meta.angleDeg + '°')],
        ['拍照点 / 照片', meta.triggers + ' / ' + meta.totalPhotos + ' 张'],
        ['测区面积', meta.areaM2 + ' ㎡'],
      ];
      if (meta.tiltDeg != null) items.push(['云台倾斜俯仰', '-' + meta.tiltDeg + '°']);
      if (meta.orientMode) items.push(['倾斜朝向方式', meta.orientMode === 'aircraft' ? '机头转向（固定航向）' : '云台偏航旋转']);
      if (meta.obliqueMode === 'cross') items.push(['交叉角 / 每点张数', meta.crossAngle + '° / ' + (meta.crossShots === 'single' ? '每航点 1 张' : meta.crossShots === 'sides' ? '2 张' : '3 张')]);
      if (meta.margin) items.push(['测区外扩', meta.margin + ' m']);
      if (meta.boundaryStations) items.push(['边界立面补充点', meta.boundaryStations + ' 个']);
      svHtml = items.map(([k, v]) => `<div class="mi"><div class="k">${k}</div><div class="v">${v}</div></div>`).join('');
    }
    $('svMeta').innerHTML = svHtml;
    const svWarns = [];
    if (ui.surveyError) svWarns.push(ui.surveyError);
    const djiWarns = K.djiFlyWarnings(current);
    if (current.type === 'survey') (current.warnings || []).forEach((w) => svWarns.push(w));
    if (current.type === 'survey') djiWarns.forEach((w) => svWarns.push(w));
    $('svWarnings').innerHTML = svWarns.map((w) => `<div class="wi">${esc(w)}</div>`).join('');

    let orbHtml = '';
    if (meta && meta.kind === 'orbit') {
      const items = [
        ['环绕半径', meta.radius + ' m'],
        ['航高 / 兴趣点高', meta.altitude + ' / ' + meta.poiHeight + ' m'],
        ['环线长度', meta.arcLength + ' m'],
        ['航点数量', meta.count + ' 个'],
        ['相邻间距', meta.spacing + ' m'],
        ['云台俯仰', meta.gimbalPitch + '°'],
        ['角度范围', meta.startAngle + '° → ' + meta.endAngle + '°' + (meta.fullCircle ? '（整圈）' : '')],
        ['拍照张数', meta.totalPhotos + ' 张'],
      ];
      orbHtml = items.map(([k, v]) => `<div class="mi"><div class="k">${k}</div><div class="v">${v}</div></div>`).join('');
    }
    $('orbMeta').innerHTML = orbHtml;
    const orbWarns = [];
    if (ui.orbitError) orbWarns.push(ui.orbitError);
    if (current.type === 'orbit') (current.warnings || []).forEach((w) => orbWarns.push(w));
    if (current.type === 'orbit') djiWarns.forEach((w) => orbWarns.push(w));
    $('orbWarnings').innerHTML = orbWarns.map((w) => `<div class="wi">${esc(w)}</div>`).join('');
    $('svEditRow').hidden = !(current.type === 'survey' && current.waypoints.length > 0);
  }

  // ------------------------------------------------------------------ render: waypoint panel
  function renderWpPanel() {
    renderWpList();
    renderWpEditor();
  }

  function renderWpList() {
    const wps = current.waypoints || [];
    $('wpCountLabel').textContent = wps.length ? '共 ' + wps.length + ' 个' : '';
    $('btnToHand').hidden = !(current.type !== 'waypoint' && wps.length > 0);
    const limit = 400;
    const rows = [];
    for (let i = 0; i < Math.min(wps.length, limit); i++) {
      const wp = wps[i];
      const role = wp.role || 'hand';
      const hasPhoto = (wp.actions || []).some((a) => a.func === 'takePhoto');
      rows.push(`<div class="wp-row ${i === ui.selectedWp ? 'sel' : ''}" data-i="${i}">
        <span class="dot" style="background:${ROLE_COLORS[role] || '#38bdf8'}"></span>
        <span class="idx">#${i + 1}</span>
        <span class="main">${wp.alt} m · ${wp.speed || current.settings.autoFlightSpeed || 5} m/s · 云台 ${wp.gimbalPitch == null ? '—' : wp.gimbalPitch + '°'}</span>
        <span class="acts">${hasPhoto ? '拍照' : ''}</span>
      </div>`);
    }
    if (wps.length > limit) rows.push(`<div class="muted small" style="padding:4px 6px">… 其余 ${wps.length - limit} 个航点未列出</div>`);
    if (!wps.length) rows.push('<div class="muted small" style="padding:4px 2px">暂无航点</div>');
    $('wpList').innerHTML = rows.join('');
    const selRow = $('wpList').querySelector('.wp-row.sel');
    if (selRow) selRow.scrollIntoView({ block: 'nearest' });
  }

  function renderWpEditor() {
    const el = $('wpEditor');
    const i = ui.selectedWp;
    const wp = i >= 0 ? current.waypoints[i] : null;
    if (!wp) { el.hidden = true; el.innerHTML = ''; return; }
    el.hidden = false;
    const editable = current.type === 'waypoint';
    const dis = editable ? '' : 'disabled';
    const acts = (wp.actions || []).map((a, k) =>
      `<span class="act-chip">${esc(K.actionsText({ actions: [a] }))}${editable ? `<button data-act="delAction" data-idx="${k}" title="删除动作">×</button>` : ''}</span>`
    ).join('') || '<span class="muted small">无动作</span>';
    el.innerHTML = `
      <div class="ed-head">
        <span>航点 #${i + 1} <span class="muted small">${ROLE_LABEL[wp.role] || '手绘'}</span></span>
        <span>
          <button class="btn tiny ghost" data-act="focus">定位</button>
          ${editable ? '<button class="btn tiny danger-ghost" data-act="del">删除航点</button>' : ''}
        </span>
      </div>
      <div class="grid2">
        <label>高度 (m)<input data-field="alt" type="number" min="1" max="1500" step="1" value="${wp.alt}" ${dis}></label>
        <label>速度 (m/s, 0=全局)<input data-field="speed" type="number" min="0" max="15" step="0.5" value="${wp.speed || 0}" ${dis}></label>
        <label>云台俯仰 (°)<input data-field="gimbalPitch" type="number" min="-90" max="30" step="1" value="${wp.gimbalPitch == null ? '' : wp.gimbalPitch}" placeholder="不改变" ${dis}></label>
        <label>到点停留<select data-field="stop" ${dis}>
          <option value="1" ${wp.stop !== false ? 'selected' : ''}>是（到点停 / 转向）</option>
          <option value="0" ${wp.stop === false ? 'selected' : ''}>否（连续通过）</option>
        </select></label>
        <label>航向模式<select data-field="headingMode" ${dis}>
          <option value="followWayline" ${wp.headingMode !== 'fixed' ? 'selected' : ''}>跟随航线方向</option>
          <option value="fixed" ${wp.headingMode === 'fixed' ? 'selected' : ''}>固定航向角</option>
        </select></label>
        <label>固定航向 (° 0=北 顺时针)<input data-field="headingAngle" type="number" step="1" value="${wp.headingAngle || 0}" ${dis}></label>
      </div>
      <div class="muted small" style="margin-bottom:4px">到达该航点后依次执行的动作${editable ? '' : '（转为手绘航点后可修改）'}</div>
      <div class="act-list">${acts}</div>
      ${editable ? `<div class="act-add">
        <select id="wpActType">
          <option value="takePhoto">拍照</option>
          <option value="hover">悬停</option>
          <option value="startRecord">开始录像</option>
          <option value="stopRecord">停止录像</option>
        </select>
        <input id="wpActTime" type="number" min="0.5" step="0.5" placeholder="秒">
        <button class="btn tiny primary" data-act="addAction">＋ 动作</button>
      </div>` : ''}
      <div class="muted small" style="margin-top:6px">坐标：${wp.lat.toFixed(7)}, ${wp.lng.toFixed(7)}</div>`;
  }

  // ------------------------------------------------------------------ render: all
  function renderAll() {
    renderTopbar();
    renderMap();
    renderStats();
    renderWpPanel();
    renderMetaBoxes();
    renderSurveyDerived();
    renderCameraInfo();
    saveDraftSoon();
  }

  // ------------------------------------------------------------------ draft persistence
  function saveDraftSoon() {
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => {
      try { localStorage.setItem('wayline.draft', JSON.stringify(current)); } catch (e) { /* ignore */ }
    }, 400);
  }

  function currentUpdated() {
    current.updatedAt = Date.now();
    saveDraftSoon();
  }

  function loadDraft() {
    try {
      const raw = localStorage.getItem('wayline.draft');
      if (!raw) return null;
      const r = K.normalizeRoute(JSON.parse(raw));
      if (!r.waypoints.length && !r.area && !r.poi) return null;
      return r;
    } catch (e) { return null; }
  }

  // ------------------------------------------------------------------ tabs & route loading
  function setTab(tab, noRender) {
    ui.tab = tab;
    setDrawing(null);
    document.querySelectorAll('#modeTabs .tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    document.querySelectorAll('.tab-pane').forEach((p) => p.classList.toggle('active', p.id === 'tab-' + tab));
    if (tab === 'survey') {
      if (current.params && current.params.kind === 'survey') syncSurveyFormFromParams();
      renderSurveyDerived();
      renderCameraInfo();
    }
    if (tab === 'orbit') {
      if (current.params && current.params.kind === 'orbit') syncOrbitFormFromParams();
      else toggleOrbitPitchRow();
    }
    renderMetaBoxes();
    if (!noRender) renderMap();
  }

  function loadRoute(route) {
    setDrawing(null);
    ui.areaTemp = [];
    ui.selectedWp = -1;
    ui.surveyError = '';
    ui.orbitError = '';
    current = K.normalizeRoute(route);
    syncSettingsUI();
    const kind = current.params && current.params.kind;
    if (kind === 'survey') { syncSurveyFormFromParams(); ui.tab = current.type === 'survey' ? 'survey' : ui.tab; }
    else if (kind === 'orbit') { syncOrbitFormFromParams(); ui.tab = current.type === 'orbit' ? 'orbit' : ui.tab; }
    if (current.type === 'survey') ui.tab = 'survey';
    else if (current.type === 'orbit') ui.tab = 'orbit';
    else if (current.type === 'waypoint' && kind === null) ui.tab = 'hand';
    if (current.type !== 'survey' && ui.tab === 'survey' && kind !== 'survey') ui.tab = 'hand';
    if (current.type !== 'orbit' && ui.tab === 'orbit' && kind !== 'orbit') ui.tab = 'hand';
    setTab(ui.tab, true);
    fitNext = true;
    renderAll();
  }

  // ------------------------------------------------------------------ export / import
  function download(content, filename, mime) {
    const blob = new Blob([content], { type: mime });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
  }

  function doExport(kind) {
    $('exportMenu').hidden = true;
    if (kind === 'import') { $('fileImport').click(); return; }
    if (kind === 'merge') { $('fileMerge').click(); return; }
    const name = K.safeName($('routeName').value.trim() || current.name || 'wayline');
    try {
      if (kind === 'kmz') {
        const err = K.validate(current);
        if (err) throw new Error(err);
        const cam = K.getCamera(current.settings);
        if (cam.djiFly && current.waypoints.length > K.DJI_FLY.maxWaypoints) {
          const single = confirm('当前共 ' + current.waypoints.length + ' 个航点，超过 DJI Fly 单条 ' + K.DJI_FLY.maxWaypoints + ' 航点上限。\n\n点【确定】= 仍导出为单个 KMZ 文件（合并后可能被 DJI Fly 拒绝）\n点【取消】= 自动拆分为多条 KMZ 并打包下载');
          if (single) {
            const kmz = K.buildKmz(current);
            download(kmz.bytes, kmz.fileName, 'application/vnd.google-earth.kmz');
            toast('已导出单个 KMZ：' + kmz.fileName + '（注意：超过 DJI Fly 单条 ' + K.DJI_FLY.maxWaypoints + ' 航点上限，可能无法导入/执行）', true);
          } else {
            const parts = K.buildDjiFlyParts(current, K.DJI_FLY.maxWaypoints);
            const zipBytes = K.zipStore(parts.map((p) => ({ name: p.fileName, data: p.bytes })));
            download(zipBytes, name + '_DJIFly_' + parts.length + '条航线.zip', 'application/zip');
            toast('已拆分为 ' + parts.length + ' 条航线 KMZ（' + parts.map((p) => p.count + '点').join(' / ') + '）并打包下载');
          }
        } else {
          const kmz = K.buildKmz(current);
          download(kmz.bytes, kmz.fileName, 'application/vnd.google-earth.kmz');
          toast('已导出 DJI WPML 航线：' + kmz.fileName + (cam.djiFly ? '（Mavic 4 Pro / DJI Fly 机型，未写入 droneInfo/payloadInfo）' : ''));
        }
      } else if (kind === 'kml') {
        if (!current.waypoints.length) throw new Error('暂无航点可导出');
        download(K.toKml(current), name + '.kml', 'application/vnd.google-earth.kml+xml');
        toast('已导出 KML');
      } else if (kind === 'geojson') {
        if (!current.waypoints.length) throw new Error('暂无航点可导出');
        download(K.toGeoJson(current), name + '.geojson', 'application/geo+json');
        toast('已导出 GeoJSON');
      } else if (kind === 'csv') {
        if (!current.waypoints.length) throw new Error('暂无航点可导出');
        download(K.toCsv(current), name + '.csv', 'text/csv;charset=utf-8');
        toast('已导出 CSV');
      } else if (kind === 'json') {
        download(K.toProjectJson(current), name + '.json', 'application/json');
        toast('已导出项目 JSON');
      }
    } catch (e) { toast(e.message, true); }
  }

  async function handleImportFile(file) {
    try {
      const text = await file.text();
      const r = K.importJson(text);
      loadRoute(r);
      toast('已导入：' + r.name);
    } catch (e) {
      toast('导入失败：' + e.message, true);
    }
  }

  // ------------------------------------------------------------------ waypoint editing events
  function onWpEditorChange(e) {
    const wp = current.waypoints[ui.selectedWp];
    if (!wp) return;
    const f = e.target.dataset.field;
    if (!f) return;
    if (f === 'headingMode') wp.headingMode = e.target.value;
    else if (f === 'stop') wp.stop = e.target.value === '1';
    else if (f === 'alt') wp.alt = clampNum(e.target.value, 1, 1500, wp.alt);
    else if (f === 'speed') wp.speed = Math.max(0, Math.min(15, numOr(e.target.value, 0)));
    else if (f === 'gimbalPitch') wp.gimbalPitch = e.target.value === '' ? null : clampNum(e.target.value, -90, 30, -90);
    else if (f === 'headingAngle') wp.headingAngle = ((numOr(e.target.value, 0) % 360) + 360) % 360;
    currentUpdated();
    renderRouteOnMap();
    renderStats();
    renderWpList();
    renderCameraInfo();
  }

  function onWpEditorClick(e) {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    const i = ui.selectedWp;
    const wp = current.waypoints[i];
    if (!wp) return;
    if (act === 'focus') {
      map.panTo([wp.lat, wp.lng]);
      if (map.getZoom() < 15) map.setZoom(16);
    } else if (act === 'del') {
      current.waypoints.splice(i, 1);
      ui.selectedWp = -1;
      currentUpdated();
      renderAll();
      toast('已删除航点');
    } else if (act === 'delAction') {
      const idx = Number(btn.dataset.idx);
      wp.actions.splice(idx, 1);
      currentUpdated();
      renderWpEditor();
      renderWpList();
      renderStats();
    } else if (act === 'addAction') {
      const type = $('wpActType').value;
      let a;
      if (type === 'hover') {
        a = { func: 'hover', time: clampNum($('wpActTime').value, 0.5, 3600, 3) };
      } else if (type === 'takePhoto') {
        const n = (wp.actions || []).filter((x) => x.func === 'takePhoto').length + 1;
        a = { func: 'takePhoto', suffix: 'P' + (i + 1) + '_' + n };
      } else {
        a = { func: type };
      }
      wp.actions.push(a);
      currentUpdated();
      renderWpEditor();
      renderWpList();
      renderStats();
    }
  }

  function convertToHand() {
    if (!current.waypoints.length) return;
    if (current.type === 'waypoint') return;
    if (!confirm('转为手绘航点后，参数面板不再自动生成航线（航点可拖动 / 逐个编辑，仍可导出 KMZ）。继续？')) return;
    current.type = 'waypoint';
    current.params = null;
    ui.selectedWp = -1;
    currentUpdated();
    setTab('hand', true);
    renderAll();
    toast('已转为手绘航点，可在地图上拖动编辑');
  }

  // ------------------------------------------------------------------ events
  function bindEvents() {
    $('routeName').addEventListener('input', (e) => { current.name = e.target.value; currentUpdated(); });
    $('routeName').addEventListener('blur', () => { if (!current.name.trim()) { current.name = '未命名航线'; } renderTopbar(); });

    $('btnNew').addEventListener('click', () => {
      if (current.waypoints.length && !confirm('新建航线将清空当前编辑内容（已保存到服务器的航线不受影响），继续？')) return;
      current = newRoute(true);
      ui.selectedWp = -1; ui.surveyError = ''; ui.orbitError = ''; ui.areaTemp = [];
      setDrawing(null);
      syncSettingsUI();
      setTab('hand', true);
      renderAll();
      toast('已新建航线');
    });
    $('btnSave').addEventListener('click', saveRoute);
    $('btnExport').addEventListener('click', (e) => {
      L.DomEvent.stopPropagation(e);
      $('exportMenu').hidden = !$('exportMenu').hidden;
    });
    $('exportMenu').addEventListener('click', (e) => {
      const b = e.target.closest('[data-export]');
      if (b) doExport(b.dataset.export);
    });
    $('fileImport').addEventListener('change', (e) => {
      const f = e.target.files[0];
      e.target.value = '';
      if (f) handleImportFile(f);
    });
    $('fileMerge').addEventListener('change', async (e) => {
      const files = Array.from(e.target.files || []);
      e.target.value = '';
      if (files.length < 2) { toast('请至少选择 2 个 KMZ 文件', true); return; }
      try {
        const items = [];
        for (const f of files) items.push({ name: f.name, data: new Uint8Array(await f.arrayBuffer()) });
        const res = await K.mergeKmzBuffers(items);
        if (current.waypoints.length && !confirm('将用合并后的航线替换当前编辑内容（未保存草稿会被覆盖），继续？')) return;
        const base = files[0].name.replace(/\.kmz$/i, '');
        const merged = K.normalizeRoute({
          name: (base + '_合并').slice(0, 60),
          type: 'waypoint',
          settings: current.settings,
          waypoints: res.waypoints,
        });
        merged.warnings = ['由 ' + res.parts.length + ' 个 KMZ 合并而成：' + res.parts.map((p) => p.name + '（' + p.count + ' 点）').join(' → ')];
        const cam = K.getCamera(merged.settings);
        if (cam.djiFly && merged.waypoints.length > K.DJI_FLY.maxWaypoints) {
          merged.warnings.push('合并后共 ' + merged.waypoints.length + ' 个航点，超过 DJI Fly 单条 ' + K.DJI_FLY.maxWaypoints + ' 航点上限：导出 KMZ 时可选择仍导出为单个文件，或自动拆分打包');
        }
        loadRoute(merged);
        renderRouteList();
        toast('已合并 ' + res.parts.length + ' 个 KMZ：共 ' + merged.waypoints.length + ' 个航点（' + res.parts.map((p) => p.count).join(' + ') + '）');
      } catch (err) {
        toast('合并失败：' + err.message, true);
      }
    });

    $('modeTabs').addEventListener('click', (e) => {
      const b = e.target.closest('.tab');
      if (b) setTab(b.dataset.tab);
    });

    // hand tab
    $('btnDrawHand').addEventListener('click', () => { setDrawing(ui.drawing === 'hand' ? null : 'hand'); });
    $('btnReverse').addEventListener('click', () => {
      if (current.waypoints.length < 2) { toast('至少需要 2 个航点', true); return; }
      current.waypoints.reverse();
      current.waypoints.forEach((w, i) => {
        (w.actions || []).forEach((a) => { if (a.func === 'takePhoto') a.suffix = 'P' + (i + 1); });
      });
      ui.selectedWp = -1;
      currentUpdated();
      renderAll();
      toast('已反转航线顺序');
    });
    $('btnClearWps').addEventListener('click', () => {
      if (!current.waypoints.length) return;
      if (!confirm('确定清空当前航线的全部航点？')) return;
      current.waypoints = [];
      current.meta = null;
      current.warnings = [];
      if (current.type === 'survey' || current.type === 'orbit') { current.type = 'waypoint'; current.params = null; }
      ui.selectedWp = -1;
      currentUpdated();
      renderAll();
    });

    // survey tab
    $('btnDrawArea').addEventListener('click', () => {
      if (ui.drawing === 'area') finishArea();
      else { setTab('survey'); setDrawing('area'); }
    });
    $('btnClearArea').addEventListener('click', () => {
      ui.areaTemp = [];
      if (current.params && current.params.kind === 'survey') current.params.polygon = [];
      current.area = null;
      if (current.type === 'survey') {
        current.type = 'waypoint';
        current.waypoints = [];
        current.meta = null;
        current.warnings = [];
        current.params = null;
      }
      ui.surveyError = '';
      currentUpdated();
      renderAll();
      toast('已清除测区');
    });
    $('btnGenSurvey').addEventListener('click', () => generateSurvey(false, true));
    $('btnSurveyToHand').addEventListener('click', convertToHand);

    const surveyFields = ['svOblique', 'svFwd', 'svSide', 'svPhotoSpacing', 'svLineSpacing', 'svAlt', 'svGsd', 'svSpeed', 'svAngle', 'svBoundary', 'svBdist', 'svBPitch', 'svBov', 'svTilt', 'svOrient', 'svMargin', 'svMarginAuto', 'svCrossAngle', 'svCrossShots'];
    const onSurveyField = (e) => {
      if (e.target.id === 'svAlt') syncGsdFromAlt();
      if (e.target.id === 'svGsd') syncAltFromGsd();
      if (e.target.id === 'svBoundary') toggleBoundaryOpts();
      if (e.target.id === 'svOblique') toggleObliqueOpts();
      if (e.target.id === 'svMarginAuto') refreshMarginInput();
      if (e.target.id === 'svPhotoSpacing' || e.target.id === 'svLineSpacing') {
        // 直接输入间距：反算重叠率（限制在 10%~95% 对应范围内）
        const cam = K.getCamera(current.settings);
        const alt = clampNum($('svAlt').value, 5, 1500, 100);
        const fp = K.footprint(alt, cam);
        if (e.target.id === 'svPhotoSpacing') {
          const sp = clampNum(e.target.value, fp.along * 0.05, fp.along * 0.9, fp.along * 0.2);
          $('svFwd').value = String(Math.round((1 - sp / fp.along) * 10000) / 100);
        } else {
          const sp = clampNum(e.target.value, fp.across * 0.05, fp.across * 0.9, fp.across * 0.3);
          $('svSide').value = String(Math.round((1 - sp / fp.across) * 10000) / 100);
        }
      }
      if (e.target.id === 'svMargin') {
        // 直接输入数值即视为手动外扩：自动退出“自动”模式
        const cb = $('svMarginAuto');
        if (cb.checked) cb.checked = false;
        e.target.classList.remove('auto-calc');
        const raw = parseFloat(e.target.value);
        if (isFinite(raw) && (raw > 500 || raw < 0)) e.target.value = String(clampNum(raw, 0, 500, 0));
      }
      renderCameraInfo();
      renderSurveyDerived();
      scheduleSurveyGen();
    };
    surveyFields.forEach((id) => {
      $(id).addEventListener('input', onSurveyField);
      $(id).addEventListener('change', onSurveyField);
    });

    // orbit tab
    $('btnPickPoi').addEventListener('click', () => {
      if (ui.drawing === 'poi') cancelDrawing();
      else { setTab('orbit'); setDrawing('poi'); }
    });
    $('btnGenOrbit').addEventListener('click', () => generateOrbit(false, true));
    const orbitFields = ['orbLat', 'orbLng', 'orbRadius', 'orbAlt', 'orbPoiH', 'orbSpeed', 'orbStart', 'orbEnd', 'orbCount', 'orbAutoPitch', 'orbPitch'];
    const onOrbitField = (e) => {
      if (e.target.id === 'orbAutoPitch') toggleOrbitPitchRow();
      const lat = parseFloat($('orbLat').value), lng = parseFloat($('orbLng').value);
      if (isFinite(lat) && isFinite(lng)) {
        current.poi = { lat, lng, radius: clampNum($('orbRadius').value, 2, 5000, 50) };
        renderOverlays();
      }
      if (current.type === 'orbit' && current.params && current.params.kind === 'orbit') scheduleOrbitGen();
    };
    orbitFields.forEach((id) => {
      $(id).addEventListener('input', onOrbitField);
      $(id).addEventListener('change', onOrbitField);
    });

    // global settings
    $('gsCamera').addEventListener('change', (e) => {
      const v = e.target.value;
      const p = K.getPreset(v);
      current.settings.cameraId = v;
      current.settings.droneEnum = p.droneEnum;
      current.settings.droneSub = p.droneSub;
      current.settings.payloadEnum = p.payloadEnum;
      current.settings.payloadSub = p.payloadSub ?? 0;
      current.settings.payloadLensIndex = p.payloadLensIndex || p.lensIndex || 'wide';
      current.settings.enduranceMin = p.enduranceMin;
      syncSettingsUI();
      syncGsdFromAlt();
      currentUpdated();
      renderStats();
      renderMetaBoxes();
      if (current.params && current.params.kind === 'survey' && current.type === 'survey') scheduleSurveyGen();
      else if (current.type === 'orbit' && current.params && current.params.kind === 'orbit') scheduleOrbitGen();
      if (p.djiFly) toast('已切换为 ' + p.model + '（DJI Fly 机型：单条 ≤200 航点，KMZ 导出自动拆分）');
    });
    const gsMap = {
      gsAutoSpeed: (v) => { current.settings.autoFlightSpeed = clampNum(v, 1, 15, 5); },
      gsSecHeight: (v) => { current.settings.takeOffSecurityHeight = clampNum(v, 1.2, 1500, 20); },
      gsTransSpeed: (v) => { current.settings.globalTransitionalSpeed = clampNum(v, 1, 15, 10); },
      gsFinish: (v) => { current.settings.finishAction = v; },
      gsLost: (v) => { current.settings.executeRCLostAction = v; },
      gsEndurance: (v) => { current.settings.enduranceMin = clampNum(v, 5, 120, 35); },
      gsReserve: (v) => { current.settings.batteryReserve = clampNum(v, 0, 60, 20); },
      gsDroneEnum: (v) => { current.settings.droneEnum = String(v).trim() === '' ? '' : (parseInt(v, 10) || 0); },
      gsDroneSub: (v) => { current.settings.droneSub = String(v).trim() === '' ? '' : (parseInt(v, 10) || 0); },
      gsPayloadEnum: (v) => { current.settings.payloadEnum = String(v).trim() === '' ? '' : (parseInt(v, 10) || 0); },
      gsPayloadSub: (v) => { current.settings.payloadSub = String(v).trim() === '' ? 0 : (parseInt(v, 10) || 0); },
      gsLensIndex: (v) => { current.settings.payloadLensIndex = String(v).trim() || 'wide'; },
    };
    Object.keys(gsMap).forEach((id) => {
      $(id).addEventListener('change', (e) => {
        gsMap[id](e.target.value);
        currentUpdated();
        renderStats();
        renderWpList();
      });
    });
    const gsCustom = { gsSensorW: 'sensorW', gsSensorH: 'sensorH', gsFocal: 'focal', gsImgW: 'imgW', gsImgH: 'imgH', gsPhotoMB: 'photoMB' };
    Object.keys(gsCustom).forEach((id) => {
      $(id).addEventListener('change', (e) => {
        const key = gsCustom[id];
        const min = key === 'photoMB' ? 0.1 : 0.01;
        const val = clampNum(e.target.value, min, 1e6, current.settings.customCamera[key] || 1);
        current.settings.customCamera[key] = val;
        e.target.value = val;
        renderCameraInfo();
        currentUpdated();
        renderStats();
        if (current.type === 'survey' && current.params && current.params.kind === 'survey') { syncGsdFromAlt(); scheduleSurveyGen(); }
      });
    });

    $('gsTakeoffBtn').addEventListener('click', () => {
      if (ui.drawing === 'takeoff') cancelDrawing();
      else setDrawing('takeoff');
    });
    $('gsTakeoffClear').addEventListener('click', () => {
      if (!current.settings.takeoff) return;
      current.settings.takeoff = null;
      syncSettingsUI();
      renderOverlays();
      renderStats();
      currentUpdated();
      toast('已清除起飞点');
    });

    // lists
    $('routeList').addEventListener('click', (e) => {
      const item = e.target.closest('.route-item');
      if (!item) return;
      const id = item.dataset.id;
      if (e.target.closest('[data-act="del"]')) { deleteSaved(id); return; }
      const r = savedRoutes.find((x) => x.id === id);
      if (!r) return;
      loadRoute(r);
      renderRouteList();
      toast('已打开：' + r.name);
    });
    $('wpList').addEventListener('click', (e) => {
      const row = e.target.closest('.wp-row');
      if (!row) return;
      selectWaypoint(Number(row.dataset.i));
    });
    $('wpEditor').addEventListener('change', onWpEditorChange);
    $('wpEditor').addEventListener('click', onWpEditorClick);
    $('btnToHand').addEventListener('click', convertToHand);

    // global keyboard / click
    document.addEventListener('click', (e) => {
      if (!e.target.closest('#exportWrap')) $('exportMenu').hidden = true;
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (ui.drawing) cancelDrawing();
        $('exportMenu').hidden = true;
        return;
      }
      const tag = e.target && e.target.tagName;
      if (e.key === 'Enter' && ui.drawing === 'area' && tag !== 'INPUT' && tag !== 'SELECT' && tag !== 'TEXTAREA') {
        e.preventDefault();
        finishArea();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        saveRoute();
      }
    });
  }

  function buildCameraOptions() {
    const groups = [];
    const map = new Map();
    K.CAMERA_PRESETS.forEach((p) => {
      const g = p.group || '其他';
      if (!map.has(g)) { map.set(g, []); groups.push(g); }
      map.get(g).push(p);
    });
    return groups.map((g) => `<optgroup label="${esc(g)}">` + map.get(g).map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('') + '</optgroup>').join('');
  }

  // ------------------------------------------------------------------ init
  function init() {
    if (IS_DEMO && $('demoModeNote')) $('demoModeNote').hidden = false;
    $('gsCamera').innerHTML = buildCameraOptions();
    initMap();
    bindEvents();

    const draft = loadDraft();
    current = draft || newRoute();
    if (draft) toast('已恢复上次编辑的航线（未保存到服务器的内容）');

    syncSettingsUI();
    if (current.params && current.params.kind === 'survey') syncSurveyFormFromParams();
    else { syncGsdFromAlt(); toggleBoundaryOpts(); toggleObliqueOpts(); }
    if (current.params && current.params.kind === 'orbit') syncOrbitFormFromParams();
    else toggleOrbitPitchRow();

    ui.tab = current.type === 'survey' ? 'survey' : current.type === 'orbit' ? 'orbit' : 'hand';
    setTab(ui.tab, true);
    fitNext = current.waypoints.length > 0 || !!(current.area && current.area.length) || !!current.poi;
    renderAll();
    refreshRoutes();
    window.__wayline = { getMap: () => map, getRoute: () => current, selectWaypoint, loadRoute };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
