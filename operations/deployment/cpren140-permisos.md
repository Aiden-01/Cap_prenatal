# CPREN-140 · Perímetro de escritura y reversión

## Decisión operativa

NO-GO para cambiar permisos en AWS o reabrir Node. La revisión confirmó tres dependencias del diseño que exceden la ventana:

1. El adaptador exige ancestros root sin escritura de grupo u otros. La ruta servida cuelga de `/home/ubuntu`, un directorio que también contiene proyectos y otros dos procesos PM2 ajenos a CAP. Proteger solo los hijos permite que su dueño renombre el árbol desde el padre. La corrección requiere acordar un ancestro administrado para CAP, preferiblemente una ubicación dedicada, o demostrar la compatibilidad de aplicar protección al home compartido.
2. CAP y el daemon PM2 que también mantiene las dos aplicaciones vecinas son UID 1000. El socket y el estado persistente de PM2 pertenecen a la misma cuenta. Cerrar la escritura de archivos no impide que código bajo esa identidad dirija al daemon por su socket o altere su lista persistente. La separación efectiva requiere una identidad de ejecución de CAP y una frontera administrativa de PM2 revisadas por separado, sin cambiar los procesos vecinos.
3. El rollback CPREN-130 verifica hashes y usa `cp -a` antes de intercambiar árboles. Su donante conserva UID 1000 y su índice es escribible para ese propietario. Reintroduciría escritura al restaurar el frontend. La entrada futura debe normalizar propietario, permisos y ACL de la **copia nueva** y verificar escritura efectiva antes del intercambio bajo el lock. El paquete histórico y su manifiesto se conservan íntegros.

Estas acciones afectan rutas, identidades o lógica de recuperación fuera de una intervención de permisos. Se requiere autorización específica para diseñar y aprobar su transición. Root y un administrador con sudo completo siguen siendo una frontera de confianza. El lock común coordina operaciones administrativas cooperativas.

## Matriz observada y objetivo

| Ruta | AWS antes y al cierre | Objetivo de una ventana futura |
| --- | --- | --- |
| `/home` y `/home/ubuntu` | `root:root 0755` y `ubuntu:ubuntu 0755`. Ubuntu escribe en su home | Ancestro de CAP protegido por root. Preservar el home y los requisitos de los otros proyectos |
| Raíz CAP, `frontend`, `backend` | `ubuntu:ubuntu 0775` | Padres root sin escritura de la aplicación. Nginx y CAP atraviesan las rutas necesarias |
| `frontend/dist` | `ubuntu:ubuntu 0755`. Ubuntu puede editar y sustituir el árbol. Nginx lee | Árbol de publicación root. Nginx lee y la cuenta de ejecución no escribe. Comprobar antes y después de recuperación |
| `backend/src` | Propietario ubuntu. Directorios 0775 y archivos 0664 o 0600 | Propiedad root y lectura mínima para CAP. Preservar el acceso restringido de archivos originalmente privados. La cuenta de ejecución no escribe ni sustituye el árbol |
| `backend/node_modules` | Propietario ubuntu. Dieciséis enlaces internos, ninguno externo | Árbol aprobado root, sin escritura de CAP. Conservar bits ejecutables y enlaces internos revisados. Comprobar ABI y carga bajo el runtime correspondiente |
| Manifiestos y lockfiles npm | `ubuntu:ubuntu 0664` | Lectura para aplicación. Escritura administrativa bajo lock |
| Checkout y `.git` | `.git` pertenece a ubuntu y es escribible | Checkout de verificación root e independiente del usuario de ejecución |
| PM2 | Unidad root 0644. Estado y sockets de usuario compartidos. CAP, daemon y dos vecinos con UID 1000 | Mantener persistencia y arranque vecinos. CAP debe poder ejecutar sin permiso sobre el canal de control del administrador de despliegue. Aprobar una frontera dedicada antes del cambio |
| `.ssh` y `authorized_keys` | Cuenta ubuntu. Directorio 0700 y archivo 0600. OpenSSH `StrictModes yes` | Conservar dueño, modos y contenido. Validar una segunda conexión con host pin antes y después |
| `.cache/puppeteer`, logs, PID y temporales | Cachés y estado de PM2 escribibles por su cuenta. `/tmp` y `/var/tmp` 1777 | Escritura solo en las rutas de ejecución necesarias. Binario, dependencias y entradas PDF siguen protegidos |
| Credenciales CAP | Archivo protegido 0600. Se consultaron metadatos y acceso efectivo | Lectura mínima para ejecutar. Cualquier cambio de identidad o de metadatos de credenciales necesita autorización específica |
| Custodia CPREN-131 | Root 0700. Lock root 0600 en dev 66305, inode 1835025 | Mantener infraestructura separada de CAP. Únicamente la entrada administrativa toma el lock |
| Inspector y promotor | `cap-inspect`, política y estado del promotor ausentes | Spool de inspección separado. Admisión, autorizaciones, política, estado y candidatos bajo root |

