const pacientes = require('../repositories/pacientesRepository');
const seguimiento = require('../repositories/seguimientoMpRepository');
const { evaluarEdadInstitucional } = require('../domain/seguimientoMpAge');
const { leerConfiguracionCorreoMp } = require('../config/seguimientoMpEmail');
const { registrarEvento } = require('./auditService');
const { HttpError } = require('../utils/httpError');

function exigirPermisos(req, ...codigos) {
  if (!req.usuario?.id || !codigos.every((codigo) => req.usuario.permisos?.includes(codigo))) {
    throw new HttpError(403, 'Permiso requerido', { code: 'PERMISO_REQUERIDO' });
  }
}

function exigirVersion(actual, esperada) {
  if (actual !== esperada) {
    throw new HttpError(409, 'Recargue el expediente y revise los datos antes de continuar.', {
      code: 'SEGUIMIENTO_MP_CONFLICTO',
    });
  }
}

function noEncontrado() {
  return new HttpError(404, 'No se encontró el recurso solicitado.');
}

function estadoNoValido() {
  return new HttpError(409, 'La acción no corresponde al estado actual del seguimiento.', {
    code: 'SEGUIMIENTO_MP_ESTADO',
  });
}

function resumen(caso) {
  return {
    id: caso.id,
    embarazo_id: caso.embarazo_id,
    fecha_captacion: caso.fecha_captacion,
    estado_verificacion: caso.estado_verificacion,
    aplicabilidad: caso.aplicabilidad,
    via: caso.via,
    tiene_numero: caso.numero_mp != null,
    numero_pendiente: !caso.invalidado_en && caso.estado_verificacion === 'confirmada'
      && caso.aplicabilidad === 'aplica' && caso.numero_mp == null,
    invalidado_en: caso.invalidado_en,
    version: caso.version,
  };
}

async function guardarCambio({ caso, embarazoId, cambios, accion, motivo, req, db }) {
  const actor = req.usuario.id;
  if (caso && Object.keys(cambios).length === 0) return caso;

  const guardado = caso
    ? await seguimiento.actualizarSeguimiento(caso, cambios, db)
    : await seguimiento.crearSeguimiento({ embarazoId, actor, cambios }, db);
  if (!guardado) throw estadoNoValido();

  const campos = Object.keys(cambios);
  await seguimiento.registrarHistorial(guardado, actor, accion, {
    motivo: motivo ?? null,
    anteriores: caso ? Object.fromEntries(campos.map((campo) => [campo, caso[campo]])) : null,
    nuevos: Object.fromEntries(campos.map((campo) => [campo, guardado[campo]])),
  }, db);
  await registrarEvento({ usuario: { id: actor } }, {
    accion: caso ? 'actualizar' : 'crear',
    modulo: 'seguimiento_mp',
    tabla: 'seguimientos_mp',
    idEntidad: guardado.id,
  }, { db, obligatorio: true });
  return guardado;
}

async function obtenerCasoBloqueado(pacienteId, embarazoId, db) {
  if (!await seguimiento.bloquearEmbarazo(pacienteId, embarazoId, db)) throw noEncontrado();
  return seguimiento.bloquearSeguimiento(embarazoId, db);
}

function exigirVerificacionPermitida(datos, req, desdeExpediente) {
  if (!desdeExpediente || datos.accion !== 'dejar_pendiente' || datos.via) {
    exigirPermisos(req, 'pacientes.ver', 'seguimiento_mp.ver');
  }
  if (datos.via === 'revision_clinica') exigirPermisos(req, 'seguimiento_mp.revisar_clinicamente');
  if (datos.accion === 'confirmar' || (!desdeExpediente && !datos.via)) {
    exigirPermisos(req, 'seguimiento_mp.confirmar');
  }
  if (datos.numero_mp != null) exigirPermisos(req, 'seguimiento_mp.registrar_numero');
}

function evaluarEnCaptacion(paciente, fechaCaptacion) {
  return evaluarEdadInstitucional({
    fechaNacimiento: paciente.fecha_nacimiento,
    procedencia: paciente.procedencia_fecha_nacimiento,
    fechaReferencia: fechaCaptacion,
  });
}

