(function (root) {
  const K = () => root.RouteKit;

  function xmlEsc(s) {
    return String(s == null ? '' : s).replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));
  }

  function actionsText(wp) {
    const arr = wp.actions || [];
    if (!arr.length) return '';
    return arr.map((a) => {
      if (a.func === 'hover') return 'hover:' + a.time + 's';
      if (a.func === 'gimbalRotate') return 'gimbal(' + (a.pitch != null ? a.pitch : '') + (a.yawEnable ? ',' + a.yaw : '') + ')';
      if (a.func === 'takePhoto') return 'takePhoto' + (a.suffix ? ':' + a.suffix : '');
      return a.func;
    }).join(' | ');
  }

  function toKml(route) {
    const wps = route.waypoints || [];
    const out = [];
    out.push('<?xml version="1.0" encoding="UTF-8"?>');
    out.push('<kml xmlns="http://www.opengis.net/kml/2.2"><Document>');
    out.push('<name>' + xmlEsc(route.name || '航线') + '</name>');
    out.push('<Style id="wayline"><LineStyle><color>ff38cdf8</color><width>3</width></LineStyle></Style>');
    if (wps.length) {
      out.push('<Placemark><name>航线</name><styleUrl>#wayline</styleUrl><LineString><tessellate>1</tessellate><altitudeMode>relativeToGround</altitudeMode><coordinates>');
      out.push(wps.map((w) => w.lng.toFixed(7) + ',' + w.lat.toFixed(7) + ',' + Number(w.alt).toFixed(1)).join(' '));
      out.push('</coordinates></LineString></Placemark>');
    }
    if (Array.isArray(route.area) && route.area.length >= 3) {
      const ring = route.area.map((p) => p.lng.toFixed(7) + ',' + p.lat.toFixed(7) + ',0');
      ring.push(route.area[0].lng.toFixed(7) + ',' + route.area[0].lat.toFixed(7) + ',0');
      out.push('<Placemark><name>测区</name><Polygon><outerBoundaryIs><LinearRing><coordinates>' + ring.join(' ') + '</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>');
    }
    wps.forEach((w, i) => {
      const desc = ['高度: ' + w.alt + ' m', '速度: ' + (w.speed || route.settings.autoFlightSpeed) + ' m/s',
        '云台: ' + (w.gimbalPitch == null ? '-' : w.gimbalPitch + '°'), '动作: ' + (actionsText(w) || '-')].join('\n');
      out.push('<Placemark><name>WP' + (i + 1) + '</name><description>' + xmlEsc(desc) + '</description><Point><altitudeMode>relativeToGround</altitudeMode><coordinates>' +
        w.lng.toFixed(7) + ',' + w.lat.toFixed(7) + ',' + Number(w.alt).toFixed(1) + '</coordinates></Point></Placemark>');
    });
    out.push('</Document></kml>');
    return out.join('\n');
  }

  function toGeoJson(route) {
    const wps = route.waypoints || [];
    const features = [];
    if (wps.length) {
      features.push({
        type: 'Feature',
        properties: { name: route.name || '航线', kind: 'wayline', type: route.type || 'waypoint' },
        geometry: { type: 'LineString', coordinates: wps.map((w) => [w.lng, w.lat, Number(w.alt)]) },
      });
    }
    if (Array.isArray(route.area) && route.area.length >= 3) {
      const ring = route.area.map((p) => [p.lng, p.lat, 0]);
      ring.push([route.area[0].lng, route.area[0].lat, 0]);
      features.push({ type: 'Feature', properties: { name: '测区', kind: 'area' }, geometry: { type: 'Polygon', coordinates: [ring] } });
    }
    wps.forEach((w, i) => {
      features.push({
        type: 'Feature',
        properties: {
          name: 'WP' + (i + 1), index: i, kind: 'waypoint',
          altitude: Number(w.alt), speed: Number(w.speed) || Number(route.settings.autoFlightSpeed),
          gimbalPitch: w.gimbalPitch, headingMode: w.headingMode, headingAngle: w.headingAngle, stop: !!w.stop,
          role: w.role || 'hand', actions: actionsText(w),
        },
        geometry: { type: 'Point', coordinates: [w.lng, w.lat, Number(w.alt)] },
      });
    });
    return JSON.stringify({ type: 'FeatureCollection', name: route.name || 'wayline', features }, null, 2);
  }

  function csvCell(v) {
    const s = String(v == null ? '' : v);
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function toCsv(route) {
    const wps = route.waypoints || [];
    const gs = Number(route.settings.autoFlightSpeed) || 5;
    const header = ['index', 'lat', 'lng', 'alt_m', 'speed_mps', 'heading_mode', 'heading_deg', 'gimbal_pitch', 'stop', 'actions', 'role'];
    const rows = [header.join(',')];
    wps.forEach((w, i) => {
      rows.push([
        i + 1, w.lat.toFixed(7), w.lng.toFixed(7), w.alt, w.speed || gs,
        w.headingMode || 'followWayline', w.headingAngle != null ? w.headingAngle : '',
        w.gimbalPitch != null ? w.gimbalPitch : '', w.stop === false ? 0 : 1,
        actionsText(w), w.role || 'hand',
      ].map(csvCell).join(','));
    });
    return '\uFEFF' + rows.join('\r\n');
  }

  function toProjectJson(route) {
    return JSON.stringify(route, null, 2);
  }

  function normalizeRoute(raw) {
    if (!raw || typeof raw !== 'object') throw new Error('文件内容不是有效的航线数据');
    const def = K().defaultSettings();
    const settings = Object.assign(def, raw.settings || {});
    settings.customCamera = Object.assign({}, def.customCamera, (raw.settings && raw.settings.customCamera) || {});
    const waypoints = (Array.isArray(raw.waypoints) ? raw.waypoints : []).map((w) => K().normalizeWaypoint(w));
    const route = {
      id: typeof raw.id === 'string' ? raw.id : '',
      name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : '未命名航线',
      type: ['waypoint', 'survey', 'orbit'].includes(raw.type) ? raw.type : 'waypoint',
      author: raw.author || 'wayline-planner',
      createdAt: raw.createdAt || Date.now(),
      updatedAt: raw.updatedAt || Date.now(),
      settings,
      waypoints,
      area: Array.isArray(raw.area) ? raw.area.filter((p) => p && isFinite(p.lat) && isFinite(p.lng)).map((p) => ({ lat: Number(p.lat), lng: Number(p.lng) })) : null,
      poi: raw.poi && isFinite(raw.poi.lat) ? { lat: Number(raw.poi.lat), lng: Number(raw.poi.lng), radius: Number(raw.poi.radius) || 0 } : null,
      params: raw.params && typeof raw.params === 'object' ? raw.params : null,
      meta: raw.meta && typeof raw.meta === 'object' ? raw.meta : null,
      warnings: Array.isArray(raw.warnings) ? raw.warnings : [],
    };
    if (route.params && route.params.polygon && Array.isArray(route.params.polygon)) {
      route.params.polygon = route.params.polygon.filter((p) => p && isFinite(p.lat) && isFinite(p.lng)).map((p) => ({ lat: Number(p.lat), lng: Number(p.lng) }));
    }
    return route;
  }

  function importJson(text) {
    let data;
    try { data = JSON.parse(text); } catch (e) { throw new Error('JSON 解析失败：' + e.message); }
    return normalizeRoute(data);
  }

  const api = { toKml, toGeoJson, toCsv, toProjectJson, normalizeRoute, importJson, actionsText };
  root.RouteKit = root.RouteKit || {};
  Object.assign(root.RouteKit, api);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
