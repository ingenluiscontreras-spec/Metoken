import test from 'node:test';
import assert from 'node:assert';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

test('el proxy cuenta, bloquea al agotar fondos y deja pasar lo gratis', async t => {
  let calls = 0;
  const upstream = http.createServer((req, res) => {
    calls++;
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end('data: {"choices":[],"usage":{"prompt_tokens":1000,"completion_tokens":500}}\n\ndata: [DONE]\n\n');
  }).listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-'));
  const save = (n, d) => fs.writeFileSync(path.join(dir, n), JSON.stringify(d));
  const url = `http://127.0.0.1:${upstream.address().port}`;
  save('providers.json', { pago: { url }, local: { url, free: true } });
  save('prices.json', { caro: { input: 1000, output: 1000 } });
  save('limits.json', { rules: [{ name: 'saldo', period: 'total', metric: 'cost', max: 2, block: true }] });
  const child = spawn(process.execPath, ['src/server.js'], { env: { ...process.env, METOKEN_DIR: dir, PORT: '4977' } });
  t.after(() => { child.kill(); upstream.close(); });
  await once(child.stdout, 'data');
  const ask = async (p, model) => {
    const r = await fetch(`http://127.0.0.1:4977/proxy/${p}/v1/chat/completions`, { method: 'POST',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model, stream: true, max_tokens: 500 }) });
    await r.text();
    return r.status;
  };
  assert.strictEqual(await ask('pago', 'caro'), 200);   // gasta 1,5 USD
  assert.strictEqual(await ask('pago', 'caro'), 402);   // ya no cabe
  assert.strictEqual(await ask('pago', 'sin-precio'), 402);
  assert.strictEqual(await ask('local', 'llama'), 200); // gratis
  assert.strictEqual(calls, 2);
});
