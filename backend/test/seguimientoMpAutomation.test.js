const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { once } = require('node:events');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const express = require('express');
const { validateSeguimientoMpAutomationConfig } = require('../src/config/env');
const { errorHandler } = require('../src/middleware/errorHandler');
const { createSeguimientoMpAutomationRouter } = require('../src/routes/seguimientoMpAutomation');
const { HttpError } = require('../src/utils/httpError');

const prefijo = '/api/automatizaciones/seguimiento-mp';
const actual = 'fixture_MP_actual_0123456789abcdefghijkl';
const siguiente = 'fixture_MP_siguiente_0123456789abcdefghij';
const general = 'fixture_M2M_general_0123456789abcdefghij';
const hash = valor => createHash('sha256').update(valor).digest('hex');
const variables = {
  NODE_ENV: 'production',
  N8N_MP_INTEGRATION_ENABLED: 'true',
  N8N_MP_API_KEY_HASH_CURRENT: hash(actual),
  N8N_MP_API_KEY_HASH_NEXT: hash(siguiente),
  N8N_MP_ALLOWED_CIDRS: '192.0.2.3/32',
  N8N_API_KEY_HASH_CURRENT: hash(general),
};
const lease = { claveIdempotencia: 'seguimiento-mp/74', token: '12345678-1234-4234-8abc-123456789abc' };