async function aplicarVerificacion({ paciente, embarazoId, datos, req, db, desdeExpediente = false }) {
  const caso = await obtenerCasoBloqueado(paciente.id, embarazoId, db);
  const aplazamientoClinico = desdeExpediente && datos.accion === 'dejar_pendiente' && !datos.via
    && !req.usuario.permisos?.includes('seguimiento_mp.ver');
  if (caso && aplazamientoClinico) return caso;
  exigirVersion(caso?.version ?? 0, datos.version);
  if (caso?.invalidado_en) throw estadoNoValido();
  if (caso?.fecha_captacion && datos.fecha_captacion && caso.fecha_captacion !== datos.fecha_captacion) {
    throw new HttpError(409, 'La fecha de captación requiere una rectificación autorizada.', {
      code: 'SEGUIMIENTO_MP_CAPTACION_CONFLICTO',
    });
  }

  const actor = req.usuario.id;
  const fecha = new Date().toISOString();
  const captacion = caso?.fecha_captacion ?? datos.fecha_captacion ?? null;
  const cambios = {};
  if (captacion && !caso?.fecha_captacion) {
    Object.assign(cambios, {
      fecha_captacion: captacion,
      captacion_documentada_en: fecha,
      captacion_documentada_por: actor,
    });
  }

  if (datos.accion === 'dejar_pendiente') {
    if (caso?.estado_verificacion === 'confirmada') throw estadoNoValido();
    if (datos.via === 'revision_clinica' && caso?.via !== datos.via) cambios.via = datos.via;
    // Las correcciones de la fecha de nacimiento se guardan en el expediente. Una
    // captación puede documentarse aun cuando los datos de edad se deban revisar.
    if (captacion) evaluarEdadInstitucional({ fechaReferencia: captacion });
    return guardarCambio({ caso, embarazoId, cambios, accion: 'dejar_pendiente', req, db });
  }

  if (caso?.aplicabilidad === 'aplica' || caso?.aplicabilidad === 'no_aplica') throw estadoNoValido();
  if (caso?.estado_verificacion === 'confirmada' && datos.via !== 'revision_clinica') {
    throw estadoNoValido();
  }
  if (!captacion || datos.renap_confirmado !== true) {
    throw new HttpError(400, 'Se requiere la fecha de captación documentada y la verificación con RENAP.', {
      code: 'SEGUIMIENTO_MP_EVIDENCIA_REQUERIDA',
    });
  }
  const evaluacion = evaluarEnCaptacion(paciente, captacion);
  if (evaluacion.resultado === 'requiere_verificacion') {
    throw new HttpError(400, 'Registre la fecha de nacimiento exacta antes de confirmar.', {
      code: 'SEGUIMIENTO_MP_FECHA_EXACTA_REQUERIDA',
    });
  }

  const revisionClinica = datos.via === 'revision_clinica';
  const alertaInmediata = evaluacion.resultado === 'bajo_umbral';
  let aplicabilidad = 'por_determinar';
  let via = null;
  if (revisionClinica) {
    aplicabilidad = datos.aplicabilidad;
    via = 'revision_clinica';
  } else if (alertaInmediata) {
    aplicabilidad = 'aplica';
    via = 'umbral_edad';
  }
  Object.assign(cambios, {
    estado_verificacion: 'confirmada',
    confirmado_en: fecha,
    confirmado_por: actor,
    metodo_verificacion: 'renap',
    edad_anios: evaluacion.edad.anios,
    edad_meses: evaluacion.edad.meses,
    edad_dias: evaluacion.edad.dias,
    aplicabilidad,
    via,
    resuelto_en: via ? fecha : null,
    resuelto_por: via ? actor : null,
  });
  if (datos.numero_mp != null) {
    if (aplicabilidad !== 'aplica' || caso?.numero_mp != null) throw estadoNoValido();
    Object.assign(cambios, {
      numero_mp: datos.numero_mp,
      numero_registrado_en: fecha,
      numero_registrado_por: actor,
    });
  }

  const guardado = await guardarCambio({ caso, embarazoId, cambios, accion: 'confirmar', req, db });
  if (aplicabilidad === 'aplica') {
    await seguimiento.prepararDespacho(guardado.id, leerConfiguracionCorreoMp().motivoOperativo, db);
  }
  return guardado;
}

async function registrarDesdeExpediente({ paciente, embarazoId, datos, req, db }) {
  if (!datos) return;
  if (!embarazoId) throw noEncontrado();
  exigirVerificacionPermitida(datos, req, true);
  await aplicarVerificacion({ paciente, embarazoId, datos, req, db, desdeExpediente: true });
}

