// Exact routes and the opaque MP reference. Session credentials and patient IDs stay out.
const ALLOWED = new Set(['/dashboard', '/pacientes', '/reportes', '/mapa-riesgo', '/nuevo', '/comunidades', '/usuarios', '/historial']);
export const SEGUIMIENTO_MP_ENLACE = '/seguimiento-mp/expediente';
export const REFERENCIA_MP = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function safeReturn(value) {
  if (typeof value !== 'string') return '/dashboard';
  if (ALLOWED.has(value)) return value;
  const prefix = `${SEGUIMIENTO_MP_ENLACE}#`;
  return value.startsWith(prefix) && REFERENCIA_MP.test(value.slice(prefix.length)) ? value : '/dashboard';
}
