const express = require('express');
const { createAutomationRateLimiter } = require('../middleware/automationRateLimit');
const {
  createAutomationAuthentication,
  createAutomationEmptyQueryMiddleware,
  createAutomationOriginMiddleware,
} = require('../middleware/automationSecurity');
const { asyncHandler } = require('../middleware/asyncHandler');
const { HttpError } = require('../utils/httpError');
const {
  reclamarDespachoMpSchema,
  resultadoDespachoMpSchema,
} = require('../validations/seguimientoMpAutomation.schemas');

function rutaNoEncontrada(_req, res) {
  return res.status(404).json({ ok: false, message: 'Ruta no encontrada', code: 'ROUTE_NOT_FOUND' });
}

function validarJsonMp(schema) {
  return (req, _res, next) => {
    const validacion = schema.safeParse(req.body);
    if (!req.is('application/json') || !validacion.success) {
      return next(new HttpError(400, 'Solicitud de automatización inválida', { code: 'AUTOMATION_INVALID_REQUEST' }));
    }
    req.body = validacion.data;
    return next();
  };
}

function createSeguimientoMpAutomationRouter({
  config,
  service = require('../services/seguimientoMpDespachosService'),
  resolveOrigin,
} = {}) {
  const router = express.Router();
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    return next();
  });
  if (!config?.active) {
    router.use(rutaNoEncontrada);
    return router;
  }

  router.use(createAutomationOriginMiddleware({ allowedCidrs: config.allowedCidrs, resolveOrigin }));
  router.use(createAutomationRateLimiter({ windowMs: config.rateLimitWindowMs, limit: config.rateLimitMax }));
  router.use(createAutomationAuthentication({ currentHash: config.currentHash, nextHash: config.nextHash }));

  const sinQuery = createAutomationEmptyQueryMiddleware();
  const json = express.json({ limit: '2kb' });
  router.post('/reclamar', sinQuery, json, validarJsonMp(reclamarDespachoMpSchema), asyncHandler(async (_req, res) => {
    const { despacho } = await service.reclamarDespachoMp();
    if (!despacho) return res.json({ despacho: null });
    const { claveIdempotencia, claveProveedor, token, reservaHasta,
      email: { from, to, subject, html, text, tags } } = despacho;
    return res.json({ despacho: {
      claveIdempotencia, claveProveedor, token, reservaHasta, email: { from, to, subject, html, text, tags },
    } });
  }));
  router.post('/resultado', sinQuery, json, validarJsonMp(resultadoDespachoMpSchema), asyncHandler(async (req, res) => {
    const { estado, aplicado } = await service.registrarResultadoDespachoMp(req.body);
    return res.json({ estado, aplicado });
  }));

  router.use(rutaNoEncontrada);
  return router;
}

module.exports = { createSeguimientoMpAutomationRouter };
