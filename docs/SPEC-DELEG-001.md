# Especificación: sistema de delegación Claude Code ↔ Codex con control de consumo

## 1. Control del documento

| Campo | Valor |
|---|---|
| Identificador | SPEC-DELEG-001 |
| Versión | 3.1 |
| Estado | Propuesta para aprobación formal |
| Fecha | 2026-11-30 |
| Propietaria | Persona usuaria (única aprobadora) |
| Sustituye a | Versiones 1 y 2 (borradores) |
| Ubicación actual | `S:\Shared-Documents\proyectos\docs\superpowers\specs\` |
| Ubicación final | Repositorio `claude-codex-delegation` (nombre provisional), carpeta `docs/` |

Historial de cambios:

| Versión | Cambio |
|---|---|
| 1.0 | Reglas dentro de `CLAUDE.md`, script en PowerShell. |
| 2.0 | Repositorio aparte, `CODEXDELEGATION.md` por `@`, instalador `npx`, script en Node, hook de freno. |
| 2.x | Configuraciones restringidas de Codex; bucles de revisión; presupuesto de delegación; se excluye el esfuerzo de la sesión de Claude. |
| 3.0 | Formalización: requisitos numerados, interfaces, criterios de aceptación, riesgos, fases y trazabilidad. |
| 3.1 | Enmienda tras M0 y tras las decisiones de la persona usuaria: cuota de Claude por get_usage (sin statusline ni snapshot), Claude puede sugerir configuraciones restringidas con justificación, instalación en ~/.claude/claude-codex-delegation/. |

## 2. Propósito y alcance

**Propósito.** Permitir que Claude Code delegue trabajo en Codex de forma que (a) se equilibre el consumo entre las dos suscripciones, (b) se aprovechen los puntos fuertes de cada agente, (c) exista revisión cruzada con tope, (d) se conserve o mejore calidad y velocidad, y (e) Claude **no pueda gastar mucha cuota de Codex sin intervención de la persona usuaria**.

**Dentro del alcance.** Medición de cuota de ambos agentes; reglas de enrutamiento y traspaso; hook de freno sobre las llamadas de Claude a Codex; presupuesto de delegación; protocolo de revisión cruzada; instalador por `npx`; plan de calibración y experimento de validación.

**Fuera del alcance.**
- Delegación automática sin confirmación (enfoque C, descartado).
- Activar el Review Gate del plugin de Codex.
- Sustituir `/usage` de Claude o `/status` de Codex.
- Controlar el modelo o el esfuerzo de la propia sesión de Claude: los gestiona la persona usuaria.
- Frenar ejecuciones de Codex lanzadas fuera de Claude Code.
- Demostrar la superioridad de un agente sobre otro.

## 3. Definiciones

| Término | Definición |
|---|---|
| Cuota | Porcentaje usado de las ventanas de 5 h y 7 días de una suscripción. |
| Cuota efectiva | El menor porcentaje restante entre las ventanas disponibles de un agente. |
| Snapshot | Descartado en 3.1 (sin efecto): la cuota de Claude llega por `get_usage` y se pasa al script como opciones. |
| Delegación larga | Llamada `rescue` (o `codex exec`/`resume`) que ejecuta o investiga; no incluye `review`, `adversarial-review`, `status`, `result` ni `cancel`. |
| Configuración restringida | Astra con cualquier esfuerzo, o cualquier modelo de Codex con esfuerzo `xhigh`, `max` o `ultra`. |
| Ronda | Una pasada de revisión, de corrección o de comprobación de bloqueantes. |
| Presupuesto | Autorización de sesión concedida por la persona usuaria para delegar sin confirmación, con límites. |
| Dato caducado | Dato de cuota con más antigüedad que el 10 % de su ventana, o con `resets_at` ya pasado. |

## 4. Actores

| Actor | Papel |
|---|---|
| Persona usuaria | Aprueba, concede presupuestos y decide en desacuerdos. |
| Claude Code | Coordina y propone delegaciones. Nunca se concede presupuesto ni permisos a sí mismo. |
| Codex | Ejecuta o revisa tareas delegadas. |
| Hook de freno | Revisa cada llamada de Bash a Codex y decide: permitir, pedir confirmación o bloquear. |
| Instalador | Copia piezas y propone cambios de configuración con confirmación. |

## 5. Requisitos funcionales

Prioridad: **D** = debe, **R** = debería. La columna V indica cómo se verifica (criterios en la sección 10).

| ID | Requisito | Prio | V |
|---|---|---|---|
| RF-01 | El sistema debe mostrar, para Claude Code y Codex, porcentaje usado y restante en las ventanas de 5 h y 7 días, hora de reinicio y antigüedad del dato. | D | CA-01, CA-02 |
| RF-02 | El sistema debe tratar como reiniciada y caducada una ventana cuyo `resets_at` ya pasó, y no mostrar su valor anterior como actual. | D | CA-03 |
| RF-03 | El sistema debe calcular la cuota efectiva y emitir una recomendación de ruta y tamaño de modelo según los umbrales de la sección 8.3. | D | CA-04 |
| RF-04 | El script de cuota no debe recomendar nunca de forma automática una configuración restringida; con cuota por encima del 50 % solo indica que es posible y que exige permiso. Claude puede sugerirla con justificación escrita, y solo puede usarla con instrucción o permiso explícitos de la persona usuaria. | D | CA-05 |
| RF-05 | Si falta el dato de un agente o está caducado, la recomendación debe avisarlo y no proponer ese agente como destino sin la advertencia. | D | CA-06 |
| RF-06 | El hook debe pedir confirmación a la persona usuaria antes de cada delegación larga cuando no haya presupuesto vigente. | D | CA-07 |
| RF-07 | El hook debe pedir confirmación siempre ante una configuración restringida, con o sin presupuesto, exigiendo justificación y máximo de rondas. | D | CA-08 |
| RF-08 | El hook debe pedir confirmación cuando la cuota efectiva del agente de destino sea menor del 15 % y la llamada sea una delegación larga. | D | CA-09 |
| RF-09 | El hook debe impedir más de una tarea de Codex activa a la vez, salvo confirmación expresa de la persona usuaria. | D | CA-10 |
| RF-10 | El hook debe contar las rondas por tarea y bloquear la que supere el tope. | D | CA-11 |
| RF-11 | La concesión del presupuesto se reserva a la persona usuaria, con confirmación del hook sobre intentos visibles y con límites de cuota consumida, número de delegaciones y tareas en segundo plano. | D | CA-12 |
| RF-12 | Un presupuesto debe caducar con la sesión de Claude o a las 4 horas, lo que ocurra antes, y no debe renovarse solo. | D | CA-13 |
| RF-13 | Al agotarse cualquier límite del presupuesto, el hook debe volver a pedir confirmación. | D | CA-14 |
| RF-14 | Ante un fallo propio del hook (lectura de cuota o de estado), debe permitir la llamada con aviso, salvo que sea una configuración restringida, en cuyo caso debe pedir confirmación. | D | CA-15 |
| RF-15 | Sin efecto (statusline descartado tras M0: la aplicación de escritorio no lo ejecuta). | D | CA-16 |
| RF-16 | El instalador debe mostrar cada cambio en `CLAUDE.md` y `settings.json` y pedir confirmación antes de escribir; debe crear copia de seguridad y ser idempotente. | D | CA-17 |
| RF-17 | El instalador debe admitir `--dry-run` y `--uninstall`. | D | CA-18 |
| RF-18 | El instalador debe comprobar `~/.codex/config.toml` y avisar si el esfuerzo por defecto es restringido, sin modificarlo. | D | CA-19 |
| RF-19 | `CODEXDELEGATION.md` debe contener enrutamiento, umbrales, configuraciones restringidas, reglas de rondas y plantilla de traspaso, y debe cargarse desde `CLAUDE.md` con `@`. | D | CA-20 |
| RF-20 | El sistema debe incluir un protocolo y una plantilla de registro para calibrar costes y para el experimento de validación. | D | CA-21 |
| RF-21 | El script de cuota debe admitir las opciones `--claude-5h`, `--claude-5h-resets`, `--claude-7d` y `--claude-7d-resets`, con los datos de `get_usage` que pasa Claude. | D | CA-22 |
| RF-22 | El script debería informar el ritmo (`pace`): porcentaje usado menos porcentaje de ventana transcurrido. | R | CA-23 |

## 6. Requisitos no funcionales

| ID | Requisito |
|---|---|
| RNF-01 | Todo el código en Node.js (`.mjs`) sin dependencias externas, compatible con la versión 24.15.0 instalada. |
| RNF-02 | Sin efecto (statusline descartado tras M0). |
| RNF-03 | El hook debe ejecutarse en menos de 300 ms por llamada de Bash, Write o Edit y debe dejar pasar sin cambios las llamadas ajenas a Codex y al presupuesto de delegación. |
| RNF-04 | Ninguna pieza modifica `settings.json` ni `CLAUDE.md` sin confirmación explícita. |
| RNF-05 | Las piezas instaladas no dependen de la unidad `S:` ni de un clon del repositorio. |
| RNF-06 | La instalación por `npx` fija la versión a una etiqueta; el repositorio se etiqueta en cada versión. |
| RNF-07 | Los scripts de cuota son de solo lectura sobre los datos de Codex y de Claude. |
| RNF-08 | Los mensajes al usuario van en español. |

## 7. Arquitectura

### 7.1 Estructura y ubicación

```
REPO claude-codex-delegation (GitHub, versionado con etiquetas)
├─ CODEXDELEGATION.md        reglas, prohibiciones, plantilla de traspaso
├─ bin/install.mjs           entrada de npx
├─ hooks/
│  └─ delegation-guard.mjs   hook de freno (PreToolUse sobre Bash, Write y Edit)
├─ lib/                      módulos compartidos
├─ agent-quota.mjs           CLI de cuota de ambos agentes
└─ docs/                     esta especificación, plantilla del experimento

