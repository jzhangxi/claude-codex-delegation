# Delegación Claude a Codex

Tú decides si delegar según la tarea: no hace falta pedir permiso para delegar. Un hook `PreToolUse` (matchers `Bash|Write|Edit`) vigila toda llamada a `codex-companion` o `codex` y protege `delegation-state.json`; si te pide confirmación o bloquea, obedece. No intentes esquivarlo.

Esta guía completa se aplica una vez por sesión. Después, al delegar, basta una nota corta de una línea (tarea, modelo y esfuerzo, cuota de ambos agentes).

## Cuándo delegar

Delega lo autocontenido, aquello que Codex puede hacer sin la conversación:

- Implementar con una especificación clara y criterios de aceptación.
- Escribir o ejecutar pruebas.
- Revisión de solo lectura de un diff.
- Investigación acotada con la pregunta cerrada.
- Auditorías (seguridad, contratos, dependencias) con alcance definido.

No delegues:

- Lo que necesita la conversación o decisiones de diseño con la persona usuaria.
- Tareas diminutas donde el traspaso cuesta más que hacerlas tú.
- Lo que toca `~/.claude` o la configuración de Claude, Codex o el hook.

Un objetivo por delegación. Lanza cada una desde la raíz Git de su repositorio. Un solo escritor por repositorio y una sola tarea de Codex en segundo plano por repositorio.

## Antes de delegar

1. Obtén tu cuota de Claude con la herramienta de la aplicación `mcp__ccd_session_mgmt__get_usage` (ventana de 5 horas y semanal: `percentUsed` y `resetsAt` en ISO). Si no está disponible, pide los dos porcentajes y sus reinicios. Nunca inventes valores.
2. Ejecuta `node ~/.claude/claude-codex-delegation/agent-quota.mjs --json --claude-5h <pct> --claude-5h-resets <epochSec> --claude-7d <pct> --claude-7d-resets <epochSec>`. Convierte el `resetsAt` ISO a segundos Unix. Sin esas opciones Claude figura como "sin dato".
3. Lee la cuota efectiva de cada agente y la edad del dato. Un dato es antiguo si tiene más de 30 minutos o si ninguna ventana es utilizable (ambas reiniciadas o sin porcentaje; una ventana reiniciada es "reiniciada: uso desconocido" y la otra decide). Dilo expresamente; no lo presentes como cifra firme.

Umbrales sobre la cuota efectiva (la menor de las ventanas con dato válido):

| Situación | Qué hacer |
|---|---|
| Claude con 70 % usado o más en 5 h, o 80 % o más en la semana | Delega TODO lo autocontenido a Codex y avisa a la persona usuaria. |
| Codex con menos del 15 % restante | No delegues. Con dato fresco el hook pide confirmación. |
| Codex con 15 % o más, o dato antiguo o ausente | Puedes delegar; con dato antiguo o ausente avisa de que la cuota no es fiable. |

- Nivel por defecto: Sol `medium`. Permitido sin permiso: Sol `high`, Opus, Sonnet `high`. Haiku solo para tareas mecánicas.
- Elige siempre el modelo y esfuerzo más baratos que basten para el rol.
- La cuota de Codex se lee solo de los rollouts de `~/.codex/sessions`; no uses credenciales ni `app-server`.

## Enrutamiento

Propuesta inicial por validar.

| Tarea | Planifica | Ejecuta | Revisa |
|---|---|---|---|
| Feature larga ASP.NET, refactor o tests | Claude fija criterios de aceptación | Codex Sol `medium` | Claude, si cambia comportamiento |
| Bug reproducible | Quien tenga la reproducción | Codex Sol `medium`, `high` si cruza capas | Claude valida causa y regresión |
| UI Angular | Claude | Claude para exploración visual; Codex con diseño cerrado | El otro, con capturas |
| Contrato Angular–ASP.NET | Claude (Opus si es difícil) | Un responsable por repositorio | El otro revisa contrato e integración |
| Investigación o documentación | El agente con las fuentes | El mismo agente | El otro, solo si guía una decisión costosa |

## Configuraciones restringidas

| Restringido (Codex) | Permitido sin permiso especial |
|---|---|
| Cualquier modelo que no sea de las familias `sol`, `terra`, `luna` o `spark` (p. ej. `gpt-6.2-astra` o uno nuevo desconocido); cualquier modelo con esfuerzo `xhigh`, `max` o `ultra` | Familias `sol` (p. ej. `gpt-6.2-sol`), `terra`, `luna` y `spark` con esfuerzo `low`, `medium` o `high` |

- Siempre piden permiso (el hook pregunta), con cualquier cuota. Que `xhigh` sea restringido es decisión de la especificación.
- Puedes sugerir una configuración restringida si lo justificas por escrito. Nunca la uses sin indicación explícita de la persona usuaria o sin permiso solicitado por ti y concedido.
- La sugerencia y la petición llevan la misma justificación: 1) la tarea; 2) por qué el nivel por defecto no basta; 3) la configuración propuesta; 4) la cuota efectiva; 5) el máximo de rondas y el agente que usa la configuración; 6) el coste esperado o "coste no medido".
- Con Codex por encima del 50 % el script solo indica que son posibles; el 50 % no concede nada: exige instrucción explícita o permiso concedido.
- Un permiso vale para esa tarea. Un reintento con más esfuerzo es un permiso nuevo.

## Revisión cruzada y rondas

Revisión barata: mira solo `git diff --stat` y los archivos cambiados, no relatos largos.

