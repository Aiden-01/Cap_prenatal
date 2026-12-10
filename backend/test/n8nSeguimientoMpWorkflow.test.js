'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { runInNewContext } = require('node:vm');
const { MP_WORKFLOW, applyEmailPolicy, policy } = require('../../scripts/n8n-email-policy');
const { PROFILES, renderWorkflow } = require('../../scripts/render-n8n-workflows');

const workflow = require('../../n8n/workflows/seguimiento-institucional-mp-resend-v1.json');
const nombre = {
  agenda: 'Cada minuto',
  reclamar: 'Reclamar despacho MP',
  validar: '¿Hay despacho preparado?',
  enviar: 'Enviar con Resend',
  clasificar: 'Clasificar respuesta de Resend',
  resultado: 'Registrar resultado MP',
};
const now = Date.parse('2026-12-10T18:00:00Z');
const ejemplo = {
  token: 'f5e8ff65-7d22-4fbb-bd19-8bd69aa49cf6',
  claveIdempotencia: 'seguimiento-mp/sintetico',
  claveProveedor: 'seguimiento-mp/fd417ba1-9b07-4b4c-ad8f-f478b27be0db',
  reservaHasta: '2026-12-10T18:02:00Z',
  email: {
    from: policy.identities.TECHNICAL.placeholder,
    to: ['unidad@example.test'],
    subject: 'Aviso de prueba',
    html: '<p>Contenido genérico de prueba.</p>',
    text: 'Contenido genérico de prueba.',
    tags: [{ name: 'entorno', value: 'sintetico' }],
  },
};

function encontrar(name, data = workflow) {
  return data.nodes.find((node) => node.name === name);
}

test('workflow MP aislado, sin publicación ni retención de cargas de ejecución', () => {
  assert.equal(workflow.name, 'Seguimiento institucional MP');
  assert.equal(workflow.active, false);
  assert.deepEqual(workflow.pinData, {});
  assert.equal(workflow.settings.saveManualExecutions, false);
  assert.equal(workflow.settings.saveExecutionProgress, false);
  assert.equal(workflow.settings.saveDataErrorExecution, 'none');
  assert.equal(workflow.settings.saveDataSuccessExecution, 'none');
  assert.equal(workflow.settings.availableInMCP, false);
  assert.equal(workflow.settings.callerPolicy, 'none');
  assert.equal(workflow.settings.errorWorkflow, undefined);
  assert.deepEqual(workflow.nodes.map((node) => node.name), Object.values(nombre));
  assert.deepEqual(workflow.connections[nombre.validar].main, [[{ node: nombre.enviar, type: 'main', index: 0 }], []]);
  for (const node of workflow.nodes) {
    assert.equal(node.credentials, undefined);
    assert.doesNotMatch(node.type, /webhook|wait|smtp|emailSend/i);
  }
  assert.doesNotMatch(JSON.stringify(workflow), /\$env|\$vars|console\.log|attachments|pacienteId|\bCUI\b|\bre_[A-Za-z0-9]{20,}/);
});

