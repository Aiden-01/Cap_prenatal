const { createHash, randomUUID } = require('node:crypto');
const pacientes = require('../repositories/pacientesRepository');
const despachos = require('../repositories/seguimientoMpDespachosRepository');
const { leerConfiguracionCorreoMp } = require('../config/seguimientoMpEmail');
const { crearCorreoSeguimientoMp } = require('./seguimientoMpEmailTemplate');
const { HttpError } = require('../utils/httpError');

const POLITICA = Object.freeze({ maxIntentos: 5, ventanaHoras: 23, reservaSegundos: 120 });
const ESPERA_MINUTOS = [1, 2, 4, 8];
const ESTADOS_RESULTADO = new Set(['aceptada', 'temporal', 'definitiva', 'incierta']);
const SIN_DESPACHO = Object.freeze({ despacho: null });

function conflicto() {
  return new HttpError(409, 'Resultado de despacho desactualizado.', { code: 'MP_DESPACHO_CONFLICTO' });
}

function clasificarFallo(despacho, estado) {
  const incierta = despacho.entrega_incierta || estado === 'incierta';
  if (!despacho.elegible && !incierta) {
    return { estado: 'cancelada', motivo: 'seguimiento_rectificado', incierta };
  }
  if (estado === 'definitiva' || !despacho.elegible || despacho.ventana_agotada
      || despacho.intentos >= POLITICA.maxIntentos) {
    let motivo = 'ventana_reintentos_agotada';
    if (incierta) motivo = 'conciliacion_requerida';
    else if (estado === 'definitiva') motivo = 'fallo_definitivo';
    else if (despacho.intentos >= POLITICA.maxIntentos) motivo = 'reintentos_agotados';
    return { estado: 'fallida', motivo, incierta };
  }
  return {
    estado: 'pendiente',
    motivo: incierta ? 'acuse_no_confirmado' : 'fallo_temporal',
    incierta,
    esperaMinutos: ESPERA_MINUTOS[despacho.intentos - 1],
  };
}

function createSeguimientoMpDespachosService({
  repo = despachos,
  enTransaccion = pacientes.enTransaccion,
  leerConfiguracion = leerConfiguracionCorreoMp,
  crearCorreo = crearCorreoSeguimientoMp,
} = {}) {
  async function reclamarDespachoMp() {
    const { destinatario, origen, motivoOperativo } = leerConfiguracion();
    return enTransaccion(async (db) => {
      await repo.regularizarDespachos(POLITICA, db);
      if (!destinatario || !origen) {
        await repo.marcarConfiguracionPendiente(motivoOperativo || 'correo_mp_sin_configurar', db);
        return SIN_DESPACHO;
      }

      const despacho = await repo.bloquearDespachoReclamable(POLITICA, db);
      if (!despacho) return SIN_DESPACHO;

      const email = crearCorreo({ destinatario, origen, referencia: despacho.referencia_correo });
      const huella = createHash('sha256').update(JSON.stringify(email)).digest('hex');
      const incierta = despacho.entrega_incierta || despacho.reserva_hasta !== null;
      if (despacho.huella_solicitud && despacho.huella_solicitud !== huella) {
        await repo.guardarResultado({
          seguimientoId: despacho.seguimiento_id,
          estado: 'fallida',
          motivo: incierta ? 'conciliacion_requerida' : 'configuracion_envio_cambio',
          incierta,
        }, db);
        return SIN_DESPACHO;
      }

      const token = randomUUID();
      const reserva = await repo.reservarDespacho({
        seguimientoId: despacho.seguimiento_id, token, huella, reservaSegundos: POLITICA.reservaSegundos, incierta,
      }, db);
      return {
        despacho: {
          claveIdempotencia: despacho.clave_idempotencia,
          claveProveedor: `seguimiento-mp/${despacho.referencia_correo}`,
          token,
          reservaHasta: new Date(reserva.reserva_hasta).toISOString(),
          email,
        },
      };
    });
  }

  async function registrarResultadoDespachoMp({ claveIdempotencia, token, estado, idProveedor }) {
    if (!ESTADOS_RESULTADO.has(estado)
      || (estado === 'aceptada' ? !/^[A-Za-z0-9_-]{1,160}$/.test(idProveedor ?? '') : idProveedor != null)) {
      throw new HttpError(400, 'Resultado de despacho inválido.', { code: 'MP_DESPACHO_RESULTADO_INVALIDO' });
    }
    return enTransaccion(async (db) => {
      const despacho = await repo.bloquearDespachoPorClave({ claveIdempotencia, ...POLITICA }, db);
      if (!despacho?.ultimo_token_intento || despacho.ultimo_token_intento !== token) throw conflicto();

      if (despacho.estado === 'enviada') {
        if (estado !== 'aceptada' || despacho.id_proveedor !== idProveedor) throw conflicto();
        return { estado: 'enviada', aplicado: false };
      }
      // El último intento aún puede acreditar aceptación después de vencer su reserva.
      // Los fallos duplicados de ese intento nunca cambian el estado ni el próximo intento.
      if (estado !== 'aceptada' && despacho.token_intento !== token) {
        return { estado: despacho.estado, aplicado: false };
      }

      const resultado = estado === 'aceptada'
        ? { estado: 'enviada', motivo: null, incierta: false, idProveedor }
        : clasificarFallo(despacho, estado);
      await repo.guardarResultado({ seguimientoId: despacho.seguimiento_id, ...resultado }, db);
      return { estado: resultado.estado, aplicado: true };
    });
  }

  return { reclamarDespachoMp, registrarResultadoDespachoMp };
}

module.exports = {
  ...createSeguimientoMpDespachosService(),
  createSeguimientoMpDespachosService,
};
