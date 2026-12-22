(function (root) {
  // DJI WPML (waypoint template) generator based on DJI Cloud API WPML spec (namespace 1.0.2).
  const NS = 'http://www.dji.com/wpmz/1.0.2';
  const K = () => root.RouteKit;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));
  }

  function fx(n, d = 2) {
    const v = Number(n);
    if (!isFinite(v)) return '0';
    return String(parseFloat(v.toFixed(d)));
  }

  function coord(wp) {
    return wp.lng.toFixed(7) + ',' + wp.lat.toFixed(7);
  }

  function waypointSpeed(route, wp) {
    const s = route.settings || {};
    const spd = Number(wp.speed) > 0 ? Number(wp.speed) : Number(s.autoFlightSpeed) || 5;
    return Math.max(1, Math.min(15, spd));
  }

  function headingParamXml(wp) {
    const geo = K();
    const fixed = wp.headingMode === 'fixed';
    const angle = geo.headingToWpml(Number(wp.headingAngle) || 0);
    return [
      '<wpml:waypointHeadingParam>',
      '<wpml:waypointHeadingMode>' + (fixed ? 'fixed' : 'followWayline') + '</wpml:waypointHeadingMode>',
      '<wpml:waypointHeadingAngle>' + fx(angle, 1) + '</wpml:waypointHeadingAngle>',
      '<wpml:waypointPoiPoint>0.000000,0.000000,0.000000</wpml:waypointPoiPoint>',
      '<wpml:waypointHeadingPathMode>followBadArc</wpml:waypointHeadingPathMode>',
      '</wpml:waypointHeadingParam>',
    ].join('');
  }

  function turnParamXml(wp) {
    const stop = wp.stop !== false;
    return [
      '<wpml:waypointTurnParam>',
      '<wpml:waypointTurnMode>' + (stop ? 'toPointAndStopWithDiscontinuityCurvature' : 'toPointAndPassWithContinuityCurvature') + '</wpml:waypointTurnMode>',
      '<wpml:waypointTurnDampingDist>' + (stop ? '0' : '0.1') + '</wpml:waypointTurnDampingDist>',
      '</wpml:waypointTurnParam>',
    ].join('');
  }

  function actionParamXml(a, s) {
    const lens = esc(s.payloadLensIndex || 'wide');
    switch (a.func) {
      case 'takePhoto':
        return [
          '<wpml:payloadPositionIndex>0</wpml:payloadPositionIndex>',
          '<wpml:fileSuffix>' + esc(a.suffix || s.fileSuffix || 'photo') + '</wpml:fileSuffix>',
          '<wpml:useGlobalPayloadLensIndex>0</wpml:useGlobalPayloadLensIndex>',
          '<wpml:payloadLensIndex>' + lens + '</wpml:payloadLensIndex>',
        ].join('');
      case 'startRecord':
        return [
          '<wpml:payloadPositionIndex>0</wpml:payloadPositionIndex>',
          '<wpml:fileSuffix>' + esc(a.suffix || s.fileSuffix || 'video') + '</wpml:fileSuffix>',
          '<wpml:useGlobalPayloadLensIndex>0</wpml:useGlobalPayloadLensIndex>',
          '<wpml:payloadLensIndex>' + lens + '</wpml:payloadLensIndex>',
        ].join('');
      case 'stopRecord':
        return '<wpml:payloadPositionIndex>0</wpml:payloadPositionIndex>';
      case 'hover':
        return '<wpml:hoverTime>' + fx(Math.max(0.1, Number(a.time) || 1), 1) + '</wpml:hoverTime>';
      case 'gimbalRotate': {
        const pitchOn = a.pitch != null && isFinite(a.pitch);
        const yawOn = !!a.yawEnable && isFinite(a.yaw);
        return [
          '<wpml:payloadPositionIndex>0</wpml:payloadPositionIndex>',
          '<wpml:gimbalHeadingYawBase>' + esc(a.yawBase || 'aircraft') + '</wpml:gimbalHeadingYawBase>',
          '<wpml:gimbalRotateMode>absoluteAngle</wpml:gimbalRotateMode>',
          '<wpml:gimbalPitchRotateEnable>' + (pitchOn ? 1 : 0) + '</wpml:gimbalPitchRotateEnable>',
          '<wpml:gimbalPitchRotateAngle>' + (pitchOn ? fx(a.pitch, 1) : '0') + '</wpml:gimbalPitchRotateAngle>',
          '<wpml:gimbalRollRotateEnable>0</wpml:gimbalRollRotateEnable>',
          '<wpml:gimbalRollRotateAngle>0</wpml:gimbalRollRotateAngle>',
          '<wpml:gimbalYawRotateEnable>' + (yawOn ? 1 : 0) + '</wpml:gimbalYawRotateEnable>',
          '<wpml:gimbalYawRotateAngle>' + (yawOn ? fx(a.yaw, 1) : '0') + '</wpml:gimbalYawRotateAngle>',
          '<wpml:gimbalRotateTimeEnable>1</wpml:gimbalRotateTimeEnable>',
          '<wpml:gimbalRotateTime>' + fx(Math.max(0.1, Number(a.time) || 0.5), 1) + '</wpml:gimbalRotateTime>',
        ].join('');
      }
      case 'rotateYaw':
        return [
          '<wpml:payloadPositionIndex>0</wpml:payloadPositionIndex>',
          '<wpml:aircraftHeading>' + fx(K().headingToWpml(Number(a.heading) || 0), 1) + '</wpml:aircraftHeading>',
          '<wpml:aircraftPathMode>' + (a.pathMode === 'counterClockwise' ? 'counterClockwise' : 'clockwise') + '</wpml:aircraftPathMode>',
        ].join('');
      default:
        return '';
    }
  }

  const SUPPORTED = ['takePhoto', 'startRecord', 'stopRecord', 'hover', 'gimbalRotate', 'rotateYaw'];

  function actionGroupXml(actions, index, groupId, s) {
    const valid = (actions || []).filter((a) => SUPPORTED.includes(a.func));
    if (!valid.length) return { xml: '', groupCount: 0 };
    const parts = [];
    parts.push('<wpml:actionGroup>');
    parts.push('<wpml:actionGroupId>' + groupId + '</wpml:actionGroupId>');
    parts.push('<wpml:actionGroupStartIndex>' + index + '</wpml:actionGroupStartIndex>');
    parts.push('<wpml:actionGroupEndIndex>' + index + '</wpml:actionGroupEndIndex>');
    parts.push('<wpml:actionGroupMode>sequence</wpml:actionGroupMode>');
    parts.push('<wpml:actionTrigger><wpml:actionTriggerType>reachPoint</wpml:actionTriggerType></wpml:actionTrigger>');
    valid.forEach((a, i) => {
      parts.push('<wpml:action>');
      parts.push('<wpml:actionId>' + i + '</wpml:actionId>');
      parts.push('<wpml:actionActuatorFunc>' + a.func + '</wpml:actionActuatorFunc>');
      parts.push('<wpml:actionActuatorFuncParam>' + actionParamXml(a, s) + '</wpml:actionActuatorFuncParam>');
      parts.push('</wpml:action>');
    });
    parts.push('</wpml:actionGroup>');
    return { xml: parts.join('\n'), groupCount: 1 };
  }

  function globalHeightOf(route) {
    const wps = route.waypoints || [];
    if (!wps.length) return 100;
    const freq = new Map();
    for (const wp of wps) {
      const key = fx(wp.alt, 1);
      freq.set(key, (freq.get(key) || 0) + 1);
    }
    let best = null, n = -1;
    for (const [k, v] of freq) if (v > n) { best = k; n = v; }
    return Number(best);
  }

  function missionConfigXml(route, forWaylines) {
    const s = route.settings || {};
    const finishAction = ['goHome', 'noAction', 'autoLand', 'gotoFirstWaypoint'].includes(s.finishAction) ? s.finishAction : 'goHome';
    const exitMode = s.exitOnRCLost === 'goContinue' ? 'goContinue' : 'executeLostAction';
    const lostAction = ['goBack', 'landing', 'hover'].includes(s.executeRCLostAction) ? s.executeRCLostAction : 'goBack';
    const security = Math.max(1.2, Math.min(1500, Number(s.takeOffSecurityHeight) || 20));
    const trans = Math.max(1, Math.min(15, Number(s.globalTransitionalSpeed) || 10));
    const parts = [];
    parts.push('<wpml:missionConfig>');
    parts.push('<wpml:flyToWaylineMode>safely</wpml:flyToWaylineMode>');
    parts.push('<wpml:finishAction>' + finishAction + '</wpml:finishAction>');
    parts.push('<wpml:exitOnRCLost>' + exitMode + '</wpml:exitOnRCLost>');
    parts.push('<wpml:executeRCLostAction>' + lostAction + '</wpml:executeRCLostAction>');
    parts.push('<wpml:takeOffSecurityHeight>' + fx(security, 1) + '</wpml:takeOffSecurityHeight>');
    parts.push('<wpml:globalTransitionalSpeed>' + fx(trans, 1) + '</wpml:globalTransitionalSpeed>');
    const dEnum = s.droneEnum === '' || s.droneEnum == null ? NaN : parseInt(s.droneEnum, 10);
    const pEnum = s.payloadEnum === '' || s.payloadEnum == null ? NaN : parseInt(s.payloadEnum, 10);
    if (isFinite(dEnum)) {
      parts.push('<wpml:droneInfo>');
      parts.push('<wpml:droneEnumValue>' + dEnum + '</wpml:droneEnumValue>');
      parts.push('<wpml:droneSubEnumValue>' + (parseInt(s.droneSub, 10) || 0) + '</wpml:droneSubEnumValue>');
      parts.push('</wpml:droneInfo>');
    }
    if (isFinite(pEnum)) {
      parts.push('<wpml:payloadInfo>');
      parts.push('<wpml:payloadEnumValue>' + pEnum + '</wpml:payloadEnumValue>');
      parts.push('<wpml:payloadSubEnumValue>' + (parseInt(s.payloadSub, 10) || 0) + '</wpml:payloadSubEnumValue>');
      parts.push('<wpml:payloadPositionIndex>0</wpml:payloadPositionIndex>');
      parts.push('</wpml:payloadInfo>');
    }
    parts.push('</wpml:missionConfig>');
    return parts.join('\n');
  }

  function templatePlacemarkXml(wp, i, actionsXml, gimbalPitch) {
    return [
      '<Placemark>',
      '<Point><coordinates>' + coord(wp) + '</coordinates></Point>',
      '<wpml:index>' + i + '</wpml:index>',
      '<wpml:executeHeight>' + fx(wp.alt, 1) + '</wpml:executeHeight>',
      '<wpml:waypointSpeed>' + fx(wp.speed, 1) + '</wpml:waypointSpeed>',
      headingParamXml(wp),
      turnParamXml(wp),
      '<wpml:useStraightLine>1</wpml:useStraightLine>',
      '<wpml:gimbalPitchAngle>' + fx(gimbalPitch, 1) + '</wpml:gimbalPitchAngle>',
      actionsXml || '',
      '</Placemark>',
    ].filter(Boolean).join('\n');
  }

  function waylinePlacemarkXml(wp, i, actionsXml) {
    return [
      '<Placemark>',
      '<Point><coordinates>' + coord(wp) + '</coordinates></Point>',
      '<wpml:index>' + i + '</wpml:index>',
      '<wpml:executeHeight>' + fx(wp.alt, 1) + '</wpml:executeHeight>',
      '<wpml:waypointSpeed>' + fx(wp.speed, 1) + '</wpml:waypointSpeed>',
      headingParamXml(wp),
      turnParamXml(wp),
      '<wpml:useStraightLine>1</wpml:useStraightLine>',
      actionsXml || '',
      '</Placemark>',
    ].filter(Boolean).join('\n');
  }

  function validate(route) {
    if (!route || !Array.isArray(route.waypoints) || route.waypoints.length === 0) return '航线为空，至少需要 1 个航点';
    if (route.waypoints.length > 65535) return '航点数量超过 WPML 上限 (65535)';
    for (let i = 0; i < route.waypoints.length; i++) {
      const wp = route.waypoints[i];
      if (!isFinite(wp.lat) || !isFinite(wp.lng) || Math.abs(wp.lat) > 90 || Math.abs(wp.lng) > 180) return '第 ' + (i + 1) + ' 个航点坐标无效';
      if (!(Number(wp.alt) >= 1)) return '第 ' + (i + 1) + ' 个航点高度无效（需 ≥ 1 m）';
    }
    return null;
  }

  function prepare(route) {
    const s = route.settings || {};
    const wps = route.waypoints || [];
    const resolved = K().resolveRouteActions(route);
    // normalize speeds onto a shallow copy
    const norm = wps.map((wp) => Object.assign({}, wp, { speed: waypointSpeed(route, wp) }));
    const actionGroups = [];
    let gid = 0;
    for (let i = 0; i < norm.length; i++) {
      const g = actionGroupXml(resolved[i], i, gid, s);
      actionGroups.push(g.xml);
      if (g.groupCount) gid++;
    }
    // Per-waypoint gimbal pitch for template.kml (gimbalPitchMode = usePointSetting).
    // Use explicit waypoint pitch, else the first pitch set by a gimbalRotate action at that waypoint;
    // transit waypoints / unset values inherit the next (else previous) defined pitch, default -90.
    const ownPitch = norm.map((wp, i) => {
      if (wp.gimbalPitch != null && isFinite(wp.gimbalPitch)) return Number(wp.gimbalPitch);
      for (const a of resolved[i] || []) {
        if (a.func === 'gimbalRotate' && a.pitch != null && isFinite(a.pitch)) return Number(a.pitch);
      }
      return null;
    });
    const pitchOut = new Array(norm.length);
    let next = null;
    for (let i = norm.length - 1; i >= 0; i--) {
      if (ownPitch[i] != null) next = ownPitch[i];
      pitchOut[i] = ownPitch[i] != null ? ownPitch[i] : next;
    }
    let prev = null;
    for (let i = 0; i < norm.length; i++) {
      if (pitchOut[i] != null) prev = pitchOut[i];
      else pitchOut[i] = prev != null ? prev : -90;
    }
    return { s, norm, actionGroups, globalHeight: globalHeightOf(route), pitchOut };
  }

  function buildTemplateXml(route) {
    const { s, norm, actionGroups, globalHeight, pitchOut } = prepare(route);
    const now = Date.now();
    const autoSpeed = Math.max(1, Math.min(15, Number(s.autoFlightSpeed) || 5));
    const out = [];
    out.push('<?xml version="1.0" encoding="UTF-8"?>');
    out.push('<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:wpml="' + NS + '">');
    out.push('<Document>');
    out.push('<wpml:author>' + esc(route.author || 'wayline-planner') + '</wpml:author>');
    out.push('<wpml:createTime>' + (route.createdAt || now) + '</wpml:createTime>');
    out.push('<wpml:updateTime>' + now + '</wpml:updateTime>');
    out.push(missionConfigXml(route, false));
    out.push('<Folder>');
    out.push('<wpml:templateType>waypoint</wpml:templateType>');
    out.push('<wpml:templateId>0</wpml:templateId>');
    out.push('<wpml:waylineCoordinateSysParam>');
    out.push('<wpml:coordinateMode>WGS84</wpml:coordinateMode>');
    out.push('<wpml:heightMode>relativeToStartPoint</wpml:heightMode>');
    out.push('<wpml:positioningType>GPS</wpml:positioningType>');
    out.push('</wpml:waylineCoordinateSysParam>');
    out.push('<wpml:autoFlightSpeed>' + fx(autoSpeed, 1) + '</wpml:autoFlightSpeed>');
    out.push('<wpml:globalHeight>' + fx(globalHeight, 1) + '</wpml:globalHeight>');
    out.push('<wpml:caliFlightEnable>0</wpml:caliFlightEnable>');
    out.push('<wpml:gimbalPitchMode>usePointSetting</wpml:gimbalPitchMode>');
    out.push('<wpml:globalWaypointHeadingParam>');
    out.push('<wpml:waypointHeadingMode>followWayline</wpml:waypointHeadingMode>');
    out.push('<wpml:waypointHeadingAngle>0</wpml:waypointHeadingAngle>');
    out.push('<wpml:waypointPoiPoint>0.000000,0.000000,0.000000</wpml:waypointPoiPoint>');
    out.push('<wpml:waypointHeadingPathMode>followBadArc</wpml:waypointHeadingPathMode>');
    out.push('</wpml:globalWaypointHeadingParam>');
    out.push('<wpml:globalWaypointTurnMode>toPointAndStopWithDiscontinuityCurvature</wpml:globalWaypointTurnMode>');
    out.push('<wpml:globalUseStraightLine>1</wpml:globalUseStraightLine>');
    for (let i = 0; i < norm.length; i++) out.push(templatePlacemarkXml(norm[i], i, actionGroups[i], pitchOut[i]));
    out.push('</Folder>');
    out.push('</Document>');
    out.push('</kml>');
    return out.join('\n');
  }

  function buildWaylinesXml(route) {
    const { s, norm, actionGroups } = prepare(route);
    const autoSpeed = Math.max(1, Math.min(15, Number(s.autoFlightSpeed) || 5));
    const out = [];
    out.push('<?xml version="1.0" encoding="UTF-8"?>');
    out.push('<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:wpml="' + NS + '">');
    out.push('<Document>');
    out.push(missionConfigXml(route, true));
    out.push('<Folder>');
    out.push('<wpml:templateId>0</wpml:templateId>');
    out.push('<wpml:executeHeightMode>relativeToStartPoint</wpml:executeHeightMode>');
    out.push('<wpml:waylineId>0</wpml:waylineId>');
    out.push('<wpml:autoFlightSpeed>' + fx(autoSpeed, 1) + '</wpml:autoFlightSpeed>');
    for (let i = 0; i < norm.length; i++) out.push(waylinePlacemarkXml(norm[i], i, actionGroups[i]));
    out.push('</Folder>');
    out.push('</Document>');
    out.push('</kml>');
    return out.join('\n');
  }

  function safeName(name) {
    const s = String(name || 'wayline').trim().replace(/[\\/:*?"<>|]+/g, '_').replace(/\s+/g, '_');
    return s || 'wayline';
  }

  function buildKmz(route) {
    const templateXml = buildTemplateXml(route);
    const waylinesXml = buildWaylinesXml(route);
    const bytes = K().zipStore([
      { name: 'wpmz/template.kml', data: templateXml },
      { name: 'wpmz/waylines.wpml', data: waylinesXml },
    ]);
    return { bytes, templateXml, waylinesXml, fileName: safeName(route.name) + '.kmz' };
  }

  // Split a route into balanced chunks of at most `maxWp` waypoints (DJI Fly allows 200 waypoints per waypoint mission).
  // Chunks are split evenly (e.g. 203 -> 102 + 101) so every sub-route has a similar flight time.
  function buildDjiFlyParts(route, maxWp) {
    const limit = Math.max(2, parseInt(maxWp, 10) || 200);
    const wps = route.waypoints || [];
    if (wps.length <= limit) return [Object.assign(buildKmz(route), { count: wps.length })];
    const base = safeName(route.name);
    const partCount = Math.ceil(wps.length / limit);
    const ranges = [];
    let start = 0;
    for (let i = 0; i < partCount; i++) {
      const remaining = wps.length - start;
      const remainingParts = partCount - i;
      let size = Math.ceil(remaining / remainingParts);
      if (remaining - size < remainingParts - 1) size = remaining - (remainingParts - 1); // keep >= 1 per remaining part
      ranges.push([start, start + size]);
      start += size;
    }
    return ranges.map(([a, b], i) => {
      const sub = Object.assign({}, route, {
        name: base + '-part' + (i + 1),
        waypoints: wps.slice(a, b),
      });
      return Object.assign(buildKmz(sub), { count: b - a, index: i + 1 });
    });
  }

  const api = { WPML_NS: NS, buildTemplateXml, buildWaylinesXml, buildKmz, buildDjiFlyParts, validate, safeName };
  root.RouteKit = root.RouteKit || {};
  Object.assign(root.RouteKit, api);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
