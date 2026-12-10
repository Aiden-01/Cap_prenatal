import { getGuatemalaDateInputValue } from "./guatemalaTime";

const MESES_UMBRAL = 14 * 12 + 9;
const MILISEGUNDOS_DIA = 86_400_000;

function fechaCivil(valor) {
  if (typeof valor !== "string" || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(valor)) return null;
  const fecha = new Date(`${valor}T00:00:00Z`);
  return Number.isNaN(fecha.getTime()) || fecha.toISOString().slice(0, 10) !== valor ? null : fecha;
}

function aniversarioMensual(nacimiento, meses) {
  const aniversario = new Date(nacimiento.getTime());
  aniversario.setUTCMonth(nacimiento.getUTCMonth() + meses + 1, 0);
  aniversario.setUTCDate(Math.min(nacimiento.getUTCDate(), aniversario.getUTCDate()));
  return aniversario;
}

export function evaluarEdadInstitucional({
  fechaNacimiento, procedencia, fechaCaptacion, hoyGuatemala = getGuatemalaDateInputValue(),
}) {
  const referencia = fechaCivil(fechaCaptacion || hoyGuatemala);
  const hoy = fechaCivil(hoyGuatemala);
  if (!referencia || !hoy || referencia > hoy) return { resultado: "fecha_invalida", edad: null };
  if (procedencia !== "exacta_declarada") return { resultado: "requiere_verificacion", edad: null };

  const nacimiento = fechaCivil(fechaNacimiento);
  if (!nacimiento || nacimiento > referencia) return { resultado: "fecha_invalida", edad: null };

  let meses = (referencia.getUTCFullYear() - nacimiento.getUTCFullYear()) * 12
    + referencia.getUTCMonth() - nacimiento.getUTCMonth();
  let aniversario = aniversarioMensual(nacimiento, meses);
  if (aniversario > referencia) {
    meses -= 1;
    aniversario = aniversarioMensual(nacimiento, meses);
  }
  return {
    resultado: meses < MESES_UMBRAL ? "bajo_umbral" : "alcanza_umbral",
    edad: {
      anios: Math.floor(meses / 12),
      meses: meses % 12,
      dias: (referencia.getTime() - aniversario.getTime()) / MILISEGUNDOS_DIA,
    },
  };
}

export function crearDecisionSeguimientoMp({
  version, fechaCaptacion, renapConfirmado, fueRevisada, puedeConfirmar, evaluacion,
}) {
  const confirmable = evaluacion.resultado === "bajo_umbral";
  if (!confirmable && evaluacion.resultado !== "requiere_verificacion") return null;
  const captacion = fechaCivil(fechaCaptacion) ? { fecha_captacion: fechaCaptacion } : {};
  if (confirmable && captacion.fecha_captacion && fueRevisada && renapConfirmado && puedeConfirmar) {
    return { version, ...captacion, accion: "confirmar", renap_confirmado: true };
  }
  return { version, ...captacion, accion: "dejar_pendiente" };
}

export function formatearEdadInstitucional({ anios, meses }) {
  return `${anios} ${anios === 1 ? "año" : "años"} y ${meses} ${meses === 1 ? "mes" : "meses"}`;
}
