# Protocolo de calibración

Fuente: `docs/SPEC-DELEG-001.md`, secciones 8.2, 8.5, 8.7 y 11. Este protocolo se ejecuta antes del experimento (`experiment.md`).

## Objetivo

Medir el coste real, en cuota y en tokens, de una tarea pequeña y fija con cada nivel de esfuerzo de Codex. Hoy solo hay datos locales de `gpt-6.2-sol` con `low` (2 llamadas) y `medium` (495 llamadas). No hay datos de `high`, `xhigh`, `max`, `ultra` ni Astra.

Hasta que existan estas mediciones, toda petición de permiso para una configuración restringida dice **"coste no medido"**.

## Niveles a calibrar

| Tipo | Modelo | Esfuerzo | Condición |
|---|---|---|---|
| Permitido | `gpt-6.2-sol` | `low`, `medium`, `high` | Sin permiso especial |
| Restringido | `gpt-6.2-astra` (cualquier esfuerzo); cualquier modelo con `xhigh`, `max` o `ultra` | según el caso | Solo con permiso explícito de la persona usuaria, para esa tarea |

Se ejecuta **una tarea pequeña y fija por nivel permitido**. Los niveles restringidos (Astra, `xhigh`, `max`, `ultra`) se miden solo con permiso explícito. El permiso declara la tarea, el motivo, la configuración, el máximo de rondas y el coste esperado (aquí, "coste no medido"). Sin ese permiso no se ejecuta ningún nivel restringido. Un reintento con más esfuerzo requiere permiso nuevo.

## Preparación

1. Elegir la tarea fija: pequeña, con criterios de aceptación escritos y resultado comprobable. La misma tarea, con la misma base Git, para todos los niveles. La elige la persona usuaria; la especificación no fija ninguna.
2. Partir de la misma referencia Git en cada ejecución. Lanzar cada delegación desde la raíz Git del repositorio, con un escritor por repositorio.
3. Copiar `results-template.csv` a un archivo de resultados propio y añadir una fila por ejecución.

## Procedimiento por ejecución

1. **Refrescar el dato de Codex.** El dato de cuota de Codex solo se actualiza cuando Codex se ejecuta (se lee del último evento `token_count` de `~/.codex/sessions/**/rollout-*.jsonl`). Haz una llamada breve a Codex antes de medir, o anota que el dato es antiguo.
2. **Cuota antes.** Ejecutar `node ~/.claude/claude-codex-delegation/agent-quota.mjs --json` con las opciones `--claude-5h/--claude-7d` tomadas de `get_usage`. Anotar el porcentaje de Codex y de Claude y la antigüedad del dato. Si el dato es antiguo, déjalo escrito en el registro.
3. **Ejecutar** la tarea fija con el nivel a medir. Cronometrar el tiempo hasta aceptación (`tiempo_min`).
4. **Cuota después.** Repetir `node ~/.claude/claude-codex-delegation/agent-quota.mjs --json` con las opciones `--claude-5h/--claude-7d` tomadas de `get_usage` justo al terminar, con el mismo cuidado sobre la antigüedad del dato.
5. **Tokens.** Tomar los tokens de Codex de los registros de sesión (`~/.codex/sessions/**/rollout-*.jsonl`) y los de Claude de sus registros de sesión (o `ccusage`).
6. Anotar la fila en el CSV: agente, modelo, esfuerzo, tiempo, tokens, cuota antes y después, rondas.

## Resolución de la cuota

El porcentaje de cuota es entero (puntos), con poca resolución: una tarea pequeña puede mover 0 o 1 punto. Por eso:

- Repetir la misma tarea varias veces por nivel y sumar la cuota consumida y los tokens de todas las repeticiones; luego dividir por el número de ejecuciones.
- Registrar cada repetición como una fila y sumar al analizar.
- Tratar un resultado de 0 puntos como "menor que la resolución", no como coste cero. Los tokens son la medida más fina; la cuota confirma la escala.

El número de repeticiones por nivel no lo fija la especificación: lo decide la persona que ejecuta, según la cuota que pueda gastar.

## Columnas del registro

`tarea,variante,agente,modelo,esfuerzo,tiempo_min,tokens_claude,tokens_codex,cuota_antes,cuota_despues,traspaso_min,rondas,defectos_revision,delegaciones_por_iniciativa_de_claude`

En calibración, `variante` indica el nivel medido o `calibracion`; `traspaso_min`, `defectos_revision` y `delegaciones_por_iniciativa_de_claude` pueden quedar vacíos si no aplican. Un campo sin medir se deja vacío, no se rellena con una estimación.

## Qué se hace con los resultados

- Sustituir "coste no medido" en las peticiones de permiso por el coste medido (cuota y tokens por tarea y nivel).
- Ajustar los umbrales de la sección 8.3 y los valores de ejemplo del presupuesto de 8.5. La especificación los declara iniciales y no medidos (30 %, 15 %, 10 puntos, 5 delegaciones, 4 horas).
- Si un nivel restringido no se midió, sigue constando "coste no medido".
