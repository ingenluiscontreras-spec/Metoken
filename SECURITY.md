# Seguridad y privacidad

## Datos
- **Se guarda** en `~/.metoken/events.jsonl`: fecha, herramienta, id de sesión, modelo, tokens, costo y duración.
- **No se guarda:** prompts, respuestas, código ni claves API. El proxy los procesa en memoria para reenviarlos.
- **Sale de tu equipo:** las peticiones del proxy hacia el proveedor que configures y, si defines `ALERT_WEBHOOK`, el nombre de la regla y las cifras de consumo. No hay telemetría propia.
- **Borrar todo:** detén metoken y elimina `events.jsonl`. Esto reinicia los límites.

## Protecciones
- Escucha solo en 127.0.0.1 y valida el encabezado Host.
- Las escrituras exigen JSON; el panel usa CSP y no interpreta datos como HTML.
- Token de acceso opcional (`METOKEN_TOKEN`).
- Archivos con permisos de solo propietario (Linux y macOS).
- Proveedores remotos solo por https.

## Límites conocidos
- Sin token, cualquier programa local puede leer las métricas o escribir datos falsos.
- El proxy no exige token. Cualquier programa local puede usarlo, con su propia clave API.
- Un agente con acceso a tu cuenta puede editar `limits.json`, borrar el historial o llamar directo al proveedor. **No es una barrera contra un agente malicioso**: usa también el tope de gasto del proveedor.
- Las reglas por `tool` o sesión dependen de lo que declare el cliente.
- No lo expongas a internet ni detrás de un proxy inverso.
- No ha tenido una auditoría externa.

## Reportar una vulnerabilidad
Usa la pestaña **Security → Report a vulnerability** del repositorio. No abras un issue público. El mantenedor debe activar esa opción en la configuración de GitHub.
