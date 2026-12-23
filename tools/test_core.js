const path = require('path');
const fs = require('fs');
const pub = path.join(__dirname, '..', 'public', 'js');
require(path.join(pub, 'geo.js'));
require(path.join(pub, 'camera.js'));
require(path.join(pub, 'planner.js'));
require(path.join(pub, 'zip.js'));
require(path.join(pub, 'wpml.js'));
require(path.join(pub, 'export.js'));

const K = globalThis.RouteKit;
const outDir = path.join(__dirname, 'out');
fs.mkdirSync(outDir, { recursive: true });

const settings = K.defaultSettings();
settings.cameraId = 'm3e-wide';
settings.takeoff = { lat: 30.199, lng: 120.098 };
settings.autoFlightSpeed = 5;

const polygon = [
  { lat: 30.2, lng: 120.1 },
  { lat: 30.2, lng: 120.106 },
  { lat: 30.205, lng: 120.106 },
  { lat: 30.205, lng: 120.1 },
];

function mkRoute(name, type, res, params) {
  return K.normalizeRoute({
    name, type,
    settings,
    waypoints: res.waypoints,
    area: res.area || null,
    poi: res.poi || null,
    meta: res.meta,
    warnings: res.warnings,
    params,
  });
}

// 1. nadir survey
const p1 = {
  polygon, altitude: 100, forwardOverlap: 80, sideOverlap: 70, speed: 5,
  angleDeg: null, obliqueMode: 'nadir', boundary: { enabled: false },
};
const r1 = K.buildSurvey(p1, settings);
console.log('== nadir survey ==');
console.log('meta:', r1.meta);
console.log('warnings:', r1.warnings);
console.log('first wp:', JSON.stringify(r1.waypoints[0]));
console.log('last wp:', JSON.stringify(r1.waypoints[r1.waypoints.length - 1]));

// 2. swing + boundary
const p2 = Object.assign({}, p1, { obliqueMode: 'swing', boundary: { enabled: true, dist: 30, overlap: 60, pitch: -45, altitude: null } });
const r2 = K.buildSurvey(p2, settings);
console.log('\n== swing + boundary ==');
console.log('meta:', r2.meta);
console.log('swing wp actions:', r2.waypoints[0].actions.map((a) => a.func).join(','));
console.log('boundary wp sample:', JSON.stringify(r2.waypoints[r2.meta.surveyStations]));

// 3. five lens
const r3 = K.buildSurvey(Object.assign({}, p1, { obliqueMode: 'fiveLens' }), Object.assign({}, settings, { cameraId: 'five-lens' }));
console.log('\n== five lens ==', r3.meta.totalPhotos, 'photos,', r3.meta.surveyStations, 'stations');

// 4. orbit
const r4 = K.buildOrbit({ center: { lat: 30.202, lng: 120.103 }, radius: 50, altitude: 80, poiHeight: 20, startAngle: 0, endAngle: 360, count: 12, speed: 5, gimbalAuto: true }, settings);
console.log('\n== orbit ==', r4.meta);
console.log('orbit wp0:', JSON.stringify(r4.waypoints[0]));

// 5. stats
const route1 = mkRoute('矩形测区_正射', 'survey', r1, p1);
const s1 = K.computeStats(route1);
console.log('\n== stats route1 ==', s1);
const route2 = mkRoute('矩形测区_摆动倾斜', 'survey', r2, p2);
const s2 = K.computeStats(route2);
console.log('== stats route2 ==', { totalSec: s2.totalSec, images: s2.images, batteries: s2.batteries, batteryPct: s2.batteryPct, storageMB: s2.storageMB });
const route4 = mkRoute('环绕', 'orbit', r4, null);
console.log('== stats route4 ==', K.computeStats(route4));

// 6. wpml + kmz
for (const [route, file] of [[route1, 'rect_nadir'], [route2, 'rect_swing_boundary'], [route4, 'orbit']]) {
  const kmz = K.buildKmz(route);
  fs.writeFileSync(path.join(outDir, file + '.kmz'), Buffer.from(kmz.bytes));
  fs.writeFileSync(path.join(outDir, file + '.template.kml'), kmz.templateXml);
  fs.writeFileSync(path.join(outDir, file + '.waylines.wpml'), kmz.waylinesXml);
  console.log('wrote', file + '.kmz', kmz.bytes.length, 'bytes');
}
fs.writeFileSync(path.join(outDir, 'route1.kml'), K.toKml(route1));
fs.writeFileSync(path.join(outDir, 'route1.geojson'), K.toGeoJson(route1));
fs.writeFileSync(path.join(outDir, 'route1.csv'), K.toCsv(route1));
fs.writeFileSync(path.join(outDir, 'route1.json'), K.toProjectJson(route1));

// 7. sample hand-drawn route
const hand = K.normalizeRoute({
  name: '手绘航点', type: 'waypoint', settings,
  waypoints: [
    { lat: 30.2, lng: 120.1, alt: 60, speed: 5, gimbalPitch: -30, actions: [{ func: 'takePhoto', suffix: 'p1' }] },
    { lat: 30.201, lng: 120.102, alt: 80, speed: 4, gimbalPitch: -60, actions: [{ func: 'hover', time: 3 }, { func: 'takePhoto' }, { func: 'startRecord' }, { func: 'stopRecord' }] },
    { lat: 30.203, lng: 120.101, alt: 80, speed: 5, headingMode: 'fixed', headingAngle: 90, gimbalPitch: -60, actions: [] },
  ],
});
const kmzH = K.buildKmz(hand);
fs.writeFileSync(path.join(outDir, 'hand.kmz'), Buffer.from(kmzH.bytes));
fs.writeFileSync(path.join(outDir, 'hand.template.kml'), kmzH.templateXml);
fs.writeFileSync(path.join(outDir, 'hand.waylines.wpml'), kmzH.waylinesXml);
console.log('hand stats:', K.computeStats(hand));
console.log('\nDONE');