test('preparador conserva el destinatario de la cola y requiere el remitente de sistema', () => {
  assert.equal(policy.workflows[MP_WORKFLOW], 'TECHNICAL');
  for (const profile of Object.keys(PROFILES)) {
    const prepared = renderWorkflow(workflow, MP_WORKFLOW, profile, {
      CAP_MP_RECIPIENT: 'único@example.test',
      CAP_WATCHDOG_RECIPIENT: 'fallback@example.test',
    });
    assert.equal(prepared.active, false);
    assert.doesNotMatch(JSON.stringify(prepared), /example\.test|responsable@example\.invalid/);
    for (const path of ['reclamar', 'resultado']) {
      const p = encontrar(nombre[path], prepared).parameters;
      assert.equal(p.method, 'POST');
      assert.equal(p.genericAuthType, 'httpHeaderAuth');
      assert.equal(p.url, `${PROFILES[profile]}/api/automatizaciones/seguimiento-mp/${path}`);
      assert.equal(p.options.redirect.redirect.followRedirects, false);
    }
    const resend = encontrar(nombre.enviar, prepared);
    assert.equal(resend.retryOnFail, false);
    assert.equal(resend.parameters.nodeCredentialType, 'resendApi');
    assert.equal(resend.parameters.options.redirect.redirect.followRedirects, false);
    assert.equal(resend.parameters.options.response.response.fullResponse, true);
    assert.equal(resend.parameters.options.response.response.neverError, true);
    assert.deepEqual(resend.parameters.headerParameters.parameters, [
      { name: 'Idempotency-Key', value: '={{ $json.despacho.claveProveedor }}' },
    ]);
    assert.match(resend.parameters.jsonBody, /to: \$json\.despacho\.email\.to/);
    assert.ok(resend.parameters.jsonBody.includes(policy.identities.TECHNICAL.from));
    assert.ok(encontrar(nombre.validar, prepared).parameters.conditions.conditions[0].leftValue.includes(policy.identities.TECHNICAL.from));
  }
  for (const field of ["to: ['otro@example.test']", 'to: $json.despacho.email.to, cc: [$json.oculto]']) {
    const changed = structuredClone(workflow);
    const p = encontrar(nombre.enviar, changed).parameters;
    p.jsonBody = p.jsonBody.replace('to: $json.despacho.email.to', field);
    assert.throws(() => applyEmailPolicy(changed, MP_WORKFLOW), /payload.*cola privada/);
  }
  const changed = structuredClone(workflow);
  encontrar(nombre.enviar, changed).parameters.headerParameters.parameters[0].value = '={{ $json.despacho.claveIdempotencia }}';
  assert.throws(() => applyEmailPolicy(changed, MP_WORKFLOW), /clave de proveedor/);
});

test('sin reclamo válido no entra en Resend, incluso si la reserva expiró o está por vencer', () => {
  const { leftValue } = encontrar(nombre.validar).parameters.conditions.conditions[0];
  const expression = leftValue.slice(3, -2).trim();
  const admite = (despacho) => runInNewContext(expression, {
    $json: { despacho },
    Date: { parse: Date.parse, now: () => now },
  });
  assert.equal(admite(null), false);
  assert.equal(admite({ ...ejemplo, reservaHasta: null }), false);
  assert.equal(admite({ ...ejemplo, claveProveedor: null }), false);
  assert.equal(admite({ ...ejemplo, email: { ...ejemplo.email, from: 'no-autorizado@example.test' } }), false);
  assert.equal(admite({ ...ejemplo, reservaHasta: '2026-12-10T18:00:08Z' }), false);
  assert.equal(admite({ ...ejemplo, email: { ...ejemplo.email, to: ['uno@example.test', 'dos@example.test'] } }), false);
  assert.equal(admite(ejemplo), true);
});

test('registra aceptación, reintento, rechazo y resultado incierto sin copiar respuestas crudas', () => {
  const { jsCode } = encontrar(nombre.clasificar).parameters;
  const clasificar = (json) => JSON.parse(JSON.stringify(runInNewContext(`(() => { ${jsCode} })()`, {
    $input: { first: () => ({ json }) },
    $: () => ({ first: () => ({ json: { despacho: ejemplo } }) }),
  }))).at(0).json;
  const base = { token: ejemplo.token, claveIdempotencia: ejemplo.claveIdempotencia };
  assert.deepEqual(clasificar({ statusCode: 201, body: { id: 'mensaje-sintetico', extra: 'no copiar' } }), {
    ...base, estado: 'aceptada', idProveedor: 'mensaje-sintetico',
  });
  assert.deepEqual(clasificar({ statusCode: 429 }), { ...base, estado: 'temporal' });
  assert.deepEqual(clasificar({ statusCode: 403, body: { message: 'no copiar' } }), { ...base, estado: 'definitiva' });
  assert.deepEqual(clasificar({ statusCode: 409, body: { name: 'invalid_idempotent_request' } }), { ...base, estado: 'definitiva' });
  for (const error of [{ statusCode: 200 }, { statusCode: 408 }, { statusCode: 409 }, { statusCode: 503 }, { error: 'respuesta perdida' }]) {
    assert.deepEqual(clasificar(error), { ...base, estado: 'incierta' });
  }
});
