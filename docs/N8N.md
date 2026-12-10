# Automatizaciones seguras con n8n

Esta guía define la arquitectura, los contratos y el comportamiento esperado de
las automatizaciones de CAP Prenatal. La operación diaria está en
[`N8N_OPERACION.md`](N8N_OPERACION.md), la configuración de correo en
[`RESEND.md`](RESEND.md) y el inventario importable en
[`../n8n/README.md`](../n8n/README.md).

## Estado de los artefactos versionados

Los ocho workflows Resend de `n8n/workflows/` están versionados con
`active=false`, sin credenciales ni destinatarios reales. Los Compose fijan n8n
`2.34.4` y `n8n-nodes-resend@2.8.0`. La presencia de estos archivos no confirma
el estado de una instancia local ni la entrega de correo.

| Workflow | Programación | Resultado sin datos | Correo |
| --- | --- | --- | --- |
| Recordatorio de citas | Diario 08:00 | Termina sin enviar | Resend, sin adjunto |
| Censo 26 a 25 | Día 26, 08:00 | Envía aviso sin archivo | Resend, XLSX si hay datos |
| Censo de mes cerrado | Día 3, 08:00 | Envía aviso sin archivo | Resend, XLSX si hay datos |
| Seguimiento semanal de inasistencias | Lunes 08:00 | Termina sin enviar | Resend, tabla HTML |
| Seguimiento oportuno Tdap de El Chal | Lunes 08:00 | Termina sin enviar | Resend, XLSX si hay datos |
| Watchdog semanal de calidad de datos | Lunes 08:00 | Termina sin enviar | Resend, resumen agregado |
| Monitoreo de respaldos externos | Cada cinco minutos | Termina sin enviar | Resend, alerta técnica |
| Seguimiento institucional MP | Cada minuto | Termina sin enviar | Resend, aviso interno sin adjunto |

Todos usan `America/Guatemala`. Activar un workflow es una decisión operativa
separada de importarlo o probar nodos individuales.

Las fechas visibles para el personal en asuntos, cuerpos y nombres de adjuntos
usan `DD-MM-YYYY`, el formato operativo de Guatemala. Los parámetros HTTP, los
contratos JSON y los cálculos internos conservan ISO `YYYY-MM-DD`; la conversión
ocurre únicamente al construir el mensaje.

## Responsabilidades y límites de confianza

```text
CAP Prenatal
    |
    | consulta privada autenticada
    v
API interna Express
    |
    | respuesta mínima / XLSX temporal
    v
n8n
    |
    | HTTPS saliente con credencial cifrada
    v
Resend
    |
    v
correo institucional autorizado
```

- **CAP Prenatal/PostgreSQL:** fuente clínica canónica.
- **API Express:** único punto autorizado para consultar datos de
  automatización y generar el XLSX. Aplica validación, allowlist, rate limit y
  minimización.
- **n8n:** agenda, valida contratos, decide ramas, forma el correo y adjunta el
  binario. No consulta PostgreSQL.
- **Resend:** entrega el correo usando un dominio verificado y una API key
  guardada como credencial de n8n.
- **Destinatario:** custodio del mensaje y de cualquier archivo clínico.

n8n no comparte la red `data_internal`, no recibe `DATABASE_URL`, contraseñas
de PostgreSQL, JWT, secretos de sesión ni hashes M2M. En producción solo
comparte `automation_internal` con el backend.

## Autenticación de máquina a máquina

Las rutas usan exclusivamente:

```text
X-CAP-Automation-Key: <valor aleatorio guardado en Header Auth>
```

La key original vive en una credencial `HTTP Header Auth` de n8n. El backend
recibe solo su SHA-256 en `N8N_API_KEY_HASH_CURRENT` y, durante una rotación,
en `N8N_API_KEY_HASH_NEXT`.

Además se exige:

