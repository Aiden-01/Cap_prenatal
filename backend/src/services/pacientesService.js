const pacientesRepository = require('../repositories/pacientesRepository');
const comunidadesRepository = require('../repositories/comunidadesRepository');
const { registrarEventoPrivado: registrarAuditoria } = require('./auditService');
const { structurallyEqual } = require('./audit/auditDiffBuilder');
const { HttpError } = require('../utils/httpError');
const { filtrarCamposVih } = require('../utils/datosSensibles');
const { resolverEmbarazoParaLectura, requerirEmbarazoId, validarEmbarazoEditable } = require('../utils/embarazos');
const { esMunicipioElChal, normalizarMunicipio } = require('../domain/municipioRules');
const { applyAgeRiskFactors, calculateAgeOnDate, normalizeClinicalDate } = require('../domain/riskAgeRules');
const { validarEstablecimientoPaciente } = require('../domain/establecimientoCatalogs');
const { getGuatemalaDateInputValue } = require('../utils/guatemalaTime');
const seguimientoMpService = require('./seguimientoMpService');

const ESTADO_EMBARAZO_ACTIVO = 'activo';
const ESTADO_EMBARAZO_PUERPERIO = 'puerperio';
const ESTADO_EMBARAZO_CERRADO = 'cerrado';
const MENSAJE_EMBARAZO_ACTIVO_DUPLICADO = 'La paciente ya tiene un embarazo activo. Complete el seguimiento y cierre el embarazo actual antes de registrar uno nuevo.';
const MENSAJE_EMBARAZO_PUERPERIO_DUPLICADO = 'La paciente tiene un embarazo en puerperio. Complete y cierre el puerperio antes de registrar un embarazo nuevo.';
const RESULTADO_EXITOSO = 'exitoso';

const CONTEXTO_AUDITORIA = Object.freeze({
  pacienteCrear: Object.freeze({ categoria: 'clinica', entidad: 'paciente', evento: 'crear' }),
  pacienteActualizar: Object.freeze({ categoria: 'clinica', entidad: 'paciente', evento: 'actualizar' }),
  embarazoCrear: Object.freeze({ categoria: 'clinica', entidad: 'embarazo', evento: 'crear' }),
  embarazoActualizar: Object.freeze({ categoria: 'clinica', entidad: 'embarazo', evento: 'actualizar' }),
  embarazoEstado: Object.freeze({ categoria: 'clinica', entidad: 'embarazo', evento: 'cambiar_estado' }),
});

const emptyToNull = (value) => value === '' ? null : value;
const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const bool = (value) => value ?? false;
const num = (value, fallback = 0) => {
  if (value === '' || value === null || value === undefined) return fallback;
  return value;
};
const numOrNull = (value) => {
  if (value === '' || value === null || value === undefined) return null;
  const parsed = Number(value);
  return Number.isNaN(parsed) ? null : parsed;
};

function seleccionarCamposAuditoria(registro, campos) {
  if (!registro || typeof registro !== 'object') return {};
  return Object.fromEntries(
    campos
      .filter((campo) => hasOwn(registro, campo))
      .map((campo) => [campo, registro[campo]])
  );
}

function estadoCreacionPaciente(data) {
  return seleccionarCamposAuditoria(
    data,
    Object.keys(data).filter((campo) => campo !== 'registrado_por')
  );
}

function estadoAuditoriaEmbarazo(registro, campos = []) {
  const estado = seleccionarCamposAuditoria(registro, campos);
  if (hasOwn(registro || {}, 'estado')) estado.estado_embarazo = registro.estado;
  return estado;
}

const calcularEdadAnios = fechaNacimiento => calculateAgeOnDate(fechaNacimiento, getGuatemalaDateInputValue());

const fechaNacimientoDesdeEdad = (edad) => {
  if (edad === null || edad === undefined || edad === '') return null;
  const parsed = Number(edad);
  if (!Number.isInteger(parsed)) return null;
  const [anio, mes, dia] = getGuatemalaDateInputValue().split('-').map(Number);
  const anioEstimado = anio - parsed;
  const ultimoDia = new Date(Date.UTC(anioEstimado, mes, 0)).getUTCDate();
  const fecha = new Date(Date.UTC(anioEstimado, mes - 1, Math.min(dia, ultimoDia)));
  return fecha.toISOString().slice(0, 10);
};

