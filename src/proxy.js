import { normalize, price } from './core.js';
import { evaluate } from './limits.js';

const BILLABLE = /\/(chat\/completions|completions|messages|responses|embeddings)$/;
const DEFAULT_MAX = 4096;

// Normaliza el consumo de los formatos OpenAI y Anthropic
export function readUsage(u, acc = {}) {
  if (!u) return acc;
  const cached = u.prompt_tokens_details?.cached_tokens ?? u.input_tokens_details?.cached_tokens;
  const input = u.prompt_tokens ?? u.input_tokens;
  if (input !== undefined) acc.input = input - (cached ?? 0);
  acc.output = u.completion_tokens ?? u.output_tokens ?? acc.output;
  acc.cacheRead = cached ?? u.cache_read_input_tokens ?? acc.cacheRead;
  acc.cacheWrite = u.cache_creation_input_tokens ?? acc.cacheWrite;
  acc.cost = u.cost ?? acc.cost;
  return acc;
}

export function createProxy({ providers, prices, events, rules, record }) {
  const pending = new Set(); // reservas de peticiones en curso

  return async function proxy(req, res, raw) {
    const fail = (code, message) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: { type: 'metoken', message } })); };
    const [, name, rest] = req.url.match(/^\/proxy\/([\w-]+)(\/.*)$/) ?? [];
    const provider = Object.hasOwn(providers, name ?? '') && providers[name];
    if (!provider) return fail(404, 'Proveedor no configurado');
    let target;
    try { target = new URL(provider.url + rest); } catch { return fail(400, 'Ruta no válida'); }
    const local = ['127.0.0.1', 'localhost'].includes(target.hostname);
    if (target.protocol !== 'https:' && !local) return fail(500, 'El proveedor debe usar https');
    const path = target.pathname;
    const billable = req.method === 'POST' && BILLABLE.test(path);
    if (req.method !== 'GET' && !billable && !path.endsWith('/count_tokens'))
      return fail(403, 'Ruta sin control de costo: bloqueada');

    let body, reservation;
    if (billable) {
      try { body = JSON.parse(raw); } catch { return fail(400, 'JSON no válido'); }
      const chat = path.endsWith('/chat/completions'), responses = path.endsWith('/responses');
      const key = responses ? 'max_output_tokens' : chat && name === 'openai' ? 'max_completion_tokens' : 'max_tokens';
      const limits = ['max_tokens', 'max_completion_tokens', 'max_output_tokens'];
      for (const k of limits) if (k in body && !(Number(body[k]) > 0)) delete body[k];
      let max = Math.max(0, ...limits.map(k => Number(body[k]) || 0));
      if (!path.endsWith('/embeddings') && !max) max = body[key] = DEFAULT_MAX;
      if (body.stream && (chat || path.endsWith('/completions'))) body.stream_options = { ...body.stream_options, include_usage: true };

      // Estimación prudente: 3 caracteres por token más la salida máxima
      reservation = price(normalize({ tool: req.headers['x-metoken-tool'] ?? name, session: req.headers['x-metoken-session', 'x-metoken-token', 'cookie', 'origin', 'referer'],
        model: body.model, input: Math.ceil(raw.length / 3), output: (Number(max) || 0) * Math.max(1, Number(body.n) || 1),
        free: provider.free === true }), prices);

      if (!reservation.free) {
        let list;
        try { list = rules(); } catch (err) { return fail(402, `limits.json no válido: ${err.message}`); }
        const blocking = list.filter(r => r.block === true && (!r.tool || r.tool === reservation.tool));
        if (blocking.some(r => r.metric === 'cost') && !reservation.cost)
          return fail(402, `Sin precio para ${reservation.model}: agrégalo en prices.json`);
        const { status } = evaluate([...events, ...pending, reservation], blocking, { tool: reservation.tool, session: reservation.session });
        const over = status.find(s => s.used > s.max);
        if (over) return fail(402, `Límite "${over.name}": esta petición podría superar ${over.max}. Reduce max_tokens o amplía el límite.`);
      }
      pending.add(reservation);
    }

    const headers = { ...req.headers };
    for (const h of ['host', 'connection', 'content-length', 'accept-encoding', 'x-metoken-tool', 'x-metoken-session']) delete headers[h];
    const abort = new AbortController();
    res.on('close', () => abort.abort());
    const usage = {};
    let ok = false, done = false;
    try {
      const up = await fetch(target, { method: req.method, headers, body: body ? JSON.stringify(body) : raw || undefined, signal: abort.signal, redirect: 'manual' });
      ok = up.ok;
      const type = up.headers.get('content-type') ?? 'application/json';
      res.writeHead(up.status, { 'content-type': type });
      const sse = type.includes('event-stream'), decoder = new TextDecoder();
      let text = '';
      const parse = s => { try { const j = JSON.parse(s); readUsage(j.usage ?? j.message?.usage ?? j.response?.usage, usage); } catch {} };
      for await (const chunk of up.body ?? []) {
        res.write(chunk);
        text += decoder.decode(chunk, { stream: true });
        if (sse) {
          const lines = text.split('\n'); text = lines.pop();
          for (const l of lines) if (l.startsWith('data:')) parse(l.slice(5));
        }
      }
      if (!sse) parse(text);
      done = true;
      res.end();
    } catch (err) {
      if (!res.headersSent) fail(502, `No se pudo contactar al proveedor: ${err.cause?.code ?? err.name}`);
      else res.end();
    } finally {
      if (reservation) {
        pending.delete(reservation);
        // Sin datos de consumo (corte o formato desconocido) se registra la reserva
        if (ok) record((!done || usage.output === undefined) && !path.endsWith('/embeddings') ? reservation
          : price(normalize({ ...reservation, input: 0, output: 0, cost: 0, ...usage, ts: undefined }), prices));
      }
    }
  };
}
