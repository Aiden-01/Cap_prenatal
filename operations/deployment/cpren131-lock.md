# Lock operativo de CPREN-131

Las publicaciones, la recuperación y las ventanas de runtime de CAP usan el mismo archivo regular `/var/lib/cap-prenatal-deployments/lock`, root:root 0600 de un enlace, en custodia root:root 0700. La adquisición no bloqueante devuelve 75 si hay otro titular. No borrar, truncar ni reemplazar el archivo para liberar un bloqueo. Abrir el descriptor antes de la primera operación que pueda alterar el estado y conservarlo hasta comprobar la salud y el resultado. Linux libera el lock tras cerrarse la última referencia al descriptor, incluidos procesos hijos que todavía lo tengan abierto. [flock(2)](https://man7.org/linux/man-pages/man2/flock.2.html)

## Inventario y transición

| Vía | Uso a partir de esta transición |
| --- | --- |
| `/usr/local/sbin/cap-cpren130-rollback` | Entrada administrativa root para CPREN-130. `probe` comprueba exclusión y `check` verifica el paquete. `apply-frontend` es una acción real reservada para una ventana explícitamente autorizada |
| `releases/20261201T032107Z-CPREN-130-9aabeae24e78/rollback.sh` y `frontend-rollback.py` | Contenido root:root 0700 preservado. La entrada dedicada verifica el manifiesto y prepara un nuevo frontend conforme al perímetro sin ejecutar el script histórico |
| `/home/ubuntu/.cap-prenatal-cpren130.lock` | Guardado histórico del script archivado. La entrada dedicada usa exclusivamente el lock común |
| CPREN-130 backend completo y reinicio de CAP | Intervención manual bajo una sola shell root que mantiene el lock común, con los alcances y las verificaciones del paquete |
| CPREN-124, copias en `evidence/` y CPREN-125 en `archive/` | Evidencia y recuperación histórica. Retirados de la operación directa. Su recuperación exige un procedimiento autorizado separado |
| Git, copias y enlaces en el checkout, cambios de dependencias, órdenes PM2, publicación de paquetes y cambios al registro activo | Entradas manuales. Todo paso con escritura se ejecuta en la sesión autorizada bajo el lock común. Cualquier ejecución directa fuera de esa sesión queda retirada del procedimiento vigente |
| Backup PostgreSQL y monitor | Servicios independientes. Su lock de respaldo no coordina CAP |
| Promotor AWS | `AWS.locked()` toma el mismo path mediante `flock(LOCK_EX|LOCK_NB)`. Sigue sin instalarse. Verificar el estado de mantenimiento incierto antes de una futura activación |

Este cambio retira las invocaciones directas de los procedimientos operativos y deja los paquetes y manifiestos intactos. El lock es cooperativo. Las cuentas que ya pueden escribir en el checkout o ejecutar comandos como root conservan esa posibilidad técnica. La reapertura exige que el operador confirme que las vías directas permanecerán suspendidas durante la ventana. No se añadieron permisos sudo ni se cambiaron dueños del árbol servido.

## Uso desde la ventana Node

En una sola shell root con `set -euo pipefail` y `umask 077`:

~~~bash
source /usr/local/libexec/cap-cpren131-lock.sh
cpren131_acquire
cpren131_require_clear
# Después de la verificación previa y antes de tocar el estado:
cpren131_begin node-runtime
# Pasos aprobados de runtime, dependencias, CAP, salud y persistencia.
# cpren131_finish solo después de verificar el resultado o el retorno.
~~~

Ante un fallo de Node, aplicar el retorno en **esa misma shell** con el descriptor abierto. No relanzar la entrada externa de CPREN-130 ni volver a adquirir el lock. Antes de detener CAP, verificar el paquete de retorno y sus manifiestos. Tras devolver dependencias, intérprete y estado PM2, comprobar salud, identidad y hashes, y limpiar el marcador solo si el retorno fue verificado.

## Uso para recuperación de CPREN-130

La entrada normal, en una ventana autorizada, es `cap-cpren130-rollback apply-frontend`. El wrapper valida el manifiesto, mantiene el lock durante la recuperación, comprueba el índice servido y las dos rutas de salud de CAP, y conserva el frontend desplazado según el paquete original. Esta entrada solo intercambia frontend. Los probes no inician recuperación.

Para una recuperación que abarca backend, el administrador usa una shell única bajo el lock común, inicia `cpren131_begin cpren130-full` y sigue el procedimiento histórico ya autorizado para preparar los archivos del backend exacto, confirmar esquema, respaldar/recuperar rutas, y reiniciar solo CAP cuando corresponda. Si también necesita intercambiar frontend, usa el paso interno de CPREN-130 dentro de esa shell después de verificar el paquete. Comprueba salud pública y local, índice y hashes, permisos y registro de la versión servida antes de `cpren131_finish`. No invocar el wrapper externo desde esa shell.

## Interrupción, reinicio y estado incierto

Una interrupción durante un cambio puede dejar `maintenance.pending`. Tras reintentar o reiniciar, se puede tomar el mismo inode, pero la marca sigue bloqueando los caminos de escritura coordinados. No reintentar el corte por la sola disponibilidad del lock. Conservar los árboles desplazados y logs. Bajo el mismo lock, identificar la versión servida, revisar PM2, el paquete y los manifiestos, y restaurar o reconciliar en una ventana autorizada. Registrar el diagnóstico y retirar la marca solo tras verificar el estado. El promotor rechaza la marca administrativa y las operaciones administrativas ordinarias rechazan un journal de promoción pendiente, ilegible o inválido. Ambas comprobaciones ocurren bajo el lock. La recuperación explícita del promotor solo procede con su journal y sin marca administrativa. Véase la [transición dedicada](cpren140-transicion.md).

Antes de reabrir Node, confirmar exclusividad operativa y vigencia de la restauración independiente de CPREN-153. Si el respaldo del 11 de diciembre ya no satisface la ventana, verificar el más reciente y restaurarlo en aislamiento.
