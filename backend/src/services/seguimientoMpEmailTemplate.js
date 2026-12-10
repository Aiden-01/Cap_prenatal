const FROM = 'CAP Prenatal - Sistema <sistema@notificaciones.hercor-nexus.com>';
const SUBJECT = 'Alerta prioritaria | Seguimiento institucional';
const PARRAFOS = [
  'Estimada Encargada de Salud Reproductiva:',
  'Se ha registrado un embarazo que requiere activar la ruta de seguimiento institucional correspondiente.',
  'Se solicita consultar el expediente en CAP Prenatal y realizar las gestiones de notificación ante las autoridades competentes.',
  'Cuando se disponga del número de caso asignado por el Ministerio Público, deberá registrarse en el sistema.',
];
const CTA = 'Consultar expediente';
const PIE = 'CAP Prenatal · Aviso interno para Salud Reproductiva';
const REFERENCIA_MP = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function crearCorreoSeguimientoMp({ destinatario, origen, referencia }) {
  if (!REFERENCIA_MP.test(referencia)) throw new TypeError('Referencia de seguimiento inválida');
  const enlace = new URL(`/seguimiento-mp/expediente#${referencia}`, origen);
  if (enlace.protocol !== 'https:' || enlace.origin !== origen) throw new TypeError('Origen de expediente inválido');
  const href = enlace.href;

  const html = [
    '<!doctype html><html lang="es"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark">',
    `<title>${SUBJECT}</title>`,
    '<style>@media(prefers-color-scheme:dark){.page{background:#151C20!important}.paper{background:#202A2F!important}.ink{color:#E7EEEE!important}.muted{color:#B9CDCD!important}.accent{color:#BFEBE4!important}}</style></head>',
    '<body class="page" bgcolor="#F3F5F5" style="margin:0;padding:0;background:#F3F5F5">',
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:28px 12px">',
    '<!--[if mso]><table role="presentation" width="560"><tr><td><![endif]-->',
    '<table class="paper" role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#FFFFFF" style="max-width:560px;background:#FFFFFF;font-family:Arial,Helvetica,sans-serif">',
    '<tr><td style="padding:26px 24px 0"><p class="accent" style="margin:0;color:#244F52;font-size:15px;font-weight:bold">CAP Prenatal</p></td></tr>',
    '<tr><td class="ink" style="padding:24px;color:#34494C;font-size:15px;line-height:1.55">',
    '<h1 class="ink" style="margin:0 0 18px;color:#182C30;font-size:24px;line-height:1.25">Seguimiento institucional</h1>',
    ...PARRAFOS.map((parrafo) => `<p style="margin:0 0 13px">${parrafo}</p>`),
    '<table role="presentation" cellspacing="0" cellpadding="0"><tr><td bgcolor="#10526B" style="border-radius:6px;background:#10526B">',
    `<a href="${href}" rel="noreferrer" style="display:inline-block;padding:12px 18px;color:#FFFFFF;font-weight:bold;text-decoration:none">${CTA}</a>`,
    '</td></tr></table></td></tr>',
    `<tr><td class="muted" style="padding:0 24px 22px;color:#526363;font-size:12px">${PIE}</td></tr>`,
    '</table><!--[if mso]></td></tr></table><![endif]--></td></tr></table></body></html>',
  ].join('\n');

  return {
    from: FROM,
    to: [destinatario],
    subject: SUBJECT,
    html,
    text: ['CAP Prenatal', '', ...PARRAFOS.flatMap((parrafo) => [parrafo, '']), `${CTA}: ${href}`, '', PIE].join('\n'),
    tags: [{ name: 'origen', value: 'seguimiento_mp' }, { name: 'referencia', value: referencia }],
  };
}

module.exports = { crearCorreoSeguimientoMp };
