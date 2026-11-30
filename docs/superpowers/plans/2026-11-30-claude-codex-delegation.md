# claude-codex-delegation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Construir un paquete Node instalable con `npx` que mida la cuota de Claude Code y Codex, frene con un hook el gasto de Codex sin supervisión y cargue las reglas de delegación desde `CLAUDE.md`.

**Architecture:** Lógica pura en `lib/` (cuota, parseo de comandos, reglas del hook, estado, instalación), con envoltorios finos en `agent-quota.mjs`, `hooks/*.mjs` y `bin/install.mjs`. Los hooks leen JSON por stdin y responden JSON por stdout. El estado vive en `~/.claude/delegation-state.json` y el snapshot de cuota en `~/.claude/quota-snapshot.json`.

**Tech Stack:** Node.js 24.15.0, ESM (`.mjs`), sin dependencias externas, `node:test` para pruebas, Git.

**Spec:** `docs/SPEC-DELEG-001.md` (v3.0, aprobada por la persona usuaria el 2026-11-30). Los IDs `RF-`, `RNF-` y `CA-` de este plan remiten a esa especificación.

## Global Constraints

- Todo el código en `.mjs`, sin dependencias externas (RNF-01).
- Statusline < 150 ms por refresco; hook < 300 ms por llamada; el hook no afecta a comandos sin relación con Codex (RNF-02, RNF-03).
- Ninguna pieza modifica `~/.claude/settings.json` ni `~/.claude/CLAUDE.md` sin confirmación explícita (RNF-04).
- Las piezas instaladas no dependen de `S:` ni de un clon (RNF-05).
- Scripts de cuota solo leen datos de Codex y Claude (RNF-07). Mensajes al usuario en español (RNF-08).
- Configuración restringida de Codex: `gpt-6.2-astra` con cualquier esfuerzo, o cualquier modelo con esfuerzo `xhigh`, `max` o `ultra`. Permitido: `gpt-6.2-sol` con `low`, `medium`, `high`.
- Umbrales de cuota efectiva: 30 % y 15 % (ruta), 50 % (indicar que lo restringido es posible). Dato caducado: antigüedad mayor que el 10 % de su ventana, o `resets_at` pasado.
- Presupuesto: caduca con la sesión o a las 4 h; tareas en segundo plano por defecto 1. Tope normal de rondas: 3 (revisión, corrección, comprobación).
- Ventanas: Codex `primary` 300 min y `secondary` 10080 min; Claude `five_hour` y `seven_day`.

## Review Focus

- Carpeta `~/.codex/sessions` inexistente o vacía: el script informa "sin dato de Codex" y no falla.
- Última línea del `.jsonl` de Codex a medio escribir (JSON truncado): se ignora y se sigue con la anterior.
- `--effort=ultra` (con `=`), `--effort ultra`, y comandos con rutas de Windows entre comillas: el parser detecta el esfuerzo en las tres formas.
- Comando sin `--model` ni `--effort`: el hook usa los valores por defecto de `~/.codex/config.toml` para decidir si es restringido.
- `settings.json` con hooks y `statusLine` ya existentes, con BOM o vacío: el instalador fusiona sin perder nada y no corrompe el archivo.
- Dos sesiones de Claude a la vez: el snapshot lo escribe la última; el estado de tareas activas no se corrompe (escritura atómica).
- Claude intentando crear un presupuesto por sí mismo (comando `budget` o edición de `delegation-state.json`): el hook pide confirmación.

---

## File Structure

