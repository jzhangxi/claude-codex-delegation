# claude-codex-delegation

Reglas, hook y scripts para que Claude Code delegue trabajo en Codex sin gastar cuota a ciegas.

Requiere Node 24.15 o superior, Claude Code y el plugin de Codex para Claude Code.

## Instalar o actualizar

El mismo comando sirve para las dos cosas. Muestra los cambios y pide confirmación; `--dry-run` los muestra sin aplicar nada.

```powershell
npx -y github:jzhangxi/claude-codex-delegation#main
```

Después, abre una sesión nueva de Claude Code.

## Ver qué versión está instalada

```powershell
npx -y github:jzhangxi/claude-codex-delegation#main --status
```

Muestra la versión instalada, la del paquete descargado y lo que cambiaría al actualizar. No escribe nada.

## Desinstalar

```powershell
npx -y github:jzhangxi/claude-codex-delegation#main --uninstall
```

Retira solo lo que instaló. Las copias `.bak-*` que se crearon al instalar o actualizar se conservan.

## Qué instala en `~/.claude`

| Elemento | Para qué |
|---|---|
| `CODEXDELEGATION.md` y la línea `@CODEXDELEGATION.md` en `CLAUDE.md` | Reglas de cuándo y cómo delegar |
| Un hook `PreToolUse` en `settings.json` | Pide confirmación o bloquea lanzamientos de Codex |
| `claude-codex-delegation/` | El hook, `agent-quota.mjs` (cuota) y `watch-job.mjs` (vigilante de tareas) |

## Cuándo pide confirmación

- Modelo que no sea de las familias `sol`, `terra`, `luna` o `spark`, o esfuerzo `xhigh`, `max` o `ultra`.
- Cuota de Codex por debajo del 15 %.
- Otra tarea de Codex en segundo plano en el mismo repositorio.
- Activar la revisión automática de Codex.

Bloquea la cuarta ronda de revisión y los alias `sol`, `astra`, `terra` y `luna`, que Codex rechaza con cuenta ChatGPT.

## Desarrollo

```powershell
node --test
```
