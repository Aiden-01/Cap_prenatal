const assert = require('node:assert/strict');
const { once } = require('node:events');
const test = require('node:test');
const express = require('express');
const { createSeguimientoMpRouter } = require('../src/routes/seguimientoMp');
const { csrfMiddleware, CSRF_COOKIE_NAME } = require('../src/middleware/auth');
const { errorHandler } = require('../src/middleware/errorHandler');
const { HttpError } = require('../src/utils/httpError');
const {
  paginaMpSchema,
  registrarNumeroMpSchema,
  rectificacionMpSchema,
  verificacionMpSchema,
} = require('../src/validations/seguimientoMp.schemas');
const {
  nuevoEmbarazoBodySchema,
  pacienteCreateSchema,
  pacienteUpdateSchema,
} = require('../src/validations/pacientes.schemas');

const acceso = ['pacientes.ver', 'seguimiento_mp.ver'];
const rutaEmbarazo = '/pacientes/41/embarazos/92';

test('contrato MP admite número institucional de texto y rechaza caracteres de control', () => {
  const valido = registrarNumeroMpSchema.parse({ version: 2, numero_mp: ' MP-0027/2026.A (B) # 2 ' });
  assert.equal(valido.numero_mp, 'MP-0027/2026.A (B) # 2');
  for (const numero_mp of ['', '---', '.. //', 27, 'F-12\n', '\u202EEXP', 'X'.repeat(121)]) {
    assert.equal(registrarNumeroMpSchema.safeParse({ version: 2, numero_mp }).success, false);
  }
  assert.equal(registrarNumeroMpSchema.safeParse({ ...valido, version: '2' }).success, false);
  assert.equal(registrarNumeroMpSchema.safeParse({ ...valido, numero_registrado_por: 7 }).success, false);
});

test('verificación distingue aplazamiento, constancia RENAP y decisión clínica', () => {
  const base = { version: 0, version_paciente: 1, fecha_captacion: '2024-02-29' };
  assert.equal(verificacionMpSchema.safeParse({ ...base, accion: 'dejar_pendiente' }).success, true);
  assert.equal(verificacionMpSchema.safeParse({ ...base, accion: 'confirmar' }).success, false);
  const confirmar = { ...base, accion: 'confirmar', renap_confirmado: true };
  assert.equal(verificacionMpSchema.safeParse(confirmar).success, true);
  assert.equal(verificacionMpSchema.safeParse({ ...confirmar, via: 'revision_clinica' }).success, false);
  for (const aplicabilidad of ['aplica', 'no_aplica']) {
    assert.equal(verificacionMpSchema.safeParse({ ...confirmar, aplicabilidad }).success, false);
    assert.equal(verificacionMpSchema.safeParse({ ...confirmar, via: 'revision_clinica', aplicabilidad }).success, true);
  }
  assert.equal(verificacionMpSchema.safeParse({ ...confirmar, foto_renap: 'dato sintético' }).success, false);
  assert.equal(verificacionMpSchema.safeParse({ ...confirmar, fecha_captacion: '9999-01-01' }).success, false);
  assert.equal(verificacionMpSchema.safeParse({ ...confirmar, fecha_captacion: '2024-02-30' }).success, false);
  assert.equal(verificacionMpSchema.safeParse({ ...confirmar, version: -1 }).success, false);
  assert.equal(rectificacionMpSchema.safeParse({
    version: 1, motivo: 'error_captura', accion: 'rectificar_captacion',
  }).success, false);
  assert.deepEqual(paginaMpSchema.parse({ pagina: '2', limite: '50' }), { pagina: 2, limite: 50 });
  assert.equal(paginaMpSchema.safeParse({ pagina: '02' }).success, false);
  assert.equal(paginaMpSchema.safeParse({ numero_mp: 'EXP-04' }).success, false);
});

