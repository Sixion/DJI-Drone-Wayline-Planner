(function (root) {
  const EARTH_R = 6371008.8;
  const M_PER_DEG_LAT = 110574;
  const M_PER_DEG_LNG = 111320;

  const rad = (d) => (d * Math.PI) / 180;
  const deg = (r) => (r * 180) / Math.PI;

  function normLng(d) {
    let x = ((d + 180) % 360 + 360) % 360 - 180;
    return x === -180 ? 180 : x;
  }

  function haversine(a, b) {
    const lat1 = rad(a.lat), lat2 = rad(b.lat);
    const dLat = lat2 - lat1;
    const dLng = rad(b.lng - a.lng);
    const s = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
    return 2 * EARTH_R * Math.asin(Math.min(1, Math.sqrt(s)));
  }

  function bearing(a, b) {
    const lat1 = rad(a.lat), lat2 = rad(b.lat);
    const dLng = rad(b.lng - a.lng);
    const y = Math.sin(dLng) * Math.cos(lat2);
    const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
    return (deg(Math.atan2(y, x)) + 360) % 360;
  }

  function destination(p, dist, brg) {
    const d = dist / EARTH_R, b = rad(brg);
    const lat1 = rad(p.lat), lng1 = rad(p.lng);
    const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(b));
    const lng2 = lng1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2));
    return { lat: deg(lat2), lng: normLng(deg(lng2)) };
  }

  // heading in degrees 0..360 (0 = north, clockwise) -> -180..180 for WPML
  function headingToWpml(h) {
    let x = ((h + 180) % 360 + 360) % 360 - 180;
    return x === -180 ? 180 : x;
  }

  // Local metric projection (equirectangular) centered on origin {lat,lng}
  function makeProjection(origin) {
    const kx = M_PER_DEG_LNG * Math.cos(rad(origin.lat));
    const ky = M_PER_DEG_LAT;
    return {
      toXY(latlng) { return { x: (latlng.lng - origin.lng) * kx, y: (latlng.lat - origin.lat) * ky }; },
      toLatLng(xy) { return { lat: origin.lat + xy.y / ky, lng: origin.lng + xy.x / kx }; },
    };
  }

  function pointInPolygon(x, y, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i].x, yi = poly[i].y, xj = poly[j].x, yj = poly[j].y;
      const intersect = ((yi > y) !== (yj > y)) && (x < ((xj - xi) * (y - yi)) / (yj - yi) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  }

  function signedArea(poly) {
    let a = 0;
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i], q = poly[(i + 1) % poly.length];
      a += p.x * q.y - q.x * p.y;
    }
    return a / 2;
  }

  function polygonArea(poly) { return Math.abs(signedArea(poly)); }

  function ensureCCW(poly) {
    return signedArea(poly) < 0 ? poly.slice().reverse() : poly.slice();
  }

  function polygonPerimeter(poly) {
    let s = 0;
    for (let i = 0; i < poly.length; i++) s += dist2(poly[i], poly[(i + 1) % poly.length]);
    return s;
  }

  function dist2(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }

  // Intersections of horizontal line y=v with polygon edges, returned as interior intervals [u1,u2] sorted ascending.
  function linePolygonIntervals(poly, v) {
    const xs = [];
    const n = poly.length;
    for (let i = 0; i < n; i++) {
      const a = poly[i], b = poly[(i + 1) % n];
      if ((a.y <= v && b.y > v) || (b.y <= v && a.y > v)) {
        const t = (v - a.y) / (b.y - a.y);
        xs.push(a.x + t * (b.x - a.x));
      }
    }
    xs.sort((p, q) => p - q);
    const segs = [];
    for (let i = 0; i + 1 < xs.length; i += 2) {
      if (xs[i + 1] - xs[i] > 0.05) segs.push([xs[i], xs[i + 1]]);
    }
    return segs;
  }

  // Inward offset of a CCW polygon (metric coords). Offset each edge to its left (interior) side.
  // Good for simple polygons with offset smaller than feature size; returns null if degenerate.
  function offsetPolygonInward(polyCCW, d) {
    const n = polyCCW.length;
    if (n < 3) return null;
    const lines = [];
    for (let i = 0; i < n; i++) {
      const p = polyCCW[i], q = polyCCW[(i + 1) % n];
      const dx = q.x - p.x, dy = q.y - p.y;
      const len = Math.hypot(dx, dy);
      if (len < 1e-6) return null;
      const nx = -dy / len, ny = dx / len; // left normal = inward for CCW
      lines.push({ px: p.x + nx * d, py: p.y + ny * d, dx, dy, nx, ny, len });
    }
    const out = [];
    for (let i = 0; i < n; i++) {
      const l1 = lines[(i - 1 + n) % n], l2 = lines[i];
      const cross = l1.dx * l2.dy - l1.dy * l2.dx;
      if (Math.abs(cross) < 1e-9) {
        const p = polyCCW[i];
        out.push({ x: p.x + ((l1.nx + l2.nx) / 2) * d, y: p.y + ((l1.ny + l2.ny) / 2) * d });
      } else {
        const t = ((l2.px - l1.px) * l2.dy - (l2.py - l1.py) * l2.dx) / cross;
        out.push({ x: l1.px + t * l1.dx, y: l1.py + t * l1.dy });
      }
    }
    for (const v of out) if (!isFinite(v.x) || !isFinite(v.y)) return null;
    const areaIn = Math.abs(signedArea(polyCCW));
    const areaOut = signedArea(out);
    if (areaOut <= 0 || areaOut > areaIn * 1.001 || areaOut < 1) return null;
    return out;
  }

  function distToSegment(px, py, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let t = len2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
  }

  // Minimum distance from a point to the polygon boundary (edges). Works for convex & concave polygons.
  function distanceToPolygonBoundary(x, y, poly) {
    let min = Infinity;
    const n = poly.length;
    for (let i = 0; i < n; i++) {
      const a = poly[i], b = poly[(i + 1) % n];
      const d = distToSegment(x, y, a.x, a.y, b.x, b.y);
      if (d < min) min = d;
    }
    return min;
  }

  // Sample points along a closed polyline (poly in XY, CCW).
  // Returns [{x,y,segIndex,dToSegEnd}] at roughly `spacing` apart, always includes the last vertex? No: closed loop,
  // points are spaced along the full perimeter, no duplicate of the start point.
  function sampleClosedPolygon(poly, spacing) {
    const perim = polygonPerimeter(poly);
    if (!(spacing > 0) || perim <= 0) return [];
    const count = Math.max(1, Math.round(perim / spacing));
    const step = perim / count;
    const pts = [];
    let target = 0, acc = 0, idx = 0;
    const n = poly.length;
    for (let i = 0; i < n && pts.length < count; i++) {
      const a = poly[i], b = poly[(i + 1) % n];
      const len = dist2(a, b);
      if (len < 1e-9) continue;
      while (target <= acc + len + 1e-9 && pts.length < count) {
        const t = (target - acc) / len;
        const tc = Math.max(0, Math.min(1, t));
        pts.push({ x: a.x + (b.x - a.x) * tc, y: a.y + (b.y - a.y) * tc, segIndex: i, ux: (b.x - a.x) / len, uy: (b.y - a.y) / len });
        target += step;
      }
      acc += len;
    }
    return { points: pts, perimeter: perim, step };
  }

  function centroid(poly) {
    let x = 0, y = 0;
    for (const p of poly) { x += p.x; y += p.y; }
    return { x: x / poly.length, y: y / poly.length };
  }

  const api = {
    EARTH_R, rad, deg, haversine, bearing, destination, headingToWpml,
    makeProjection, pointInPolygon, signedArea, polygonArea, ensureCCW, polygonPerimeter,
    linePolygonIntervals, offsetPolygonInward, distToSegment, distanceToPolygonBoundary, sampleClosedPolygon, centroid,
  };
  root.RouteKit = root.RouteKit || {};
  Object.assign(root.RouteKit, api);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
