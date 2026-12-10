const express = require('express');
const {
  listar,
  obtener,
  crear,
  actualizar,
  expedienteCompleto,
  completitudExpediente,
  nuevoEmbarazo,
  pasarAPuerperio,
  cerrarEmbarazo,
} =
  require('../controllers/pacientesController');
const { authMiddleware } = require('../middleware/auth');
const { cargarPermisos, verificarPermiso } = require('../middleware/permisos');
const { validateBody, validateParams, validateQuery } = require('../middleware/validate');
const { pacienteRootIdParam, pacienteIdParam } = require('../validations/common.schemas');
const {
  pacienteCreateSchema,
  pacienteUpdateSchema,
  pacienteListQuerySchema,
  embarazoBodySchema,
  nuevoEmbarazoBodySchema,
} = require('../validations/pacientes.schemas');

// Sub-routers
const controlesRouter    = require('./controles');
const citasRouter        = require('./citas');
const riesgoRouter       = require('./riesgo');
const morbilidadRouter   = require('./morbilidad');
const vacunasRouter      = require('./vacunas');
const pdfRouter          = require('./pdf');
const { createNotasClinicasRouter } = require('./notasClinicas');

const router = express.Router();
router.use(authMiddleware);
router.use(cargarPermisos);

// Rutas de pacientes
router.get('/', verificarPermiso('pacientes.ver'), validateQuery(pacienteListQuerySchema), listar);
router.post('/', verificarPermiso('pacientes.crear'), validateBody(pacienteCreateSchema), crear);
router.get('/:id', verificarPermiso('pacientes.ver'), validateParams(pacienteRootIdParam), obtener);
router.put('/:id', verificarPermiso('pacientes.editar'), validateParams(pacienteRootIdParam), validateBody(pacienteUpdateSchema), actualizar);
router.get('/:id/expediente', verificarPermiso('pacientes.ver'), validateParams(pacienteRootIdParam), expedienteCompleto);
router.get('/:id/completitud', verificarPermiso('pacientes.ver'), validateParams(pacienteRootIdParam), completitudExpediente);
router.post('/:id/embarazos', verificarPermiso('pacientes.editar'), validateParams(pacienteRootIdParam), validateBody(nuevoEmbarazoBodySchema), nuevoEmbarazo);
router.post('/:id/embarazo/puerperio', verificarPermiso('pacientes.editar'), validateParams(pacienteRootIdParam), validateBody(embarazoBodySchema), pasarAPuerperio);
router.post('/:id/embarazo/cerrar', verificarPermiso('pacientes.editar'), validateParams(pacienteRootIdParam), validateBody(embarazoBodySchema), cerrarEmbarazo);

// Sub-rutas anidadas bajo /pacientes/:pacienteId/...
router.use('/:pacienteId/controles', validateParams(pacienteIdParam), controlesRouter);
router.use('/:pacienteId/citas', validateParams(pacienteIdParam), citasRouter);
router.use('/:pacienteId/riesgo', validateParams(pacienteIdParam), riesgoRouter);
router.use('/:pacienteId/morbilidad', validateParams(pacienteIdParam), morbilidadRouter);
router.use('/:pacienteId/vacunas', validateParams(pacienteIdParam), vacunasRouter);
router.use('/:pacienteId/notas-clinicas', validateParams(pacienteIdParam), createNotasClinicasRouter());
router.use('/:pacienteId',             pdfRouter);

module.exports = router;
