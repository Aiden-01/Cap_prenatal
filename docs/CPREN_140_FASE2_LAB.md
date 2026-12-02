# CPREN-140 | Integración nativa en Ubuntu aislado

Trabajo sobre feature/cpren-cicd-autodeploy, base 9aabeae. Se conserva el worktree
y el simulador de la primera fase. Producción permanece fuera del laboratorio.

## Entorno

Ubuntu 24.04.5 amd64, systemd como PID 1 y disco ext4 propio sobre QEMU.
El ensayo de corte empezó con TCG después de que WSL2 no pudo arrancar.
Se comprobó después que QEMU puede usar WHPX. Las suites de la aplicación
se repitieron en el mismo disco con aceleración de hardware habilitada,
sin cambiar las funcionalidades de Windows.
Ver [documentación de QEMU sobre WHPX](https://www.qemu.org/docs/master/system/whpx.html).
El guest se identifica como cpren140-lab y tiene credenciales exclusivas.
QEMU reenvía SSH y Nginx solo mediante loopback del host. No hay carpetas
compartidas ni secretos o volcados productivos. El código de laboratorio exige
hostname, marcador protegido de root, ruta fija y usuario sin privilegios.
La cuenta de ensayo `caplab` también es administradora del invitado para el
provisionamiento. El inspector corre con la cuenta independiente `cap-inspect`.
La unidad de recuperación no permite elevar privilegios. El piloto requiere
una identidad de promoción dedicada y sin los permisos del operador de la VM.

La imagen Ubuntu se verificó con SHA-256 contra el manifiesto del distribuidor
oficial. El emulador portátil se obtuvo del distribuidor enlazado por QEMU.
Se registró el SHA local del instalador y Windows no pudo validar el período
de vigencia de su cadena Authenticode. Mantener esa limitación fuera de una
cadena de producción que requiera emuladores verificados.

| Componente | Configuración de laboratorio |
| --- | --- |
| Sistema y datos | Ubuntu 24.04.5, PostgreSQL 16, rol peer caplab y base cpren_lab. La API sintética solo ejecuta SELECT 1 |
| Runtime | Node 22.23.5 con checksum de Node.js, PM2 6.0.14 instalado en prefijo separado |
| Nginx | HTTP de laboratorio en 8086 dentro del guest, mapeado a 127.0.0.1:28086 en Windows. API privada en 3316 |
| Agente | Unidad y timer para inspección saliente, usuario separado cap-inspect, política de root, sin privilegios generales |
| Custodia | /var/lib/cap-cicd-lab con releases, archive, staging y logs. Los snapshots se conservan; solo se retira staging verificado |

No se actualiza Node en AWS. Node 22 es Maintenance LTS hasta abril de 2027
según [Node.js](https://nodejs.org/en/blog/release/v22.11.0). n8n 2.34.4 en
producción declara Node >=22.22 y ya ejecuta Node 24.20.0 con su binario propio
en /opt/cap-prenatal-n8n/runtime/bin/node. PM2 usa /usr/bin/node. Preservar el
runtime independiente de n8n y adoptar un prefijo o binario explícito para CAP
antes del cambio futuro. No se ensayaron workflows reales de n8n.

### Comprobaciones de dependencias y código

- Node 22.23.5 y npm 10.9.9 completaron `npm ci` con ambos lockfiles.
  Se instalaron 340 paquetes de backend y 297 de frontend en Ubuntu.
- La validación de correo obtuvo 30 pruebas aprobadas. El generador del
  workflow de monitoreo coincidió con la fuente institucional en modo `--check`.
- El motor y el inspector obtuvieron 29 pruebas unitarias aprobadas tanto en
  Windows como en Ubuntu. `bash -n` y `systemd-analyze verify` aprobaron.
- El backend tuvo tres `ETIMEDOUT` en `clinicalDates.test.js` con los límites
  originales de 20 segundos. Se reprodujeron al ejecutar ese archivo aparte.
  Una copia diagnóstica en la VM, con el único cambio de ampliar el límite a
  180 segundos, obtuvo 4/4. Los tres casos demoraron 31,7 a 46,5 segundos.
  Los logs de TCG conservan los fallos y las ejecuciones interrumpidas. La
  emulación limita la validez de sus umbrales temporales y tiempos de despliegue.
- Con WHPX, `npm test` del backend terminó en 62 segundos con 1.432 aprobadas,
  cero fallos y 63 omitidas por las opciones de la suite. Los tres casos de
  fechas aprobaron con el límite original. No se cambió el código de CAP ni
  la configuración de tiempos de sus pruebas.
- Con WHPX, frontend aprobó 193 pruebas de Node y 327 de Vitest en 32 archivos.
  `npm run lint` y `npm run build` aprobaron. Los fallos temporales de Vitest
  observados en TCG no se reprodujeron en la ejecución acelerada.
- La prueba de arranque aplicó 32 migraciones a una base nueva y sintética y
  aprobó cinco pruebas PostgreSQL adicionales. Se ajustó `COOKIE_SAMESITE=lax`
  en el arnés tras un primer rechazo de configuración. Nginx sirvió el HTML y
  los recursos del build, `/api/health` devolvió estado correcto y `/api/usuarios`
  exigió autenticación con HTTP 401. Correo y automatizaciones quedaron apagados.
  Se ensayó la aplicación por HTTP dentro de la VM. Las pruebas opcionales de
  navegador real para PDF y las restantes optativas de PostgreSQL quedaron fuera
  de esta ejecución.
- Dos builds de producción separados generaron ZIP idénticos de 319 archivos.
  SHA-256 `959329b28fe3bf14fd47b6821b8ca33ec40ab4dc555256b0c63a213594270720`
  para el código de base `9aabeae24e78c428395f7e7839255ba568e62f53`.
  Esta evidencia mide reproducibilidad local. La firma real de GitHub queda
  pendiente de una ejecución del workflow en la rama candidata.

## Límites de confianza

El inspector verifica repo ID, workflow ID y blob Git aprobado fuera de la
ejecución, ref, SHA, intento y checks completos. Obtiene la URL firmada del
artefacto desde la API oficial y nunca reenvía el token al almacenamiento.
Contrasta SHA-256 externo, restringe el ZIP envoltorio a un candidato esperado
y exige la atestación firmada con el SHA del firmante y el del código fuente.
Las cuatro acciones de la plantilla se fijan a commits verificados con runtime
Node 24 de Actions. El build de CAP usa Node 22.23.5. El agente de lectura no posee un comando de
publicación. El mecanismo de laboratorio usa una firma Ed25519 efímera
independiente y nunca la trata como una atestación de GitHub.

La integración real de artefactos y atestaciones de GitHub requiere autorizar
un commit y push de prueba. El workflow de prueba remoto debe limitarse a la
rama candidata, publicar evidencia de CI y no tener permisos ni credenciales
de despliegue. Se preparó una variante local con ese único disparador. El
inspector solo admite esa ref en una VM con marcador de root y registra la
ref verificada en la evidencia. El motor de publicación exige `refs/heads/main`
y rechaza explícitamente la evidencia de la rama candidata.
Cuando se apruebe el workflow de main, fijar su ID y blob en la política
externa y verificar una ejecución real del SHA exacto antes de conectar un
promotor. No usar el workflow de correo como sustituto de los gates.

## Protecciones propuestas

examples/main-ruleset.json.example fija main, PR y revisión/propietarios de
código, aprobación del último push, cuatro checks de la aplicación GitHub
Actions, protección contra force push y borrado, y bypass vacío. El ID 15368
se corroboró en checks del repositorio real. Confirmar el nombre exacto de
los checks después de su primera ejecución. El gate cap-ci-candidate se exige
al agente para el SHA de main, al margen de los checks de PR que permiten
integrar. examples/CODEOWNERS.example señala workflows, motor, despliegue y
base de datos. Requiere confirmar un revisor autorizado que no sea el autor
ni el último en publicar cambios.

Con Codex, el flujo siguiente es desarrollar en su rama, abrir un PR, esperar
los checks y obtener revisión humana. Se eliminaría el avance rápido por
push directo a main usado en entregas anteriores. Revisar la política de
bypass y un procedimiento excepcional antes de activar reglas.

El repositorio es público y admite protecciones de ramas y atestaciones según
la [documentación de GitHub](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches)
y [atestaciones de artefactos](https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations/use-artifact-attestations).
No se pudo certificar el plan privado del propietario ni se activaron reglas.
La consulta REST observó `main` sin protección activa y sin rulesets aplicados.
Si GitHub no puede aplicar una garantía al destino real, mantener el corte
manual con revisión, SHA explícito, credenciales limitadas y procedencia
criptográficamente validada hasta disponer de un control equivalente.

## Pruebas de publicación y recuperación

Los SHA de esta tabla pertenecen al repositorio sintético creado dentro de la
VM. No son commits de la rama de trabajo de CAP Prenatal.

| Caso | Resultado observado |
| --- | --- |
| 1. Fallo de preparación | Paquete de build ausente. Se bloqueó antes del corte |
| 2. Corrupción o procedencia inválida | Se rechazaron el digest alterado y la firma Ed25519 del paquete manipulado |
| 3. Fallo de API | Express produjo HTTP 503 y se revirtió el corte. Se comprobó la respuesta anterior con PostgreSQL |
| 4. Fallo de frontend | Nginx respondió HTTP 404 al recurso declarado. Se restauraron el HTML y los recursos comprobados con SHA-256 |
| 5. Interrupción del proceso | El proceso hijo terminó inmediatamente después de `renameat2`. El diario conservó el corte pendiente y se restauró el release anterior |
| 6. Reinicio durante el corte | Se volvió a arrancar el mismo disco tras la detención de la VM. Systemd restauró el SHA estable y se confirmaron un boot ID distinto, diario reconciliado y HTTP 200 con PostgreSQL |
| 7. Dos candidatos aprobados | Frontend `2f0784a47afebef26b839e2a931efc1633939126` con PID de API intacto. Corte combinado `7a866ec2fcc5aa0f65e54cb91b03239e1cc00d9e` con cambio de PID. SHA anterior rechazado |
| 8. Simultaneidad | Un segundo proceso quedó bloqueado mediante `flock` |
| 9. Pérdida de conexión | Una unidad con `PrivateNetwork=yes` simuló la pérdida de red y el cliente real devolvió `github-unavailable` |
| 10. Migraciones sin autorización | Se emitió `manual-review` antes de publicar |
| 11. Rollback exitoso | Se verificaron el manifiesto de la versión anterior, HTML, recursos y respuesta HTTP de la API con consulta real a PostgreSQL |
| 12. Rollback fallido | Se alteró un manifiesto de laboratorio. El motor registró `rollback-failed`, rechazó una publicación posterior y exigió intervención antes de recuperar |
| 13. Emergencia | El archivo STOP impidió abrir un corte nuevo |
| 14. SHA fallido | Se rechazó automáticamente un segundo intento del SHA bloqueado |

El release estable del ejercicio es `6ea6701a5f7432e7df0bb6c6313be7b203443cde`.
Los respaldos quedaron en `releases/<SHA>/release.json` y los pasos en
`logs/<SHA>.json` bajo `/var/lib/cap-cicd-lab`. `fixture/results.json` recoge
las aserciones del ejercicio y `fixture/reboot-result.json` la recuperación
automática del corte interrumpido `93c0d26b697350864dae3a8f03a88316b7cad962`.
La verificación de la retención mantuvo tres
paquetes recuperables más una referencia estable fijada. Se conservó también
un ensayo inicial en `archive/` para trazabilidad. Los componentes sustituidos
se intercambiaron en el mismo filesystem. La recuperación puede retirar su
staging propio cuando se ha verificado la restauración.

El temporizador ejecutó el inspector como `cap-inspect` con capacidades vacías,
`NoNewPrivileges` y acceso restringido al sistema. Consultó GitHub y rechazó
el workflow activo de correo con `github-workflow-mismatch`. Se instaló en la
VM GitHub CLI 2.106.0 después de verificar SHA-256 de su distribución oficial.
Los casos positivos de metadatos de GitHub y argumentos de atestación usan mocks
en las pruebas unitarias. El camino de publicación se ejercitó con el paquete
firmado por la autoridad independiente de laboratorio.

## Contingencia y requisitos para el piloto

1. Ante un incidente, crear STOP bajo la custodia del laboratorio, conservar el
   archivo de estado y localizar el log por SHA. Comprobar el respaldo y el SHA
   efectivo con el lock local antes de pedir otra publicación.
2. `python3 -B -m cap_deploy.linux_lab recover` valida el journal y restaura la
   generación anterior en Ubuntu aislado. Una indicación `rollback-failed`
   exige que un operador repare o sustituya la copia por evidencia verificada.
   Evitar reintentos automáticos y restauraciones completas de PostgreSQL.
3. Ensayar el candidato de GitHub solo con autorización de commit y push de la
   rama de prueba. Usar un disparador `push` limitado a esa rama y comprobar
   su ref exacta en el job de atestación y en la política del laboratorio.
   Utilizar una credencial efímera con lectura estricta si
   la API o la CLI la requieren. Conservar la evidencia de atestación, artefacto,
   intento, SHA y los cinco checks. Ejercitar un rechazo por ref o SHA incorrecto.
4. Antes de cualquier piloto productivo, validar un contrato frontend/backend
   real durante el corte, servir temporalmente los assets con hash desplazados,
   probar capacidad y rendimiento en hardware nativo, aprobar una identidad
   de promoción acotada, custodiar los digests de rollback por separado y
   verificar los controles de `main` con un revisor
   habilitado. La base y sus migraciones siguen sujetas a aprobación manual.
5. Para el traslado de CPREN-104, confirmar el runtime, los límites de recursos,
   el filesystem y los procedimientos documentados en el ADR. Reconciliar SHA,
   alertas y respaldo con el destino único antes de una futura coordinación
   con AWS. Los pendientes de CPREN-104 conservan su propio calendario.

## Archivos de fase 2

| Ubicación | Cambio |
| --- | --- |
| `operations/deployment/cap_deploy/{agent,github,release}.py` | Inspección saliente, política externa, validación de origen, ZIP, digest y gate de atestación |
| `operations/deployment/cap_deploy/{linux_lab,lab_drill}.py` | Corte ext4, respaldo y verificación, diario, guardas, rollback y pruebas de interrupción |
| `operations/deployment/lab/` | Provisionamiento aislado, unidades systemd y comprobaciones de la aplicación |
| `operations/deployment/examples/` | Workflow, reglas de `main` y propietarios propuestos, con ejecución remota pendiente |
| `operations/deployment/tests/test_github.py` | Casos de repositorio, workflow, SHA, intento, procedencia, integridad y ref de laboratorio |
| `operations/deployment/README.md` y `docs/ADR-CAP-DEPLOY-001.md` | Actualización del alcance después de los ensayos nativos |
