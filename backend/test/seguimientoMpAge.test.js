const test = require('node:test');
const assert = require('node:assert/strict');
const { evaluarEdadInstitucional } = require('../src/domain/seguimientoMpAge');

function desdeCaptacion(fechaNacimiento, fechaReferencia = '2026-12-10') {
  return evaluarEdadInstitucional({
    fechaNacimiento,
    procedencia: 'exacta_declarada',
    fechaReferencia,
    hoyGuatemala: '2027-03-01',
  });
}

test('evalúa el umbral exclusivo y devuelve la edad exacta al captar el embarazo', () => {
  for (const [nacimiento, resultado, edad] of [
    ['2016-12-11', 'bajo_umbral', { anios: 9, meses: 11, dias: 29 }],
    ['2012-04-10', 'bajo_umbral', { anios: 14, meses: 8, dias: 0 }],
    ['2012-03-11', 'bajo_umbral', { anios: 14, meses: 8, dias: 29 }],
    ['2012-03-10', 'alcanza_umbral', { anios: 14, meses: 9, dias: 0 }],
    ['2012-03-09', 'alcanza_umbral', { anios: 14, meses: 9, dias: 1 }],
  ]) {
    assert.deepEqual(desdeCaptacion(nacimiento), { resultado, edad }, nacimiento);
  }
});

test('ajusta el aniversario mensual al último día del mes y contempla años bisiestos', () => {
  assert.deepEqual(desdeCaptacion('2012-05-31', '2027-02-27'), {
    resultado: 'bajo_umbral',
    edad: { anios: 14, meses: 8, dias: 27 },
  });
  assert.deepEqual(desdeCaptacion('2012-05-31', '2027-02-28'), {
    resultado: 'alcanza_umbral',
    edad: { anios: 14, meses: 9, dias: 0 },
  });
  assert.deepEqual(desdeCaptacion('2012-02-29', '2026-02-28').edad, { anios: 14, meses: 0, dias: 0 });
});

test('usa la fecha de captación aunque la fecha local al verificar ya supere el umbral', () => {
  const datos = {
    fechaNacimiento: '2012-03-11',
    procedencia: 'exacta_declarada',
    fechaReferencia: '2026-12-10',
  };
  const alCaptar = evaluarEdadInstitucional({ ...datos, hoyGuatemala: '2026-12-10' });
  const alVerificar = evaluarEdadInstitucional({ ...datos, hoyGuatemala: '2026-12-15' });
  assert.equal(alCaptar.resultado, 'bajo_umbral');
  assert.deepEqual(alVerificar, alCaptar);
});

test('las fechas estimadas e históricas no resuelven la edad institucional', () => {
  for (const procedencia of ['estimada', 'legado_sin_verificar', 'desconocida', null, undefined]) {
    assert.deepEqual(evaluarEdadInstitucional({
      fechaNacimiento: '2012-03-10',
      procedencia,
      fechaReferencia: '2026-12-10',
      hoyGuatemala: '2026-12-10',
    }), { resultado: 'requiere_verificacion', edad: null });
  }
});

test('rechaza fechas civiles inválidas y captaciones futuras respecto del día de Guatemala', () => {
  for (const fechaReferencia of [undefined, '2026-12-11', '2026-02-29', '2026-12-10T00:00:00Z']) {
    assert.throws(() => evaluarEdadInstitucional({ fechaReferencia, hoyGuatemala: '2026-12-10' }), {
      status: 400,
      code: 'FECHA_CAPTACION_MP_INVALIDA',
    });
  }
  for (const fechaNacimiento of [undefined, '2026-12-11', '2011-02-29', '0000-01-01']) {
    assert.throws(() => desdeCaptacion(fechaNacimiento), { status: 400, code: 'FECHA_NACIMIENTO_MP_INVALIDA' });
  }
  assert.throws(() => evaluarEdadInstitucional({
    fechaReferencia: '2026-12-10',
    hoyGuatemala: '2026-12-10',
    procedencia: 'otra',
  }), { status: 400, code: 'PROCEDENCIA_NACIMIENTO_MP_INVALIDA' });
});