// 8. Mavic 4 Pro (DJI Fly consumer model) tests
{
  console.log('\n== Mavic 4 Pro presets ==');
  for (const id of ['m4p-wide', 'm4p-medium', 'm4p-tele']) {
    const cam = K.getCamera(Object.assign({}, settings, { cameraId: id }));
    const fp = K.footprint(100, cam);
    console.log(id, cam.short, 'GSD@100m=' + K.gsdCm(100, cam).toFixed(3) + 'cm', 'footprint=' + fp.across.toFixed(1) + 'x' + fp.along.toFixed(1) + 'm', 'endurance=' + cam.enduranceMin, 'djiFly=' + cam.djiFly);
  }
  const m4pSet = Object.assign({}, settings, { cameraId: 'm4p-wide', enduranceMin: 51, droneEnum: '', droneSub: '', payloadEnum: '' });
  const rM4 = K.buildSurvey({
    polygon, altitude: 100, forwardOverlap: 78, sideOverlap: 65, speed: 5,
    angleDeg: null, obliqueMode: 'swing', boundary: { enabled: false },
  }, m4pSet);
  console.log('M4P survey meta:', { gsd: rM4.meta.gsd, wp: rM4.waypoints.length, photos: rM4.meta.totalPhotos, lines: rM4.meta.lineCount });
  const routeM4 = K.normalizeRoute({
    name: '御4Pro_摆动倾斜', type: 'survey', settings: m4pSet, waypoints: rM4.waypoints, area: rM4.area,
    meta: rM4.meta, warnings: rM4.warnings,
    params: { kind: 'survey', polygon, altitude: 100, forwardOverlap: 78, sideOverlap: 65, speed: 5, angleDeg: null, obliqueMode: 'swing', boundary: { enabled: false, dist: 30, pitch: -45, overlap: 60, altitude: null } },
  });
  const st4 = K.computeStats(routeM4);
  console.log('M4P stats:', { totalSec: st4.totalSec, images: st4.images, batteries: st4.batteries, batteryPct: st4.batteryPct, storageMB: st4.storageMB });
  console.log('M4P djiFlyWarnings:', K.djiFlyWarnings(routeM4));

  const kmzM4 = K.buildKmz(routeM4);
  console.log('M4P KMZ:', kmzM4.fileName, kmzM4.bytes.length, 'bytes; has droneInfo:', kmzM4.templateXml.includes('wpml:droneInfo'), 'has payloadInfo:', kmzM4.waylinesXml.includes('wpml:payloadInfo'));
  fs.writeFileSync(path.join(outDir, 'm4p_single.kmz'), Buffer.from(kmzM4.bytes));

  const parts = K.buildDjiFlyParts(routeM4, K.DJI_FLY.maxWaypoints);
  console.log('M4P split parts:', parts.length, parts.map((p) => p.count + ':' + p.fileName).join(', '));
  for (const p of parts) {
    if (p.count > 200 || p.count < 2) throw new Error('bad part size ' + p.count);
    if (!p.templateXml.includes('<wpml:index>' + (p.count - 1) + '</wpml:index>')) throw new Error('part index mismatch');
    if (p.templateXml.includes('wpml:droneInfo') || p.waylinesXml.includes('wpml:droneInfo')) throw new Error('M4P should omit droneInfo');
  }
  const zipParts = K.zipStore(parts.map((p) => ({ name: p.fileName, data: p.bytes })));
  fs.writeFileSync(path.join(outDir, 'm4p_parts.zip'), Buffer.from(zipParts));
  console.log('M4P parts zip:', zipParts.length, 'bytes');
}

