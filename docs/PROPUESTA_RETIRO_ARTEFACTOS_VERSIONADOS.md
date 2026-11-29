# CPREN-89 — Propuesta independiente de retiro de artefactos versionados

Esta propuesta **no está aplicada**. La limpieza local no elimina archivos
versionados ni reescribe el historial. Referencia auditada:
`0e5d3877497a7aa86cca8ca0d29849c6f438a44b`.

| Grupo | Archivos | Bytes | Evaluación y condición previa |
| --- | ---: | ---: | --- |
| `tmp/pdfs/` | 9 | 10,409,398 | PDF y capturas sintéticas generadas; separar salidas de cualquier referencia documental necesaria. |
| `output/pdf/` | 3 | 826,562 | PDF generados por scripts y pruebas; confirmar generación antes de sus verificadores y corregir enlaces documentales. |
| `tmp_xlsx_inspect/` | 33 | 567,222 | ZIP y XML descomprimidos de inspección; conservar los XLSX fuente y verificar ausencia de consumidores antes de retirar. |

Los tres grupos suman **45 archivos y 11,803,182 bytes**. Son candidatos a
retirarse del árbol vigente en una intervención posterior, conservando el historial
y una copia privada si contienen evidencia única. No representan espacio
recuperado por la limpieza actual. Hay XML idénticos entre las dos extracciones
XLSX; esto no demuestra que los ZIP completos sean duplicados.

Dependencias que impiden una eliminación indiscriminada:

- `backend/test/notaClinicaPdf.test.js` genera PDF en `output/pdf/`;
  `backend/scripts/verifyNotaClinicaPdf.py` verifica esas salidas.
- `backend/scripts/generateRiskPdfSample.js` produce una muestra en `output/pdf/`.
- `backend/test/generateFichaPage3Fixtures.js` y `generateFichaPage4Fixture.js`
  generan muestras en `tmp/pdfs/`.
- Los verificadores `verifyCheckpoint13Pdf.py`, `verifyCheckpoint13bPdf.py`
  y `verifyCheckpoint14Pdf.py` necesitan casos JSON y referencias PDF. Deben
  conservarse los baselines y fixtures de `docs/cpren120/` que consumen.

`docs/cpren120/` contiene 327 archivos versionados (49,404,480 bytes), con mezcla
de documentación, casos y referencias necesarias. Su tamaño o nombre no justifica
retirarlo entero. Las salidas de `tmp_predeploy02/` son generadas por el runner;
el runner, los helpers y los casos que utiliza permanecen versionados.

Una intervención posterior deberá enumerar cada ruta, distinguir entrada y salida,
actualizar referencias vigentes y verificar generación desde un checkout limpio.
No debe convertir esta propuesta en una excepción para ignorar pruebas, fuentes,
fixtures, migraciones, lockfiles o workflows.
