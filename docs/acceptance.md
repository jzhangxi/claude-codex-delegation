# Aceptación de SPEC-DELEG-001 v3.2

Fase 1 de la política v3.2 (delegación autónoma, sin presupuesto), sobre `6fb09a1` (195 pruebas), con Node.js 24.15.0 y Windows. `node --test`: 192 pruebas aprobadas, 0 fallos. Las filas CA-12 a CA-14 quedan retiradas y se añaden CA-25 a CA-27.

| ID | Evidencia y resultado |
|---|---|
| CA-01 | manual — En un home temporal, el JSON de `agent-quota.mjs` coincidió con el último evento de `rollout-ok.jsonl`: 5 % y reinicio `1796093065`, 23 % y reinicio `1796592781`. |
| CA-02 | manual — Con las dos ventanas simuladas, el JSON indicó 40 % y 15 %, con antigüedad de 0 s. |
| CA-03 | `test/quota-core.test.mjs` — `modo estricto: ventana reiniciada = uso desconocido, sin porcentaje viejo`, `modo estricto: una ventana reiniciada deja la otra decidir y el dato sigue siendo utilizable`. `test/delegation-guard.test.mjs` — `una ventana reiniciada no anula a la otra: la ventana válida baja pide permiso`, `ambas ventanas reiniciadas: uso desconocido, se permite con aviso`. `test/quota-codex.test.mjs` — `ventana de 5 h reiniciada: uso desconocido y la semanal decide`. `test/agent-quota-cli.test.mjs` — `ventana reiniciada: texto y JSON muestran reiniciada, uso desconocido, y la otra ventana decide`. |
| CA-04 | `test/quota-core.test.mjs` — `ambos por encima de 30 % → route table`, `uno entre 15 y 30 y el otro >30 → route el otro`, `uno por debajo de 15 → ese agente excluido`, `ambos por debajo de 15 → route none`, `por debajo de 30 % → modelTier reduced`. |
| CA-05 | `test/agent-quota-cli.test.mjs` — `CA-05: ninguna salida recomienda Astra ni esfuerzo restringido`. `test/rules-doc.test.mjs` — `Claude puede sugerir restringidas con justificación escrita, nunca usarlas sin permiso`. |
| CA-06 | `test/agent-quota-cli.test.mjs` — `sin --claude-*: Claude sin dato, exit 0`, `datos antiguos (más de 30 min) se muestran como antiguo, con la edad`. `test/quota-core.test.mjs` — `agente sin dato o stale añade nota de advertencia`. `test/guard-rules.test.mjs` — `cuota antigua o ausente (aunque baja) -> permitir con aviso de cuota no fiable`. |
| CA-07 | `test/guard-rules.test.mjs` — `delegación larga sin presupuesto: permitida sin salida con cuota fresca y suficiente`, `evaluate no tiene tope de delegaciones por sesión ni lee presupuesto`. `test/delegation-guard.test.mjs` — `task real sin presupuesto: permitida; sin cuota solo avisa, no pregunta (CA-07 v3.2)`, `cuota real fresca y >= 15 %: delegación larga sin salida`, `cuota real antigua (> 30 min): permite con aviso aunque el porcentaje sea bajo`, `cuota ausente (sin sesiones de Codex): permite con aviso`. |
| CA-08 | `test/guard-rules.test.mjs` — `restringida -> ask con justificación, sin necesitar presupuesto (CA-08)`, `restringida siempre ask: modelo astra y esfuerzos xhigh/max/ultra, con cuota alta, corta o en segundo plano`. `test/delegation-guard.test.mjs` — `--effort ultra: ask restringida (CA-08)`, `--model astra: ask restringida aunque la cuota sea fresca y alta`, `restringida sigue en ask con cuota real fresca y alta`. |
| CA-09 | `test/guard-rules.test.mjs` — `cuota fresca: < 15 % -> ask (cuota muy baja); 15 % o más -> permitir (CA-09)`. `test/delegation-guard.test.mjs` — `cuota real fresca y < 15 %: ask por cuota muy baja`. |
| CA-10 | `test/guard-rules.test.mjs` — `otra tarea activa en el repo -> ask; en otro repo o expirada no (una sola tarea en segundo plano por repo)`. `test/delegation-guard.test.mjs` — `I2: Bash con run_in_background true registra una tarea y aplica el límite`. |
| CA-11 | `test/guard-rules.test.mjs` — `rondas 1-3 incrementan por review/adversarial-review/resume; la 4 con tope 3 -> deny (CA-11)`. `test/delegation-guard.test.mjs` — `rondas en el tope: deny`. |
| CA-12 | Retirado en 3.2 (presupuesto). La protección del archivo de estado sigue: `test/guard-rules.test.mjs` — `protectsState`. `test/delegation-guard.test.mjs` — `Write sobre delegation-state.json: ask`, `comando que lee o escribe delegation-state.json: ask; el subcomando budget ya no se vigila`. El alcance de la protección se describe en [Limitaciones conocidas](limitations.md). |
| CA-13 | Retirado en 3.2 (caducidad del presupuesto). `test/state.test.mjs` — `loadState acepta pero ignora el campo legacy budget (válido, corrupto o ausente)`. |
| CA-14 | Retirado en 3.2 (agotamiento del presupuesto). `test/guard-rules.test.mjs` — `evaluate no tiene tope de delegaciones por sesión ni lee presupuesto`. |
| CA-15 | sin efecto (snapshot descartado tras M0). |
| CA-16 | sin efecto (statusline descartado tras M0). |
| CA-17 | `test/install-cli.test.mjs` — `CA-17 y CA-18: instala, respalda, repite sin cambios y retira solo lo instalado`, `un stdin no interactivo vacío cancela sin crear archivos`, `una respuesta afirmativa por tubería no autoriza la escritura`. `test/install-plan.test.mjs` — `CA-17: añade un solo hook al final y conserva RTK y statusLine`. |
| CA-18 | `test/install-cli.test.mjs` — `CA-18: dry-run de instalación y desinstalación deja intacto el árbol`, `CA-17 y CA-18: instala, respalda, repite sin cambios y retira solo lo instalado`. |
| CA-19 | `test/install-cli.test.mjs` — `CA-19: avisa del esfuerzo xhigh y conserva config.toml`. |
| CA-20 | manual — pendiente: requiere instalar en el home real, lo decide la persona usuaria. |
| CA-21 | manual — Se leyó el encabezado del [protocolo](calibration/protocol.md) y la fila de columnas de la [plantilla de registro](calibration/results-template.csv). |
| CA-22 | manual — Con solo `--claude-5h 40`, Claude figura sin dato. Con `--claude-5h-resets` también presente, el JSON dio 40 %, fuente `reported` y ventana semanal ausente, conforme a la entrada descrita en 9.1. |
| CA-23 | `test/quota-core.test.mjs` — `ritmo = usedPct menos porcentaje transcurrido`. |
| CA-24 | manual — Con `CCD_HOME` temporal, 5 ejecuciones por caso el 2026-12-02. Comando ajeno a Codex: 39–54 ms, salida vacía. Tarea de Codex no restringida: 41–45 ms, solo aviso de cuota ausente. Tarea restringida: 40–45 ms, respuesta `ask`. Todas con código 0 y por debajo de 300 ms. La lectura de cuota real del home tarda unos 6 ms. La medición incluye el arranque de Node y la tubería. (Medición de la v3.1: mediana 45–47 ms, máximo 67 ms en 20 ejecuciones.) |
| CA-25 | `test/agent-quota-cli.test.mjs` — `datos antiguos (más de 30 min) se muestran como antiguo, con la edad`, `ambas ventanas reiniciadas: sin porcentaje efectivo válido`. manual — `node agent-quota.mjs --json` contra el home real (solo lectura): antigüedad, `stale` y `unknown` por ventana, sin credenciales. |
| CA-26 | `test/rules-doc.test.mjs` — `no supera 120 líneas`, `política v3.2: delega sin presupuesto, guía una vez por sesión y revisión barata`, `la guía lista qué delegar y qué no delegar`. |
| CA-27 | `test/install-cli.test.mjs` — `el subcomando budget ya no existe y no toca nada`. |

R-06 (convivencia con RTK, Caveman y Context Mode) — manual — pendiente: requiere instalar en el home real, lo decide la persona usuaria.
