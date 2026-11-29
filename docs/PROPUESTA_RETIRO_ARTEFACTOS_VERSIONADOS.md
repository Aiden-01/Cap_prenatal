# CPREN-89 — Cierre del retiro y política de retención

La auditoría del árbol de `0e5d3877497a7aa86cca8ca0d29849c6f438a44b` identificó
45 archivos generados. El cierre los retira del árbol vigente en
`codex/cpren89-limpieza-repositorio`. El historial conserva los originales.

| Grupo | Archivos | Bytes en Git | Motivo y recuperación |
| --- | ---: | ---: | --- |
| `tmp/pdfs/` | 9 | 10,409,398 | Seis PDF sintéticos de ficha, reproducibles con los generadores de página 3 y 4. El PDF y las dos capturas de página 2 están en el commit histórico `2bddf78fd28370fe55a822891c2dcb5eff72c788`. |
| `output/pdf/` | 3 | 826,562 | La muestra de riesgo la genera `backend/scripts/generateRiskPdfSample.js`. Las dos notas las genera el test opt-in `backend/test/notaClinicaPdf.test.js`. |
| `tmp_xlsx_inspect/` | 33 | 567,222 | 31 archivos extraídos de dos ZIP históricos de inspección. Los ZIP de parto y riesgo se pueden recuperar de `905dc9d6f28cc39e56797ca737a8f53797ef4faf`. La variante de parto difiere del XLSX oficial actual, por lo que se conserva esa referencia exacta. |
| **Total** | **45** | **11,803,182** | Tamaño lógico retirado del árbol vigente. |

Las plantillas canónicas bajo `backend/src/assets/official_forms/`, los fixtures
SQL, JSON y PDF, y los baselines de geometría de `docs/cpren120/` permanecen
versionados. La validación clínica usa salidas sintéticas generadas en su
propio directorio de evidencia antes de la fase de geometría. El verificador
manual de checkpoint 08 leía sus muestras generadas en `output/pdf/` y capturas
opcionales. Quedó como referencia histórica con el cambio de paginación del
checkpoint 11. El inventario de despliegue de checkpoint 14 queda como registro
de su época, con rutas y hashes históricos intactos.

## Custodia de rollback

Los scripts `rollback.py` de `cpren125-actions-vaiIfE` y
`cpren125-release-GIoU3j` apuntaban a los `dist-new` duplicados retirados en la
limpieza de AWS. Se archivaron byte por byte como texto no ejecutable, con acceso
privado de root, y se retiraron las dos rutas ejecutables. Se conservaron los
respaldos y manifiestos de ambos paquetes. Producción mantuvo el SHA de la base,
Git limpio y HTTP 200 en `/login` y `/api/health`. Coincidieron antes y después
los hashes del procedimiento, el dump del punto de corte y el manifiesto del
rollback vigente del 28/11. La ubicación privada y las huellas de los scripts
están registradas en [CPREN-89](https://tareajiraads.atlassian.net/browse/CPREN-89).

## Retención para futuros despliegues

1. Conservar en Git el código, los generadores, las plantillas oficiales, los
   fixtures de entrada, los baselines que consumen los verificadores y los
   procedimientos vigentes. Registrar la ruta consumidora antes de retirar una
   entrada o referencia versionada.
2. Generar compilaciones, PDFs sintéticos, capturas, logs y resultados en rutas
   ignoradas de trabajo o como artefactos de CI con la retención ya acordada.
   Los verificadores deben recibir resultados de la ejecución actual. Aplicar
   exclusiones de Git por ruta o patrón específico, con pruebas y fixtures visibles.
3. Registrar en Jira una sola evidencia consolidada por intervención con fecha,
   commit, validaciones, resultados, rutas e información de rollback. Conservar
   fuera de Git, en custodia aprobada, únicamente evidencia inédita indispensable.
   Los respaldos, datos clínicos, credenciales y configuraciones privadas siguen
   su custodia y retención institucional, sin acceso desde el checkout.
4. Mantener disponible el rollback verificado del despliegue vigente, con sus
   archivos, procedimiento, permisos y hashes. Antes de retirar staging o copias
   antiguas, verificar rutas reales, procesos, enlaces, servicios, tareas y
   procedimientos. Comparar hashes cuando se invoque duplicidad. Retirar solo
   rutas explícitas revisadas y confirmar salud, versión y rollback después.
5. Archivar sin permiso de ejecución los scripts históricos indispensables que
   ya apuntan a destinos retirados. Mantener en el informe su origen, el motivo
   del retiro y la forma de encontrar el original. La limpieza de temporales no
   sustituye la política de retención de backups.

## Verificación de cierre

La revisión de referencias rastreadas confirmó que las pruebas del repositorio
generan sus propias muestras. Con los 45 artefactos ya retirados, pasaron 83
pruebas focalizadas y ninguna se omitió. Se verificaron ficha MSPAS, riesgo,
plan de parto, vacunas, exportación, cierre de procesos y notas clínicas.
El test con Chrome regeneró las dos notas sintéticas de diez páginas carta.
La primera ejecución restringida encontró problemas de navegador, loopback y
cierre de procesos. La ejecución focalizada con permisos locales completó
las mismas pruebas sin cambiar su código, el navegador ni sus protecciones.

El estado de la rama y los resultados se registran en CPREN-89. La integración
por fast-forward de `main` queda preparada para una intervención posterior.