```
claude-codex-delegation/
├─ package.json                     bin, type=module, sin dependencias
├─ CODEXDELEGATION.md               reglas (Task 12)
├─ agent-quota.mjs                  CLI de cuota (Task 6)
├─ bin/install.mjs                  npx: install | budget | --dry-run | --uninstall (Tasks 11, 13)
├─ hooks/delegation-guard.mjs       hook PreToolUse (Task 10)
├─ lib/quota-core.mjs               normalización, caducidad, ritmo, recomendación (Task 3)
├─ lib/quota-codex.mjs              lector de registros de Codex (Task 4)
├─ lib/quota-claude.mjs             cuota de Claude aportada por el agente desde get_usage (Task 5)
├─ lib/state.mjs                    estado atómico (Task 7)
├─ lib/command-parse.mjs            parseo de comandos de Codex (Task 8)
├─ lib/guard-rules.mjs              reglas ordenadas del hook (Task 9)
├─ lib/install-plan.mjs             cambios puros a settings.json y CLAUDE.md (Task 13)
├─ test/*.test.mjs                  una por módulo
├─ docs/SPEC-DELEG-001.md           especificación
├─ docs/m0-verification.md          resultados de M0 (Task 2)
├─ docs/calibration/                protocolo y plantilla (Task 14)
└─ spike/agent-quota-spike.mjs      prototipo desechable (se borra en Task 4)
```

Pruebas: `node --test test/` desde la raíz. Rutas de usuario inyectables (`homeDir`) en todas las funciones que lean `~`, para probar sin tocar la configuración real.

---

### Task 1: Scaffold del paquete

**Files:**
- Create: `package.json`, `.gitignore`, `test/smoke.test.mjs`

**Interfaces:**
- Produces: comando `npm test` = `node --test test/`; campo `bin` apuntando a `bin/install.mjs` (se crea en Task 13).

- [ ] **Step 1: `git init`, crear `package.json`** con `"type": "module"`, `"engines": {"node": ">=24.15.0"}`, `"bin": {"claude-codex-delegation": "bin/install.mjs"}`, `"scripts": {"test": "node --test test/"}`, `"files"` con `bin`, `hooks`, `lib`, `agent-quota.mjs`, `CODEXDELEGATION.md`. `.gitignore`: `node_modules`, `spike/out`.
- [ ] **Step 2: Escribir `test/smoke.test.mjs`** con `test('node es 24 o superior', ...)` que comprueba `Number(process.versions.node.split('.')[0]) >= 24`.
- [ ] **Step 3: Ejecutar** `npm test`. Esperado: 1 prueba pasa.
- [ ] **Step 4: Commit** `chore: scaffold del paquete` (incluye `docs/` y `spike/` ya creados).

### Task 2: M0, verificación en esta instalación (requiere a la persona usuaria)

**Files:**
- Create: `docs/m0-verification.md`

**Interfaces:**
- Produces: tres respuestas registradas que condicionan las Tasks 5, 9 y 10: (a) campos reales de `rate_limits` en el statusline de Claude; (b) campos reales del JSON que recibe un hook `PreToolUse` y formato de salida `ask`/`deny`; (c) qué comando exacto lanza `/codex:rescue` y los subcomandos de `codex-companion.mjs`.

Esta tarea toca `~/.claude/settings.json`; **no se ejecuta sin la aprobación explícita de la persona usuaria en ese momento**, con copia de seguridad previa.

- [ ] **Step 1: Pedir aprobación** mostrando el cambio exacto: un `statusLine` y un hook `PreToolUse` temporales que solo vuelcan su entrada a `~/.claude/m0-dump/*.json`. Hacer copia `settings.json.bak-m0`.
- [ ] **Step 2: Aplicar el cambio aprobado.** Scripts temporales en `spike/m0-statusline.mjs` y `spike/m0-hook.mjs` (leen stdin, escriben el volcado, no deciden nada).
- [ ] **Step 3: En una sesión nueva de Claude**, hacer una pregunta cualquiera y una delegación de solo lectura a Codex (`/codex:rescue` con una pregunta sin cambios). Confirmar que `m0-dump/` contiene la entrada del statusline y la del hook.
- [ ] **Step 4: Registrar en `docs/m0-verification.md`**: ¿existe `rate_limits.five_hour.used_percentage`? ¿el hook recibió el comando de `codex-companion.mjs` completo con `--effort`/`--model`? ¿qué subcomandos aparecen (`task`, `review`, otros)? ¿qué claves tiene la entrada del hook (`session_id`, `cwd`, `tool_input.command`)?
- [ ] **Step 5: Probar la salida `ask`**: hook temporal que responde `ask` a un comando inocuo (`echo m0-ask`); anotar cómo se muestra. Comprobar que `deny` bloquea.
- [ ] **Step 6: Restaurar** `settings.json` desde la copia y verificar con `diff`. Esperado: sin diferencias.
- [ ] **Step 7: Decisión según resultados.** Si `rate_limits` no llega, detener y preguntar a la persona usuaria (usar solo Codex más `--claude-used`). Si el comando del hook no incluye argumentos, detener y replantear la Task 8. Commit `docs: resultados de M0`.

