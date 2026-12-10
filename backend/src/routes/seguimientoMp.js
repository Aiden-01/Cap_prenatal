const express = require('express');
const { asyncHandler } = require('../middleware/asyncHandler');
const { authMiddleware } = require('../middleware/auth');
const { cargarPermisos, verificarPermiso } = require('../middleware/permisos');
const { validateBody, validateParams, validateQuery } = require('../middleware/validate');
const { HttpError } = require('../utils/httpError');
const {
  pacienteMpParamsSchema,
  embarazoMpParamsSchema,
  sinConsultaMpSchema,
  referenciaCorreoMpSchema,
  paginaMpSchema,
  verificacionMpSchema,
  registrarNumeroMpSchema,
  rectificacionMpSchema,
} = require('../validations/seguimientoMp.schemas');

const exigirConfirmar = verificarPermiso('seguimiento_mp.confirmar');

function permitirConsultarVerificacion(req, res, next) {
  if (req.usuario.permisos.includes('seguimiento_mp.revisar_clinicamente')) return next();
  return exigirConfirmar(req, res, next);
}

function createSeguimientoMpRouter({
  service = require('../services/seguimientoMpService'),
  authenticate = authMiddleware,
  loadPermissions = cargarPermisos,
} = {}) {
  const router = express.Router();
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    return next();
  });
  router.use(authenticate, loadPermissions, verificarPermiso('pacientes.ver'), verificarPermiso('seguimiento_mp.ver'));

  router.get('/pendientes', validateQuery(paginaMpSchema), asyncHandler(async (req, res) => (
    res.json(await service.listarPendientes({ tipo: 'numero', ...req.query }))
  )));

  router.get('/por-verificar', permitirConsultarVerificacion,
    validateQuery(paginaMpSchema), asyncHandler(async (req, res) => (
      res.json(await service.listarPendientes({ tipo: 'verificacion', ...req.query }))
    )));

  router.get('/revision-clinica', verificarPermiso('seguimiento_mp.revisar_clinicamente'),
    validateQuery(paginaMpSchema), asyncHandler(async (req, res) => (
      res.json(await service.listarPendientes({ tipo: 'revision_clinica', ...req.query }))
    )));

  router.post('/referencias', validateQuery(sinConsultaMpSchema), validateBody(referenciaCorreoMpSchema),
    asyncHandler(async (req, res) => (
      res.json(await service.resolverReferenciaCorreo({ referencia: req.body.referencia, req }))
    )));

  router.get('/pacientes/:pacienteId', validateParams(pacienteMpParamsSchema),
    validateQuery(sinConsultaMpSchema), asyncHandler(async (req, res) => (
      res.json(await service.listarPorPaciente({ ...req.params, req }))
    )));

  const embarazo = '/pacientes/:pacienteId/embarazos/:embarazoId';
  router.get(`${embarazo}/historial`, verificarPermiso('seguimiento_mp.ver_historial'),
    validateParams(embarazoMpParamsSchema), validateQuery(paginaMpSchema), asyncHandler(async (req, res) => (
      res.json(await service.listarHistorial({ ...req.params, ...req.query }))
    )));

  router.post(`${embarazo}/verificacion`, validateParams(embarazoMpParamsSchema),
    validateQuery(sinConsultaMpSchema), validateBody(verificacionMpSchema), asyncHandler(async (req, res) => (
      res.json(await service.registrarVerificacion({ ...req.params, body: req.body, req }))
    )));

  router.put(`${embarazo}/numero`, verificarPermiso('seguimiento_mp.registrar_numero'),
    validateParams(embarazoMpParamsSchema), validateQuery(sinConsultaMpSchema), validateBody(registrarNumeroMpSchema),
    asyncHandler(async (req, res) => res.json(await service.registrarNumero({ ...req.params, body: req.body, req }))));

  router.post(`${embarazo}/rectificaciones`, verificarPermiso('seguimiento_mp.corregir'),
    validateParams(embarazoMpParamsSchema), validateQuery(sinConsultaMpSchema), validateBody(rectificacionMpSchema),
    asyncHandler(async (req, res) => res.json(await service.rectificar({ ...req.params, body: req.body, req }))));

  router.use((_req, _res, next) => next(new HttpError(404, 'Ruta no encontrada', { code: 'ROUTE_NOT_FOUND' })));
  return router;
}

module.exports = { createSeguimientoMpRouter };
