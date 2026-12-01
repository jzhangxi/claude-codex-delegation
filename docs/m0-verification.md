# Resultados de M0 (verificación en esta instalación)

Fecha: 2026-12-01. Cliente: aplicación de escritorio de Claude (pestaña Code), `permission_mode: auto`. Estado: **completo**. Statusline descartado por decisión de diseño.

## Hook PreToolUse (verificado)

El hook temporal (`spike/m0-hook.mjs`, matcher `Bash|Write|Edit`) se ejecutó en la sesión actual sin reiniciar.

Campos de la entrada (JSON por stdin): `session_id`, `transcript_path`, `cwd`, `scratchpad_dir`, `prompt_id`, `permission_mode`, `effort` (`{"level":"medium"}`), `hook_event_name`, `tool_name`, `tool_input`, `tool_use_id`, `agent_id`, `agent_type`.

- `tool_input.command` para Bash; `tool_input.file_path` para Write. Confirmado: las llamadas de Write y Bash llegan al hook.
- Las llamadas de Bash de un subagente también llegan, con `agent_id` y `agent_type` (por ejemplo `codex:codex-rescue`).
- El hook ve el comando original, no el reescrito por RTK (los dos hooks de `PreToolUse` reciben la misma entrada).
- **`effort.level` de la sesión de Claude llega al hook.** La especificación suponía que no se podía ver; sí se puede. La persona usuaria dice que no le importa el esfuerzo de su propia sesión, así que no se usa por ahora.
- Salida `deny` (`hookSpecificOutput.permissionDecision: "deny"` con `permissionDecisionReason`): **funciona**; el comando se bloquea y se muestra el motivo.
- Salida `ask` (`permissionDecision: "ask"` con `permissionDecisionReason`): **funciona incluso con `permission_mode: auto`**. La persona usuaria confirmó que vio la petición de confirmación al ejecutar `echo m0-ask`.

## Delegación a Codex (verificado)

`/codex:rescue` lanza, desde el subagente `codex:codex-rescue`, este comando de Bash:

```
node "C:/Users/Usuario/.claude/plugins/cache/openai-codex/codex/1.0.6/scripts/codex-companion.mjs" task "<prompt>"
```

- Subcomando: `task`. Sin `--effort`, `--model` ni `--write` cuando no se piden; es decir, se aplica `~/.codex/config.toml`.
- **El prompt completo va dentro del comando entre comillas.** Un parser que busque `--effort` en todo el texto puede dar falsos positivos si el prompt menciona esos textos. El parser (tarea 8) debe leer solo las opciones antes del texto del prompt.
- Subcomandos `review`, `adversarial-review`, `status`, `result` y `cancel`: no observados todavía.

## Statusline (descartado)

El `statusLine` temporal (`spike/m0-statusline.mjs`) **no se ejecutó** en la aplicación de escritorio: tras dos sesiones de escritorio (la de esta tarea y otra de prueba de la persona usuaria, ambas con el hook activo) no existe `~/.claude/m0-dump/statusline-latest.json`. La aplicación de escritorio no ejecuta el comando de statusline, y la entrada del hook no incluye `rate_limits`. Conclusión: **en el escritorio la cuota de Claude no llega de forma automática.** La persona usuaria no usa terminal, así que no se prueba ahí.

## Cuota de Claude: fuente adoptada

La herramienta de la aplicación `mcp__ccd_session_mgmt__get_usage` devuelve los límites del plan de Claude Code: ventana de 5 horas y semanal (`percentUsed`, `resetsAt` en ISO, `resetsIn`), además del uso de la ventana de contexto de la sesión. Valores observados el 2026-12-01: plan Pro, 5 h al 36 %, semanal al 15 %, `extraUsage.enabled: false`. La llama Claude, no un script ni un hook. Decisión: Claude la llama antes de delegar y pasa los valores a `agent-quota.mjs` con `--claude-5h`, `--claude-5h-resets`, `--claude-7d` y `--claude-7d-resets`. Se descartan el statusline y el snapshot. El hook solo lee la cuota de Codex.

## Estado final de M0

`settings.json` restaurado (idéntico a la copia `settings.json.bak-m0`) y volcados borrados. Cambios en el diseño: ver el libro de registro (T5 reescrita, T13 sin `statusLine`, T12b pendiente).
