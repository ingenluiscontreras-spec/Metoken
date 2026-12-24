#!/usr/bin/env node
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import crypto from 'node:crypto';
import path from 'node:path';
import { normalize, fromOtlpLogs, toCsv, toMarkdown, price } from './core.js';
import { evaluate } from './limits.js';
import { createProxy } from './proxy.js';

const PORT = Number(process.env.PORT) || 4318;
const dir = process.env.METOKEN_DIR || path.join(os.homedir(), '.metoken');
const file = path.join(dir, 'events.jsonl');
fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
// Solo el propietario puede leer los datos (en Windows rigen los permisos de la carpeta)
fs.chmodSync(dir, 0o700);
if (fs.existsSync(file)) fs.chmodSync(file, 0o600);

const readJson = (name, fallback) => {
  try { return JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')); }
  catch (err) { if (err.code === 'ENOENT') return fallback; throw err; }
};
const providers = readJson('providers.json', JSON.parse(fs.readFileSync(new URL('../examples/providers.json', import.meta.url))));

// Se relee en cada consulta; una configuración rota bloquea y avisa
function check(query = {}) {
  try {
    const { rules = [] } = JSON.parse(fs.readFileSync(path.join(dir, 'limits.json'), 'utf8'));
    return evaluate(events, rules, query);
  } catch (err) {
    if (err.code === 'ENOENT') return { allowed: true, alerts: [] };
    const message = `limits.json no válido: ${err.message}`;
    return { allowed: false, alerts: [{ message, block: true }] };
  }
}
const seen = new Set();

let prices = {};
try { prices = JSON.parse(fs.readFileSync(path.join(dir, 'prices.json'), 'utf8')); }
catch (err) { if (err.code !== 'ENOENT') console.error('prices.json no válido:', err.message); }
const events = [];
if (fs.existsSync(file))
  for (const line of fs.readFileSync(file, 'utf8').split('\n'))
    if (line) try { events.push(price(normalize(JSON.parse(line)), prices)); } catch {}

const clients = new Set();
function add(list) {
  for (const e of list) {
    events.push(e);
    fs.appendFileSync(file, JSON.stringify(e) + '\n', { mode: 0o600 });
    for (const c of clients) c.write(`data: ${JSON.stringify(e)}\n\n`);
    for (const a of check(e).alerts) {
      const key = `${new Date().toDateString()}|${a.name}|${a.exceeded}|${e.session}`;
      if (seen.has(key)) continue;
      seen.add(key); console.warn('ALERTA', a.message);
      if (process.env.ALERT_WEBHOOK) fetch(process.env.ALERT_WEBHOOK, { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text: a.message, content: a.message }) }).catch(() => console.warn('No se pudo enviar el aviso'));
    }
  }
}

const proxy = createProxy({ providers, prices, events, record: e => add([e]), rules: () => readJson('limits.json', {}).rules ?? [] });
const page = new URL('../public/index.html', import.meta.url);
const TOKEN = process.env.METOKEN_TOKEN;
const digest = s => crypto.createHash('sha256').update(String(s)).digest();
const valid = s => crypto.timingSafeEqual(digest(s), digest(TOKEN));
const inline = fs.readFileSync(page, 'utf8').match(/<script type="module">([\s\S]*?)<\/script>/)[1];
const CSP = `default-src 'none'; script-src 'self' 'sha256-${digest(inline).toString('base64')}'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'`;
const send = (res, code, type, body) => { res.writeHead(code, { 'content-type': type }); res.end(body); };

http.createServer((req, res) => {
  // Solo nombres locales: evita ataques de DNS rebinding
  if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host ?? '')) return send(res, 403, 'text/plain', 'Prohibido');
  const url = req.url.split('?')[0];
  for (const [k, value] of Object.entries({ 'content-security-policy': CSP, 'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer', 'cache-control': 'no-store' })) res.setHeader(k, value);

  // El proxy usa la clave del propio cliente; el resto exige token si está definido
  if (TOKEN && !url.startsWith('/proxy/')) {
    const given = new URLSearchParams(req.url.split('?')[1]).get('token');
    if (url === '/' && given && valid(given)) {
      res.writeHead(302, { location: '/', 'set-cookie': `tv=${encodeURIComponent(TOKEN)}; HttpOnly; SameSite=Strict; Path=/` });
      return res.end();
    }
    const cookie = req.headers.cookie?.match(/(?:^|; )tv=([^;]*)/)?.[1];
    if (!valid(req.headers['x-metoken-token'] ?? '') && !(cookie && valid(cookie === encodeURIComponent(TOKEN) ? TOKEN : '')))
      return send(res, 401, 'text/plain', 'Token requerido');
  }

  if (url.startsWith('/proxy/')) {
    if (req.method === 'POST' && !req.headers['content-type']?.startsWith('application/json')) return send(res, 415, 'text/plain', 'Usa application/json');
    const chunks = []; let size = 0;
    req.on('data', d => { size += d.length; if (size > 2e7) req.destroy(); else chunks.push(d); });
    req.on('end', () => proxy(req, res, Buffer.concat(chunks).toString()).catch(err => { console.error(err.message); res.destroy(); }));
    return;
  }

  if (req.method === 'POST') {
    // Exigir JSON impide envíos silenciosos desde otras webs
    if (!req.headers['content-type']?.startsWith('application/json')) return send(res, 415, 'text/plain', 'Usa application/json');
    let raw = '';
    req.on('data', d => { raw += d; if (raw.length > 5e6) req.destroy(); });
    req.on('end', () => {
      try {
        const body = JSON.parse(raw);
        if (url === '/v1/logs') add(fromOtlpLogs(body, prices));
        else if (url === '/v1/usage') add([].concat(body).map(e => price(normalize(e), prices)));
        else return send(res, 404, 'application/json', '{}');
        send(res, 200, 'application/json', '{}');
      } catch { send(res, 400, 'text/plain', 'JSON no válido'); }
    });
    return;
  }

  if (url === '/') return send(res, 200, 'text/html; charset=utf-8', fs.readFileSync(page));
  if (url === '/report.csv') return send(res, 200, 'text/csv; charset=utf-8', toCsv(events));
  if (url === '/report.md') return send(res, 200, 'text/markdown; charset=utf-8', toMarkdown(events));
  if (url === '/core.js') return send(res, 200, 'text/javascript; charset=utf-8', fs.readFileSync(new URL('./core.js', import.meta.url)));
  if (url === '/v1/check') {
    const q = new URL(req.url, 'http://localhost').searchParams;
    return send(res, 200, 'application/json', JSON.stringify(check({ tool: q.get('tool'), session: q.get('session'), model: q.get('model') })));
  }
  if (url === '/stream') {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    res.write(`event: history\ndata: ${JSON.stringify(events)}\n\n`);
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return;
  }
  send(res, 404, 'text/plain', 'No existe');
}).listen(PORT, '127.0.0.1', () => console.log(`metoken en http://127.0.0.1:${PORT}`));
