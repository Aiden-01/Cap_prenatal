// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ChatbotScreenProvider } from '../src/context/ChatbotScreenContext.jsx';
import { ToastContext } from '../src/context/ToastContext.js';
import api from '../src/api/axios.js';
import ExpedientePaciente from '../src/pages/ExpedientePaciente.jsx';

const auth = vi.hoisted(() => ({ usuario: null }));
vi.mock('../src/hooks/useAuth', () => ({ useAuth: () => auth }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const pacienteId = '41';
const ruta = `/seguimiento-mp/pacientes/${pacienteId}`;
const rutaNumero = `${ruta}/embarazos/2/numero`;
const titulo = 'Pendiente de registrar número de caso del MP';
const casoPendiente = {
  id: '7', embarazo_id: 2, numero_embarazo: 1, estado_verificacion: 'confirmada',
  aplicabilidad: 'aplica', tiene_numero: false, invalidado_en: null, version: 1,
};
const resultadoResuelto = { ...casoPendiente, tiene_numero: true, numero_mp: 'MP-001/2026', version: 2 };

function montar({ permisos = [], casos = [casoPendiente], historial = [], paciente = {}, sinActivo = false } = {}) {
  auth.usuario = { id: 1, rol: 'director', permisos: ['pacientes.ver', ...permisos] };
  const anterior = { id: 2, numero_embarazo: 1, estado: 'cerrado' };
  let actual = sinActivo ? anterior : { id: 3, numero_embarazo: 2, estado: 'activo' };
  let lista = casos;
  const get = vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === ruta) return { data: lista };
    if (url === `${ruta}/embarazos/2/historial`) return { data: historial };
    if (url.endsWith('/vacunas/antecedentes')) return { data: [] };
    return { data: {
      paciente: { id: 41, version: 5, nombres: 'Paciente', apellidos: 'Sintética', ...paciente },
      embarazo_seleccionado: actual, embarazo_actual: actual, embarazos: actual.id === anterior.id ? [anterior] : [actual, anterior],
    } };
  });
  const expediente = render(
    <ToastContext.Provider value={vi.fn()}>
      <MemoryRouter initialEntries={[`/pacientes/${pacienteId}`]}>
        <Routes>
          <Route path="/pacientes/:id" element={<ChatbotScreenProvider><ExpedientePaciente /></ChatbotScreenProvider>} />
        </Routes>
      </MemoryRouter>
    </ToastContext.Provider>,
  );
  return {
    ...expediente, get,
    actualizarCasos: (actualizados) => { lista = actualizados; },
    actualizarEmbarazo: (nuevo) => { actual = nuevo; },
  };
}

async function abrirRegistro() {
  fireEvent.click(await screen.findByRole('button', { name: 'Registrar número de caso' }));
  const dialogo = within(screen.getByRole('dialog', { name: 'Registrar número de caso' }));
  return { input: dialogo.getByLabelText('Número de caso del MP'), guardar: dialogo.getByRole('button', { name: 'Guardar número' }) };
}

test('el banner de un embarazo cerrado persiste al cambiar de pestaña y al abrir otra sesión del expediente', async () => {
  const primeraSesion = montar({ permisos: ['seguimiento_mp.ver'] });
  const banner = await screen.findByRole('heading', { name: titulo });
  expect(screen.getByText('Registre el número de caso asignado por el Ministerio Público cuando esté disponible.')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Consultar embarazo 1' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Registrar número de caso' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /Laboratorios/ }));
  expect(screen.getByRole('heading', { name: titulo })).toBe(banner);
  primeraSesion.unmount();
  montar({ permisos: ['seguimiento_mp.ver'] });
  expect(await screen.findByRole('heading', { name: titulo })).toBeTruthy();
});