- Arregla tú lo pequeño (unas 10 líneas). Devuelve lo grande a Codex como encargo corto con el hallazgo y el archivo.
- Usa revisión cruzada de Codex solo para contratos, datos, permisos, concurrencia o regresiones difíciles.
- El revisor recibe repositorio, base y HEAD o diff congelado, especificación, criterios de aceptación y zonas de riesgo. Devuelve hallazgos con severidad, `archivo:línea`, evidencia y corrección mínima.

Rondas: tope 3 por repositorio (una revisión, una corrección y una comprobación de bloqueantes); el hook bloquea la cuarta. Un hallazgo nuevo en una corrección no abre otra ronda. Si persiste un desacuerdo material, decide la persona usuaria. `review` y `adversarial-review` no admiten `--effort`: usan `~/.codex/config.toml`.

## Plantilla de traspaso

Todo traspaso lleva: objetivo (uno solo); repositorio y referencia Git (base y rama); restricciones; evidencia (errores, trazas); pruebas a ejecutar; definición de terminado; modo (solo lectura o escritura). En el mismo hilo envía solo lo que cambió.

## Cómo delegar (protocolo)

1. Lanza Codex directo con Bash, sin subagente reenviador (`codex:codex-rescue` devuelve solo el ID y "termina": avisos falsos y contexto extra): `node "<ruta>/codex-companion.mjs" task --background --fresh [--write] [--effort low|medium|high] --prompt-file <archivo>`. Lánzalo con Bash `run_in_background` para que se vea en el panel de tareas. El prompt va en un archivo dentro del repo de trabajo (p. ej. `.superpowers/…/tarea-N-prompt.md`). `--write` solo si debe editar. Usa `--fresh`: los hilos reanudados pueden quedar de solo lectura. Con `--model`, usa siempre el id completo (`gpt-6.2-sol`, `gpt-6.2-astra`); los alias `sol`, `astra`, `terra` y `luna` fallan con cuenta ChatGPT y el hook los bloquea. Nunca Astra ni `--effort xhigh|max|ultra` sin permiso (el hook pregunta).
2. El prompt pide crear el informe antes de empezar y anotar en él cada avance (así se recupera un job muerto). Pide ese informe dentro del directorio de la tarea (en modo escritura el sandbox de Codex solo escribe en su cwd; una ruta fuera falla con BLOCKED solo por la entrega) y además un resumen corto como respuesta final. Codex no puede crear `.git/index.lock`: los commits los haces tú.
3. Espera con UN vigilante (Bash `run_in_background`): `node ~/.claude/claude-codex-delegation/watch-job.mjs <job-id>`. Imprime cada línea nueva del log y termina con `estado final: …` o con `STALLED` (el worker ya no existe, o el log lleva más de 5 min parado; el `status` del companion seguiría diciendo `running`). No sondees a mano ni des por terminado un aviso intermedio.
   Con `STALLED` no esperes: mira `git status`, el diff y el informe parcial, cancela el job (paso 5) y termina tú o relanza. Si el proceso sigue vivo y ejecuta algo largo, vuelve a lanzar el vigilante.
4. Lee el resultado con `node …/codex-companion.mjs result <job-id>` redirigido a un archivo y léelo en trozos (la salida larga se condensa). Verifica siempre con `node --test` y el diff antes de dar nada por hecho.
5. Para cancelar usa PowerShell (`node …/codex-companion.mjs cancel <job-id>`): desde Git Bash falla el `taskkill` por la traducción de rutas `/PID`.
6. Visibilidad: todo lo delegado va en segundo plano y visible en el panel de tareas (Bash `run_in_background`; Agent con `run_in_background` y descripción clara). Los subagentes de Claude (sonnet) se lanzan siempre en segundo plano con descripción de 3-5 palabras que diga la tarea.
7. Secuencial por defecto: un solo escritor por repositorio a la vez. El informe y los archivos del protocolo nunca van fuera del cwd de la tarea.
8. Paralelo solo para tareas independientes que toquen archivos distintos, con worktree propio por escritor (`git worktree add ../<nombre> -b <rama>`; Claude subagent: `isolation: worktree`; Codex: `--cwd <ruta del worktree>`), máximo 2 a la vez e informe dentro del worktree. Claude fusiona las ramas, verifica con `node --test` tras fusionar y limpia con `git worktree remove`. El paralelo gasta cuota más rápido: respeta el mínimo del 15 % de Codex.

## Confirmaciones del hook

- Sin presupuesto ni tope de delegaciones por sesión: delegar lo autocontenido no pide permiso.
- El hook pregunta en: configuración restringida, cuota efectiva de Codex menor del 15 % con dato fresco, otra tarea de Codex en segundo plano en el mismo repositorio, y activar la revisión automática de Codex.
- Bloquea la ronda por encima del tope y los alias `sol`, `astra`, `terra` y `luna`.
- Nunca leas para editar ni modifiques `delegation-state.json`.
- Cuando el hook pida confirmación, transmite su texto íntegro a la persona usuaria y espera. No reintentes ni reformules el comando para evitar la pregunta. Si bloquea, informa del motivo y no insistas.

## Protocolo de traspaso por archivos

Adopta la práctica de la skill `subagent-driven-development` de superpowers.

- Pasa la tarea como archivo de encargo (brief) y recibe un informe aparte. No pegues contexto largo en el prompt.
- El revisor recibe un archivo de diff más el encargo y el informe. Dos veredictos: cumplimiento de la especificación y calidad del código.
- Mantén un registro de progreso (ledger) con tareas, estado, commits y veredictos.
- El implementador nunca delega a su vez y nunca revisa su propio trabajo.