PC DE LA PERSONA USUARIA (instalado, con confirmación)
~/.claude/CODEXDELEGATION.md        copia del archivo de reglas
~/.claude/CLAUDE.md                 + línea  @CODEXDELEGATION.md
~/.claude/claude-codex-delegation/  hooks/, lib/ y agent-quota.mjs (carpeta de instalación)
~/.claude/settings.json             + hook PreToolUse
~/.claude/delegation-state.json     generado por el hook y el comando de presupuesto
~/.codex/sessions/**/*.jsonl        los escribe Codex; solo se leen
```

`agent-setup` no contiene el sistema: su `windows/global/delegacion.md` enlaza al repositorio.

### 7.2 Flujo de una delegación

1. Claude obtiene su cuota con `get_usage` y ejecuta `node ~/.claude/claude-codex-delegation/agent-quota.mjs --json` con `--claude-5h/--claude-7d`.
2. Aplica enrutamiento y umbrales de `CODEXDELEGATION.md`.
3. Lanza `/codex:rescue` con `--model` y `--effort` explícitos.
4. El hook inspecciona el comando: permite, pide confirmación o bloquea.
5. Tras la tarea, revisión cruzada con tope de rondas.

## 8. Especificaciones

### 8.1 Fuentes de cuota

| Agente | Fuente | Estado de verificación |
|---|---|---|
| Codex | Último evento `token_count` con `rate_limits` en `~/.codex/sessions/**/rollout-*.jsonl`: `primary` (300 min) y `secondary` (10080 min), con `used_percent` y `resets_at` | Verificado en local el 2026-11-30 (5 % y 23 %, plan Plus) |
| Claude Code | Herramienta de la aplicación `mcp__ccd_session_mgmt__get_usage` (ventana de 5 horas y semanal, `percentUsed` y `resetsAt` en ISO), que Claude pasa al script con `--claude-5h/--claude-7d` (y `--claude-5h-resets/--claude-7d-resets` en segundos Unix). Sin esas opciones, "sin dato" | El statusline no lo ejecuta la aplicación de escritorio (verificado en M0); `get_usage` verificado en M0 |

Condiciones del dato de Claude: solo suscripciones Pro, Max y Ultra; aparece tras la primera respuesta de la API; cada ventana puede faltar. Sin sesión activa, el dato de cada agente es el de su última actividad.

### 8.2 Configuraciones restringidas

| Restringido (Codex) | Permitido sin permiso especial |
|---|---|
| `gpt-6.2-astra` con cualquier esfuerzo; cualquier modelo con esfuerzo `xhigh`, `max` o `ultra` | `gpt-6.2-sol` con esfuerzo `low`, `medium` o `high` |

Niveles declarados por Codex para Sol y Astra: `low`, `medium`, `high`, `xhigh`, `max`, `ultra` (`~/.codex/models_cache.json`). Que `xhigh` sea restringido es decisión de esta especificación.

El uso de una configuración restringida requiere indicación explícita de la persona usuaria o permiso solicitado por Claude. La petición describe la tarea, por qué el nivel por defecto no basta, la configuración propuesta, el agente que la usa, la cuota efectiva, el máximo de rondas y el coste esperado (o «coste no medido»). Una sugerencia de configuración restringida lleva la misma justificación por escrito. El permiso vale para esa tarea. Un reintento con más esfuerzo requiere permiso nuevo.

### 8.3 Umbrales y recomendación

| Cuota efectiva | Comportamiento |
|---|---|
| Más del 30 % en ambos agentes | Sigue el enrutamiento. |
| Entre 15 % y 30 % | Las tareas nuevas y largas van al otro agente si este supera el 30 %. |
| Menos del 15 % | El agente reserva su cuota para cerrar trabajo en curso o revisar un bloqueante. |

Tamaño de modelo: por encima del 30 %, nivel por defecto (Sonnet; Sol `medium`); por debajo, un nivel menos y alcance reducido. Sol `high`, Opus y Sonnet `high` están permitidos. Tabla de equivalencias al comienzo de `agent-quota.mjs`: Claude (Opus, Sonnet, Haiku, este último solo para tareas mecánicas) y Codex (`gpt-6.2-sol` con `low`, `medium`, `high`).

Los umbrales son valores iniciales no medidos (30 % y 15 % propuestos por Codex; 50 % añadido por esta especificación) y se ajustan con la calibración.

### 8.4 Hook de freno

Hook `PreToolUse`, matchers `Bash|Write|Edit` (necesarios para CA-12). Actúa solo si el comando contiene `codex-companion` o una llamada directa a `codex` (`exec`, `resume`); el resto pasa sin tocarse. Respuestas: permitir, pedir confirmación, bloquear. Las reglas se evalúan en este orden y gana la primera que aplica:

| Orden | Condición | Respuesta |
|---|---|---|
| 1 | Configuración restringida | Pedir confirmación con justificación y máximo de rondas (con o sin presupuesto) |
| 2 | Ronda por encima del tope de la tarea | Bloquear con el motivo |
| 3 | Delegación larga sin presupuesto vigente | Pedir confirmación |
| 4 | Presupuesto agotado (cuota consumida, delegaciones o tareas en segundo plano) | Pedir confirmación |
| 5 | Otra tarea de Codex activa | Bloquear, o pedir confirmación si la persona usuaria quiere paralelizar |
| 6 | Cuota efectiva del destino menor del 15 % en delegación larga | Pedir confirmación |
| 7 | Dato caducado o ausente | Permitir con aviso en la petición |
| 8 | Fallo propio del hook | Permitir con aviso |

La regla 1 prevalece sobre la 8: ante una configuración restringida, un fallo del hook también pide confirmación.

### 8.5 Presupuesto de delegación

Por defecto no existe presupuesto. La persona usuaria lo concede con un comando del instalador (por ejemplo `npx ... budget --codex-pct 10 --delegations 5 --background 1`) o editando `delegation-state.json`. Límites:

1. Puntos de cuota de Codex consumidos desde la concesión.
2. Número de delegaciones largas.
3. Tareas en segundo plano a la vez (por defecto 1).

Caduca con la sesión de Claude o a las 4 horas. No se renueva solo. Las configuraciones restringidas y los topes de rondas siguen aplicando con presupuesto. Los valores de ejemplo (10 puntos, 5 delegaciones, 4 horas) son propuestas sin medir. El porcentaje de cuota de Codex tiene poca resolución (valores enteros en los datos vistos); por eso se usan los tres límites a la vez.

### 8.6 Enrutamiento y traspaso

| Tarea | Planifica | Ejecuta | Revisa |
|---|---|---|---|
| Feature larga ASP.NET, refactor o tests | Claude fija criterios de aceptación | Codex Sol `medium` | Claude, si cambia comportamiento |
| Bug reproducible | Quien tenga la reproducción | Codex Sol `medium`, `high` si cruza capas | Claude valida causa y regresión |
| UI Angular | Claude | Claude para exploración visual; Codex con diseño cerrado | El otro, con capturas |
| Contrato Angular–ASP.NET | Claude (Opus si es difícil) | Un responsable por repositorio | El otro revisa contrato e integración |
| Investigación o documentación | El agente con las fuentes | El mismo agente | El otro, solo si guía una decisión costosa |

Es una propuesta inicial por validar. No se delega si el traspaso costaría más que hacer la tarea. Cada delegación se lanza desde la raíz Git de su repositorio, con un escritor por repositorio. Plantilla de traspaso: objetivo, repositorio y referencia Git, restricciones, evidencia, pruebas, definición de terminado y modo (solo lectura o escritura); un objetivo por delegación; en el mismo hilo solo se envía lo que cambió.

### 8.7 Revisión cruzada y rondas

Se usa solo para contratos, datos, permisos, concurrencia o regresiones difíciles de detectar. El revisor recibe repositorio, base y HEAD o diff congelado, especificación, criterios de aceptación, pruebas y zonas de riesgo, y devuelve hallazgos con severidad (`critical`, `high`, `medium`, `low`), `archivo:línea`, escenario, evidencia y corrección mínima, más veredicto y riesgo residual.

Coste de una tarea: suma por ronda del coste del autor y del revisor. Reglas:

1. Tope normal: una revisión, una ronda de corrección y una comprobación de bloqueantes.
2. Un permiso para configuración restringida declara el máximo de rondas y el agente que la usa; sin ese número no es válido.
3. Autor y revisor restringidos a la vez: sin rondas automáticas; una revisión y espera de decisión.
4. Solo uno restringido: rige el tope normal y la petición muestra el coste máximo estimado.
5. Un hallazgo nuevo en una corrección no abre otra ronda sin permiso nuevo.
6. Si persiste un desacuerdo material, decide la persona usuaria.

`review` y `adversarial-review` no admiten `--effort` y usan `~/.codex/config.toml` (hoy `medium`).

### 8.8 Instalador

Comando previsto: `npx.cmd -y github:<usuario>/claude-codex-delegation#v1.0.0`. Pasos: copiar reglas a `~/.claude/` y hooks, módulos y script a `~/.claude/claude-codex-delegation/`; mostrar el cambio en `CLAUDE.md` (`@CODEXDELEGATION.md`) y en `settings.json` (hook `PreToolUse`) y pedir confirmación; copia de seguridad; idempotencia; `--dry-run`; `--uninstall`; aviso (sin modificar) si `config.toml` tiene esfuerzo restringido por defecto. Con npm 12 o posterior puede aparecer `EALLOWGIT`; se documenta `--allow-git=root`.

