# Experimento de validación

Fuente: `docs/SPEC-DELEG-001.md`, sección 11. Este documento es la plantilla del experimento.

**La ejecución del experimento no forma parte de este plan.** La construcción entrega el protocolo (`protocol.md`) y la plantilla de registro (`results-template.csv`). La persona usuaria elige los repositorios y las tareas concretas, y decide cuándo ejecutarlo. Antes se hace la calibración (`protocol.md`).

## Tareas

Cuatro tareas pequeñas, con la misma base Git y los mismos criterios de aceptación para las dos variantes:

1. Regresión ASP.NET con test.
2. Refactor C# con comportamiento preservado.
3. UI Angular con captura.
4. Cambio coordinado de DTO y cliente.

Los repositorios y el contenido exacto de cada tarea los fija la persona usuaria. Cada tarea necesita criterios de aceptación escritos antes de empezar.

## Variantes

Cada tarea se hace en dos variantes aisladas (rama o copia de trabajo propia, sin compartir cambios):

- **A. Claude solo.**
- **B. Claude coordina y Codex ejecuta.** Claude fija los criterios y prepara el traspaso con la plantilla (objetivo, repositorio y referencia Git, restricciones, evidencia, pruebas, definición de terminado y modo); Codex ejecuta con la configuración elegida.

La configuración de Codex de la variante B la elige la persona usuaria. Por defecto se usa una permitida (`gpt-6.2-sol` con `low`, `medium` o `high`).

## Orden y evaluación

- **Alternar el orden**: en unas tareas se hace primero A y en otras primero B, para que el aprendizaje de la tarea no favorezca siempre a la misma variante.
- **Evaluación sin conocer el autor**: quien evalúa recibe los cambios sin saber qué variante los produjo (diffs anonimizados, etiquetas neutras). El autor se destapa solo tras evaluar.

## Métricas

Se registran en una copia de `results-template.csv`, una fila por tarea y variante:

| Métrica | Columna |
|---|---|
| Tiempo hasta aceptación | `tiempo_min` |
| Tokens por agente (ccusage) | `tokens_claude`, `tokens_codex` |
| Cuota antes y después | `cuota_antes`, `cuota_despues` |
| Minutos de traspaso | `traspaso_min` |
| Rondas de corrección | `rondas` |
| Defectos confirmados que aportó la revisión cruzada | `defectos_revision` |
| Delegaciones por iniciativa de Claude | `delegaciones_por_iniciativa_de_claude` |

Además se anotan `tarea`, `variante`, `agente`, `modelo` y `esfuerzo`. La cuota se mide con `node ~/.claude/claude-codex-delegation/agent-quota.mjs --json` (con `--claude-5h/--claude-7d` de `get_usage`), con las precauciones del protocolo: el dato de Codex solo se actualiza cuando Codex corre, y la resolución es entera, por lo que conviene sumar varias ejecuciones.

## Criterio de adopción

Adoptar la delegación si se cumple:

1. Se **mantiene la calidad** respecto de la variante Claude solo, según la evaluación sin conocer el autor; **y**
2. se **reduce el tiempo** hasta aceptación, **o** se **descarga al agente con menos cuota**.

La especificación no fija umbrales numéricos para "reducir el tiempo" ni para "mantener la calidad". Los define la persona usuaria antes de ejecutar, para no ajustarlos al ver los resultados.

## Configuraciones restringidas

Si alguna ejecución usa una configuración restringida (`gpt-6.2-astra`, o `xhigh`, `max`, `ultra`), requiere permiso explícito de la persona usuaria, que declare el **máximo de rondas** y el agente que la usa. Sin ese número el permiso no es válido. Reglas de rondas (sección 8.7):

- Tope normal: una revisión, una ronda de corrección y una comprobación de bloqueantes.
- Autor y revisor restringidos a la vez: sin rondas automáticas; una revisión y espera de decisión.
- Un hallazgo nuevo en una corrección no abre otra ronda sin permiso nuevo.
- Si persiste un desacuerdo material, decide la persona usuaria.
- Mientras no haya calibración, la petición de permiso dice "coste no medido".
