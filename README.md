> ⚠️ **Beta:** aún no está probado con proveedores ni agentes reales y no ha tenido auditoría externa. Mantén un límite de gasto en tu proveedor.

# Metoken

Contador de tokens en vivo para agentes de IA. Corre en tu equipo, sin dependencias y sin guardar prompts ni código.

## Empezar
Requiere Node 18 o superior.

```bash
npm start                 # abre http://127.0.0.1:4318
```

## Conectar Claude Code
En otra terminal (bash o zsh):

```bash
source examples/claude-code.sh
claude
```

## Seguridad y privacidad
Lee [SECURITY.md](SECURITY.md). En equipos compartidos define un token:

```bash
export METOKEN_TOKEN=$(node -p "crypto.randomUUID()")
npm start   # abre http://127.0.0.1:4318/?token=TU_TOKEN
```
Los agentes necesitan la misma variable. Para telemetría añade `OTEL_EXPORTER_OTLP_HEADERS="x-metoken-token=$METOKEN_TOKEN"` (en Codex y Gemini no lo he verificado).

## Conectar Codex CLI
En `~/.codex/config.toml`:

```toml
[otel]
log_user_prompt = false
exporter = { otlp-http = { endpoint = "http://127.0.0.1:4318/v1/logs", protocol = "json" } }
```

## Conectar Gemini CLI
En `~/.gemini/settings.json`:

```json
{ "telemetry": { "enabled": true, "target": "local", "otlpEndpoint": "http://127.0.0.1:4318", "otlpProtocol": "http", "logPrompts": false } }
```

## Costos y presupuesto
Codex y Gemini no aportan costo aquí. Crea `~/.metoken/prices.json` con USD por millón de tokens (usa los precios vigentes de tu proveedor) y reinicia:

```json
{ "nombre-del-modelo": { "input": 1, "output": 5, "cacheRead": 0.1, "cacheWrite": 1.25 } }
```

## Alertas y límite máximo
Copia `examples/limits.json` a `~/.metoken/limits.json` y ajusta las reglas: `period` (`day`, `month`, `session`, `total`), `metric` (`tokens`, `cost`), `max`, `warnAt`, `block` y, opcional, `tool`. Las reglas de costo necesitan costos reportados o `prices.json`.

### Proxy: el límite estricto
Apunta tu agente a metoken. Antes de enviar cada petición se reserva su costo posible; si no cabe en el presupuesto, responde **402** y no se envía.

| Proveedor | URL base |
|---|---|
| OpenAI | `http://127.0.0.1:4318/proxy/openai/v1` |
| OpenRouter | `http://127.0.0.1:4318/proxy/openrouter/v1` |
| Anthropic | `http://127.0.0.1:4318/proxy/anthropic` |
| Ollama (gratis) | `http://127.0.0.1:4318/proxy/ollama/v1` |

En Hermes: `hermes model`, opción de endpoint personalizado, y pega la URL base. Para Claude Code: `ANTHROPIC_BASE_URL=http://127.0.0.1:4318/proxy/anthropic`. Si usas el proxy, **no** actives a la vez el plugin o la telemetría de ese agente: se contaría dos veces.

- Otros proveedores compatibles: copia `examples/providers.json` a `~/.metoken/` y añádelos.
- Tu clave API pasa al proveedor y no se guarda.
- Si falta `max_tokens`, se fija en 4096.
- La entrada se estima (3 caracteres por token). Herramientas alojadas por el proveedor, historial guardado en su servidor o imágenes por URL pueden costar más de lo reservado.
- Se bloquean imágenes, audio, lotes y otras rutas sin control de costo.
- Avisos externos: `ALERT_WEBHOOK=https://...` (Slack o Discord).

### Modelos gratuitos y de pago
- **Gratuitos:** se cuentan, nunca se bloquean. Márcalos en `prices.json` con `"input": 0, "output": 0` (o usa nombres terminados en `:free`).
- **De pago:** usa reglas `metric: "cost"`. `period: "total"` funciona como saldo de fondos.
- **Sin precio:** si hay una regla de costo con `block`, se bloquean hasta que agregues `input` y `output` en `prices.json` y reinicies.

**El bloqueo solo funciona si el agente consulta a metoken.** No corta una respuesta en curso, así que el límite puede pasarse un poco. Si metoken está apagado se permite todo, salvo con `METOKEN_FAIL_CLOSED=1`.

### Hermes Agent
```bash
cp -r integrations/hermes/metoken ~/.hermes/plugins/
hermes plugins enable metoken
```
Reporta cada llamada y bloquea **herramientas**; las respuestas de texto del modelo siguen.

### Claude Code
En `~/.claude/settings.json` (usa la ruta absoluta):
```json
{ "hooks": {
  "UserPromptSubmit": [{ "hooks": [{ "type": "command", "command": "node /ruta/metoken/integrations/claude-code/guard.mjs" }] }],
  "PreToolUse": [{ "matcher": "*", "hooks": [{ "type": "command", "command": "node /ruta/metoken/integrations/claude-code/guard.mjs" }] }]
} }
```

### Otros agentes
Envía el consumo a `POST /v1/usage` y consulta `GET /v1/check?tool=X&session=Y` antes de cada llamada. Si `allowed` es `false`, detente.

## In English
Local, dependency-free live token counter for Claude Code, Codex CLI, Gemini CLI, or any script via `POST /v1/usage`. Run `npm start`, open http://127.0.0.1:4318.

## Conectar cualquier otro agente o script
```bash
curl http://127.0.0.1:4318/v1/usage -H 'content-type: application/json' \
  -d '{"tool":"mi-agente","model":"mi-modelo","input":1200,"output":300,"cost":0.004}'
```
Campos: `tool`, `session`, `model`, `input` (sin caché), `output`, `cacheRead`, `cacheWrite`, `cost` (USD), `ms`, `ts` (ISO 8601). Todos son opcionales.

## Datos y límites
- Se guardan en `~/.metoken/events.jsonl`.
- El costo es el que reporta la herramienta; con suscripción no equivale a tu factura.
- El puerto 4318 es el habitual de OTLP. Si está ocupado: `PORT=4400 npm start` (ajusta también el endpoint).

## Hoja de ruta
Proxy, lectura de logs locales, base de datos SQLite, resumen semanal automático y sincronización para equipos.

## Contribuir
Cada adaptador es una función en `src/core.js` que devuelve eventos con `normalize()`. Agrega una prueba y corre `npm test`.
