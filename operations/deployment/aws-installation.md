# Instalación del promotor CAP en AWS

La [guía operativa de producción](../../docs/CPREN_140_OPERACION_PRODUCTIVA.md) registra el estado instalado y el procedimiento de operación diaria desde el piloto del 12 de diciembre de 2026.

CPREN-140 · Procedimiento para una futura ventana autorizada. Estado **NO-GO**. El diagnóstico del 11 de diciembre de 2026 fue de solo lectura. La instalación, el cambio de runtime y el primer corte requieren autorizaciones de ventana separadas.

## Inventario y condiciones de parada

| Componente | Observado | Condición de instalación |
| --- | --- | --- |
| Nginx | `/etc/nginx/sites-enabled/cap-prenatal` sirve `/home/ubuntu/cap_prenatal/frontend/dist` y deriva `/api/` al puerto local 3335 | Confirmar vhost, TLS y rutas efectivas de solo lectura |
| Express / PM2 | `cap-prenatal-api`, cuenta `ubuntu`, `backend/src/index.js`, PM2 bajo `pm2-ubuntu.service` | Confirmar PID, intérprete, cwd, modo fork, ruta del socket y cuenta. Asegurar que invocar PM2 llega a la instancia ya activa |
| Node | CAP usa Node 20.20.2. El binario dedicado previsto en `/opt/cap-prenatal/node-v24.24.0-linux-x64/bin/node` no estaba disponible en el diagnóstico | Completar antes el procedimiento de migración de runtime y su rollback, en una ventana propia |
| PostgreSQL y n8n | Activos durante el diagnóstico, unidades `postgresql@16-main.service` y `cap-prenatal-n8n.service`. n8n tiene runtime propio bajo `cap-n8n` | Confirmar nombres systemd, PID, salud de n8n, disponibilidad de PostgreSQL y tenants del host. Si difieren del perfil del adaptador, revisar código y repetir la prueba de topología |
| CPREN-131 | `/var/lib/cap-prenatal-deployments/{releases,archive,staging,logs}`, propiedad root, 0700, mismo dispositivo que el código servido. Cerca de 49 GiB libres | Confirmar lock único con todas las herramientas, espacio, inodos y prueba `RENAME_EXCHANGE` en ubicaciones descartables |
| Escritura del runtime | Directorio backend 0775 y frontend servido 0755, con propietario `ubuntu` | Falta el perímetro de directorios root requerido por el adaptador. Diseñar y ensayar la separación de identidades y resolver el cambio de layout en una ventana autorizada |
| Respaldo externo | CPREN-153 abierto | Confirmar expediente de respaldo externo reciente, integridad y restauración independiente en destino aislado. Detener instalación si falta cualquiera de los tres |

## Roles

| Rol | Acceso permitido | Control |
| --- | --- | --- |
| Inspector `cap-inspect` | HTTPS de lectura a GitHub y spool propio 0700 | Cuenta sin shell ni sudo. Unidad con `ProtectSystem=strict`, `ProtectHome=yes`, sin capacidades, `NoNewPrivileges` y credencial temporal exclusivamente de lectura |
| Administrador de política | Código, política, raíces Sigstore, llave pública y marcadores | Rutas root, ancestros sin escritura de grupo u otros. Firma y restauración externa siguen bajo custodia independiente |
| Operador firmante | Evidencia de GitHub, digests y estado previo. Llave Ed25519 privada fuera de AWS | Certificar origen, run/attempt y digest de la descarga GitHub antes de firmar. Entregar el documento y la firma por canal aprobado |
| Promotor | Comando manual local administrado para admisión, promoción o recuperación | Lock común, sin credencial GitHub, sin cron ni timer. Un administrador autorizado ejecuta el módulo fijo, con entorno limpio y archivos de entrada root |
| Usuario de aplicación | Leer código y runtime, dependencias, entorno y credenciales CAP; manejar sus sockets PM2 | Sin escritura sobre candidaturas, política, estado ni árboles sometidos a intercambio. Los ancestros actuales impiden certificar este límite |
| n8n | Sus propios procesos, estado, runtime y conexiones | Registrar identidad y salud antes y después. Mantener sus unidades fuera del alcance de los comandos |

## Secuencia de una ventana autorizada

