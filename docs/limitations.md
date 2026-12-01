# Limitaciones conocidas

Las instrucciones de `CODEXDELEGATION.md` reservan a la persona usuaria la concesión y los cambios del presupuesto. El hook pide confirmación ante intentos visibles en Bash, Write y Edit de acceder a `delegation-state.json`, o ante una invocación visible del comando `budget` por Bash. El presupuesto carece de una frontera técnica de autorización. El archivo puede modificarse por otras vías y el lector acepta un presupuesto bien formado sin verificar su procedencia.

- El hook no detecta comandos anidados en otro shell ni comandos ofuscados. Las herramientas distintas de Bash, Write y Edit quedan fuera de los matchers instalados.
- El hook registra las tareas en segundo plano durante 7200 s. Una consulta `result` o un intento de `cancel` no permite confirmar desde `PreToolUse` que una tarea haya terminado. La entrada caduca por tiempo.
- La escritura atómica evita archivos de estado a medio escribir. Dos hooks simultáneos pueden sobrescribir un incremento si leen el mismo estado antes de guardar.
- Existe una carrera entre validar una ruta y usarla (TOCTOU). La comprobación de la ruta y la operación sobre el archivo ocurren por separado.
- Si se mueve el home al migrar un perfil, `settings.json` puede conservar el comando del hook con la ruta anterior. La configuración requiere revisión manual tras el traslado.
- Invocar el hook mediante un alias de ruta o una junction puede impedir que se ejecute como punto de entrada.
- Un include de `CODEXDELEGATION.md` que ya existía antes de la instalación puede quedar apuntando a un archivo eliminado durante la desinstalación.
- Una revisión corta en segundo plano puede hacer que delegaciones largas posteriores en el mismo repositorio pidan confirmación durante un máximo de 7200 s, incluso si la revisión ya terminó. El freno se mantiene y puede pedir una confirmación adicional.
- El parser no reconoce espacios escapados con barra invertida en el `cd` inicial. Si hay un segundo `cd`, conserva el primer destino. Interpreta como separadores de comandos los que aparecen dentro de comentarios de Bash.
