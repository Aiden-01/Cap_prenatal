const assert = require('node:assert/strict');
const test = require('node:test');
const pacientesRepository = require('../src/repositories/pacientesRepository');
const seguimientoRepository = require('../src/repositories/seguimientoMpRepository');
const auditRepository = require('../src/repositories/auditRepository');
const service = require('../src/services/seguimientoMpService');

const PACIENTE_ID = 71;
const EMBARAZO_ID = 32;
const ACTOR_ID = 18;
const CASO_ID = '504';
const FECHA_CAPTACION = '2024-12-10';
const NUMERO = 'MP-0027/2024.A';
const VER = ['pacientes.ver', 'seguimiento_mp.ver'];
const VERIFICAR = [...VER, 'seguimiento_mp.confirmar'];
const REGISTRAR = [...VER, 'seguimiento_mp.registrar_numero'];

function solicitud(permisos) {
  return { usuario: { id: ACTOR_ID, permisos } };
}

function armarRepositorios(t, { paciente = {}, casoInicial = null } = {}) {
  const db = {};
  const pacienteBloqueada = {
    id: PACIENTE_ID,
    version: 3,
    fecha_nacimiento: '2010-03-11',
    procedencia_fecha_nacimiento: 'exacta_declarada',
    ...paciente,
  };
  let caso = casoInicial && {
    id: CASO_ID,
    embarazo_id: EMBARAZO_ID,
    numero_mp: null,
    invalidado_en: null,
    ...casoInicial,
  };
  t.mock.method(pacientesRepository, 'enTransaccion', async (operacion) => operacion(db));
  t.mock.method(pacientesRepository, 'obtenerPacienteParaActualizar', async (pacienteId, cliente) => {
    assert.equal(cliente, db);
    return pacienteId === PACIENTE_ID ? pacienteBloqueada : null;
  });
  const bloquearEmbarazo = t.mock.method(seguimientoRepository, 'bloquearEmbarazo', async (pacienteId, embarazoId, cliente) => {
    assert.equal(cliente, db);
    return pacienteId === PACIENTE_ID && embarazoId === EMBARAZO_ID;
  });
  const bloquearSeguimiento = t.mock.method(seguimientoRepository, 'bloquearSeguimiento', async (embarazoId, cliente) => {
    assert.equal(embarazoId, EMBARAZO_ID);
    assert.equal(cliente, db);
    return caso;
  });
  const crear = t.mock.method(seguimientoRepository, 'crearSeguimiento', async ({ embarazoId, actor, cambios }, cliente) => {
    assert.equal(embarazoId, EMBARAZO_ID);
    assert.equal(actor, ACTOR_ID);
    assert.equal(cliente, db);
    assert.equal(caso, null);
    caso = {
      id: CASO_ID,
      embarazo_id: embarazoId,
      estado_verificacion: 'pendiente',
      aplicabilidad: 'por_determinar',
      fecha_captacion: null,
      numero_mp: null,
      invalidado_en: null,
      version: 1,
      ...cambios,
    };
    return caso;
  });
  const actualizar = t.mock.method(seguimientoRepository, 'actualizarSeguimiento', async (actual, cambios, cliente) => {
    assert.equal(cliente, db);
    assert.equal(actual, caso);
    caso = { ...caso, ...cambios, version: caso.version + 1 };
    return caso;
  });
  const historial = t.mock.method(seguimientoRepository, 'registrarHistorial', async (_caso, actor, _accion, _cambios, cliente) => {
    assert.equal(actor, ACTOR_ID);
    assert.equal(cliente, db);
  });
  const auditoria = t.mock.method(auditRepository, 'insertarEvento', async (_evento, cliente) => {
    assert.equal(cliente, db);
  });
  const prepararDespacho = t.mock.method(seguimientoRepository, 'prepararDespacho', async (casoId, _motivo, cliente) => {
    assert.equal(casoId, CASO_ID);
    assert.equal(cliente, db);
  });
  const cancelarDespacho = t.mock.method(seguimientoRepository, 'cancelarDespachoNoIniciado', async (casoId, cliente) => {
    assert.equal(casoId, CASO_ID);
    assert.equal(cliente, db);
    return true;
  });
  return {
    db, pacienteBloqueada, bloquearEmbarazo, bloquearSeguimiento,
    crear, actualizar, historial, auditoria, prepararDespacho, cancelarDespacho,
  };
}