1. El administrador verifica el respaldo con CPREN-153 y obtiene los inventarios de solo lectura. Verifica que main, el workflow autorizado y la política correspondan y que toda ruta del adaptador se haya confirmado. Detiene la ventana si cambia el origen, el grafo de commits, un servicio, la salud o la ubicación de los datos.
2. El administrador crea primero `/etc/cap-cicd-inspector/STOP` y `/var/lib/cap-prenatal-deployments/STOP` como archivos root. Confirma que no hay timers habilitados y que no existen marcadores READY. Cualquier instalación incompleta queda cerrada por ausencia de READY. Conservar STOP tras instalación y reinicio.
3. Un administrador ejecuta la ventana de runtime dedicada y la verificación funcional posterior. Aprobar en otra ventana el cambio de propietarios, layout o cuenta de aplicación que resulte necesario. Revisar revertibilidad de ambos cambios. Confirmar que todos los ancestros de las rutas administradas, el checkout de validación y las herramientas se protegen frente a las cuentas de aplicación e inspector.
4. El administrador instala el código desde un commit aprobado en una ruta root, el verificador `gh` aprobado y las unidades manuales del inspector y la credencial. Propietarios root para el código, `/etc/cap-cicd-inspector` y `/etc/cap-prenatal-promoter`. La credencial de GitHub del inspector tiene únicamente lectura. Aprovisionar `policy.json`, `trusted-root.json` con raíces verificadas por canal independiente y `authorization.pub.pem`. El checkout es una copia root con `origin/main` revisado y objetos locales para validar ancestry y blob del workflow. Utilizar un proceso de lectura controlado para actualizarlo, nunca durante un corte.
5. El administrador crea `staging/admitted`, `consumed-promotions` y el directorio `permits` de política en modo 0700, y el lock `/var/lib/cap-prenatal-deployments/lock` en 0600. Verifica que sea el mismo lock que utilizarán las herramientas CPREN-131 antes de continuar. Los paquetes de releases y el ledger son parte de la recuperación. Ante una interrupción se preservan los journals, staging, releases y ledger.
6. Con STOP aplicado, el administrador coteja el SHA servido con sus artefactos verificados y registra el mapa independiente de SHA-256 de frontend, `backend/src` y los dos manifiestos npm en `initial-state.json`. Ejecuta `python3 -B -m cap_deploy.aws_adapter initialize` desde el código protegido con entorno limpio. El adaptador compara el estado servido, la salud y los servicios y guarda el paquete base recuperable. La clasificación de diferencias puede exigir revisión manual aunque el candidato sea legítimo. Dependencias, configuración, workflow, rutas sin clasificar y migraciones quedan fuera del corte automatizado.
7. Aún con STOP, verificar otra vez permisos, unidades, timers, hashes y journal. Antes de cualquier ensayo productivo real se requiere autorización separada, incluyendo el cambio deliberado de los marcadores. Para inspección manual, la unidad requiere READY y política válidos. El promotor necesita READY con el contenido `CPREN-140-READY`. Los timers permanecen deshabilitados.
8. Tras autorizar una ventana futura, el inspector prepara explícitamente un run y SHA bajo `<sha>-<run>-<attempt>`. El administrador ejecuta `python3 -B -m cap_deploy.aws_adapter admit <candidato>`. El módulo toma el lock y copia archivos por descriptor, comprueba propietario, permisos, límites, ausencia de enlaces, integridad y atestación. La copia de custodia queda root en 0500/0400. La verificación presencial debe confirmar el envelope y el artifact ID obtenido de GitHub, ya que la firma SLSA autentica el artefacto interior y la ejecución.
9. El operador firma un permiso Ed25519 de hasta 15 minutos. El documento vincula destino, repositorio, SHA, run/attempt y artifact ID, workflow, tres digests, SHA y digest del estado previo, alcance y nonce. El administrador entrega el JSON y la firma raw de 64 bytes en `permits/<candidato>.{json,sig}`. El módulo `promote` revalida todo bajo el mismo lock, registra consumo durable, persiste el journal y efectúa el intercambio. Frontend se intercambia solo y conserva PID. Backend intercambia `src` y reinicia exclusivamente CAP. Comprobar index y assets servidos, salud privada y mediante TLS, PID CAP e identidad y salud de servicios vecinos.
10. Si falla el corte, el adaptador restaura componentes desde el release anterior y comprueba la salud. Para una interrupción, usar `recover` por decisión del administrador, con STOP presente. Un rollback fallido mantiene el bloqueo global y requiere reconciliación manual autorizada, preservando la evidencia y verificando la recuperación antes de cualquier reapertura. Nunca restaurar automáticamente un dump.
11. La custodia externa de los paquetes que exige CPREN-131, la retención de releases y una reconciliación manual firmada ante rollback fallido deben verificarse antes de operar. Cerrar la ventana con STOP aplicado, timers deshabilitados, evidencias de salud y estado en Jira.

## Validación del adaptador en Ubuntu aislado

