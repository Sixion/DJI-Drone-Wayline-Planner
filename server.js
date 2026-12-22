'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_DIR = path.join(ROOT, 'data', 'routes');
const PORT = parseInt(process.env.PORT, 10) || 5178;
const HOST = process.env.HOST || '127.0.0.1';
const MAX_BODY = 10 * 1024 * 1024;

fs.mkdirSync(DATA_DIR, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.map': 'application/json; charset=utf-8',
  '.kml': 'application/vnd.google-earth.kml+xml',
  '.txt': 'text/plain; charset=utf-8',
};

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(new Error('PAYLOAD_TOO_LARGE')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function validId(id) {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(id);
}

function routeFile(id) {
  return path.join(DATA_DIR, id + '.json');
}

function listRoutes() {
  let files = [];
  try { files = fs.readdirSync(DATA_DIR).filter((f) => f.endsWith('.json')); } catch (e) { files = []; }
  const routes = [];
  for (const f of files) {
    try {
      const r = JSON.parse(fs.readFileSync(path.join(DATA_DIR, f), 'utf8'));
      if (r && typeof r === 'object' && r.id) routes.push(r);
    } catch (e) { /* skip corrupted file */ }
  }
  routes.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  return routes;
}

async function handleApi(req, res, pathname) {
  if (req.method === 'GET' && pathname === '/api/routes') {
    return sendJson(res, 200, { routes: listRoutes() });
  }
  if (req.method === 'POST' && pathname === '/api/routes') {
    let route;
    try {
      const text = await readBody(req);
      route = JSON.parse(text);
    } catch (e) {
      return sendJson(res, 400, { error: e.message === 'PAYLOAD_TOO_LARGE' ? '保存内容过大' : '请求体不是有效的 JSON' });
    }
    if (!route || typeof route !== 'object' || !Array.isArray(route.waypoints)) {
      return sendJson(res, 400, { error: '航线数据格式错误：缺少 waypoints' });
    }
    const now = Date.now();
    if (!validId(route.id)) route.id = 'r_' + now.toString(36) + '_' + crypto.randomBytes(3).toString('hex');
    route.name = String(route.name || '未命名航线').slice(0, 120);
    route.createdAt = route.createdAt || now;
    route.updatedAt = now;
    try {
      fs.writeFileSync(routeFile(route.id), JSON.stringify(route, null, 2), 'utf8');
    } catch (e) {
      return sendJson(res, 500, { error: '写入文件失败：' + e.message });
    }
    return sendJson(res, 200, { route });
  }
  const m = /^\/api\/routes\/([^/]+)$/.exec(pathname);
  if (m && req.method === 'DELETE') {
    const id = decodeURIComponent(m[1]);
    if (!validId(id)) return sendJson(res, 400, { error: '无效的航线 ID' });
    try {
      fs.unlinkSync(routeFile(id));
    } catch (e) {
      return sendJson(res, 404, { error: '航线不存在' });
    }
    return sendJson(res, 200, { ok: true });
  }
  if (m && req.method === 'GET') {
    const id = decodeURIComponent(m[1]);
    if (!validId(id)) return sendJson(res, 400, { error: '无效的航线 ID' });
    try {
      const r = JSON.parse(fs.readFileSync(routeFile(id), 'utf8'));
      return sendJson(res, 200, { route: r });
    } catch (e) {
      return sendJson(res, 404, { error: '航线不存在' });
    }
  }
  return sendJson(res, 404, { error: '未知的 API 路径' });
}

function serveStatic(req, res, pathname) {
  let decoded;
  try { decoded = decodeURIComponent(pathname); } catch (e) { decoded = pathname; }
  if (decoded === '/' || decoded === '') decoded = '/index.html';
  const rel = path.normalize(decoded).replace(/^([/\\])+/, '');
  const filePath = path.join(PUBLIC_DIR, rel);
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403); res.end('Forbidden'); return;
  }
  fs.stat(filePath, (err, st) => {
    if (err || !st.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('404 Not Found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const type = MIME[ext] || 'application/octet-stream';
    const headers = { 'Content-Type': type, 'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600' };
    if (ext === '.js' || ext === '.css') headers['Cache-Control'] = 'no-cache';
    res.writeHead(200, headers);
    fs.createReadStream(filePath).pipe(res);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url.pathname);
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end('Method Not Allowed'); return; }
    return serveStatic(req, res, url.pathname);
  } catch (e) {
    try { sendJson(res, 500, { error: '服务器内部错误：' + e.message }); } catch (e2) { /* ignore */ }
  }
});

server.listen(PORT, HOST, () => {
  console.log('');
  console.log('  无人机航线规划 · 本地服务已启动');
  console.log('  地址:  http://' + (HOST === '0.0.0.0' ? 'localhost' : HOST) + ':' + PORT);
  console.log('  数据:  ' + DATA_DIR);
  console.log('  按 Ctrl+C 停止服务');
  console.log('');
});
server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') console.error('端口 ' + PORT + ' 已被占用，请设置环境变量 PORT 使用其他端口，例如：set PORT=5180 && npm start');
  else console.error(e);
  process.exit(1);
});