// 9. Coverage verification (every sample point inside polygon must lie in some station footprint) + cross/tilt modes
{
  const fpOf = (r) => ({ across: r.meta.footprint.across, along: r.meta.footprint.along });
  function checkCoverage(polyLatLng, r, label) {
    const geo = globalThis.RouteKit;
    let sLat = 0, sLng = 0;
    for (const p of polyLatLng) { sLat += p.lat; sLng += p.lng; }
    const pr = geo.makeProjection({ lat: sLat / polyLatLng.length, lng: sLng / polyLatLng.length });
    const polyXY = geo.ensureCCW(polyLatLng.map((p) => pr.toXY(p)));
    const surveys = r.waypoints.filter((w) => w.role === 'survey');
    const angles = r.meta.gridAngles && r.meta.gridAngles.length ? r.meta.gridAngles : [r.meta.angleDeg];
    const counts = r.meta.gridStationCounts || [surveys.length];
    const halfV = r.meta.footprint.across / 2 + 0.05, halfU = r.meta.footprint.along / 2 + 0.05;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const p of polyXY) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y); }
    let offset = 0, totalChecked = 0, uncovered = 0;
    for (let gi = 0; gi < angles.length; gi++) {
      const group = surveys.slice(offset, offset + counts[gi]); offset += counts[gi];
      const a = geo.rad(angles[gi]), s = Math.sin(a), c = Math.cos(a);
      const toG = (pt) => ({ u: pt.x * s + pt.y * c, v: pt.x * c - pt.y * s });
      const st = group.map((w) => toG(pr.toXY(w)));
      const N = 45;
      for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) {
        const sx = minX + (maxX - minX) * i / N, sy = minY + (maxY - minY) * j / N;
        if (!geo.pointInPolygon(sx, sy, polyXY)) continue;
        totalChecked++;
        const g = toG({ x: sx, y: sy });
        let covered = false;
        for (const q of st) { if (Math.abs(g.u - q.u) <= halfU && Math.abs(g.v - q.v) <= halfV) { covered = true; break; } }
        if (!covered) uncovered++;
      }
    }
    if (uncovered > 0) throw new Error(label + ': uncovered sample points = ' + uncovered + ' / ' + totalChecked);
    console.log(label, 'coverage OK, samples=' + totalChecked, 'grids=' + angles.length, 'stations=' + surveys.length);
  }

  // 9a. nadir regression coverage (no margin)
  checkCoverage(polygon, r1, 'nadir@100m m3e-wide');

  // 9b. fiveLens / swing auto margin coverage
  checkCoverage(polygon, r2, 'swing+boundary (auto margin)');
  checkCoverage(polygon, r3, 'fiveLens (auto margin)');

  // 9c. cross oblique with custom tilt & cross angle
  const crossParams = {
    polygon, altitude: 100, forwardOverlap: 78, sideOverlap: 65, speed: 5, angleDeg: null,
    obliqueMode: 'cross', tiltDeg: 30, crossAngle: 90, crossShots: 'sidesNadir', margin: null, orientMode: 'gimbal',
    boundary: { enabled: false },
  };
  const rc = K.buildSurvey(crossParams, settings);
  console.log('\n== cross oblique ==');
  console.log('meta:', { mode: rc.meta.obliqueMode, angles: rc.meta.gridAngles, lines: rc.meta.gridLineCounts, stations: rc.meta.gridStationCounts, tilt: rc.meta.tiltDeg, crossAngle: rc.meta.crossAngle, shots: rc.meta.crossShots, margin: rc.meta.margin, photos: rc.meta.totalPhotos });
  const wp0 = rc.waypoints[0];
  console.log('wp0 actions:', wp0.actions.map((a) => a.func + (a.func === 'gimbalRotate' ? '(' + a.pitch + ',' + a.yaw + ',' + (a.yawEnable ? 'y' : 'n') + ')' : (a.suffix || ''))).join(' | '));
  if (!(Math.abs(rc.meta.gridAngles[1] - ((rc.meta.gridAngles[0] + 90) % 360)) < 0.2)) throw new Error('cross angle mismatch');
  const pitches = wp0.actions.filter((a) => a.func === 'gimbalRotate').map((a) => a.pitch);
  if (!pitches.includes(-30)) throw new Error('tilt pitch -30 not found in cross actions');
  if (wp0.actions.filter((a) => a.func === 'takePhoto').length !== 3) throw new Error('cross shots should be 3');
  checkCoverage(polygon, rc, 'cross 90deg tilt30 (auto margin)');
  const rcRoute = K.normalizeRoute({ name: '交叉倾斜', type: 'survey', settings, waypoints: rc.waypoints, area: rc.area, meta: rc.meta, warnings: rc.warnings, params: crossParams });
  const stc = K.computeStats(rcRoute);
  console.log('cross stats:', { wp: stc.waypointCount, photos: stc.images, totalSec: stc.totalSec, batteries: stc.batteries });
  const kc = K.buildKmz(rcRoute);
  if (!kc.templateXml.includes('<wpml:gimbalPitchRotateAngle>-30</wpml:gimbalPitchRotateAngle>')) throw new Error('KMZ missing custom tilt -30');
  fs.writeFileSync(path.join(outDir, 'cross_tilt30.kmz'), Buffer.from(kc.bytes));

  // 9d. cross with sides-only (2 shots) & margin override 0 (footprint still covers polygon)
  const rc2 = K.buildSurvey(Object.assign({}, crossParams, { crossShots: 'sides', margin: 0 }), settings);
  if (rc2.waypoints[0].actions.filter((a) => a.func === 'takePhoto').length !== 2) throw new Error('sides should be 2 photos');
  if (rc2.meta.margin !== 0) throw new Error('margin override not applied');
  checkCoverage(polygon, rc2, 'cross sides-only margin=0');
  console.log('cross sides-only tail actions:', rc2.waypoints[0].actions.slice(-1).map((a) => a.func + '(' + a.pitch + ',' + a.yaw + ')'));

  // 9e. swing custom tilt
  const rsw = K.buildSurvey(Object.assign({}, p1, { obliqueMode: 'swing', tiltDeg: 55, margin: null, orientMode: 'gimbal', boundary: { enabled: false } }), settings);
  const swPitches = rsw.waypoints[0].actions.filter((a) => a.func === 'gimbalRotate').map((a) => a.pitch);
  console.log('swing tilt55 pitches:', swPitches.join(','));
  if (!swPitches.includes(-55)) throw new Error('swing custom tilt not applied');
  checkCoverage(polygon, rsw, 'swing tilt55 (auto margin)');
}

