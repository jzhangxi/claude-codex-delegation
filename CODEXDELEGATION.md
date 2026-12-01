# Delegación Claude a Codex

Reglas de obligado cumplimiento. Un hook `PreToolUse` (matchers `Bash|Write|Edit`) vigila toda llamada a `codex-companion` o `codex` y protege `delegation-state.json`; si te pide confirmación o bloquea, obedece. No intentes esquivarlo.

## Cuándo delegar

- Delega solo si el contexto no es corto y el coste del traspaso es menor que hacer la tarea tú. Si el traspaso cuesta más, hazla tú.
- Un objetivo por delegación.
- Lanza cada delegación desde la raíz Git de su repositorio. Un solo escritor por repositorio.
- No delegues por iniciativa propia más allá de lo que permita el hook: sin presupuesto, cada delegación larga se confirma con la persona usuaria.
- No lances tareas paralelas de Codex sin que la persona usuaria quiera paralelizar.

## Antes de delegar

1. Obtén tu cuota de Claude con la herramienta de la aplicación `mcp__ccd_session_mgmt__get_usage` (ventana de 5 horas y semanal: `percentUsed` y `resetsAt` en ISO). Si la herramienta no está disponible, pide a la persona usuaria los dos porcentajes y sus horas de reinicio. Nunca inventes valores.
2. Ejecuta `node ~/.claude/claude-codex-delegation/agent-quota.mjs --json --claude-5h <pct> --claude-5h-resets <epochSec> --claude-7d <pct> --claude-7d-resets <epochSec>`. Convierte el `resetsAt` ISO a segundos Unix. Sin esas opciones el script informa de Claude como "sin dato".
3. Lee `recommendation` y la cuota efectiva de cada agente.
4. Dile a la persona usuaria la edad del dato (cuándo se midió).
5. Si el dato está caducado o falta, dilo expresamente. No lo presentes como cifra firme.

Umbrales (valores iniciales, sin medir), sobre la cuota efectiva:

| Cuota efectiva | Qué hacer |
|---|---|
| Más del 30 % en ambos agentes | Sigue el enrutamiento. |
| Entre 15 % y 30 % | Las tareas nuevas y largas van al otro agente si este supera el 30 %. |
| Menos del 15 % | Reserva esa cuota para cerrar trabajo en curso o revisar un bloqueante. |

- Por encima del 30 %: nivel por defecto (Sonnet; Sol `medium`). Por debajo: un nivel menos y alcance reducido.
- Permitido sin permiso: Sol `high`, Opus, Sonnet `high`. Haiku solo para tareas mecánicas.
- Configuraciones restringidas: puedes sugerirlas con justificación escrita, también con cuota alta; nunca las uses sin instrucción explícita de la persona usuaria o un permiso solicitado y concedido. Si la cuota efectiva del destino supera el 50 %, el script solo indica que son posibles y exigen permiso (nunca las recomienda solo); el 50 % no concede nada ni autoriza su uso (ver Configuraciones restringidas).
- Elige siempre el modelo y esfuerzo más baratos que basten para el rol.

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
| `gpt-6.2-astra` con cualquier esfuerzo; cualquier modelo con esfuerzo `xhigh`, `max` o `ultra` | `gpt-6.2-sol` con esfuerzo `low`, `medium` o `high` |

- Niveles declarados por Codex: `low`, `medium`, `high`, `xhigh`, `max`, `ultra`. Que `xhigh` sea restringido es decisión de la especificación.
- Puedes sugerir una configuración restringida si lo justificas por escrito. Nunca la uses sin indicación explícita de la persona usuaria o sin permiso explícito solicitado por ti y concedido.
- La sugerencia y la petición de permiso llevan la misma justificación escrita:
  1. La tarea.
  2. Por qué el nivel por defecto no basta.
  3. La configuración propuesta.
  4. La cuota efectiva.
  5. El máximo de rondas y el agente que usa la configuración (sin ese número el permiso no es válido).
  6. El coste esperado, o "coste no medido".
- Un permiso vale para esa tarea. Un reintento con más esfuerzo es un permiso nuevo: pídelo.
- Con presupuesto concedido, lo restringido sigue pidiendo confirmación.

## Revisión cruzada y rondas

Usa revisión cruzada solo para contratos, datos, permisos, concurrencia o regresiones difíciles de detectar.

- El revisor recibe repositorio, base y HEAD o diff congelado, especificación, criterios de aceptación, pruebas y zonas de riesgo.
- Devuelve hallazgos con severidad (`critical`, `high`, `medium`, `low`), `archivo:línea`, escenario, evidencia y corrección mínima, más veredicto y riesgo residual.
- El coste de una tarea es la suma por ronda del coste del autor y del revisor.

Reglas de rondas:

1. Tope normal 3: una revisión, una ronda de corrección y una comprobación de bloqueantes.
2. Permiso restringido: declara el máximo de rondas y el agente que lo usa; sin ese número no es válido.
3. Autor y revisor restringidos a la vez: sin rondas automáticas; una revisión y esperar decisión de la persona usuaria.
4. Solo uno restringido: rige el tope normal y la petición muestra el coste máximo estimado.
5. Un hallazgo nuevo en una corrección no abre otra ronda sin permiso nuevo.
6. Si persiste un desacuerdo material, decide la persona usuaria.

`review` y `adversarial-review` no admiten `--effort`: usan `~/.codex/config.toml`.

## Plantilla de traspaso

Todo traspaso lleva:

- Objetivo (uno solo).
- Repositorio y referencia Git (base y rama).
- Restricciones.
- Evidencia (errores, trazas, reproducción).
- Pruebas (cuáles ejecutar y cómo).
- Definición de terminado.
- Modo: solo lectura o escritura.

En el mismo hilo envía únicamente lo que cambió. No repitas contexto ya entregado.

## Presupuesto y confirmaciones

- Por defecto no hay presupuesto: toda delegación larga se confirma con la persona usuaria.
- Solo la persona usuaria concede presupuesto, con el comando `budget` del instalador. Límites: puntos de cuota de Codex consumidos, número de delegaciones largas, tareas en segundo plano a la vez (por defecto 1).
- El presupuesto caduca con la sesión de Claude o a las 4 h. No se renueva solo.
- Nunca crees ni edites un presupuesto. Nunca leas para editar ni modifiques `delegation-state.json`.
- Cuando el hook pida confirmación, transmite su texto íntegro a la persona usuaria y espera su respuesta. No reintentes ni reformules el comando para evitar la pregunta.
- Si el hook bloquea (ronda sobre el tope, otra tarea de Codex activa), informa del motivo y no insistas.

## Protocolo de traspaso por archivos

Adopta la práctica de la skill `subagent-driven-development` de superpowers.

- Pasa la tarea como archivo de encargo (brief) y recibe un archivo de informe aparte. No pegues contexto largo en el prompt.
- El revisor recibe un archivo de diff (lista de commits, estadística y diff completo con contexto) más el encargo y el informe.
- Dos veredictos separados: cumplimiento de la especificación y calidad del código.
- El bucle de corrección se limita por las reglas de rondas de arriba.
- Mantén un archivo de registro de progreso (ledger) con tareas, estado, commits y veredictos, para que el estado sobreviva a la compactación de contexto.
- Elige el modelo más barato que baste para cada rol (implementador, revisor de especificación, revisor de calidad).
- El implementador nunca delega a su vez y nunca revisa su propio trabajo.
- Un solo escritor por repositorio mientras dure la tarea.
