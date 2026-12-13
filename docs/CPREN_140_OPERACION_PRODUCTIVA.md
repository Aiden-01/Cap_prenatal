# CAP Prenatal | Operación productiva de CI/CD

## Estado constatado

El 12 de diciembre de 2026 a las 15:40:41 de Guatemala, el promotor publicó exclusivamente el frontend de `7c3d3bbcb651fb02cdcf51767adfaffd06ed8495`, ejecución `49023911020`, intento 1, artefacto `16637878462`. Main, SHA activo y cursor coincidieron al cierre. La versión visible fue `B3n0B8zl`. El corte registró 76 respuestas HTTP 200 en 6,62 s. El propietario confirmó login, Dashboard y recarga autenticada. [Registro del piloto](https://tareajiraads.atlassian.net/browse/CPREN-140?focusedCommentId=10805)

El backend de CAP se ejecuta en `/srv/cap-prenatal`, con Node 24.24.0, identidad `cap-app`, unidad `cap-prenatal-api.service` y puerto interno 3335. Nginx sirve el frontend y reenvía la API. PM2 sigue en uso para aplicaciones vecinas. Las referencias a PM2 como supervisor de CAP y a Node 20 u otros runtimes de ensayo describen fases históricas.

| Etapa | Actor vigente |
| --- | --- |
| Pruebas, build y atestación | GitHub Actions. El blob autorizado es `2d04497210a132a14fabbb694c92682c027509bd`. |
| Detección y comprobación de metadatos | Inspector de solo lectura programado por systemd. |
| Preparación del artefacto, admisión, autorización y publicación | Operaciones manuales separadas. |
| Salud, rollback y recuperación | El adaptador verifica el corte y revierte un fallo durante la transición. Una recuperación tras confirmar un corte requiere decisión administrativa. |

## Operación del inspector

`cap-cicd-production-inspect.timer` dispara `cap-cicd-production-inspect.service` cada cinco minutos. El timer está habilitado en `timers.target`, con `AccuracySec=1min` efectivo y `Persistent=no`. El inspector corre como `cap-inspect`, con `--production-read-only`, sin capacidades Linux y con un límite de 90 segundos. Cada disparo usa una unidad `oneshot` y systemd evita que se solapen instancias del mismo servicio. La cuenta del inspector carece de permisos de escritura sobre la aplicación y de acceso a la custodia del promotor.

Sin `--stage-run`, el inspector verifica metadatos y registra resultados. La inspección manual que vincula un SHA y un run es la que descarga y prepara el paquete. La admisión vuelve a verificar la custodia con las raíces de confianza instaladas y conserva un recibo protegido. El timer utiliza la unidad genérica de metadatos y no la unidad temporal de preparación del piloto. [Plantilla de inspector](../operations/deployment/examples/cap-cicd-production-inspect.service.example) · [Plantilla del timer](../operations/deployment/examples/cap-cicd-production-inspect.timer.example)

### STOP y READY

| Componente | Directorios de control | Estado al cierre |
| --- | --- | --- |
| Inspector | STOP y READY en `/etc/cap-cicd-inspector` | READY presente, STOP ausente |
| Promotor | STOP en `/var/lib/cap-prenatal-deployments`, READY en `/etc/cap-prenatal-promoter` | STOP presente, READY ausente y ningún timer |

Para suspender la detección, aplicar STOP del inspector y esperar que termine cualquier ejecución en curso. STOP impide nuevos arranques del inspector y del emisor, incluso con el timer habilitado. Para reanudar, comprobar estado de ambas unidades, custodia, READY del inspector y estado cerrado del promotor. Retirar solo el STOP del inspector y verificar el siguiente disparo en el journal.

Abrir la vía de promoción solo dentro de una ventana autorizada y para el permiso específico. Verificar READY del promotor y conservar el control de STOP durante la ventana. Al salir, aplicar STOP primero y retirar READY. Confirmar el estado de ambos marcadores, el ledger y el journal aunque termine con error. El estado habilitado del inspector se gestiona por separado.

### Credenciales

La GitHub App CAP Prenatal CI Read limita la instalación al repositorio y a lectura de Actions, Contents, Attestations y Metadata. El emisor carga la llave cifrada con systemd, valida alcance y expiración y renueva un token por disparo. Tiene un límite de 45 segundos. Las copias de `LoadCredential` desaparecen al terminar cada unidad. El emisor sustituye atómicamente un solo token de tránsito en `tmpfs`; el directorio es root `0700` y el archivo root `0600`. Si se suspende la detección, ese archivo se puede retirar con las dos unidades inactivas. Al rotar la llave de la App, pausar el inspector, aprobar e instalar la nueva credencial cifrada, verificar un ciclo y revocar la llave anterior. Registrar únicamente metadatos, expiración y resultado.

La autoridad de promoción Ed25519 es independiente de la App. La llave privada cifrada y su respaldo quedan bajo custodia del titular fuera de AWS, GitHub y el repositorio. AWS conserva la llave pública. Para firmar, el operador revisa el documento exacto en el equipo local, usa la custodia cifrada y verifica la firma con la pública antes de transferir únicamente el permiso y su firma. El respaldo cifrado y su medio de recuperación se custodian por separado. Una prueba aislada de recuperación debe reproducir la huella pública sin usar un permiso productivo. Ante pérdida o sospecha de compromiso, aplicar STOP, retirar READY, retirar la confianza en la clave afectada en una ventana independiente y reemplazarla con una autoridad revisada. Conservar ledger y evidencias de permisos previos.

## Promoción y recuperación

1. Confirmar alcance y ventana. Verificar respaldo externo reciente restaurable, salud, espacio, ausencia de mantenimiento y de journal pendiente, estado previo, servicios vecinos y lock CPREN-131.
2. Seleccionar SHA, run, intento y artefacto. Verificar repositorio, checks, blob autorizado, atestación, integridad del paquete y del manifiesto. Admitir el paquete por el adaptador. Recalcular cambios con el grafo Git frente al SHA activo y al cursor conciliado.
3. Obtener autorización expresa para el corte. Preparar el permiso de uso único para el destino, repositorio, SHA, run/intento, artefacto, workflow, tres digests del candidato, SHA y digest previos, alcance, identificador y expiración máxima de 15 minutos. Verificar la firma Ed25519 y entregar sus dos archivos al promotor por el canal autorizado.
4. El adaptador revalida bajo el lock, consume el permiso en el ledger, persiste el journal y realiza el intercambio controlado. Confirmar SHA activo, cursor, contenido servido, salud, procesos vecinos y resultado del ledger. Cuando corresponda, pedir validación funcional del propietario. El piloto de frontend conservó el PID de CAP.
5. Si falla durante el corte, el adaptador aplica y comprueba el rollback previsto. Si hay una interrupción o rollback fallido, conservar STOP, journal, custodia y bloqueo global. Usar `recover` solo ante un corte pendiente cuya recuperación esté autorizada; un rollback fallido exige reconciliación administrativa. Tras una promoción ya consolidada, una regresión requiere una recuperación autorizada compatible con el ledger. Evitar un intercambio manual de archivos o la reutilización de un permiso consumido.

[Instalación y recuperación del adaptador](../operations/deployment/aws-installation.md) · [Lock CPREN-131](../operations/deployment/cpren131-lock.md)

## Mantenimiento y traslado

Antes de una ventana, suspender el componente afectado, comprobar que las unidades en curso terminaron y confirmar STOP del promotor, READY ausente y estado del journal. Coordinar el procedimiento con CPREN-131 y usar su lock y el marcador de mantenimiento cuando lo exija el procedimiento aprobado. Registrar el inventario y el punto de retorno. Al cerrar, revalidar salud, hashes, procesos, journals y ledger antes de reanudar el inspector y verificar su siguiente ciclo.

- **CPREN-153.** La comprobación independiente del respaldo externo sigue operativa como requisito de una ventana manual. Una publicación del monitor con `UNKNOWN/EVIDENCE_MISSING` carece de evidencia positiva para automatizar un corte. [CPREN-153](https://tareajiraads.atlassian.net/browse/CPREN-153)
- **CPREN-154.** El riesgo residual de EBS sin cifrar sigue abierto. La aceptación registrada cubrió el piloto manual de frontend. La mini PC requiere almacenamiento y volúmenes de datos cifrados, claves de recuperación custodiadas aparte y restauración comprobada antes de trasladar producción. Debe mantener salidas HTTPS, identidades separadas, lock y retorno local. La nueva identidad de destino requiere su propia autorización. [CPREN-154](https://tareajiraads.atlassian.net/browse/CPREN-154) · [CPREN-108](https://tareajiraads.atlassian.net/browse/CPREN-108)

## Evidencia del sondeo periódico

El 12 de diciembre, en hora de Guatemala, iniciaron tres ciclos exitosos a las 15:55:23, 16:05:01 y 16:10:23. STOP omitió el disparo de las 16:00:22 y evitó emitir una credencial. Los ciclos detectaron el activo y tres candidatos anteriores, y descartaron dos ejecuciones históricas por diferencia de blob. El tamaño y el número de archivos de custodia se mantuvieron. La App renovó el token tras reanudar. [Mediciones y cierre](https://tareajiraads.atlassian.net/browse/CPREN-140?focusedCommentId=10810)

La propuesta para una siguiente fase se documenta en [Promoción desatendida de cambios acotados](CPREN_140_DISENO_AUTODEPLOY.md).
