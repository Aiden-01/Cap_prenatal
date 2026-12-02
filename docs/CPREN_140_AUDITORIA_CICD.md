# CPREN-140 | Auditoría inicial de CI/CD

Verificación del 30 de noviembre de 2026 en Guatemala. Rama local
feature/cpren-cicd-autodeploy, con base origin/main
9aabeae24e78c428395f7e7839255ba568e62f53.

| Chequeo | Observación |
| --- | --- |
| Repositorio y main | Aiden-01/Cap_prenatal, ID 1221043298, público. La API mostró main sin protección y sin reglas activas |
| CI real de main | Dos workflows activos. La suite clínica Linux solo corre en ramas de candidatos y para cambios de su workflow. La ejecución del SHA de producción solo registró la política de correo. Existen pruebas de aplicación, pero no hay evidencia de un gate obligatorio de backend, frontend, lint y build para main |
| Identidad y plan | El conector informa acceso al repositorio. El plan privado y los permisos efectivos de cada operación no se pudieron certificar desde lectura pública; no se leyeron credenciales. Los repositorios públicos tienen disponibles distintos controles de rama, entorno y atestación según la documentación oficial |
| Host | Ubuntu 24.04, 2 CPU, aproximadamente 7,6 GiB de RAM y 54 GiB disponibles en la comprobación. Node 20.20.2, npm 10.8.2, PostgreSQL 16.15 y Python 3.12.3 |
| Publicación nativa | Nginx sirve /home/ubuntu/cap_prenatal/frontend/dist y entrega la API por loopback en 3335. PM2 ejecuta cap-prenatal-api en modo fork, sin watch. AWS mantiene main limpio en el SHA de referencia |
| Custodia | Reutilizar /var/lib/cap-prenatal-deployments con releases, archive, staging y logs. Producción y staging comparten ext4. CPREN-124 y CPREN-130 tienen rollback ensayado, manifiestos y procedimientos centrales |
| Migraciones | backend/src/db/migrate.js utiliza schema_migrations, checksums y bloqueos advisory. El backend comprueba compatibilidad durante el arranque. El piloto debe bloquear migraciones y modificaciones del contrato |
| Respaldo y watchdog | Nginx, PM2, PostgreSQL, n8n, monitor, observador y timers de respaldo activos. El watchdog y las automatizaciones clínicas quedan fuera del despliegue |
| Portabilidad | CPREN-104 ya contiene el trabajo de destino intercambiable y se vinculó a la nueva épica. La futura plataforma requiere comprobar arquitectura, dependencias nativas y conectividad saliente |

Fuentes: [ejecución del SHA en main](https://github.com/Aiden-01/Cap_prenatal/actions/runs/46567530359),
[protección de ramas](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches)
y [protecciones de entornos](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments).

## Bloqueos para el piloto manual

- Configurar y probar los checks requeridos, revisión de cambios de workflow e
  identidad validable del candidato. Ejecutar un ensayo real de atestación en
  GitHub antes de habilitar el consumidor.
- Alinear el runtime del candidato y el destino. Node 20 está fuera de soporte.
  La plantilla inactiva usa Node 22.23.5. Validar el backend anterior con el
  nuevo runtime antes de adoptar el cambio en producción. [Soporte de Node.js](https://nodejs.org/en/about/previous-releases).
- Implementar el agente pull, el verificador criptográfico y el promotor Linux.
  Probar PM2, renameat2, autenticación, permisos, compatibilidad y recuperación
  ante interrupciones en un destino aislado. Registrar dominio y destino activo.
- Validar alertas deduplicadas y un smoke manual sin datos clínicos. Obtener
  autorización para el piloto y una autorización separada para autodeploy.

No se modificaron el servidor, GitHub, las reglas de main ni las credenciales.
