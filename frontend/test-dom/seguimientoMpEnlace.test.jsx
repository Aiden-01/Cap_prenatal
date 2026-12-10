// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import api from '../src/api/axios';
import AccessRoute from '../src/components/AccessRoute';
import SeguimientoMpEnlace from '../src/pages/SeguimientoMpEnlace';
import { ACCESS } from '../src/utils/accessRules';

const auth = vi.hoisted(() => ({ usuario: null }));
vi.mock('../src/hooks/useAuth', () => ({ useAuth: () => auth }));
vi.mock('../src/api/axios', () => ({ default: { post: vi.fn() } }));

const referencia = '8d6d72ad-99fb-46ac-8b8c-465c24b105f0';
const enlace = `/seguimiento-mp/expediente#${referencia}`;

function PantallaLogin() {
  return <p>{useLocation().state?.returnTo}</p>;
}

function Expediente() {
  return <p>{`Expediente sintético ${useLocation().search}`}</p>;
}

function abrir() {
  render(<MemoryRouter initialEntries={[enlace]}>
    <Routes>
      <Route path="/seguimiento-mp/expediente" element={<AccessRoute access={ACCESS.mpEmailLink}><SeguimientoMpEnlace /></AccessRoute>} />
      <Route path="/login" element={<PantallaLogin />} />
      <Route path="/dashboard" element={<p>Dashboard sintético</p>} />
      <Route path="/pacientes/:id" element={<Expediente />} />
    </Routes>
  </MemoryRouter>);
}

afterEach(() => { cleanup(); auth.usuario = null; api.post.mockReset(); });

it('conserva el enlace durante el inicio de sesión y evita consultar sin sesión', async () => {
  abrir();
  expect(await screen.findByText(enlace)).toBeTruthy();
  expect(api.post).not.toHaveBeenCalled();
});

it('un permiso insuficiente evita consultar la referencia', async () => {
  auth.usuario = { id: 1, rol: 'director', permisos: ['pacientes.ver'] };
  abrir();
  expect(await screen.findByText('Dashboard sintético')).toBeTruthy();
  expect(api.post).not.toHaveBeenCalled();
});

it('abre el embarazo resuelto por el backend pasando la referencia solo en el cuerpo', async () => {
  auth.usuario = { id: 1, permisos: ['pacientes.ver', 'seguimiento_mp.ver'] };
  api.post.mockResolvedValue({ data: { paciente_id: 41, embarazo_id: 92 } });
  abrir();
  expect(await screen.findByText('Expediente sintético ?embarazo_id=92')).toBeTruthy();
  expect(api.post).toHaveBeenCalledWith('/seguimiento-mp/referencias', { referencia }, expect.any(Object));
});