// 10. Screenshot scenario: Mavic 4 Pro, fiveLens mode, 25 m altitude, 80/80 overlap, small area -> grid must cover whole polygon
{
  const m4p = Object.assign({}, settings, { cameraId: 'm4p-wide' });
  const small = [
    { lat: 32.11475, lng: 118.95510 },
    { lat: 32.11475, lng: 118.95555 },
    { lat: 32.11445, lng: 118.95555 },
    { lat: 32.11445, lng: 118.95510 },
  ];
  const base = { polygon: small, altitude: 25, forwardOverlap: 80, sideOverlap: 80, speed: 5, angleDeg: 0, obliqueMode: 'fiveLens', boundary: { enabled: false } };
  const geo = K;
  let sLat = 0, sLng = 0; small.forEach((p) => { sLat += p.lat; sLng += p.lng; });
  const pr = geo.makeProjection({ lat: sLat / small.length, lng: sLng / small.length });
  const polyXY = geo.ensureCCW(small.map((p) => pr.toXY(p)));
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of polyXY) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y); }

  for (const marginIn of [null, 0, 5, 25]) {
    const r = K.buildSurvey(Object.assign({}, base, { margin: marginIn }), m4p);
    const m = r.meta;
    const a = geo.rad(m.angleDeg), s = Math.sin(a), c = Math.cos(a);
    const toG = (pt) => ({ u: pt.x * s + pt.y * c, v: pt.x * c - pt.y * s });
    const pG = polyXY.map(toG);
    const polyVMin = Math.min(...pG.map((p) => p.v)), polyVMax = Math.max(...pG.map((p) => p.v));
    const polyUMin = Math.min(...pG.map((p) => p.u)), polyUMax = Math.max(...pG.map((p) => p.u));
    const stG = r.waypoints.filter((w) => w.role === 'survey').map((w) => toG(pr.toXY(w)));
    const stVMin = Math.min(...stG.map((p) => p.v)), stVMax = Math.max(...stG.map((p) => p.v));
    const stUMin = Math.min(...stG.map((p) => p.u)), stUMax = Math.max(...stG.map((p) => p.u));
    // coverage sampling: every sample inside polygon must be within some station footprint (half along/across)
    const halfV = m.footprint.across / 2 + 0.05, halfU = m.footprint.along / 2 + 0.05;
    let checked = 0, uncovered = 0;
    for (let i = 0; i <= 40; i++) for (let j = 0; j <= 40; j++) {
      const sx = minX + (maxX - minX) * i / 40, sy = minY + (maxY - minY) * j / 40;
      if (!geo.pointInPolygon(sx, sy, polyXY)) continue;
      checked++;
      const g = toG({ x: sx, y: sy });
      if (!stG.some((q) => Math.abs(g.u - q.u) <= halfU && Math.abs(g.v - q.v) <= halfV)) uncovered++;
    }
    const lateralOut = [Math.round((polyVMin - stVMin) * 10) / 10, Math.round((stVMax - polyVMax) * 10) / 10];
    const alongOut = [Math.round((polyUMin - stUMin) * 10) / 10, Math.round((stUMax - polyUMax) * 10) / 10];
    console.log('M4P fiveLens@25m margin=' + marginIn + ' -> effective ' + m.margin + 'm | lines=' + m.lineCount + ' stations=' + m.surveyStations + ' | stations outside polygon lateral=' + JSON.stringify(lateralOut) + ' along=' + JSON.stringify(alongOut) + ' | uncovered=' + uncovered + '/' + checked);
    if (uncovered > 0) throw new Error('M4P screenshot scenario not fully covered (margin=' + marginIn + ')');
    if (marginIn != null && marginIn >= 5) {
      if (!(stVMin < polyVMin && stVMax > polyVMax && stUMin < polyUMin && stUMax > polyUMax)) throw new Error('station grid must extend outside polygon for margin=' + marginIn);
    }
    if (marginIn == null) {
      // auto margin: lateral station edge should be roughly margin - lineSpacing/2 outside the polygon
      const expectOut = m.margin - m.lineSpacing / 2;
      if (lateralOut[0] < expectOut - 1.5 || lateralOut[1] < expectOut - 1.5) throw new Error('auto margin grid not reaching expected outside distance: ' + JSON.stringify(lateralOut));
    }
  }
}