- `N8N_INTEGRATION_ENABLED=true`;
- producción, o desarrollo con `N8N_INTEGRATION_LOCAL_ENABLED=true`;
- origen incluido en `N8N_ALLOWED_CIDRS`;
- ausencia de `Origin` de navegador;
- rate limit disponible.

El opt-in local admite únicamente `127.0.0.1/32` y/o `::1/128`. JWT, cookies,
CSRF, `Authorization`, query strings y `X-Forwarded-For` no sustituyen estos
controles. La ruta legacy `/api/automatizaciones/proximas-citas` permanece
retirada y responde `404`.

Seguimiento MP exige su propia credencial `HTTP Header Auth` con el mismo
nombre de cabecera y una clave independiente. Su habilitación, hashes, origen
y límite viven bajo `N8N_MP_*`. [Preparación del seguimiento MP](SEGUIMIENTO_INSTITUCIONAL_MP.md).

## API interna

### Seguimiento de inasistencias (`N8N-OPS-01A`)

CITAS-01B completó en código el prerrequisito operativo: reprogramar conserva la
cita original y crea una hija, cancelar conserva la fila, y el siguiente control
válido cumple la única cita vigente del embarazo. La migración 014 garantiza
una raíz por control, una hija por cita y una sola `programada` por embarazo.
No reconstruye citas históricas.

N8N-OPS-01A prepara la semana calendario anterior completa los lunes a las
08:00 en `America/Guatemala`. La migración 017 y el materializador convierten
las citas vencidas sin control coincidente en `estado = 'inasistente'`.
El seguimiento incluye inasistencias nuevas de la semana y anteriores aún
pendientes, hasta el domingo solicitado. Solo considera embarazos `activo` o
`puerperio`; excluye una inasistencia si ya originó una cita de seguimiento o
existe un control prenatal posterior. Las citas `atendida`, `cancelada` y
`reprogramada` quedan excluidas.

El corte seguro es el `applied_at` versionado de
`014_citas_prenatales.sql`: además del período, la consulta exige
`citas_prenatales.created_at >= corte`. No usa, infiere ni reconstruye
`controles_prenatales.cita_siguiente`. La migración 015 agrega el estado técnico
de despacho y la 017 el estado y la relación de seguimiento. El esquema hasta
017 debe aplicarse mediante el flujo oficial antes de iniciar esta versión del
backend.

Vista previa explícita, de solo lectura:

```text
GET /api/automatizaciones/v1/inasistencias?desde=YYYY-MM-DD&hasta=YYYY-MM-DD
```

Materialización explícita de citas vencidas, también invocada por `preparar`:

```text
POST /api/automatizaciones/v1/inasistencias/materializar
```

Preparación idempotente de la semana anterior:

```text
POST /api/automatizaciones/v1/inasistencias/preparar
```

Contrato sintético de una preparación lista:

```json
{
  "schema_version": 2,
  "generated_at": "2026-08-24T14:00:00.000Z",
  "timezone": "America/Guatemala",
  "report_type": "weekly_missed_appointments",
  "range": { "from": "2026-08-17", "to": "2026-08-23" },
  "cutoff_at": "2026-08-01T16:30:00.000Z",
  "dispatch": { "status": "ready", "token": "<token efimero>" },
  "summary": { "new": 1, "previous_pending": 0, "total": 1 },
  "total": 1,
  "appointments": [
    {
      "date": "2026-08-19",
      "first_name": "Nombre",
      "last_name": "Apellido",
      "phone": "0000-0000",
      "community": "Comunidad",
      "category": "new"
    }
  ]
}
```

`category` distingue `new` de `previous_pending`; `summary` agrega ambos
grupos y coincide con `total`. `no_results` y `already_processed` siempre
llevan `total=0`, conteos en cero, lista vacía y no incluyen token. `ready` es
el único estado que permite avanzar a Resend. Tras
la aceptación del correo, n8n confirma una sola vez:

```text
POST /api/automatizaciones/v1/inasistencias/confirmar
{"dispatch_token":"<token efimero recibido en preparar>"}
```