### Task 3: Núcleo de cuota (puro)

**Files:**
- Create: `lib/quota-core.mjs`
- Test: `test/quota-core.test.mjs`

**Interfaces:**
- Produces:
  - `normalizeWindow(raw: {usedPct: number, windowMin: number, resetsAt: number}, nowSec: number) -> Window`
  - `Window = {usedPct: number, remainingPct: number, windowMin: number, resetsAt: number, resetsInMin: number, expired: boolean, stale: boolean, pace: number}`
  - `AgentQuota = {available: boolean, source: 'rollout'|'snapshot'|'manual', ageSeconds: number|null, fiveHour: Window|null, sevenDay: Window|null, effectiveRemainingPct: number|null, stale: boolean}`
  - `buildAgentQuota(input: {source, eventEpochSec: number, fiveHour: raw|null, sevenDay: raw|null}, nowSec: number) -> AgentQuota`
  - `recommend(q: {claude: AgentQuota|null, codex: AgentQuota|null}) -> {route: 'table'|'claude'|'codex'|'none', modelTier: 'default'|'reduced', restrictedPossible: boolean, notes: string[]}`

- [ ] **Step 1: Escribir pruebas** (fallan): `ventana expirada se marca expired y stale y usedPct 0` (RF-02); `ritmo = usedPct menos porcentaje transcurrido` con `usedPct 40`, ventana 300 min, 150 min restantes → `pace -10` (CA-23); `stale cuando la antigüedad supera el 10 % de la ventana` (5 h: 1800 s); `cuota efectiva es el menor restante entre ventanas`; `ambos por encima de 30 % → route 'table'`; `uno entre 15 y 30 y el otro >30 → route el otro`; `uno por debajo de 15 → ese agente excluido`; `ambos por debajo de 15 → route 'none'`; `por debajo de 30 % → modelTier 'reduced'`; `restrictedPossible solo si la cuota efectiva de Codex supera 50` (CA-04, CA-05); `agente sin dato o stale añade nota de advertencia` (CA-06, RF-05).
- [ ] **Step 2: Ejecutar** `node --test test/quota-core.test.mjs`. Esperado: FAIL, módulo no existe.
- [ ] **Step 3: Implementar** las funciones con las firmas de arriba. Decisión de diseño: una ventana expirada cuenta como 100 % restante (la ventana se reinició) pero marca el agente `stale`, porque el uso posterior al reinicio es desconocido. `recommend` nunca devuelve Astra ni esfuerzo restringido (CA-05).
- [ ] **Step 4: Ejecutar pruebas.** Esperado: PASS.
- [ ] **Step 5: Commit** `feat: núcleo de cuota y recomendación`.

### Task 4: Lector de cuota de Codex

**Files:**
- Create: `lib/quota-codex.mjs`, `test/fixtures/rollout-ok.jsonl`, `test/fixtures/rollout-truncated.jsonl`
- Modify: borrar `spike/agent-quota-spike.mjs` al final
- Test: `test/quota-codex.test.mjs`

**Interfaces:**
- Consumes: `buildAgentQuota` de Task 3.
- Produces: `readCodexQuota(opts: {homeDir?: string, nowSec?: number}) -> AgentQuota` (con `available: false` si no hay dato). Promueve el prototipo `spike/agent-quota-spike.mjs`, que ya demostró ~5 ms de lectura interna y ~56 ms de proceso con 57 archivos.

