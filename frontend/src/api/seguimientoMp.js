import api from './axios';

const base = '/seguimiento-mp';
export const SEGUIMIENTO_MP_ACTUALIZADO = 'cap-seguimiento-mp-actualizado';

export function notificarSeguimientoMpActualizado() {
  window.dispatchEvent(new Event(SEGUIMIENTO_MP_ACTUALIZADO));
}

export function validarNumeroCasoMp(valor) {
  if (typeof valor !== 'string' || /[\p{Cc}\p{Cf}]/u.test(valor)) return null;
  const numero = valor.trim();
  const caracteresPermitidos = /^[\p{L}\p{M}\p{N} ._/():#-]+$/u;
  if (numero.length > 120 || !caracteresPermitidos.test(numero) || !/[\p{L}\p{N}]/u.test(numero)) return null;
  return numero;
}

export async function listarCasosMpPendientes({ pagina = 1, limite = 20, signal } = {}) {
  const { data } = await api.get(`${base}/pendientes`, { params: { pagina, limite }, signal });
  return data;
}

export async function obtenerSeguimientosMp(pacienteId, { signal } = {}) {
  const { data } = await api.get(`${base}/pacientes/${pacienteId}`, { signal });
  return data;
}

function rutaEmbarazo(pacienteId, embarazoId) {
  return `${base}/pacientes/${pacienteId}/embarazos/${embarazoId}`;
}

export async function obtenerHistorialSeguimientoMp(pacienteId, embarazoId, { pagina = 1, limite = 20, signal } = {}) {
  const { data } = await api.get(`${rutaEmbarazo(pacienteId, embarazoId)}/historial`, {
    params: { pagina, limite },
    signal,
  });
  return data;
}

export async function registrarNumeroCasoMp(pacienteId, embarazoId, cuerpo) {
  const { data } = await api.put(`${rutaEmbarazo(pacienteId, embarazoId)}/numero`, cuerpo);
  notificarSeguimientoMpActualizado();
  return data;
}

export async function registrarVerificacionMp(pacienteId, embarazoId, cuerpo) {
  const { data } = await api.post(`${rutaEmbarazo(pacienteId, embarazoId)}/verificacion`, cuerpo);
  notificarSeguimientoMpActualizado();
  return data;
}
