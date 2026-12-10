const test = require('node:test');
const assert = require('node:assert/strict');
const { leerConfiguracionCorreoMp } = require('../src/config/seguimientoMpEmail');
const { crearCorreoSeguimientoMp } = require('../src/services/seguimientoMpEmailTemplate');
const policy = require('../../n8n/email-senders.json');

const origen = 'https://cap.example.invalid';
const destinatario = 'salud-reproductiva@example.invalid';
const referencia = '8d6d72ad-99fb-46ac-8b8c-465c24b105f0';

test('correo MP exige un buzón dedicado y un origen HTTPS ya permitido por la aplicación', () => {
  const config = { CAP_MP_APP_ORIGIN: origen, FRONTEND_URL: 'http://127.0.0.1:5173, ' + origen };
  for (const buzón of [undefined, '', 'uno@example.invalid, dos@example.invalid', 'Nombre <uno@example.invalid>']) {
    assert.equal(leerConfiguracionCorreoMp({ ...config, CAP_MP_RECIPIENT: buzón }).destinatario, null);
  }
  for (const candidato of [undefined, 'http://cap.example.invalid', `${origen}/redirigir`, `${origen}?dato=1`, `${origen}#fragmento`, 'https://otro.example.invalid', 'https://a:b@cap.example.invalid']) {
    const resultado = leerConfiguracionCorreoMp({ ...config, CAP_MP_RECIPIENT: destinatario, CAP_MP_APP_ORIGIN: candidato });
    assert.equal(resultado.destinatario, null);
    assert.ok(resultado.motivoOperativo);
  }
  assert.deepEqual(leerConfiguracionCorreoMp({ ...config, CAP_MP_RECIPIENT: ` ${destinatario} ` }), {
    destinatario, origen, motivoOperativo: null,
  });
});

test('la plantilla prepara un correo determinista con remitente autorizado y sin datos del expediente', () => {
  const entrada = {
    destinatario, origen, referencia,
    paciente: { id: 222, nombre: 'Nombre sintético', cui: '0090012700036', telefono: '50009999' },
    embarazoId: 91, numero_mp: 'MP-SINT-54', token: 'token-sintetico-que-no-debe-aparecer',
  };
  const correo = crearCorreoSeguimientoMp(entrada);
  assert.deepEqual(correo, crearCorreoSeguimientoMp(entrada));
  assert.deepEqual(Object.keys(correo).sort(), ['from', 'html', 'subject', 'tags', 'text', 'to']);
  assert.equal(correo.from, policy.identities.TECHNICAL.from);
  assert.deepEqual(correo.to, [destinatario]);
  assert.equal(correo.subject, 'Alerta prioritaria | Seguimiento institucional');
  const href = `${origen}/seguimiento-mp/expediente#${referencia}`;
  assert.ok(correo.html.includes(`href="${href}"`));
  assert.ok(correo.text.includes(href));
  assert.deepEqual(correo.tags, [{ name: 'origen', value: 'seguimiento_mp' }, { name: 'referencia', value: referencia }]);
  const serializado = JSON.stringify(correo);
  for (const dato of ['Nombre sintético', '0090012700036', '50009999', 'MP-SINT-54', entrada.token, '/pacientes/222', 'embarazo_id=', 'attachments']) {
    assert.ok(!serializado.includes(dato));
  }
  assert.throws(() => crearCorreoSeguimientoMp({ ...entrada, referencia: '../pacientes/222' }), /Referencia de seguimiento inválida/);
  assert.throws(() => crearCorreoSeguimientoMp({ ...entrada, origen: 'http://cap.example.invalid' }), /Origen de expediente inválido/);
});