test('captura exacta y edad manual conservan validaciones independientes', () => {
  const paciente = { no_expediente: 'EXP-SINT-01', nombres: 'Persona', apellidos: 'Sintética' };
  const exacta = { ...paciente, fecha_nacimiento: '2018-04-07', procedencia_fecha_nacimiento: 'exacta_declarada' };
  assert.equal(pacienteCreateSchema.parse({ ...exacta, edad_manual: 8 }).edad_manual, undefined);
  assert.equal(pacienteUpdateSchema.parse({ ...exacta, edad_manual: 8, version: 9 }).edad_manual, undefined);
  assert.equal(pacienteCreateSchema.safeParse({ ...paciente, edad_manual: 8 }).success, false);
  assert.equal(pacienteCreateSchema.safeParse({ ...paciente, edad_manual: 14 }).success, true);
  assert.equal(pacienteCreateSchema.safeParse({ ...exacta, fecha_nacimiento: '' }).success, false);
  assert.equal(pacienteCreateSchema.safeParse({ ...exacta, fecha_nacimiento: '9999-01-01' }).success, false);
  const seguimiento_mp = { accion: 'dejar_pendiente', version: 0 };
  assert.equal(nuevoEmbarazoBodySchema.safeParse({ seguimiento_mp }).success, false);
  assert.deepEqual(nuevoEmbarazoBodySchema.parse({ seguimiento_mp, version_paciente: 3 }), {
    seguimiento_mp, version_paciente: 3,
  });
});

async function conServidorSintetico(service, callback) {
  const app = express();
  app.use(express.json(), csrfMiddleware);
  app.use('/api/seguimiento-mp', createSeguimientoMpRouter({
    service,
    authenticate(req, _res, next) {
      if (req.get('x-prueba-anonima')) return next(new HttpError(401, 'Autenticación requerida'));
      req.usuario = { id: 7, rol: 'director' };
      return next();
    },
    loadPermissions(req, _res, next) {
      req.usuario.permisos = (req.get('x-prueba-permisos') || '').split(',').filter(Boolean);
      return next();
    },
  }));
  app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  function peticion(path, { permisos = acceso, anonimo = false, csrf = true, method = 'GET', body } = {}) {
    const headers = { 'content-type': 'application/json', 'x-prueba-permisos': permisos.join(',') };
    if (anonimo) headers['x-prueba-anonima'] = '1';
    if (csrf) {
      headers.cookie = `${CSRF_COOKIE_NAME}=sintetico`;
      headers['x-csrf-token'] = 'sintetico';
    }
    return fetch(`http://127.0.0.1:${server.address().port}/api/seguimiento-mp${path}`, {
      headers, method, body: body === undefined ? undefined : JSON.stringify(body),
    });
  }
  try {
    await callback(peticion);
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}

test('el enlace de correo MP requiere sesión, ambos permisos y una referencia en el cuerpo', async () => {
  const referencia = '8d6d72ad-99fb-46ac-8b8c-465c24b105f0';
  const consultas = [];
  await conServidorSintetico({
    async resolverReferenciaCorreo({ referencia: solicitada, req }) {
      consultas.push([solicitada, req.usuario.id]);
      return { paciente_id: 41, embarazo_id: 92 };
    },
  }, async (peticion) => {
    const solicitud = { method: 'POST', body: { referencia } };
    assert.equal((await peticion('/referencias', { ...solicitud, anonimo: true })).status, 401);
    for (const permisos of [['pacientes.ver'], ['seguimiento_mp.ver'], []]) {
      assert.equal((await peticion('/referencias', { ...solicitud, permisos })).status, 403);
    }
    assert.equal((await peticion('/referencias', { ...solicitud, csrf: false })).status, 403);
    assert.equal((await peticion('/referencias', { ...solicitud, body: { referencia: '41', paciente_id: 41 } })).status, 400);
    assert.equal((await peticion(`/referencias?ref=${referencia}`, solicitud)).status, 400);
    assert.deepEqual(consultas, []);
    const res = await peticion('/referencias', solicitud);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'private, no-store');
    assert.deepEqual(await res.json(), { paciente_id: 41, embarazo_id: 92 });
    assert.deepEqual(consultas, [[referencia, 7]]);
  });
});