## 9. Interfaces

### 9.1 `agent-quota.mjs`

| Opción | Efecto |
|---|---|
| (sin opciones) | Informe legible por pantalla. |
| `--json` | Salida JSON (esquema abajo). |
| `--claude-5h <pct>`, `--claude-5h-resets <epochSec>`, `--claude-7d <pct>`, `--claude-7d-resets <epochSec>` | Cuota de Claude según `get_usage`; sin ellas, Claude figura como "sin dato". |

Esquema JSON propuesto (el formato exacto lo fija quien construya):

```json
{
  "generatedAt": "2026-11-30T21:00:00Z",
  "agents": {
    "claude": { "available": true, "source": "reported", "ageSeconds": 40,
      "fiveHour": { "usedPct": 23.5, "resetsAt": 1738425600, "expired": false, "pace": 4.1 },
      "sevenDay": { "usedPct": 41.2, "resetsAt": 1738857600, "expired": false, "pace": -2.0 },
      "effectiveRemainingPct": 58.8 },
    "codex": { "available": true, "ageSeconds": 1200,
      "fiveHour": { "usedPct": 5, "resetsAt": 1796093065, "expired": false, "pace": 1.0 },
      "sevenDay": { "usedPct": 23, "resetsAt": 1796592781, "expired": false, "pace": 3.0 },
      "effectiveRemainingPct": 77 }
  },
  "recommendation": { "route": "codex", "modelTier": "default", "restrictedPossible": true,
    "notes": ["dato de claude con 40 s de antigüedad"] }
}
```

