const { z, requiredPastOrTodayDate } = require('./common.schemas');

const enteroPositivo = z.number().int().min(1).max(2147483647);
const versionInicial = z.number().int().min(0).max(2147483647);
const enteroUrl = z.union([
  enteroPositivo,
  z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(enteroPositivo),
]);

const fechaCaptacionSchema = requiredPastOrTodayDate.refine(
  value => !value.startsWith('0000'), 'Debe ser una fecha válida'
);
const numeroMpSchema = z.string()
  .refine(value => !/[\p{Cc}\p{Cf}]/u.test(value), 'El número contiene caracteres no admitidos')
  .pipe(z.string().trim().min(1).max(120)
    .regex(/^[\p{L}\p{M}\p{N} ._/():#-]+$/u, 'El número contiene caracteres no admitidos')
    .regex(/[\p{L}\p{N}]/u, 'El número debe contener letras o dígitos'));

const pacienteMpParamsSchema = z.strictObject({ pacienteId: enteroUrl });
const embarazoMpParamsSchema = z.strictObject({ pacienteId: enteroUrl, embarazoId: enteroUrl });
const sinConsultaMpSchema = z.strictObject({});
const referenciaCorreoMpSchema = z.strictObject({ referencia: z.uuidv4() });
const paginaMpSchema = z.strictObject({
  pagina: enteroUrl.pipe(z.number().max(100000)).default(1),
  limite: enteroUrl.pipe(z.number().max(100)).default(20),
});

const cuerpoVerificacion = {
  version: versionInicial,
  fecha_captacion: fechaCaptacionSchema.optional(),
  accion: z.enum(['dejar_pendiente', 'confirmar']),
  via: z.literal('revision_clinica').optional(),
  aplicabilidad: z.enum(['aplica', 'no_aplica']).optional(),
  renap_confirmado: z.literal(true).optional(),
  numero_mp: numeroMpSchema.optional(),
};

function validarDecision(body, ctx) {
  const confirmar = body.accion === 'confirmar';
  const requiereAplicabilidad = confirmar && body.via === 'revision_clinica';
  if (confirmar !== (body.renap_confirmado === true)) {
    ctx.addIssue({ code: 'custom', path: ['renap_confirmado'],
      message: confirmar ? 'Se requiere confirmar la verificación con RENAP' : 'Solo se admite al confirmar' });
  }
  if (requiereAplicabilidad !== (body.aplicabilidad !== undefined)) {
    ctx.addIssue({ code: 'custom', path: ['aplicabilidad'],
      message: requiereAplicabilidad ? 'Seleccione el resultado de la revisión clínica' : 'Solo se admite al confirmar una revisión clínica' });
  }
  if (body.numero_mp !== undefined && (!confirmar || body.aplicabilidad === 'no_aplica')) {
    ctx.addIssue({ code: 'custom', path: ['numero_mp'], message: 'Solo se admite en un caso confirmado aplicable' });
  }
}

const verificacionMpSchema = z.strictObject({ version_paciente: enteroPositivo, ...cuerpoVerificacion })
  .superRefine(validarDecision);
const verificacionMpExpedienteSchema = z.strictObject(cuerpoVerificacion).superRefine(validarDecision);

const registrarNumeroMpSchema = z.strictObject({
  version: enteroPositivo,
  numero_mp: numeroMpSchema,
  motivo: z.enum(['error_captura', 'actualizacion_institucional']).optional(),
});

const rectificacionMpSchema = z.strictObject({
  version: enteroPositivo,
  accion: z.enum(['invalidar', 'rectificar_captacion', 'reabrir_verificacion']),
  motivo: z.enum(['error_captura', 'evidencia_actualizada', 'registro_duplicado']),
  fecha_captacion: fechaCaptacionSchema.optional(),
}).superRefine((body, ctx) => {
  const rectificarCaptacion = body.accion === 'rectificar_captacion';
  if (rectificarCaptacion !== (body.fecha_captacion !== undefined)) {
    ctx.addIssue({ code: 'custom', path: ['fecha_captacion'],
      message: rectificarCaptacion ? 'Se requiere la fecha de captación documentada' : 'Solo se admite al rectificar la captación' });
  }
});

module.exports = {
  fechaCaptacionSchema,
  pacienteMpParamsSchema,
  embarazoMpParamsSchema,
  sinConsultaMpSchema,
  referenciaCorreoMpSchema,
  paginaMpSchema,
  verificacionMpSchema,
  verificacionMpExpedienteSchema,
  registrarNumeroMpSchema,
  rectificacionMpSchema,
};
