// @vitest-environment jsdom
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ToastContext } from '../src/context/ToastContext.js';
import { ChatbotScreenProvider } from '../src/context/ChatbotScreenContext.jsx';
import api from '../src/api/axios.js';
import NuevaPaciente from '../src/pages/NuevaPaciente.jsx';
import { getGuatemalaDateInputValue } from '../src/utils/guatemalaTime.js';
import { evaluarEdadInstitucional } from '../src/utils/seguimientoMpEdad.js';

const auth = vi.hoisted(() => ({ usuario: null }));
vi.mock('../src/hooks/useAuth.js', () => ({ useAuth: () => auth }));

const hoy = getGuatemalaDateInputValue();
const anio = Number(hoy.slice(0, 4));
const nacimiento = `${anio - 12}-03-11`;
const nacimientoCorregido = `${anio - 13}-04-10`;
const toast = vi.fn();

function mount(path = '/nuevo') {
  return render(
    <ToastContext.Provider value={toast}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/nuevo" element={<ChatbotScreenProvider><NuevaPaciente /></ChatbotScreenProvider>} />
          <Route path="/pacientes/:id/editar" element={<ChatbotScreenProvider><NuevaPaciente /></ChatbotScreenProvider>} />
          <Route path="/pacientes/:id" element={<p>Expediente sintético</p>} />
          <Route path="/dashboard" element={<p>Inicio sintético</p>} />
        </Routes>
      </MemoryRouter>
    </ToastContext.Provider>,
  );
}

function prepararPaciente() {
  fireEvent.change(document.querySelector('[name="no_expediente"]'), { target: { value: 'SYN-EDAD' } });
  fireEvent.click(screen.getByRole('tab', { name: /Paciente/ }));
  fireEvent.change(document.querySelector('[name="nombres"]'), { target: { value: 'Paciente sintética' } });
  fireEvent.change(document.querySelector('[name="apellidos"]'), { target: { value: 'Caso de prueba' } });
}

function cambiarFecha(valor) {
  const input = screen.getByLabelText('Fecha de Nacimiento');
  fireEvent.change(input, { target: { value: valor } });
  return input;
}

