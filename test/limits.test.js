import test from 'node:test';
import assert from 'node:assert';
import { evaluate } from '../src/limits.js';
import { normalize, price } from '../src/core.js';

const events = [normalize({ tool: 'hermes', session: 's1', input: 90 })];
const rule = { name: 'r', period: 'session', metric: 'tokens', max: 100, block: true };

test('avisa antes del límite y bloquea al superarlo', () => {
  const warn = evaluate(events, [rule], { session: 's1' });
  assert.deepStrictEqual([warn.allowed, warn.alerts.length], [true, 1]);
  assert.strictEqual(evaluate(events, [{ ...rule, max: 90 }], { session: 's1' }).allowed, false);
  assert.strictEqual(evaluate(events, [{ ...rule, max: 90 }], { session: 'otra' }).allowed, true);
});

test('gratis no bloquea; sin precio sí; de pago respeta el saldo', () => {
  const money = [{ name: 's', period: 'total', metric: 'cost', max: 1, block: true }];
  const ev = (model, prices) => price(normalize({ model, input: 1e6, output: 1 }), prices);
  const paid = ev('caro', { caro: { input: 2, output: 2 } });
  const free = ev('libre', { libre: { input: 0, output: 0 } });
  assert.strictEqual(evaluate([paid], money).allowed, false);
  assert.strictEqual(evaluate([paid, free], money).allowed, true);
  assert.strictEqual(evaluate([ev('nuevo', {})], money).allowed, false);
});