Se ejecutó la clase real `cap_deploy.aws_adapter.AWS` con rutas, puertos y una CA TLS de laboratorio. Nginx, Express, PM2 y PostgreSQL 16 fueron procesos reales. CAP usó Node 24.24.0. n8n 2.50.9 usó Node 24.20.0, cuenta y base PostgreSQL separadas, y una unidad systemd con egreso limitado al loopback. El único workflow era inactivo y constaba de un disparador manual y un nodo sin acción. Una aprobación sintética controlada sustituyó la atestación de cada ZIP del ensayo. La admisión previa del ZIP original del run 48707473267 ya había comprobado el traspaso y la atestación sin red.

| Caso | Resultado observado |
| --- | --- |
| A. Frontend | Promovido en 0,99 s. CAP conservó PID 620 |
| B. Backend | Promovido en 1,28 s. CAP 620 → 2864. El proceso testigo de PM2 conservó PID 622 |
| C. Salud fallida | CAP sintético respondió 503 después del intercambio. El adaptador detectó `unhealthy-cap-api` |
| D. Rollback | `rollback-verified` en 9,27 s, con hashes y salud del estable restaurados |
| E. Interrupción | Hijo terminó tras `renameat2`. Persistieron el cambio servido, el journal pendiente y el consumo del permiso. El segundo proceso pudo adquirir el lock |
| F. Reinicio completo | Boot ID `9eb1dd10-b7de-4d38-831b-7ef6faf8a2fd` → `d983cf55-65f7-441f-ab0a-528a2d8a9657`. Se conservó el journal. STOP impidió promover |
| G. Recuperación tras reiniciar | `rollback-verified` en 1,00 s. Restaurados release `7aa08392a96d81f6a6d8fa5ff6ac2e9a73b3cf6c`, índice, recursos, hashes y salud |
| H. Rollback fallido | El paquete estable alterado devolvió `stable-package-digest-mismatch` y dejó el estado global `rollback-failed` |
| I. Otro SHA | Rechazado con `global-recovery-required` pese a presentar otra autorización firmada |
| J. Reutilización | Rechazada bajo el mismo estado previo y después de reiniciar |
| K. PostgreSQL y n8n | PID PG 543 y n8n 2088 durante los casos anteriores al reboot. PID PG 549 y n8n 437 durante recuperación y bloqueo posterior. Datos y huella del workflow persistieron |
| L. Alcance | El frontend conservó hashes del backend y PID de CAP. El backend conservó los hashes del frontend y el PID del testigo de PM2 |

Los usuarios de CAP y del inspector no pudieron escribir en las rutas protegidas que les correspondían. Al probar directorios pertenecientes al usuario de aplicación, el adaptador rechazó el perímetro y la reversión de dueños y modos mantuvo CAP sano. Se verificó contención real del lock en ambos sentidos entre promotor y proceso legacy. STOP, READY ausente, política inválida y permiso ausente detuvieron los caminos correspondientes. El timer histórico permaneció `disabled/inactive`. Se completaron 41 pruebas Linux con el fixture conservado de la regresión de codificación Sigstore.

La partición de la VM se amplió para el ensayo. Ubuntu cerró systemd ordenadamente durante el corte pendiente. QEMU se relanzó sobre el mismo disco cuando el reinicio de la máquina virtual se detuvo en la consola. El nuevo boot ID y los archivos persistentes evidencian un arranque completo. El montaje, usuarios, certificado, puertos, workflow y datos fueron sintéticos. En AWS aún se deben verificar el inventario de permisos efectivo, la adopción del lock por los entrypoints de producción y la restaurabilidad externa de CPREN-153.

SHA-256 del paquete de evidencia local `51c4f112a95df7a087ec34ae5b9edacf96e4b9c1827350bf5a34e5e53a212e34`. Los registros excluyen la llave de firma sintética y cualquier credencial.

## Transición de permisos y lock CPREN-131

La tabla siguiente conserva el diagnóstico histórico. La [transición dedicada CPREN-140](cpren140-transicion.md) sustituye la propuesta de proteger el home compartido. Para AWS rige el diagnóstico de [permisos actuales](cpren140-permisos.md) hasta aprobar y ejecutar la ventana dedicada.

La entrada de recuperación de CPREN-130, la coordinación de la ventana Node y el tratamiento del estado incierto se describen en el [procedimiento del lock común](cpren131-lock.md).

El perímetro de escritura se cambia con STOP presente y las operaciones de despliegue suspendidas. Guardar previamente un inventario firmado de rutas, tipo, UID/GID, modo, ACL, dispositivo e inodo. Registrar por separado las rutas que pueden crearse durante la ventana. Verificar el UID efectivo de Nginx y de CAP antes de aplicar la tabla. Los modos «por verificar» se obtienen con `stat` y `getfacl -cp` al inicio de la propia ventana.

