const { z } = require('zod');

function origenHttps(valor) {
  if (!valor) return null;
  try {
    const url = new URL(valor);
    if (url.protocol !== 'https:' || url.username || url.password
      || ![url.origin, `${url.origin}/`].includes(valor)) return null;
    return url.origin;
  } catch {
    return null;
  }
}

function leerConfiguracionCorreoMp(env = process.env) {
  const valor = env.CAP_MP_RECIPIENT?.trim();
  if (!valor) return { destinatario: null, origen: null, motivoOperativo: 'destinatario_sin_configurar' };

  const destinatario = z.email().max(254).safeParse(valor);
  if (!destinatario.success) return { destinatario: null, origen: null, motivoOperativo: 'destinatario_invalido' };

  const origen = origenHttps(env.CAP_MP_APP_ORIGIN?.trim());
  const permitidos = (env.FRONTEND_URL ?? '').split(',').map((value) => origenHttps(value.trim()));
  if (!origen || !permitidos.includes(origen)) {
    return { destinatario: null, origen: null, motivoOperativo: 'origen_expediente_no_configurado_o_invalido' };
  }
  return { destinatario: destinatario.data, origen, motivoOperativo: null };
}

module.exports = { leerConfiguracionCorreoMp };
