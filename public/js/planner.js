(function (root) {
  const K = () => root.RouteKit;
  const round = (n, d = 2) => { const m = 10 ** d; return Math.round(n * m) / m; };
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const num = (v, d) => (isFinite(Number(v)) ? Number(v) : d);
  const normAngle = (a) => {
    const x = (((Number(a) || 0) % 360) + 360) % 360;
    const r = Math.round(x * 10) / 10;
    return r >= 360 ? 0 : r;
  };

  function defaultSettings() {
    return {
      cameraId: 'm3e-wide',
      customCamera: { sensorW: 13.2, sensorH: 8.8, focal: 8.8, imgW: 5472, imgH: 3648, photoMB: 15, lensCount: 1 },
      autoFlightSpeed: 5,
      takeOffSecurityHeight: 20,
      globalTransitionalSpeed: 10,
      finishAction: 'goHome',
      exitOnRCLost: 'executeLostAction',
      executeRCLostAction: 'goBack',
      heightMode: 'relativeToStartPoint',
      droneEnum: 77, droneSub: 0, payloadEnum: 66, payloadSub: 0, payloadLensIndex: 'wide',
      enduranceMin: 45, batteryReserve: 20,
      takeoff: null,
    };
  }

  function normalizeWaypoint(wp) {
    return {
      lat: num(wp.lat, 0),
      lng: num(wp.lng, 0),
      alt: Math.max(1, num(wp.alt, 100)),
      speed: num(wp.speed, 0) > 0 ? num(wp.speed, 5) : 0,
      headingMode: wp.headingMode === 'fixed' ? 'fixed' : 'followWayline',
      headingAngle: num(wp.headingAngle, 0),
      stop: wp.stop !== false,
      gimbalPitch: wp.gimbalPitch == null || wp.gimbalPitch === '' ? null : clamp(num(wp.gimbalPitch, -90), -90, 30),
      actions: Array.isArray(wp.actions) ? wp.actions.filter((a) => a && typeof a.func === 'string').map((a) => Object.assign({}, a)) : [],
      role: ['survey', 'boundary', 'orbit', 'hand', 'transit'].includes(wp.role) ? wp.role : 'hand',
      photoCount: num(wp.photoCount, 0) > 0 ? num(wp.photoCount, 1) : undefined,
    };
  }

  // ---------------------------------------------------------------- actions

  // Returns per-waypoint resolved action lists: inserts implicit gimbalRotate when gimbalPitch changes.
  function resolveRouteActions(route) {
    const wps = (route && route.waypoints) || [];
    const out = [];
    let pitch = null;
    for (let i = 0; i < wps.length; i++) {
      const wp = wps[i];
      const list = [];
      if (wp.gimbalPitch != null && isFinite(wp.gimbalPitch) && (pitch === null || Math.abs(pitch - wp.gimbalPitch) > 0.05)) {
        list.push({ func: 'gimbalRotate', pitch: wp.gimbalPitch, yawEnable: false, yaw: 0, yawBase: 'aircraft', time: 0.5 });
        pitch = wp.gimbalPitch;
      }
      for (const a of wp.actions || []) {
        if (a.func === 'gimbalRotate' && a.pitch != null && isFinite(a.pitch)) pitch = a.pitch;
        list.push(a);
      }
      out.push(list);
    }
    return out;
  }

  function swingActions(suffix, tiltDeg) {
    const tilt = -clamp(num(tiltDeg, 45), 15, 80);
    const g = (pitch, yaw, yawEnable, time) => ({ func: 'gimbalRotate', pitch, yaw, yawEnable, yawBase: 'aircraft', time });
    return [
      g(-90, 0, false, 0.5), { func: 'takePhoto', suffix: suffix + '_N' },
      g(tilt, 0, true, 0.5), { func: 'takePhoto', suffix: suffix + '_F' },
      g(tilt, 90, true, 0.5), { func: 'takePhoto', suffix: suffix + '_R' },
      g(tilt, 180, true, 0.6), { func: 'takePhoto', suffix: suffix + '_B' },
      g(tilt, -90, true, 0.5), { func: 'takePhoto', suffix: suffix + '_L' },
      g(tilt, 0, true, 0.4),
    ];
  }

  // Cross oblique: two crossing line sets; at each station the gimbal tilts sideways (right + left) to look at both sides,
  // plus an optional nadir shot. With the second line set rotated by the cross angle this yields 4 oblique directions.
  function crossActions(suffix, tiltDeg, shots) {
    const tilt = -clamp(num(tiltDeg, 45), 15, 80);
    const g = (pitch, yaw, yawEnable, time) => ({ func: 'gimbalRotate', pitch, yaw, yawEnable, yawBase: 'aircraft', time });
    const list = [
      g(tilt, 90, true, 0.5), { func: 'takePhoto', suffix: suffix + '_R' },
      g(tilt, -90, true, 0.5), { func: 'takePhoto', suffix: suffix + '_L' },
    ];
    if (shots === 'sides') list.push(g(tilt, 0, true, 0.4));
    else list.push(g(-90, 0, true, 0.5), { func: 'takePhoto', suffix: suffix + '_N' });
    return list;
  }

  // ---------------------------------------------------------------- survey

  function longestEdgeAngle(polyLatLng) {
    let best = -1, angle = 0;
    const n = polyLatLng.length;
    for (let i = 0; i < n; i++) {
      const a = polyLatLng[i], b = polyLatLng[(i + 1) % n];
      const d = K().haversine(a, b);
      if (d > best) { best = d; angle = K().bearing(a, b); }
    }
    return angle;
  }

  function buildSurvey(params, settings) {
    const geo = K();
    const cam = K().getCamera(settings);
    const polygon = params.polygon || [];
    if (polygon.length < 3) throw new Error('请先绘制至少 3 个顶点的测区多边形');
    const alt = num(params.altitude, 0);
    if (!(alt >= 5 && alt <= 1500)) throw new Error('航高需在 5 ~ 1500 m 之间');
    const speed = clamp(num(params.speed, 5), 1, 15);
    const fwd = clamp(num(params.forwardOverlap, 80), 10, 95) / 100;
    const side = clamp(num(params.sideOverlap, 70), 10, 95) / 100;
    const obliqueMode = ['nadir', 'fiveLens', 'swing', 'cross'].includes(params.obliqueMode) ? params.obliqueMode : 'nadir';
    const isOblique = obliqueMode !== 'nadir';
    const tiltDeg = clamp(num(params.tiltDeg, 45), 15, 80);
    const crossAngle = clamp(num(params.crossAngle, 90), 30, 90);
    const crossShots = ['sides', 'sidesNadir', 'single'].includes(params.crossShots) ? params.crossShots : 'sidesNadir';
    // How oblique shots are aimed: 'aircraft' = rotate the aircraft nose (works with pitch-only gimbals, e.g. Mavic 4 Pro);
    // 'gimbal' = rotate the gimbal yaw (only for gimbals that support panning).
    const orientMode = params.orientMode === 'gimbal' ? 'gimbal' : 'aircraft';

    const fp = K().footprint(alt, cam);
    const photoSpacing = fp.along * (1 - fwd);
    const lineSpacing = fp.across * (1 - side);
    const gsd = K().gsdCm(alt, cam);
    if (photoSpacing < 0.2) throw new Error('拍照间距过小（' + photoSpacing.toFixed(2) + ' m），请提高航高或降低重叠率');
    if (lineSpacing < 0.2) throw new Error('航带间距过小（' + lineSpacing.toFixed(2) + ' m），请提高航高或降低旁向重叠率');

    let sLat = 0, sLng = 0;
    for (const p of polygon) { sLat += p.lat; sLng += p.lng; }
    const origin = { lat: sLat / polygon.length, lng: sLng / polygon.length };
    const pr = geo.makeProjection(origin);
    const polyXY = geo.ensureCCW(polygon.map((p) => pr.toXY(p)));
    const areaM2 = geo.polygonArea(polyXY);
    if (areaM2 < 10) throw new Error('测区面积过小');

    const warnings = [];

    // -------------------------------------------------- planning area with margin
    // `margin` = how far the photo-station grid extends OUTSIDE the polygon on every side (footprint adds half footprint).
    // Auto = half footprint for oblique modes. Grid points are kept by distance-to-polygon (no polygon offsetting),
    // so concave hand-drawn polygons and large margins work without geometric degeneration.
    const marginAuto = isOblique ? Math.max(fp.across, fp.along) / 2 : 0;
    let margin = params.margin === '' || params.margin == null ? marginAuto : clamp(num(params.margin, marginAuto), 0, 500);
    margin = Math.round(margin * 10) / 10;
    const acceptRadius = margin + fp.along / 2;

    const baseAngleDeg = params.angleDeg == null || params.angleDeg === '' ? longestEdgeAngle(polygon) : ((num(params.angleDeg, 0) % 360) + 360) % 360;
    const gridAngles = obliqueMode === 'cross' ? [baseAngleDeg, (baseAngleDeg + crossAngle) % 360] : [baseAngleDeg];

    const waypoints = [];
    const perTrigger = (obliqueMode === 'swing' || obliqueMode === 'cross') ? 1 : cam.lensCount;
    let stationNo = 0, surveyStations = 0, lineTotal = 0;
    const gridLineCounts = [];
    const gridStationCounts = [];

    for (const gridAngle of gridAngles) {
      const stationsBefore = surveyStations;
      const aRad = geo.rad(gridAngle);
      const sinA = Math.sin(aRad), cosA = Math.cos(aRad);
      const toGrid = (p) => ({ x: p.x * sinA + p.y * cosA, y: p.x * cosA - p.y * sinA });
      const fromGrid = (u, v) => ({ x: u * sinA + v * cosA, y: u * cosA - v * sinA });
      const rotPoly = polyXY.map(toGrid);
      let vMin = Infinity, vMax = -Infinity, uMin = Infinity, uMax = -Infinity;
      for (const p of rotPoly) {
        if (p.y < vMin) vMin = p.y;
        if (p.y > vMax) vMax = p.y;
        if (p.x < uMin) uMin = p.x;
        if (p.x > uMax) uMax = p.x;
      }

      // Lateral lines cover [vMin - margin, vMax + margin] evenly (actual spacing <= required => side overlap never drops).
      const vLo = vMin - margin, vHi = vMax + margin;
      const spanV = vHi - vLo;
      const nLines = spanV > 0.1 ? Math.max(2, Math.ceil(spanV / lineSpacing) + 1) : 1;
      if (nLines > 600) throw new Error('航带数量超过 600 条，请提高航高、增大旁向间距或减小测区外扩');
      const spacingEff = nLines > 1 ? spanV / nLines : 0;
      const uLo = uMin - acceptRadius, uHi = uMax + acceptRadius;

      // 1) Collect station runs in snake order (grid frame u,v); distance-to-polygon clipping is robust for concave polygons.
      const gridRuns = [];
      let flip = false, lineUsed = 0;
      for (let li = 0; li < nLines; li++) {
        const v = nLines === 1 ? (vLo + vHi) / 2 : vLo + spacingEff * (li + 0.5);
        const runs = [];
        let cur = null;
        for (let u = uLo; u <= uHi + 1e-6; u += photoSpacing) {
          const g = fromGrid(u, v);
          const valid = geo.pointInPolygon(g.x, g.y, polyXY) || geo.distanceToPolygonBoundary(g.x, g.y, polyXY) <= acceptRadius + 1e-6;
          if (valid) {
            if (!cur) { cur = { v, stations: [] }; runs.push(cur); }
            cur.stations.push({ u, v });
          } else {
            cur = null;
          }
        }
        if (!runs.length) continue;
        lineUsed++;
        for (const run of runs) {
          gridRuns.push({ stations: flip ? run.stations.slice().reverse() : run.stations });
          flip = !flip;
        }
      }
      if (!gridRuns.length) continue;
      lineTotal += lineUsed;
      gridLineCounts.push(lineUsed);

      const addWaypoint = (u, v, props) => {
        if (waypoints.length >= 12000) throw new Error('航点数量超过 12000，请提高航高、降低重叠率或减小测区外扩');
        const g = fromGrid(u, v);
        const ll = pr.toLatLng(g);
        waypoints.push(Object.assign({
          lat: round(ll.lat, 7), lng: round(ll.lng, 7), alt: round(alt, 1), speed,
          headingMode: 'followWayline', headingAngle: 0, stop: true, gimbalPitch: null, actions: [],
          role: 'survey', photoCount: perTrigger,
        }, props));
      };

      // 2) Build passes for this grid.
      // aircraft aim: oblique views are aimed by the aircraft nose (waypoint fixed heading) — no gimbal yaw needed.
      const aircraftAim = orientMode === 'aircraft' && (obliqueMode === 'swing' || obliqueMode === 'cross');
      const passList = [];
      if (obliqueMode === 'swing' && aircraftAim) {
        passList.push({ kind: 'nadir', tag: '_N', azimuth: null });
        passList.push({ kind: 'oblique', tag: '_F', azimuth: gridAngle });
        passList.push({ kind: 'oblique', tag: '_R', azimuth: gridAngle + 90 });
        passList.push({ kind: 'oblique', tag: '_B', azimuth: gridAngle + 180 });
        passList.push({ kind: 'oblique', tag: '_L', azimuth: gridAngle - 90 });
      } else if (obliqueMode === 'cross' && crossShots === 'single') {
        // One photo per waypoint: left/right obliques get one pass each (no nadir).
        // aircraft aim: separate fixed-heading passes; gimbal aim: separate gimbal-yaw passes.
        if (orientMode === 'aircraft') {
          passList.push({ kind: 'oblique', tag: '_R', azimuth: gridAngle + 90 });
          passList.push({ kind: 'oblique', tag: '_L', azimuth: gridAngle - 90 });
        } else {
          passList.push({ kind: 'gimbal-oblique', tag: '_R', yaw: 90 });
          passList.push({ kind: 'gimbal-oblique', tag: '_L', yaw: -90 });
        }
      } else if (obliqueMode === 'cross' && aircraftAim) {
        passList.push({ kind: 'oblique', tag: '_R', azimuth: gridAngle + 90, withNadir: crossShots === 'sidesNadir' });
        passList.push({ kind: 'oblique', tag: '_L', azimuth: gridAngle - 90 });
      } else {
        passList.push({ kind: 'single' });
      }

      for (const pass of passList) {
        if (pass.kind === 'oblique') {
          // Lead-in transit point so the aircraft has turned to the required heading before the first photo station
          // (fixed heading takes effect after a waypoint's actions).
          const run0 = gridRuns[0].stations;
          const first = run0[0];
          const sign = run0.length > 1 ? (Math.sign(run0[1].u - run0[0].u) || 1) : 1;
          const leadDist = Math.min(5, Math.max(1, photoSpacing / 2));
          addWaypoint(first.u - sign * leadDist, first.v, {
            headingMode: 'fixed', headingAngle: normAngle(pass.azimuth), stop: false,
            gimbalPitch: null, actions: [], role: 'transit', photoCount: undefined,
          });
        }
        for (const run of gridRuns) {
          for (let k = 0; k < run.stations.length; k++) {
            const st = run.stations[k];
            const isLast = k === run.stations.length - 1;
            const suffix = 'S' + (++stationNo);
            if (pass.kind === 'single') {
              if (obliqueMode === 'swing') addWaypoint(st.u, st.v, { stop: isLast, gimbalPitch: null, actions: swingActions(suffix, tiltDeg), role: 'survey' });
              else if (obliqueMode === 'cross') addWaypoint(st.u, st.v, { stop: isLast, gimbalPitch: null, actions: crossActions(suffix, tiltDeg, crossShots), role: 'survey' });
              else addWaypoint(st.u, st.v, { stop: isLast, gimbalPitch: -90, actions: [{ func: 'takePhoto', suffix }], role: 'survey' });
              surveyStations++;
            } else if (pass.kind === 'nadir') {
              addWaypoint(st.u, st.v, {
                stop: isLast, gimbalPitch: -90,
                actions: [{ func: 'takePhoto', suffix: suffix + pass.tag }], role: 'survey',
              });
              surveyStations++;
            } else if (pass.kind === 'gimbal-oblique') {
              const acts = [
                { func: 'gimbalRotate', pitch: -tiltDeg, yawEnable: true, yaw: pass.yaw, yawBase: 'aircraft', time: 0.5 },
                { func: 'takePhoto', suffix: suffix + pass.tag },
                { func: 'gimbalRotate', pitch: -tiltDeg, yawEnable: true, yaw: 0, yawBase: 'aircraft', time: 0.4 },
              ];
              addWaypoint(st.u, st.v, { headingMode: 'followWayline', headingAngle: 0, stop: isLast, gimbalPitch: null, actions: acts, role: 'survey' });
              surveyStations++;
            } else {
              const acts = [{ func: 'takePhoto', suffix: suffix + pass.tag }];
              if (pass.withNadir) {
                acts.push({ func: 'gimbalRotate', pitch: -90, yawEnable: false, yaw: 0, yawBase: 'aircraft', time: 0.5 });
                acts.push({ func: 'takePhoto', suffix: suffix + '_N' });
              }
              addWaypoint(st.u, st.v, {
                headingMode: 'fixed', headingAngle: normAngle(pass.azimuth),
                stop: isLast, gimbalPitch: -tiltDeg, actions: acts, role: 'survey',
              });
              surveyStations++;
            }
          }
        }
      }
      gridStationCounts.push(surveyStations - stationsBefore);
    }
    if (!waypoints.length) throw new Error('未能在测区内生成航线，请检查多边形');

    // -------------------------------------------------- boundary facade flight
    const b = params.boundary || {};
    let boundaryCount = 0;
    if (b.enabled) {
      const d = Math.max(1, num(b.dist, 30));
      const bAlt = num(b.altitude, alt) > 0 ? num(b.altitude, alt) : alt;
      const bPitch = clamp(num(b.pitch, -45), -90, 0);
      const bOv = clamp(num(b.overlap, 60), 10, 90) / 100;
      const offXY = geo.offsetPolygonInward(polyXY, d);
      if (!offXY) {
        warnings.push('边界立面补充航线生成失败：外扩距离 ' + d + ' m 相对测区过大或多边形过于狭长，已跳过');
      } else {
        const bFp = K().footprint(bAlt, cam);
        const bSpacing = Math.max(0.5, bFp.along * (1 - bOv));
        const res = geo.sampleClosedPolygon(offXY, bSpacing);
        const pts = res.points || [];
        if (pts.length > 3000) warnings.push('边界补充航线航点较多（' + pts.length + ' 个），请增大间距');
        for (let i = 0; i < pts.length && i < 3000; i++) {
          const p = pts[i];
          const ll = pr.toLatLng({ x: p.x, y: p.y });
          // inward = left normal of travel direction (polygon is CCW -> interior on left)
          const nx = -p.uy, ny = p.ux;
          const hdg = (geo.deg(Math.atan2(nx, ny)) + 360) % 360;
          waypoints.push({
            lat: round(ll.lat, 7), lng: round(ll.lng, 7), alt: round(bAlt, 1), speed,
            headingMode: 'fixed', headingAngle: round(hdg, 1),
            stop: true, gimbalPitch: bPitch,
            actions: [{ func: 'takePhoto', suffix: 'B' + (i + 1) }],
            role: 'boundary', photoCount: cam.lensCount,
          });
          boundaryCount++;
        }
      }
    }

    // -------------------------------------------------- warnings (photogrammetry best practice)
    if (fwd * 100 < 70) warnings.push('航向重叠率 ' + Math.round(fwd * 100) + '% 偏低：倾斜摄影建议 75%~80%，正射建议 ≥70%');
    if (side * 100 < 60) warnings.push('旁向重叠率 ' + Math.round(side * 100) + '% 偏低：倾斜摄影建议 65%~70%，正射建议 ≥60%');
    if (gsd > 5) warnings.push('地面分辨率 GSD≈' + gsd.toFixed(1) + ' cm/px 偏粗：倾斜摄影建模常用 1.5~5 cm/px');
    if (speed > 10) warnings.push('拍照航速 ' + speed + ' m/s 偏快，建议 ≤ 8 m/s 以减少运动模糊');
    if (alt < 50) warnings.push('航高低于 50 m，请注意起降安全与信号遮挡');
    if (alt > 500) warnings.push('航高超过 500 m，请确认符合当地空域法规');
    if (obliqueMode === 'swing') {
      if (orientMode === 'aircraft') warnings.push('单镜头五向（机头转向）：同一网格飞 5 遍——下视 1 遍 + 前/右/后/左倾斜 4 遍（机头分别朝 航线方向 / +90° / +180° / -90°，云台俯仰 -' + tiltDeg + '°），无需云台左右旋转，航点约为单遍的 5 倍');
      else warnings.push('单镜头摆动五向（云台偏航）：每个拍照点停稳后由云台依次转向 正下方 + 前/右/后/左（俯仰 -' + tiltDeg + '°）拍 5 张，需云台支持左右旋转');
    }
    if (obliqueMode === 'cross') {
      const singleTxt = '左斜、右斜各飞一遍，每个航点只拍 1 张（不含下视）';
      if (orientMode === 'aircraft') warnings.push('交叉倾斜（机头转向）：两组航线夹角 ' + crossAngle + '°，' + (crossShots === 'single' ? '左斜、右斜各飞一遍（机头分别朝 航线方向 ±90°，云台俯仰 -' + tiltDeg + '°），每个航点只拍 1 张，不含下视，得到 4 个倾斜方向' : '每条航线左右倾斜各飞一遍（机头分别朝 航线方向 ±90°，云台俯仰 -' + tiltDeg + '°）得到 4 个倾斜方向' + (crossShots === 'sides' ? '；不含下视' : '；右倾斜那遍加拍下视')) + '，无需云台左右旋转');
      else warnings.push('交叉倾斜（云台偏航）：两组航线夹角 ' + crossAngle + '°，' + (crossShots === 'single' ? singleTxt + '（云台偏航 ±90° + 俯仰 -' + tiltDeg + '° 分两遍）' : '每点云台偏航 ±90° + 俯仰 -' + tiltDeg + '° 拍 ' + (crossShots === 'sides' ? '左斜 + 右斜 2 张' : '右斜 + 左斜 + 下视 3 张')) + '，需云台支持左右旋转');
    }
    if (obliqueMode === 'fiveLens') warnings.push('五镜头相机模式：一次拍照触发 5 个镜头成像（含 4 个倾斜镜头），请按实际五镜头相机的倾斜角修改相机参数；主航线云台保持 -90° 下视');
    if (margin > 0.05) warnings.push('测区边界外扩 ' + round(margin, 1) + ' m：航线与拍照点网格在测区边界外各扩 ' + round(margin, 1) + ' m，像幅还会再向外延伸半个像幅，确保边界完整覆盖');
    if (b.enabled) warnings.push('边界立面补充航线：沿测区向内偏移 ' + Math.max(1, num(b.dist, 30)) + ' m 环绕飞行，以 ' + clamp(num(b.pitch, -45), -90, 0) + '° 俯仰朝内拍摄立面');
    if (cam.djiFly) warnings.push('DJI Fly 机型提示：DJI Fly 不支持 KML/KMZ 航线直接导入；手动打点单条 ≤200 个航点、悬停 ≤30 s；KMZ 导出将自动按 200 航点/条拆分');

    const totalTriggers = waypoints.reduce((acc, wp) => acc + (wp.actions || []).filter((a) => a.func === 'takePhoto').length, 0);
    const totalPhotos = waypoints.reduce((acc, wp) => acc + ((wp.actions || []).filter((a) => a.func === 'takePhoto').length * (wp.photoCount || cam.lensCount || 1)), 0);

    const meta = {
      kind: 'survey',
      obliqueMode,
      cameraName: cam.name,
      gsd: round(gsd, 2),
      altitude: alt,
      footprint: { across: round(fp.across, 1), along: round(fp.along, 1) },
      photoSpacing: round(photoSpacing, 1),
      lineSpacing: round(lineSpacing, 1),
      angleDeg: round(baseAngleDeg, 1),
      gridAngles: gridAngles.map((g) => round(g, 1)),
      gridLineCounts,
      gridStationCounts,
      tiltDeg: (obliqueMode === 'swing' || obliqueMode === 'cross') ? tiltDeg : null,
      orientMode: (obliqueMode === 'swing' || obliqueMode === 'cross') ? orientMode : null,
      crossAngle: obliqueMode === 'cross' ? crossAngle : null,
      crossShots: obliqueMode === 'cross' ? crossShots : null,
      margin: round(margin, 1),
      lineCount: lineTotal,
      surveyStations,
      boundaryStations: boundaryCount,
      triggers: totalTriggers,
      totalPhotos,
      areaM2: Math.round(areaM2),
      forwardOverlap: Math.round(fwd * 100),
      sideOverlap: Math.round(side * 100),
    };
    return { waypoints, meta, warnings, area: polygon.map((p) => ({ lat: p.lat, lng: p.lng })) };
  }

  // ---------------------------------------------------------------- orbit

  function buildOrbit(params, settings) {
    const geo = K();
    const cam = K().getCamera(settings);
    const center = params.center;
    if (!center || !isFinite(center.lat) || !isFinite(center.lng)) throw new Error('请先在地图上选择兴趣点（中心点）');
    const radius = num(params.radius, 0);
    if (!(radius >= 2 && radius <= 5000)) throw new Error('环绕半径需在 2 ~ 5000 m 之间');
    const alt = num(params.altitude, 0);
    if (!(alt >= 5 && alt <= 1500)) throw new Error('航高需在 5 ~ 1500 m 之间');
    const poiH = num(params.poiHeight, 0);
    const speed = clamp(num(params.speed, 5), 1, 15);
    let start = ((num(params.startAngle, 0) % 360) + 360) % 360;
    let end = num(params.endAngle, 360);
    let span = end - start;
    if (!(span > 0)) span = 360;
    if (span > 360) span = 360;
    const fullCircle = span >= 359.99;
    const arcLen = radius * geo.rad(span);
    let count = Math.round(num(params.count, 0));
    if (!(count >= 2)) count = Math.max(3, Math.ceil(arcLen / 15));
    count = clamp(count, 2, 360);
    if (fullCircle && count < 3) count = 3;
    const gimbalAuto = params.gimbalAuto !== false;
    const manualPitch = clamp(num(params.gimbalPitch, -30), -90, 30);

    const waypoints = [];
    const step = fullCircle ? span / count : span / (count - 1);
    for (let i = 0; i < count; i++) {
      const ang = (start + i * step) % 360;
      const pos = geo.destination(center, radius, ang);
      let hdg = (ang + 180) % 360;
      let pitch;
      if (gimbalAuto) {
        const vert = alt - poiH;
        pitch = -geo.deg(Math.atan2(vert, radius));
        pitch = clamp(round(pitch, 1), -90, 30);
      } else {
        pitch = manualPitch;
      }
      waypoints.push({
        lat: round(pos.lat, 7), lng: round(pos.lng, 7), alt: round(alt, 1), speed,
        headingMode: 'fixed', headingAngle: round(hdg, 1),
        stop: true, gimbalPitch: pitch,
        actions: [{ func: 'takePhoto', suffix: 'O' + (i + 1) }],
        role: 'orbit', photoCount: cam.lensCount,
      });
    }
    const warnings = [];
    const maxSpacing = count > 1 ? radius * geo.rad(step) : 0;
    if (maxSpacing > 40) warnings.push('相邻航点间距约 ' + maxSpacing.toFixed(0) + ' m，建议增加航点数（间距 10~20 m 效果更好）');
    const pitchAtPoint = -geo.deg(Math.atan2(alt - poiH, radius));
    if (pitchAtPoint > 10) warnings.push('兴趣点高于无人机（目标俯仰 ' + pitchAtPoint.toFixed(0) + '°），超过常规云台上限时请提高航高');
    if (cam.djiFly) warnings.push('DJI Fly 机型提示：DJI Fly 不支持 KML/KMZ 航线直接导入；手动打点单条 ≤200 个航点、悬停 ≤30 s；KMZ 导出将自动按 200 航点/条拆分');
    const meta = {
      kind: 'orbit',
      cameraName: cam.name,
      radius, altitude: alt, poiHeight: poiH,
      startAngle: round(start, 1), endAngle: round(start + span, 1), fullCircle,
      count, arcLength: round(arcLen, 1), spacing: round(maxSpacing, 1),
      gimbalAuto, gimbalPitch: gimbalAuto ? round(pitchAtPoint, 1) : manualPitch,
      triggers: count, totalPhotos: count * (cam.lensCount || 1),
    };
    return { waypoints, meta, warnings, poi: { lat: center.lat, lng: center.lng, radius } };
  }

  // ---------------------------------------------------------------- stats

  function actionTime(a) {
    switch (a.func) {
      case 'hover': return Math.max(0, num(a.time, 0));
      case 'gimbalRotate': return Math.max(0, num(a.time, 0.5));
      case 'takePhoto': return 1.0;
      case 'startRecord': return 1.0;
      case 'stopRecord': return 0.5;
      case 'rotateYaw': return Math.max(0.5, num(a.time, 1));
      default: return 0.5;
    }
  }

  function computeStats(route) {
    const geo = K();
    const s = (route && route.settings) || defaultSettings();
    const cam = K().getCamera(s);
    const wps = (route && route.waypoints) || [];
    const resolved = resolveRouteActions(route);
    const globalSpeed = num(s.autoFlightSpeed, 5) || 5;
    const takeoff = s.takeoff;
    let dist = 0, maxAlt = 0;
    for (const wp of wps) if (num(wp.alt, 0) > maxAlt) maxAlt = num(wp.alt, 0);
    // homogeneous altitude base for horizontal distance: distance is horizontal only
    for (let i = 0; i + 1 < wps.length; i++) dist += geo.haversine(wps[i], wps[i + 1]);

    let cruiseSec = 0, actionSec = 0, stopSec = 0, triggers = 0, images = 0, photoWaypoints = 0, hoverSec = 0;
    const singleLegDist = [];
    for (let i = 0; i < wps.length; i++) {
      const wp = wps[i];
      const spd = Math.max(0.5, num(wp.speed, 0) || globalSpeed);
      let legD = 0;
      if (i + 1 < wps.length) { legD = geo.haversine(wp, wps[i + 1]); cruiseSec += legD / spd; }
      singleLegDist.push(legD);
      let hadPhoto = false;
      for (const a of resolved[i]) {
        if (a.func === 'takePhoto') {
          triggers++;
          images += num(wp.photoCount, cam.lensCount || 1);
          hadPhoto = true;
        }
        if (a.func === 'hover') hoverSec += num(a.time, 0);
        actionSec += actionTime(a);
      }
      if (hadPhoto) photoWaypoints++;
      if (i + 1 < wps.length && wp.stop) stopSec += 1.5;
    }
    const routeTimeSec = cruiseSec + actionSec + stopSec;
    const secH = num(s.takeOffSecurityHeight, 20);
    const climbSec = wps.length ? secH / 3 + Math.max(0, maxAlt - secH) / 4 : 0;
    let returnSec;
    if (wps.length) {
      const last = wps[wps.length - 1];
      const retDist = takeoff ? geo.haversine(last, takeoff) : 0;
      returnSec = (takeoff ? retDist / globalSpeed : 0) + maxAlt / 4 + 10;
    } else returnSec = 0;
    const overheadSec = wps.length ? climbSec + returnSec : 0;
    const totalSec = routeTimeSec + overheadSec;
    const enduranceMin = Math.max(5, num(s.enduranceMin, cam.enduranceMin || 35));
    const reserve = clamp(num(s.batteryReserve, 20), 0, 60);
    const usableSec = Math.max(60, enduranceMin * 60 * (1 - reserve / 100));
    const batteries = wps.length ? Math.max(1, Math.ceil(totalSec / usableSec)) : 0;
    const batteryPct = wps.length ? (totalSec / (enduranceMin * 60)) * 100 : 0;
    const storageMB = images * num(cam.photoMB, 15);

    // cross-track / along-track effective coverage check for survey
    let coverage = null;
    const meta = route && route.meta;
    if (meta && meta.kind === 'survey' && meta.gsd) {
      coverage = { gsd: meta.gsd, altitude: meta.altitude };
    }
    return {
      waypointCount: wps.length,
      distanceM: round(dist, 0),
      routeTimeSec: Math.round(routeTimeSec),
      overheadSec: Math.round(overheadSec),
      totalSec: Math.round(totalSec),
      cruiseSec: Math.round(cruiseSec),
      actionSec: Math.round(actionSec),
      stopSec: Math.round(stopSec),
      hoverSec: Math.round(hoverSec),
      triggers, images, photoWaypoints,
      batteries, batteryPct: round(batteryPct, 0),
      storageMB: Math.round(storageMB),
      enduranceMin, reserve, maxAlt: round(maxAlt, 1),
      takeoffSet: !!takeoff,
      coverage,
    };
  }

  // ---------------------------------------------------------------- DJI Fly (consumer aircraft, e.g. Mavic 4 Pro)
  const DJI_FLY = { maxWaypoints: 200, minSpeed: 0.1, maxSpeed: 15, maxHoverSec: 30 };

  function djiFlyWarnings(route) {
    const cam = K().getCamera((route && route.settings) || {});
    if (!cam.djiFly) return [];
    const wps = (route && route.waypoints) || [];
    const out = [];
    if (wps.length > DJI_FLY.maxWaypoints) {
      out.push('DJI Fly 航点飞行单条航线最多 ' + DJI_FLY.maxWaypoints + ' 个航点（当前 ' + wps.length + ' 个）：导出 KMZ 时自动按 ' + DJI_FLY.maxWaypoints + ' 航点/条拆分；手动打点请分段规划或提高航高 / 降低重叠率');
    }
    const resolved = resolveRouteActions(route);
    let maxHover = 0;
    for (const list of resolved) {
      for (const a of list) if (a.func === 'hover') maxHover = Math.max(maxHover, num(a.time, 0));
    }
    if (maxHover > DJI_FLY.maxHoverSec) {
      out.push('悬停时间 ' + maxHover + ' s 超过 DJI Fly 航点悬停上限 ' + DJI_FLY.maxHoverSec + ' s，手动打点时请调整');
    }
    return out;
  }

  function formatDuration(sec) {
    sec = Math.max(0, Math.round(sec || 0));
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s2 = sec % 60;
    if (h > 0) return h + ' 小时 ' + m + ' 分';
    if (m > 0) return m + ' 分 ' + s2 + ' 秒';
    return s2 + ' 秒';
  }

  const api = {
    defaultSettings, normalizeWaypoint, resolveRouteActions, swingActions,
    buildSurvey, buildOrbit, computeStats, formatDuration, DJI_FLY, djiFlyWarnings,
  };
  root.RouteKit = root.RouteKit || {};
  Object.assign(root.RouteKit, api);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