| Ruta | Propietario y modo observado en AWS | Propuesta | Acceso efectivo |
| --- | --- | --- | --- |
| `/home/ubuntu` | `ubuntu:ubuntu 0755` | `root:root 0755` | Nginx y CAP atraviesan. El home deja de admitir nuevas entradas directas creadas por la cuenta |
| `/home/ubuntu/cap_prenatal`, `frontend`, `backend` | `ubuntu:ubuntu 0775` | `root:root 0755` | Nginx y CAP atraviesan. Solo el administrador modifica entradas |
| `frontend/dist`, subdirectorios y archivos | Raíz `ubuntu:ubuntu 0755`; entradas por verificar | Directorios `root:root 0755`, archivos `root:root 0644` | Lectura Nginx. Donante en el mismo dispositivo |
| `backend/src`, subdirectorios y archivos | Raíz `ubuntu:ubuntu 0775`; entradas por verificar | Directorios `root:root 0755`, archivos `root:root 0644` | CAP lee; el promotor intercambia un árbol completo. Los manifiestos npm se protegen con 0644 |
| `backend/node_modules` | Inventariar árbol y enlaces | Dependencias aprovisionadas por el administrador en el runtime aprobado; lectura y ejecución requeridas por CAP | Instalar en staging y conmutar en la ventana de Node. Conservar modos ejecutables selectivos |
| `/home/ubuntu/.pm2`, caché de Chromium y rutas de estado usadas por CAP | Confirmar propietario, nombres y permisos efectivos | Conservar subdirectorios escribibles por CAP y separados del código | PM2 escribe sus sockets, dumps y logs; CAP escribe caché y temporales aprobados |
| `backend/.env` y archivos de credenciales CAP | Verificar solo metadatos | Mantener lectura exclusiva de la identidad de CAP, 0600 de su cuenta o 0640 root con grupo CAP si se confirma | Leer como CAP, nunca desde el inspector. No copiar contenidos al inventario |
| Código del promotor, política, permisos, ledger, estado y `staging/admitted` | Custodia CPREN-131 `root:root 0700`; entradas nuevas por crear | Raíces privadas 0700, lock 0600, candidato 0500/0400 | Solo root. Inspector conserva únicamente su spool 0700. n8n conserva su propio estado |

Aplicar cambios exactos a los ancestros previstos. Para `dist` y `src`, preparar dos árboles verificados ya normalizados y conmutar bajo lock, en vez de recorrer el checkout de producción con `chown -R`. Mantener la topología temporal con un plan independiente para la cuenta SSH, la persistencia PM2, dependencias, Chromium y los archivos de estado. Ante una regresión y con STOP, restaurar los árboles originales y los UID, GID, modos y ACL de las entradas enumeradas. Ejecutar pruebas de salud TLS, API, autenticación y PDF en la ventana y comprobar que los dos servicios vecinos conservan salud.

La revisión del repositorio encontró los procedimientos manuales CPREN-124/130 y el intercambio y retorno de CPREN-125. El ADR CPREN-140 prevé un lock CPREN-131. La verificación previa a la ventana debe además enumerar scripts desplegados, cron, systemd, accesos de operador y comandos de soporte que puedan escribir código servido o reiniciar CAP. Los comandos históricos directos dejan de ser una vía operativa cuando se retira a los usuarios de aplicación y de despliegue el permiso sobre los árboles. Registrar un único inode regular root para todos los procesos. No reemplazar ni limpiar el lock al resolver un fallo.

Los wrappers legacy revisados deben adquirir `flock -n -E 75 /var/lib/cap-prenatal-deployments/lock` **antes** de tocar archivos, releases, PM2 o el registro de activo, y sostenerlo hasta verificar o recuperar. Deben rechazar un journal incierto y ejecutarse exclusivamente desde código root. El promotor ya adquiere ese lock internamente, por lo que no se ejecuta dentro de un wrapper que lo retenga. Para comprobar adopción, retener el lock con un proceso legacy de ensayo y ejecutar el promotor, luego invertir los roles. Probar interrupción y reinicio. Antes de rehabilitar un camino manual, comprobar que el SHA y el manifiesto estable queden reconciliados bajo el mismo lock.

## Ventanas y recuperación

