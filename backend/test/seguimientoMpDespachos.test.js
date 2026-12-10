const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const test = require('node:test');
const { createSeguimientoMpDespachosService } = require('../src/services/seguimientoMpDespachosService');

const REFERENCIA = '47fa8356-5ed3-40d9-b72b-57934d8a8ad0';
const TOKEN = '147f7ab8-1180-41c6-a7b9-a083c7e40869';
const CLAVE = 'seguimiento-mp/71';
const RESPUESTA_ACEPTADA = { claveIdempotencia: CLAVE, token: TOKEN, estado: 'aceptada', idProveedor: 'resend-sintetico' };

function plantillaSintetica({ destinatario, origen, referencia }) {
  return {
    from: 'sistema@example.invalid',
    to: [destinatario],
    subject: 'Alerta sintética',
    text: `${origen}/seguimiento-mp/expediente#${referencia}`,
  };
}

function fixture({ config = {}, caso = {}, actual = {} } = {}) {
  const configuracion = { destinatario: 'buzon@example.invalid', origen: 'https://cap.example.invalid', ...config };
  const email = plantillaSintetica({ ...configuracion, referencia: REFERENCIA });
  const huella = createHash('sha256').update(JSON.stringify(email)).digest('hex');
  const despachable = {
    seguimiento_id: '71', clave_idempotencia: CLAVE, referencia_correo: REFERENCIA,
    huella_solicitud: null, reserva_hasta: null, entrega_incierta: false, ...caso,
  };
  const bloqueado = {
    seguimiento_id: '71', estado: 'pendiente', token_intento: TOKEN, ultimo_token_intento: TOKEN,
    entrega_incierta: false, id_proveedor: null, elegible: true, ventana_agotada: false, intentos: 1, ...actual,
  };
  const cambios = [];
  const reservas = [];
  const motivosConfiguracion = [];
  const repo = {
    regularizarDespachos: async () => {},
    marcarConfiguracionPendiente: async (motivo) => { motivosConfiguracion.push(motivo); },
    bloquearDespachoReclamable: async () => despachable,
    reservarDespacho: async (reserva) => {
      reservas.push(reserva);
      return { reserva_hasta: new Date('2026-12-10T15:02:00Z') };
    },
    bloquearDespachoPorClave: async () => bloqueado,
    guardarResultado: async (cambio) => { cambios.push(cambio); },
  };
  const service = createSeguimientoMpDespachosService({
    repo, enTransaccion: async (callback) => callback({}),
    leerConfiguracion: () => configuracion, crearCorreo: plantillaSintetica,
  });
  return { service, cambios, reservas, huella, motivosConfiguracion };
}

test('el reclamo devuelve una reserva y conserva una clave de proveedor opaca, sin persistir el correo', async () => {
  const { service, reservas, huella } = fixture();
  const { despacho } = await service.reclamarDespachoMp();
  assert.equal(despacho.claveIdempotencia, CLAVE);
  assert.equal(despacho.claveProveedor, `seguimiento-mp/${REFERENCIA}`);
  assert.equal(despacho.reservaHasta, '2026-12-10T15:02:00.000Z');
  assert.deepEqual(reservas, [{ seguimientoId: '71', token: despacho.token, huella, reservaSegundos: 120, incierta: false }]);
});

test('sin configuración el despacho queda pendiente y no hay reclamo', async () => {
  const { service, reservas, cambios, motivosConfiguracion } = fixture({
    config: { destinatario: null, motivoOperativo: 'destinatario_sin_configurar' },
  });
  assert.deepEqual(await service.reclamarDespachoMp(), { despacho: null });
  assert.deepEqual(motivosConfiguracion, ['destinatario_sin_configurar']);
  assert.deepEqual(reservas, []);
  assert.deepEqual(cambios, []);
});

test('una respuesta tardía del último intento puede acreditar aceptación sin declarar entrega al buzón', async () => {
  const { service, cambios } = fixture({
    actual: { token_intento: null, estado: 'fallida', entrega_incierta: true, ventana_agotada: true },
  });
  assert.deepEqual(await service.registrarResultadoDespachoMp(RESPUESTA_ACEPTADA), { estado: 'enviada', aplicado: true });
  assert.deepEqual(cambios, [{ seguimientoId: '71', estado: 'enviada', motivo: null, incierta: false, idProveedor: 'resend-sintetico' }]);
});

test('un acuse aceptado repetido conserva el estado y un intento reemplazado no puede confirmarse', async () => {
  const repetido = fixture({ actual: { estado: 'enviada', id_proveedor: 'resend-sintetico', token_intento: null } });
  assert.deepEqual(await repetido.service.registrarResultadoDespachoMp(RESPUESTA_ACEPTADA), { estado: 'enviada', aplicado: false });
  assert.deepEqual(repetido.cambios, []);
  const obsoleto = fixture({ actual: { ultimo_token_intento: REFERENCIA } });
  await assert.rejects(obsoleto.service.registrarResultadoDespachoMp(RESPUESTA_ACEPTADA), { code: 'MP_DESPACHO_CONFLICTO' });
  assert.deepEqual(obsoleto.cambios, []);
});

test('un fallo temporal reprograma con backoff y un rechazo definitivo suspende intentos', async () => {
  const temporal = fixture({ actual: { intentos: 3 } });
  assert.deepEqual(await temporal.service.registrarResultadoDespachoMp({
    claveIdempotencia: CLAVE, token: TOKEN, estado: 'temporal',
  }), { estado: 'pendiente', aplicado: true });
  assert.equal(temporal.cambios[0].esperaMinutos, 4);
  const definitivo = fixture();
  await definitivo.service.registrarResultadoDespachoMp({ claveIdempotencia: CLAVE, token: TOKEN, estado: 'definitiva' });
  assert.deepEqual(definitivo.cambios, [{ seguimientoId: '71', estado: 'fallida', motivo: 'fallo_definitivo', incierta: false }]);
});

test('el fallo al agotar la ventana o los intentos mantiene la incertidumbre para conciliación', async () => {
  const fallo = { claveIdempotencia: CLAVE, token: TOKEN, estado: 'incierta' };
  for (const actual of [{ intentos: 5 }, { ventana_agotada: true }]) {
    const { service, cambios } = fixture({ actual });
    assert.deepEqual(await service.registrarResultadoDespachoMp(fallo), { estado: 'fallida', aplicado: true });
    assert.deepEqual(cambios, [{ seguimientoId: '71', estado: 'fallida', motivo: 'conciliacion_requerida', incierta: true }]);
  }
});

test('tras perder el acuse se reclama con el mismo cuerpo y clave, sin tolerar que cambie la configuración', async () => {
  const { huella } = fixture();
  const caso = { huella_solicitud: huella, reserva_hasta: new Date('2026-12-10T14:55:00Z') };
  const recuperado = fixture({ caso });
  const { despacho } = await recuperado.service.reclamarDespachoMp();
  assert.equal(despacho.claveProveedor, `seguimiento-mp/${REFERENCIA}`);
  assert.equal(recuperado.reservas[0].huella, huella);
  assert.equal(recuperado.reservas[0].incierta, true);

  const cambiado = fixture({ caso, config: { destinatario: 'otro-buzon@example.invalid' } });
  assert.deepEqual(await cambiado.service.reclamarDespachoMp(), { despacho: null });
  assert.deepEqual(cambiado.reservas, []);
  assert.deepEqual(cambiado.cambios, [{ seguimientoId: '71', estado: 'fallida', motivo: 'conciliacion_requerida', incierta: true }]);
});
