# Motor de despliegue de CAP Prenatal

Base local en revisión. Consultar el [ADR](../../docs/ADR-CAP-DEPLOY-001.md) y
la [auditoría](../../docs/CPREN_140_AUDITORIA_CICD.md).

La [fase 2](../../docs/CPREN_140_FASE2_LAB.md) añade el inspector GitHub y un
adaptador nativo restringido al Ubuntu aislado. Los scripts de lab/ comprueban
el marcador del invitado antes de aprovisionar o instalar unidades. Las
plantillas productivas permanecen fuera de los workflows activos.

## Activación manual de ensayo

Requiere Python 3.11+ y Git. Ejecutar desde operations/deployment. El ejemplo
crea un Git y artefactos sintéticos en un directorio nuevo.

~~~powershell
$demo = Join-Path $env:TEMP ('cpren-demo-' + [guid]::NewGuid().ToString('N'))
python -B examples/make_fixture.py $demo
$versions = Get-Content (Join-Path $demo 'versions.json') -Raw | ConvertFrom-Json
$state = Join-Path $demo 'sandbox'
$repo = Join-Path $demo 'repo'
$policy = Join-Path $demo 'policy.json'
$approval = Join-Path $demo 'approval.json'
$artifact = Join-Path $demo 'artifact.zip'
python -B -m cap_deploy init-sandbox --sandbox $state --sha $versions.baseline
python -B -m cap_deploy dry-run --sandbox $state --checkout $repo --policy $policy --approval $approval --sha $versions.target
python -B -m cap_deploy simulate --sandbox $state --checkout $repo --policy $policy --approval $approval --sha $versions.target --artifact $artifact
~~~

El dry-run lee Git, política, evidencia y estado sin publicar. En la simulación
se vuelven a comprobar bajo lock, se verifica el paquete y se conmuta un puntero
local a una generación completa. Para ensayar una falla, usar un sandbox nuevo
y añadir --failure prepare, api, rollback o interrupt a simulate. Tras
interrupt ejecutar recover-simulation --sandbox RUTA. Un rollback fallido
bloquea la siguiente publicación. Un archivo STOP en el sandbox impide cortes
nuevos; la recuperación sigue disponible.

~~~text
python -B -m unittest discover -s tests -v
~~~

## Artefactos

examples/cap-release.yml.example es una plantilla inactiva. Hace checks por
separado y propone un candidato firmado de main. cap_deploy.pack empaqueta el
frontend compilado y el backend fuente extraído del SHA, con lockfiles y
manifiesto reproducible. La simulación solo acepta paquetes con modo simulation.
`cap_deploy.agent` consulta metadatos de GitHub mediante HTTPS y exige una
atestación SLSA antes de admitir staging. La publicación nativa en Ubuntu usa
un adaptador separado y una autoridad de firma de laboratorio. La aceptación
del candidato de GitHub por la cadena completa está pendiente del ensayo remoto.

examples/cap-release-inspect.service.example muestra inspección de ensayo sin
red, con repositorio de réplica y evidencia sintética de lectura. No incluye
timer, recolector GitHub ni promotor. No instalarlo como autodeploy.

## Evidencia y retención

Los logs de laboratorio incluyen el SHA anterior y objetivo, etapa, duración,
componentes, aprobación, ruta recuperable y fallo o resultado. El diario permite
reconciliar interrupciones. Propuesta de alertas: una por fallo de un SHA y otra
por recuperación efectiva, deduplicadas por destino y resultado, con canal
pendiente. El watchdog de n8n sigue fuera del ciclo.

retention-report --catalog ARCHIVO espera entries con sha, verified_at,
recoverable y verified, y protected para el SHA activo, la versión estable y
las referencias operativas. Cuenta los últimos tres recuperables verificados
y solo informa candidatos. Las migraciones, dependencias, configuración y
cambios desconocidos se retienen para decisión manual.
