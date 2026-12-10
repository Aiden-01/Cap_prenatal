const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const dbDirectory = path.join(__dirname, '../src/db');
const migration = fs.readFileSync(path.join(dbDirectory, 'migrations/036_seguimiento_institucional_mp.sql'), 'utf8')
  .replaceAll('\r\n', '\n');

test('036 conserva el esquema base y amplía catálogo sin conceder permisos ni clasificar expedientes', () => {
  const base = fs.readFileSync(path.join(dbDirectory, 'schema.sql'), 'utf8').replaceAll('\r\n', '\n');
  const tableBlock = migration.slice(migration.indexOf('ALTER TABLE pacientes'));
  assert.ok(base.includes(tableBlock));
  assert.match(migration, /procedencia_fecha_nacimiento TEXT NOT NULL DEFAULT 'desconocida'/);
  assert.doesNotMatch(migration, /INSERT\s+INTO\s+(?:usuario_permisos|seguimientos_mp\b)|UPDATE\s+pacientes/i);
});

async function rejectQueryAtSavepoint(db, code, sql, values = []) {
  await db.query('SAVEPOINT intento');
  try {
    await assert.rejects(db.query(sql, values), { code });
  } finally {
    await db.query('ROLLBACK TO SAVEPOINT intento');
    await db.query('RELEASE SAVEPOINT intento');
  }
}

test('036 preserva procedencia histórica y restringe estados y duplicados en PostgreSQL sintético', {
  skip: process.env.RUN_SEGUIMIENTO_MP_POSTGRES !== '1',
}, async () => {
  const { Client } = require('pg');
  const url = new URL(process.env.SEGUIMIENTO_MP_TEST_DATABASE_URL);
  assert.ok(['postgres:', 'postgresql:'].includes(url.protocol));
  assert.equal(url.hostname, '127.0.0.1');
  assert.equal(url.pathname, '/cap_seguimiento_mp_test');
  assert.equal(url.search, '');
  assert.equal(url.hash, '');
  assert.ok(url.username);

  const db = new Client({ connectionString: url.toString(), ssl: false, connectionTimeoutMillis: 3000 });
  const schema = `mp_${randomUUID().replaceAll('-', '')}`;
  await db.connect();
  try {
    await db.query('BEGIN');
    await db.query(`CREATE SCHEMA ${schema}; SET LOCAL search_path TO ${schema}, pg_catalog`);
    await db.query(`
      CREATE TABLE usuarios (id INTEGER PRIMARY KEY);
      CREATE TABLE pacientes (id INTEGER PRIMARY KEY, fecha_nacimiento DATE, edad_manual INTEGER);
      CREATE TABLE embarazos (id INTEGER PRIMARY KEY, paciente_id INTEGER NOT NULL REFERENCES pacientes(id));
      CREATE TABLE permisos (codigo TEXT PRIMARY KEY, descripcion TEXT, categoria TEXT);
      INSERT INTO usuarios (id) VALUES (1);
      INSERT INTO pacientes (id, fecha_nacimiento, edad_manual) VALUES (1, '2012-04-10', 14), (2, NULL, NULL);
      INSERT INTO embarazos (id, paciente_id) VALUES (10, 1), (20, 2);
    `);
    await db.query(migration);

    const pacientes = (await db.query(`
      SELECT fecha_nacimiento::text, edad_manual, procedencia_fecha_nacimiento FROM pacientes ORDER BY id
    `)).rows;
    assert.deepEqual(pacientes, [
      { fecha_nacimiento: '2012-04-10', edad_manual: 14, procedencia_fecha_nacimiento: 'desconocida' },
      { fecha_nacimiento: null, edad_manual: null, procedencia_fecha_nacimiento: 'desconocida' },
    ]);
    const { rows: [{ total }] } = await db.query('SELECT COUNT(*)::int AS total FROM seguimientos_mp');
    assert.equal(total, 0);
    await rejectQueryAtSavepoint(db, '23514', `
      UPDATE pacientes SET procedencia_fecha_nacimiento = 'exacta_declarada' WHERE id = 2
    `);

    const creaCaso = `INSERT INTO seguimientos_mp (embarazo_id, detectado_por, via)
      VALUES (10, 1, 'revision_clinica') RETURNING id`;
    const { rows: [{ id }] } = await db.query(creaCaso);
    await rejectQueryAtSavepoint(db, '23505', creaCaso);
    await rejectQueryAtSavepoint(db, '23514', `
      UPDATE seguimientos_mp SET estado_verificacion = 'confirmada', confirmado_por = 1,
        confirmado_en = NOW() WHERE id = $1
    `, [id]);
    await rejectQueryAtSavepoint(db, '23514', `
      UPDATE seguimientos_mp SET aplicabilidad = 'aplica' WHERE id = $1
    `, [id]);
    await rejectQueryAtSavepoint(db, '23503', 'DELETE FROM embarazos WHERE id = 10');

    await db.query(`
      UPDATE seguimientos_mp SET fecha_captacion = '2026-12-10', captacion_documentada_en = NOW(),
        captacion_documentada_por = 1, estado_verificacion = 'confirmada', confirmado_en = NOW(),
        confirmado_por = 1, metodo_verificacion = 'renap', edad_anios = 14, edad_meses = 8,
        edad_dias = 0, aplicabilidad = 'aplica', via = 'umbral_edad', resuelto_en = NOW(),
        resuelto_por = 1 WHERE id = $1
    `, [id]);
    const creaDespacho = `
      INSERT INTO seguimientos_mp_despachos (seguimiento_id, clave_idempotencia, motivo_operativo)
      VALUES ($1, 'seguimiento-mp-sintetico', 'destinatario_sin_configurar') RETURNING estado
    `;
    const { rows: [{ estado }] } = await db.query(creaDespacho, [id]);
    assert.equal(estado, 'pendiente');
    await rejectQueryAtSavepoint(db, '23505', creaDespacho, [id]);
    await rejectQueryAtSavepoint(db, '23514', `
      UPDATE seguimientos_mp_despachos SET estado = 'enviada' WHERE seguimiento_id = $1
    `, [id]);
    await rejectQueryAtSavepoint(db, '23514', `
      UPDATE seguimientos_mp_despachos SET reserva_hasta = NOW() WHERE seguimiento_id = $1
    `, [id]);
    await db.query(`
      UPDATE seguimientos_mp_despachos SET reserva_hasta = NOW() + INTERVAL '5 minutes',
        token_intento = $2, intentos = intentos + 1 WHERE seguimiento_id = $1
    `, [id, randomUUID()]);
    await rejectQueryAtSavepoint(db, '23514', `
      UPDATE seguimientos_mp_despachos SET estado = 'enviada', enviado_en = NOW(),
        id_proveedor = 'proveedor-sintetico' WHERE seguimiento_id = $1
    `, [id]);
    const enviado = (await db.query(`
      UPDATE seguimientos_mp_despachos SET estado = 'enviada', enviado_en = NOW(),
        id_proveedor = 'proveedor-sintetico', reserva_hasta = NULL, token_intento = NULL
      WHERE seguimiento_id = $1 RETURNING estado, intentos
    `, [id])).rows[0];
    assert.deepEqual(enviado, { estado: 'enviada', intentos: 1 });
  } finally {
    try {
      await db.query('ROLLBACK');
    } finally {
      await db.end();
    }
  }
});