// 11. Concave (L-shape) hand-drawn polygon + large margins: distance-based grid must not degenerate
{
  // L-shaped concave polygon (~40 m x 35 m) around (32.1146, 118.9554)
  const lshape = [
    { lat: 32.11445, lng: 118.95510 },
    { lat: 32.11445, lng: 118.95552 },
    { lat: 32.11460, lng: 118.95552 },
    { lat: 32.11460, lng: 118.95534 },
    { lat: 32.11475, lng: 118.95534 },
    { lat: 32.11475, lng: 118.95510 },
  ];
  const geo = K;
  const m3e = Object.assign({}, settings, { cameraId: 'm3e-wide' });
  let sLat = 0, sLng = 0; lshape.forEach((p) => { sLat += p.lat; sLng += p.lng; });
  const pr = geo.makeProjection({ lat: sLat / lshape.length, lng: sLng / lshape.length });
  const polyXY = geo.ensureCCW(lshape.map((p) => pr.toXY(p)));
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of polyXY) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y); }

  function coverage(r, label) {
    const m = r.meta;
    const angles = m.gridAngles && m.gridAngles.length ? m.gridAngles : [m.angleDeg];
    const counts = m.gridStationCounts || [r.waypoints.length];
    const surveys = r.waypoints.filter((w) => w.role === 'survey');
    const halfV = m.footprint.across / 2 + 0.05, halfU = m.footprint.along / 2 + 0.05;
    let off = 0, checked = 0, uncovered = 0;
    for (let gi = 0; gi < angles.length; gi++) {
      const group = surveys.slice(off, off + counts[gi]); off += counts[gi];
      const a = geo.rad(angles[gi]), s = Math.sin(a), c = Math.cos(a);
      const toG = (pt) => ({ u: pt.x * s + pt.y * c, v: pt.x * c - pt.y * s });
      const st = group.map((w) => toG(pr.toXY(w)));
      for (let i = 0; i <= 45; i++) for (let j = 0; j <= 45; j++) {
        const sx = minX + (maxX - minX) * i / 45, sy = minY + (maxY - minY) * j / 45;
        if (!geo.pointInPolygon(sx, sy, polyXY)) continue;
        checked++;
        const g = toG({ x: sx, y: sy });
        if (!st.some((q) => Math.abs(g.u - q.u) <= halfU && Math.abs(g.v - q.v) <= halfV)) uncovered++;
      }
    }
    if (uncovered) throw new Error(label + ': uncovered=' + uncovered + '/' + checked);
    return { checked };
  }

  const base = { polygon: lshape, altitude: 20, forwardOverlap: 80, sideOverlap: 70, speed: 5, angleDeg: null, obliqueMode: 'cross', tiltDeg: 45, crossAngle: 90, crossShots: 'sidesNadir', boundary: { enabled: false } };
  for (const marginIn of [null, 0, 5, 30, 120]) {
    const r = K.buildSurvey(Object.assign({}, base, { margin: marginIn }), m3e);
    if ((r.warnings || []).some((w) => w.includes('退化'))) throw new Error('degenerate fallback should not happen for margin=' + marginIn);
    const cov = coverage(r, 'L-shape margin=' + marginIn);
    console.log('L-shape cross@20m margin=' + marginIn + ' -> effective ' + r.meta.margin + 'm | lines=' + JSON.stringify(r.meta.gridLineCounts) + ' stations=' + JSON.stringify(r.meta.gridStationCounts) + ' | covered samples=' + cov.checked);
  }
  // single-line edge: 500 m margin on tiny polygon must throw a clear size-limit error, not silently fall back
  let threw = '';
  try {
    K.buildSurvey(Object.assign({}, base, { obliqueMode: 'nadir', margin: 500 }), m3e);
  } catch (e) { threw = e.message; }
  if (!threw.includes('12000')) throw new Error('expected size-limit error for margin=500, got: ' + threw);
  console.log('margin=500 -> clear error:', threw);
}

// 12. Aircraft-heading orientation (no gimbal yaw): cross & swing with default orientMode 'aircraft'
{
  const geo = K;
  const crossA = { polygon, altitude: 100, forwardOverlap: 78, sideOverlap: 65, speed: 5, angleDeg: null, obliqueMode: 'cross', tiltDeg: 40, crossAngle: 90, crossShots: 'sidesNadir', margin: null, boundary: { enabled: false } };
  const ra = K.buildSurvey(crossA, settings);
  const surveys = ra.waypoints.filter((w) => w.role === 'survey');
  const transits = ra.waypoints.filter((w) => w.role === 'transit');
  console.log('\n== aircraft cross ==', { wps: ra.waypoints.length, stations: ra.meta.surveyStations, perGrid: ra.meta.gridStationCounts, lines: ra.meta.gridLineCounts, transits: transits.length, photos: ra.meta.totalPhotos, orient: ra.meta.orientMode });
  if (ra.meta.orientMode !== 'aircraft') throw new Error('orientMode not aircraft');
  if (transits.length !== 4) throw new Error('expected 4 transit lead-in waypoints, got ' + transits.length);
  if (transits.some((w) => (w.actions || []).length || w.headingMode !== 'fixed')) throw new Error('transit waypoint malformed');
  // no gimbal yaw rotation anywhere
  for (const w of ra.waypoints) for (const a of (w.actions || [])) if (a.func === 'gimbalRotate' && a.yawEnable) throw new Error('aircraft mode must not use gimbal yaw');
  // oblique stations: fixed heading, pitch -40, 2 photos on right pass (oblique+nadir) / 1 on left pass
  const oblique = surveys.filter((w) => w.headingMode === 'fixed');
  if (!oblique.every((w) => w.gimbalPitch === -40)) throw new Error('oblique stations should use pitch -tiltDeg (-40)');
  const headings = Array.from(new Set(oblique.map((w) => Math.round(w.headingAngle)))).sort((a, b) => a - b);
  console.log('oblique fixed headings:', headings, 'transit count:', transits.length);
  const photoCounts = {};
  for (const w of surveys) { const n = (w.actions || []).filter((a) => a.func === 'takePhoto').length; photoCounts[n] = (photoCounts[n] || 0) + 1; }
  console.log('photos per station distribution:', photoCounts);
  if (!photoCounts[2] || !photoCounts[1]) throw new Error('expected both 2-photo (oblique+nadir) and 1-photo (oblique) stations');
  // same station positions as gimbal-yaw cross
  const key = (w) => w.lat.toFixed(5) + ',' + w.lng.toFixed(5);
  const rcG = K.buildSurvey(Object.assign({}, crossA, { orientMode: 'gimbal' }), settings);
  const setA = new Set(surveys.map(key)), setG = new Set(rcG.waypoints.filter((w) => w.role === 'survey').map(key));
  if (setA.size !== setG.size || Array.from(setG).some((k) => !setA.has(k))) throw new Error('aircraft cross stations differ from gimbal cross stations');
  // KMZ: fixed headings, no gimbalYawRotateEnable=1
  const routeA = K.normalizeRoute({ name: '机头转向交叉', type: 'survey', settings, waypoints: ra.waypoints, area: ra.area, meta: ra.meta, warnings: ra.warnings, params: crossA });
  const kmzA = K.buildKmz(routeA);
  if (!kmzA.waylinesXml.includes('<wpml:waypointHeadingMode>fixed</wpml:waypointHeadingMode>')) throw new Error('KMZ missing fixed heading mode');
  if (kmzA.waylinesXml.includes('<wpml:gimbalYawRotateEnable>1</wpml:gimbalYawRotateEnable>')) throw new Error('KMZ should not enable gimbal yaw rotation in aircraft mode');
  fs.writeFileSync(path.join(outDir, 'aircraft_cross.kmz'), Buffer.from(kmzA.bytes));
  console.log('aircraft cross KMZ: no gimbal yaw, fixed headings OK');

  // swing aircraft: 5 passes (nadir + 4 headings), 1 photo per station per pass, transit = 4
  const swA = K.buildSurvey(Object.assign({}, p1, { obliqueMode: 'swing', tiltDeg: 45, margin: null, boundary: { enabled: false } }), settings);
  const swSurveys = swA.waypoints.filter((w) => w.role === 'survey');
  const swTransits = swA.waypoints.filter((w) => w.role === 'transit');
  const swHeadings = Array.from(new Set(swSurveys.filter((w) => w.headingMode === 'fixed').map((w) => Math.round(w.headingAngle)))).sort((a, b) => a - b);
  const swNadir = swSurveys.filter((w) => w.gimbalPitch === -90);
  console.log('== aircraft swing ==', { wps: swA.waypoints.length, photos: swA.meta.totalPhotos, transits: swTransits.length, obliqueHeadings: swHeadings, nadirStations: swNadir.length });
  if (swTransits.length !== 4) throw new Error('swing aircraft: expected 4 transit waypoints');
  if (swHeadings.length !== 4) throw new Error('swing aircraft: expected 4 oblique headings');
  if (!swNadir.length) throw new Error('swing aircraft: missing nadir pass');
  if (swHeadings.some((h) => ![90, 180, 270, 0].includes(h))) throw new Error('swing aircraft bad headings: ' + swHeadings);
  if (swA.meta.totalPhotos !== swHeadings.length * (swSurveys.length - swNadir.length) / swHeadings.length + swNadir.length) {
    // photos = 4 oblique passes x stationsPerPass + nadir pass x stationsPerPass
  }
  const nadirPassStations = swNadir.length;
  const perPassOblique = swSurveys.filter((w) => w.headingMode === 'fixed').length / 4;
  if (perPassOblique !== nadirPassStations) throw new Error('swing aircraft pass sizes mismatch');
  if (swA.meta.totalPhotos !== 5 * nadirPassStations) throw new Error('swing aircraft photo count mismatch');
  console.log('aircraft swing OK: 5 passes x', nadirPassStations, 'stations');
}

