const ELEGIBLE = `(s.estado_verificacion = 'confirmada'
  AND s.aplicabilidad = 'aplica' AND s.invalidado_en IS NULL)`;
const SIN_RESERVA_VIGENTE = '(d.reserva_hasta IS NULL OR d.reserva_hasta <= NOW())';
const VENTANA_AGOTADA = `(d.primer_intento_en IS NOT NULL
  AND d.primer_intento_en + $2::int * INTERVAL '1 hour' <= NOW() + $3::int * INTERVAL '1 second')`;
const INTENTO_LEGADO = '(d.intentos > 0 AND d.primer_intento_en IS NULL)';
const LIMITE_MANTENIMIENTO = 20;
const ESPERA_TRAS_RESERVA = `(d.reserva_hasta
  + POWER(2, LEAST(3, GREATEST(0, d.intentos - 1))) * INTERVAL '1 minute')`;
const REQUIERE_CIERRE = `(NOT ${ELEGIBLE} OR ${VENTANA_AGOTADA} OR ${INTENTO_LEGADO} OR d.intentos >= $1)`;

async function regularizarDespachos({ maxIntentos, ventanaHoras, reservaSegundos }, db) {
  await db.query(`WITH revisar AS (
    SELECT d.seguimiento_id, ${ELEGIBLE} AS elegible, ${REQUIERE_CIERRE} AS terminal,
      (d.entrega_incierta OR d.reserva_hasta IS NOT NULL OR ${INTENTO_LEGADO}) AS incierta
    FROM seguimientos_mp_despachos d JOIN seguimientos_mp s ON s.id = d.seguimiento_id
    WHERE d.estado = 'pendiente' AND ${SIN_RESERVA_VIGENTE}
      AND (${REQUIERE_CIERRE} OR d.reserva_hasta IS NOT NULL)
    ORDER BY d.creado_en, d.seguimiento_id
    LIMIT $4 FOR UPDATE OF d, s SKIP LOCKED
  )
  UPDATE seguimientos_mp_despachos d SET
    estado = CASE WHEN NOT revisar.terminal THEN 'pendiente'
      WHEN NOT revisar.elegible AND NOT revisar.incierta THEN 'cancelada' ELSE 'fallida' END,
    motivo_operativo = CASE WHEN NOT revisar.terminal THEN 'acuse_no_confirmado'
      WHEN revisar.incierta THEN 'conciliacion_requerida'
      WHEN NOT revisar.elegible THEN 'seguimiento_rectificado'
      WHEN d.intentos >= $1 THEN 'reintentos_agotados' ELSE 'ventana_reintentos_agotada' END,
    entrega_incierta = revisar.incierta,
    proximo_intento_en = CASE WHEN NOT revisar.terminal
      THEN GREATEST(d.proximo_intento_en, ${ESPERA_TRAS_RESERVA}) END,
    reserva_hasta = NULL, token_intento = NULL, actualizado_en = NOW()
  FROM revisar WHERE d.seguimiento_id = revisar.seguimiento_id`,
  [maxIntentos, ventanaHoras, reservaSegundos, LIMITE_MANTENIMIENTO]);
}

async function marcarConfiguracionPendiente(motivo, db) {
  await db.query(`WITH revisar AS (
    SELECT d.seguimiento_id
    FROM seguimientos_mp_despachos d JOIN seguimientos_mp s ON s.id = d.seguimiento_id
    WHERE d.estado = 'pendiente' AND ${ELEGIBLE} AND ${SIN_RESERVA_VIGENTE}
      AND (d.motivo_operativo IS DISTINCT FROM $1 OR d.reserva_hasta IS NOT NULL)
    ORDER BY d.creado_en, d.seguimiento_id
    LIMIT $2 FOR UPDATE OF d, s SKIP LOCKED
  )
  UPDATE seguimientos_mp_despachos d SET motivo_operativo = $1,
    entrega_incierta = (d.entrega_incierta OR d.reserva_hasta IS NOT NULL),
    proximo_intento_en = GREATEST(d.proximo_intento_en, ${ESPERA_TRAS_RESERVA}),
    reserva_hasta = NULL, token_intento = NULL, actualizado_en = NOW()
  FROM revisar WHERE d.seguimiento_id = revisar.seguimiento_id`, [motivo, LIMITE_MANTENIMIENTO]);
}

