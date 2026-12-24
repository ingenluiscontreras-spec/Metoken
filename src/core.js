const val = v => v?.stringValue ?? v?.intValue ?? v?.doubleValue ?? v?.boolValue;
const num = x => (Number.isFinite(Number(x)) && Number(x) > 0 ? Number(x) : 0);
const str = (x, d) => String(x ?? d).slice(0, 120);

export function normalize(e) {
  e = e ?? {};
  return {
    ts: str(e.ts, new Date().toISOString()), tool: str(e.tool, 'desconocido'),
    session: str(e.session, '-'), model: str(e.model, '-'),
    input: num(e.input), output: num(e.output),
    cacheRead: num(e.cacheRead), cacheWrite: num(e.cacheWrite),
    cost: num(e.cost), ms: num(e.ms), free: e.free === true
  };
}

// Un adaptador por evento. Codex y Gemini incluyen la caché dentro de la entrada: se resta.
const adapters = {
  'claude_code.api_request': a => ({ tool: 'claude-code', session: a['session.id'],
    input: a.input_tokens, output: a.output_tokens, cacheRead: a.cache_read_tokens,
    cacheWrite: a.cache_creation_tokens, cost: a.cost_usd }),
  'codex.sse_event': a => a['event.kind'] === 'response.completed' && ({ tool: 'codex', session: a['conversation.id'],
    input: a.input_token_count - (a.cached_token_count || 0), output: a.output_token_count, cacheRead: a.cached_token_count }),
  'gemini_cli.api_response': a => ({ tool: 'gemini-cli', session: a['session.id'],
    input: a.input_token_count - (a.cached_content_token_count || 0),
    output: Number(a.output_token_count || 0) + Number(a.thoughts_token_count || 0), cacheRead: a.cached_content_token_count })
};
adapters.api_request = adapters['claude_code.api_request'];

export function fromOtlpLogs(body, prices = {}) {
  const out = [];
  for (const r of body?.resourceLogs ?? [])
    for (const s of r.scopeLogs ?? [])
      for (const log of s.logRecords ?? []) {
        const a = Object.fromEntries((log.attributes ?? []).map(k => [k.key, val(k.value)]));
        const found = adapters[a['event.name'] ?? log.body?.stringValue]?.(a);
        if (!found) continue;
        const e = normalize({ ...found, model: a.model, ts: a['event.timestamp'], ms: a.duration_ms });
        out.push(price(e, prices));
      }
  return out;
}

// Precios en USD por millón. Gratis: precios en 0 o modelo terminado en ":free"
export function price(e, prices) {
  const p = prices[e.model], keys = ['input', 'output', 'cacheRead', 'cacheWrite'];
  e.free = e.free || !e.cost && (e.model.endsWith(':free') || (p?.input === 0 && p?.output === 0 && !p.cacheRead && !p.cacheWrite));
  if (!e.cost && !e.free && p?.input >= 0 && p?.output >= 0) e.cost = keys.reduce((t, k) => t + e[k] * num(p[k] ?? p.input), 0) / 1e6;
  return e;
}

export function analyze(events) {
  const t = { requests: events.length, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 };
  for (const e of events) for (const k of ['input', 'output', 'cacheRead', 'cacheWrite', 'cost']) t[k] += e[k];
  const prompt = t.input + t.cacheRead + t.cacheWrite;
  t.tokens = prompt + t.output;
  t.cacheRate = prompt ? t.cacheRead / prompt : 0;
  const tips = [];
  if (prompt > 1e5 && t.cacheRate < 0.3) tips.push('Poca caché: mantén estable el inicio del contexto y evita cambiar de modelo a mitad de sesión.');
  if (t.requests && prompt / t.requests > 1e5) tips.push('Contexto muy grande por llamada: compacta o abre sesiones nuevas por tarea.');
  if (events.some(e => !e.cost && !e.free)) tips.push('Hay llamadas sin costo: agrega sus precios en prices.json.');
  return { ...t, tips };
}

export function toMarkdown(events) {
  const a = analyze(events), groups = {};
  for (const e of events) (groups[`${e.tool}, ${e.model}`] ??= []).push(e);
  const rows = Object.entries(groups).map(([k, v]) => { const g = analyze(v); return `| ${k.replace(/[|\r\n<>\[\]()`]/g, ' ')} | ${g.requests} | ${g.tokens} | ${g.cost.toFixed(4)} |`; });
  return ['# Reporte Metoken', '', `Tokens: ${a.tokens}. Costo estimado: US$ ${a.cost.toFixed(4)}. Caché: ${Math.round(a.cacheRate * 100)} %.`, '',
    '| Herramienta y modelo | Llamadas | Tokens | USD |', '|---|---|---|---|', ...rows, '', ...a.tips.map(x => `- ${x}`)].join('\n');
}

export function toCsv(events) {
  const cols = Object.keys(normalize());
  // La comilla inicial evita que Excel ejecute texto como fórmula
  const cell = v => `"${String(v).replace(/^([=+@\t\r]|-(?!$))/, "'$&").replace(/"/g, '""')}"`;
  return [cols.join(','), ...events.map(e => cols.map(c => cell(e[c])).join(','))].join('\n');
}
