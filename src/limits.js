const start = { day: d => d.setHours(0, 0, 0, 0), month: d => { d.setDate(1); return d.setHours(0, 0, 0, 0); } };

export function evaluate(events, rules, { tool, session, model, now = Date.now() } = {}) {
  const alerts = [], status = [];
  const last = events.findLast(e => (!tool || e.tool === tool) && (!session || e.session === session) && (!model || e.model === model));
  const free = last?.free || model?.endsWith(':free');
  let guardsMoney = false;
  for (const r of rules) {
    if (!['day', 'month', 'session', 'total'].includes(r.period) || !['tokens', 'cost'].includes(r.metric) || !(r.max > 0))
      throw new Error(`Regla no válida: ${r.name}`);
    if (r.tool && tool && r.tool !== tool) continue;
    if (r.period === 'session' && !session) continue;
    if (r.metric === 'cost' && r.block === true) guardsMoney = true;
    const from = start[r.period]?.(new Date(now)) ?? 0;
    let used = 0;
    for (const e of events) {
      if (Date.parse(e.ts) < from || (r.tool && e.tool !== r.tool) || (r.period === 'session' && e.session !== session)) continue;
      used += r.metric === 'cost' ? e.cost : e.input + e.output + e.cacheRead + e.cacheWrite;
    }
    const ratio = used / r.max;
    status.push({ name: r.name, metric: r.metric, used, max: r.max });
    if (ratio < Math.min(1, ...(r.warnAt ?? [0.8]))) continue;
    const exceeded = ratio >= 1;
    alerts.push({ name: r.name, exceeded, block: exceeded && r.block === true && !free,
      message: `${r.name}: ${Math.round(ratio * 100)} % (${+used.toFixed(4)} de ${r.max} ${r.metric === 'cost' ? 'USD' : 'tokens'})` });
  }
  // Sin precio no se puede proteger el presupuesto: se bloquea
  if (guardsMoney && last && !free && !last.cost && last.input + last.output > 0)
    alerts.push({ name: 'Sin precio', exceeded: false, block: true,
      message: `El modelo ${last.model} no tiene precio: agrégalo en prices.json (0 si es gratis)` });
  return { allowed: !alerts.some(a => a.block), alerts, status };
}