test('el rol director y el permiso de registro aislado no habilitan lectura del seguimiento', async () => {
  const { get } = montar({ permisos: ['seguimiento_mp.registrar_numero'] });
  await screen.findByRole('heading', { name: 'Paciente Sintética' });
  expect(screen.queryByRole('heading', { name: titulo })).toBeNull();
  expect(get.mock.calls.some(([url]) => url === ruta)).toBe(false);
});

test('la verificación de edad pendiente se distingue de un número MP pendiente', async () => {
  montar({ permisos: ['seguimiento_mp.ver'], casos: [{ ...casoPendiente, estado_verificacion: 'pendiente', aplicabilidad: 'por_determinar' }] });
  expect(await screen.findByRole('heading', { name: 'Verificación documental de edad pendiente' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: titulo })).toBeNull();
});

test('mantiene el banner al guardar y lo retira solo tras respuesta exitosa, conservando historial autorizado', async () => {
  const historial = [{ id: '16', accion: 'registrar_numero', fecha: '2026-01-10T12:00:00Z', cambios: { nuevos: { numero_mp: resultadoResuelto.numero_mp } } }];
  const { actualizarCasos } = montar({ permisos: ['seguimiento_mp.ver', 'seguimiento_mp.registrar_numero', 'seguimiento_mp.ver_historial'], historial });
  let confirmar;
  const put = vi.spyOn(api, 'put').mockReturnValue(new Promise((resolve) => { confirmar = resolve; }));
  const { input, guardar } = await abrirRegistro();
  expect(document.activeElement).toBe(input);
  fireEvent.change(input, { target: { value: '  MP-001/2026  ' } });
  fireEvent.click(guardar);
  fireEvent.submit(input.form);
  expect(put).toHaveBeenCalledTimes(1);
  expect(put).toHaveBeenCalledWith(rutaNumero, { version: 1, numero_mp: 'MP-001/2026' });
  expect(screen.getByRole('heading', { name: titulo })).toBeTruthy();

  actualizarCasos([resultadoResuelto]);
  await act(async () => confirmar({ data: resultadoResuelto }));
  expect(await screen.findByText('Número de caso registrado correctamente.')).toBeTruthy();
  expect(screen.queryByRole('heading', { name: titulo })).toBeNull();
  fireEvent.click(screen.getByText('Historial de seguimiento MP'));
  fireEvent.click(screen.getByText('Historial del embarazo 1'));
  expect(await screen.findByText('Número registrado: MP-001/2026')).toBeTruthy();
});

test('valida formato y conserva el pendiente y su borrador ante error de servidor', async () => {
  montar({ permisos: ['seguimiento_mp.ver', 'seguimiento_mp.registrar_numero'] });
  const put = vi.spyOn(api, 'put').mockRejectedValue({ response: { status: 500, data: { message: 'No se pudo guardar el número.' } } });
  const { input, guardar } = await abrirRegistro();
  fireEvent.change(input, { target: { value: '///' } });
  fireEvent.click(guardar);
  expect(await screen.findByText(/Ingrese un número de caso válido/)).toBeTruthy();
  expect(put).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: 'MP-002.2026' } });
  fireEvent.click(guardar);
  expect((await screen.findByRole('alert')).textContent).toContain('No se pudo guardar el número.');
  expect(input.value).toBe('MP-002.2026');
  expect(screen.getByRole('heading', { name: titulo })).toBeTruthy();
});