En AWS, `www-data` y `cap-n8n` carecen de escritura sobre los árboles servidos observados. `ubuntu` es tanto la cuenta de CAP como una cuenta con sudo completo. La propuesta separa el acceso normal a archivos de la capacidad deliberadamente privilegiada. No se leyó el contenido de credenciales.

## Inventario privado y reversión exacta

Ejecutar solo durante una futura ventana autorizada, con el lock CPREN-131, respaldo externo reciente comprobado y una segunda sesión SSH funcional:

1. Aprobar una lista cerrada de ancestros y entradas. Guardar en custodia privada root 0700 un inventario antes del cambio, modo 0600. Registrar por entrada ruta canónica relativa a su raíz verificada, tipo, dispositivo, inode, número de enlaces, UID/GID, modo, ACL de acceso y por defecto, enlace literal y hash SHA-256 cuando corresponda. Las credenciales se validan por metadatos. Conservar hashes e inventario fuera del repositorio.
2. Confirmar identidad de cada entrada inmediatamente antes de aplicar. Rechazar enlaces en ancestros, destinos de enlace fuera de los árboles aprobados y archivos sustituidos o con enlaces duros inesperados. Aplicar solo filas revisadas. Los ejecutables conservan sus bits de ejecución necesarios y los archivos privados no se vuelven públicos. No ejecutar cambios recursivos indiscriminados.
3. Ejecutar bajo el descriptor adquirido. Comprobar después el acceso efectivo de CAP, Nginx y el inspector, SSH desde la segunda sesión, salud y PID, persistencia de PM2, contenido servido, dependencias, PDF y recuperación. El frontend entrante de cualquier rollback tiene que satisfacer el mismo perímetro antes del intercambio.
4. Si falla un control, mantener el lock. Restaurar en orden inverso, verificando dispositivo/inode y tipo con `lstat`. Para cada fila reponer UID/GID con `chown --no-dereference`. En archivos y directorios, reponer el modo original y después las ACL originales. Retirar únicamente ACL añadidas en entradas que carecían de ellas. Para enlaces, conservar el destino y reponer solo la propiedad del enlace. Volver a comparar el inventario exacto y los hashes bajo el lock antes de declarar el retorno o levantar el marcador de mantenimiento.

La prueba en Ubuntu ejecuta esta secuencia sobre entradas sintéticas y compara los metadatos restaurados, incluidos dev/inode, modo, enlaces, ACL y hashes. La copia histórica simulada conserva la propiedad del donante y reproduce la reapertura de escritura. En AWS se limitó la ventana a lectura, comprobación del paquete y sondas.

## Comprobaciones de cierre del 11 de diciembre de 2026

- Laboratorio Ubuntu. La aplicación leyó y ejecutó el backend y Nginx sirvió contenido protegido. El usuario de aplicación recibió denegación al escribir código, dependencias y manifiestos, incluso con la ACL preexistente del caso de prueba, y al intentar sustituir el árbol desde el padre protegido.
- La sesión SSH con host verificado siguió operativa. PM2 respondió a su consulta de estado y conservó su identificador de ejecución. PostgreSQL y n8n mantuvieron sus identificadores de ejecución. Un segundo intento sobre el lock devolvió el código de contención 75.
- El inventario privado recuperó UID, GID, modo, ACL, inode y hash originales. La verificación no destructiva del paquete histórico canónico de CPREN-130 pasó en AWS. El caso de recuperación del perímetro sigue fallando porque la copia entrante puede devolver escritura a la cuenta de aplicación.
- AWS. Las comprobaciones antes y al cierre devolvieron HTTP 200 para la salud pública y las sondas internas de CAP y n8n. Coincidieron los PID, los identificadores de ejecución, el SHA productivo y las huellas de frontend, backend, dependencias, ambos lockfiles, estado persistente de PM2 y paquetes históricos. El lock conservó UID/GID 0:0, modo 0600, dispositivo 66305 e inode 1835025.
- Chromium detectó la restricción de namespaces del laboratorio. Con un perfil AppArmor temporal limitado al ejecutable de prueba, Chrome inició, pero agotó su plazo sin producir un PDF verificable. La generación de PDF queda pendiente de validación del diseño definitivo.
