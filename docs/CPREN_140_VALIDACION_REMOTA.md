# CPREN-140 | Validación remota en la rama candidata

## Alcance

Registro histórico de la fase 2. El workflow de ensayo se ejecutaba por push
a `feature/cpren-cicd-autodeploy` en el repositorio institucional. Su job
de candidato exigía los cuatro checks anteriores y añadía permisos de
atestación e identidad OIDC en un runner administrado por GitHub. El
[commit de la fase 2](https://github.com/Aiden-01/Cap_prenatal/tree/8929c57a0155b65e76c305983b61cb3808e2966f)
conserva el workflow y el adaptador de ensayo usados para reproducir la evidencia.

El run [46809920303](https://github.com/Aiden-01/Cap_prenatal/actions/runs/46809920303)
reveló que una suite React importa lógica de backend que usa Zod. El job de
frontend instala los dos lockfiles. Las instalaciones para esa prueba omiten
los scripts de instalación del backend. El job propio de backend mantiene su
instalación y pruebas completas.

El run [46810206288](https://github.com/Aiden-01/Cap_prenatal/actions/runs/46810206288)
generó el artefacto `15570742703` para `c8e7c53fb7df9fbf978fda7d84b382e68829ed96`.
La descarga anónima del ZIP respondió HTTP 401. El conector autenticado de
GitHub obtiene el ZIP y emite un enlace efímero de lectura para la VM. El
inspector del laboratorio comprueba el digest externo informado directamente
por GitHub, verifica la ruta de descarga, comprueba el digest de contenido
contra la atestación y exige identidad, SHA y ref del firmante. Ubuntu obtiene
la raíz mediante GitHub CLI y TUF, fuera del workflow y del paquete. La sesión
autenticada del conector queda fuera de Ubuntu.

## Aislamiento y recuperación

La política y los materiales del ensayo quedaron custodiados por root bajo
`/etc/cap-cicd-inspector/`. El transporte delegado se limitó a la ref de
ensayo en la VM con marcador administrativo. El ejecutor volvió a verificar
la atestación y exigió la punta de la rama candidata, ascendencia del SHA
estable y cambios limitados a documentación y herramientas de despliegue.
El workflow y las excepciones de ensayo se retiraron tras validar los cuatro
checks del [PR #8](https://github.com/Aiden-01/Cap_prenatal/pull/8). El inspector
vigente admite únicamente el workflow definitivo en `refs/heads/main` y
verifica la procedencia a través de GitHub.

El sitio de ensayo tiene Nginx dedicado, PM2 con home separado y PostgreSQL
sintético. La base se prepara una vez. Las publicaciones conservan el código
de aplicación y el esquema autorizados, intercambian los dos directorios
sobre ext4 y guardan un manifiesto por SHA. La recuperación usa el paquete
anterior y valida el frontend servido, la API y PM2. El ensayo de fallo fuerza
un HTTP 404 conocido tras verificar que ocurrió el corte.

Evidencias dentro de Ubuntu bajo `/var/lib/cap-cicd-lab/probe/{logs,releases,staging}`.
La eliminación automática permanece deshabilitada.

## Propuesta para el piloto posterior

1. Revisar el candidato con un segundo colaborador autorizado. Abrir un PR para
   el workflow de main y `CODEOWNERS`. Exigir revisión independiente para
   `.github/`, scripts de despliegue y rutas sensibles. Resolver conversaciones
   y volver a aprobar cambios posteriores al último push.
2. Validar los nombres efectivos en un PR y aplicar el [ruleset propuesto](../operations/deployment/examples/main-ruleset.json.example)
   en una intervención autorizada. Exigir checks frescos, prohibir force push
   y borrado de main, y mantener vacío el bypass de rutina. Confirmar los
   artefactos firmados del SHA exacto de main antes de habilitar su promoción.
3. Configurar una GitHub App de lectura limitada a este repositorio. Conceder
   lectura de Actions, Contents y Attestations según lo requiera el endpoint.
   Usar credenciales efímeras fuera del repositorio. El promotor local tiene
   su propia identidad y permisos para la custodia, el corte y la única API.
   El agente se instala inicialmente con la parada de emergencia activa y el
   timer detenido. Un operador valida la conexión de lectura primero.
4. Evaluar Node 24 con npm ci, pruebas, build, PDF con navegador, PostgreSQL,
   PM2 y restauración en un entorno aislado. Conservar Node 22 como runtime de
   referencia de esta fase. Node 24 amplía el soporte de mantenimiento hasta
   abril de 2028 frente a abril de 2027 para Node 22. El runtime de CAP debe
   tener prefijo y ruta explícita independientes del Node de n8n.
   [Calendario oficial de Node.js](https://github.com/nodejs/Release/blob/main/schedule.json)
5. Para el primer piloto productivo, verificar SHA, paquete y estabilidad,
   preservar el respaldo y ejecutar un corte manual autorizado bajo el lock
   común. Comprobar frontend, API, PM2 y rollback antes de considerar activar
   una publicación automática. Las migraciones requieren aprobación aparte.