- [ ] **Step 1: Escribir pruebas** con carpetas temporales: `devuelve primary y secondary del último evento` (CA-01) con valores 5 y 23; `ignora la última línea truncada y usa la anterior`; `carpeta de sesiones inexistente → available false`; `archivo más reciente sin rate_limits → usa el siguiente archivo`; `lee solo la cola del archivo (512 KB)`.
- [ ] **Step 2: Ejecutar.** Esperado: FAIL.
- [ ] **Step 3: Implementar `readCodexQuota`**: listar `~/.codex/sessions/**/*.jsonl` por fecha de modificación descendente, leer la cola de 512 KB, recorrer líneas de atrás adelante buscando `payload.rate_limits` con `primary` y `secondary`; ignorar JSON inválido. `eventEpochSec` sale del campo `timestamp` del evento.
- [ ] **Step 4: Ejecutar pruebas.** Esperado: PASS.
- [ ] **Step 5: Comprobar contra datos reales**: `node -e "import('./lib/quota-codex.mjs').then(m=>console.log(JSON.stringify(m.readCodexQuota())))"`. Esperado: `fiveHour.usedPct` y `sevenDay.usedPct` coherentes con el último evento del registro (hoy 5 y 23).
- [ ] **Step 6: Borrar el spike y commit** `feat: lector de cuota de Codex`.

### Task 5: Cuota de Claude aportada por el agente (enmienda tras M0)

M0 mostró que la aplicación de escritorio no ejecuta el statusline, que la persona usuaria no usa terminal y que la herramienta `get_usage` de la aplicación (`mcp__ccd_session_mgmt__get_usage`) devuelve la cuota del plan de Claude (ventana de 5 h y semanal, con porcentaje usado y hora de reinicio). Un script o un hook no puede llamar a esa herramienta; la llama Claude y pasa los valores al script. Por eso se descarta el statusline y el snapshot (RF-15 y CA-16 de la especificación quedan sin efecto).

**Files:**
- Create: `lib/quota-claude.mjs`
- Test: `test/quota-claude.test.mjs`

**Interfaces:**
- Consumes: `buildAgentQuota` (Task 3).
- Produces: `claudeQuotaFromReport(r: {fiveHourPct?: number, fiveHourResetsAt?: number, sevenDayPct?: number, sevenDayResetsAt?: number}, nowSec: number) -> AgentQuota` con `source: 'reported'`, `eventEpochSec: nowSec` (el dato se acaba de leer, antigüedad 0). Una ventana sin porcentaje o sin `resetsAt` numérico se ignora y el agente añade una nota; sin ninguna ventana válida, `available: false`. `resetsAt` se expresa en segundos Unix (Claude convierte el ISO de `get_usage`).

- [ ] **Step 1: Escribir pruebas**: `ambas ventanas válidas → usedPct 36 y 15 con ageSeconds 0` (valores reales de M0); `falta resetsAt → ventana ignorada y available según la otra`; `sin ninguna ventana → available false`; `porcentaje fuera de 0-100 → ventana ignorada`; `ventana con resetsAt pasado → expired y agente stale` (RF-02).
- [ ] **Step 2: Ejecutar.** Esperado: FAIL.
- [ ] **Step 3: Implementar `claudeQuotaFromReport`** con la firma anterior.
- [ ] **Step 4: Ejecutar pruebas.** Esperado: PASS.
- [ ] **Step 5: Commit** `feat: cuota de Claude aportada por el agente`.

### Task 6: CLI `agent-quota.mjs`

**Files:**
- Create: `agent-quota.mjs`
- Test: `test/agent-quota-cli.test.mjs`

**Interfaces:**
- Consumes: `readCodexQuota` (Task 4), `claudeQuotaFromReport` (Task 5), `recommend` (Task 3).
- Produces: CLI `node agent-quota.mjs [--json] [--claude-5h <pct> --claude-5h-resets <epochSec>] [--claude-7d <pct> --claude-7d-resets <epochSec>] [--home <dir>]`. Claude pasa a las opciones `--claude-*` lo que lee de `get_usage` (convirtiendo el ISO de reinicio a segundos Unix). Con `--json` imprime el esquema de la sección 9.1 de la especificación (`source: "reported"` para Claude); sin opciones `--claude-*`, Claude aparece como "sin dato". Sin `--json`, una tabla en español con porcentaje usado y restante, reinicio, antigüedad, ritmo y recomendación. El texto de ayuda (`--help`) explica que `get_usage` es la fuente de los valores de Claude.

