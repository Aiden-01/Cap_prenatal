# PREDEPLOY-03 — Correcciones y cuarto ensayo Linux aprobado

> Registro histórico del 2 de noviembre de 2026, conservado durante CPREN-89.
> Los estados de Jira, main y autorizaciones del cuerpo corresponden a esa fecha.
> No describen el estado operativo actual ni autorizan acciones nuevas.
> La referencia integrada posterior es `0e5d3877497a7aa86cca8ca0d29849c6f438a44b`;
> el cierre del despliegue está registrado en [CPREN-124](https://tareajiraads.atlassian.net/browse/CPREN-124?focusedCommentId=10645).
> Las evidencias locales citadas se conservan en custodia privada fuera del repositorio
> (CPREN-89); sus rutas se muestran como referencias históricas, sin publicar los archivos.
> Los resultados históricos se transcriben del informe local preservado; no se repitieron
> estas validaciones ni se confirmó nuevamente su disponibilidad remota en esta limpieza.

## Resultado vigente — cuarto ensayo Linux aprobado

**2026-11-02: SUCCESS real en GitHub Actions.** Este informe posterior al ensayo
permanece **local, sin stage/commit/push adicional**. Los apartados de preparación
que siguen se conservan como historial, con sus estados y pendientes de entonces.
CPREN-120 y CPREN-126 permanecen **En revisión**; no se autoriza un quinto ensayo.

- Commit único publicado: **`6b2b723276dbb0183c294793cf5f1c61fc534360`**.
- Rama exclusiva: `feature/cpren-120-editor-pdf-notas-clinicas`; HEAD local y
  remoto confirmados idénticos. Parent `adff7e11e76a1e3ca67e02251746eedb76200654`.
- [Cuarto run 41505474787](https://github.com/Aiden-01/Cap_prenatal/actions/runs/41505474787):
  evento **push**, número **4**, attempt **1**, **completed / success**.
- Job `clinical` / `125483554495`: **18:57:53–19:03:09 UTC**, **12:57:53–13:03:09
  Guatemala**, **316 segundos**. Paso clínico **success**, exit **0**.
- Controlador **18:59:23.214–19:02:59.192 UTC**, **215.978 segundos**.
- Exactamente **14 rutas autorizadas**, 882 inserciones / 41 eliminaciones.
  Un commit y un push, sin ejecución manual ni intento posterior.
- Main continúa en `d5fae677fa462af9ca5b7174a46d3ebf21e12196`; worktrees y
  `docs/tesis/` preservados. Política n8n existente, sin cambios:
  [41505474409, success](https://github.com/Aiden-01/Cap_prenatal/actions/runs/41505474409).

Antes del commit se repitieron y aprobaron: **66** pruebas focalizadas
(4.543s), **8** de lógica, **43** DOM (7.39s), lint, build (2.74s), sintaxis de
los11 archivos JS, diff-check y staged-check. El índice coincidía con las14
rutas revisadas y sus contenidos; escaneo de patrones de claves/tokens sin
coincidencias. No se publicó trabajo ajeno ni artefactos descargados.

### Preflight completo y versiones observadas

`preflight_stage=complete`; las16 fases comenzaron tras los controles previos.
La preparación de runtime aislado aprobó en **36s**. Logs confirman acceso real
de **clinical-ci** al checkout y ejecutables antes de configurar Git. Se conserva
la ACL nominativa de recorrido sin chmod777, escritura global o sudo para el usuario.
Identidad Linux/GitHub-hosted/ref/SHA, candidato y bases sintéticas comprobados.

Se rechazaron las sondas de salida **IPv4 e IPv6** por UID; solo se habilitan
loopback y el service PostgreSQL del ensayo. No es una auditoría exhaustiva de
todos los destinos posibles. Se conservan env-i y la lista explícita de variables,
sin secretos productivos, archivos.env, SSH ni endpoints externos del CAP.

Chrome148 abrió realmente `chrome://sandbox`. Cinco controles independientes:
**Layer1=Namespace, PID namespaces=Yes, Network namespaces=Yes,
Seccomp-BPF=Yes y confirmación global positiva**. Se comprobaron flags de
lanzamiento sin opciones que desactiven sandbox. El campo Yama Non-broker No
es distinto y no sustituye ninguno de esos requisitos. Parser y negativas intactos.

La integridad aprobó sin diferencias de backend/src, manifiestos o lockfiles
respecto al candidato. La única excepción de frontend fue index.css, con hash
exacto **`9b6d24a932331046de714e25fdcdac26d82368c813bcd2a7033f0e2a6dbd7509`**.

| Componente | Versión real |
| --- | --- |
| Runner / OS | GitHub-hosted ubuntu-24.04, Ubuntu **24.04.5 LTS**, agente **2.338.2** |
| Node aplicación / npm | **v20.20.2 / 10.8.2** |
| Node DOM / herramientas | **v24.22.1**, Vitest **5.0.0**, jsdom **29.1.1** |
| Build | Vite **8.2.1**, ejecutado bajo Node20 |
| PostgreSQL service | **16.15 (Debian16.15-1.pgdg12+2)** |
| Chrome / Puppeteer | **148.0.7778.97 / 24.43.1** |
| Geometría PDF | Python **3.12.3** |

El banner de imagen indica20261025.353.1 y la variable ImageVersion del resumen
20261026.354.1; la discrepancia de metadatos se conserva, sin causa confirmada.
Las versiones de ejecutables fueron medidas. No se afirma equivalencia íntegra
con AWS ni uso de Node20 para Vitest. El nuevo reporter sí se ejecutó en Node20.

### Las16 fases: resultados efectivos

Fuente: run-summary.json del cuarto run. Duraciones del controlador en segundos.
«—» indica comandos sin conteo de casos; su aprobación corresponde a exit0.
No se suman suites solapadas como cobertura única ni skips como aprobaciones.

| Fase | Aprobadas | Fallidas | Omitidas | Canceladas | Exit | Runtime | Segundos |
| --- | ---: | ---: | ---: | ---: | ---: | --- | ---: |
| backend | 1396 | 0 | 58 | 0 | 0 | Node20.20.2 | 17.765 |
| frontend-logic | 191 | 0 | 0 | 0 | 0 | Node20.20.2 | 1.043 |
| frontend-dom | 300 | 0 | 0 | 0 | 0 | Node24.22.1 | 35.964 |
| lint | — | — | — | — | 0 | Node20.20.2 | 12.098 |
| build | — | — | — | — | 0 | Node20.20.2 | 1.731 |
| pdf-samples | 5 | 0 | 0 | 0 | 0 | Node20.20.2 | 6.675 |
| checkpoint10 | 7 | 0 | 0 | 0 | 0 | Node20.20.2 | 1.081 |
| checkpoint14 | 5 | 0 | 0 | 0 | 0 | Node20.20.2 | 2.108 |
| catalogos | 7 | 0 | 0 | 0 | 0 | Node20.20.2 | 1.181 |
| perfiles | 16 | 0 | 0 | 0 | 0 | Node20.20.2 | 48.268 |
| autoria | 15 | 0 | 0 | 0 | 0 | Node20.20.2 | 1.997 |
| notas | 21 | 0 | 0 | 0 | 0 | Node20.20.2 | 3.465 |
| seguimiento | 20 | 0 | 0 | 0 | 0 | Node20.20.2 | 62.657 |
| auth-sessions | 2 | 0 | 0 | 0 | 0 | Node20.20.2 | 0.497 |
| citas-postgres | 12 | 0 | 0 | 0 | 0 | Node20.20.2 | 0.534 |
| pdf-geometry | — | — | — | — | 0 | Python3.12.3 | 16.883 |

**Ninguna fase omitida o cancelada; cero fallos.** Los58 skips pertenecen al
backend general; los opt-in específicos corrieron después con **cero skips**.
Seguimiento cuenta20 incluyendo su test contenedor, sin tratarlos como20
escenarios independientes. Las pruebas clínicas generales no se repitieron
en Windows después de publicar.

### Timeout Linux, rollback y recorrido clínico completo

El diagnóstico estructurado real de backend contiene **ready=true,
parent=absent, child=absent, tempRemoved=true, exit_code=0**. Padre e hijo
confirmaron preparación y estaban activos antes del timeout; el caso exigió
DOCUMENT_PROCESS_TIMEOUT con deadline configurado **450ms**, terminación y
limpieza reales. No se guardó cronometraje individual de ese caso, por lo que
no se afirma una latencia de terminación exacta de450ms. No quedaron estados
Z en esta observación. Pruebas de estados POSIX, arranque lento, señales de grupo,
limpieza ante excepciones y negativas documentales también aprobaron.
No se modificó documentProcess.js/pdfTemp.js ni el timeout productivo120s.
La causa histórica exacta del fallo del tercer run continúa indeterminada;
el cuarto aporta evidencia positiva del harness corregido, sin atribuir una
vulnerabilidad productiva no demostrada.

Seguimiento **20/20**, exit0, sin skips: servicio clínico real diferenciado de
fixture; auditoría privada; fallo de auditoría revierte decisión y versión,
sin alterar control/cita; revocación devuelve PERMISO_REQUERIDO e inactividad
AUTHENTICATION_REQUIRED aun con contexto de sesión anterior. Se comprobaron
integridad paciente/embarazo, CSRF, concurrencia/idempotencia y conflictos de
versión, históricos, embarazo cerrado y recorridos de navegador.

`http-evidence.json` existe ahora, escrito al finalizar el recorrido completo:
**7 borradores** creados/recargados, seis escenarios MED/AE/EP con autoría
autenticada, directorio y externa; finalización y **6 descargas PDF HTTP200**.
Se conservó texto al navegar entre pestañas y ante errores. Respuestas
negativas reales **403 POST,409 PUT,404 GET,401 GET**; recuperación de versión
concurrente y sesión expirada comprobadas. No se consideran éxito pasos
posteriores no ejecutados: aquí el helper llegó a su evidencia final y retornó.

### UI148: diez combinaciones y observaciones visuales

Viewport de1000px de alto en todas las capturas. Cada par corresponde a claro
y oscuro, con JSON de contenedores/antecesores/CSS y PNG originales del runner.

| Ancho | ScrollWidth claro/oscuro | Título clientWidth/scrollWidth | Elementos fuera captados |
| ---: | --- | --- | --- |
| 1440 | 1440 / 1440 | 416 / 416 | 0 / 0 |
| 1280 | 1280 / 1280 | 263 / 263 | 0 / 0 |
| 768 | 768 / 768 | 308 / 308 | 0 / 0 |
| 390 | 390 / 390 | 329 / 329 | 15 / 15 (límite del recolector) |
| 320 | 320 / 320 | 259 / 259 | 15 / 15 (límite del recolector) |

Los registros móviles captados corresponden al sidebar cerrado y sus hijos,
desplazados hacia la izquierda: aside[-260,0], coherente con translateX(-100%)
de Sidebar.jsx. No son desbordamiento del documento o del título; no se
presenta falsamente una lista vacía de elementos fuera de pantalla en móvil.
El recorrido no abrió individualmente el menú móvil en esos diez estados.

La captura768 pasó de **808px** en el tercer run a **768px** en este, con título
completo en dos líneas. Se inspeccionaron visualmente768 claro y320 oscuro:
título, historial, editor y guardado visibles. **Observación residual de UI:**
a768 los controles nativos de fecha/hora quedan estrechos y el texto presentado
se aprecia parcialmente recortado. El run no falla por ello y no hay evidencia
de pérdida del valor; su legibilidad debe revisar el propietario antes de uso
clínico. A320, fecha/hora se presentan en una columna con mayor ancho. No se
corrige CSS adicional ni se dispara otro ensayo para esta observación.

### Migraciones y PDF: nueva evidencia Linux

PostgreSQL16.15 volvió a aplicar **023–030** desde estado hasta022 del baseline
main. Aprobó backup/restore sintético previo/posterior, upgrade sin pérdida
del núcleo ni grants clínicos implícitos, checksums/rechazo de alteración,
idempotencia e instalación final limpia. Catálogos MED/AE/EP, perfiles/correo,
autoría, notas, retirada final de Especialidades/clasificación y snapshots
legados se verificaron de nuevo en sus suites.
Snapshot núcleo antes/después:3roles y1paciente/embarazo/control/cita/sesión;
SHA256 **`dc94bda1cae30b8dec152fdcf6f1d3ccca8f23c44586f9cbc23b70ee575c0fcc`**.
No es un respaldo real ni acredita restauración productiva.

Geometría de **19PDF /69páginas /14renders PNG**, exit0. Todos los registros
confirman narrativa íntegra, nombres completos, fecha/hora por página, firma
y FIN DE NOTA solo al final. Logos/identificación/numeración y ausencia de
recortes o páginas extra aprobados por el verificador. Cinco muestras principales:
**1,1,2,12,2páginas**; separación mínima de firma **31.09pt**, delta máximo de
campos comparados con referencia13B **0.0pt**. Sin afirmar referencia13B para
las muestras nuevas que carecen de ella.

Revisión visual de hoja de contacto y últimas páginas completas de estrés y
límite: logos, identificación, FIN DE NOTA y firma coherentes; páginas intermedias
de la hoja de contacto sin firma. No es revisión manual de las69páginas.
Las cinco muestras quedan identificadas para aceptación institucional del propietario:

- Hoja de contacto — `tmp_predeploy03/fourth-run-41505474787/evidence/contact-sheet.png`.
- 01 Evolución breve,1p — `tmp_predeploy03/fourth-run-41505474787/evidence/pdf/01-evolucion-breve.pdf`.
- 02 Enfermería breve,1p — `tmp_predeploy03/fourth-run-41505474787/evidence/pdf/02-enfermeria-breve.pdf`.
- 03 Evolución,2p — `tmp_predeploy03/fourth-run-41505474787/evidence/pdf/03-evolucion-dos-paginas.pdf`.
- 04 Enfermería estrés,12p — `tmp_predeploy03/fourth-run-41505474787/evidence/pdf/04-enfermeria-estres.pdf`.
- 05 Evolución límite,2p — `tmp_predeploy03/fourth-run-41505474787/evidence/pdf/05-evolucion-limite-ultima-hoja.pdf`.

### Evidencias, límites y decisión

Artefacto **13169549501**, `clinical-predeploy02-6b2b723276dbb0183c294793cf5f1c61fc534360-1`,
**18557632bytes**, expira **2026-11-09 19:02:59UTC**. ZIP descargado y verificado:
**`e65b715ea28adad0cfe7e975888c31253988076838eb212a42012b09ced6c44a`**.
Se verificaron inventario, tamaños y hashes de las **111 entradas** del
manifiesto; solo JSON/PNG/PDF, sin dumps ni logs crudos. JSON escaneados sin
patrones de claves privadas/tokens/JWT. Copia local ignorada:
`tmp_predeploy03/fourth-run-41505474787/evidence/`.
Incluye run-summary, migration-readiness, http-evidence, diez layout-notas,
pdf-verification, PNG y PDF. Sin URLs firmadas o credenciales en este informe/Jira.

No hay fallos nuevos de suites que clasificar ni bloqueador CI pendiente.
El error de fixture y el desbordamiento del título quedaron resueltos; timeout
aprobado con diagnóstico Linux, sin determinar retrospectivamente el fallo previo.
Quedan la aceptación visual institucional, la observación de legibilidad768,
la diferencia de metadatos de imagen y las limitaciones de un solo entorno sintético.
La ejecución fue admitida sin bloqueo de cuota observado; el saldo de minutos/
almacenamiento de facturación sigue **No verificable** con la conexión disponible.

**GO técnico para continuar hacia una fase privada y separada de restauración,
sujeta a autorización específica del propietario. NO-GO para despliegue clínico
automático o uso productivo por esta sola evidencia.** La restauración real
no se realizó ni queda autorizada por este ensayo. Revisar el aspecto visual
antes de la puesta en uso del módulo y conservar CPREN-120/126 En revisión.

Resultados registrados en [CPREN-120, comentario10543](https://tareajiraads.atlassian.net/browse/CPREN-120?focusedCommentId=10543)
y [CPREN-126, comentario10544](https://tareajiraads.atlassian.net/browse/CPREN-126?focusedCommentId=10544),
manteniendo ambos En revisión.

Al cierre solo los informes PREDEPLOY-02/03 se modifican localmente; nada en
stage, sin commit/push posterior. No AWS, producción, main/PR, bases persistentes,
datos/respaldos reales, n8n, instalaciones ni CPREN-121. No quinto ensayo.

## Historial de preparación anterior al cuarto ensayo

2026-11-02, America/Guatemala. Casa / HP Victus / dispositivo Huguito.
CPREN-120 y CPREN-126 permanecen **En revisión** por instrucción del propietario.

**Correcciones preparadas localmente, sin commit, push ni cuarto workflow.**
La autorización cubre diagnóstico y correcciones locales; publicar/ejecutar
requiere revisión posterior del inventario. El tercer ensayo continúa
**failure**: este documento no cambia su resultado histórico.

Referencia: [tercer ensayo 41489452026](https://github.com/Aiden-01/Cap_prenatal/actions/runs/41489452026),
commit `adff7e11e76a1e3ca67e02251746eedb76200654`, rama
`feature/cpren-120-editor-pdf-notas-clinicas`.
Se revisaron el [informe PREDEPLOY-02](CPREN_PREDEPLOY_02_GITHUB_ACTIONS.md),
el [plan clínico 115–126](CPREN_PLAN_DESPLIEGUE_CLINICO_115_126.md) y la
evidencia descargada en `tmp_predeploy02/third-run-41489452026/`.
El informe local previo y `docs/tesis/` se preservaron; no se hizo pull por
existir cambios locales. No se modificó main ni ningún worktree ajeno.

## 1. Harness de seguimiento: causa confirmada y corrección

El import `service` de `seguimientoNotasService` quedaba oculto dentro del test
por `const service = serviceFixture(...)`. La fixture PostgreSQL ofrece
`start`, `verify` y `close`, sin los métodos clínicos `confirmar` y `listar`.
Dos subtests llamaban a esos métodos sobre el objeto incorrecto.

Se renombraron la variable y exclusivamente sus referencias de ciclo de vida
a **`postgresFixture`**. Se conservaron el import y las llamadas clínicas a
`service.confirmar` y `service.listar`, sus assertions, transacciones y validación
de permisos. No se cambió ningún contrato de backend productivo.

Las pruebas unitarias de seguimiento y autoría verifican permisos actuales,
sesión revocada/inactiva, identidad, elegibilidad, no atribución implícita y
snapshots legados. **La reversión transaccional real ante fallo de auditoría,
aislamiento SQL y revocación con PostgreSQL siguen pendientes de Linux.**
El test PostgreSQL local produjo **1 skip y 0 pass** por no activar el opt-in;
no se usa ese resultado como validación. No había `pg_ctl`/`psql` en PATH ni
se instaló o inició PostgreSQL en la Victus.

## 2. Timeout documental: lo demostrado y lo todavía desconocido

La assertion y el stack del fallo original no están en el artefacto del tercer
run. **No se puede demostrar cuál fue su causa raíz histórica**. Se encontraron
dos problemas observables en el diseño del test, sin demostrar un defecto del
código productivo de terminación:

1. El plazo de **450 ms** comenzaba antes de que el padre/hijo confirmaran
   arranque. Al vencer, el catch leía `child.pid` obligatoriamente; si aún no
   existía, `ENOENT` ocultaba `DOCUMENT_PROCESS_TIMEOUT`. Un caso sintético de
   arranque demorado reproduce de forma determinista archivo ausente a450ms.
2. `process.kill(pid, 0)` prueba existencia/permisos, no ejecución. En Linux,
   un proceso `Z` es un zombi terminado que todavía puede existir en `/proc`.
   El test anterior lo consideraba activo. Se prueba esta distinción con
   fixtures de estado, sin afirmar haber observado un zombi en el runner real.

La fixture nueva inicia **padre e hijo reales sintéticos** mediante IPC y espera
confirmación del hijo antes de comenzar la medición de timeout. Su preparación
tiene un límite separado de5s que **falla**, nunca aprueba, si no hay readiness.
`runDocumentProcess` recibe ese ChildProcess mediante su punto de inyección
existente `execFileImpl`; su timer, terminación y callback de salida son reales.
Se conserva **450 ms**, se comprueba que ambos procesos estaban activos antes,
que padre/hijo dejan de ejecutar después y que desaparece el directorio temporal.
El test tiene límite exterior de15s para que un fallo del harness no cuelgue CI.

La sonda solo de tests lee el estado de `/proc/<pid>/stat` en Linux, considerando
`Z`/`X` terminados; estados desconocidos, lectura inválida o permisos insuficientes
se consideran **activos** conservadoramente. El estado zombi se conserva como
tal en el diagnóstico: no se afirma que desaparezca su entrada del kernel.

La revisión del código muestra que POSIX usa un grupo independiente (`detached`)
y señales a `-pid`; el hijo hereda ese grupo. Una prueba con señales inyectadas
comprueba TERM y KILL al grupo. **La terminación real de grupo en Linux permanece
pendiente**. Windows usa el árbol de `taskkill`, validado con procesos reales.

`withPdfTempDir` ya elimina en `finally`; se añadió un caso de excepción durante
la preparación, además de la comprobación de eliminación tras timeout.
`backend/src/utils/documentProcess.js` y `pdfTemp.js` **no se modificaron**;
el timeout productivo sigue en120s. Si el siguiente diagnóstico evidencia un
defecto productivo, se requiere propuesta y revisión antes de cambiarlo.

Resultado real Windows del ensayo focalizado: readiness **true**, padre **absent**,
hijo **absent**, temporales eliminados **true**. Las seis suites focalizadas se
ejecutaron concurrentemente por archivo; esto aporta evidencia local, sin
reproducir la carga ni el sistema operativo de GitHub.

## 3. Desbordamiento del título del expediente

Evidencia original: `notas-768-claro.png` del tercer run mide **808×4154** con
viewport768. El nombre de la paciente se extiende a la derecha del encabezado.
El módulo de notas está embebido en `ExpedientePaciente`; no es un problema
originado necesariamente en `NotasClinicas.jsx` o su formulario.

Causa demostrada de ese desbordamiento del título: `.patient-hero-title` exige
**`white-space: nowrap`**. A768px se conserva la barra lateral de260px, y el
hero tiene columnas de botón y nombre. Aunque tiene `min-width:0` y
`overflow-wrap:anywhere`, `nowrap` impide el salto de línea. Las tipografías
y el navegador influyen en cuánto sobresale el texto.

Se cambia **una propiedad** en `frontend/src/index.css`: `white-space: normal`
para ese título. No se reducen fuentes, no se oculta overflow de html/body y
no se eliminan controles, contenido ni navegación. No fue necesario modificar
NotasClinicas, ExpedientePaciente ni seguimiento-notas.css.

Reproducción local acotada: componente real ExpedientePaciente/Editor con API
sintética en memoria, sin PostgreSQL ni autenticación real. Se usó el Chrome
ya instalado **156.0.8078.74**, Windows, Node **v24.11.1**; no se instaló Chrome148.
Antes, a768px el título tenía `clientWidth=308`, `scrollWidth=332`,
`whiteSpace=nowrap`. Después: **308/308**, `whiteSpace=normal`, título en dos
líneas. En Windows el documento completo ya medía768 antes; **no se reprodujo
exactamente el808 de Linux**. Se reprodujo y corrigió la salida del texto de su
columna, que la captura Linux también muestra.

Se midieron **1440,1280,768,390,320**, en **claro y oscuro**: diez combinaciones
con `document.scrollWidth=viewport` y controles del editor con ancho positivo
y dentro del viewport. Se revisó visualmente la captura768 posterior. Esto no
equivale al recorrido completo con11 notas, directorio y PostgreSQL del runner.
DOM de notas/navegación/seguimiento también aprobó, con datos simulados.
La comprobación exacta **Linux/Chrome148 y todos los tramos posteriores del
recorrido CHECKPOINT-09/10 permanecen pendientes**.

La utilidad compartida de layout se ejecuta mediante `page.evaluate` y conserva
JSON **antes** de las assertions. Registra viewport/scrollWidth, selector de
tag/clases permitidas, bounding rectangle, anchos, hasta cinco antecesores y
CSS concreto (display, grid, flex, white-space, overflow-wrap, padding y gap).
No lee texto, valores de formularios, id, cuerpos HTTP, cookies ni tokens.
Las screenshots y el bloqueo de solicitudes externas del helper se conservan.

## 4. Diagnóstico de CI y control de integridad

Se añade un segundo reporter Node: TAP permanece únicamente en logs efímeros;
el reporter estructurado produce una lista limitada de metadatos seguros.
No se parsea ni publica el YAML libre del TAP. El resumen conserva fase, exit
code, tipo/código conocido de error, archivo de prueba relativo, línea/columna,
nombre estático comprobado contra el fuente y assertion sanitizada.

Solo operandos **numéricos, booleanos o null** y operadores conocidos se conservan.
Textos/objetos, mensajes libres, stacks, rutas externas, códigos desconocidos y
nombres dinámicos se omiten. Por ejemplo, `808 strictEqual 768` queda disponible
sin narrativa o identidad. Un fallo dinámico conserva su referencia y código
permitido aunque se omita el nombre. DOM/Vitest conserva referencias seguras;
sus mensajes libres se omiten. Si la información no es verificable, no se
inventa una assertion exacta.

El diagnóstico de timeout admite únicamente readiness, estados permitidos de
padre/hijo y booleano de eliminación temporal. Rechaza claves adicionales o
texto arbitrario. Se probó un fallo intencional en un subrunner: exit1 y
assertion numérica quedaron en JSON sin convertir el fallo en éxito. Ese fallo
es una fixture de prueba del reporter; la suite que lo comprueba aprobó.

Las fases Node invocan `node --test` con los mismos archivos que el anterior
`npm test`; solo se enumeran explícitamente para añadir el reporter sin cambiar
package.json. El proceso de publicación mantiene su filtro previo, extensiones,
rechazo de enlaces simbólicos y escaneo de secretos; no se suben logs crudos.

El preflight anterior exigía igualdad absoluta de todo frontend/src respecto al
candidato74a458a, incompatible con el cambio CSS solicitado. Se conserva igualdad
de **todo backend/src, manifiestos y lockfiles**. Frontend admite exclusivamente
`frontend/src/index.css` con contenido completo SHA256 aprobado:
`9b6d24a932331046de714e25fdcdac26d82368c813bcd2a7033f0e2a6dbd7509`
(LF normalizado). Cualquier otro archivo o contenido falla. Pruebas negativas
comprueban ambas restricciones. El hash queda registrado en el resumen futuro.
Esto hace explícita la única diferencia funcional propuesta para autorización;
no abre una excepción general al control de identidad o integridad.

No se modifican workflow YAML, permisos, usuario, ACL, probes de red, sandbox,
versión de Chrome, PostgreSQL service, migraciones023–030 o dependencias.

## 5. Validaciones efectivas y límites

| Verificación local | Resultado real |
| --- | --- |
| Backend focalizado, doble reporter | **66 pass / 0 fail / 0 skip / 0 cancel**, exit0, 3.942s |
| Reporter de procesos real | Readiness true, padre/hijo absent, temporales eliminados; JSON sin logs crudos |
| Frontend lógica responsive/fecha | **8 pass / 0 fail / 0 skip**, exit0 |
| DOM notas/navegación/seguimiento | **43 pass**, 3 archivos, exit0, 6.58s |
| Visual Windows | Diez combinaciones ancho/tema; sin overflow del documento y controles medidos dentro del viewport |
| Lint | `npm run lint`, exit0 |
| Build | `npm run build`, exit0, Vite8.2.1, 3.11s |
| Sintaxis | Node --check en los11 archivos JavaScript nuevos/modificados, aprobada |
| Diff | `git diff --check` aprobado |
| Seguimiento PostgreSQL | **1 omitida / 0 aprobadas**; integración SQL pendiente |
| Linux/Chrome148 y Node20 reporter | **No ejecutado**; pendiente de autorización del cuarto ensayo |

Comando focalizado: `node --test` con `pdfProcessHardening`, `predeploy03Diagnostics`,
`seguimientoNotas`, `autoriaClinica`, `predeploy02ChromeSandbox` y `predeploy02Safety`.
Todos los ensayos locales se hicieron con Node24.11.1 instalado; no se afirma
haber probado el nuevo reporter en Node20. Se conservan los engines del candidato.

Hubo fallos instrumentales durante preparación: Chrome no pudo arrancar bajo el
sandbox del agente; una prueba de terminación quedó bloqueada allí y se cerraron
solo sus cuatro procesos sintéticos identificados. Se repitió fuera de ese
sandbox con autorización y pasó. Vitest también falló inicialmente por ENOENT
en el directorio temporal del agente; fuera de él pasaron las tres suites.
No se desactivó el sandbox de Chrome. El reporter nuevo requirió corregir la
ruta Windows a file URL y separar NODE_TEST_CONTEXT del subrunner de su test;
el estado final está cubierto por la prueba de integración aprobada.

Avisos no bloqueantes: Browserslist desactualizado y tiempos de plugins del build;
no se actualizaron datos/dependencias ni se instaló software para silenciarlos.

Evidencia de trabajo local, ignorada y sin propuesta de publicación:
`tmp_predeploy03/before/`, `tmp_predeploy03/after/`, `visual-local.cjs` y
`process-diagnostics.jsonl`. La entrada frontend temporal se eliminó tras las
sondas para no interferir con lint. No se editaron los artefactos originales
del tercer run. Las copias de PDF Linux siguen siendo las de PREDEPLOY-02.

## 6. Inventario completo propuesto para revisión

| Ruta | Cambio |
| --- | --- |
| `.github/clinical/run-predeploy02.cjs` | Integración de reporter y excepción CSS exacta con integridad conservada |
| `.github/clinical/candidate-integrity.cjs` | Nuevo guard estricto de archivo/hash CSS |
| `.github/clinical/node-test-reporter.cjs` | Nuevo reporter limitado de eventos Node |
| `.github/clinical/test-failure-diagnostics.cjs` | Nuevo filtro compartido de metadatos/error/estado |
| `backend/test/seguimientoNotasPostgres.test.js` | Renombrar solo fixture; servicio clínico intacto |
| `backend/test/pdfProcessHardening.test.js` | Readiness, estado Linux, limpieza y casos negativos;450ms conservados |
| `backend/test/fixtures/document-process-tree.cjs` | Nueva fixture padre/hijo IPC sintética |
| `backend/test/helpers/syntheticProcessState.js` | Nueva sonda de procesos para tests |
| `backend/test/helpers/notasCheckpoint09Browser.js` | Guardar diagnóstico sanitizado antes de assertion |
| `backend/test/helpers/layoutDiagnostics.js` | Nuevo recolector de geometría/CSS sin contenido |
| `backend/test/predeploy03Diagnostics.test.js` | Nuevas pruebas de privacidad, reporter e integridad |
| `frontend/src/index.css` | Una propiedad: permitir wrap del título de paciente |
| `docs/CPREN_PREDEPLOY_02_GITHUB_ACTIONS.md` | Informe local previo preservado y referencia al nuevo trabajo |
| `docs/CPREN_PREDEPLOY_03_CORRECCIONES_LINUX.md` | Este diagnóstico e inventario |

**14 archivos propuestos; ninguno preparado para commit.** `docs/tesis/` es
trabajo ajeno preexistente, no forma parte del inventario. No se modificaron
datos, migraciones históricas, código de procesos productivo ni lockfiles.
HEAD local/origin sigue en `adff7e11e76a1e3ca67e02251746eedb76200654`.
Main y worktrees conservan sus SHAs previos.

## 7. Recomendación y riesgos residuales

Se recomienda **autorizar un cuarto ensayo controlado después de revisar este
inventario**, para validar las correcciones en Linux y obtener el diagnóstico
que faltaba. Esta recomendación **no constituye autorización ni GO clínico**.
Se mantiene **NO-GO para despliegue o siguiente fase operativa**.

Pendientes obligatorios: preflight completo intacto; reporter real Node20;
timeout/grupo y estados Linux; seguimiento PostgreSQL con rollback, revocación,
inactividad y aislamiento; UI148 en cinco anchos y ambos temas con todo el
recorrido posterior; suites completas y PDF sin regresiones. La causa exacta
del fallo original de timeout sigue abierta y puede reaparecer como defecto
real; no se modificará su lógica productiva sin revisión.

No hubo AWS, despliegue, main/PR, cuarto workflow, migraciones persistentes,
respaldos/pacientes reales, n8n, instalaciones o inicio de CPREN-121. El ensayo
de restauración real privada conserva su autorización separada pendiente.
Este trabajo se detiene localmente para revisión del propietario.

Registro Jira de esta preparación:
[CPREN-120, comentario10539](https://tareajiraads.atlassian.net/browse/CPREN-120?focusedCommentId=10539)
y [CPREN-126, comentario10540](https://tareajiraads.atlassian.net/browse/CPREN-126?focusedCommentId=10540).