async function bloquearDespachoReclamable({ maxIntentos, ventanaHoras, reservaSegundos }, db) {
  const { rows } = await db.query(`SELECT d.seguimiento_id, d.clave_idempotencia, d.huella_solicitud,
      d.reserva_hasta, d.entrega_incierta, s.referencia_correo
    FROM seguimientos_mp_despachos d JOIN seguimientos_mp s ON s.id = d.seguimiento_id
    WHERE d.estado = 'pendiente' AND ${ELEGIBLE}
      AND (d.reserva_hasta IS NULL OR ${ESPERA_TRAS_RESERVA} <= NOW())
      AND (d.proximo_intento_en IS NULL OR d.proximo_intento_en <= NOW())
      AND d.intentos < $1 AND NOT ${VENTANA_AGOTADA} AND NOT ${INTENTO_LEGADO}
    ORDER BY COALESCE(d.proximo_intento_en, d.creado_en), d.seguimiento_id
    LIMIT 1 FOR UPDATE OF d, s SKIP LOCKED`, [maxIntentos, ventanaHoras, reservaSegundos]);
  return rows[0] ?? null;
}

async function reservarDespacho({ seguimientoId, token, huella, reservaSegundos, incierta }, db) {
  const { rows } = await db.query(`UPDATE seguimientos_mp_despachos SET
      token_intento = $2, ultimo_token_intento = $2, huella_solicitud = $3,
      primer_intento_en = COALESCE(primer_intento_en, NOW()), intentos = intentos + 1,
      reserva_hasta = NOW() + $4::int * INTERVAL '1 second',
      entrega_incierta = $5, motivo_operativo = 'envio_en_proceso', actualizado_en = NOW()
    WHERE seguimiento_id = $1 RETURNING reserva_hasta`, [seguimientoId, token, huella, reservaSegundos, incierta]);
  return rows[0];
}

async function bloquearDespachoPorClave({ claveIdempotencia, ventanaHoras, reservaSegundos }, db) {
  const { rows } = await db.query(`SELECT d.seguimiento_id, d.estado, d.intentos,
      d.token_intento, d.ultimo_token_intento, d.entrega_incierta, d.id_proveedor,
      ${ELEGIBLE} AS elegible, ${VENTANA_AGOTADA} AS ventana_agotada
    FROM seguimientos_mp_despachos d JOIN seguimientos_mp s ON s.id = d.seguimiento_id
    WHERE d.clave_idempotencia = $1 FOR UPDATE OF d`, [claveIdempotencia, ventanaHoras, reservaSegundos]);
  return rows[0] ?? null;
}

async function guardarResultado({ seguimientoId, estado, motivo, incierta, esperaMinutos = null, idProveedor = null }, db) {
  await db.query(`UPDATE seguimientos_mp_despachos SET estado = $2, motivo_operativo = $3,
      entrega_incierta = $4, proximo_intento_en = NOW() + $5::int * INTERVAL '1 minute',
      id_proveedor = $6, enviado_en = CASE WHEN $2 = 'enviada' THEN NOW() END,
      reserva_hasta = NULL, token_intento = NULL, actualizado_en = NOW()
    WHERE seguimiento_id = $1`, [seguimientoId, estado, motivo, incierta, esperaMinutos, idProveedor]);
}

module.exports = {
  regularizarDespachos,
  marcarConfiguracionPendiente,
  bloquearDespachoReclamable,
  reservarDespacho,
  bloquearDespachoPorClave,
  guardarResultado,
};
