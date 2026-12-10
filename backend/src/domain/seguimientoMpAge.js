const { HttpError } = require('../utils/httpError');
const { getGuatemalaDateInputValue } = require('../utils/guatemalaTime');

const MESES_UMBRAL = 14 * 12 + 9;
const MILISEGUNDOS_DIA = 24 * 60 * 60 * 1000;
const PROCEDENCIAS = new Set(['exacta_declarada', 'estimada', 'desconocida', 'legado_sin_verificar']);

function fechaCivil(valor) {
  if (typeof valor !== 'string' || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(valor)) return null;
  const fecha = new Date(`${valor}T00:00:00Z`);
  if (Number.isNaN(fecha.getTime()) || fecha.toISOString().slice(0, 10) !== valor) return null;
  return fecha;
}

function aniversarioMensual(nacimiento, meses) {
  const fecha = new Date(nacimiento.getTime());
  fecha.setUTCMonth(nacimiento.getUTCMonth() + meses + 1, 0);
  fecha.setUTCDate(Math.min(nacimiento.getUTCDate(), fecha.getUTCDate()));
  return fecha;
}

function evaluarEdadInstitucional({
  fechaNacimiento,
  procedencia,
  fechaReferencia,
  hoyGuatemala = getGuatemalaDateInputValue(),
} = {}) {
  const referencia = fechaCivil(fechaReferencia);
  const hoy = fechaCivil(hoyGuatemala);
  if (!referencia || !hoy || referencia > hoy) {
    throw new HttpError(400, 'La fecha de captación debe ser válida y no futura en Guatemala.', {
      code: 'FECHA_CAPTACION_MP_INVALIDA',
    });
  }
  if (procedencia != null && !PROCEDENCIAS.has(procedencia)) {
    throw new HttpError(400, 'La procedencia de la fecha de nacimiento no es válida.', {
      code: 'PROCEDENCIA_NACIMIENTO_MP_INVALIDA',
    });
  }
  if (procedencia !== 'exacta_declarada') return { resultado: 'requiere_verificacion', edad: null };

  const nacimiento = fechaCivil(fechaNacimiento);
  if (!nacimiento || nacimiento > referencia) {
    throw new HttpError(400, 'La fecha de nacimiento exacta debe ser válida y no posterior a la captación.', {
      code: 'FECHA_NACIMIENTO_MP_INVALIDA',
    });
  }

  let meses = (referencia.getUTCFullYear() - nacimiento.getUTCFullYear()) * 12
    + referencia.getUTCMonth() - nacimiento.getUTCMonth();
  let aniversario = aniversarioMensual(nacimiento, meses);
  if (aniversario > referencia) {
    meses -= 1;
    aniversario = aniversarioMensual(nacimiento, meses);
  }

  return {
    resultado: meses < MESES_UMBRAL ? 'bajo_umbral' : 'alcanza_umbral',
    edad: {
      anios: Math.floor(meses / 12),
      meses: meses % 12,
      dias: (referencia.getTime() - aniversario.getTime()) / MILISEGUNDOS_DIA,
    },
  };
}

module.exports = { evaluarEdadInstitucional };