function verificar(body = {}, permisos = VERIFICAR, ids = {}) {
  return service.registrarVerificacion({
    pacienteId: PACIENTE_ID,
    embarazoId: EMBARAZO_ID,
    req: solicitud(permisos),
    ...ids,
    body: {
      version_paciente: 3,
      version: 0,
      fecha_captacion: FECHA_CAPTACION,
      accion: 'confirmar',
      renap_confirmado: true,
      ...body,
    },
  });
}

function registrarNumero(body, permisos = REGISTRAR) {
  return service.registrarNumero({
    pacienteId: PACIENTE_ID,
    embarazoId: EMBARAZO_ID,
    req: solicitud(permisos),
    body,
  });
}

test('confirma por RENAP bajo el umbral y prepara un despacho pendiente aun sin correo configurado', async (t) => {
  const correoPrevio = process.env.CAP_MP_RECIPIENT;
  delete process.env.CAP_MP_RECIPIENT;
  t.after(() => {
    if (correoPrevio === undefined) delete process.env.CAP_MP_RECIPIENT;
    else process.env.CAP_MP_RECIPIENT = correoPrevio;
  });
  const { crear, prepararDespacho, db, historial, auditoria } = armarRepositorios(t);

  const caso = await verificar();

  assert.equal(caso.estado_verificacion, 'confirmada');
  assert.equal(caso.aplicabilidad, 'aplica');
  assert.equal(caso.numero_pendiente, true);
  assert.equal(caso.via, 'umbral_edad');
  const [{ cambios }] = crear.mock.calls[0].arguments;
  assert.equal(cambios.fecha_captacion, FECHA_CAPTACION);
  assert.equal(cambios.captacion_documentada_por, ACTOR_ID);
  assert.equal(cambios.confirmado_por, ACTOR_ID);
  assert.equal(cambios.metodo_verificacion, 'renap');
  assert.deepEqual([cambios.edad_anios, cambios.edad_meses, cambios.edad_dias], [14, 8, 29]);
  assert.equal(historial.mock.calls[0].arguments[2], 'confirmar');
  const [evento] = auditoria.mock.calls[0].arguments;
  assert.equal(evento.modulo, 'seguimiento_mp');
  assert.equal(evento.usuarioId, ACTOR_ID);
  assert.equal(evento.datosAnteriores, null);
  assert.equal(evento.datosNuevos, null);
  assert.deepEqual(prepararDespacho.mock.calls[0].arguments, [CASO_ID, 'destinatario_sin_configurar', db]);

  await assert.rejects(verificar(), { status: 409, code: 'SEGUIMIENTO_MP_CONFLICTO' });
  assert.equal(crear.mock.callCount(), 1);
  assert.equal(prepararDespacho.mock.callCount(), 1);
});

test('alcanzar el umbral conserva el caso para una revisión clínica autorizada', async (t) => {
  const { prepararDespacho } = armarRepositorios(t, { paciente: { fecha_nacimiento: '2010-03-10' } });
  const caso = await verificar();
  assert.equal(caso.estado_verificacion, 'confirmada');
  assert.equal(caso.aplicabilidad, 'por_determinar');
  assert.equal(caso.numero_pendiente, false);
  assert.equal(prepararDespacho.mock.callCount(), 0);

  const revision = { version: caso.version, fecha_captacion: undefined, via: 'revision_clinica', aplicabilidad: 'aplica' };
  await assert.rejects(verificar(revision), { status: 403 });
  const revisado = await verificar(revision, [...VERIFICAR, 'seguimiento_mp.revisar_clinicamente']);
  assert.equal(revisado.via, 'revision_clinica');
  assert.equal(revisado.fecha_captacion, FECHA_CAPTACION);
  assert.equal(revisado.numero_pendiente, true);
  assert.equal(prepararDespacho.mock.callCount(), 1);
});