La migración `015_automatizacion_despachos.sql` conserva por tipo y período
solo estado técnico, hash SHA-256 del token, total, número de intento y marcas
de tiempo. No guarda citas, pacientes, destinatarios ni HTML. Una reserva sin
confirmación se considera ambigua y otro `preparar` responde `409
AUTOMATION_DISPATCH_UNCERTAIN`; n8n no debe reintentar Resend. Después de
comprobar el evento en Resend, personal técnico autorizado puede resolverla:

```text
POST /api/automatizaciones/v1/inasistencias/resolver
{
  "desde": "2026-08-17",
  "hasta": "2026-08-23",
  "resolucion": "enviado | reintentar",
  "confirmacion": "REINTENTAR_INASISTENCIAS_SEMANALES",
  "motivo_codigo": "entrega_confirmada_en_resend | entrega_no_realizada_confirmada"
}
```

`enviado` y `sin_resultados` no pueden reabrirse. `reintentar` solo deja una
autorización; el siguiente `preparar` crea un token nuevo e incrementa el
intento.

### Seguimiento oportuno Tdap de El Chal (`N8N-VAX-01`)

Es un único workflow semanal con dos conjuntos lógicos internos:

- `new_opportunities`: embarazos activos de pacientes cuyo municipio
  normalizado es El Chal, sin Tdap en ese embarazo, que cruzaron 140 días de
  gestación durante el lunes-domingo anterior;
- `pending`: los mismos filtros territoriales, de embarazo y vacuna, con 140
  días o más al lunes posterior al período.

Los 140 días reutilizan `gestationalAgeAtDate` y
`VACCINE_RULES.tdap.minimumGestationalDays`; no existe una segunda fórmula en
n8n ni en SQL. La regla de 20 semanas es institucional/operativa de CAP
Prenatal y queda pendiente de validación final por personal clínico autorizado
antes de activación en producción. Puerperio y embarazos cerrados se excluyen.
Una Tdap de un embarazo anterior no satisface el embarazo activo.

La FUR es la fuente oficial que usa actualmente el módulo de vacunas. Como el
modelo permite FUR nula, la preparación falla de forma cerrada con
`AUTOMATION_TDAP_GESTATIONAL_SOURCE_INCOMPLETE` si una candidata territorial
activa sin Tdap actual no tiene una FUR válida; nunca se omite silenciosamente
ni se estima con una heurística.

Rutas privadas M2M:

```text
POST /api/automatizaciones/v1/tdap/preparar
GET  /api/automatizaciones/v1/tdap/xlsx
POST /api/automatizaciones/v1/tdap/confirmar
POST /api/automatizaciones/v1/tdap/resolver
```

`preparar` no acepta query y calcula la semana anterior. Contrato sintético:

```json
{
  "schema_version": 1,
  "generated_at": "2026-08-31T14:00:00.000Z",
  "timezone": "America/Guatemala",
  "report_type": "seguimiento_tdap_el_chal",
  "range": { "from": "2026-08-24", "to": "2026-08-30" },
  "as_of": "2026-08-31",
  "new_opportunities": { "total": 2 },
  "pending": { "total": 4 },
  "has_information": true,
  "xlsx": {
    "available": true,
    "download_path": "/api/automatizaciones/v1/tdap/xlsx",
    "filename": "Seguimiento_Tdap_El_Chal_31-08-2026.xlsx"
  },
  "dispatch": { "status": "ready", "token": "<token efimero>" }
}
```

El resumen no devuelve filas nominales. `ready` es el único estado que permite
descargar y enviar; `no_results` y `already_processed` llevan ambos conteos en
cero, `has_information=false`, sin token y sin correo.

La descarga exige la credencial M2M normal y el token efímero en
`X-CAP-Dispatch-Token`. El token incorpora una huella parcial criptográfica del
snapshot mínimo. El backend vuelve a derivar las dos listas dentro de una
transacción y rechaza con `AUTOMATION_DISPATCH_SNAPSHOT_CHANGED` si conteos o
filas cambiaron. Así el Excel corresponde a la misma reserva sin almacenar
nombres o comunidades en `automatizacion_despachos`.

