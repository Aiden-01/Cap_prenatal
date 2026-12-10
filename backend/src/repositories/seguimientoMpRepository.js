const pool = require('../db/pool');

const CAMPOS_RESUMEN = `s.id::text AS id, s.embarazo_id, s.detectado_en, s.fecha_captacion,
  s.estado_verificacion, s.confirmado_en, s.edad_anios, s.edad_meses, s.edad_dias,
  s.aplicabilidad, s.via, s.numero_mp IS NOT NULL AS tiene_numero,
  s.numero_registrado_en, s.invalidado_en, s.version`;

const FILTROS_PENDIENTES = Object.freeze({
  numero: `s.estado_verificacion = 'confirmada' AND s.aplicabilidad = 'aplica' AND s.numero_mp IS NULL`,
  verificacion: `s.estado_verificacion = 'pendiente'`,
  revision_clinica: `s.estado_verificacion = 'confirmada' AND s.aplicabilidad = 'por_determinar'`,
});

async function bloquearEmbarazo(pacienteId, embarazoId, db) {
  const { rowCount } = await db.query(
    'SELECT id FROM embarazos WHERE id = $1 AND paciente_id = $2 FOR UPDATE',
    [embarazoId, pacienteId]
  );
  return rowCount > 0;
}

async function bloquearSeguimiento(embarazoId, db) {
  const { rows } = await db.query(
    'SELECT * FROM seguimientos_mp WHERE embarazo_id = $1 FOR UPDATE',
    [embarazoId]
  );
  return rows[0] ?? null;
}

async function crearSeguimiento({ embarazoId, actor, cambios }, db) {
  const campos = ['embarazo_id', 'detectado_por', ...Object.keys(cambios)];
  const valores = [embarazoId, actor, ...Object.values(cambios)];
  const parametros = valores.map((_, indice) => `$${indice + 1}`);
  const { rows } = await db.query(
    `INSERT INTO seguimientos_mp (${campos.join(', ')}) VALUES (${parametros.join(', ')}) RETURNING *`,
    valores
  );
  return rows[0];
}

async function actualizarSeguimiento(actual, cambios, db) {
  // Las claves se forman en el servicio. Los datos de entrada son parámetros SQL.
  const campos = Object.keys(cambios);
  const asignaciones = campos.map((campo, indice) => `${campo} = $${indice + 3}`);
  const { rows } = await db.query(
    `UPDATE seguimientos_mp SET ${asignaciones.join(', ')}, version = version + 1
     WHERE id = $1 AND version = $2 RETURNING *`,
    [actual.id, actual.version, ...Object.values(cambios)]
  );
  return rows[0] ?? null;
}

async function registrarHistorial(caso, actor, accion, cambios, db) {
  await db.query(
    `INSERT INTO seguimientos_mp_historial (seguimiento_id, actor_id, accion, version, cambios)
     VALUES ($1, $2, $3, $4, $5)`,
    [caso.id, actor, accion, caso.version, cambios]
  );
}

async function prepararDespacho(casoId, motivo, db) {
  await db.query(
    `INSERT INTO seguimientos_mp_despachos
       (seguimiento_id, clave_idempotencia, motivo_operativo, proximo_intento_en)
     VALUES ($1, $2, $3, CASE WHEN $3::text IS NULL THEN NOW() ELSE NULL END)
     ON CONFLICT (seguimiento_id) DO UPDATE SET
       estado = 'pendiente', motivo_operativo = EXCLUDED.motivo_operativo,
       proximo_intento_en = EXCLUDED.proximo_intento_en, actualizado_en = NOW()
     WHERE seguimientos_mp_despachos.estado = 'cancelada'
       AND seguimientos_mp_despachos.intentos = 0`,
    [casoId, `seguimiento-mp/${casoId}`, motivo]
  );
}