test('HTTP MP exige ambos permisos de consulta, incluso para director, y separa sus colas', async () => {
  const llamadas = [];
  await conServidorSintetico({
    async listarPendientes(args) {
      llamadas.push(args);
      return { casos: [], total: 0 };
    },
  }, async peticion => {
    assert.equal((await peticion('/pendientes', { anonimo: true })).status, 401);
    for (const permisos of [[], ['pacientes.ver'], ['seguimiento_mp.ver']]) {
      assert.equal((await peticion('/pendientes', { permisos })).status, 403);
    }
    assert.equal((await peticion('/por-verificar')).status, 403);
    const pendientes = await peticion('/pendientes?pagina=2&limite=10');
    assert.equal(pendientes.status, 200);
    assert.equal(pendientes.headers.get('cache-control'), 'private, no-store');
    assert.deepEqual(await pendientes.json(), { casos: [], total: 0 });
    assert.equal((await peticion('/pendientes?limite=101')).status, 400);
    assert.equal((await peticion('/por-verificar', { permisos: [...acceso, 'seguimiento_mp.confirmar'] })).status, 200);
    assert.equal((await peticion('/revision-clinica', { permisos: [...acceso, 'seguimiento_mp.confirmar'] })).status, 403);
    const permisosRevision = [...acceso, 'seguimiento_mp.revisar_clinicamente'];
    assert.equal((await peticion('/por-verificar', { permisos: permisosRevision })).status, 200);
    assert.equal((await peticion('/revision-clinica', { permisos: permisosRevision })).status, 200);
  });
  assert.deepEqual(llamadas, [
    { tipo: 'numero', pagina: 2, limite: 10 },
    { tipo: 'verificacion', pagina: 1, limite: 20 },
    { tipo: 'verificacion', pagina: 1, limite: 20 },
    { tipo: 'revision_clinica', pagina: 1, limite: 20 },
  ]);
});

test('HTTP MP protege número e historial y pasa IDs validados y versión al servicio', async () => {
  let operaciones = 0;
  const permisos = [...acceso, 'seguimiento_mp.registrar_numero'];
  const body = { version: 3, numero_mp: ' MP-0027/2026.A ' };
  await conServidorSintetico({
    async registrarNumero(args) {
      operaciones += 1;
      assert.equal(args.pacienteId, 41);
      assert.equal(args.embarazoId, 92);
      assert.equal(args.req.usuario.id, 7);
      assert.deepEqual(args.body, { ...body, numero_mp: 'MP-0027/2026.A' });
      throw new HttpError(409, 'Se actualizó el seguimiento', { code: 'SEGUIMIENTO_MP_CONFLICTO' });
    },
  }, async peticion => {
    const ruta = `${rutaEmbarazo}/numero`;
    assert.equal((await peticion(ruta, { method: 'PUT', body })).status, 403);
    assert.equal((await peticion(ruta, { method: 'PUT', body, permisos, csrf: false })).status, 403);
    assert.equal((await peticion(ruta.replace('/92/', '/092/'), { method: 'PUT', body, permisos })).status, 400);
    assert.equal((await peticion(`${rutaEmbarazo}/historial`, { permisos })).status, 403);
    assert.equal((await peticion(ruta, { method: 'PUT', body, permisos })).status, 409);
  });
  assert.equal(operaciones, 1);
});

test('HTTP MP recibe la sesión para decidir qué datos se pueden leer del expediente', async () => {
  let consultas = 0;
  await conServidorSintetico({
    async listarPorPaciente({ pacienteId, req }) {
      consultas += 1;
      assert.equal(pacienteId, 41);
      assert.deepEqual(req.usuario.permisos, acceso);
      return [{ embarazo_id: 92, tiene_numero: true }];
    },
  }, async peticion => {
    assert.equal((await peticion('/pacientes/41?numero_mp=MP-0027')).status, 400);
    const response = await peticion('/pacientes/41');
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), [{ embarazo_id: 92, tiene_numero: true }]);
  });
  assert.equal(consultas, 1);
});