El XLSX tiene exactamente dos hojas:

1. `Nuevas oportunidades Tdap`.
2. `Pendientes de Tdap`.

Cada hoja contiene exactamente `Primer nombre`, `Primer apellido` y
`Comunidad`. Las listas son mutuamente excluyentes: quien aparece como nueva
oportunidad no se repite en pendientes dentro del mismo reporte. Pendientes
contiene únicamente candidatas anteriores que todavía no tienen Tdap. Si una
hoja no tiene filas, conserva sus tres encabezados. Se excluyen CUI, expediente,
teléfono, dirección, IDs, edad gestacional exacta, FUR, FPP, riesgo, vacunas
anteriores, diagnósticos, laboratorios, VIH y morbilidad.

Resolución manual de una reserva ambigua:

```json
{
  "desde": "2026-08-24",
  "hasta": "2026-08-30",
  "resolucion": "enviado | reintentar",
  "confirmacion": "REINTENTAR_SEGUIMIENTO_TDAP_EL_CHAL",
  "motivo_codigo": "entrega_confirmada_en_resend | entrega_no_realizada_confirmada"
}
```

No se reintenta automáticamente después de un timeout de Resend. Primero se
consulta el evento del proveedor y luego se resuelve con evidencia.

### Watchdog semanal de calidad de datos (`N8N-OPS-01B`)

El watchdog calcula en CAP Prenatal la semana calendario anterior completa y
queda configurado oficialmente para los lunes a las 08:00 en `America/Guatemala`. Su primera
versión incluye únicamente invariantes objetivas ya respaldadas por el modelo,
las restricciones y las validaciones del backend:

- campos obligatorios de identificación de paciente vacíos;
- registros prenatales que requieren embarazo y no tienen esa relación;
- relaciones paciente-embarazo contradictorias;
- más de un embarazo abierto (`activo` o `puerperio`) para la misma paciente;
- controles prenatales con fecha posterior al día operativo;
- citas aún `programada` dentro de embarazos cerrados.

Una vacuna con momento `previo_embarazo` sin `embarazo_id` es válida y no se
reporta. Tampoco se infieren errores desde FUR, FPP, edad gestacional, riesgo,
vacunas, laboratorios, diagnósticos o reglas clínicas. La comunidad histórica
sin `comunidad_id` se conserva como compatibilidad explícita del sistema y no
se marca como incidencia. Esas posibles ampliaciones quedan como mejoras
futuras hasta contar con una regla canónica objetiva.

Rutas M2M privadas:

```text
POST /api/automatizaciones/v1/calidad-datos/preparar
POST /api/automatizaciones/v1/calidad-datos/confirmar
POST /api/automatizaciones/v1/calidad-datos/resolver
```

`preparar` no acepta parámetros: el backend fija período y fecha de corte.
Contrato sintético de una preparación con incidencias:

```json
{
  "schema_version": 1,
  "generated_at": "2026-08-31T15:00:00.000Z",
  "timezone": "America/Guatemala",
  "report_type": "weekly_data_quality_watchdog",
  "range": { "from": "2026-08-24", "to": "2026-08-30" },
  "as_of": "2026-08-31",
  "dispatch": { "status": "ready", "token": "<token efimero>" },
  "total": 3,
  "categories": [
    {
      "code": "future_prenatal_control",
      "label": "Controles prenatales con fecha futura",
      "description": "Hay controles con una fecha posterior al dia operativo actual.",
      "count": 3
    }
  ],
  "secure_path": "/dashboard"
}
```

La respuesta y el correo son agregados: no contienen filas, identificadores,
nombres, CUI, expedientes, teléfonos, direcciones ni información clínica.
`no_results` y `already_processed` devuelven total cero, categorías vacías y
ningún token; ambos terminan sin correo. `ready` reserva el tipo
`weekly_data_quality_watchdog` y el período en
`automatizacion_despachos`. Tras la aceptación de Resend, n8n confirma con:

```json
{ "dispatch_token": "<token efimero recibido en preparar>" }
```

Una reserva pendiente produce `409 AUTOMATION_DISPATCH_UNCERTAIN` y no debe
reintentarse automáticamente. Después de comprobar Resend, la recuperación
manual usa el mismo par coherente resolución/motivo que las otras
automatizaciones y la confirmación literal
`REINTENTAR_WATCHDOG_CALIDAD_DATOS`.

### Citas de mañana

```text
GET /api/automatizaciones/v1/proximas-citas?offset_days=1&window_days=1
```

La respuesta raíz contiene exactamente:

```json
{
  "schema_version": 1,
  "generated_at": "2026-01-01T12:00:00.000Z",
  "timezone": "America/Guatemala",
  "range": { "from": "2026-01-02", "to": "2026-01-02" },
  "total": 1,
  "summary_by_date": [{ "date": "2026-01-02", "total": 1 }],
  "appointments": [
    {
      "date": "2026-01-02",
      "first_name": "Nombre",
      "last_name": "Apellido",
      "phone": "0000-0000",
      "community": "Comunidad"
    }
  ],
  "secure_path": "/dashboard"
}
```

El ejemplo es sintético. Cada cita expone solo fecha, primer nombre, primer
apellido, teléfono y comunidad. No devuelve IDs, CUI, expediente, dirección,
riesgo, diagnóstico, observaciones ni otros datos clínicos.

La consulta considera embarazos activos y la agenda estructurada de
`citas_prenatales`; no consulta `cita_siguiente` para decidir la agenda vigente.

### Censo de primer control

Resumen agregado:

```text
GET /api/automatizaciones/v1/censo-primer-control?desde=YYYY-MM-DD&hasta=YYYY-MM-DD
```

Archivo nominal, solo cuando el resumen indica `total > 0`:

```text
GET /api/automatizaciones/v1/censo-primer-control/excel?desde=YYYY-MM-DD&hasta=YYYY-MM-DD
```

El período es inclusivo y no puede superar 31 días. El resumen solo contiene
versión, generación, zona, tipo, rango, total y `/reportes`. La ruta binaria
responde un XLSX con `Content-Disposition: attachment` y
`Cache-Control: private, no-store`. n8n lo maneja temporalmente como propiedad
binaria `data`.

## Workflow de recordatorio diario

Archivo: `n8n/workflows/recordatorio-citas-resend-v1.json`.

```text
Schedule diario 08:00
    -> GET próximas citas (offset_days=1, window_days=1)
    -> ¿total > 0?
       ├─ no: fin, ningún correo
       └─ sí: validar contrato y escapar HTML
              -> un correo Resend con tabla operativa
```

La tabla contiene un nombre, un apellido, teléfono y comunidad por cita. El
nodo Code exige la lista cerrada de campos, longitudes máximas y ausencia de
caracteres de control; todos los valores se escapan antes de interpolarse en
HTML. La fuente backend ahora es `citas_prenatales` con estado `programada` y
sin cumplimiento; el contrato del endpoint, el Schedule y Resend no cambiaron.
Un contrato inesperado falla antes de Resend.

## Workflow semanal de inasistencias

Archivo: `n8n/workflows/seguimiento-inasistencias-resend-v1.json`.

```text
Schedule lunes 08:00
    -> POST preparar semana anterior
    -> validar contrato y reserva
    -> ¿dispatch=ready y total>0?
       ├─ no: fin, ningún correo
       └─ sí: construir tabla HTML mínima
              -> Resend
              -> POST confirmar despacho
```

El correo incluye fecha de la cita como dato operativo no clínico, primer
nombre, primer apellido, teléfono y comunidad. Excluye IDs, CUI, expediente,
dirección, VIH, laboratorios, diagnósticos, riesgo, morbilidad, vacunas y otros
datos clínicos. Presenta por separado las inasistencias nuevas y los pendientes
anteriores; la fecha evita ambigüedad al coordinar el seguimiento.