async function cancelarDespachoNoIniciado(casoId, db) {
  const { rowCount } = await db.query(
    `UPDATE seguimientos_mp_despachos SET estado = 'cancelada',
       motivo_operativo = 'seguimiento_rectificado', proximo_intento_en = NULL, actualizado_en = NOW()
     WHERE seguimiento_id = $1 AND estado = 'pendiente' AND intentos = 0 AND reserva_hasta IS NULL`,
    [casoId]
  );
  return rowCount > 0;
}

async function listarPendientes({ tipo, pagina, limite }, db = pool) {
  if (!Object.hasOwn(FILTROS_PENDIENTES, tipo)) throw new TypeError('Listado MP no soportado');
  const { rows } = await db.query(
    `WITH casos AS (
       SELECT s.id, s.detectado_en
       FROM seguimientos_mp s
       WHERE s.invalidado_en IS NULL AND ${FILTROS_PENDIENTES[tipo]}
     ), pagina AS (
       SELECT id FROM casos ORDER BY detectado_en, id LIMIT $1 OFFSET $2
     )
     SELECT (SELECT COUNT(*)::int FROM casos) AS total,
       COALESCE(json_agg(resultados ORDER BY resultados.detectado_en, resultados.id::bigint), '[]'::json) AS casos
     FROM (
       SELECT ${CAMPOS_RESUMEN}, e.paciente_id, p.nombres, p.apellidos, p.comunidad,
         p.nombre_establecimiento, GREATEST(0,
           (statement_timestamp() AT TIME ZONE 'America/Guatemala')::date
           - (s.detectado_en AT TIME ZONE 'America/Guatemala')::date) AS dias_transcurridos
       FROM pagina JOIN seguimientos_mp s ON s.id = pagina.id
       JOIN embarazos e ON e.id = s.embarazo_id JOIN pacientes p ON p.id = e.paciente_id
     ) resultados`,
    [limite, (pagina - 1) * limite]
  );
  return rows[0];
}

async function listarPorPaciente({ pacienteId, incluirNumero }, db = pool) {
  const { rows } = await db.query(
    `SELECT ${CAMPOS_RESUMEN}, e.numero_embarazo,
       CASE WHEN $2::boolean THEN s.numero_mp END AS numero_mp,
       d.estado AS estado_correo, d.motivo_operativo AS motivo_operativo_correo
     FROM embarazos e JOIN seguimientos_mp s ON s.embarazo_id = e.id
     LEFT JOIN seguimientos_mp_despachos d ON d.seguimiento_id = s.id
     WHERE e.paciente_id = $1 ORDER BY s.detectado_en, s.id`,
    [pacienteId, incluirNumero]
  );
  return rows;
}

async function listarHistorial({ pacienteId, embarazoId, pagina, limite }, db = pool) {
  const { rows } = await db.query(
    `SELECT h.id, h.actor_id, h.accion, h.fecha, h.version, h.cambios
     FROM seguimientos_mp_historial h JOIN seguimientos_mp s ON s.id = h.seguimiento_id
     JOIN embarazos e ON e.id = s.embarazo_id
     WHERE e.paciente_id = $1 AND e.id = $2 ORDER BY h.id DESC LIMIT $3 OFFSET $4`,
    [pacienteId, embarazoId, limite, (pagina - 1) * limite]
  );
  return rows;
}

async function resolverReferenciaCorreo(referencia, db = pool) {
  const { rows } = await db.query(
    `SELECT e.paciente_id, e.id AS embarazo_id
     FROM seguimientos_mp s JOIN embarazos e ON e.id = s.embarazo_id
     WHERE s.referencia_correo = $1 AND s.invalidado_en IS NULL
       AND s.estado_verificacion = 'confirmada' AND s.aplicabilidad = 'aplica'`,
    [referencia]
  );
  return rows[0] ?? null;
}

module.exports = {
  bloquearEmbarazo,
  bloquearSeguimiento,
  crearSeguimiento,
  actualizarSeguimiento,
  registrarHistorial,
  prepararDespacho,
  cancelarDespachoNoIniciado,
  listarPendientes,
  listarPorPaciente,
  listarHistorial,
  resolverReferenciaCorreo,
};