test('permite dejar por verificar desde el expediente sin fecha documentada ni permisos MP', async (t) => {
  const repos = armarRepositorios(t, { paciente: { procedencia_fecha_nacimiento: 'desconocida' } });
  await service.registrarDesdeExpediente({
    paciente: repos.pacienteBloqueada,
    embarazoId: EMBARAZO_ID,
    datos: { version: 0, accion: 'dejar_pendiente' },
    req: solicitud(['pacientes.editar']),
    db: repos.db,
  });
  assert.equal(repos.crear.mock.callCount(), 1);
  const [guardado, , accion] = repos.historial.mock.calls[0].arguments;
  assert.equal(accion, 'dejar_pendiente');
  assert.equal(guardado.estado_verificacion, 'pendiente');
  assert.equal(guardado.fecha_captacion, null);
  assert.equal(repos.prepararDespacho.mock.callCount(), 0);

  await assert.rejects(verificar({ version: guardado.version }), {
    status: 400,
    code: 'SEGUIMIENTO_MP_FECHA_EXACTA_REQUERIDA',
  });
  assert.equal(repos.actualizar.mock.callCount(), 0);
});

test('registra y corrige el número con permisos, versión e historial independientes del correo', async (t) => {
  const { actualizar, historial, prepararDespacho } = armarRepositorios(t, {
    casoInicial: { version: 2, estado_verificacion: 'confirmada', aplicabilidad: 'aplica' },
  });
  await assert.rejects(registrarNumero({ version: 2, numero_mp: NUMERO }, VER), { status: 403 });
  const resultado = await registrarNumero({ version: 2, numero_mp: NUMERO });
  assert.equal(resultado.version, 3);
  assert.equal(resultado.tiene_numero, true);
  assert.equal(resultado.numero_pendiente, false);
  assert.equal(Object.hasOwn(resultado, 'numero_mp'), false);

  const nuevoNumero = { version: 3, numero_mp: 'MP-0027/2024.B' };
  await assert.rejects(registrarNumero(nuevoNumero), { status: 403 });
  const CORREGIR = [...REGISTRAR, 'seguimiento_mp.corregir'];
  await assert.rejects(registrarNumero(nuevoNumero, CORREGIR), { status: 400 });
  const corregido = await registrarNumero({ ...nuevoNumero, motivo: 'error_captura' }, CORREGIR);
  assert.equal(corregido.version, 4);
  const [, , accion, cambios] = historial.mock.calls[1].arguments;
  assert.equal(accion, 'corregir_numero');
  assert.equal(cambios.motivo, 'error_captura');
  assert.equal(cambios.anteriores.numero_mp, NUMERO);
  assert.equal(cambios.nuevos.numero_mp, nuevoNumero.numero_mp);
  assert.equal(actualizar.mock.callCount(), 2);
  assert.equal(prepararDespacho.mock.callCount(), 0);
});

test('rechaza versiones desactualizadas y embarazos cruzados antes de escribir', async (t) => {
  const repos = armarRepositorios(t);
  await assert.rejects(verificar({ version_paciente: 2 }), { status: 409, code: 'SEGUIMIENTO_MP_CONFLICTO' });
  assert.equal(repos.bloquearEmbarazo.mock.callCount(), 0);
  await assert.rejects(verificar({}, VERIFICAR, { embarazoId: EMBARAZO_ID + 1 }), { status: 404 });
  assert.equal(repos.bloquearSeguimiento.mock.callCount(), 0);
  assert.equal(repos.crear.mock.callCount(), 0);
  assert.equal(repos.historial.mock.callCount(), 0);
  assert.equal(repos.prepararDespacho.mock.callCount(), 0);
});

test('invalida con auditoría y conserva el número histórico', async (t) => {
  const { actualizar, historial, cancelarDespacho } = armarRepositorios(t, {
    casoInicial: { version: 5, estado_verificacion: 'confirmada', aplicabilidad: 'aplica', numero_mp: NUMERO },
  });
  const resultado = await service.rectificar({
    pacienteId: PACIENTE_ID,
    embarazoId: EMBARAZO_ID,
    req: solicitud([...VER, 'seguimiento_mp.corregir']),
    body: { version: 5, accion: 'invalidar', motivo: 'registro_duplicado' },
  });
  const [, cambios] = actualizar.mock.calls[0].arguments;
  assert.equal(cambios.invalidado_por, ACTOR_ID);
  assert.equal(Object.hasOwn(cambios, 'numero_mp'), false);
  assert.equal(resultado.tiene_numero, true);
  assert.equal(resultado.numero_pendiente, false);
  assert.equal(historial.mock.calls[0].arguments[2], 'invalidar');
  assert.equal(cancelarDespacho.mock.callCount(), 1);
});