test('una verificación integrada puede guardarse sin modificar otros campos del expediente', async (t) => {
  const pacientes = require('../src/repositories/pacientesRepository');
  const seguimiento = require('../src/services/seguimientoMpService');
  const { actualizarPaciente } = require('../src/services/pacientesService');
  const paciente = { id: 41, version: 3 };
  const datos = { version: 0, accion: 'dejar_pendiente' };
  const req = { usuario: { id: 7, permisos: ['pacientes.editar'] } };
  const db = { transaccion: 'sintetica' };
  t.mock.method(pacientes, 'enTransaccion', callback => callback(db));
  t.mock.method(pacientes, 'obtenerPacienteParaActualizar', async (id, client) => {
    assert.equal(id, paciente.id);
    assert.equal(client, db);
    return paciente;
  });
  t.mock.method(pacientes, 'obtenerEmbarazoActivoId', async (id, client) => {
    assert.equal(id, paciente.id);
    assert.equal(client, db);
    return 92;
  });
  const registrar = t.mock.method(seguimiento, 'registrarDesdeExpediente', async args => {
    assert.deepEqual(args, { paciente, embarazoId: 92, datos, req, db });
  });
  const actualizar = t.mock.method(pacientes, 'actualizarPaciente', async () => {
    assert.fail('No se debe modificar la fila del expediente');
  });
  assert.deepEqual(await actualizarPaciente({ id: 41, body: { version: 3, seguimiento_mp: datos }, req }), {
    message: 'Paciente actualizado', version: 3,
  });
  assert.equal(registrar.mock.callCount(), 1);
  assert.equal(actualizar.mock.callCount(), 0);
});

test('las ediciones legadas conservan la fecha exacta existente y un cambio de fecha exige declarar el origen', async (t) => {
  const pacientes = require('../src/repositories/pacientesRepository');
  const auditoria = require('../src/repositories/auditRepository');
  const { actualizarPaciente } = require('../src/services/pacientesService');
  const db = { transaccion: 'sintetica' };
  const paciente = {
    id: 41, version: 3, fecha_nacimiento: '2000-01-01', edad_manual: 26, procedencia_fecha_nacimiento: 'exacta_declarada',
  };
  const req = { usuario: { id: 7, permisos: ['pacientes.editar'] } };
  const cambios = [];
  t.mock.method(pacientes, 'enTransaccion', callback => callback(db));
  t.mock.method(pacientes, 'obtenerPacienteParaActualizar', async () => paciente);
  t.mock.method(auditoria, 'insertarEvento', async (_evento, client) => assert.equal(client, db));
  t.mock.method(pacientes, 'actualizarPaciente', async (_id, datos, _campos, _actor, client) => {
    assert.equal(client, db);
    cambios.push(datos);
    return { paciente: { ...paciente, ...datos, version: 4 }, rowCount: 1 };
  });

  const guardar = body => actualizarPaciente({ id: 41, body: { version: 3, ...body }, req });
  await guardar({ edad_manual: 27 });
  await guardar({ fecha_nacimiento: '2000-01-02' });
  await guardar({ procedencia_fecha_nacimiento: 'estimada', edad_manual: 14 });

  assert.deepEqual(cambios[0], { edad_manual: 27 });
  assert.deepEqual(cambios[1], { fecha_nacimiento: '2000-01-02', procedencia_fecha_nacimiento: 'desconocida' });
  assert.equal(cambios[2].procedencia_fecha_nacimiento, 'estimada');
  assert.match(cambios[2].fecha_nacimiento, /^\d{4}-\d{2}-\d{2}$/);
  assert.notEqual(cambios[2].fecha_nacimiento, paciente.fecha_nacimiento);
});