- [ ] **Step 1: Escribir pruebas** ejecutando el CLI con `--home` apuntando a datos de prueba: `--json produce JSON con agents.claude, agents.codex y recommendation`; `sin opciones --claude-* muestra 'sin dato' para Claude y no falla`; `--claude-5h 36 --claude-5h-resets <futuro> --claude-7d 15 --claude-7d-resets <futuro> incluye a Claude con source 'reported'`; `ninguna salida recomienda Astra o esfuerzo restringido` (CA-05).
- [ ] **Step 2: Ejecutar.** Esperado: FAIL.
- [ ] **Step 3: Implementar el CLI** como envoltorio fino; las cadenas de usuario en español.
- [ ] **Step 4: Ejecutar pruebas y** `node agent-quota.mjs` **contra datos reales.** Esperado: tabla con Codex real y Claude "sin dato" cuando no se pasan las opciones `--claude-*`; con `--claude-5h 36 --claude-5h-resets <futuro> --claude-7d 15 --claude-7d-resets <futuro>`, Claude con `reported`.
- [ ] **Step 5: Commit** `feat: CLI agent-quota`.

### Task 7: Estado atómico

**Files:**
- Create: `lib/state.mjs`
- Test: `test/state.test.mjs`

**Interfaces:**
- Produces:
  - `State = {budget: Budget|null, activeTasks: {id: string, repo: string, startedAt: number, background: boolean}[], rounds: Record<string, number>}`
  - `Budget = {sessionId: string, grantedAt: number, expiresAt: number, codexPctLimit: number, startCodexUsedPct: number, delegationsLimit: number, delegationsUsed: number, backgroundLimit: number}`
  - `loadState(path: string) -> State` (devuelve estado vacío si falta o está corrupto)
  - `saveState(path: string, s: State) -> void` (temporal y renombrado)
  - `budgetActive(s: State, sessionId: string, nowSec: number) -> boolean`

- [ ] **Step 1: Escribir pruebas**: `archivo ausente → estado vacío`; `archivo corrupto → estado vacío sin lanzar`; `saveState no deja temporales`; `presupuesto de otra sesión no está activo` y `presupuesto con más de 4 h no está activo` (CA-13).
- [ ] **Step 2: Ejecutar.** Esperado: FAIL.
- [ ] **Step 3: Implementar** con las firmas anteriores.
- [ ] **Step 4: Ejecutar pruebas.** Esperado: PASS.
- [ ] **Step 5: Commit** `feat: estado atómico de delegación`.

### Task 8: Parser de comandos de Codex

**Files:**
- Create: `lib/command-parse.mjs`
- Test: `test/command-parse.test.mjs`

**Interfaces:**
- Produces:
  - `parseCodexCommand(command: string) -> null | {tool: 'companion'|'codex-cli', subcommand: string, model: string|null, effort: string|null, background: boolean, resume: boolean, long: boolean}`
  - `isRestricted(model: string|null, effort: string|null, defaults: {model: string|null, effort: string|null}) -> boolean`
  - `readCodexDefaults(opts: {homeDir?: string}) -> {model: string|null, effort: string|null}` (lee `model` y `model_reasoning_effort` de `~/.codex/config.toml`)

Los subcomandos reales de `codex-companion.mjs` se toman de `docs/m0-verification.md`. `long` es verdadero para `task` y para `codex exec`/`resume`; falso para `review`, `adversarial-review`, `status`, `result`, `cancel`, `setup`.

