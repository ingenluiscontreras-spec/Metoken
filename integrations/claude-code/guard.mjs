// Hook de Claude Code: salir con código 2 bloquea el prompt o la herramienta
let raw = '';
for await (const chunk of process.stdin) raw += chunk;
try {
  const q = new URLSearchParams({ tool: 'claude-code', session: JSON.parse(raw || '{}').session_id ?? '' });
  const res = await fetch(`${process.env.METOKEN_URL || 'http://127.0.0.1:4318'}/v1/check?${q}`, { signal: AbortSignal.timeout(1000), headers: { 'x-metoken-token': process.env.METOKEN_TOKEN ?? '' } });
  if (!res.ok) throw new Error('sin acceso');
  const r = await res.json();
  if (!r.allowed) { console.error('Límite de consumo: ' + r.alerts.filter(a => a.block).map(a => a.message).join('; ')); process.exitCode = 2; }
} catch {
  if (process.env.METOKEN_FAIL_CLOSED === '1') { console.error('metoken no responde'); process.exitCode = 2; }
}
