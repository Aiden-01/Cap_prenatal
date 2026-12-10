const {
  ConfigError,
  loadEnvironmentFile,
  validateAppConfig,
} = require('./config/env');
const { diagnosticCode } = require('./utils/safeErrorLog');

loadEnvironmentFile();
let config;
try {
  config = validateAppConfig(process.env);
} catch (error) {
  if (error instanceof ConfigError) {
    console.error('Configuracion invalida:', diagnosticCode(error));
    process.exit(1);
  }
  throw error;
}

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');

const authRoutes = require('./routes/auth');
const { createPasswordRecoveryRouter } = require('./routes/accountEmail');
const { createOwnEmailRouter } = require('./routes/ownEmail');
const { createAccountEmailService } = require('./services/accountEmailService');
const { accountEmailDeliveryPath, createAccountEmailTransport } = require('./services/accountEmailTransport');
const usuariosRoutes = require('./routes/usuarios');
const pacientesRoutes = require('./routes/pacientes');
const { createSeguimientoMpRouter } = require('./routes/seguimientoMp');
const { createSeguimientoMpAutomationRouter } = require('./routes/seguimientoMpAutomation');
const citasCalendarioRoutes = require('./routes/citasCalendario');
const reportesRoutes = require('./routes/reportes');
const permisosRoutes = require('./routes/permisos');
const auditoriaRoutes = require('./routes/auditoria');
const mapaRoutes = require('./routes/mapa');
const comunidadesRoutes = require('./routes/comunidades');
const chatbotRoutes = require('./routes/chatbot');
const {
  createAutomatizacionesRouter,
} = require('./routes/automatizaciones');
const pool = require('./db/pool');
const { assertSchemaCompatible } = require('./db/schemaCompatibility');
const { csrfMiddleware } = require('./middleware/auth');
const { errorHandler } = require('./middleware/errorHandler');
const { AppError } = require('./utils/appError');
const { createStrictTrustProxy } = require('./utils/proxyTrust');
const { createCitasMaterializacionRunner } = require('./services/citasMaterializacionRunner');
const { puppeteerBrowserManager } = require('./services/puppeteerBrowserManager');

const app = express();
app.set('trust proxy', createStrictTrustProxy(config.trustedProxyCidrs));
const allowedOrigins = config.frontendOrigins;
const automatizacionesRoutes = createAutomatizacionesRouter({
  config: config.automation,
});
if (config.seguimientoMpAutomation.errorVariable) {
  console.warn('Canal de automatización MP deshabilitado por configuración:', config.seguimientoMpAutomation.errorVariable);
}

function isAllowedDevOrigin(origin) {
  if (config.nodeEnv === 'production') return false;

  try {
    const url = new URL(origin);
    const host = url.hostname;
    const isVitePort = url.port === '5173';
    const isLocalhost = host === 'localhost' || host === '127.0.0.1';
    const isPrivateLan =
      host.startsWith('192.168.')
      || host.startsWith('10.')
      || /^172\.(1[6-9]|2\d|3[0-1])\./.test(host);

    return isVitePort && (isLocalhost || isPrivateLan);
  } catch {
    return false;
  }
}

function isAllowedOrigin(origin) {
  if (!origin) return true;
  return allowedOrigins.includes(origin) || isAllowedDevOrigin(origin);
}

app.use(helmet({
  crossOriginResourcePolicy: false,
}));
app.use('/api/automatizaciones/seguimiento-mp', createSeguimientoMpAutomationRouter({
  config: config.seguimientoMpAutomation,
}));
app.use(
  '/api/automatizaciones',
  express.json({ limit: config.jsonBodyLimit }),
  automatizacionesRoutes
);
app.use(cors({
  origin(origin, callback) {
    if (isAllowedOrigin(origin)) return callback(null, true);
    return callback(new AppError(403, 'Origen no permitido por CORS', { code: 'CORS_FORBIDDEN' }));
  },
  credentials: true,
}));
app.use(express.json({ limit: config.jsonBodyLimit }));
const accountEmailTransport = config.accountEmail.enabled && config.nodeEnv !== 'test'
  ? createAccountEmailTransport(config.accountEmail)
  : null;
const accountEmailService = accountEmailTransport
  ? createAccountEmailService({ secret: config.accountEmail.secret, send: accountEmailTransport.send })
  : null;
if (accountEmailTransport) app.post(accountEmailDeliveryPath + '/:messageId', accountEmailTransport.claim);
app.use('/api/auth/recuperacion', createPasswordRecoveryRouter(config, accountEmailService));
app.use('/api', csrfMiddleware);
app.use('/api/auth/correo', createOwnEmailRouter(accountEmailService));

app.use('/api/auth', authRoutes);
app.use('/api/usuarios', usuariosRoutes);
app.use('/api/permisos', permisosRoutes);
app.use('/api/auditoria', auditoriaRoutes);
app.use('/api/pacientes', pacientesRoutes);
app.use('/api/seguimiento-mp', createSeguimientoMpRouter());
app.use('/api/citas', citasCalendarioRoutes);
app.use('/api/reportes', reportesRoutes);
app.use('/api/mapa', mapaRoutes);
app.use('/api/comunidades', comunidadesRoutes);
app.use('/api/catalogos', require('./routes/catalogos').createCatalogosRouter());
app.use('/api/profesionales', require('./routes/profesionales').createProfesionalesRouter());
app.use('/api/chatbot', chatbotRoutes);

app.get('/api/health', (_, res) => res.json({
  status: 'ok',
  sistema: 'CAP El Chal - Expedientes Prenatales',
  version: '2.1.0',
  timestamp: new Date().toISOString(),
}));

app.use((req, _res, next) => {
  next(new AppError(404, `Ruta ${req.method} ${req.path} no encontrada`, { code: 'ROUTE_NOT_FOUND' }));
});

app.use(errorHandler);

async function startServer() {
  await assertSchemaCompatible(pool);
  const server = app.listen(config.port, '127.0.0.1', () => {
    console.log(`Servidor iniciado en el puerto ${config.port} (${config.nodeEnv})`);
  });
  createCitasMaterializacionRunner().iniciar();
  return server;
}

async function closeServer(server) {
  await new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

function installShutdownHandlers(server) {
  let shutdownPromise = null;
  const shutdown = () => {
    if (!shutdownPromise) {
      shutdownPromise = Promise.allSettled([
        closeServer(server),
        puppeteerBrowserManager.close(),
        pool.end(),
      ]).then((results) => {
        if (results.some((result) => result.status === 'rejected')) process.exitCode = 1;
      });
    }
    return shutdownPromise;
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
  return shutdown;
}

if (require.main === module) {
  startServer().then((server) => {
    installShutdownHandlers(server);
  }).catch(async (error) => {
    console.error('No se pudo iniciar el servidor:', diagnosticCode(error));
    process.exitCode = 1;
    try {
      await Promise.allSettled([pool.end(), puppeteerBrowserManager.close()]);
    } catch (closeError) {
      console.error('No se pudo cerrar PostgreSQL:', diagnosticCode(closeError));
    }
  });
}

module.exports = {
  app,
  installShutdownHandlers,
  startServer,
};