test('ante 409 conserva el borrador y reintenta únicamente con la versión actualizada', async () => {
  const { actualizarCasos } = montar({ permisos: ['seguimiento_mp.ver', 'seguimiento_mp.registrar_numero'] });
  const put = vi.spyOn(api, 'put').mockImplementationOnce(async () => {
    actualizarCasos([{ ...casoPendiente, version: 2 }]);
    throw { response: { status: 409 } };
  }).mockImplementationOnce(async () => {
    const resuelto = { ...resultadoResuelto, version: 3 };
    actualizarCasos([resuelto]);
    return { data: resuelto };
  });
  const { input, guardar } = await abrirRegistro();
  fireEvent.change(input, { target: { value: 'MP-001/2026' } });
  fireEvent.click(guardar);
  expect(await screen.findByText(/Su número ingresado se conservó/)).toBeTruthy();
  await waitFor(() => expect(guardar.disabled).toBe(false));
  expect(input.value).toBe('MP-001/2026');
  fireEvent.click(guardar);
  expect(put).toHaveBeenLastCalledWith(rutaNumero, { version: 2, numero_mp: 'MP-001/2026' });
  expect(await screen.findByText('Número de caso registrado correctamente.')).toBeTruthy();
});

test('un 409 resuelto por otra sesión nunca reenvía el borrador', async () => {
  const { actualizarCasos } = montar({ permisos: ['seguimiento_mp.ver', 'seguimiento_mp.registrar_numero'] });
  const put = vi.spyOn(api, 'put').mockImplementation(async () => {
    actualizarCasos([resultadoResuelto]);
    throw { response: { status: 409 } };
  });
  const { input, guardar } = await abrirRegistro();
  fireEvent.change(input, { target: { value: 'MP-999/2026' } });
  fireEvent.click(guardar);
  expect(await screen.findByText('El seguimiento ya no requiere registrar un número.')).toBeTruthy();
  expect(input.value).toBe('MP-999/2026');
  expect(guardar.disabled).toBe(true);
  fireEvent.submit(input.form);
  expect(put).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('heading', { name: titulo })).toBeNull();
});

test('un nuevo embarazo conserva FUR y FPP al revisar la edad y puede guardarse con verificación pendiente', async () => {
  const nacimiento = `${new Date().getUTCFullYear() - 13}-01-01`;
  const captacion = `${new Date().getUTCFullYear() - 1}-12-01`;
  const { actualizarEmbarazo } = montar({
    permisos: ['pacientes.editar'], casos: [], sinActivo: true,
    paciente: { procedencia_fecha_nacimiento: 'exacta_declarada', fecha_nacimiento: nacimiento },
  });
  const post = vi.spyOn(api, 'post').mockImplementation(async () => {
    const embarazo = { id: 8, estado: 'activo', numero_embarazo: 2 };
    actualizarEmbarazo(embarazo);
    return { data: embarazo };
  });
  fireEvent.click(await screen.findByRole('button', { name: 'Nuevo embarazo' }));
  const avisoInicial = within(screen.getByRole('dialog', { name: 'Verificación de edad requerida' }));
  expect(avisoInicial.getAllByRole('button').map((boton) => boton.textContent)).toEqual(['Revisar', 'Edad correcta']);
  fireEvent.click(avisoInicial.getByRole('button', { name: 'Revisar' }));
  const embarazo = within(screen.getByRole('dialog', { name: 'Nuevo embarazo' }));
  fireEvent.change(embarazo.getByLabelText('FUR'), { target: { value: captacion } });
  fireEvent.change(embarazo.getByLabelText('FPP'), { target: { value: '2030-03-01' } });
  fireEvent.change(embarazo.getByLabelText('Fecha de captación documentada'), { target: { value: captacion } });
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Verificación de edad requerida' })).getByRole('button', { name: 'Edad correcta' }));

  const actualizado = within(screen.getByRole('dialog', { name: 'Nuevo embarazo' }));
  expect(actualizado.getByLabelText('FUR').value).toBe(captacion);
  expect(actualizado.getByLabelText('FPP').value).toBe('2030-03-01');
  expect(post).not.toHaveBeenCalled();
  fireEvent.click(actualizado.getByRole('button', { name: 'Guardar embarazo' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/pacientes/41/embarazos', {
    fur: captacion, fpp: '2030-03-01', version_paciente: 5,
    seguimiento_mp: { version: 0, fecha_captacion: captacion, accion: 'dejar_pendiente' },
  }));
});
