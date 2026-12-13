# CPREN-140 | Integración, instalación y primer piloto

La [guía operativa vigente](CPREN_140_OPERACION_PRODUCTIVA.md) registra la arquitectura instalada, el piloto manual productivo y el inspector periódico. Esta página conserva el procedimiento y las decisiones de la fase de ensayo.

## Runtime de CAP para CI y el piloto

El objetivo para CI y CAP en producción es Node 24.24.0 (Krypton LTS),
que incorpora los parches de seguridad publicados el 9 de diciembre de 2026.
En el laboratorio se instala el binario oficial en un prefijo separado y se
conserva Node 24.23.0 para comparar resultados y ensayar el retorno.
[Publicación oficial de Node 24.24.0](https://nodejs.org/en/blog/release/v24.24.0).

Node 24.20.0 corresponde a los ensayos históricos descritos abajo. Node 22.23.5 queda como
referencia de fase 2 y para reproducir sus artefactos. La instalación del
runtime, el entorno de PM2 y Chromium de CAP tienen rutas explícitas e
independientes del runtime de n8n. Node 24 prolonga el soporte hasta abril de
2028. Esta decisión no cambia ningún binario del servidor.

En la validación anterior en Ubuntu aislado, Node 24.23.0 aprobó las instalaciones mediante ambos
lockfiles, 1.432 pruebas de backend, 193 pruebas de Node del frontend y 327
de Vitest, lint y build. La suite estándar de backend dejó 63 pruebas
optativas omitidas. Se ejecutaron además cinco pruebas de PDF, incluidas las
dos optativas de navegador, con Chrome for Testing 148.0.7778.97. El
diagnóstico acreditó aislamiento por namespaces, namespaces de PID y red,
y seccomp-BPF. Los PDFs sintéticos se verificaron por formato carta,
paginación, logos y contenido o límites del documento según la prueba.

El backend real bajo PM2 arrancó y reinició con Node 24.20.0, devolvió
HTTP 200 en salud y 401 en la ruta protegida. Usó PostgreSQL existente en
modo de solo lectura sin aplicar migraciones. El corte de solo frontend
conservó el PID de la API. El corte combinado reinició la API. Los fallos de
API y recursos web revirtieron el corte, verificaron el manifiesto previo y
bloquearon el SHA. La interrupción del proceso después de un intercambio
nativo se recuperó con el diario y se verificó el estado servido. La
intervención ante un respaldo dañado y la parada de emergencia también se
ensayaron. La publicación nativa se probó con el motor en el laboratorio y
paquetes de ensayo firmados, separados del repositorio y los servicios de
producción.

## Integración y reglas de main

El [PR #8](https://github.com/Aiden-01/Cap_prenatal/pull/8) permanece como
borrador. En el [run inicial](https://github.com/Aiden-01/Cap_prenatal/actions/runs/46814831496)
del head `86cea2cf2bfe0d4ef3e0985a4a6290a295304009`, el workflow definitivo
`437884644` aprobó los cuatro checks con la GitHub App `15368`.
`cap-ci-candidate` quedó omitido en el evento `pull_request`. El retiro del
ensayo histórico elimina la emisión por push a la rama candidata y su
excepción en el inspector. Los runs y paquetes de la fase 2 se conservan
como evidencia histórica.

1. Verificar el diff del PR, su SHA y los cuatro checks con origen GitHub
   Actions. Las comprobaciones del PR trabajan sobre su commit de prueba de
   integración. Verificar nuevamente el head y la base antes de revisar.
   Si cambia cualquiera, esperar las comprobaciones del nuevo candidato.
2. El propietario aprueba por separado la primera integración de CI. El
   workflow de main debe existir antes de que sus checks puedan vincularse
   efectivamente en un ruleset. Mantener el deploy detenido. Si ya existe
   revisión independiente autorizada, obtenerla antes de esa integración.
3. Tras la autorización de merge, comprobar el primer run de push de main
   con su SHA exacto. Sus cuatro gates deben aprobar y el artefacto debe
   atestarse. Comprobar también que la misma identidad publica los checks
   del PR. La emisión de un ZIP firmado no es una autorización de despliegue.
4. Importar la [propuesta](../operations/deployment/examples/main-ruleset.json.example)
   inicialmente deshabilitada solo con autorización de administración.
   Comparar nombres exactos y origen de los checks, confirmar el revisor y
   comprobar que CODEOWNERS ya esté en la rama base. Activar únicamente
   cuando exista un PR capaz de satisfacer todos los requisitos. Verificar
   las reglas por lectura y probar el rechazo de un control mediante un PR
   de ensayo sin fusionarlo. Mantener prohibidos force push, borrado y bypass
   de rutina.

El orden de decisiones es validar el head del borrador, resolver quién
revisará o aprobar el modo de propietario único, autorizar marcar el PR
listo para revisión, autorizar su merge, verificar el primer candidato real
de main y autorizar por separado la activación del ruleset. La promoción
productiva requiere otra autorización. El SHA de un PR, incluso con todos
los checks aprobados, queda fuera del conjunto de versiones promocionables.

`.github/CODEOWNERS` señala las rutas sensibles y al propietario conocido.
El conector que abre PR y los pushes observados usan `Aiden-01`. La API
autenticada del conector no dio acceso al inventario de colaboradores, y la
API pública lo protegió. No se verificó otro revisor con permiso de escritura.
La revisión independiente requiere una persona autorizada distinta del autor
y del último actor que publica cambios. Con esa persona ya identificada y
autorizada, incluirla como code owner apropiado, exigir una aprobación, invalidar
aprobaciones obsoletas y requerir aprobación del último push desde otra
identidad. GitHub no admite la aprobación del autor de su propio PR. El
nombre de autor de Git no sustituye al usuario autenticado de GitHub.

Si solo está disponible el propietario, la opción operable requiere su
aprobación explícita: exigir PR, los cuatro checks, bloqueo de force push y
borrado, y bypass vacío, con cero aprobaciones obligatorias y sin exigir
aprobación de CODEOWNERS ni del último push. Esto conserva PR y CI, y
pospone la revisión independiente. Compensar el riesgo de promoción con
una autorización manual firmada fuera de GitHub sobre el SHA y artefacto
exactos. Mantenerlo documentado como modo alternativo y no activar la
configuración de revisión estricta hasta verificar otro revisor. No usar
cuentas simuladas, autoaprobación ni excepciones para un bot de escritura.

El workflow histórico de validación clínica conserva sus ramas y disparadores.
El chequeo de política de correo de main y sus PR pasa a
`cap-ci-email-policy`. El workflow anterior conserva otras ramas, PR y tags.

## Identidades y política de promoción

| Identidad | Acceso |
| --- | --- |
| CI GitHub Actions | Lectura de Contents. Identidad OIDC y escritura de Attestations solo en el job candidato. Sin acceso a AWS |
| GitHub App de lectura | Una instalación para este repositorio, con lectura de Actions, Contents, Attestations y metadatos. Sin administración, escritura o secrets de Actions |
| Inspector local `cap-inspect` | Política de root de solo lectura, token efímero de lectura y escritura limitada al spool. Sin sudo, PM2, Nginx o escritura del árbol servido |
| Administrador de política | Controla política y llave pública de promoción fuera del checkout desplegado. Aprueba cambios de ID o blob de workflow con revisión aparte |
| Propietario que aprueba | Firma una autorización de un solo uso fuera de Actions con una llave Ed25519 resguardada separadamente |
| Promotor local | Toma el lock central, verifica de nuevo el paquete y la autorización. Puede conmutar los componentes aprobados y reiniciar únicamente la API. Sin credenciales de escritura de GitHub |

La política de root fija repo e ID institucional, `refs/heads/main`, ID del
workflow definitivo, blob aprobado y los cuatro checks más
`cap-ci-candidate`. Para el primer piloto, al conciliar GitHub, registrar
el ID efectivo del workflow y calcular su blob desde la punta aprobada de
main con `git rev-parse <SHA>:.github/workflows/cap-release.yml`.
El administrador de política debe verificar el
archivo y autorizar el blob fuera de GitHub Actions. La atestación fija ruta del workflow,
firmante GitHub-hosted, SHA fuente, digest del firmante y ref. El digest
externo de GitHub, el del ZIP interno y los hashes por archivo se verifican
por separado. Antes de preparar un piloto, actualizar la réplica de solo
lectura y confirmar que el candidato coincida con la punta remota vigente.

El permiso de promoción firmado incluirá esquema, destino identificado,
SHA anterior observado, SHA destino, ref, ID de repo y workflow, blob
autorizado, run e intento, ID de artefacto, SHA-256 del ZIP, componentes,
huellas esperadas de runtime y esquema, vigencia y un identificador único.
Verificar la firma con la clave pública fijada en configuración de root y
consumir el identificador bajo el lock. Rechazar permiso expirado, reutilizado,
de otro servidor o que no concuerde con el artefacto y con el estado real.
La autorización para cambios de reglas o del propio workflow no se obtiene
del ZIP ni de la atestación generada por el workflow a revisar.

Comprobar compatibilidad con el SHA en ejecución, la huella de PostgreSQL,
dependencias y configuración. STOP, SHA previamente fallido, recuperación
pendiente, falta de lock o una diferencia de esquema/dependencias/configuración
bloquean el corte. No convertir un hold en autorización con un flag genérico.

## Instalación posterior en AWS

Este procedimiento se prepara para autorización futura. Los paths del
[inventario de infraestructura](CPREN_140_AUDITORIA_CICD.md) son referencias
que deben confirmarse en el preflight de ese día.

1. Confirmar usuario y rutas de la API de PM2, `/home/ubuntu/cap_prenatal/frontend/dist`,
   upstream loopback 3335, filesystem y permisos. Verificar Nginx, API,
   PostgreSQL, PM2, espacio e inodos. Mantener los servicios existentes.
2. Reutilizar la custodia CPREN-131 en `/var/lib/cap-prenatal-deployments` con
   `releases`, `archive`, `staging` y `logs`. Confirmar el lock existente y el
   diario duradero antes de instalar. Conservar la propiedad de artefactos y
   copias históricas. Si aún falta el lock compartido con el runbook manual,
   resolverlo y probar concurrencia antes del piloto.
3. Crear el usuario de servicio sin shell ni sudo y preparar el código
   verificado de inspección en `/opt/cap-cicd-inspector`, propiedad de root.
   Mantener política y STOP en `/etc/cap-cicd-inspector`, propiedad de root.
   Crear STOP **antes** de situar o recargar unidades. La custodia entrante
   privada `/var/lib/cap-cicd-inspector` la administra systemd. Solo una etapa
   explícita y validada copia el candidato a staging de CPREN-131.
4. Crear la GitHub App solo tras aprobación. Instalarla en este repositorio
   y conservar la clave privada en un emisor externo autorizado. El emisor
   firma un JWT RS256 de corta vida y lo canjea en
   `POST /app/installations/{installation_id}/access_tokens` restringiendo
   repo y permisos al mínimo acordado. Probar un GET de runs, artefactos y
   atestaciones y comprobar que la instalación carece de permisos de
   escritura. El emisor instala el token de corta vida en
   `/run/cap-cicd-credentials/github-read-token` con modo 0400 y reemplazo
   atómico. systemd lo copia como credencial al proceso. Verificar renovación,
   caducidad y revocación. No incluir la llave de App en el servidor ni
   depositar el token en GitHub Actions, el repositorio o logs.
5. Revisar e instalar las plantillas de
   [servicio](../operations/deployment/examples/cap-cicd-production-inspect.service.example)
   y [timer](../operations/deployment/examples/cap-cicd-production-inspect.timer.example).
   Usar `systemd-analyze verify` y `daemon-reload` en el servidor autorizado,
   dejar el timer detenido y deshabilitado y comprobar STOP. En este modo las
   unidades son de inspección; no llevan un comando de promoción.
6. Para validación manual, usar la misma cuenta y unidad temporal con la
   política protegida, la credencial systemd y `--production-read-only`.
   Registrar el SHA y `--stage-run` de forma explícita para descargar. La
   promoción sigue separada y requiere el permiso de un solo uso. El
   adaptador de cutover existente está restringido a Ubuntu aislado. Antes
   del piloto se requiere revisar y ensayar el adaptador productivo,
   incluyendo su alcance de permisos y la operación específica de PM2.
7. En contingencia, crear o conservar STOP, detener el timer y observar el
   diario. Operar manualmente con el mismo lock y el último paquete estable.
   Para desinstalar, detener y deshabilitar unidades, revocar instalación o
   token, retirar la configuración y el código bajo paths explícitos y
   recargar systemd. Conservar diario, staging referenciado, logs y backups
   de CPREN-131. La retención informa los tres paquetes recuperables más
   recientes y protege el estable, los referenciados y los pendientes.

## Primer piloto exclusivamente por activación manual

| Orden | Acción y condición de avance |
| --- | --- |
| 1. Ventanas separadas | En una ventana previa y autorizada, probar y configurar Node 24.24.0 o el parche posterior aprobado en un prefijo dedicado para CAP. Verificar firma y checksum oficiales, lockfiles, dependencias nativas y Chromium. Reiniciar solo `cap-prenatal-api` usando el binario explícito. Validar PM2, API, PDF y regresiones. Mantener el plan de retorno al binario anterior. Cerrar esa ventana antes del primer corte automatizado |
| 2. Selección | El SHA exacto se fija después del merge autorizado, del run de main y de la aprobación de promoción. No reutilizar el SHA de la rama de ensayo. Preferir un primer candidato de frontend con backend y esquema compatibles. Confirmar checkout y SHA activo real, cinco gates, procedencia, tamaño y ventana de 14 días del ZIP |
| 3. Controles previos | Validar salud, TLS, recursos, servicios, permisos, espacio e inodos, PM2 y runtimes separados. Leer la huella esperada de PostgreSQL y verificar que no existan migraciones. Mantener STOP hasta que el operador autorice la etapa manual. Resolver divergencias, journal pendiente y reglas sin comprobar antes de continuar |
| 4. Respaldo | Identificar el estable anterior en la custodia CPREN-131. Generar un paquete recuperable de los componentes a modificar, verificar SHA-256 y realizar un ensayo de restauración aislado. Verificar espacio disponible para el corte, los dos estados y el rollback. Evitar migraciones en la primera entrega |
| 5. Descarga | Ejecutar el inspector con SHA y run explícitos, validar GitHub, atestación y manifiestos, mover a staging con traspaso de solo lectura y revalidar bajo lock. Ausencia de evidencia o divergencia detiene el piloto |
| 6. Corte | Validar permiso vigente y digests de estado. Mantener timer detenido. Retirar STOP solo para la operación manual aprobada, crear journal previo al corte, hacer intercambio atómico en el mismo filesystem y reiniciar exclusivamente la API cuando cambie el backend. Registrar SHA, manifiesto y PID. Restituir STOP al cerrar |
| 7. Observación | Comparar HTML, assets, estado HTTPS, API y PM2. Revisar logs del intervalo. El propietario valida autenticado con cuentas de revisión autorizadas, sin correo real de prueba ni modificación de expedientes. Mantener la versión anterior disponible durante la observación |
| 8. Aborto y rollback | Si hay errores de procedencia, esquema, respaldo, permisos, espacio o alcance, abortar antes del corte. Si falla el servicio o su contenido tras conmutar, restaurar el paquete verificado del estado anterior, reiniciar solo la API afectada, verificar hashes y salud y bloquear el SHA fallido. Si la recuperación no verifica, conservar el diario y requerir intervención. No restaurar automáticamente un dump ni eliminar respaldos |

La primera integración modifica tooling de CI, por lo que su diff puede
producir un hold de configuración al compararlo con el SHA activo actual.
Resolverlo con una revisión manual del cambio de CI y de la línea base,
sin registrar ese SHA como app publicada ni eludir el filtro de cambios.
Para CPREN-104 se reutilizan las mismas verificaciones y el mismo formato
de diario. La política de destino debe identificar un solo host y el corte
a Mini PC requiere una autorización distinta y un traspaso de custodia
comprobado según CPREN-94.

## Auditoría y alertas de ensayo

Registrar en el diario persistente UTC, destino, SHA anterior y nuevo,
run, intento, componente, resultado, motivo, ruta controlada del backup
y verificación del manifiesto. La alerta de fallo solo se crea por transición
a fallo de preparación, publicación o recuperación. Una inspección periódica
repetida no crea otra alerta. La recuperación confirmada emite un segundo
evento. El identificador estable es una tupla de destino, SHA, clase de evento
y operación, persistida bajo el mismo lock. Una cola local registra pendiente,
entregado e intento sin mensajes duplicados ni secretos o datos clínicos.
El canal de notificación se selecciona y se prueba aparte, sin alterar n8n,
Resend ni el watchdog. Un evento de fallo de rollback requiere revisión del
operador y conserva el bloqueo hasta que se verifique la recuperación.