Una API no disponible, timeout, `401`, `409`, respuesta inválida o fallo de
Resend deja la ejecución fallida; nunca se transforma en “no hay
inasistencias”. Si Resend acepta el correo pero falla la confirmación, revisar
primero el evento del proveedor y usar el resolver manual. No ejecutar de nuevo
el workflow completo mientras el despacho esté reservado.

Errores HTTP, `401`, `404`, `429`, contrato inválido o credencial ausente no se
convierten en un correo aparentemente exitoso. La rama falsa del IF no tiene
conexión al nodo Resend.

## Workflow semanal de seguimiento Tdap

Archivo: `n8n/workflows/seguimiento-tdap-el-chal-resend-v1.json`.

```text
Schedule lunes 08:00
    -> POST preparar seguimiento Tdap
    -> validar contrato y construir correo
    -> ¿dispatch=ready y algún conteo > 0?
       ├─ no: fin, ningún correo
       └─ sí: GET XLSX como binary.data
              -> materializar el binario filesystem-v2 como base64
              -> leer las dos hojas para las tablas HTML
              -> un POST autenticado a Resend con un XLSX
              -> POST confirmar despacho
```

n8n no calcula semanas, no comprueba vacunas, no normaliza municipio, no decide
elegibilidad y no consulta PostgreSQL. El asunto es `CAP Prenatal | Seguimiento
oportuno Tdap - El Chal`; el cuerpo muestra ambos conteos, la semana en
`DD-MM-YYYY` y dos tablas derivadas del mismo XLSX. Cada tabla contiene
exclusivamente primer nombre, primer apellido y comunidad.

La instancia usa almacenamiento binario `filesystem-v2`. Por eso el workflow
convierte `binary.data` a base64 real mediante el nodo nativo **Extract from
File / Move File to Base64 String** antes de invocar `POST
https://api.resend.com/emails` con la credencial predefinida `Resend API`. No se
debe entregar `binary.data.data` directamente a `n8n-nodes-resend 2.8.0`: en
esta combinación de versiones ese campo es un localizador interno
`filesystem-v2:...`, no el contenido del archivo.

## Workflow semanal de calidad de datos

Archivo: `n8n/workflows/watchdog-calidad-datos-resend-v1.json`.

```text
Schedule lunes 08:00
    -> POST preparar semana anterior
    -> validar contrato agregado
    -> ¿dispatch=ready y total>0?
       ├─ no: fin, ningún correo
       └─ sí: construir resumen de categorías
              -> Resend
              -> POST confirmar despacho
```

n8n no ejecuta SQL, no decide qué constituye una inconsistencia y no recibe
filas nominales. El asunto es `CAP Prenatal | Revisión semanal de calidad de
datos`; el período se muestra en `DD-MM-YYYY` y cada fila del correo contiene
solo categoría, cantidad y descripción operativa. Una API no disponible,
timeout, contrato inesperado, `401`, `409` o error de Resend deja la
ejecución fallida y nunca se presenta como “cero incidencias”. La confirmación
solo está conectada después de Resend y no hay reintentos automáticos.

## Workflows mensuales del censo

### Mes logístico 26 a 25

Archivo: `n8n/workflows/censo-primer-control-26-25-resend-v1.json`.

Cada día 26 a las 08:00 calcula el último período completo que inicia el 26 del
mes anterior y termina el 25 del mes actual. Ejemplo: el 26 de febrero procesa
del 26 de enero al 25 de febrero.

### Mes calendario cerrado

Archivo: `n8n/workflows/censo-primer-control-mes-cerrado-resend-v1.json`.

Cada día 3 a las 08:00 procesa desde el día 1 hasta el último día del mes
calendario anterior.

### Comportamiento común

