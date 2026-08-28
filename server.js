'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');

const ROOT = __dirname;
const PORT = Number(process.env.TAP_WAR_PORT || 4173);
const HOST = '0.0.0.0';
const rooms = new Map();
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8', '.png': 'image/png',
  '.mp3': 'audio/mpeg', '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8'
};

function json(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-length': Buffer.byteLength(body) });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => {
      body += chunk;
      if (body.length > 1_000_000) reject(new Error('Request too large'));
    });
    req.on('end', () => {
      try { resolve(body ? JSON.parse(body) : {}); }
      catch (e) { reject(new Error('Invalid JSON')); }
    });
    req.on('error', reject);
  });
}

function token() { return Array.from({ length: 28 }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join(''); }
function roomCode() {
  for (let attempt = 0; attempt < 50; attempt++) {
    const code = Array.from({ length: 6 }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join('');
    if (!rooms.has(code)) return code;
  }
  throw new Error('Could not allocate a room');
}

function addEvent(room, from, type, payload) {
  room.seq += 1;
  room.events.push({ seq: room.seq, from, type, payload, at: Date.now() });
  if (room.events.length > 500) room.events.splice(0, room.events.length - 500);
  room.touched = Date.now();
}

async function api(req, res, url) {
  if (req.method === 'POST' && url.pathname === '/api/create') {
    const code = roomCode(), hostToken = token();
    rooms.set(code, { code, hostToken, guestToken: null, seq: 0, events: [], touched: Date.now() });
    return json(res, 201, { code, token: hostToken, since: 0 });
  }

  if (req.method === 'POST' && url.pathname === '/api/join') {
    const body = await readBody(req);
    const code = String(body.code || '').trim().toUpperCase();
    const room = rooms.get(code);
    if (!room) return json(res, 404, { error: 'Room code not found' });
    if (room.guestToken) return json(res, 409, { error: 'Room is already full' });
    room.guestToken = token();
    addEvent(room, room.guestToken, 'peer-joined', {});
    return json(res, 200, { code, token: room.guestToken, since: room.seq });
  }

  if (req.method === 'POST' && url.pathname === '/api/event') {
    const body = await readBody(req);
    const room = rooms.get(String(body.code || '').toUpperCase());
    if (!room || ![room.hostToken, room.guestToken].includes(body.token)) return json(res, 404, { error: 'Room connection expired' });
    const allowed = new Set(['start', 'tap', 'charge', 'snapshot', 'announce', 'round-win', 'quit']);
    if (!allowed.has(body.type)) return json(res, 400, { error: 'Unsupported event' });
    addEvent(room, body.token, body.type, body.payload || {});
    if (body.type === 'quit' && body.token === room.guestToken) room.guestToken = null;
    res.writeHead(204, { 'cache-control': 'no-store' }); res.end(); return;
  }

  if (req.method === 'GET' && url.pathname === '/api/events') {
    const code = String(url.searchParams.get('code') || '').toUpperCase();
    const clientToken = String(url.searchParams.get('token') || '');
    const since = Number(url.searchParams.get('since') || 0);
    const room = rooms.get(code);
    if (!room || ![room.hostToken, room.guestToken].includes(clientToken)) return json(res, 404, { error: 'Room connection expired' });
    room.touched = Date.now();
    const events = room.events.filter(ev => ev.seq > since && ev.from !== clientToken).map(({ seq, type, payload }) => ({ seq, type, payload }));
    return json(res, 200, { since: room.seq, events });
  }

  return false;
}

function serve(res, pathname) {
  const requested = pathname === '/' ? '/index.html' : decodeURIComponent(pathname);
  const absolute = path.resolve(ROOT, '.' + requested);
  if (absolute !== ROOT && !absolute.startsWith(ROOT + path.sep)) return json(res, 403, { error: 'Forbidden' });
  fs.stat(absolute, (err, stat) => {
    if (err || !stat.isFile()) return json(res, 404, { error: 'Not found' });
    const ext = path.extname(absolute).toLowerCase();
    res.writeHead(200, {
      'content-type': types[ext] || 'application/octet-stream',
      'cache-control': ext === '.html' || ext === '.js' || ext === '.css' ? 'no-cache' : 'public, max-age=604800'
    });
    fs.createReadStream(absolute).pipe(res);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (url.pathname.startsWith('/api/')) {
    try { await api(req, res, url); }
    catch (e) { json(res, 400, { error: e.message || 'Request failed' }); }
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { error: 'Method not allowed' });
  serve(res, url.pathname);
});

setInterval(() => {
  const staleBefore = Date.now() - 1000 * 60 * 60 * 4;
  for (const [code, room] of rooms) if (room.touched < staleBefore) rooms.delete(code);
}, 1000 * 60 * 10).unref();

server.listen(PORT, HOST, () => {
  const local = `http://localhost:${PORT}`;
  const lan = [];
  for (const entries of Object.values(os.networkInterfaces())) for (const entry of entries || []) if (entry.family === 'IPv4' && !entry.internal) lan.push(`http://${entry.address}:${PORT}`);
  console.log('\nTAP WAR is ready.');
  console.log(`This computer: ${local}`);
  for (const address of lan) console.log(`Other device on the same Wi-Fi: ${address}`);
  console.log('\nKeep this window open while playing. Press Control+C to stop.\n');
  if (process.argv.includes('--open')) {
    const child = spawn('open', [local], { detached: true, stdio: 'ignore' });
    child.unref();
  }
});