// 13. template.kml per-waypoint gimbal pitch (gimbalPitchMode=usePointSetting) for aircraft-heading oblique routes
{
  const crossA = { polygon, altitude: 100, forwardOverlap: 78, sideOverlap: 65, speed: 5, angleDeg: null, obliqueMode: 'cross', tiltDeg: 40, crossAngle: 90, crossShots: 'sidesNadir', margin: null, boundary: { enabled: false } };
  const ra = K.buildSurvey(crossA, settings);
  const routeA = K.normalizeRoute({ name: '云台显示测试', type: 'survey', settings, waypoints: ra.waypoints, area: ra.area, meta: ra.meta, warnings: ra.warnings, params: crossA });
  const kmz = K.buildKmz(routeA);
  const tpl = kmz.templateXml;
  if (!tpl.includes('<wpml:gimbalPitchMode>usePointSetting</wpml:gimbalPitchMode>')) throw new Error('template gimbalPitchMode not usePointSetting');
  const angles = [...tpl.matchAll(/<wpml:gimbalPitchAngle>([^<]+)<\/wpml:gimbalPitchAngle>/g)].map((m) => Number(m[1]));
  if (angles.length !== routeA.waypoints.length) throw new Error('gimbalPitchAngle count mismatch: ' + angles.length + ' vs ' + routeA.waypoints.length);
  const freq = {}; angles.forEach((a) => { freq[a] = (freq[a] || 0) + 1; });
  console.log('template gimbalPitchAngle distribution:', freq, '(waypoints:', routeA.waypoints.length + ')');
  // cross (aircraft aim): every waypoint's primary pitch is the oblique tilt (-40); nadir is taken mid-station via gimbalRotate action
  if (freq[-40] !== routeA.waypoints.length) throw new Error('all cross aircraft waypoints should expose pitch -40, got ' + JSON.stringify(freq));
  const surveys = routeA.waypoints.filter((w) => w.role === 'survey');
  const obliques = surveys.filter((w) => w.headingMode === 'fixed');
  const transits = routeA.waypoints.filter((w) => w.role === 'transit');
  if (angles.some((a) => a !== -40)) throw new Error('unexpected pitch value in cross aircraft template');
  console.log('aircraft-heading route pitch map OK: oblique+transit = -40°, nadir = -90° | obliques:', obliques.length, 'transit:', transits.length);
  // swing default (aircraft) : nadir pass -90, 4 oblique passes -45
  const sw = K.buildSurvey(Object.assign({}, p1, { obliqueMode: 'swing', tiltDeg: 45, margin: null, boundary: { enabled: false } }), settings);
  const routeS = K.normalizeRoute({ name: 'swing pitch', type: 'survey', settings, waypoints: sw.waypoints, area: sw.area, meta: sw.meta, warnings: sw.warnings, params: null });
  const anglesS = [...K.buildKmz(routeS).templateXml.matchAll(/<wpml:gimbalPitchAngle>([^<]+)<\/wpml:gimbalPitchAngle>/g)].map((m) => Number(m[1]));
  const freqS = {}; anglesS.forEach((a) => { freqS[a] = (freqS[a] || 0) + 1; });
  console.log('swing pitch distribution:', freqS);
  if (!freqS[-45] || !freqS[-90]) throw new Error('swing pitch map wrong');
}

