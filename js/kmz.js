(function (root) {
  // KMZ (ZIP) reader + WPML parser: merge several DJI WPML KMZ files into one waypoint list.
  const K = () => root.RouteKit;

  async function readZipEntries(input) {
    const u8 = input instanceof Uint8Array ? input : new Uint8Array(input);
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let eocd = -1;
    const stop = Math.max(0, u8.length - 22 - 65535);
    for (let i = u8.length - 22; i >= stop; i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('不是有效的 ZIP/KMZ 文件');
    const count = dv.getUint16(eocd + 10, true);
    let off = dv.getUint32(eocd + 16, true);
    const dec = new TextDecoder('utf-8');
    const entries = [];
    for (let n = 0; n < count; n++) {
      if (off + 46 > u8.length || dv.getUint32(off, true) !== 0x02014b50) throw new Error('ZIP 目录损坏');
      const method = dv.getUint16(off + 10, true);
      const compSize = dv.getUint32(off + 20, true);
      const nameLen = dv.getUint16(off + 28, true);
      const extraLen = dv.getUint16(off + 30, true);
      const commentLen = dv.getUint16(off + 32, true);
      const localOff = dv.getUint32(off + 42, true);
      const name = dec.decode(u8.subarray(off + 46, off + 46 + nameLen)).replace(/\\/g, '/');
      off += 46 + nameLen + extraLen + commentLen;
      if (name.endsWith('/')) continue;
      if (localOff + 30 > u8.length || dv.getUint32(localOff, true) !== 0x04034b50) throw new Error('ZIP 文件头损坏：' + name);
      const lNameLen = dv.getUint16(localOff + 26, true);
      const lExtraLen = dv.getUint16(localOff + 28, true);
      const dataStart = localOff + 30 + lNameLen + lExtraLen;
      const comp = u8.subarray(dataStart, dataStart + compSize);
      let data;
      if (method === 0) data = comp.slice();
      else if (method === 8) {
        if (typeof DecompressionStream === 'undefined') throw new Error('当前浏览器不支持解压 Deflate 压缩的 KMZ，请使用新版 Chrome / Edge');
        const stream = new Blob([comp]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
        data = new Uint8Array(await new Response(stream).arrayBuffer());
      } else {
        throw new Error('不支持的 ZIP 压缩方式 (' + method + ')：' + name);
      }
      entries.push({ name, data });
    }
    return entries;
  }

  function parseXml(text) {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) throw new Error('KMZ 内 XML 解析失败');
    return doc;
  }
  function byLocal(rootEl, name) {
    const out = [];
    const all = rootEl.getElementsByTagName('*');
    for (let i = 0; i < all.length; i++) if (all[i].localName === name) out.push(all[i]);
    return out;
  }
  function childByLocal(el, name) {
    for (let c = el.firstElementChild; c; c = c.nextElementSibling) if (c.localName === name) return c;
    return null;
  }
  function textOf(el, name, def) {
    const c = childByLocal(el, name);
    const v = c && c.textContent != null ? c.textContent.trim() : '';
    return v === '' ? def : v;
  }

  // Parse a DJI WPML KMZ (wpmz/waylines.wpml preferred, template.kml fallback) into waypoints of our route model.
  async function parseKmz(input) {
    const entries = await readZipEntries(input);
    const find = (re) => entries.find((e) => re.test(e.name));
    const tplE = find(/(^|\/)template\.kml$/i);
    const wlE = find(/(^|\/)waylines\.wpml$/i);
    if (!tplE && !wlE) throw new Error('KMZ 中没有 wpmz/template.kml 或 wpmz/waylines.wpml，可能不是 DJI WPML 航线文件');
    const dec = new TextDecoder('utf-8');
    const tplDoc = tplE ? parseXml(dec.decode(tplE.data)) : null;
    const wlDoc = wlE ? parseXml(dec.decode(wlE.data)) : null;

    const tplPitch = new Map();
    if (tplDoc) {
      for (const p of byLocal(tplDoc, 'Placemark')) {
        const idxEl = byLocal(p, 'index')[0];
        const idx = idxEl ? parseInt(idxEl.textContent, 10) : NaN;
        const ga = childByLocal(p, 'gimbalPitchAngle');
        if (isFinite(idx) && ga) tplPitch.set(idx, parseFloat(ga.textContent));
      }
    }

    const srcDoc = wlDoc || tplDoc;
    const waypoints = [];
    let counter = 0;
    for (const pm of byLocal(srcDoc, 'Placemark')) {
      const pt = byLocal(pm, 'Point')[0];
      const coordsEl = pt ? byLocal(pt, 'coordinates')[0] : null;
      if (!coordsEl) continue;
      const parts = coordsEl.textContent.trim().split(',').map(Number);
      const lng = parts[0], lat = parts[1];
      if (!isFinite(lat) || !isFinite(lng)) continue;
      const idxEl = byLocal(pm, 'index')[0];
      const idx = idxEl ? parseInt(idxEl.textContent, 10) : counter;
      const altEl = byLocal(pm, 'executeHeight')[0] || byLocal(pm, 'height')[0];
      const alt = altEl ? parseFloat(altEl.textContent) : 100;
      const spdEl = byLocal(pm, 'waypointSpeed')[0];
      const spd = spdEl ? parseFloat(spdEl.textContent) : 0;

      let headingMode = 'followWayline', headingAngle = 0;
      const hp = childByLocal(pm, 'waypointHeadingParam');
      if (hp) {
        const m = textOf(hp, 'waypointHeadingMode', 'followWayline');
        if (m === 'fixed' || m === 'smoothTransition') {
          headingMode = 'fixed';
          headingAngle = (((parseFloat(textOf(hp, 'waypointHeadingAngle', '0')) || 0) % 360) + 360) % 360;
        }
      }
      const tp = childByLocal(pm, 'waypointTurnParam');
      const turnMode = tp ? textOf(tp, 'waypointTurnMode', 'toPointAndStopWithDiscontinuityCurvature') : 'toPointAndStopWithDiscontinuityCurvature';
      const stop = !turnMode.startsWith('toPointAndPass');

      const actions = [];
      for (const ag of byLocal(pm, 'actionGroup')) {
        for (const act of byLocal(ag, 'action')) {
          const func = textOf(act, 'actionActuatorFunc', '');
          const param = childByLocal(act, 'actionActuatorFuncParam');
          if (!param) continue;
          if (func === 'takePhoto') actions.push({ func: 'takePhoto', suffix: textOf(param, 'fileSuffix', 'photo') });
          else if (func === 'startRecord') actions.push({ func: 'startRecord', suffix: textOf(param, 'fileSuffix', 'video') });
          else if (func === 'stopRecord') actions.push({ func: 'stopRecord' });
          else if (func === 'hover') actions.push({ func: 'hover', time: parseFloat(textOf(param, 'hoverTime', '1')) || 1 });
          else if (func === 'gimbalRotate') {
            const pitchOn = textOf(param, 'gimbalPitchRotateEnable', '0') === '1';
            const yawOn = textOf(param, 'gimbalYawRotateEnable', '0') === '1';
            actions.push({
              func: 'gimbalRotate',
              pitch: pitchOn ? (parseFloat(textOf(param, 'gimbalPitchRotateAngle', '0')) || 0) : null,
              yawEnable: yawOn,
              yaw: parseFloat(textOf(param, 'gimbalYawRotateAngle', '0')) || 0,
              yawBase: textOf(param, 'gimbalHeadingYawBase', 'aircraft'),
              time: parseFloat(textOf(param, 'gimbalRotateTime', '0.5')) || 0.5,
            });
          } else if (func === 'rotateYaw') {
            actions.push({ func: 'rotateYaw', heading: parseFloat(textOf(param, 'aircraftHeading', '0')) || 0, pathMode: textOf(param, 'aircraftPathMode', 'clockwise') });
          }
        }
      }

      let gimbalPitch = null;
      if (tplPitch.has(idx) && isFinite(tplPitch.get(idx))) gimbalPitch = tplPitch.get(idx);
      else {
        const ga = childByLocal(pm, 'gimbalPitchAngle');
        if (ga && isFinite(parseFloat(ga.textContent))) gimbalPitch = parseFloat(ga.textContent);
      }
      if (gimbalPitch == null) {
        const g0 = actions.find((a) => a.func === 'gimbalRotate' && a.pitch != null);
        if (g0) gimbalPitch = g0.pitch;
      }

      waypoints.push(K().normalizeWaypoint({
        lat, lng, alt, speed: spd > 0 ? spd : 0,
        headingMode, headingAngle, stop, gimbalPitch, actions, role: 'hand',
      }));
      counter++;
    }
    if (!waypoints.length) throw new Error('KMZ 中未找到可用航点');
    return { waypoints, hasTemplate: !!tplE, hasWaylines: !!wlE };
  }

  // Merge several KMZ buffers (sorted by file name, natural order) into one waypoint list.
  // items: [{ name, data: Uint8Array|ArrayBuffer }]
  async function mergeKmzBuffers(items) {
    const sorted = items.slice().sort((a, b) => String(a.name).localeCompare(String(b.name), 'zh-CN', { numeric: true }));
    const waypoints = [];
    const parts = [];
    for (let i = 0; i < sorted.length; i++) {
      const parsed = await parseKmz(sorted[i].data);
      const tag = i + 1;
      for (const wp of parsed.waypoints) {
        for (const a of wp.actions || []) {
          if ((a.func === 'takePhoto' || a.func === 'startRecord') && a.suffix) a.suffix = 'F' + tag + '_' + a.suffix;
        }
        waypoints.push(wp);
      }
      parts.push({ name: sorted[i].name, count: parsed.waypoints.length });
    }
    return { waypoints, parts };
  }

  const api = { readZipEntries, parseKmz, mergeKmzBuffers };
  root.RouteKit = root.RouteKit || {};
  Object.assign(root.RouteKit, api);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