async function conApiMp({ config = validateSeguimientoMpAutomationConfig(variables), service }, tarea) {
  const app = express();
  app.use(prefijo, createSeguimientoMpAutomationRouter({
    config, service, resolveOrigin: req => req.get('x-prueba-par'),
  }));
  app.get('/api/automatizaciones/v1/estado-sintetico', (_req, res) => res.sendStatus(204));
  app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  function enviar(ruta, { body = {}, headers = {}, method = 'POST' } = {}) {
    const base = `http://127.0.0.1:${server.address().port}`;
    return fetch(`${base}${ruta.startsWith('/api/') ? ruta : prefijo + ruta}`, {
      method,
      headers: { 'content-type': 'application/json', 'x-prueba-par': '192.0.2.3', 'x-cap-automation-key': actual, ...headers },
      body: method === 'GET' ? undefined : JSON.stringify(body),
    });
  }
  try {
    await tarea(enviar);
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}

test('el canal MP es independiente, arranca desactivado y un error de configuración lo mantiene cerrado', () => {
  assert.deepEqual(validateSeguimientoMpAutomationConfig({}), { active: false });
  assert.deepEqual(validateSeguimientoMpAutomationConfig({ ...variables, NODE_ENV: 'test' }), { active: false });
  assert.deepEqual(validateSeguimientoMpAutomationConfig({ ...variables, NODE_ENV: 'development' }), { active: false });
  const config = validateSeguimientoMpAutomationConfig(variables);
  assert.equal(config.active, true);
  assert.equal(config.rateLimitWindowMs, 60000);
  assert.equal(config.rateLimitMax, 12);
  for (const [errorVariable, valor] of [
    ['N8N_MP_API_KEY_HASH_CURRENT', undefined],
    ['N8N_MP_API_KEY_HASH_CURRENT', hash(general)],
    ['N8N_MP_API_KEY_HASH_CURRENT', hash('')],
    ['N8N_MP_API_KEY_HASH_NEXT', hash(actual)],
    ['N8N_MP_API_KEY_HASH_NEXT', hash(general)],
    ['N8N_MP_ALLOWED_CIDRS', '0.0.0.0/0'],
    ['N8N_MP_ALLOWED_CIDRS', '::/0'],
    ['N8N_MP_ALLOWED_CIDRS', 'invalido'],
    ['N8N_MP_RATE_LIMIT_MAX', '0'],
  ]) {
    assert.deepEqual(validateSeguimientoMpAutomationConfig({ ...variables, [errorVariable]: valor }), {
      active: false, errorVariable,
    });
  }
  assert.equal(validateSeguimientoMpAutomationConfig({ ...variables, NODE_ENV: 'development',
    N8N_MP_INTEGRATION_LOCAL_ENABLED: 'true', N8N_MP_ALLOWED_CIDRS: '127.0.0.1/32,::1/128',
  }).active, true);
  assert.equal(validateSeguimientoMpAutomationConfig({ ...variables, NODE_ENV: 'development',
    N8N_MP_INTEGRATION_LOCAL_ENABLED: 'true',
  }).errorVariable, 'N8N_MP_ALLOWED_CIDRS');
});

test('el canal desactivado responde 404 sin ejecutar el servicio y el proxy bloquea su prefijo', async () => {
  await conApiMp({ config: { active: false }, service: {} }, async enviar => {
    const respuesta = await enviar('/reclamar');
    assert.equal(respuesta.status, 404);
    assert.equal(respuesta.headers.get('cache-control'), 'private, no-store');
  });
  const fuente = readFileSync(path.join(__dirname, '../../frontend/nginx.conf'), 'utf8');
  assert.ok(fuente.includes('location ~* ^/api/automatizaciones(?:/|$)'));
  assert.match(fuente, /location ~\* \^\/api\/automatizaciones[^\n]*\{\s*access_log off;/);
  const app = readFileSync(path.join(__dirname, '../src/index.js'), 'utf8');
  const montaje = app.indexOf(`app.use('${prefijo}'`);
  const montajeGeneral = app.search(/app\.use\(\s*'\/api\/automatizaciones',/);
  assert.ok(montaje >= 0 && montaje < montajeGeneral && montajeGeneral < app.indexOf("app.use('/api', csrfMiddleware)"));
});

test('M2M usa solo el origen real, credencial MP dedicada y rotación actual o siguiente', async () => {
  let llamadas = 0;
  await conApiMp({ service: { async reclamarDespachoMp() { llamadas += 1; return { despacho: null }; } } }, async enviar => {
    for (const headers of [
      { 'x-cap-automation-key': '' },
      { 'x-cap-automation-key': general },
      { origin: 'https://fixture.invalid' },
      { 'x-prueba-par': '192.0.2.4', 'x-forwarded-for': '192.0.2.3' },
      { cookie: 'cap=fixture' },
      { authorization: 'Bearer fixture' },
      { 'x-csrf-token': 'fixture' },
    ]) assert.equal((await enviar('/reclamar', { headers })).status, 401);

    for (const clave of [actual, siguiente]) {
      const respuesta = await enviar('/reclamar', { headers: { 'x-cap-automation-key': clave } });
      assert.equal(respuesta.status, 200);
      assert.equal(respuesta.headers.get('cache-control'), 'private, no-store');
      assert.deepEqual(await respuesta.json(), { despacho: null });
    }
  });
  assert.equal(llamadas, 2);
});

test('M2M valida cuerpos estrictos y entrega solo datos requeridos para el despacho', async () => {
  const email = { from: 'cap@example.invalid', to: 'sr@example.invalid', subject: 'Sintético', html: '<p>Ejemplo</p>',
    text: 'Ejemplo', tags: [] };
  const reserva = {
    ...lease,
    claveProveedor: 'seguimiento-mp/12345678-4321-4234-8abc-123456789abc',
    reservaHasta: '2026-12-10T12:00:00.000Z',
    email,
  };
  const registrado = [];
  await conApiMp({ service: {
    async reclamarDespachoMp() {
      return { despacho: { ...reserva, email: { ...email, debug: 'SINTETICO' }, debug: 'SINTETICO' } };
    },
    async registrarResultadoDespachoMp(datos) {
      registrado.push(datos);
      if (datos.estado === 'incierta') throw new HttpError(409, 'Lease no disponible', { code: 'MP_DESPACHO_CONFLICTO' });
      return { estado: 'enviada', aplicado: true, idProveedor: datos.idProveedor };
    },
  } }, async enviar => {
    assert.equal((await enviar('/reclamar?dato=sintetico')).status, 400);
    assert.equal((await enviar('/reclamar', { body: { campo: 'sintetico' } })).status, 400);
    assert.equal((await enviar('/reclamar', { headers: { 'content-type': 'text/plain' } })).status, 400);
    const despacho = await enviar('/reclamar');
    assert.equal(despacho.status, 200);
    assert.deepEqual(await despacho.json(), { despacho: reserva });

    for (const body of [
      { ...lease, estado: 'aceptada' },
      { ...lease, estado: 'temporal', idProveedor: 'sintetico' },
      { ...lease, estado: 'definitiva', respuestaProveedor: 'SINTETICO' },
      { ...lease, estado: 'enviada' },
      { ...lease, estado: 'incierta', token: 'invalido' },
    ]) {
      const respuesta = await enviar('/resultado', { body });
      assert.equal(respuesta.status, 400);
      assert.equal((await respuesta.json()).code, 'AUTOMATION_INVALID_REQUEST');
    }
    const resultado = { ...lease, estado: 'aceptada', idProveedor: 'resend-sintetico' };
    const respuesta = await enviar('/resultado', { body: resultado });
    assert.equal(respuesta.status, 200);
    assert.deepEqual(await respuesta.json(), { estado: 'enviada', aplicado: true });
    assert.equal((await enviar('/resultado', { body: { ...lease, estado: 'incierta' } })).status, 409);
    assert.deepEqual(registrado, [resultado, { ...lease, estado: 'incierta' }]);
  });
});

test('el límite del canal MP no consume el cupo de las otras automatizaciones', async () => {
  const config = validateSeguimientoMpAutomationConfig({ ...variables, N8N_MP_RATE_LIMIT_MAX: '1' });
  await conApiMp({ config, service: { async reclamarDespachoMp() { return { despacho: null }; } } }, async enviar => {
    assert.equal((await enviar('/reclamar')).status, 200);
    assert.equal((await enviar('/reclamar')).status, 429);
    assert.equal((await enviar('/api/automatizaciones/v1/estado-sintetico', { method: 'GET' })).status, 204);
  });
});