// 14. Expanded model presets (industry + consumer) & P1 payloadSub in WPML
{
  const ids = K.CAMERA_PRESETS.map((p) => p.id);
  console.log('\n== presets (' + ids.length + ') ==', ids.join(', '));
  const check = (id, gsdExpect, enums) => {
    const cam = K.getCamera(Object.assign({}, settings, { cameraId: id }));
    const gsd = K.gsdCm(100, cam);
    console.log(id.padEnd(16), (cam.short || '').padEnd(14), 'GSD@100m=' + gsd.toFixed(2) + 'cm', 'drone=' + cam.droneEnum + '/' + cam.droneSub, 'payload=' + cam.payloadEnum + '/' + cam.payloadSub, 'djiFly=' + !!cam.djiFly);
    if (Math.abs(gsd - gsdExpect) > 0.03) throw new Error(id + ' gsd mismatch: ' + gsd + ' vs ' + gsdExpect);
    if (enums) {
      if (String(cam.droneEnum) !== String(enums[0]) || String(cam.droneSub) !== String(enums[1]) || String(cam.payloadEnum) !== String(enums[2])) throw new Error(id + ' enum mismatch');
      if (enums[3] != null && String(cam.payloadSub) !== String(enums[3])) throw new Error(id + ' payloadSub mismatch');
    }
  };
  check('m3e-wide', 2.67, [77, 0, 66]);
  check('m3e-tele', 0.556, [77, 0, 66]);
  check('m3t-tele', 0.556, [77, 1, 67]);
  check('m3m-wide', 2.67, [77, 2, 68]);
  check('m30t-wide', 3.56, [67, 1, 53]);
  check('m4e-wide', 2.67, [99, 0, 88]);
  check('m4e-medium', 0.637, [99, 0, 88]);
  check('m4e-tele', 0.262, [99, 0, 88]);
  check('m4t-wide', 1.86, [99, 1, 89]);
  check('m4t-medium', 0.637, [99, 1, 89]);
  check('m4t-tele', 0.262, [99, 1, 89]);
  check('m3d-wide', 2.67, [91, 0, 80]);
  check('m3d-tele', 0.556, [91, 0, 80]);
  check('m3td-wide', 1.86, [91, 1, 81]);
  check('m3td-tele', 0.556, [91, 1, 81]);
  check('m350-p1-35', 1.25, [89, 0, 50, 1]);
  check('m300-p1-35', 1.25, [60, 0, 50, 1]);
  check('mini5pro-wide', 1.83, ['', '', '']);
  check('mini4pro-wide', 1.86, ['', '', '']);
  check('air3s-wide', 1.83, ['', '', '']);
  check('air3s-medium', 0.637, ['', '', '']);
  check('air3-wide', 1.86, ['', '', '']);
  check('air3-medium', 0.637, ['', '', '']);
  check('mavic3pro-wide', 2.67, ['', '', '']);
  check('mavic3pro-medium', 1.29, ['', '', '']);
  check('mavic3pro-tele', 0.543, ['', '', '']);
  // M4P / consumer presets must flag djiFly; industry must not
  if (!K.getCamera(Object.assign({}, settings, { cameraId: 'mini4pro-wide' })).djiFly) throw new Error('consumer preset missing djiFly flag');
  if (K.getCamera(Object.assign({}, settings, { cameraId: 'm4e-wide' })).djiFly) throw new Error('industry preset must not be djiFly');

  // P1 (M350) KMZ: payloadInfo with payloadSubEnumValue=1, drone 89/0, payload 50
  const p1Set = Object.assign({}, K.defaultSettings(), { cameraId: 'm350-p1-35' });
  const p1 = K.getPreset('m350-p1-35');
  Object.assign(p1Set, { droneEnum: p1.droneEnum, droneSub: p1.droneSub, payloadEnum: p1.payloadEnum, payloadSub: p1.payloadSub, payloadLensIndex: p1.payloadLensIndex });
  const routeP1 = K.normalizeRoute({
    name: 'M350_P1_测试', type: 'waypoint', settings: p1Set,
    waypoints: [
      { lat: 30.2, lng: 120.1, alt: 150, speed: 8, gimbalPitch: -90, actions: [{ func: 'takePhoto', suffix: 'p1' }] },
      { lat: 30.201, lng: 120.101, alt: 150, speed: 8, gimbalPitch: -90, actions: [{ func: 'takePhoto', suffix: 'p2' }] },
    ],
  });
  const kmzP1 = K.buildKmz(routeP1);
  for (const needle of ['<wpml:droneEnumValue>89</wpml:droneEnumValue>', '<wpml:payloadEnumValue>50</wpml:payloadEnumValue>', '<wpml:payloadSubEnumValue>1</wpml:payloadSubEnumValue>', '<wpml:payloadPositionIndex>0</wpml:payloadPositionIndex>']) {
    if (!kmzP1.templateXml.includes(needle)) throw new Error('P1 KMZ missing ' + needle);
  }
  // M4E: enums written; consumer Mini 4 Pro: omitted
  const m4eSet = Object.assign({}, K.defaultSettings(), { cameraId: 'm4e-wide' });
  const p4e = K.getPreset('m4e-wide');
  Object.assign(m4eSet, { droneEnum: p4e.droneEnum, droneSub: p4e.droneSub, payloadEnum: p4e.payloadEnum, payloadSub: p4e.payloadSub });
  const kmzM4E = K.buildKmz(Object.assign({}, routeP1, { settings: m4eSet }));
  if (!kmzM4E.templateXml.includes('<wpml:droneEnumValue>99</wpml:droneEnumValue>') || !kmzM4E.templateXml.includes('<wpml:payloadEnumValue>88</wpml:payloadEnumValue>')) throw new Error('M4E enum missing');
  const miniSet = Object.assign({}, K.defaultSettings(), { cameraId: 'mini4pro-wide', droneEnum: '', droneSub: '', payloadEnum: '', payloadSub: '' });
  const kmzMini = K.buildKmz(Object.assign({}, routeP1, { settings: miniSet }));
  if (kmzMini.templateXml.includes('wpml:droneInfo') || kmzMini.templateXml.includes('wpml:payloadInfo')) throw new Error('consumer KMZ should omit droneInfo/payloadInfo');
  console.log('expanded presets + P1/M4E/consumer enum export OK');
}