### 9.2 Archivos de estado

- `quota-snapshot.json`: descartado en 3.1 (sin efecto).
- `delegation-state.json`: presupuesto vigente (límites, consumo, caducidad), tareas activas y contador de rondas por tarea y repositorio.

### 9.3 Hook (a verificar en M0)

El hook recibe por stdin un JSON con la herramienta y su entrada. Bash aporta `tool_input.command`. Write y Edit aportan `tool_input.file_path`. Salida: JSON con la decisión (`allow`, `ask` o `deny`) y el texto del motivo. Los nombres exactos de campos y cómo se muestra la petición se confirman en la fase M0.

## 10. Criterios de aceptación

| ID | Criterio |
|---|---|
| CA-01 | `agent-quota.mjs` muestra para Codex los dos porcentajes y los reinicios, y coinciden con el último evento del registro. |
| CA-02 | Con `--claude-5h` y `--claude-7d` presentes, muestra los dos porcentajes de Claude con su antigüedad. |
| CA-03 | Con un `resets_at` en el pasado, la ventana aparece como reiniciada y caducada. |
| CA-04 | Con cuotas de prueba por encima y por debajo de 30 % y 15 %, la recomendación cambia como indica 8.3. |
| CA-05 | El script no emite Astra ni esfuerzo restringido como destino automático; las reglas permiten a Claude sugerirlos con justificación, nunca usarlos sin permiso. |
| CA-06 | Sin dato de un agente o con dato caducado, la salida lo advierte. |
| CA-07 | Sin presupuesto, una delegación larga produce una petición de confirmación visible. |
| CA-08 | Con `--effort ultra`, `max` o `xhigh`, o con Astra, hay petición de confirmación aunque exista presupuesto. |
| CA-09 | Con cuota efectiva simulada del 10 %, una delegación larga pide confirmación. |
| CA-10 | Con una tarea activa, una segunda se bloquea o pide confirmación. |
| CA-11 | Al superar el tope de rondas, el hook bloquea la siguiente. |
| CA-12 | La creación y ampliación del presupuesto se reservan a la persona usuaria, con confirmación del hook sobre intentos visibles de ejecutar el comando o tocar el archivo de estado. |
| CA-13 | Un presupuesto con más de 4 horas o de otra sesión deja de aplicar. |
| CA-14 | Al alcanzar el número de delegaciones o la cuota consumida del presupuesto, la siguiente pide confirmación. |
| CA-15 | Sin efecto (snapshot descartado tras M0). |
| CA-16 | Sin efecto (statusline descartado tras M0). |
| CA-17 | Ejecutar el instalador dos veces no duplica líneas ni hooks; cada cambio se confirma antes de escribirse; existe copia de seguridad. |
| CA-18 | `--dry-run` no modifica ningún archivo; `--uninstall` restaura el estado previo. |
| CA-19 | Con `config.toml` en `xhigh`, el instalador avisa y no lo modifica. |
| CA-20 | Una sesión nueva de Claude carga `CODEXDELEGATION.md` (comprobable pidiendo sus reglas). |
| CA-21 | Existen el protocolo de calibración y la plantilla de registro. |
| CA-22 | Cada porcentaje de Claude requiere la hora de reinicio de su ventana. Con `--claude-5h 40 --claude-5h-resets <reinicio>` y sin más datos de Claude, el informe incluye ese valor marcado como reportado. |
| CA-23 | El ritmo se calcula con `resets_at` y la duración de la ventana. |
| CA-24 | El hook cumple el tiempo de RNF-03 en el equipo de la persona usuaria. |

