# CPREN-89 — Auditoría y organización local del repositorio

Equipo Casa / HP Victus. Gestión y trazabilidad en
[CPREN-89](https://tareajiraads.atlassian.net/browse/CPREN-89), Epic CPREN-1.
Base integrada: `0e5d3877497a7aa86cca8ca0d29849c6f438a44b`.

## Inventario inicial y origen de las líneas pendientes

El inventario físico recursivo contó **376,797 archivos / 4,527,941,380 bytes**,
sin seguir cinco directorios de unión de dependencias. Se incluyeron ignorados,
`.git` y los cinco worktrees; no se confunde este total con archivos publicables.
Git en la raíz registraba 1,106 archivos versionados, dos modificados, cero
preparados y 128 sin seguimiento. La raíz estaba en
`feature/cpren-120-editor-pdf-notas-clinicas`, SHA
`6b2b723276dbb0183c294793cf5f1c61fc534360`, ya integrado en main.

Las **79,839 líneas añadidas y dos eliminadas** se explican exactamente así:

| Contenido pendiente | Archivos | Líneas añadidas |
| --- | ---: | ---: |
| Dos paquetes históricos de evidencia de tesis | 127 | 79,062 |
| Plan privado PREDEPLOY-04 | 1 | 541 |
| Actualizaciones de los informes PREDEPLOY-02/03 | 2 | 236 |
| Total | 130 | 79,839 |

Se contabilizaron líneas con separación LF, incluyendo la última línea sin LF;
las imágenes binarias no aportan líneas. Los dos informes aportaban las dos
eliminaciones. Los dos JSON mayores sumaban 21,919 y 17,928 líneas: el volumen
correspondía principalmente a resultados y logs, no a nuevas funcionalidades.

## Conservación y criterios de limpieza

Se verificaron **1,669 archivos / 118,959,365 bytes** en custodia privada fuera del
repositorio mediante SHA-256 y ACL restringida al propietario, SYSTEM y
Administradores. Los 127 archivos de tesis quedaron íntegros. El manifiesto
privado registra rutas, tamaños, hashes y la distinción entre copia y traslado.
La ubicación exacta se entrega al propietario en el cierre de CPREN-89; no se
publican paquetes brutos, cuentas de prueba, logs, dumps ni rutas de credenciales.

Se trasladaron los paquetes históricos `docs/tesis/`, el plan PREDEPLOY-04 y
23 directorios temporales revisados: ensayos PREDEPLOY, checkpoints, publicación,
diagnóstico, CPREN-125 y reconciliaciones anteriores de n8n. Son conservación
fuera del árbol de trabajo, **no destrucción de evidencia ni espacio liberado
en el disco por el mero traslado**. Los informes PREDEPLOY-02/03 conservaron
también su original privado; se publica su conclusión histórica con una
advertencia que distingue su fecha del estado actual del sistema.

La selección excluyó todos los worktrees, `.n8n-local`, respaldos y el entorno
`tmp_cpren129_victus_runtime`, que contiene bases, perfiles y configuración
operativa cuya eliminación no corresponde a esta limpieza. Tampoco se retiraron
dependencias normales, herramientas Python, fixtures, baselines, SQL, lockfiles,
workflows ni cambios funcionales. Los nombres `test`, `checkpoint` o `predeploy`
no se utilizaron como criterio suficiente para eliminar contenido.

El plan npm revisado contiene **1,089 directorios / 58,258 archivos /
592,568,879 bytes**. Antes de retirarlos se verificó cada archivo y se conservaron
**2,993 archivos distintos / 26,734,855 bytes** fuera del repositorio. Los otros
**55,265 archivos / 565,834,024 bytes** son duplicados exactos de dependencias
vigentes: 539.6 MiB lógicos de duplicados retirados. Durante la eliminación, el
espacio libre observado en C: aumentó **454,889,472 bytes (433.8 MiB)**. La medida
física puede variar con la asignación del sistema y otras escrituras; no se
equipara al tamaño lógico ni cuenta los traslados como espacio liberado.

Las copias npm revisadas se identifican por el nombre temporal y se comparan
con el paquete normal y la versión fijada en su lockfile. El retiro conserva fuera
del repositorio cualquier archivo distinto y verifica SHA-256 antes de eliminar
las copias temporales. Dos directorios sin contraparte verificable se mantienen.
La lista completa de acciones permanece en el manifiesto privado; no se publican
paquetes de dependencias.

## Prevención y contenido útil

La ampliación de `.gitignore` limita las nuevas reglas a salidas conocidas:
coverage, `.nyc_output`, reportes Playwright, `test-results`, logs/TAP en la raíz
y resultados generados de los paquetes históricos de tesis. Markdown, scripts,
casos JSON, figuras y fixtures siguen sujetos a revisión individual. No se
introduce una exclusión general de JSON, PDF, SQL, pruebas o `docs/tesis/`.

Se conservaron las once ramas originales y los cinco worktrees. La nueva rama
`codex/cpren89-limpieza-repositorio` parte de main; no recupera código funcional
de ramas antiguas ni publica la rama visual divergente. Su contenido se limita
a documentación revisada y `.gitignore`. No hay modificación de main, código
productivo, migraciones, dependencias ni workflows.

El retiro posterior de los 45 artefactos, la custodia de los scripts históricos
y las reglas de retención quedaron en el
[informe consolidado de cierre](PROPUESTA_RETIRO_ARTEFACTOS_VERSIONADOS.md).
Este documento conserva los resultados de la primera intervención local.

## Verificación proporcional

La revisión comprueba hashes de custodia, reglas de ignorado con casos positivos
y negativos, diff sin errores de espacios, alcance del commit, ausencia de
patrones de claves/tokens y coincidencia de la rama publicada. La revisión manual
de los documentos evita publicar datos clínicos identificables. No se ejecutan
pruebas generales de aplicación porque no cambia su código, ni se generan nuevas
evidencias masivas. No se accede a AWS, se despliega, se migra ni se envía correo.

Los conteos finales, eliminación de duplicados, espacio recuperado y SHA real
del commit se registran en el cierre de CPREN-89 y en el informe al propietario.
