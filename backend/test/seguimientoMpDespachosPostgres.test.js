const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { createSeguimientoMpDespachosService } = require('../src/services/seguimientoMpDespachosService');

const dbDirectory = path.join(__dirname, '../src/db');
const archivo037 = '037_despachos_seguimiento_mp.sql';
const cargarSql = (archivo) => fs.readFileSync(path.join(dbDirectory, archivo), 'utf8').replaceAll('\r\n', '\n');
const migracion037 = cargarSql(`migrations/${archivo037}`);

test('037 añade control de despachos y referencia opaca sin reescribir la migración 036', () => {
  const ddl = migracion037.slice(migracion037.indexOf('-- Referencia opaca'));
  assert.ok(cargarSql('schema.sql').includes(ddl));
  assert.match(ddl, /ADD COLUMN IF NOT EXISTS referencia_correo UUID NOT NULL DEFAULT gen_random_uuid\(\)/);
  assert.match(ddl, /CREATE UNIQUE INDEX IF NOT EXISTS idx_seguimientos_mp_referencia_correo/);
  assert.match(ddl, /huella_solicitud[\s\S]*ultimo_token_intento/);
  assert.doesNotMatch(ddl, /UPDATE\s+seguimientos_mp|\bdestinatario\s+(?:TEXT|VARCHAR)/i);
});

function servicioDePrueba(db) {
  return createSeguimientoMpDespachosService({
    enTransaccion: async (callback) => {
      await db.query('BEGIN');
      try {
        const valor = await callback(db);
        await db.query('COMMIT');
        return valor;
      } catch (err) {
        await db.query('ROLLBACK');
        throw err;
      }
    },
    leerConfiguracion: () => ({ destinatario: 'buzon@example.invalid', origen: 'https://cap.example.invalid' }),
    crearCorreo: ({ destinatario, origen, referencia }) => ({
      from: 'sistema@example.invalid', to: [destinatario], subject: 'Prueba sintética', text: `${origen}#${referencia}`,
    }),
  });
}