## 11. Calibración y experimento de validación

**Calibración (antes del experimento).** En los registros locales de Codex solo hay `gpt-6.2-sol` con `low` (2 llamadas) y `medium` (495 llamadas, 347 tokens de salida y 57 de razonamiento de media por llamada); no hay datos de `high`, `xhigh`, `max`, `ultra` ni Astra. Se ejecuta una tarea pequeña y fija con cada nivel permitido y, con permiso, con uno restringido, y se registra el porcentaje de cuota consumido y los tokens. Hasta tener esas mediciones, las peticiones de permiso dicen "coste no medido".

**Experimento.** Cuatro tareas pequeñas con la misma base y criterios: regresión ASP.NET con test, refactor C# con comportamiento preservado, UI Angular con captura y cambio coordinado de DTO y cliente. Cada una en dos variantes aisladas: Claude solo, y Claude coordina más Codex ejecuta. Se alterna el orden y se evalúa sin conocer el autor. Métricas: tiempo hasta aceptación, tokens por agente (ccusage), cuota antes y después, minutos de traspaso, rondas de corrección, defectos confirmados que aportó la revisión cruzada y número de delegaciones por iniciativa de Claude. Criterio de adopción: mantener la calidad y reducir el tiempo o descargar al agente con menos cuota. La construcción entrega protocolo y plantilla; la ejecución es posterior y con tareas elegidas por la persona usuaria.