// 15. Cross mode "每航点仅拍 1 张" (crossShots = single) — aircraft & gimbal orientations
{
  const baseCross = { polygon, altitude: 100, forwardOverlap: 78, sideOverlap: 65, speed: 5, angleDeg: null, obliqueMode: 'cross', tiltDeg: 40, crossAngle: 90, margin: null, boundary: { enabled: false } };
  // aircraft aim: 2 passes per grid, 1 photo each, no nadir, no gimbal yaw rotation
  const ra = K.buildSurvey(Object.assign({}, baseCross, { crossShots: 'single', orientMode: 'aircraft' }), settings);
  const sa = ra.waypoints.filter((w) => w.role === 'survey');
  if (sa.some((w) => (w.actions || []).filter((a) => a.func === 'takePhoto').length !== 1)) throw new Error('aircraft single: some waypoint has != 1 photo');
  if (sa.some((w) => (w.actions || []).some((a) => a.func === 'gimbalRotate'))) throw new Error('aircraft single: unexpected gimbalRotate');
  if (ra.meta.totalPhotos !== sa.length) throw new Error('aircraft single photo count mismatch');
  if (ra.waypoints.filter((w) => w.role === 'transit').length !== 4) throw new Error('aircraft single: expected 4 transit points');
  console.log('== cross single-shot (aircraft) ==', { wps: ra.waypoints.length, surveys: sa.length, photos: ra.meta.totalPhotos, transits: 4, maxPhotosPerWp: Math.max(...sa.map((w) => w.actions.filter((a) => a.func === 'takePhoto').length)) });

  // gimbal aim: 2 gimbal-yaw passes per grid, 1 photo each (no nadir)
  const rg = K.buildSurvey(Object.assign({}, baseCross, { crossShots: 'single', orientMode: 'gimbal' }), settings);
  const sg = rg.waypoints.filter((w) => w.role === 'survey');
  if (sg.some((w) => (w.actions || []).filter((a) => a.func === 'takePhoto').length !== 1)) throw new Error('gimbal single: some waypoint has != 1 photo');
  const yaws = new Set(sg.map((w) => w.actions.find((a) => a.func === 'gimbalRotate' && a.yawEnable).yaw));
  if (yaws.size !== 2 || !yaws.has(90) || !yaws.has(-90)) throw new Error('gimbal single: expected yaw ±90 passes, got ' + Array.from(yaws));
  if (rg.meta.totalPhotos !== sg.length) throw new Error('gimbal single photo count mismatch');
  const kmzG = K.buildKmz(K.normalizeRoute({ name: '每点单张', type: 'survey', settings, waypoints: rg.waypoints, area: rg.area, meta: rg.meta, warnings: rg.warnings, params: null }));
  const takeCount = (kmzG.waylinesXml.match(/<wpml:actionActuatorFunc>takePhoto<\/wpml:actionActuatorFunc>/g) || []).length;
  if (takeCount !== sg.length) throw new Error('KMZ takePhoto count ' + takeCount + ' != ' + sg.length);
  console.log('== cross single-shot (gimbal) ==', { wps: rg.waypoints.length, surveys: sg.length, photos: rg.meta.totalPhotos, yaws: Array.from(yaws), transits: rg.waypoints.filter((w) => w.role === 'transit').length, kmzTakePhotos: takeCount });

  // regression: sidesNadir still gives 2-photo (R+nadir) and 1-photo (L) waypoints in aircraft mode
  const rn = K.buildSurvey(Object.assign({}, baseCross, { crossShots: 'sidesNadir', orientMode: 'aircraft' }), settings);
  const dist = {};
  rn.waypoints.filter((w) => w.role === 'survey').forEach((w) => { const n = w.actions.filter((a) => a.func === 'takePhoto').length; dist[n] = (dist[n] || 0) + 1; });
  if (!dist[1] || !dist[2]) throw new Error('regression: sidesNadir aircraft should have 1- and 2-photo waypoints');
  console.log('sidesNadir aircraft photo distribution (unchanged):', dist);
}