test('la cola reclama después del commit, excluye duplicados y concilia un acuse perdido tras reinicio', {
  skip: process.env.RUN_SEGUIMIENTO_MP_POSTGRES !== '1',
}, async () => {
  const { Client } = require('pg');
  const url = new URL(process.env.SEGUIMIENTO_MP_TEST_DATABASE_URL);
  assert.ok(['postgres:', 'postgresql:'].includes(url.protocol));
  assert.equal(url.hostname, '127.0.0.1');
  assert.equal(url.pathname, '/cap_seguimiento_mp_test');
  assert.equal(url.search, '');
  assert.equal(url.hash, '');
  const crearCliente = () => new Client({ connectionString: url.toString(), ssl: false, connectionTimeoutMillis: 3000 });
  const principal = crearCliente();
  const segundo = crearCliente();
  const tercero = crearCliente();
  const esquema = `mp_envio_${randomUUID().replaceAll('-', '')}`;
  let principalConectado = false;

  try {
    await principal.connect();
    principalConectado = true;
    await Promise.all([segundo.connect(), tercero.connect()]);
    await principal.query(`CREATE SCHEMA ${esquema}`);
    for (const db of [principal, segundo, tercero]) {
      await db.query(`SET search_path TO ${esquema}, pg_catalog`);
    }
    await principal.query(`
      CREATE TABLE usuarios (id INTEGER PRIMARY KEY);
      CREATE TABLE pacientes (id INTEGER PRIMARY KEY, fecha_nacimiento DATE);
      CREATE TABLE embarazos (id INTEGER PRIMARY KEY, paciente_id INTEGER NOT NULL REFERENCES pacientes(id));
      CREATE TABLE permisos (codigo TEXT PRIMARY KEY, descripcion TEXT, categoria TEXT);
      INSERT INTO usuarios (id) VALUES (1);
      INSERT INTO pacientes (id) VALUES (1);
      INSERT INTO embarazos (id, paciente_id) VALUES (10, 1), (20, 1);
    `);
    await principal.query('BEGIN');
    await principal.query(cargarSql('migrations/036_seguimiento_institucional_mp.sql'));
    await principal.query(migracion037);
    await principal.query('COMMIT');

    async function guardarCaso(embarazo, numero) {
      const { rows: [caso] } = await principal.query(`INSERT INTO seguimientos_mp (
        embarazo_id, detectado_por, fecha_captacion, captacion_documentada_en, captacion_documentada_por,
        estado_verificacion, confirmado_en, confirmado_por, metodo_verificacion, edad_anios, edad_meses, edad_dias,
        aplicabilidad, via, resuelto_en, resuelto_por, numero_mp, numero_registrado_en, numero_registrado_por
      ) VALUES ($1, 1, '2026-12-10', NOW(), 1, 'confirmada', NOW(), 1, 'renap', 14, 8, 0,
        'aplica', 'umbral_edad', NOW(), 1, $2,
        CASE WHEN $2::text IS NOT NULL THEN NOW() END, CASE WHEN $2 IS NOT NULL THEN 1 END)
      RETURNING id`, [embarazo, numero]);
      await principal.query(`INSERT INTO seguimientos_mp_despachos (seguimiento_id, clave_idempotencia)
        VALUES ($1, $2)`, [caso.id, `seguimiento-mp/${caso.id}`]);
      return caso.id;
    }

    const uno = servicioDePrueba(segundo);
    const dos = servicioDePrueba(tercero);
    await principal.query('BEGIN');
    await guardarCaso(10, null);
    assert.deepEqual(await uno.reclamarDespachoMp(), { despacho: null });
    await principal.query('ROLLBACK');
    assert.deepEqual(await dos.reclamarDespachoMp(), { despacho: null });

    await principal.query('BEGIN');
    const id = await guardarCaso(10, null);
    await principal.query('COMMIT');
    const reclamos = await Promise.all([uno.reclamarDespachoMp(), dos.reclamarDespachoMp()]);
    const [reservado] = reclamos.flatMap(({ despacho }) => (despacho ? [despacho] : []));
    assert.equal(reclamos.filter(({ despacho }) => despacho).length, 1);
    assert.equal(reservado.claveIdempotencia, `seguimiento-mp/${id}`);

    // Se perdió la respuesta del proveedor y el consumidor siguiente no tiene memoria previa.
    await principal.query(`UPDATE seguimientos_mp_despachos SET reserva_hasta = NOW() - INTERVAL '2 minutes'
      WHERE seguimiento_id = $1`, [id]);
    const reiniciado = servicioDePrueba(tercero);
    const { despacho: recuperado } = await reiniciado.reclamarDespachoMp();
    assert.equal(recuperado.claveProveedor, reservado.claveProveedor);
    assert.deepEqual(recuperado.email, reservado.email);
    assert.notEqual(recuperado.token, reservado.token);
    const resultado = { claveIdempotencia: recuperado.claveIdempotencia, token: recuperado.token, estado: 'aceptada', idProveedor: 'resend-sintetico' };
    assert.deepEqual(await reiniciado.registrarResultadoDespachoMp(resultado), { estado: 'enviada', aplicado: true });
    assert.deepEqual(await reiniciado.registrarResultadoDespachoMp(resultado), { estado: 'enviada', aplicado: false });
    const { rows: [primero] } = await principal.query(`SELECT s.numero_mp, d.estado, d.intentos, d.id_proveedor
      FROM seguimientos_mp s JOIN seguimientos_mp_despachos d ON d.seguimiento_id = s.id WHERE s.id = $1`, [id]);
    assert.deepEqual(primero, { numero_mp: null, estado: 'enviada', intentos: 2, id_proveedor: 'resend-sintetico' });

    await principal.query('BEGIN');
    const conNumero = await guardarCaso(20, 'MP-00021/2026');
    await principal.query('COMMIT');
    const { despacho: ultimo } = await uno.reclamarDespachoMp();
    assert.equal(ultimo.claveIdempotencia, `seguimiento-mp/${conNumero}`);
    await principal.query(`UPDATE seguimientos_mp_despachos SET reserva_hasta = NOW() - INTERVAL '1 day',
      primer_intento_en = NOW() - INTERVAL '1 day' WHERE seguimiento_id = $1`, [conNumero]);
    assert.deepEqual(await dos.reclamarDespachoMp(), { despacho: null });
    const { rows: [fallido] } = await principal.query(`SELECT s.numero_mp, d.estado, d.motivo_operativo
      FROM seguimientos_mp s JOIN seguimientos_mp_despachos d ON d.seguimiento_id = s.id WHERE s.id = $1`, [conNumero]);
    assert.deepEqual(fallido, { numero_mp: 'MP-00021/2026', estado: 'fallida', motivo_operativo: 'conciliacion_requerida' });
  } finally {
    try {
      if (principalConectado) {
        await principal.query('ROLLBACK');
        await principal.query(`DROP SCHEMA IF EXISTS ${esquema} CASCADE`);
      }
    } finally {
      await Promise.allSettled([principal.end(), segundo.end(), tercero.end()]);
    }
  }
});
