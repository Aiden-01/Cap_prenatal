# CPREN-140 · Atestación e identidad de lectura

## Candidato de main

El run [46817830951](https://github.com/Aiden-01/Cap_prenatal/actions/runs/46817830951),
intento 1, generó el artefacto 15572979813 para
`f25307a6d08cf57c974b27928851e2fbce658b51`. El SHA-256 del ZIP interno es
`dc8951105a75d599f9819b94c8ad2fa1ac89ff774cd7b02600f0dc119447642b`.

GitHub CLI 2.106.0 rechazó la copia local con ambas políticas de identidad.
La compilación diagnóstica de su tag oficial, con el único cambio de
propagar el error interno, identificó un checkpoint de Rekor ilegible.
El separador exigido por el formato de nota era U+2014. La copia derivada
contenía U+00E2, U+20AC, U+201D. El JSON REST conservado y el obtenido de nuevo
contenían el separador original. Fuera del campo de texto del checkpoint,
los objetos de bundle eran iguales. Se reconstruyó el archivo desde la
respuesta oficial, conservando los datos firmados.

El mismo ZIP aprobó con GitHub CLI 2.106.0, raíces obtenidas en línea vía
TUF y la exportación de esas raíces. La hora autenticada de Rekor fue
2026-12-02 05:33:45 UTC. El bundle usa Sigstore v0.3, DSSE y SLSA v1.
El certificado Fulcio, su SCT, el SET y la prueba de inclusión con checkpoint
de Rekor permanecen sujetos a la verificación de Sigstore. El certificado
verificado declara el emisor OIDC de GitHub Actions, SAN literal
`https://github.com/Aiden-01/Cap_prenatal/.github/workflows/cap-release.yml@refs/heads/main`,
origen `refs/heads/main`, repositorio 1221043298, runner `github-hosted` y
el SHA candidato en los digests de firmante y fuente. La URI autenticada del
certificado y la declarada por el predicado corresponden al mismo run e intento.
[Formato de bundle](https://docs.sigstore.dev/about/bundle/) ·
[Salida del verificador](https://cli.github.com/manual/gh_attestation_verify)

## Reproducción en Ubuntu aislado

Para este candidato, descargar la respuesta REST como bytes y extraer el objeto `bundle` con un
decodificador UTF-8. La escritura en ASCII con escapes JSON conserva los
puntos de código originales. Mantener el ZIP interno como sujeto.

```bash
set -euo pipefail
sha=f25307a6d08cf57c974b27928851e2fbce658b51
digest=dc8951105a75d599f9819b94c8ad2fa1ac89ff774cd7b02600f0dc119447642b
repo=Aiden-01/Cap_prenatal
printf '%s  cap-%s.zip\n' "$digest" "$sha" | sha256sum -c -
curl -fsS -o attestations.json "https://api.github.com/repos/$repo/attestations/sha256:$digest"
python3 - <<'PY'
import json
from pathlib import Path

response = json.loads(Path("attestations.json").read_text(encoding="utf-8"))
bundles = [row.get("bundle") for row in response["attestations"]]
if not bundles or not all(isinstance(bundle, dict) for bundle in bundles):
    raise SystemExit("Usar gh attestation download para materializar los bundle_url")
Path("candidate.sigstore.jsonl").write_text(
    "".join(json.dumps(bundle, ensure_ascii=True) + "\n" for bundle in bundles),
    encoding="ascii",
)
PY
gh attestation verify "cap-$sha.zip" --repo "$repo" --bundle candidate.sigstore.jsonl \
  --cert-identity "https://github.com/$repo/.github/workflows/cap-release.yml@refs/heads/main" \
  --cert-oidc-issuer https://token.actions.githubusercontent.com \
  --predicate-type https://slsa.dev/provenance/v1 --source-ref refs/heads/main \
  --signer-digest "$sha" --source-digest "$sha" --deny-self-hosted-runners --format json
```

El inspector exige GitHub CLI 2.106.0 como mínimo. Instalar desde el
[release oficial](https://github.com/cli/cli/releases/tag/v2.106.0), cotejar el
manifiesto de sumas y usar una ruta controlada por root. El ID de repositorio
y la URI de run/intento se cotejan en el certificado que devuelve el
verificador. La política de root conserva el ID y el blob aprobado del
workflow. El cambio de Node altera ese blob. Para autorizar un candidato
nuevo, un operador revisa el workflow, verifica su blob contra el SHA
integrado y actualiza la política fuera de Actions mediante un cambio
autorizado. El nuevo SHA requiere evidencia de CI y atestación propias.
El blob propuesto de `cap-release.yml` es
`7f8e946dc4725bfa508acb2639162c8a867fdda1`. Compararlo con
`git rev-parse SHA_INTEGRADO:.github/workflows/cap-release.yml` antes de
aprobarlo en la política externa.

La regresión `SigstoreEncodingRegression` usa el ZIP interno y las dos
copias conservadas del bundle. Desde `operations/deployment`, fijar
`CAP_SIGSTORE_FIXTURE_DIR` al directorio de laboratorio que contiene
`cap-<SHA>.zip`, `candidate-from-official-api.sigstore.json` y
`candidate.sigstore.json`, y ejecutar:

```bash
python3 -B -m unittest discover -s tests -p test_github.py -v
```

La prueba coteja el marcador y ejecuta el verificador sobre cada archivo
original. Exige éxito con el bundle oficial y rechazo con el checkpoint
corrupto. Los artefactos permanecen en el laboratorio y la ejecución normal
de CI omite esta prueba cuando no dispone de ellos.

## GitHub App privada

1. Entrar como Aiden-01 y revisar [GitHub Apps propias](https://github.com/settings/apps)
   y [aplicaciones instaladas](https://github.com/settings/installations).
   Si no figura la identidad de CAP, abrir **New GitHub App**, usar
   **CAP Prenatal CI Read** como nombre y
   `https://github.com/Aiden-01/Cap_prenatal` como Homepage URL.
2. Dejar vacíos los callback y setup URLs, desmarcar **Active** en Webhook,
   y elegir **Only on this account**. Seleccionar **Read-only** para Actions,
   Contents y Attestations. Confirmar Metadata en lectura y dejar los demás
   permisos y eventos sin acceso.
3. Desde **Install App**, seleccionar Aiden-01 y **Only select repositories**,
   marcar únicamente `Cap_prenatal` y copiar el **Client ID** y el ID
   numérico de la instalación. Estos identificadores no son secretos.
4. Generar la clave desde **Private keys → Generate a private key**.
   Trasladarla al Ubuntu aislado por un canal bajo custodia del propietario.
   Mantener el PEM bajo root con modo 0600 y provisionar una credencial
   cifrada mediante `systemd-creds encrypt --name=github-app-key`.
   El emisor solo recibe el PEM descifrado en el directorio de credenciales
   de systemd. Mantener copia duradera únicamente en la custodia autorizada.
   [Registro oficial](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/registering-a-github-app) ·
   [JWT](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-json-web-token-jwt-for-a-github-app) ·
   [Tokens de instalación](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app)

En una prueba autorizada, copiar las plantillas de systemd al laboratorio y
sustituir los dos identificadores no secretos en el emisor. La unidad de
inspección depende del emisor de ejecución única. Cada inicio de inspección
provoca una emisión o espera al emisor en curso. El JWT dura ocho minutos
desde la emisión y se intercambia por un token de hasta una hora. El emisor
coteja expiración, permisos devueltos y el único repositorio visible mediante
el token. La escritura atómica en `/run/cap-cicd-credentials/github-read-token`
entrega el token a `LoadCredential`. El inspector no recibe el PEM. Los logs
del emisor muestran un resultado fijo y, al emitir, la hora de expiración.

El ensayo de la credencial real exige ejecutar desde la cuenta de inspección
la detección y consulta por SHA, la descarga, la recuperación de la
atestación y su verificación integral. Después, emitir un token nuevo y
verificar el rechazo HTTP 401 del anterior una vez que expire, además de
probar una credencial inválida. Registrar códigos y expiraciones sin
imprimir JWT, claves, tokens ni URL de descarga firmadas.
Usar una unidad de ensayo de ejecución única y la política del candidato
vigente de `main` en el laboratorio. Invocar al inspector con
`--production-read-only --sha SHA_DE_MAIN --stage-run RUN_DE_MAIN`, bajo
`cap-inspect` y con `LoadCredential=github-read-token:…`. Comprobar
`verified-staged` y cotejar SHA, run, intento, ID del artefacto y digest del
ZIP con la evidencia esperada. La renovación se ensaya iniciando de nuevo
el emisor sin timer y entregando la nueva credencial a otra ejecución
de inspección en una custodia de ensayo separada.

## Validación del runtime

Node 24.23.0 y npm 11.21.3 se instalaron en un prefijo propio del usuario de
laboratorio luego de validar la firma OpenPGP del manifiesto de Node.js y
el SHA-256 del tar de Linux x64. El disco Ubuntu previo se ejecutó con WHPX.
Ambos lockfiles, las suites de aplicación, lint y build aprobaron. Backend
registró 1.432 aprobadas y 63 optativas omitidas. Frontend registró 193
pruebas de Node y 327 de Vitest. Las cinco pruebas de PDF real y el
diagnóstico del sandbox aprobaron con Chromium existente. El arnés de humo
usó una base vacía sintética y aprobó las cinco pruebas de integración
PostgreSQL, HTTP 200 en salud, HTTP 401 en la ruta protegida y la entrega de
los recursos compilados por Nginx.

El arnés de publicación reutilizó PM2, Nginx y PostgreSQL sintético. El corte
de frontend conservó el PID de API, el corte combinado cambió el PID y ambos
PIDs mostraron el Node del prefijo nuevo. Un fallo de salud revirtió el
corte y la terminación del proceso después del intercambio se recuperó con
el diario. Se conservaron como evidencia histórica el reinicio completo
del invitado, retención y concurrencia, que no se repitieron con este parche.

## Protección provisional de main

El archivo local `main-ruleset-propietario-unico.json` está deshabilitado.
Contiene PR obligatorio, conversaciones resueltas y rama actualizada, bloqueo
de borrado y force push, bypass vacío y cero aprobaciones obligatorias.
Exige `cap-ci-backend`, `cap-ci-frontend`, `cap-ci-deployment` y
`cap-ci-email-policy`, todos de GitHub Actions 15368. El workflow ejecuta
estos cuatro checks en PR a main. `cap-ci-candidate` es un gate separado
del inspector sobre el SHA integrado.

Con autorización, importar primero en **Disabled** desde **Settings →
Rulesets → New ruleset → Import a ruleset** y revisar el alcance y cada
control. Antes de integrar el siguiente PR, confirmar que la rama está
actualizada y que cada check aparece una vez y aprueba en ese PR. Resolver
conversaciones, activar el ruleset y verificar los controles efectivos
de main y que el PR sigue siendo integrable. Si faltan checks, corregir el
PR o el disparador antes de activar. Integrar por PR solo con permiso
expreso. Registrar el ID y estado efectivos en CPREN-144. La protección es
viable independientemente de Sigstore. El propietario puede administrar
las reglas y esta configuración carece de revisión humana independiente.
[Reglas disponibles](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets)
