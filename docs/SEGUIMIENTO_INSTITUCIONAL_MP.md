# Seguimiento institucional de embarazos y casos MP

Registro del 10 de diciembre de 2026, equipo **Trabajo**. Rama `feature/alertas-seguimiento-mp` sobre `2898575`. Jira permanece desactivado según el reporte de recuperación **CA-4366747**. Las fases **01 a 05 están implementadas y pendientes de QA en Casa**. El workflow de la fase 05 queda inactivo.

## 1. Decisiones funcionales y fuente institucional

- La alerta inmediata se activa con una edad cronológica inferior a **14 años y 9 meses cumplidos** en la fecha documentada de captación del embarazo. Se usa el calendario de Guatemala. La comparación se hace con el aniversario de 177 meses de la fecha de nacimiento y se ajusta al último día si el mes de destino carece del día original. El aniversario directo de 177 meses de `2012-02-29` cae el `2026-11-29`.
- La fecha documentada de captación se conserva al verificar posteriormente. Si falta, el caso puede quedar pendiente hasta que se documente. FUR, fecha estimada de concepción, inicio del embarazo y creación del expediente no suplen ese dato.
- Una fecha exacta declarada permite calcular la edad. Para confirmarla, el operador autorizado atestigua haber verificado la información oficial del RENAP. CAP conserva método, responsable y momento de verificación. El flujo carece de conexión directa con RENAP y de almacenamiento de fotografías, documentos o copias adicionales de identidad.
- El protocolo MSPAS 2019, sección 3.9, indica registrar y notificar los casos de concepción antes de los 14 años y validar identidad y edad mediante información del RENAP. También considera la edad gestacional estimada por el especialista. CAP permite revisión clínica autorizada aunque se haya alcanzado el umbral de alerta inmediata. La determinación depende de la revisión humana de la edad gestacional y los antecedentes. El sistema no infiere delitos ni toma una fecha estimada de concepción como evidencia definitiva. [Protocolo MSPAS 2019, sección 3.9, página impresa 46](https://guatemala.unfpa.org/sites/default/files/pub-pdf/ProtocoloVS_FINAL_baja%20%281%29.pdf#page=59)
- La atención puede continuar mientras falte verificar la edad o registrar el número. El aviso interno, la notificación institucional por los canales del MP y PGN y la recepción del número son hechos distintos. La falta de número no debe retrasar la atención ni la notificación institucional. El backend registra el número y prepara el aviso interno. La notificación externa se gestiona por los canales institucionales.

## 2. Diagnóstico de partida y alcance

El formulario existente puede generar una fecha sintética al ingresar edad manual y puede enviar edad manual derivada al ingresar fecha exacta. Los datos históricos carecían de una procedencia demostrable. La validación manual de backend admite 10 a 60 años, por lo que una edad derivada menor de 10 podía provocar un rechazo. La regla institucional se implementó aparte de la clasificación clínica de edad. Una fecha exacta explícita se valida por su fuente y el servidor deriva la edad necesaria para compatibilidad. Cambiar la edad manual en un cliente previo conserva la fecha exacta existente. Cambiar la fecha mediante un cliente que omite su origen la deja como desconocida. [Formulario existente](../frontend/src/pages/NuevaPaciente.jsx) · [Reglas clínicas](../backend/src/domain/riskAgeRules.js) · [Validación de pacientes](../backend/src/validations/pacientes.schemas.js)

`POST /api/pacientes`, `PUT /api/pacientes/:id` y `POST /api/pacientes/:id/embarazos` aceptan el subobjeto opcional `seguimiento_mp` para aplicar la decisión en la misma transacción. El `PUT` lo aplica al embarazo activo, incluso sin cambios demográficos. El historial y las gestaciones cerradas se manejan por el recurso dedicado. El alta de otro embarazo con seguimiento comprueba la versión de paciente revisada. Los clientes anteriores que omiten el subobjeto conservan su flujo. [Integración de pacientes](../backend/src/services/pacientesService.js)

## 3. Modelo de datos y migración

```mermaid
erDiagram
    PACIENTES ||--o{ EMBARAZOS : tiene
    EMBARAZOS ||--o| SEGUIMIENTOS_MP : origina
    SEGUIMIENTOS_MP ||--o{ SEGUIMIENTOS_MP_HISTORIAL : conserva
    SEGUIMIENTOS_MP ||--o| SEGUIMIENTOS_MP_DESPACHOS : encola
    USUARIOS ||--o{ SEGUIMIENTOS_MP : actua
    USUARIOS ||--o{ SEGUIMIENTOS_MP_HISTORIAL : registra
```

La migración aditiva `036` sigue a `035`, máximo observado en `main` y las referencias locales y remotas rastreadas que se revisaron. Agrega procedencia, tres tablas, restricciones, índices parciales y permisos de catálogo sin concesiones. El esquema base y la comprobación de compatibilidad incluyen los cambios. Las claves foráneas restrictivas preservan el seguimiento y la atribución a responsables. Los pendientes permanecen al cumplir años, pasar a puerperio o cerrar el embarazo. No se fija plazo automático de supresión. [Migración 036](../backend/src/db/migrations/036_seguimiento_institucional_mp.sql) · [Esquema base](../backend/src/db/schema.sql) · [Compatibilidad de arranque](../backend/src/db/schemaCompatibility.js)

### Diccionario de datos

| Entidad y campos | Significado e integridad |
| --- | --- |
| `pacientes.procedencia_fecha_nacimiento` | Texto obligatorio. `exacta_declarada` exige fecha, `estimada` conserva la naturaleza aproximada del dato y `desconocida` cubre los registros históricos y la procedencia sin comprobar. |
| `seguimientos_mp.id`, `embarazo_id`, `detectado_en`, `detectado_por` | ID `BIGSERIAL`, embarazo único, instante de apertura y usuario responsable. La apertura puede ser posterior a la captación. |
| `fecha_captacion`, `captacion_documentada_en`, `captacion_documentada_por` | Fecha civil y registro de su documentación. El conjunto puede quedar vacío durante la verificación y una captura ya documentada requiere rectificación autorizada. |
| `estado_verificacion`, `confirmado_en`, `confirmado_por`, `metodo_verificacion` | `pendiente` o `confirmada`. Una confirmación requiere instante, responsable y método `renap`. |
| `edad_anios`, `edad_meses`, `edad_dias` | Edad exacta en la captación. Componentes enteros con límites y nulos en conjunto mientras no se confirme la evidencia. |
| `aplicabilidad`, `via`, `resuelto_en`, `resuelto_por` | `por_determinar`, `aplica` o `no_aplica`. Una resolución exige edad confirmada y vía `umbral_edad` o `revision_clinica`. Una decisión `no_aplica` exige revisión clínica. |
| `numero_mp`, `numero_registrado_en`, `numero_registrado_por` | Número opcional de hasta 120 caracteres, con instante y actor del último registro. Conserva ceros y separadores habituales. El historial guarda escrituras previas. Un caso vigente, confirmado y aplicable sin número integra el listado MP. |
| `invalidado_en`, `invalidado_por`, `version` | Invalidación explícita con actor y fecha. La versión empieza en 1 y aumenta con cada modificación. Los casos invalidados conservan su registro e historial. |
| `seguimientos_mp_historial.id`, `seguimiento_id`, `actor_id`, `accion`, `fecha`, `version`, `cambios` | Bitácora reservada, de adición desde la aplicación. Registra actor, acción, fecha, revisión, estados anteriores y nuevos y motivo controlado cuando corresponde. |
| `seguimientos_mp_despachos.seguimiento_id`, `clave_idempotencia`, `estado`, `motivo_operativo` | Un despacho interno lógico por caso, con clave única. Estados `pendiente`, `enviada`, `fallida` y `cancelada`. La cola excluye buzones y datos clínicos. |
| `creado_en`, `actualizado_en`, `intentos`, `proximo_intento_en`, `enviado_en`, `id_proveedor`, `reserva_hasta`, `token_intento` | Tiempos de control, intentos, programación y reserva futura. Una fila `enviada` exige fecha e identificador de aceptación del proveedor. |

## 4. Backend y contratos HTTP

El prefijo es `/api/seguimiento-mp`. `{embarazo}` representa `/pacientes/:pacienteId/embarazos/:embarazoId` dentro de ese prefijo. [Rutas](../backend/src/routes/seguimientoMp.js) · [Validadores](../backend/src/validations/seguimientoMp.schemas.js) · [Regla de edad](../backend/src/domain/seguimientoMpAge.js)

| Método y ruta | Comportamiento |
| --- | --- |
| `GET /pendientes` | Lista y total de confirmados, aplicables, vigentes y sin número, con orden por detección e ID. Devuelve identificación mínima, edad registrada, comunidad o establecimiento y días civiles transcurridos. |
| `GET /por-verificar` | Cola de verificación de edad pendiente, separada del contador MP. |
| `GET /revision-clinica` | Cola autorizada de edad confirmada con aplicabilidad aún por determinar. |
| `GET /pacientes/:pacienteId` | Resúmenes por embarazo, incluso cerrado. Número completo visible a operadores de registro o historial. |
| `GET {embarazo}/historial` | Cambios reservados y paginados del embarazo perteneciente a la paciente. |
| `POST {embarazo}/verificacion` | Abre un pendiente o confirma con fecha exacta, captación y atestación RENAP. Puede resolver por revisión clínica o registrar número con permiso. Usa `version_paciente` y `version` del caso, con `0` para un caso nuevo. |
| `PUT {embarazo}/numero` | Registra el número de un confirmado aplicable, aun tras cierre clínico. La modificación de un número exige permiso de rectificación, motivo y versión. |
| `POST {embarazo}/rectificaciones` | Invalida, rectifica captación o reabre verificación. Conserva número e historial. Cancela un despacho pendiente solo si todavía no fue intentado ni reservado. |

Las escrituras bloquean paciente, embarazo y seguimiento en ese orden. Validan pertenencia, aplican control de versión con `409` ante conflicto y guardan historial y despacho en la misma transacción. La lectura dedicada usa `Cache-Control: private, no-store`. [Servicio](../backend/src/services/seguimientoMpService.js) · [Repositorio](../backend/src/repositories/seguimientoMpRepository.js)

## 5. Permisos y auditoría

| Permiso | Uso |
| --- | --- |
| `seguimiento_mp.ver` | Lectura de seguimientos y listado MP, junto con `pacientes.ver`. |
| `seguimiento_mp.confirmar` | Confirmación documental y gestión de la verificación pendiente. |
| `seguimiento_mp.revisar_clinicamente` | Inicio y resolución de revisión clínica y acceso a su cola. Cuando confirma edad se exige también permiso de confirmación. |
| `seguimiento_mp.registrar_numero` | Registrar y consultar el número completo. |
| `seguimiento_mp.corregir` | Rectificar o invalidar y, junto con el permiso de registro, corregir un número. |
| `seguimiento_mp.ver_historial` | Consultar la bitácora reservada. |

Se reutilizan roles y permisos granulares. Las asignaciones automáticas excluyen los permisos MP, incluso para director. Una concesión explícita permite el acceso institucional con `pacientes.ver`; delimitar asignaciones y alcance por servicio o comunidad antes de utilizar el módulo. La auditoría general excluye los eventos MP antes del filtrado y la paginación. Los valores quedan en las rutas reservadas. Revisar los registros de acceso del proxy y servicios externos para evitar correlaciones de URL con expedientes antes del piloto. [Permisos explícitos](../backend/src/security/clinicalPermissions.js) · [Historial general](../backend/src/repositories/auditHistoryRepository.js)

## 6. Automatización del correo interno

```mermaid
sequenceDiagram
    participant CAP as Backend CAP Prenatal
    participant DB as PostgreSQL
    participant N as n8n privado
    participant R as Resend
    CAP->>DB: Guarda confirmación aplicable y despacho en la misma transacción
    DB-->>CAP: Commit
    N->>CAP: Reclama hasta un despacho por minuto
    CAP->>DB: Verifica vigencia y reserva con bloqueo
    CAP-->>N: Entrega sobre mínimo y clave estable
    N->>R: Solicita el envío con Idempotency-Key
    R-->>N: Devuelve respuesta de aceptación o fallo
    N->>CAP: Registra resultado mínimo para la reserva
    CAP->>DB: Persiste el resultado o programa reintento
```

### Arquitectura y capacidad

- **Seguimiento institucional MP** es un workflow independiente, versionado con `active: false`. Sondea cada minuto una API privada del backend. Solo consume filas confirmadas, aplicables y vigentes que quedaron visibles tras el commit de la transacción. Se eligió sondeo frente a webhook posguardado para recuperar trabajo persistido tras reinicios con un único camino de procesamiento y sin exponer un receptor nuevo. El navegador puede cerrarse después de guardar. [Workflow](../n8n/workflows/seguimiento-institucional-mp-resend-v1.json) · [Servicio de despachos](../backend/src/services/seguimientoMpDespachosService.js)
- Con n8n disponible, configuración válida y sin cola acumulada, la primera reserva se espera en **0–60 segundos**, más el tiempo de la solicitud a Resend. Cada ciclo reclama como máximo una fila. La capacidad nominal es de hasta 60 intentos por hora, compartidos entre nuevos despachos y reintentos. Cada ciclo usa un reclamo al backend y, si hay trabajo, una llamada a Resend y un callback. Se reutilizan PostgreSQL, n8n, el canal privado y la salida HTTPS existentes. Confirmar capacidad y alcance de red durante QA. [Workflow](../n8n/workflows/seguimiento-institucional-mp-resend-v1.json) · [Operación n8n](N8N.md)
- La migración aditiva **037** mantiene intacta la 036. Agrega una referencia aleatoria al seguimiento, fecha del primer intento, huella de la solicitud, marca de incertidumbre y último token de intento. El backend comprueba la migración al arrancar. El trabajador guarda estados e identificadores técnicos, sin guardar buzones, asunto ni cuerpo. [Migración 037](../backend/src/db/migrations/037_despachos_seguimiento_mp.sql) · [Cola](../backend/src/repositories/seguimientoMpDespachosRepository.js)

### Configuración y plantilla

| Configuración | Uso |
| --- | --- |
| `CAP_MP_RECIPIENT` | Un único buzón institucional aprobado de Salud Reproductiva. Se valida un correo simple. El valor se administra en el entorno del backend, sin destinatario alternativo ni dependencia del watchdog. |
| `CAP_MP_APP_ORIGIN` | Origen HTTPS exacto de la aplicación, incluido en `FRONTEND_URL`. Se rechazan rutas, consultas, fragmentos y credenciales en ese valor. |
| `N8N_MP_INTEGRATION_ENABLED`, `N8N_MP_INTEGRATION_LOCAL_ENABLED` | Canal apagado por defecto. En desarrollo se requieren los dos opt-in y origen loopback. El perfil autorizado de producción usa su propia configuración privada. |
| `N8N_MP_API_KEY_HASH_CURRENT`, `N8N_MP_API_KEY_HASH_NEXT`, `N8N_MP_ALLOWED_CIDRS` | Hash actual y opcional siguiente, exclusivos de MP, y los orígenes de red permitidos. El valor de la clave se configura únicamente en una credencial HTTP Header Auth de n8n para el encabezado `X-Cap-Automation-Key`. |
| `N8N_MP_RATE_LIMIT_WINDOW_MS`, `N8N_MP_RATE_LIMIT_MAX` | Límite dedicado. Valores por defecto de 60 segundos y 12 solicitudes. |
| Credencial Resend API | Credencial del proveedor autorizada para enviar con **CAP Prenatal - Sistema**. El preparador aplica el remitente técnico del manifiesto. Confirmar que el dominio tiene desactivado el seguimiento de apertura y clic. |

Sin dirección aprobada, con dirección inválida o con origen de aplicación inválido, el reclamo retiene la fila en `pendiente` y registra un motivo operativo. Al corregir la configuración, la cola se vuelve a evaluar. Los JSON versionados y generados carecen del destinatario y de las credenciales de MP. La interfaz no envía ni elige el destinatario. [Configuración](../backend/src/config/seguimientoMpEmail.js) · [Entorno de ejemplo](../backend/.env.example) · [Política de remitentes](RESEND.md) · [Configuración de seguimiento en Resend](https://resend.com/blog/introducing-custom-tracking-domain)

**Asunto** `Alerta prioritaria | Seguimiento institucional`

> Estimada Encargada de Salud Reproductiva:
>
> Se ha registrado un embarazo que requiere activar la ruta de seguimiento institucional correspondiente.
>
> Se solicita consultar el expediente en CAP Prenatal y realizar las gestiones de notificación ante las autoridades competentes.
>
> Cuando se disponga del número de caso asignado por el Ministerio Público, deberá registrarse en el sistema.

**Consultar expediente** abre CAP Prenatal con una referencia opaca en el fragmento del enlace. El HTML y el texto plano usan la identidad visual institucional y excluyen nombre, CUI, teléfono, domicilio, fecha de nacimiento, número MP, datos clínicos, adjuntos y credenciales. [Plantilla de correo](../backend/src/services/seguimientoMpEmailTemplate.js)

### Estados, reintentos e idempotencia

| Estado o condición | Resultado |
| --- | --- |
| Pendiente | Espera configuración, turno o momento programado. El backend puede leer y atender el expediente con normalidad. |
| En procesamiento | Reserva de 120 segundos con un token de intento. PostgreSQL reclama con bloqueo y `SKIP LOCKED`. Antes de llamar al proveedor, n8n comprueba que quedan más de 10 segundos de reserva y que el remitente coincide con el sobre. La solicitud se limita a 8 segundos. |
| Fallo temporal | La cola programa esperas de 1, 2, 4 y 8 minutos entre intentos, hasta cinco reservas en total. Un `429` se trata como temporal. |
| Resultado incierto | Una interrupción, timeout, respuesta ambigua, fallo `5xx` o reserva perdida conserva la marca de incertidumbre. Se recupera de forma acotada con la misma clave y carga, incluso después de reiniciar n8n. |
| Fallo definitivo o intervención | El backend suspende intentos al alcanzar el tope, salir de la ventana, detectar un cambio en la solicitud o recibir un rechazo definitivo. Si hubo incertidumbre, queda `conciliacion_requerida`. |
| Enviada | Resend aceptó con un identificador de mensaje, que el backend registra. La aceptación no acredita entrega al buzón ni notificación institucional al MP o PGN. |

La restricción de la 036 mantiene una fila lógica por caso. Para Resend, la clave es estable y se deriva de la referencia aleatoria, evitando colisiones entre casos de bases independientes. La huella SHA‑256 comprueba que cada reintento conserva destinatario, remitente, plantilla y enlace. Resend conserva sus claves durante 24 horas. El backend limita el reintento a 23 horas desde la primera reserva y comprueba que hay margen para completarla. Una confirmación repetida con el mismo token e ID mantiene el estado y una respuesta de una reserva reemplazada se rechaza. [Idempotencia de Resend](https://resend.com/docs/dashboard/emails/idempotency-keys)

Si se pierde el acuse, un reintento dentro de la ventana puede recuperar la aceptación con la misma clave. Fuera de ella se detiene el envío. La conciliación requiere a un operador autorizado que coteje el correo en Resend con la etiqueta técnica de referencia, el intervalo de intentos y el buzón aprobado. Con evidencia positiva se puede registrar una aceptación tardía por el canal privado usando la clave del despacho, el último token vigente para esa evidencia y el ID confirmado por Resend. Si la evidencia es inconclusa, se conserva la intervención pendiente. Una copia de la base puede conservar referencias y claves, por lo que se prueba con el canal apagado y proveedor aislado.

**Edad correcta** revisa la captura en el formulario. La verificación con RENAP y la decisión de aplicabilidad se guardan aparte. La cola de correo y el número del MP se gestionan de forma independiente. Guardar un número puede retirar el banner aunque el correo esté pendiente, y la aceptación del correo deja el banner hasta que se registre el número.

### Seguridad del workflow y del enlace

- Solo dos `POST` privados, `/api/automatizaciones/seguimiento-mp/reclamar` y `/api/automatizaciones/seguimiento-mp/resultado`. Requieren origen autorizado, límite de frecuencia y credencial separada. El proxy actual excluye `/api/automatizaciones`. El puerto y las automatizaciones existentes conservan su configuración. Las respuestas llevan `private, no-store`, el callback acepta estados controlados y el identificador del proveedor, y no recibe cuerpos de error de Resend. [Router privado](../backend/src/routes/seguimientoMpAutomation.js) · [Proxy](../frontend/nginx.conf)
- El workflow configura ausencia de retención de datos de ejecución y deshabilita redirecciones en HTTP. El sobre se procesa en memoria. Los registros operativos deben limitarse a estados y códigos controlados. Verificar además la configuración global de n8n, proxy, observabilidad y Resend antes de usar un entorno con datos reales. El `tags` de Resend usa una categoría y la referencia opaca necesaria para conciliación. [Workflow](../n8n/workflows/seguimiento-institucional-mp-resend-v1.json)
- El navegador conserva la referencia en el fragmento durante el inicio normal de sesión y la manda en el cuerpo de un `POST /api/seguimiento-mp/referencias` autenticado y con CSRF. El backend exige `pacientes.ver` y `seguimiento_mp.ver`, consulta un caso confirmado, aplicable y vigente, y devuelve solo la pareja necesaria para abrir el embarazo. Una referencia por sí sola no concede acceso. Si la cuenta requiere cambiar contraseña, puede volver a abrir el enlace al terminar. [Ruta humana](../backend/src/routes/seguimientoMp.js) · [Resolución en frontend](../frontend/src/pages/SeguimientoMpEnlace.jsx)

### Revisión de registros existentes

1. Aprobar el alcance de la revisión histórica y designar operadores. Seleccionar expedientes caso a caso por identificador interno del embarazo y usar lecturas para identificar el seguimiento existente.
2. Comprobar la captación en las fuentes clínicas existentes y la edad mediante información oficial de RENAP. Si falta evidencia, conservar la procedencia desconocida o abrir una verificación pendiente, sin adjuntar copias adicionales.
3. Escalar al operador de revisión clínica cuando la edad gestacional y los antecedentes sugieran concepción antes de 14 años. Registrar la decisión autorizada y su trazabilidad. Mantener la independencia entre embarazos, incluso cerrados.
4. Acordar el tratamiento del aviso de casos históricos antes de confirmar. Abrir pendientes no encola correo. Una confirmación aplicable por la ruta normal prepara un despacho interno, por lo que las confirmaciones históricas requieren procedimiento aprobado antes de usarlas con un consumidor activo. El número se registra cuando se recibe y la notificación institucional sigue su propio curso.

## 7. Alerta inmediata y expediente

1. Al completar una fecha exacta que cumple el criterio, se abre **Verificación de edad requerida** con la edad en años y meses. Cuando aún falta documentar la fecha de captación, el aviso es provisional y usa el día actual en Guatemala. La confirmación en el backend exige la captación documentada. El diálogo se puede usar con teclado y presenta solo **Edad correcta** y **Revisar**.
2. **Revisar** conserva los datos y devuelve el foco a la captura. Un cambio de fecha, de procedencia o de fecha de captación invalida la revisión anterior. Cambiar otros campos no vuelve a abrir el aviso. Una fecha estimada o desconocida queda en el flujo de verificación documental pendiente.
3. **Edad correcta** acepta lo capturado. La constancia de verificación con RENAP se declara expresamente en el formulario. Al guardar, el backend recibe `confirmar` si se documentó la captación y se cuenta con la evidencia y el permiso, o `dejar_pendiente` para seguir la atención. La interfaz explica que el aviso interno queda preparado al guardar un caso aplicable con verificación documental y que el número del MP puede registrarse cuando esté disponible. Cerrar o cancelar un formulario no inicia el despacho.
4. El expediente carga los seguimientos desde el backend. Debajo del encabezado muestra **Pendiente de registrar número de caso del MP** con la descripción **Registre el número de caso asignado por el Ministerio Público cuando esté disponible.** El banner se sostiene con el estado del embarazo en el servidor, incluso al cambiar de sección, volver a iniciar sesión o cerrar el embarazo. La verificación de edad pendiente tiene un aviso distinto.
5. **Registrar número de caso** requiere permiso expreso. El formulario admite el formato del API, conserva el borrador ante un error y comprueba la versión. El banner se actualiza tras una respuesta exitosa del servidor. Los cambios de número siguen disponibles para quienes puedan consultar el historial reservado.

### Dashboard dinámico

El Dashboard usa `GET /api/seguimiento-mp/pendientes` con la sesión y permisos vigentes. La sección **Casos MP pendientes** solo aparece después de una respuesta autorizada con total mayor que cero. Presenta contador, antigüedad, nombre, edad de detección, comunidad o servicio, fecha, estado y enlace al embarazo correspondiente. El orden por antigüedad, la paginación y el total vienen del servidor. Al volver al Dashboard, al recuperar el foco o tras recibir un aviso local de guardado, se actualiza la consulta. Mientras la pestaña MP está seleccionada y visible, se revalida cada 30 segundos para reflejar también cambios de otra sesión. Un resultado vacío quita la pestaña y, si estaba seleccionada, devuelve selección y foco al calendario. Los errores de carga y la falta de permiso se gestionan por separado. La interfaz no aplica filtros territoriales locales.

### Integración visual con el API

| Vista | Operaciones |
| --- | --- |
| Alta, edición y nuevo embarazo | Usa `seguimiento_mp` dentro del guardado clínico. La carga del expediente identifica el embarazo vigente y la lectura autorizada obtiene la versión del seguimiento cuando corresponde. |
| Expediente | `GET /api/seguimiento-mp/pacientes/:pacienteId` carga el resumen de seguimientos. `POST …/verificacion` guarda la constancia en el embarazo elegido. El banner se mantiene mientras el caso esté confirmado, vigente, aplicable y sin número. |
| Número e historial | `PUT …/numero` guarda texto y versión. Ante `409` se conserva la entrada, se consulta la versión vigente y se exige revisión antes de reintentar. `GET …/historial` consulta el historial reservado. |
| Dashboard | `GET /api/seguimiento-mp/pendientes` consulta el listado paginado. Se descartan peticiones obsoletas al refrescar o cambiar de sesión. |

## 8. Archivos modificados

| Área | Archivos |
| --- | --- |
| Base de datos | `backend/src/db/migrations/036_seguimiento_institucional_mp.sql`, `schema.sql`, `schemaCompatibility.js`, `seed.js`. |
| Regla, configuración y seguimiento | `backend/src/domain/seguimientoMpAge.js`, `config/seguimientoMpEmail.js`, `repositories/seguimientoMpRepository.js`, `services/seguimientoMpService.js`, `backend/.env.example`. |
| API, permisos y auditoría | `backend/src/index.js`, `routes/seguimientoMp.js`, `routes/pacientes.js`, `services/pacientesService.js`, `validations/seguimientoMp.schemas.js`, `validations/pacientes.schemas.js`, `security/clinicalPermissions.js`, `repositories/permisosRepository.js`, `repositories/auditHistoryRepository.js`. |
| Vistas, formularios y tema | `frontend/src/pages/NuevaPaciente.jsx`, `ExpedientePaciente.jsx`, `Dashboard.jsx` y `frontend/src/index.css`. |
| Componentes y cliente de seguimiento | `frontend/src/components/VerificacionEdadMp.jsx`, `SeguimientoMpDialog.jsx`, `SeguimientoMpExpediente.jsx`, `NuevoEmbarazoMpDialog.jsx` y `CasosMpPendientes.jsx`, `frontend/src/utils/seguimientoMpEdad.js` y `frontend/src/api/seguimientoMp.js`. |
| Fase 05, cola persistente | `backend/src/db/migrations/037_despachos_seguimiento_mp.sql`, `backend/src/repositories/seguimientoMpDespachosRepository.js`, `backend/src/services/seguimientoMpDespachosService.js` y `backend/src/services/seguimientoMpEmailTemplate.js`. Actualizaciones al esquema base, compatibilidad, configuración de correo y `.env.example`. |
| Fase 05, canal y enlace | `backend/src/routes/seguimientoMpAutomation.js`, `backend/src/validations/seguimientoMpAutomation.schemas.js`, `backend/src/config/env.js` y `backend/src/index.js`. Resolución de referencias en la ruta, validación, servicio y repositorio MP existentes. `frontend/src/pages/SeguimientoMpEnlace.jsx`, `App.jsx`, `components/AccessRoute.jsx`, `utils/accessRules.js` y `utils/safeReturn.js`. |
| Fase 05, workflow y políticas | `n8n/workflows/seguimiento-institucional-mp-resend-v1.json`, `n8n/email-senders.json`, `scripts/n8n-email-policy.js`, `scripts/render-n8n-workflows.js`, `n8n/README.md`, `docs/N8N.md` y `docs/RESEND.md`. |
| Pruebas y documentación | Pruebas `backend/test/seguimientoMp*.test.js`, `n8nSeguimientoMpWorkflow.test.js`, `frontend/test-dom/seguimientoMp*.test.jsx` y `frontend/test/safeReturn.test.js`, ajustes a pruebas de inventario, compatibilidad y políticas de correo, y este documento. |

## 9. Pruebas preparadas y revisión realizada

- Dominio con fechas sintéticas para umbral, víspera, fin de mes, bisiesto, procedencia desconocida y verificación posterior. HTTP y servicios para autorización, RENAP, límites de entrada, colas separadas, aplazamiento, actualización del número, conflicto de versiones, IDs cruzados y falta de destinatario.
- Pruebas PostgreSQL preparadas para verificar, con datos sintéticos, la migración aditiva, la paridad del esquema, las restricciones de integridad, las reservas y la prevención de duplicados.
- Pruebas visuales sintéticas preparadas para apertura inmediata y foco del modal, conservación de datos al revisar, invalidación al cambiar fecha, procedencia desconocida, guardado sin número, persistencia del banner, registro exitoso, error, conflicto de versión y permisos. El Dashboard cubre cero, uno o varios casos, navegación, paginación, recarga, revocación de permiso y desaparición de la última pestaña. El cliente revisa el formato y emite el aviso de actualización tras una respuesta exitosa.
- Pruebas de fase 05 preparadas para cola transaccional, visibilidad tras commit y rollback, reclamos simultáneos, guardado sin número, configuración ausente, aceptación, fallo temporal, definitivo o incierto, reinicio, pérdida de acuse, reintentos, corte de ventana, idempotencia de callbacks, sesión y permisos del enlace, ausencia de datos sensibles y regresión de los remitentes y destinatarios existentes. [Cola](../backend/test/seguimientoMpDespachos.test.js) · [PostgreSQL](../backend/test/seguimientoMpDespachosPostgres.test.js) · [Workflow](../backend/test/n8nSeguimientoMpWorkflow.test.js) · [Privacidad de la plantilla](../backend/test/seguimientoMpEmail.test.js)
- **Realizado en Trabajo:** revisión estática de código, sintaxis de JavaScript y JSON y revisión de diffs. **Pruebas ejecutadas:** ninguna. **Migraciones ejecutadas:** ninguna. No se usaron servidores, instalaciones, builds, AWS, instancias de n8n, datos clínicos reales ni envíos.

## 10. Riesgos y validación institucional pendiente

- Ratificar el convenio de calendario y ajuste de fin de mes, las fuentes de captación, los operadores autorizados para constatar RENAP y el tratamiento de evidencia contradictoria.
- Aprobar alcance por servicio o comunidad, campos mínimos identificables, permisos para corregir y acceso a embarazos cerrados. Revisar privacidad de logs de infraestructura antes del piloto.
- Acordar revisión clínica y separación operativa de la notificación al MP y PGN. Decidir si se registrarán constancias externas en una fase específica.
- Aprobar conservación, rectificación y supresión, incluido el tratamiento de actores con historial que deban darse de baja. La migración deja abierta la duración de retención.
- Confirmar el buzón institucional, remitente, origen web y política de reintentos y conciliación. Acordar el tratamiento de avisos y expedientes históricos antes de habilitar al consumidor.
- Comprobar que n8n alcanza el backend por la ruta privada de la topología aprobada. El backend local escucha en loopback. Un contenedor aislado no alcanza otro loopback por configurar un nombre de servicio. Validar retención de n8n, seguimiento del dominio Resend y compatibilidad de enlace desde el cliente institucional antes de habilitar el canal. La latencia y la capacidad descritas son de diseño, pendientes de medición.
- Si durante la edición falla la consulta del contexto del seguimiento, la interfaz permite guardar los datos clínicos. En ese guardado no modifica el seguimiento y orienta a revisar el caso desde el expediente cuando se recupere la consulta.

## 11. Avance por fase

| Fase | Estado |
| --- | --- |
| 01. Modelo de datos | Migración 036, esquema, permisos y restricciones preparados. Pendiente revisión y aplicación autorizada. |
| 02. Backend | Regla, API, persistencia, auditoría, permisos y despacho preparados localmente. Pruebas escritas y pendientes de ejecución. |
| 03. Alerta inmediata y expediente | Implementación visual local con confirmación de captura, verificación documental y seguimiento del número. Pendiente validación con pruebas. |
| 04. Dashboard dinámico | Pestaña condicional y listado preparado para revisión. Pendiente validación con pruebas. |
| 05. Automatizaciones | Workflow inactivo, migración aditiva 037, canal privado, plantilla y enlace preparados. Pendientes QA en Casa y definición institucional. |

## 12. Plan consolidado de QA en Casa

1. Preparar una copia de la rama en el entorno **Casa** con PostgreSQL, backend, frontend y n8n aislados. Usar únicamente expedientes sintéticos. Aplicar 036 y 037 solo en la base de pruebas que se haya identificado para este fin. Comprobar que ambos canales de automatización parten apagados y que la salida al proveedor real está bloqueada.
2. Ejecutar `npm test` desde `backend` y desde `frontend`. Incluir `seguimientoMpAge`, `seguimientoMpService`, `seguimientoMpHttp`, `seguimientoMpMigracion`, `seguimientoMpDespachos`, `seguimientoMpDespachosPostgres`, `seguimientoMpEmail`, `seguimientoMpAutomation`, `n8nSeguimientoMpWorkflow` y las pruebas de políticas, inventario y compatibilidad. Verificar también `safeReturn` y las pruebas DOM `seguimientoMp*.test.jsx`. Habilitar la integración MP solo en la base sintética con `RUN_SEGUIMIENTO_MP_POSTGRES=1` y `SEGUIMIENTO_MP_TEST_DATABASE_URL` apuntando a `127.0.0.1/cap_seguimiento_mp_test`, según las guardas de las pruebas. [Prueba de PostgreSQL](../backend/test/seguimientoMpDespachosPostgres.test.js)
3. Preparar el workflow con el perfil `local` de `scripts/render-n8n-workflows.js`. Revisar el remitente generado, `active: false`, la cadencia y la ausencia de credenciales o buzón en el JSON. Para una prueba integral posterior, importar únicamente en n8n descartable. En esa copia de prueba, usar un doble HTTP local de Resend en lugar del proveedor real, una clave M2M exclusiva sintética y un correo `.invalid`; conservar bloqueada la salida externa. Verificar que el proceso que ejecuta n8n puede alcanzar la URL privada sin levantar otro puerto público.
4. Verificar en pantalla con datos sintéticos las fronteras de edad en Guatemala, RENAP y verificación diferida, permisos, foco por teclado, captura y banner en claro y oscuro, cierre de embarazo, guardado con y sin número, `409`, y pestaña con cero o varios pendientes. Abrir el enlace sintético sin sesión, con permisos insuficientes y con autorización. Verificar que el fragmento continúa tras el inicio de sesión normal y que la navegación selecciona el embarazo correcto.
5. Recorrer con el doble de Resend una aceptación, `429`, rechazo definitivo, timeout, `5xx`, y aceptación sin acuse por caída del callback o reinicio de n8n. Verificar que la recuperación conserva la clave del proveedor y el cuerpo, que un rollback no aporta trabajo, que dos reclamos simultáneos no obtienen la misma fila, que el límite detiene el reenvío y que conservar o registrar el número mantiene el estado de correo separado. Revisar que no se guarden ejecuciones con carga útil y que los logs y errores estén saneados.
6. Registrar resultados y fallos del QA por fase y detenerse para revisión. La eventual activación real queda supeditada a resultados verificables, alcance de permisos, destino institucional aprobado y autorización de publicación.

Rama de entrega para continuar el QA en Casa. La validación funcional, la aplicación de migraciones y la activación del workflow quedan pendientes. Tras recuperar Jira por CA-4366747, buscar primero un issue oficial equivalente antes de trasladar este registro.
