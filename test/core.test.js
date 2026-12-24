import test from 'node:test';
import assert from 'node:assert';
import { normalize, fromOtlpLogs, toCsv } from '../src/core.js';

test('lee un api_request de Claude Code', () => {
  const attr = (key, v) => ({ key, value: { stringValue: v } });
  const [e] = fromOtlpLogs({ resourceLogs: [{ scopeLogs: [{ logRecords: [{ attributes: [
    attr('event.name', 'api_request'), attr('input_tokens', '10'), attr('output_tokens', '5')
  ] }] }] }] });
  assert.deepStrictEqual([e.tool, e.input, e.output], ['claude-code', 10, 5]);
});

test('descarta negativos y neutraliza fórmulas en CSV', () => {
  const e = normalize({ tool: '=1+1', input: -4 });
  assert.strictEqual(e.input, 0);
  assert.match(toCsv([e]), /"'=1\+1"/);
});

const otlp = attrs => ({ resourceLogs: [{ scopeLogs: [{ logRecords: [{ attributes:
  Object.entries(attrs).map(([key, v]) => ({ key, value: { stringValue: String(v) } })) }] }] }] });

test('Codex y Gemini no cuentan la caché dos veces', () => {
  const [c] = fromOtlpLogs(otlp({ 'event.name': 'codex.sse_event', 'event.kind': 'response.completed', input_token_count: 100, cached_token_count: 80, output_token_count: 5 }));
  const [g] = fromOtlpLogs(otlp({ 'event.name': 'gemini_cli.api_response', input_token_count: 50, cached_content_token_count: 20, output_token_count: 4, thoughts_token_count: 6 }));
  assert.deepStrictEqual([c.input, c.cacheRead, g.input, g.output], [20, 80, 30, 10]);
});

test('calcula costo con precios propios', () => {
  const [e] = fromOtlpLogs(otlp({ 'event.name': 'codex.sse_event', 'event.kind': 'response.completed', model: 'm', input_token_count: 1e6 }), { m: { input: 2, output: 8 } });
  assert.strictEqual(e.cost, 2);
});