## 12. Riesgos y mitigaciones

| ID | Riesgo | Mitigación |
|---|---|---|
| R-01 | El statusline no está disponible en la aplicación de escritorio y Claude Code no entrega `rate_limits` allí. | Cuota de Claude por `get_usage` (verificado en M0); si la herramienta falta, Claude pide los datos a la persona usuaria; el script funciona solo con Codex. |
| R-02 | El hook no recibe el comando completo o la petición de permiso no se ve como se espera. | Verificación en M0 antes de construir el resto. |
| R-03 | Claude delega con más frecuencia de la esperada (el subagente de rescate delega "de forma proactiva"). | Confirmación por defecto, presupuesto limitado y medición en el experimento. |
| R-04 | Resolución baja del porcentaje de cuota de Codex. | Se usan tres límites a la vez en el presupuesto. |
| R-05 | Ejecución de Codex fuera de Claude Code, no vista por el hook. | Fuera del alcance; se documenta. |
| R-06 | Hooks de RTK, Caveman o Context Mode duplicados o en conflicto con el nuevo. | Prueba de convivencia en M2. |
| R-07 | Código de GitHub ejecutado con `npx` sin fijar versión. | RNF-06: etiqueta fija. |
| R-08 | Un fallo del hook bloquea trabajo normal. | RF-14: permitir con aviso. |
| R-09 | Umbrales mal calibrados. | Calibración y ajuste con el experimento. |

