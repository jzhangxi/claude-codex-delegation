# Aceptación final de SPEC-DELEG-001 v3.1

Suite inicial en `78df0ee`, con Node.js 24.15.0 y Windows. `npm test`: 164 pruebas aprobadas, 0 fallos.

| ID | Evidencia y resultado |
|---|---|
| CA-01 | manual — En un home temporal, el JSON de `agent-quota.mjs` coincidió con el último evento de `rollout-ok.jsonl`: 5 % y reinicio `1796093065`, 23 % y reinicio `1796592781`. |
| CA-02 | manual — Con las dos ventanas simuladas, el JSON indicó 40 % y 15 %, con antigüedad de 0 s. |
| CA-03 | `test/quota-core.test.mjs` — `ventana expirada se marca expired y stale y usedPct 0`. `test/agent-quota-cli.test.mjs` — `datos caducados se muestran como caducado`. |
| CA-04 | `test/quota-core.test.mjs` — `ambos por encima de 30 % → route table`, `uno entre 15 y 30 y el otro >30 → route el otro`, `uno por debajo de 15 → ese agente excluido`, `ambos por debajo de 15 → route none`, `por debajo de 30 % → modelTier reduced`. |
| CA-05 | `test/agent-quota-cli.test.mjs` — `CA-05: ninguna salida recomienda Astra ni esfuerzo restringido`. `test/rules-doc.test.mjs` — `Claude puede sugerir restringidas con justificación escrita, nunca usarlas sin permiso`. |
| CA-06 | `test/agent-quota-cli.test.mjs` — `sin --claude-*: Claude sin dato, exit 0`, `datos caducados se muestran como caducado`. `test/quota-core.test.mjs` — `agente sin dato o stale añade nota de advertencia`. |
| CA-07 | `test/delegation-guard.test.mjs` — `task real sin presupuesto: ask (CA-07)`. La visibilidad de una respuesta `ask` se observó en la prueba de M0, descrita en [m0-verification.md](m0-verification.md). |
| CA-08 | `test/guard-rules.test.mjs` — `restringida con presupuesto vigente -> ask con justificación (CA-08)`. `test/delegation-guard.test.mjs` — `--effort ultra: ask restringida (CA-08)`. |
| CA-09 | `test/guard-rules.test.mjs` — `cuota efectiva 10 % en delegación larga -> ask (CA-09)`. |
| CA-10 | `test/guard-rules.test.mjs` — `otra tarea activa en el repo -> ask; en otro repo o expirada no`. |
| CA-11 | `test/guard-rules.test.mjs` — `rondas 1-3 incrementan por review/adversarial-review/resume; la 4 con tope 3 -> deny (CA-11)`. `test/delegation-guard.test.mjs` — `rondas en el tope: deny`. |
| CA-12 | Cobertura parcial. `test/guard-rules.test.mjs` — `protectsState`. `test/delegation-guard.test.mjs` — `Write sobre delegation-state.json: ask`. `test/state.test.mjs` — `loadState descarta un presupuesto corrupto y conserva las demás secciones válidas`. El hook pide confirmación ante intentos detectados y valida la estructura del presupuesto. La procedencia de un presupuesto bien formado queda sin verificar. El alcance de la protección se describe en [Limitaciones conocidas](limitations.md). |
| CA-13 | `test/state.test.mjs` — `presupuesto de otra sesión no está activo`, `presupuesto con más de 4 h no está activo aunque expiresAt diga otra cosa (CA-13)`. |
| CA-14 | `test/guard-rules.test.mjs` — `delegationsUsed = delegationsLimit -> ask (CA-14)`, `cuota semanal consumida desde la concesión >= límite -> ask`. |
| CA-15 | sin efecto (snapshot descartado tras M0). |
| CA-16 | sin efecto (statusline descartado tras M0). |
| CA-17 | `test/install-cli.test.mjs` — `CA-17 y CA-18: instala, respalda, repite sin cambios y retira solo lo instalado`, `un stdin no interactivo vacío cancela sin crear archivos`, `una respuesta afirmativa por tubería no autoriza la escritura`. `test/install-plan.test.mjs` — `CA-17: añade un solo hook al final y conserva RTK y statusLine`. |
| CA-18 | `test/install-cli.test.mjs` — `CA-18: dry-run de instalación y desinstalación deja intacto el árbol`, `CA-17 y CA-18: instala, respalda, repite sin cambios y retira solo lo instalado`. |
| CA-19 | `test/install-cli.test.mjs` — `CA-19: avisa del esfuerzo xhigh y conserva config.toml`. |
| CA-20 | manual — pendiente: requiere instalar en el home real, lo decide la persona usuaria. |
| CA-21 | manual — Se leyó el encabezado del [protocolo](calibration/protocol.md) y la fila de columnas de la [plantilla de registro](calibration/results-template.csv). |
| CA-22 | manual — Con solo `--claude-5h 40`, Claude figura sin dato. Con `--claude-5h-resets` también presente, el JSON dio 40 %, fuente `reported` y ventana semanal ausente, conforme a la entrada descrita en 9.1. |
| CA-23 | `test/quota-core.test.mjs` — `ritmo = usedPct menos porcentaje transcurrido`. |
| CA-24 | manual — Con `CCD_HOME` temporal, 20 ejecuciones por caso. Comando ajeno a Codex: mediana 45,604 ms, máximo 67,073 ms, salida vacía. Tarea de Codex sin presupuesto: mediana 47,313 ms, máximo 53,099 ms, respuesta `ask`. Los 40 procesos terminaron con código 0 y quedaron por debajo de 300 ms. La medición incluye el arranque de Node y la tubería, en el entorno de ejecución de esta tarea. |

R-06 (convivencia con RTK, Caveman y Context Mode) — manual — pendiente: requiere instalar en el home real, lo decide la persona usuaria.