async function registrarVerificacion({ pacienteId, embarazoId, body, req }) {
  exigirVerificacionPermitida(body, req, false);
  return pacientes.enTransaccion(async (db) => {
    const paciente = await pacientes.obtenerPacienteParaActualizar(pacienteId, db);
    if (!paciente) throw noEncontrado();
    exigirVersion(paciente.version, body.version_paciente);
    return resumen(await aplicarVerificacion({ paciente, embarazoId, datos: body, req, db }));
  });
}

async function modificarCaso({ pacienteId, embarazoId, version, modificar }) {
  return pacientes.enTransaccion(async (db) => {
    if (!await pacientes.obtenerPacienteParaActualizar(pacienteId, db)) throw noEncontrado();
    const caso = await obtenerCasoBloqueado(pacienteId, embarazoId, db);
    if (!caso) throw noEncontrado();
    exigirVersion(caso.version, version);
    return modificar(caso, db);
  });
}

async function registrarNumero({ pacienteId, embarazoId, body, req }) {
  exigirPermisos(req, 'pacientes.ver', 'seguimiento_mp.ver', 'seguimiento_mp.registrar_numero');
  return modificarCaso({ pacienteId, embarazoId, version: body.version, modificar: async (caso, db) => {
    if (caso.invalidado_en || caso.estado_verificacion !== 'confirmada' || caso.aplicabilidad !== 'aplica') {
      throw estadoNoValido();
    }
    if (caso.numero_mp === body.numero_mp) return resumen(caso);
    if (caso.numero_mp != null) {
      exigirPermisos(req, 'seguimiento_mp.corregir');
      if (!body.motivo) throw new HttpError(400, 'Se requiere un motivo para modificar el número.');
    }
    const cambios = {
      numero_mp: body.numero_mp,
      numero_registrado_en: new Date().toISOString(),
      numero_registrado_por: req.usuario.id,
    };
    const accion = caso.numero_mp == null ? 'registrar_numero' : 'corregir_numero';
    return resumen(await guardarCambio({ caso, cambios, accion, motivo: body.motivo, req, db }));
  } });
}

async function rectificar({ pacienteId, embarazoId, body, req }) {
  exigirPermisos(req, 'pacientes.ver', 'seguimiento_mp.ver', 'seguimiento_mp.corregir');
  return modificarCaso({ pacienteId, embarazoId, version: body.version, modificar: async (caso, db) => {
    const fecha = new Date().toISOString();
    const actor = req.usuario.id;
    let cambios;
    if (body.accion === 'invalidar') {
      if (caso.invalidado_en) throw estadoNoValido();
      cambios = { invalidado_en: fecha, invalidado_por: actor };
    } else {
      cambios = {
        invalidado_en: null, invalidado_por: null,
        estado_verificacion: 'pendiente', confirmado_en: null, confirmado_por: null, metodo_verificacion: null,
        edad_anios: null, edad_meses: null, edad_dias: null,
        aplicabilidad: 'por_determinar', via: null, resuelto_en: null, resuelto_por: null,
      };
      if (body.accion === 'rectificar_captacion') {
        evaluarEdadInstitucional({ fechaReferencia: body.fecha_captacion });
        Object.assign(cambios, {
          fecha_captacion: body.fecha_captacion,
          captacion_documentada_en: fecha,
          captacion_documentada_por: actor,
        });
      }
    }
    const guardado = await guardarCambio({ caso, cambios, accion: body.accion, motivo: body.motivo, req, db });
    if (await seguimiento.cancelarDespachoNoIniciado(caso.id, db)) {
      await seguimiento.registrarHistorial(guardado, actor, 'cancelar_despacho', {}, db);
    }
    return resumen(guardado);
  } });
}

async function listarPorPaciente({ pacienteId, req }) {
  const permisos = req.usuario.permisos;
  return seguimiento.listarPorPaciente({
    pacienteId,
    incluirNumero: permisos.includes('seguimiento_mp.registrar_numero')
      || permisos.includes('seguimiento_mp.ver_historial'),
  });
}

async function resolverReferenciaCorreo({ referencia, req }) {
  exigirPermisos(req, 'pacientes.ver', 'seguimiento_mp.ver');
  const expediente = await seguimiento.resolverReferenciaCorreo(referencia);
  if (!expediente) throw noEncontrado();
  return expediente;
}

module.exports = {
  registrarDesdeExpediente,
  registrarVerificacion,
  registrarNumero,
  rectificar,
  listarPendientes: seguimiento.listarPendientes,
  listarPorPaciente,
  listarHistorial: seguimiento.listarHistorial,
  resolverReferenciaCorreo,
};