| Ventana | Punto de control | Recuperación autorizada |
| --- | --- | --- |
| 1. Node CAP | Binario oficial verificado, dependencias recreadas desde lockfile, persistencia de PM2 y prueba de PDF. n8n conserva su runtime | Restaurar intérprete, dependencias y definición CAP anteriores, reiniciar exclusivamente CAP y comprobar salud |
| 2. Inspector y promotor | STOP antes de copiar unidades, READY ausente, timers disabled/inactive | Volver al código y unidades previamente inventariados bajo STOP; conservar logs, ledger y custodia |
| 3. Permisos y lock | Inventario reversible, pruebas de usuarios, mismo inode de lock y caminos manuales sustituidos | Conmutar árboles originales y restaurar metadatos verificados; reiniciar solo la API si el cambio lo exige |
| 4. Inspección y admisión | SHA, run e intento exactos, descargas y atestación, propietario y digest; inspector sin escritura sobre custodia | Rechazar admisión y preservar los artefactos de diagnóstico. Sin efecto sobre CAP |
| 5. Promoción manual | Respaldo externo restaurable CPREN-153, estado previo esperado, firma efímera y alcance delimitado | Si el corte falla, verificar restauración contra el estable y sus probes. No migrar base de datos en esta ventana |
| 6. Recuperación | STOP, journal duradero y el lock común; usar `recover` solo para un corte pendiente válido | Si falla rollback, mantener bloqueo global y reconciliar manualmente en una ventana autorizada. Preservar diario y consumo de permisos |
| 7. Autodeploy | Requiere autorización separada, evaluación de identidades y mecanismos de parada, y ensayo de reversión | Aplicar STOP y retirar habilitación de la programación aprobada. Recuperar un corte pendiente con la vía manual y el mismo lock |

## Conciliar infraestructura y desbloquear un candidato

El estado conserva `active`, el SHA de la aplicación servida, y `cursor`, el último commit cuyo cambio de infraestructura se revisó por separado. Un estado anterior sin cursor empieza con `cursor = active`. `initialize` conserva el SHA comprobado por los archivos servidos. Una conciliación mueve solo el cursor y una promoción exitosa mueve ambos.

Después de completar y verificar las ventanas de infraestructura, mantener STOP y comprobar que no haya un corte pendiente. Seleccionar el commit exacto de `origin/main` que contiene los cambios comprobados. Conservar como evidencia los registros de implementación y la versión verificada de cada artefacto instalado. Para el inventario Git, usar `Checkout(checkout).reviewed_infrastructure(cursor, target)`. Cada fila contiene ruta, modo anterior, blob anterior, modo nuevo y blob nuevo. Los ceros representan la ausencia de un archivo. El inventario admite hasta 1 MiB y los permisos de promoción conservan su límite de 8 KiB. La revisión admite las rutas CI explícitas y los archivos admitidos de `operations/deployment/`. Las reglas de dependencias, migraciones, configuración y código de aplicación siguen vigentes.

El administrador usa un documento firmado con los campos `schema: 1`, `operation: reconcile-infrastructure`, `destination`, `repository`, `evidence`, `active`, `cursor`, `target`, `workflow_blob` y `changes`. El identificador `evidence` referencia el expediente operativo. Coloca el par firmado como `reconcile-infrastructure.json` y `reconcile-infrastructure.sig` en el directorio privado de política, propiedad root y modo 0600. Ejecuta `python3 -B -m cap_deploy.aws_adapter reconcile-infrastructure` con STOP y el lock común. Se valida la historia de main, la firma, el delta exacto, el blob autorizado y la salud del estable. El journal conserva la autorización aceptada. Guardar el documento firmado original y la firma con el expediente. Cualquier cambio de infraestructura posterior, incluida una reversión, sigue en revisión hasta una autorización específica.

Un corte fallido o interrumpido queda asociado a su SHA y al identificador de permiso en el historial durable, aunque el rollback termine bien. Otro permiso no levanta el bloqueo. Con STOP y sin recuperación pendiente, un administrador puede ejecutar `clear-failure` después de verificar la causa y aprobar explícitamente un nuevo ensayo. El par `clear-failure.json` y `clear-failure.sig` usa `schema: 1`, `operation: clear-failure`, `destination`, `repository`, `evidence`, `sha` y `failed_permit`. La autorización agrega constancia de desbloqueo al historial. Los permisos consumidos siguen consumidos. Un rollback fallido conserva el bloqueo global y exige la reconciliación de recuperación descrita en la ventana 6.

La regresión reconstruyó localmente el grafo desde el SHA servido `9aabeae`, con el cambio visual de `84ccb65` sobre la infraestructura del PR. Sin cursor revisado devolvió un hold de configuración. Al conciliar el delta de infraestructura, conservó el SHA servido y clasificó el candidato exclusivamente como frontend. El ensayo no publicó el candidato ni cambió AWS.
