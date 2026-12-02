# Limitaciones conocidas

Desde la v3.2 no existe presupuesto: Claude decide si delegar y el hook ya no pide permiso por una delegación larga no restringida. No se garantiza que Claude no delegue sin permiso; el control de gasto descansa en las reglas de `CODEXDELEGATION.md`, en el umbral del 15 % de cuota efectiva de Codex, en la confirmación para configuraciones restringidas y en el tope de rondas. El hook pide confirmación ante intentos visibles en Bash, Write y Edit de acceder a `delegation-state.json`, pero esa protección es de mejor esfuerzo: el archivo puede modificarse por otras vías.

- La cuota de Codex solo sale de los rollouts de `~/.codex/sessions`. Un evento de más de 30 minutos o con ambas ventanas reiniciadas vuelve el dato antiguo; entonces el hook permite con un aviso y no puede frenar por cuota baja. Una sola ventana reiniciada se trata como uso desconocido y la otra ventana decide.
- El hook no detecta comandos anidados en otro shell ni comandos ofuscados. Las herramientas distintas de Bash, Write y Edit quedan fuera de los matchers instalados.
- El hook registra las tareas en segundo plano durante 7200 s. Una consulta `result` o un intento de `cancel` no permite confirmar desde `PreToolUse` que una tarea haya terminado. La entrada caduca por tiempo.
- La escritura atómica evita archivos de estado a medio escribir. Dos hooks simultáneos pueden sobrescribir un incremento si leen el mismo estado antes de guardar.
- Existe una carrera entre validar una ruta y usarla (TOCTOU). La comprobación de la ruta y la operación sobre el archivo ocurren por separado.
- Si se mueve el home al migrar un perfil, `settings.json` puede conservar el comando del hook con la ruta anterior. La configuración requiere revisión manual tras el traslado.
- Invocar el hook mediante un alias de ruta o una junction puede impedir que se ejecute como punto de entrada.
- Un include de `CODEXDELEGATION.md` que ya existía antes de la instalación puede quedar apuntando a un archivo eliminado durante la desinstalación.
- Una revisión corta en segundo plano puede hacer que delegaciones largas posteriores en el mismo repositorio pidan confirmación durante un máximo de 7200 s, incluso si la revisión ya terminó. El freno se mantiene y puede pedir una confirmación adicional.
- El parser no reconoce espacios escapados con barra invertida en el `cd` inicial. Si hay un segundo `cd`, conserva el primer destino. Interpreta como separadores de comandos los que aparecen dentro de comentarios de Bash.
