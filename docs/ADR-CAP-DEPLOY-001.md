# ADR 001 | Despliegue nativo mediante consulta saliente

La arquitectura productiva verificada y el diseño pendiente se documentan en la [guía operativa vigente](CPREN_140_OPERACION_PRODUCTIVA.md) y la [propuesta de promoción desatendida](CPREN_140_DISENO_AUTODEPLOY.md). Esta decisión conserva el contexto histórico de los ensayos.

Propuesta en revisión local, 30 de noviembre de 2026. Épica [CPREN-140](https://tareajiraads.atlassian.net/browse/CPREN-140).
Antecedentes [CPREN-131](https://tareajiraads.atlassian.net/browse/CPREN-131),
[CPREN-94](https://tareajiraads.atlassian.net/browse/CPREN-94) y
[CPREN-104](https://tareajiraads.atlassian.net/browse/CPREN-104).

## Decisión

Elegir **C, GitHub Actions y agente local de consulta**. CI verifica y construye
una versión exacta. Un agente de propósito específico obtiene por HTTPS la
evidencia y los artefactos, con credenciales de lectura. La promoción corresponde
a un proceso independiente y restringido. AWS y una Mini PC detrás de NAT/CGNAT
pueden iniciar la misma conexión saliente. La primera fase terminó en simulación.
La validación nativa posterior se documenta en [Integración en Ubuntu](CPREN_140_FASE2_LAB.md).

| Alternativa | Seguridad y secretos | Recursos, costos y operación | CI, portabilidad y recuperación |
| --- | --- | --- | --- |
| A. Webhook autenticado | Receptor expuesto, HMAC, control de repetición y verificación adicional de CI | Mantener TLS, cola y límites. La Mini PC puede necesitar proxy o túnel | Latencia baja. La entrega no acredita aprobación ni garantiza orden. Requiere reconciliar tras una desconexión |
| B. SSH desde Actions | Llave y verificación de identidad del host. Actions recibe una credencial con acceso al destino | Inicio sencillo en AWS. Listas de acceso, tunelización y rotación añaden operación | CI puede pasar un SHA exacto, pero el acceso entrante complica CGNAT. Diario y recuperación siguen siendo locales |
| C. Agente de consulta | Salida HTTPS, identidad de lectura, política fuera del workflow y promotor acotado | Consultas pequeñas y caché local. CI absorbe el build. Importan cuotas, expiración y rotación | Funciona detrás de NAT. Reconcilia tras una caída y la recuperación local funciona sin GitHub |
| D. Runner autohospedado | Ejecuta pasos arbitrarios de los workflows admitidos | Consume recursos de build y exige aislamiento, actualizaciones y supervisión | Funciona detrás de NAT, pero amplía la superficie del host clínico. Viable para ensayo en un host separado |

Medir tamaño real y cuotas antes del piloto. Consultar [protecciones de ramas](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches),
[entornos](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments)
y [atestaciones](https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations/use-artifact-attestations).

## Decisión de runtime en la fase 3

Seleccionar Node 24.20.0 para CAP tras las pruebas de lockfiles, backend,
frontend, Chromium con sandbox, PM2, publicación y recuperación en Ubuntu.
Node 22.23.5 conserva el carácter de referencia del ensayo anterior. La
actualización futura de CAP será una ventana separada del primer piloto.
n8n continuará con su ruta de runtime independiente. El procedimiento y
la secuencia para aplicar las reglas se documentan en
[Integración, instalación y primer piloto](CPREN_140_FASE3_OPERACION.md).

## Cadena de confianza

1. Proteger main con PR, revisión, checks de origen exigido, bloqueo de force
   push y de borrado, y control del bypass. Cambios al workflow, acciones o
   política pasan por revisión de infraestructura independiente.
2. Instalar fuera del workflow una política de administración que fija hostname,
   ID de repositorio, rama, ID y ruta de workflow, blob Git permitido y checks.
   Al cambiar el workflow, revisar y autorizar el nuevo blob antes de aceptarlo.
   Un workflow modificado no puede concederse su propio permiso de despliegue.
3. El recolector valida metadatos directos de GitHub de ejecución, intento, SHA,
   checks y artefacto. La punta de main limita el linaje; el SHA seleccionado
   sigue siendo el aprobado. El piloto añade una autorización manual del SHA.
4. Validar digest del envoltorio de Actions y que solo contenga el ZIP esperado.
   Validar el digest interno con la atestación SLSA y fijar repositorio,
   workflow firmante, refs/heads/main y SHA mediante
   [gh attestation verify](https://cli.github.com/manual/gh_attestation_verify).
   Validar después el manifiesto por archivo y bloquear enlaces, tamaños
   excesivos y rutas fuera de staging.
5. Separar recolector, promotor e identidad PM2. Si hace falta autenticación,
   preferir una GitHub App limitada a lectura de Actions, Contents y
   atestaciones para las operaciones necesarias. Gestionar tokens efímeros
   fuera del repositorio. Conceder al promotor solo las rutas de publicación
   y custodia y una operación acotada para reiniciar cap-prenatal-api.
   El promotor revalida la prueba, no interpreta comandos remotos y no ejecuta
   el contenido del ZIP como root. Cada destino tiene su propia identidad.

## Publicación y recuperación

Construir el frontend en CI. Empaquetar el backend fuente y sus lockfiles,
sin node_modules ni configuración. Preparar dependencias nativas en un entorno
equivalente al destino. Una pérdida de red, expiración o discrepancia de
integridad detiene la preparación. Guardar la recuperación localmente para no
depender de GitHub durante un incidente.

En el adaptador Linux futuro, obtener el lock compartido con CPREN-131,
comprobar disco, servicios, checkout y hash servido, reconciliar el diario y
verificar respaldo y compatibilidad antes del corte. Preparar en staging
sobre el mismo dispositivo. Para un release combinado, publicar y verificar
primero un backend compatible con el frontend anterior, reiniciar solo la API
y después realizar renameat2(RENAME_EXCHANGE). Mantener temporalmente assets
con hash de la versión desplazada. Si los contratos no soportan esta secuencia,
pedir revisión manual.

Verificar HTTPS, API, HTML y recursos, PM2, logs y esquema. Probar barreras
de rutas protegidas y CSRF sin pacientes ni correo real. En fallo crítico
intentar una sola restauración del paquete compatible y volver a verificar.
Bloquear el SHA fallido; si la recuperación falla, bloquear el consumidor
hasta revisión. STOP impide cortes nuevos y permite recuperar uno iniciado.
En contingencia, detener el consumidor, leer el diario y ejecutar el runbook
central con el lock y el SHA exacto, tras autorización.

## Base de datos y traslado

Las migraciones, el registro y las comprobaciones de esquema quedan sujetos
a autorización manual. Ante futuros cambios, ensayar PostgreSQL aislado,
verificar backup/restauración y aplicar expand/contract cuando permita que el
backend anterior y el nuevo convivan. Separar expansión, transición y retiro.
Un dump completo no debe restaurarse automáticamente porque podría perder
datos posteriores al respaldo. Cuando no exista rollback compatible, preservar
la base y aplicar una contingencia validada.

Antes de trasladar a Mini PC, verificar arquitectura, Node LTS, sandbox de
Chromium, PostgreSQL, permisos PM2, certificados, filesystem con intercambio
atómico, continuidad de energía y respaldos. Asegurar un único destino
productivo activo. Deshabilitar el consumidor AWS antes de habilitar el de
Mini PC, reconciliar SHA y ejecutar un piloto manual.

El motor de la primera fase usa un puntero atómico en un sandbox. Los adaptadores
nativos y el timer del laboratorio se documentan en la fase 2.
