import test from 'node:test';
import assert from 'node:assert';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

test('token, Host, rutas disfrazadas y max_tokens nulo', async t => {
  let sent = '';
  const up = http.createServer((req, res) => { req.on('data', d => sent += d); req.on('end', () => res.end('{}')); }).listen(0, '127.0.0.1');
  await once(up, 'listening');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-'));
  fs.writeFileSync(path.join(dir, 'providers.json'), JSON.stringify({ p: { url: `http://127.0.0.1:${up.address().port}` } }));
  const child = spawn(process.execPath, ['src/server.js'], { env: { ...process.env, METOKEN_DIR: dir, PORT: '4978', METOKEN_TOKEN: 'secreto' } });
  t.after(() => { child.kill(); up.close(); });
  await once(child.stdout, 'data');
  const status = (p, { headers = {}, body, method = body ? 'POST' : 'GET' } = {}) => new Promise((ok, no) =>
    http.request({ port: 4978, host: '127.0.0.1', path: p, method, headers }, r => { r.resume(); r.on('end', () => ok(r.statusCode)); }).on('error', no).end(body));
  const json = { 'content-type': 'application/json' };
  assert.strictEqual(await status('/report.csv'), 401);
  assert.strictEqual(await status('/report.csv', { headers: { 'x-metoken-token': 'secreto' } }), 200);
  assert.strictEqual(await status('/', { headers: { host: 'malo.example' } }), 403);
  assert.strictEqual(await status('/proxy/p/v1/images/generations#/count_tokens', { headers: json, body: '{}' }), 403);
  await status('/proxy/p/v1/chat/completions', { headers: json, body: '{"model":"m","max_tokens":null}' });
  assert.match(sent, /"max_tokens":4096/);
});
