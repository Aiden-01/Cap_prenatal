# Artefactos n8n de CAP Prenatal

## Remitentes oficiales y registro de futuros workflows

[`email-senders.json`](email-senders.json) declara las dos identidades y la
categoría explícita de cada uno de los ocho workflows Resend. Los seis
institucionales, incluido calidad de datos, se preparan como
`CAP Prenatal <citas@notificaciones.hercor-nexus.com>`. El monitor de respaldos y seguimiento MP se preparan
como `CAP Prenatal - Sistema <sistema@notificaciones.hercor-nexus.com>`.
El propósito y el público determinan la categoría.

Para añadir un envío, registrar archivo/categoría en ese manifiesto y la variable
del destinatario privado en `WORKFLOWS` de `scripts/render-n8n-workflows.js`.
Usar el `placeholder` de la identidad y destinatario `.invalid` en la plantilla;
añadir regresiones y ejecutar el preparador `production-host` y las pruebas de
`backend/test/n8nEmailSenders.test.js`. Los nodos Resend y HTTP Request a Resend
deben declarar exactamente el remitente del rol. El preparador recorre todos
los JSON y falla antes de escribir si hay correo sin clasificar o identidad
inconsistente. La referencia SMTP retirada se excluye por hash fijo.

El preparador genera ocho archivos. El monitor conserva su destinatario dinámico
validado por la API privada y sus URLs existentes. Seguimiento MP obtiene el
destinatario de la cola privada y usa el perfil del preparador para sus dos URLs.
Esta salida sirve para revisar. Evitar reimportar el monitor activo como copia.
Los seis institucionales conservan sus placeholders en Git.
[Política de correo](../docs/RESEND.md#política-oficial-de-remitentes-cpren-92) · [Seguimiento MP](../docs/SEGUIMIENTO_INSTITUCIONAL_MP.md).

Este directorio contiene configuración de ejemplo, workflows importables y
plantillas. No contiene SQLite, credenciales, ejecuciones, API keys ni datos
clínicos. Los seis JSON Resend versionados usan `responsable@example.invalid`;
el preparador inserta destinatarios aprobados antes de importarlos. La operación
completa está en
[`../docs/N8N_OPERACION.md`](../docs/N8N_OPERACION.md).

Los seis workflows institucionales usan las 08:00 en `America/Guatemala`.
El monitor de respaldos sondea cada cinco minutos y seguimiento MP cada minuto. Los artefactos
permanecen inactivos; este ajuste no autoriza su activación ni ejecución.
CPREN-20 requiere orden directa posterior del usuario. El diseño SMTP
heredado es solo una referencia y no se importa a producción.

## Inventario

| Archivo | Propósito | Agenda | Correo sin datos |
| --- | --- | --- | --- |
| `workflows/recordatorio-citas-resend-v1.json` | Citas de mañana con nombre operativo, teléfono y comunidad | Diario 08:00 | No envía |
| `workflows/censo-primer-control-26-25-resend-v1.json` | Censo del mes logístico 26 a 25 | Día 26, 08:00 | Aviso sin archivo |
| `workflows/censo-primer-control-mes-cerrado-resend-v1.json` | Censo del mes calendario anterior | Día 3, 08:00 | Aviso sin archivo |
| `workflows/seguimiento-inasistencias-resend-v1.json` | Inasistencias nuevas de la semana anterior y pendientes anteriores sin seguimiento | Lunes 08:00 | No envía |
| `workflows/seguimiento-tdap-el-chal-resend-v1.json` | Nuevas oportunidades y pendientes Tdap de El Chal, en un XLSX de dos hojas | Lunes 08:00 | No envía |
| `workflows/watchdog-calidad-datos-resend-v1.json` | Invariantes objetivas resumidas por categoría | Lunes 08:00 | No envía |
| `workflows/monitoreo-respaldos-externos-v1.json` | Monitor técnico de respaldos externos (CPREN-91) | Consultar cola cada cinco minutos | No envía |
| `workflows/seguimiento-institucional-mp-resend-v1.json` | Aviso interno a Salud Reproductiva | Consultar cola cada minuto | No envía |
| `workflows/proximas-citas-v1.json` | Diseño SMTP heredado y endurecido | Diario 08:00 | No envía |

Los ocho primeros utilizan Resend. El último es un diseño SMTP heredado que
se conserva como referencia cubierta por pruebas hasta autorizar su retiro.

`N8N-OPS-01A · Seguimiento de inasistencias` usa el modelo explícito de
`citas_prenatales` y la idempotencia transaccional de CAP Prenatal. n8n no
calcula inasistencias, no consulta `cita_siguiente` y no conserva una segunda
base de deduplicación. El detalle del contrato y la recuperación manual está en
[`../docs/N8N.md`](../docs/N8N.md#seguimiento-de-inasistencias-n8n-ops-01a).

`N8N-VAX-01 · Seguimiento oportuno Tdap` es un solo workflow con dos conjuntos
lógicos. CAP Prenatal filtra municipio, embarazo activo, umbral de 20 semanas y
Tdap del embarazo actual; n8n solo valida conteos, descarga el XLSX, lo adjunta,
envía y confirma. La regla de 20 semanas es institucional/operativa para este
proyecto y requiere validación clínica autorizada antes de producción.

`N8N-OPS-01B · Watchdog semanal de calidad de datos` reutiliza la frontera
M2M y `automatizacion_despachos`. CAP Prenatal detecta únicamente invariantes
objetivas y entrega conteos por categoría; n8n no ejecuta SQL, no recibe
registros nominales y no contiene reglas clínicas.

En el diseño heredado, la concurrencia operativa del workflow debe permanecer en 1:
su deduplicación con static data es de mejor esfuerzo y no constituye
una garantía transaccional.

Todos los JSON:

- se exportan con `active=false`;
- usan `America/Guatemala`;
- deshabilitan guardado de ejecuciones y exposición MCP;
- omiten credenciales y resultados;
- requieren configurar destinatarios aprobados fuera de Git antes de cualquier
  activación. Los seis institucionales usan `responsable@example.invalid`
  mientras falte la configuración y los dos de sistema toman el destino de su API;
- presentan fechas de correo y nombres de adjuntos como `DD-MM-YYYY`, mientras
  los contratos y parámetros HTTP permanecen en ISO `YYYY-MM-DD`.

## Estado de los archivos versionados

Los nueve JSON están `active=false` y no incluyen IDs de credenciales. Esta
propiedad del repositorio no confirma el estado de ninguna instancia local.

## Preparar el entorno

Desde `C:\cap_prenatal`:

```powershell
npm install
Copy-Item n8n\.env.example n8n\.env
npm run n8n:local
```

Completar una `N8N_ENCRYPTION_KEY` propia antes de iniciar. La configuración
fija n8n `2.34.4` y reconcilia `n8n-nodes-resend@2.8.0` con su checksum oficial,
sin descargar el catálogo paginado en cada arranque; mantiene deshabilitados
los paquetes no verificados.

Detalles de backup, recuperación de acceso y actualización:
[`../docs/N8N_OPERACION.md`](../docs/N8N_OPERACION.md).

## Importación

1. instalar/reconciliar Resend y reiniciar n8n;
2. preparar los JSON para `production-host` o `local` e importar solo el
   workflow autorizado de `n8n/generated/` desde **Workflows > Import from file**;
3. confirmar nombre, agenda, zona y `active=false`;
4. no publicar todavía;
5. asignar credenciales según la sección siguiente;
6. verificar la URL de Express, el destinatario renderizado y el remitente
   antes de cualquier prueba de envío;
7. probar nodos con información sintética;
8. revisar diferencias entre el workflow configurado y el JSON versionado;
9. publicar solo con autorización institucional.

Importar no equivale a publicar ni activar.

## Credencial Header Auth

Crear una credencial genérica:

```text
Name:  X-CAP-Automation-Key
Value: <API key aleatoria>
```

Asignarla a:

- `Consultar citas de mañana`;
- `Consultar resumen agregado`;
- `Descargar Excel del censo`;
- `Preparar semana anterior`;
- `Preparar seguimiento Tdap`;
- `Descargar XLSX Tdap`;
- `Preparar revision de calidad`;
- `Confirmar despacho en CAP`.

La key no debe pegarse como header fijo del nodo. El backend conserva solo su
hash. Las URLs reales son:

```text
/api/automatizaciones/v1/proximas-citas
/api/automatizaciones/v1/censo-primer-control
/api/automatizaciones/v1/censo-primer-control/excel
/api/automatizaciones/v1/inasistencias
/api/automatizaciones/v1/inasistencias/preparar
/api/automatizaciones/v1/inasistencias/confirmar
/api/automatizaciones/v1/inasistencias/resolver
/api/automatizaciones/v1/inasistencias/materializar
/api/automatizaciones/v1/tdap/preparar
/api/automatizaciones/v1/tdap/xlsx
/api/automatizaciones/v1/tdap/confirmar
/api/automatizaciones/v1/tdap/resolver
/api/automatizaciones/v1/calidad-datos/preparar
/api/automatizaciones/v1/calidad-datos/confirmar
/api/automatizaciones/v1/calidad-datos/resolver
```

Los seis JSON institucionales y seguimiento MP conservan `http://backend:3001`
como base de plantilla. Usar el preparador antes de importar. El
preparador sustituye esa base por `http://127.0.0.1:3335` en `production-host`
y por `http://127.0.0.1:3001` en `local`. La URL depende de la red de despliegue,
no de que la ejecución sea manual o programada. La variable de proyecto
`CAP_BACKEND_AUTOMATION_URL` pertenece al JSON SMTP heredado. La ruta legacy
de citas sin `/v1/` está retirada. La integración M2M debe estar habilitada en
el backend con `N8N_INTEGRATION_ENABLED`, hash de clave y CIDR permitidos;
en desarrollo se requiere además `N8N_INTEGRATION_LOCAL_ENABLED=true` y solo
se admite origen loopback. Compose local la deshabilita.

Seguimiento MP usa `POST /api/automatizaciones/seguimiento-mp/reclamar` y
`POST /api/automatizaciones/seguimiento-mp/resultado`. Asignar una credencial
Header Auth con clave dedicada a los dos nodos. [Configuración MP](../docs/SEGUIMIENTO_INSTITUCIONAL_MP.md).

## Credencial y nodos Resend

Crear una credencial **Resend API** y asignarla a:

- `Enviar recordatorio por Resend`;
- ambos `Enviar aviso sin datos`;
- ambos `Enviar correo con Excel`;
- `Enviar seguimiento por Resend`.
- `Enviar watchdog por Resend`.

Tdap y seguimiento MP usan un nodo **HTTP Request** a la API de Resend con la
credencial predefinida `Resend API`.

Configurar un remitente de dominio verificado y destinatarios institucionales
aprobados. Antes de importar, definir en la terminal que ejecuta el preparador
`CAP_NOTIFICATION_RECIPIENT` (recordatorios, inasistencias y censos),
`CAP_TDAP_RECIPIENT` y `CAP_WATCHDOG_RECIPIENT`. `CAP_MP_RECIPIENT` pertenece
al backend y queda fuera del preparador. El perfil se prepara desde la raíz.

```powershell
node scripts/render-n8n-workflows.js production-host
# Para n8n y backend locales en el mismo host:
node scripts/render-n8n-workflows.js local
```

`production-host` corresponde al servidor actual: n8n es un servicio systemd,
escucha solo en `127.0.0.1:5678` para el túnel SSH y llega al backend por
`127.0.0.1:3335`. No requiere Docker ni cambios en esos servicios. El mismo
script y los mismos nombres de configuración sirven para ambos perfiles. Los
resultados quedan en `n8n/generated/production-host/` o
`n8n/generated/local/`, directorios ignorados por Git. Sin destinatario,
conserva `responsable@example.invalid`; no publicar ni probar envíos hasta
configurar uno aprobado. El preparador no lee ni serializa credenciales y no
importa ni ejecuta workflows. Las variables son solo del proceso preparador: no se pasan
al proceso n8n. `N8N_BLOCK_ENV_ACCESS_IN_NODE=true` impide leer desde un
workflow `N8N_ENCRYPTION_KEY` y otras variables del entorno de n8n. Los JSON
importados sí contienen el destinatario, por lo que sus exportaciones deben
revisarse antes de volver a Git.
Si ya existe un `n8n/.env` local de la configuración anterior, fijar allí
`N8N_BLOCK_ENV_ACCESS_IN_NODE=true` antes de reiniciar; el ejemplo versionado
ya tiene ese valor.

Guía completa: [`../docs/RESEND.md`](../docs/RESEND.md).

## Lógica de los workflows

### Recordatorio

```text
Schedule -> HTTP citas -> ¿total > 0?
                         ├─ no: fin
                         └─ sí: HTML seguro -> Resend
```

El correo es único e incluye por cita solo primer nombre, primer apellido,
teléfono y comunidad. El nodo Code valida contrato y escapa HTML.

### Censos

```text
Schedule -> período -> resumen -> ¿total > 0?
                                  ├─ no: Resend sin adjunto
                                  └─ sí: descargar binary.data
                                         -> Resend con XLSX
```

El resumen no contiene filas nominales. El XLSX solo se solicita en la rama
con datos y nunca se almacena en el repositorio.

### Seguimiento semanal de inasistencias

```text
Schedule lunes 08:00 -> POST preparar -> validar contrato
                                      -> ¿ready y total > 0?
                                         ├─ no: fin
                                         └─ sí: HTML mínimo -> Resend
                                                               -> POST confirmar
```

CAP Prenatal materializa las citas vencidas como `inasistente`, calcula las
nuevas de la semana anterior y los pendientes anteriores, y reserva el período.
El correo separa ambos grupos y contiene solo fecha de cita, primer nombre,
primer apellido, teléfono y comunidad. `total=0`, `no_results` y
`already_processed` terminan sin correo. Una reserva ambigua bloquea el replay
automático hasta que personal autorizado revise Resend.

### Watchdog semanal de calidad de datos

```text
Schedule lunes 08:00 -> POST preparar -> validar contrato agregado
                                      -> ¿ready y total > 0?
                                         ├─ no: fin
                                         └─ sí: resumen HTML -> Resend
                                                                 -> POST confirmar
```

El backend busca campos obligatorios vacíos, relaciones prenatales sin
embarazo, discordancias paciente-embarazo, embarazos abiertos concurrentes,
controles futuros y citas programadas en embarazos cerrados. Son invariantes
estructurales; no se agregan reglas clínicas ni heurísticas en n8n. El correo
solo presenta período, total, categoría, cantidad y descripción operativa. No
incluye filas ni identificadores de pacientes. `no_results` y
`already_processed` terminan antes de Resend; una reserva ambigua exige
verificación manual del proveedor.

### Seguimiento oportuno Tdap de El Chal

```text
Schedule lunes 08:00 -> POST preparar -> validar contrato
                                      -> ¿ready y algún conteo > 0?
                                         ├─ no: fin
                                         └─ sí: descargar binary.data
                                                -> base64 real + leer dos hojas
                                                -> tablas HTML + POST Resend
                                                -> POST confirmar
```

El backend calcula la semana calendario anterior y el estado al lunes siguiente
en `America/Guatemala`. `new_opportunities` cuenta embarazos activos de El Chal
que cruzaron exactamente el umbral durante esa semana; `pending` cuenta el
stock al lunes excluyendo las nuevas oportunidades del mismo reporte. Las dos
hojas son mutuamente excluyentes: una embarazada nueva no se repite en
pendientes.

El archivo `Seguimiento_Tdap_El_Chal_DD-MM-YYYY.xlsx` tiene siempre las hojas
`Nuevas oportunidades Tdap` y `Pendientes de Tdap`; cada una contiene
exclusivamente `Primer nombre`, `Primer apellido` y `Comunidad`. Si ambos
conteos son cero, `no_results` termina sin correo. Una huella incluida en el
token de reserva impide descargar un archivo cuyo contenido haya cambiado
entre la preparación y la descarga, sin guardar filas nominales en
`automatizacion_despachos`.

El workflow no pasa `binary.data.data` directamente al nodo comunitario
Resend. n8n 2.34.4 guarda el archivo como `filesystem-v2`, por lo que primero
usa **Move File to Base64 String** y luego el HTTP Request autenticado con la
credencial predefinida `Resend API`. Las dos hojas también se leen con nodos
nativos para mostrar en el cuerpo exactamente las mismas tres columnas, sin
duplicar reglas de elegibilidad.

## Plantillas

- [`templates/recordatorio-citas.md`](templates/recordatorio-citas.md): campos,
  asunto y HTML genérico del recordatorio.
- [`templates/censo-mensual.md`](templates/censo-mensual.md): mensajes con y
  sin adjunto para mes logístico y calendario.

Las plantillas son documentación. El comportamiento ejecutable sigue estando
en los JSON y sus pruebas.

## Pruebas

Desde la raíz:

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

Las pruebas no envían correo. La verificación manual debe detenerse antes del
nodo Resend hasta que exista un destinatario de prueba autorizado.

## Seguridad antes de exportar

- eliminar referencias a IDs/nombres de credenciales;
- retirar cualquier destinatario concreto y restaurar `.invalid`; el monitor
  conserva su expresión de destinatario privado. Para el remitente usar exactamente
  la identidad oficial o su placeholder declarado en `email-senders.json`;
- eliminar `pinData` y resultados de ejecución;
- no incluir exports de `.n8n-local/`;
- buscar direcciones reales, API keys, dominios internos no públicos y datos de
  pacientes;
- confirmar `active=false`.

Los errores y soluciones conocidas están en la sección **Diagnóstico rápido**
de [`../docs/N8N_OPERACION.md`](../docs/N8N_OPERACION.md).