- [ ] **Step 1: Escribir pruebas** con comandos de ejemplo de Windows: `node "C:\\ruta\\codex-companion.mjs" task --effort ultra "x"` → effort `ultra`; `--effort=xhigh` → `xhigh`; `--model spark` → model `gpt-5.3-codex-spark`; comando sin relación (`git status`) → `null` (RNF-03); `review` → `long false`; `--background` → `background true`; `isRestricted('gpt-6.2-astra', 'low', ...) → true`; `isRestricted('gpt-6.2-sol', 'high', ...) → false`; `isRestricted(null, null, {model:'gpt-6.2-sol', effort:'medium'}) → false` y con defaults `xhigh` → `true`; `readCodexDefaults lee model y effort del toml de prueba`.
- [ ] **Step 2: Ejecutar.** Esperado: FAIL.
- [ ] **Step 3: Implementar** con tokenización respetando comillas; sin dependencias.
- [ ] **Step 4: Ejecutar pruebas.** Esperado: PASS.
- [ ] **Step 5: Commit** `feat: parser de comandos de Codex`.

### Task 9: Reglas del hook (puras)

**Files:**
- Create: `lib/guard-rules.mjs`
- Test: `test/guard-rules.test.mjs`

**Interfaces:**
- Consumes: `parseCodexCommand`/`isRestricted` (Task 8), `AgentQuota` (Task 3), `State`/`budgetActive` (Task 7).
- Produces:
  - `evaluate(input: {parsed: ParsedCommand, codexQuota: AgentQuota|null, state: State, sessionId: string, repoKey: string, nowSec: number, defaults: {model, effort}, roundCap?: number}) -> {decision: 'allow'|'ask'|'deny', reason: string, warnings: string[], nextState: State}`
  - `protectsState(command: string, toolName: string, filePath?: string) -> boolean` (verdadero si Claude intenta ejecutar `budget` o editar `delegation-state.json`)

Orden de reglas y respuestas según la sección 8.4 de la especificación (1 restringida, 2 ronda sobre tope, 3 sin presupuesto, 4 presupuesto agotado, 5 otra tarea activa, 6 cuota efectiva < 15 %, 7 dato caducado, 8 fallo del hook).

- [ ] **Step 1: Escribir pruebas** (una por criterio): `restringida con presupuesto vigente → ask` (CA-08); `ronda 4 con tope 3 → deny` (CA-11); `delegación larga sin presupuesto → ask` (CA-07); `presupuesto con delegationsUsed = delegationsLimit → ask` (CA-14); `cuota consumida desde la concesión >= codexPctLimit → ask`; `otra tarea activa → deny` o ask si se solicita paralelizar (CA-10); `cuota efectiva 10 % en delegación larga → ask` (CA-09); `dato caducado → allow con warning`; `review no es delegación larga y no pide presupuesto`; `una delegación larga permitida incrementa delegationsUsed en nextState`; `una tarea nueva no-resume reinicia rounds del repoKey`; `protectsState true para 'node install.mjs budget ...' y para Write sobre delegation-state.json` (CA-12).
- [ ] **Step 2: Ejecutar.** Esperado: FAIL.
- [ ] **Step 3: Implementar `evaluate`** evaluando las reglas en orden y devolviendo la primera que aplica; `nextState` nunca muta la entrada. Una tarea activa se da por terminada cuando pasa por el hook un `result` o `cancel` de esa tarea, o a las 2 h de su `startedAt` (decisión de este plan: el hook no puede ver el fin real de la tarea; se confirma en M0 si el estado del plugin permite algo mejor). Cada `reason` en español, con la justificación que debe aportar Claude cuando es restringida (tarea, motivo, configuración, cuota efectiva, máximo de rondas, coste "no medido" mientras no haya calibración).
- [ ] **Step 4: Ejecutar pruebas.** Esperado: PASS.
- [ ] **Step 5: Commit** `feat: reglas del hook de freno`.

### Task 10: Hook `delegation-guard.mjs`

**Files:**
- Create: `hooks/delegation-guard.mjs`
- Test: `test/delegation-guard.test.mjs`

**Interfaces:**
- Consumes: `evaluate`, `protectsState` (Task 9), `readCodexQuota` (Task 4), `loadState`/`saveState` (Task 7), `readCodexDefaults` (Task 8). Formato de entrada y de salida del hook: el confirmado en M0.
- Produces: hook ejecutable que lee JSON por stdin y escribe por stdout la decisión. Matchers previstos: `Bash`, `Write`, `Edit` (los dos últimos solo para `protectsState`; la especificación 8.4 preveía solo `Bash`: esta ampliación es necesaria para CA-12 y se comunica a la persona usuaria).