function validarFechaNacimientoExacta(fechaNacimiento) {
  if (!fechaNacimiento || normalizeClinicalDate(fechaNacimiento) !== fechaNacimiento
    || fechaNacimiento > getGuatemalaDateInputValue()) {
    throw new HttpError(400, 'Se requiere una fecha de nacimiento exacta válida', {
      code: 'FECHA_NACIMIENTO_EXACTA_INVALIDA',
    });
  }
}

const calcularFppDesdeFur = (fur) => {
  const value = emptyToNull(fur);
  if (!value) return null;
  const match = String(value).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  const fecha = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (Number.isNaN(fecha.getTime())) return null;
  fecha.setUTCDate(fecha.getUTCDate() + 280);
  return fecha.toISOString().slice(0, 10);
};

const fppOrCalculated = (fur, fpp) => emptyToNull(fpp) || calcularFppDesdeFur(fur);
const normalizeCui = (value) => {
  const clean = emptyToNull(value);
  return clean ? String(clean).trim() : null;
};

function normalizeComunidadId(value) {
  if (value === '' || value === null || value === undefined) return null;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

async function normalizarComunidadPaciente(data, actual, db) {
  const anteriorId = actual?.comunidad_id ?? null;
  const idExplicito = hasOwn(data, 'comunidad_id') && data.comunidad_id !== undefined;
  const comunidadId = idExplicito ? normalizeComunidadId(data.comunidad_id) : anteriorId;
  if (idExplicito && data.comunidad_id !== null && !comunidadId) {
    throw new HttpError(400, 'El identificador de comunidad no es válido', { code: 'COMUNIDAD_INVALIDA' });
  }
  const municipio = hasOwn(data, 'municipio') ? data.municipio : actual?.municipio;
  const cambioMunicipio = normalizarMunicipio(municipio) !== normalizarMunicipio(actual?.municipio);

  if (!comunidadId) {
    if (idExplicito && anteriorId && !hasOwn(data, 'comunidad')) {
      const anterior = await comunidadesRepository.obtenerPorId(anteriorId, db);
      return { ...data, comunidad_id: null, comunidad: anterior?.nombre ?? null };
    }
    return data;
  }

  if ((comunidadId !== anteriorId || cambioMunicipio) && !esMunicipioElChal(municipio)) {
    throw new HttpError(400, 'Para registrar otro municipio, desvincule explícitamente la comunidad del catálogo de El Chal.', {
      code: 'COMUNIDAD_MUNICIPIO_INCOMPATIBLE',
    });
  }
  if (comunidadId !== anteriorId) {
    const comunidad = await comunidadesRepository.obtenerPorId(comunidadId, db);
    if (!comunidad || comunidad.activo !== true) {
      throw new HttpError(400, 'La comunidad seleccionada no existe o no está activa', {
        code: 'COMUNIDAD_INVALIDA',
      });
    }
  }
  // Conserva el vínculo previo, incluso si la comunidad se desactivó.
  return { ...data, comunidad_id: comunidadId, comunidad: null, territorio: null, sector: null };
}

function errorEmbarazoActivoDuplicado() {
  return new HttpError(409, MENSAJE_EMBARAZO_ACTIVO_DUPLICADO, {
    code: 'ACTIVE_PREGNANCY_EXISTS',
  });
}

function errorEmbarazoPuerperioDuplicado() {
  return new HttpError(409, MENSAJE_EMBARAZO_PUERPERIO_DUPLICADO, {
    code: 'PUERPERIUM_PREGNANCY_EXISTS',
  });
}

function esViolacionEmbarazoActivo(error) {
  return error?.code === '23505' && error?.constraint === 'ux_embarazo_activo_paciente';
}

async function validarPuedeActivarEmbarazo(pacienteId, embarazoIdExcluir = null, db = undefined) {
  const embarazoEnSeguimiento = await pacientesRepository.obtenerEmbarazoEnSeguimiento(
    pacienteId,
    embarazoIdExcluir,
    db
  );
  if (embarazoEnSeguimiento?.estado === ESTADO_EMBARAZO_PUERPERIO) {
    throw errorEmbarazoPuerperioDuplicado();
  }
  if (embarazoEnSeguimiento) throw errorEmbarazoActivoDuplicado();
}

function buildPacienteInsertData(d, usuarioId) {
  const fpp = fppOrCalculated(d.fur, d.fpp);
  const fechaIngresada = emptyToNull(d.fecha_nacimiento);
  const procedencia = d.procedencia_fecha_nacimiento;
  if (procedencia === 'exacta_declarada') validarFechaNacimientoExacta(fechaIngresada);
  const edadIngresada = procedencia === 'exacta_declarada' ? null : numOrNull(d.edad_manual);
  const edadManual = edadIngresada ?? calcularEdadAnios(fechaIngresada);
  const fechaNacimiento = fechaIngresada || fechaNacimientoDesdeEdad(edadIngresada);
  const procedenciaFecha = fechaIngresada ? procedencia ?? 'desconocida'
    : fechaNacimiento ? 'estimada' : 'desconocida';

  return {
    no_expediente: d.no_expediente,
    cui: normalizeCui(d.cui),
    nombre_establecimiento: emptyToNull(d.nombre_establecimiento),
    distrito: emptyToNull(d.distrito),
    area_salud: emptyToNull(d.area_salud),
    categoria_servicio: emptyToNull(d.categoria_servicio),
    nombres: d.nombres,
    apellidos: d.apellidos,
    fecha_nacimiento: fechaNacimiento,
    procedencia_fecha_nacimiento: procedenciaFecha,
    edad_manual: edadManual,
    edad_calculada: emptyToNull(d.edad_calculada),
    rango_edad: emptyToNull(d.rango_edad),
    clasificacion_alfa_beta: emptyToNull(d.clasificacion_alfa_beta),
    domicilio: emptyToNull(d.domicilio),
    municipio: emptyToNull(d.municipio),
    territorio: emptyToNull(d.territorio),
    sector: emptyToNull(d.sector),
    comunidad: emptyToNull(d.comunidad),
    comunidad_id: normalizeComunidadId(d.comunidad_id),
    telefono: emptyToNull(d.telefono),
    cobertura_igss: bool(d.cobertura_igss),
    cobertura_privada: bool(d.cobertura_privada),
    cobertura_privada_detalle: emptyToNull(d.cobertura_privada_detalle),
    viene_referida: bool(d.viene_referida),
    referida_de: emptyToNull(d.referida_de),
    nivel_estudios: emptyToNull(d.nivel_estudios),
    ultimo_anio_aprobado: emptyToNull(d.ultimo_anio_aprobado),
    profesion_oficio: emptyToNull(d.profesion_oficio),
    estado_civil: emptyToNull(d.estado_civil),
    vive_sola: bool(d.vive_sola),
    nombre_esposo_conviviente: emptyToNull(d.nombre_esposo_conviviente),
    es_migrante: bool(d.es_migrante),
    migrante_municipio_depto_pais: emptyToNull(d.migrante_municipio_depto_pais),
    pueblo: emptyToNull(d.pueblo),
    comunidad_linguistica: emptyToNull(d.comunidad_linguistica),
    fuma_activamente: bool(d.fuma_activamente),
    fuma_pasivamente: bool(d.fuma_pasivamente),
    consume_drogas: bool(d.consume_drogas),
    consume_alcohol: bool(d.consume_alcohol),
    fuma_activamente_1er_trimestre: bool(d.fuma_activamente_1er_trimestre),
    fuma_activamente_2do_trimestre: bool(d.fuma_activamente_2do_trimestre),
    fuma_activamente_3er_trimestre: bool(d.fuma_activamente_3er_trimestre),
    fuma_pasivamente_1er_trimestre: bool(d.fuma_pasivamente_1er_trimestre),
    fuma_pasivamente_2do_trimestre: bool(d.fuma_pasivamente_2do_trimestre),
    fuma_pasivamente_3er_trimestre: bool(d.fuma_pasivamente_3er_trimestre),
    consume_alcohol_1er_trimestre: bool(d.consume_alcohol_1er_trimestre),
    consume_alcohol_2do_trimestre: bool(d.consume_alcohol_2do_trimestre),
    consume_alcohol_3er_trimestre: bool(d.consume_alcohol_3er_trimestre),
    consume_drogas_1er_trimestre: bool(d.consume_drogas_1er_trimestre),
    consume_drogas_2do_trimestre: bool(d.consume_drogas_2do_trimestre),
    consume_drogas_3er_trimestre: bool(d.consume_drogas_3er_trimestre),
    violencia_1er_trimestre: bool(d.violencia_1er_trimestre),
    violencia_2do_trimestre: bool(d.violencia_2do_trimestre),
    violencia_3er_trimestre: bool(d.violencia_3er_trimestre),
    embarazo_abuso_sexual: bool(d.embarazo_abuso_sexual),
    fur: emptyToNull(d.fur),
    fpp,
    eg_confiable_fur: bool(d.eg_confiable_fur),
    eg_confiable_usg: bool(d.eg_confiable_usg),
    gestas_previas: num(d.gestas_previas),
    abortos: num(d.abortos),
    partos: num(d.partos),
    partos_vaginales: num(d.partos_vaginales),
    cesareas: num(d.cesareas),
    nacidos_vivos: num(d.nacidos_vivos),
    nacidos_muertos: num(d.nacidos_muertos),
    hijos_viven: num(d.hijos_viven),
    muertos_antes_1sem: num(d.muertos_antes_1sem),
    muertos_despues_1sem: num(d.muertos_despues_1sem),
    cirugia_genito_urinaria: bool(d.cirugia_genito_urinaria),
    infertilidad: bool(d.infertilidad),
    fin_embarazo_anterior: emptyToNull(d.fin_embarazo_anterior),
    fin_embarazo_menos_1anio: bool(d.fin_embarazo_menos_1anio),
    embarazo_planeado: bool(d.embarazo_planeado),
    fracaso_metodo: emptyToNull(d.fracaso_metodo),
    rn_nc: bool(d.rn_nc),
    rn_normal: bool(d.rn_normal),
    rn_menor_2500g: bool(d.rn_menor_2500g),
    rn_mayor_4000g: bool(d.rn_mayor_4000g),
    antec_vih_positivo: bool(d.antec_vih_positivo),
    antec_emb_ectopico_num: num(d.antec_emb_ectopico_num),
    antec_emb_ectopico: bool(d.antec_emb_ectopico) || Number(d.antec_emb_ectopico_num || 0) > 0,
    antec_gemelares: bool(d.antec_gemelares),
    abortos_3_espont_consecutivos: bool(d.abortos_3_espont_consecutivos),
    antec_violencia: bool(d.antec_violencia),
    antec_diabetes: bool(d.antec_diabetes),
    antec_diabetes_tipo: emptyToNull(d.antec_diabetes_tipo),
    antec_tbc: bool(d.antec_tbc),
    antec_hipertension: bool(d.antec_hipertension),
    antec_preeclampsia: bool(d.antec_preeclampsia),
    antec_eclampsia: bool(d.antec_eclampsia),
    antec_cardiopatia: bool(d.antec_cardiopatia),
    antec_nefropatia: bool(d.antec_nefropatia),
    antec_otra_condicion: bool(d.antec_otra_condicion),
    antec_otra_condicion_desc: emptyToNull(d.antec_otra_condicion_desc),
    cirugia_genito_urinaria_pers: bool(d.cirugia_genito_urinaria_pers),
    fam_diabetes: bool(d.fam_diabetes),
    fam_tbc: bool(d.fam_tbc),
    fam_hipertension: bool(d.fam_hipertension),
    fam_preeclampsia: bool(d.fam_preeclampsia),
    fam_eclampsia: bool(d.fam_eclampsia),
    fam_cardiopatia: bool(d.fam_cardiopatia),
    fam_gemelos: bool(d.fam_gemelos),
    fam_otra_condicion_medica_grave: bool(d.fam_otra_condicion_medica_grave),
    tiene_ficha_riesgo: bool(d.tiene_ficha_riesgo),
    registrado_por: usuarioId,
  };
}

const PACIENTE_UPDATE_FIELDS = Object.keys(buildPacienteInsertData({}, null))
  .filter((campo) => campo !== 'registrado_por');

const PACIENTE_DATE_FIELDS = new Set(['fecha_nacimiento', 'fur', 'fpp', 'fin_embarazo_anterior']);

function camposPacienteIguales(campo, anterior, nuevo) {
  // pg convierte DATE a medianoche local; comparar el día civil, no el instante UTC.
  const fechaCivil = (value) => value instanceof Date
    ? `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`
    : value;
  return PACIENTE_DATE_FIELDS.has(campo)
    ? structurallyEqual(fechaCivil(anterior), fechaCivil(nuevo))
    : structurallyEqual(anterior, nuevo);
}

function buildPacienteUpdateData(data) {
  const normalized = { ...data };
  if (
    Object.prototype.hasOwnProperty.call(normalized, 'fur') &&
    !emptyToNull(normalized.fpp)
  ) {
    normalized.fpp = calcularFppDesdeFur(normalized.fur);
  }

  const campos = PACIENTE_UPDATE_FIELDS
    .filter((campo) => Object.prototype.hasOwnProperty.call(normalized, campo));

  const updateData = {};
  for (const campo of campos) {
    updateData[campo] = campo === 'cui' ? normalizeCui(normalized[campo]) : emptyToNull(normalized[campo]) ?? null;
  }

  return { data: updateData, campos };
}

function normalizarEdadActualizada(data, actual) {
  if (data.procedencia_fecha_nacimiento === 'exacta_declarada') {
    validarFechaNacimientoExacta(data.fecha_nacimiento);
    return { ...data, edad_manual: calcularEdadAnios(data.fecha_nacimiento) };
  }

  const incluyeFecha = hasOwn(data, 'fecha_nacimiento');
  const fechaNacimiento = incluyeFecha ? emptyToNull(data.fecha_nacimiento) ?? null : actual.fecha_nacimiento;
  const edadManual = numOrNull(data.edad_manual);
  if (!data.fecha_nacimiento && edadManual !== null
    && (!fechaNacimiento || data.procedencia_fecha_nacimiento === 'estimada')) {
    return { ...data, fecha_nacimiento: fechaNacimientoDesdeEdad(edadManual), procedencia_fecha_nacimiento: 'estimada' };
  }
  const cambiaFecha = incluyeFecha && !camposPacienteIguales('fecha_nacimiento', actual.fecha_nacimiento, fechaNacimiento);
  if (!cambiaFecha && data.procedencia_fecha_nacimiento === undefined) return data;
  return {
    ...data,
    procedencia_fecha_nacimiento: fechaNacimiento ? data.procedencia_fecha_nacimiento ?? 'desconocida' : 'desconocida',
  };
}

async function registrarSeguimientoEmbarazoActivo({ paciente, datos, req, db }) {
  if (!datos) return;
  const embarazoId = await pacientesRepository.obtenerEmbarazoActivoId(paciente.id, db);
  if (!embarazoId) {
    throw new HttpError(409, 'Seleccione el embarazo en la sección de seguimiento', {
      code: 'SEGUIMIENTO_MP_EMBARAZO_REQUERIDO',
    });
  }
  await seguimientoMpService.registrarDesdeExpediente({ paciente, embarazoId, datos, req, db });
}

async function listarPacientes(query = {}) {
  const { buscar = '', pagina = 1, limite = 20 } = query;
  const paginaActual = Math.max(parseInt(pagina, 10) || 1, 1);
  const limiteActual = Math.min(Math.max(parseInt(limite, 10) || 20, 1), 100);
  const offset = (paginaActual - 1) * limiteActual;
  const q = `%${buscar}%`;

  const [data, total] = await Promise.all([
    pacientesRepository.listar({ q, limite: limiteActual, offset }),
    pacientesRepository.contar({ q }),
  ]);

  return { data, total };
}

async function obtenerPaciente(id) {
  const paciente = await pacientesRepository.obtenerPorId(id);
  if (!paciente) throw new HttpError(404, 'Paciente no encontrado');
  return paciente;
}

async function crearPaciente({ body, req }) {
  const bodyPermitido = validarEstablecimientoPaciente(filtrarCamposVih(body, req.usuario.permisos));
  const cui = normalizeCui(bodyPermitido.cui);
  return pacientesRepository.enTransaccion(async (client) => {
    const bodyConComunidad = await normalizarComunidadPaciente(bodyPermitido, null, client);
    const data = buildPacienteInsertData(bodyConComunidad, req.usuario.id);
    if (await pacientesRepository.existeCui(cui, null, client)) {
      throw new HttpError(409, 'Ya existe una paciente registrada con ese CUI');
    }

    const paciente = await pacientesRepository.insertarPaciente(data, client);
    await validarPuedeActivarEmbarazo(paciente.id, null, client);
    const embarazo = await pacientesRepository.crearEmbarazoInicial({
      pacienteId: paciente.id,
      fur: data.fur,
      fpp: data.fpp,
      usuarioId: req.usuario.id,
    }, client);

    await registrarAuditoria(req, {
      contexto: CONTEXTO_AUDITORIA.pacienteCrear,
      accion: 'crear',
      entidadId: paciente.id,
      pacienteId: paciente.id,
      cambios: { nuevos: estadoCreacionPaciente(data) },
      metadata: { resultado: RESULTADO_EXITOSO },
    }, { db: client, obligatorio: true });

    if (embarazo) {
      await registrarAuditoria(req, {
        contexto: CONTEXTO_AUDITORIA.embarazoCrear,
        accion: 'crear',
        entidadId: embarazo.id,
        pacienteId: paciente.id,
        embarazoId: embarazo.id,
        cambios: {
          nuevos: estadoAuditoriaEmbarazo(embarazo, [
            'numero_embarazo',
            'fur',
            'fpp',
            'fecha_inicio',
          ]),
        },
        metadata: { resultado: RESULTADO_EXITOSO },
      }, { db: client, obligatorio: true });
    }

    if (body.seguimiento_mp) {
      await seguimientoMpService.registrarDesdeExpediente({
        paciente, embarazoId: embarazo?.id, datos: body.seguimiento_mp, req, db: client,
      });
    }

    return {
      id: paciente.id,
      no_expediente: paciente.no_expediente,
      cui: paciente.cui,
      nombres: paciente.nombres,
      apellidos: paciente.apellidos,
    };
  });
}

async function actualizarPaciente({ id, body, req }) {
  if (!Number.isInteger(body.version) || body.version < 1 || body.version > 2147483647) {
    throw new HttpError(400, 'Se requiere una versión válida del expediente', {
      code: 'PATIENT_VERSION_REQUIRED',
    });
  }
  const bodyPermitido = filtrarCamposVih(body, req.usuario.permisos);
  return pacientesRepository.enTransaccion(async (client) => {
    const before = await pacientesRepository.obtenerPacienteParaActualizar(id, client);
    if (!before) throw new HttpError(404, 'Paciente no encontrado');

    if (body.version !== before.version) {
      throw new HttpError(409, 'Otro usuario actualizó el expediente. Cargue la versión más reciente antes de guardar.', {
        code: 'PATIENT_VERSION_CONFLICT',
      });
    }

    const bodyConCatalogos = validarEstablecimientoPaciente(bodyPermitido, before);
    const bodyConComunidad = await normalizarComunidadPaciente(bodyConCatalogos, before, client);
    const { data, campos } = buildPacienteUpdateData(normalizarEdadActualizada(bodyConComunidad, before));

    const camposModificados = campos.filter(
      (campo) => !camposPacienteIguales(campo, before[campo], data[campo])
    );
    if (camposModificados.length === 0) {
      await registrarSeguimientoEmbarazoActivo({ paciente: before, datos: body.seguimiento_mp, req, db: client });
      return { message: 'Paciente actualizado', version: before.version };
    }
    const datosModificados = seleccionarCamposAuditoria(data, camposModificados);

    if (
      hasOwn(datosModificados, 'cui')
      && await pacientesRepository.existeCui(datosModificados.cui, id, client)
    ) {
      throw new HttpError(409, 'Ya existe una paciente registrada con ese CUI');
    }

    const { paciente, rowCount } = await pacientesRepository.actualizarPaciente(
      id,
      datosModificados,
      camposModificados,
      req.usuario.id,
      client
    );
    if (rowCount === 0) throw new HttpError(404, 'Paciente no encontrado');

    await registrarAuditoria(req, {
      contexto: CONTEXTO_AUDITORIA.pacienteActualizar,
      accion: 'actualizar',
      entidadId: id,
      pacienteId: id,
      cambios: {
        anteriores: seleccionarCamposAuditoria(before, camposModificados),
        nuevos: seleccionarCamposAuditoria(paciente, camposModificados),
      },
      metadata: { resultado: RESULTADO_EXITOSO },
    }, { db: client, obligatorio: true });

    if (hasOwn(datosModificados, 'fur') || hasOwn(datosModificados, 'fpp')) {
      const embarazoId = await pacientesRepository.obtenerEmbarazoActivoId(id, client);
      if (embarazoId) {
        const embarazoBefore = await pacientesRepository.obtenerEmbarazoPorId(embarazoId, client);
        const embarazo = await pacientesRepository.actualizarEmbarazoFechas({
          embarazoId,
          fur: paciente.fur,
          fpp: paciente.fpp,
          updatedBy: req.usuario.id,
        }, client);

        if (embarazo) {
          await registrarAuditoria(req, {
            contexto: CONTEXTO_AUDITORIA.embarazoActualizar,
            accion: 'actualizar',
            entidadId: embarazoId,
            pacienteId: id,
            embarazoId,
            cambios: {
              anteriores: seleccionarCamposAuditoria(embarazoBefore, ['fur', 'fpp']),
              nuevos: seleccionarCamposAuditoria(embarazo, ['fur', 'fpp']),
            },
            metadata: { resultado: RESULTADO_EXITOSO },
          }, { db: client, obligatorio: true });
        }
      }
    }

    await registrarSeguimientoEmbarazoActivo({ paciente, datos: body.seguimiento_mp, req, db: client });

    return { message: 'Paciente actualizado', version: paciente.version };
  });
}

async function expedienteCompleto(id, embarazoIdSolicitado = null) {
  const embarazoSeleccionado = await resolverEmbarazoParaLectura({
    pacienteId: id,
    embarazoId: embarazoIdSolicitado,
  });

  const [expediente, embarazoActual] = await Promise.all([
    pacientesRepository.obtenerExpedienteCompleto(id, embarazoSeleccionado?.id || null),
    pacientesRepository.obtenerEmbarazoActual(id),
  ]);
  if (!expediente.paciente) throw new HttpError(404, 'Paciente no encontrado');
  const fichaRiesgo = expediente.ficha_riesgo
    ? applyAgeRiskFactors(
      expediente.ficha_riesgo,
      expediente.paciente.fecha_nacimiento,
      expediente.ficha_riesgo.fecha
    )
    : null;
  return {
    ...expediente,
    ficha_riesgo: fichaRiesgo,
    embarazo_seleccionado: embarazoSeleccionado || null,
    embarazo_actual: embarazoActual || null,
    embarazo_activo: embarazoSeleccionado || null,
    is_read_only: Boolean(embarazoSeleccionado?.estado === ESTADO_EMBARAZO_CERRADO),
    is_embarazo_actual: Boolean(
      embarazoSeleccionado
      && embarazoActual
      && String(embarazoActual.id) === String(embarazoSeleccionado.id)
    ),
  };
}

async function obtenerCompletitudExpediente(pacienteId) {
  const data = await pacientesRepository.obtenerCompletitudExpediente(pacienteId);
  if (!data) throw new HttpError(404, 'No hay embarazo activo para calcular completitud');

  const totalControles = Number(data.total_controles || 0);
  const minimoControles = 4;
  const items = [
    {
      label: 'Ficha de riesgo',
      completado: Boolean(data.tiene_ficha_riesgo),
      ruta: `/pacientes/${pacienteId}?tab=riesgo`,
    },
    {
      label: 'Controles prenatales',
      completado: Boolean(data.tiene_controles),
      detalle: `${totalControles} controles registrados`,
      total_controles: totalControles,
      minimo_controles: minimoControles,
      ruta: `/pacientes/${pacienteId}?tab=controles`,
    },
    {
      label: 'Vacunas',
      completado: Boolean(data.tiene_vacunas),
      ruta: `/pacientes/${pacienteId}?tab=vacunas`,
    },
    {
      label: 'Plan de parto',
      completado: Boolean(data.tiene_plan_parto),
      ruta: `/pacientes/${pacienteId}?tab=plan`,
    },
    {
      label: 'Morbilidad',
      completado: Boolean(data.tiene_morbilidad),
      ruta: `/pacientes/${pacienteId}?tab=morbilidad`,
    },
  ];

  const completados = items.filter((item) => item.completado).length;
  return {
    porcentaje: completados * 20,
    embarazo_id: data.embarazo_id,
    total_controles: totalControles,
    items,
  };
}

async function nuevoEmbarazo({ id, body, req }) {
  const fpp = fppOrCalculated(body.fur, body.fpp);
  return pacientesRepository.enTransaccion(async (client) => {
    const paciente = await pacientesRepository.obtenerPacienteParaActualizar(id, client);
    if (!paciente) throw new HttpError(404, 'Paciente no encontrado');
    if (body.seguimiento_mp && body.version_paciente !== paciente.version) {
      throw new HttpError(409, 'Otro usuario actualizó el expediente. Cargue la versión más reciente antes de guardar.', {
        code: 'PATIENT_VERSION_CONFLICT',
      });
    }

    await validarPuedeActivarEmbarazo(id, null, client);
    const siguiente = await pacientesRepository.obtenerSiguienteNumeroEmbarazo(id, client);

    let embarazo;
    try {
      embarazo = await pacientesRepository.insertarNuevoEmbarazo({
        pacienteId: id,
        numeroEmbarazo: siguiente,
        fur: emptyToNull(body.fur),
        fpp,
        observaciones: emptyToNull(body.observaciones),
        usuarioId: req.usuario.id,
      }, client);
    } catch (error) {
      if (esViolacionEmbarazoActivo(error)) throw errorEmbarazoActivoDuplicado();
      throw error;
    }

    const cambiaPaciente = !camposPacienteIguales('fur', paciente.fur, emptyToNull(body.fur) ?? null)
      || !camposPacienteIguales('fpp', paciente.fpp, fpp)
      || paciente.tiene_ficha_riesgo !== false;
    const pacienteActualizado = cambiaPaciente ? await pacientesRepository.sincronizarPacienteConEmbarazo({
      pacienteId: id,
      fur: emptyToNull(body.fur),
      fpp,
      updatedBy: req.usuario.id,
    }, client) : paciente;

    await registrarAuditoria(req, {
      contexto: CONTEXTO_AUDITORIA.embarazoCrear,
      accion: 'crear',
      entidadId: embarazo.id,
      pacienteId: id,
      embarazoId: embarazo.id,
      cambios: {
        nuevos: estadoAuditoriaEmbarazo(embarazo, [
          'numero_embarazo',
          'fur',
          'fpp',
          'fecha_inicio',
          'observaciones',
        ]),
      },
      metadata: { resultado: RESULTADO_EXITOSO },
    }, { db: client, obligatorio: true });

    await registrarAuditoria(req, {
      contexto: CONTEXTO_AUDITORIA.pacienteActualizar,
      accion: 'actualizar',
      entidadId: id,
      pacienteId: id,
      cambios: {
        anteriores: seleccionarCamposAuditoria(paciente, ['fur', 'fpp', 'tiene_ficha_riesgo']),
        nuevos: seleccionarCamposAuditoria(
          pacienteActualizado,
          ['fur', 'fpp', 'tiene_ficha_riesgo']
        ),
      },
      metadata: { resultado: RESULTADO_EXITOSO },
    }, { db: client, obligatorio: true });

    if (body.seguimiento_mp) {
      await seguimientoMpService.registrarDesdeExpediente({
        paciente: pacienteActualizado, embarazoId: embarazo.id, datos: body.seguimiento_mp, req, db: client,
      });
    }

    return embarazo;
  });
}

async function pasarAPuerperio({ id, embarazoId, body, req }) {
  requerirEmbarazoId(embarazoId);
  return pacientesRepository.enTransaccion(async (client) => {
    const before = await validarEmbarazoEditable({
      pacienteId: id,
      embarazoId,
      db: client,
      bloquear: true,
    });
    if (before.estado !== ESTADO_EMBARAZO_ACTIVO) {
      throw new HttpError(409, 'Solo un embarazo activo puede pasar a puerperio');
    }
    const embarazo = await pacientesRepository.pasarEmbarazoAPuerperio({
      pacienteId: id,
      embarazoId,
      fechaCierre: emptyToNull(body.fecha_parto || body.fecha_cierre),
      observaciones: emptyToNull(body.observaciones),
      updatedBy: req.usuario.id,
    }, client);

    if (!embarazo) {
      throw new HttpError(409, 'La paciente no tiene un embarazo activo para pasar a puerperio');
    }

    await registrarAuditoria(req, {
      contexto: CONTEXTO_AUDITORIA.embarazoEstado,
      accion: 'estado',
      entidadId: embarazo.id,
      pacienteId: id,
      embarazoId: embarazo.id,
      cambios: {
        anteriores: estadoAuditoriaEmbarazo(before),
        nuevos: estadoAuditoriaEmbarazo(embarazo),
      },
      metadata: { resultado: RESULTADO_EXITOSO },
    }, { db: client, obligatorio: true });

    return embarazo;
  });
}

async function cerrarEmbarazo({ id, embarazoId, body, req }) {
  requerirEmbarazoId(embarazoId);
  return pacientesRepository.enTransaccion(async (client) => {
    const before = await validarEmbarazoEditable({
      pacienteId: id,
      embarazoId,
      db: client,
      bloquear: true,
    });
    const embarazo = await pacientesRepository.cerrarEmbarazoEnSeguimiento({
      pacienteId: id,
      embarazoId,
      fechaCierre: emptyToNull(body.fecha_cierre),
      observaciones: emptyToNull(body.observaciones),
      updatedBy: req.usuario.id,
    }, client);

    if (!embarazo) {
      throw new HttpError(409, 'La paciente no tiene un embarazo activo o en puerperio para cerrar');
    }

    await registrarAuditoria(req, {
      contexto: CONTEXTO_AUDITORIA.embarazoEstado,
      accion: 'estado',
      entidadId: embarazo.id,
      pacienteId: id,
      embarazoId: embarazo.id,
      cambios: {
        anteriores: estadoAuditoriaEmbarazo(before),
        nuevos: estadoAuditoriaEmbarazo(embarazo),
      },
      metadata: { resultado: RESULTADO_EXITOSO },
    }, { db: client, obligatorio: true });

    return embarazo;
  });
}

module.exports = {
  ESTADO_EMBARAZO_ACTIVO,
  ESTADO_EMBARAZO_PUERPERIO,
  ESTADO_EMBARAZO_CERRADO,
  listarPacientes,
  obtenerPaciente,
  crearPaciente,
  actualizarPaciente,
  expedienteCompleto,
  obtenerCompletitudExpediente,
  nuevoEmbarazo,
  pasarAPuerperio,
  cerrarEmbarazo,
};
