const fs = require('node:fs');
const path = require('node:path');
const { applyEmailPolicy, validateDirectory, MP_WORKFLOW } = require('./n8n-email-policy');

const ROOT = path.resolve(__dirname, '..');
const WORKFLOWS = Object.freeze({
  'recordatorio-citas-resend-v1.json': 'CAP_NOTIFICATION_RECIPIENT',
  'seguimiento-inasistencias-resend-v1.json': 'CAP_NOTIFICATION_RECIPIENT',
  'censo-primer-control-26-25-resend-v1.json': 'CAP_NOTIFICATION_RECIPIENT',
  'censo-primer-control-mes-cerrado-resend-v1.json': 'CAP_NOTIFICATION_RECIPIENT',
  'seguimiento-tdap-el-chal-resend-v1.json': 'CAP_TDAP_RECIPIENT',
  'watchdog-calidad-datos-resend-v1.json': 'CAP_WATCHDOG_RECIPIENT',
  'monitoreo-respaldos-externos-v1.json': null,
  [MP_WORKFLOW]: null,
});
const BASE_URL = 'http://backend:3001';
const PROFILES = Object.freeze({
  'production-host': 'http://127.0.0.1:3335',
  local: 'http://127.0.0.1:3001',
});
const FALLBACK = 'responsable@example.invalid';
const EMAIL = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;

function recipientFor(name, environment) {
  const recipient = (environment[name] || '').trim();
  if (!recipient) return FALLBACK;
  if (!EMAIL.test(recipient) || /\.{2}|\.\-|\-\./.test(recipient)) {
    throw new Error(`Destinatario inválido: ${name}`);
  }
  return recipient;
}

function renderWorkflow(workflow, filename, profile, environment = {}) {
  if (!Object.hasOwn(PROFILES, profile)) throw new Error('Perfil inválido');
  applyEmailPolicy(workflow, filename);
  const variable = WORKFLOWS[filename];
  if (!Object.hasOwn(WORKFLOWS, filename)) throw new Error('Workflow no permitido');
  const rendered = structuredClone(workflow);
  applyEmailPolicy(rendered, filename, true);
  const recipientFromMpClaim = filename === MP_WORKFLOW;
  if (variable === null && !recipientFromMpClaim) {
    if (rendered.active !== false || rendered.nodes.find(node => node.type === 'n8n-nodes-resend.resend')?.parameters.to !== '={{ $json.recipient }}') {
      throw new Error(`Workflow técnico inconsistente: ${filename}`);
    }
    return rendered;
  }
  const backend = PROFILES[profile];
  const recipient = recipientFromMpClaim ? null : recipientFor(variable, environment);
  const mpOperations = new Set(['/api/automatizaciones/seguimiento-mp/reclamar', '/api/automatizaciones/seguimiento-mp/resultado']);
  let requests = 0;
  let deliveries = 0;

  for (const node of rendered.nodes) {
    const parameters = node.parameters || {};
    if (typeof parameters.url === 'string' && parameters.url.includes('/api/automatizaciones/') &&
        !parameters.url.startsWith(`${BASE_URL}/api/automatizaciones/`)) {
      throw new Error(`URL M2M inesperada en ${filename}`);
    }
    if (typeof parameters.url === 'string' && parameters.url.startsWith(`${BASE_URL}/api/automatizaciones/`)) {
      const pathname = parameters.url.slice(BASE_URL.length);
      if (recipientFromMpClaim && (!mpOperations.delete(pathname) || parameters.method !== 'POST' ||
          parameters.authentication !== 'genericCredentialType' || parameters.genericAuthType !== 'httpHeaderAuth')) {
        throw new Error(`Operación privada inesperada en ${filename}`);
      }
      parameters.url = backend + pathname;
      requests += 1;
    }
    if (typeof parameters.to === 'string') {
      if (recipientFromMpClaim || parameters.to !== FALLBACK) throw new Error(`Destinatario inesperado en ${filename}`);
      parameters.to = recipient;
      deliveries += 1;
    }
    if (parameters.url === 'https://api.resend.com/emails') {
      if (!recipientFromMpClaim) {
        const marker = `to: ['${FALLBACK}']`;
        if (!parameters.jsonBody.includes(marker)) throw new Error(`Destinatario inesperado en ${filename}`);
        parameters.jsonBody = parameters.jsonBody.replace(marker, `to: ['${recipient}']`);
      }
      deliveries += 1;
    }
  }
  if (!requests || !deliveries || rendered.active !== false || (recipientFromMpClaim && mpOperations.size !== 0)) {
    throw new Error(`Workflow incompleto o activo: ${filename}`);
  }
  return rendered;
}

function main() {
  const profile = process.argv[2];
  if (!Object.hasOwn(PROFILES, profile) || process.argv.length !== 3) {
    throw new Error('Uso: node scripts/render-n8n-workflows.js production-host|local');
  }
  const output = path.join(ROOT, 'n8n', 'generated', profile);
  validateDirectory(path.join(ROOT, 'n8n', 'workflows'));
  const rendered = Object.keys(WORKFLOWS).map((filename) => {
    const input = JSON.parse(fs.readFileSync(path.join(ROOT, 'n8n', 'workflows', filename), 'utf8'));
    return [filename, renderWorkflow(input, filename, profile, process.env)];
  });
  fs.mkdirSync(output, { recursive: true, mode: 0o700 });
  for (const [filename, workflow] of rendered) {
    fs.writeFileSync(path.join(output, filename), `${JSON.stringify(workflow, null, 2)}\n`, { mode: 0o600 });
  }
  process.stdout.write(`Preparados ${rendered.length} workflows en n8n/generated/${profile}.\n`);
}

if (require.main === module) main();

module.exports = { renderWorkflow, recipientFor, WORKFLOWS, PROFILES, FALLBACK };