- [ ] **Step 1: Escribir pruebas** que ejecutan el hook como proceso con entradas de ejemplo: `comando sin relación con Codex → allow y salida vacía en menos de 300 ms` (RNF-03); `rescue con --effort ultra → ask` (CA-08); `estado o registros de Codex ilegibles → allow con aviso para una llamada normal` y `ask para una restringida` (CA-15); `una llamada de subagente (agent_id presente) se evalúa igual`; `un prompt que contiene el texto "--effort ultra" pero sin ese flag real → no es restringida`; `Write sobre delegation-state.json → ask`.
- [ ] **Step 2: Ejecutar.** Esperado: FAIL.
- [ ] **Step 3: Implementar el hook** como envoltorio con `try/catch` global: cualquier excepción produce la respuesta de la regla 8, salvo que el parser ya haya detectado una configuración restringida.
- [ ] **Step 4: Ejecutar pruebas.** Esperado: PASS.
- [ ] **Step 5: Commit** `feat: hook de freno de delegación`.

### Task 11: Comando `budget`

**Files:**
- Create: `lib/budget-cmd.mjs`
- Test: `test/budget-cmd.test.mjs`

**Interfaces:**
- Consumes: `loadState`/`saveState` (Task 7), `readCodexQuota` (Task 4).
- Produces: `grantBudget(opts: {statePath: string, sessionId: string, codexPct: number, delegations: number, background?: number, nowSec: number, currentCodexUsedPct: number}) -> Budget` y la orden `install.mjs budget --codex-pct <n> --delegations <n> [--background <n>] [--session <id>]` (se enlaza en Task 13). Sin `--session`, pide el identificador interactivamente.

- [ ] **Step 1: Escribir pruebas**: `crea presupuesto con expiresAt = nowSec + 4 h`; `background por defecto 1`; `startCodexUsedPct se toma de la cuota actual`; `rechaza valores no numéricos o <= 0`.
- [ ] **Step 2: Ejecutar.** Esperado: FAIL.
- [ ] **Step 3: Implementar `grantBudget`** con las firmas anteriores.
- [ ] **Step 4: Ejecutar pruebas.** Esperado: PASS.
- [ ] **Step 5: Commit** `feat: concesión de presupuesto`.

### Task 12: `CODEXDELEGATION.md`

**Files:**
- Create: `CODEXDELEGATION.md`
- Test: `test/rules-doc.test.mjs`

**Interfaces:**
- Produces: archivo de reglas que `install.mjs` copia a `~/.claude/` (RF-19). Secciones: cuándo delegar y cuándo no; ejecutar `agent-quota.mjs --json` antes de delegar; tabla de enrutamiento (8.6); configuraciones restringidas y petición de permiso con justificación (8.2); tope de rondas y reglas 1 a 6 (8.7); plantilla de traspaso; presupuesto: Claude no se concede uno ni edita `delegation-state.json`; mensaje cuando el hook pide confirmación.

- [ ] **Step 1: Escribir prueba** `el documento contiene cada sección obligatoria` (busca los títulos exactos) y `no supera 200 líneas` (cargar el contexto de cada sesión tiene coste).
- [ ] **Step 2: Ejecutar.** Esperado: FAIL.
- [ ] **Step 3: Redactar el documento** en español, copiando los valores exactos de la especificación (secciones 8.2, 8.3, 8.6, 8.7).
- [ ] **Step 4: Ejecutar pruebas.** Esperado: PASS.
- [ ] **Step 5: Commit** `docs: reglas de delegación`.

### Task 13: Instalador

**Files:**
- Create: `bin/install.mjs`, `lib/install-plan.mjs`
- Test: `test/install-plan.test.mjs`, `test/install-cli.test.mjs`