## 13. Supuestos y decisiones de esta especificación

Decisiones tomadas por la redacción y sujetas a la aprobación de la persona usuaria:

- Umbrales 30 %, 15 % y 50 %; sin medir.
- `xhigh` de Codex como restringido.
- Confirmación en cada delegación larga por defecto; presupuesto solo concedido por la persona usuaria; 4 horas y 1 tarea en segundo plano; 10 puntos y 5 delegaciones como ejemplo.
- Ritmo (`pace`) como métrica adicional.
- Todo en Node, por arranque rápido y un solo lenguaje.
- Nombre del repositorio y usuario de GitHub pendientes.

Pendiente de verificar: ejecución real del plugin bajo Windows sobre `S:`; visibilidad de las sesiones delegadas en Desktop; disponibilidad de Astra y Spark; detección de tareas activas de Codex por el hook.

## 14. Fases de entrega

| Fase | Contenido | Condición de salida |
|---|---|---|
| M0 Verificación | Comprobar la fuente de cuota de Claude (`get_usage`; el statusline no corre en escritorio), comando completo en el hook y forma de la petición de permiso. | Resultados registrados (ver `m0-verification.md`). |
| M1 Cuota | `agent-quota.mjs` con las opciones `--claude-5h/--claude-7d` | CA-01 a CA-06, CA-22, CA-23 |
| M2 Freno | `delegation-guard.mjs`, presupuesto y contador de rondas | CA-07 a CA-15, CA-24 |
| M3 Instalador y reglas | `install.mjs`, `CODEXDELEGATION.md`, enlace desde `agent-setup` | CA-17 a CA-20 |
| M4 Calibración | Protocolo, plantilla y calibración | CA-21; luego experimento a decisión de la persona usuaria |

## 15. Trazabilidad

| Objetivo | Requisitos |
|---|---|
| Equilibrar consumo | RF-01 a RF-05, RF-15, RF-21, RF-22 |
| Usar puntos fuertes de cada agente | RF-19 (enrutamiento) |
| Revisión cruzada con tope | RF-10, RF-19 |
| Conservar o mejorar calidad y velocidad | RF-20 |
| Claude no gasta mucha cuota de Codex sin intervención | RF-06 a RF-14 |
| Instalación segura y reversible | RF-16 a RF-18, RNF-04 a RNF-06 |
