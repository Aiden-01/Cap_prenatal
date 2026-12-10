const { z } = require('zod');

const reclamarDespachoMpSchema = z.strictObject({});
const resultadoDespachoMpSchema = z.strictObject({
  claveIdempotencia: z.string().regex(/^seguimiento-mp\/[1-9]\d{0,18}$/),
  token: z.string().regex(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/),
  estado: z.enum(['aceptada', 'temporal', 'definitiva', 'incierta']),
  idProveedor: z.string().regex(/^[A-Za-z0-9_-]{1,160}$/).optional(),
}).refine(datos => (datos.estado === 'aceptada') === (datos.idProveedor !== undefined));

module.exports = { reclamarDespachoMpSchema, resultadoDespachoMpSchema };