function enviarAlta() {
  fireEvent.click(screen.getByRole('tab', { name: /Confirmar/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Registrar paciente' }));
}

function confirmarModal() {
  const modal = screen.getByRole('dialog', { name: 'Verificación de edad requerida' });
  fireEvent.click(within(modal).getByRole('button', { name: 'Edad correcta' }));
}

beforeEach(() => {
  auth.usuario = { id: 1, permisos: ['pacientes.crear', 'pacientes.ver', 'pacientes.editar', 'seguimiento_mp.ver', 'seguimiento_mp.confirmar'] };
  toast.mockClear();
  vi.spyOn(api, 'get').mockResolvedValue({ data: [] });
  vi.spyOn(api, 'post').mockResolvedValue({ data: { id: 41 } });
  vi.spyOn(api, 'put').mockResolvedValue({ data: { version: 8 } });
});

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

test('la regla civil distingue la víspera de los 177 meses y nunca clasifica una fecha estimada como exacta', () => {
  const base = { fechaNacimiento: '2012-03-10', procedencia: 'exacta_declarada', hoyGuatemala: '2026-12-15' };
  assert.equal(evaluarEdadInstitucional({ ...base, fechaCaptacion: '2026-12-09' }).resultado, 'bajo_umbral');
  assert.equal(evaluarEdadInstitucional({ ...base, fechaCaptacion: '2026-12-10' }).resultado, 'alcanza_umbral');
  assert.equal(evaluarEdadInstitucional({ ...base, procedencia: 'estimada' }).resultado, 'requiere_verificacion');
});

test('abre el modal al terminar la fecha y Revisar devuelve el foco conservando el formulario', async () => {
  mount();
  prepararPaciente();
  const input = cambiarFecha(nacimiento);
  const modal = screen.getByRole('dialog', { name: 'Verificación de edad requerida' });
  assert.match(within(modal).getByText(/Edad cronológica calculada/).textContent, /años y \d+ mes(?:es)?/);
  assert.deepEqual(within(modal).getAllByRole('button').map(button => button.textContent.trim()), ['Revisar', 'Edad correcta']);
  fireEvent.click(within(modal).getByRole('button', { name: 'Revisar' }));
  await waitFor(() => assert.equal(document.activeElement, input));
  assert.equal(input.value, nacimiento);
  assert.equal(document.querySelector('[name="nombres"]').value, 'Paciente sintética');
  fireEvent.change(document.querySelector('[name="nombres"]'), { target: { value: 'Otro nombre sintético' } });
  fireEvent.click(screen.getByRole('tab', { name: /Confirmar/ }));
  fireEvent.click(screen.getByRole('tab', { name: /Paciente/ }));
  assert.equal(screen.queryByRole('dialog', { name: 'Verificación de edad requerida' }), null);
  assert.equal(api.post.mock.calls.length, 0);
});

test('Edad correcta solo revisa la captura y el guardado sin RENAP crea un pendiente sin número', async () => {
  mount();
  prepararPaciente();
  cambiarFecha(nacimiento);
  confirmarModal();
  assert.equal(api.post.mock.calls.length, 0);
  assert.ok(screen.getByText(/número de caso del Ministerio Público podrá registrarse después/));
  enviarAlta();
  await waitFor(() => assert.equal(api.post.mock.calls.length, 1));
  const [path, payload] = api.post.mock.calls[0];
  assert.equal(path, '/pacientes');
  assert.equal(payload.procedencia_fecha_nacimiento, 'exacta_declarada');
  assert.deepEqual(payload.seguimiento_mp, { version: 0, accion: 'dejar_pendiente' });
});

test('la atestación expresa con captación se confirma al guardar y el cambio de fecha la invalida', async () => {
  mount();
  prepararPaciente();
  cambiarFecha(nacimiento);
  confirmarModal();
  fireEvent.change(screen.getByLabelText('Fecha de captación documentada'), { target: { value: hoy } });
  confirmarModal();
  fireEvent.click(screen.getByLabelText(/Verifiqué la fecha de nacimiento con información oficial del RENAP/));
  assert.ok(screen.getByText('Se notificará a la Encargada de Salud Reproductiva al guardar correctamente el expediente.'));
  cambiarFecha(nacimientoCorregido);
  confirmarModal();
  const renap = screen.getByLabelText(/Verifiqué la fecha de nacimiento con información oficial del RENAP/);
  assert.equal(renap.checked, false);
  fireEvent.click(renap);
  enviarAlta();
  await waitFor(() => assert.equal(api.post.mock.calls.length, 1));
  const payload = api.post.mock.calls[0][1];
  assert.equal(payload.fecha_nacimiento, nacimientoCorregido);
  assert.deepEqual(payload.seguimiento_mp, { version: 0, fecha_captacion: hoy, accion: 'confirmar', renap_confirmado: true });
});

test('edad manual o desconocida permite continuar sin confirmar la edad documental', async () => {
  mount();
  prepararPaciente();
  assert.ok(screen.getByText(/edad estimada o de origen desconocido requiere verificación documental/));
  fireEvent.change(screen.getByLabelText('Edad'), { target: { value: '14' } });
  assert.equal(screen.queryByRole('dialog', { name: 'Verificación de edad requerida' }), null);
  enviarAlta();
  await waitFor(() => assert.equal(api.post.mock.calls.length, 1));
  const payload = api.post.mock.calls[0][1];
  assert.equal(payload.procedencia_fecha_nacimiento, 'estimada');
  assert.deepEqual(payload.seguimiento_mp, { version: 0, accion: 'dejar_pendiente' });
});

test('un alta sin fecha exacta omite una captación futura y conserva el seguimiento pendiente', async () => {
  mount();
  prepararPaciente();
  fireEvent.change(screen.getByLabelText('Fecha de captación documentada'), {
    target: { value: `${anio + 1}-01-01` },
  });
  assert.ok(screen.getByText(/Revise la fecha de captación/));
  enviarAlta();
  await waitFor(() => assert.equal(api.post.mock.calls.length, 1));
  const payload = api.post.mock.calls[0][1];
  assert.equal(payload.procedencia_fecha_nacimiento, 'desconocida');
  assert.deepEqual(payload.seguimiento_mp, { version: 0, accion: 'dejar_pendiente' });
});

test('la captación documentada puede activar el aviso aunque se haya alcanzado el umbral hoy', () => {
  mount();
  prepararPaciente();
  cambiarFecha(`${anio - 16}-01-01`);
  assert.equal(screen.queryByRole('dialog', { name: 'Verificación de edad requerida' }), null);
  fireEvent.change(screen.getByLabelText('Fecha de captación documentada'), {
    target: { value: `${anio - 2}-06-15` },
  });
  assert.ok(screen.getByRole('dialog', { name: 'Verificación de edad requerida' }));
});

test('un usuario sin permiso documental puede revisar visualmente y guardar atención con el caso pendiente', async () => {
  auth.usuario = { id: 2, permisos: ['pacientes.crear'] };
  mount();
  prepararPaciente();
  cambiarFecha(nacimiento);
  confirmarModal();
  fireEvent.change(screen.getByLabelText('Fecha de captación documentada'), { target: { value: hoy } });
  confirmarModal();
  assert.equal(screen.queryByLabelText(/información oficial del RENAP/), null);
  enviarAlta();
  await waitFor(() => assert.equal(api.post.mock.calls.length, 1));
  assert.deepEqual(api.post.mock.calls[0][1].seguimiento_mp, { version: 0, fecha_captacion: hoy, accion: 'dejar_pendiente' });
});

test('corregir la fecha exacta de un embarazo cerrado conserva su procedencia sin adjuntar una decisión a otro estado', async () => {
  const paciente = { id: 41, no_expediente: 'SYN-CERRADO', nombres: 'Registro', apellidos: 'Sintético', version: 7,
    fecha_nacimiento: nacimiento, procedencia_fecha_nacimiento: 'exacta_declarada' };
  api.get.mockImplementation(async (url) => {
    if (url === '/pacientes/41') return { data: paciente };
    if (url === '/pacientes/41/completitud') throw Object.assign(new Error('Sin embarazo activo'), { response: { status: 404 } });
    return { data: [] };
  });
  mount('/pacientes/41/editar');
  await waitFor(() => assert.equal(document.querySelector('[name="no_expediente"]').value, paciente.no_expediente));
  fireEvent.click(screen.getByRole('tab', { name: /Paciente/ }));
  cambiarFecha(nacimientoCorregido);
  confirmarModal();
  await screen.findByText(/Consulte el seguimiento del embarazo correspondiente/);
  fireEvent.click(screen.getByRole('tab', { name: /Confirmar/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
  await waitFor(() => assert.equal(api.put.mock.calls.length, 1));
  const payload = api.put.mock.calls[0][1];
  assert.equal(payload.fecha_nacimiento, nacimientoCorregido);
  assert.equal(payload.procedencia_fecha_nacimiento, 'exacta_declarada');
  assert.equal(payload.seguimiento_mp, undefined);
});