**Interfaces:**
- Consumes: `grantBudget` (Task 11); nombres de ajustes confirmados en M0.
- Produces:
  - `planSettingsChange(settings: object, files: {guard: string}) -> {next: object, changes: string[]}` (puro, idempotente; añade una entrada de hook `PreToolUse` con matcher `Bash|Write|Edit` junto a las existentes, como la de RTK, sin tocarlas; no toca `statusLine`)
  - `planClaudeMdChange(text: string) -> {next: string, changed: boolean}` (añade `@CODEXDELEGATION.md` una sola vez)
  - `removeInstalled(settings: object) -> object` (inversa de la primera)
  - CLI `npx ... [install] [--dry-run] [--uninstall] [--yes]` y subcomando `budget`; pide confirmación antes de escribir; copia de seguridad `*.bak-<fecha>`; avisa sin modificar si `config.toml` tiene esfuerzo restringido por defecto (RF-18).

- [ ] **Step 1: Escribir pruebas**: `planSettingsChange dos veces produce el mismo resultado` (CA-17); `conserva el hook de RTK y cualquier statusLine existente`; `settings vacío o con BOM se acepta`; `planClaudeMdChange no duplica la línea`; `removeInstalled devuelve el settings original` (CA-18); `--dry-run no escribe ningún archivo`; `con esfuerzo xhigh en config.toml avisa y no lo modifica` (CA-19). Las pruebas del CLI usan `--home` temporal.
- [ ] **Step 2: Ejecutar.** Esperado: FAIL.
- [ ] **Step 3: Implementar** las funciones puras y el CLI; confirmación interactiva por defecto, sin confirmación solo con `--yes`; el CLI nunca toca el `~/.claude` real en las pruebas.
- [ ] **Step 4: Ejecutar pruebas.** Esperado: PASS.
- [ ] **Step 5: Probar con `--dry-run` sobre la configuración real** y mostrar a la persona usuaria el cambio propuesto. No aplicar sin su aprobación.
- [ ] **Step 6: Commit** `feat: instalador con dry-run y uninstall`.

### Task 14: Calibración y plantilla del experimento

**Files:**
- Create: `docs/calibration/protocol.md`, `docs/calibration/results-template.csv`, `docs/calibration/experiment.md`

**Interfaces:**
- Produces: protocolo de calibración (tarea fija pequeña por nivel permitido y, con permiso, por uno restringido; registrar cuota antes y después con `agent-quota.mjs` y tokens de la sesión) y plantilla de registro con columnas `tarea,variante,agente,modelo,esfuerzo,tiempo_min,tokens_claude,tokens_codex,cuota_antes,cuota_despues,traspaso_min,rondas,defectos_revision,delegaciones_por_iniciativa_de_claude`. El experimento (cuatro tareas, dos variantes, alternancia de orden, evaluación sin conocer el autor) se describe como en la sección 11 de la especificación. La ejecución no forma parte de este plan.

- [ ] **Step 1: Redactar** los tres archivos.
- [ ] **Step 2: Verificar** que `results-template.csv` tiene exactamente las 14 columnas (`node -e` que cuenta la cabecera). Esperado: 14.
- [ ] **Step 3: Commit** `docs: protocolo de calibración y plantilla del experimento`.

### Task 15: Aceptación final

**Files:**
- Create: `docs/acceptance.md`

**Interfaces:**
- Consumes: todo lo anterior.

- [ ] **Step 1: Ejecutar `npm test`.** Esperado: todas las pruebas pasan.
- [ ] **Step 2: Rellenar `docs/acceptance.md`** con una fila por CA-01 a CA-24: prueba automática que lo cubre o comprobación manual hecha y resultado. CA-16, CA-20 y CA-24 requieren sesión real y se marcan manuales.
- [ ] **Step 3: Prueba de convivencia con RTK, Caveman y Context Mode** (R-06): una sesión nueva de Claude con el instalador aplicado, una delegación de solo lectura a Codex, y comprobar que cada hook actúa una sola vez.
- [ ] **Step 4: Medir tiempos** del hook (RNF-03; el statusline se descartó tras M0) con `Measure-Command` y registrarlos.
- [ ] **Step 5: Etiquetar** `v1.0.0` solo si la persona usuaria aprueba el resultado. Commit `docs: aceptación`.