```text
Schedule
    -> calcular período
    -> GET resumen agregado
    -> validar contrato y período exacto
    -> ¿total > 0?
       ├─ no: Resend con aviso, sin archivo
       └─ sí: GET XLSX como binary.data
              -> Resend con adjunto .xlsx
```

El archivo solo se descarga después de comprobar que hay registros. El
workflow no serializa el XLSX dentro del JSON versionado ni lo guarda como
archivo del repositorio.

## Persistencia, retención y privacidad

Los JSON Resend fijan:

```text
saveDataSuccessExecution=none
saveDataErrorExecution=none
saveManualExecutions=false
saveExecutionProgress=false
availableInMCP=false
```

Producción aplica poda y no guarda payloads exitosos, fallidos, manuales o en
progreso. Local puede conservar errores/manuales por hasta 24 horas para
diagnóstico; por eso solo deben usarse datos sintéticos o el mínimo operativo
autorizado y se debe limpiar la evidencia temporal después de probar.

No copiar a Git:

- `n8n/.env`;
- `.n8n-local/` ni su SQLite;
- exports locales con IDs de credenciales o destinatarios;
- API keys, valores DKIM/SPF/DMARC, claves de cifrado o backups;
- capturas o payloads con pacientes.

## Resend y artefacto SMTP heredado

Los workflows Resend usan el nodo `n8n-nodes-resend.resend`. Tdap y seguimiento
MP usan `POST https://api.resend.com/emails`. Tdap adjunta su XLSX en base64 y
seguimiento MP usa un mensaje genérico sin adjunto. El archivo
`n8n/workflows/proximas-citas-v1.json` conserva un diseño endurecido de 40
nodos con `n8n-nodes-base.emailSend`; no está cargado en la instancia local y
no es el camino operativo actual. Se mantiene como artefacto heredado cubierto
por pruebas hasta que una decisión separada autorice retirarlo.

No existen variables `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER` o
`SMTP_PASS` en los `.env.example` del proyecto ni consumo SMTP en el backend.
Las menciones SMTP restantes pertenecen al artefacto heredado, pruebas de
privacidad o documentación histórica; no deben usarse para configurar los
workflows Resend.

## Preparación productiva

Antes de publicar:

1. respaldar el volumen/perfil de n8n y custodiar aparte la misma
   `N8N_ENCRYPTION_KEY`;
2. desplegar n8n `2.34.4` y reconciliar
   `n8n-nodes-resend@2.8.0` desde configuración;
3. verificar propietario, acceso administrativo HTTPS y MFA si está disponible;
4. importar los JSON y confirmar `active=false`;
5. asignar Header Auth y Resend sin pegar secretos en nodos o variables de
   proyecto;
6. verificar el remitente preparado y el destinatario institucional aprobado.
   Seguimiento MP obtiene el destinatario de la configuración del backend;
7. confirmar red privada hacia Express y egress HTTPS limitado a Resend;
8. probar con payload sintético, rama vacía, idempotencia y un XLSX no clínico;
9. revisar retención, concurrencia, monitoreo de fallos y política de adjuntos;
10. publicar solo con autorización institucional.

El ejemplo `docker-compose.production.example.yml` no es un despliegue listo:
faltan TLS, firewall/egress, gestor de secretos, backups restaurables,
observabilidad y autorización formal.

## Validación del repositorio

```powershell
node --test backend/test/n8nInfrastructure.test.js
node --test backend/test/n8nResendDailyWorkflow.test.js
node --test backend/test/n8nCensusWorkflow.test.js
node --test backend/test/n8nMissedAppointmentsWorkflow.test.js
node --test backend/test/inasistenciasSemanales.test.js
node --test backend/test/seguimientoTdap.test.js
node --test backend/test/n8nTdapWorkflow.test.js
node --test backend/test/calidadDatos.test.js
node --test backend/test/n8nDataQualityWorkflow.test.js
node --test backend/test/automatizaciones.test.js
```

Estas pruebas no envían correo ni requieren una base clínica real.
