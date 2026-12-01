// @vitest-environment jsdom
import { createRef } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';
import api from '../src/api/axios';
import ProfileMenu from '../src/components/ProfileMenu';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
});

test('el menú consulta solo el perfil propio al abrir, retira los datos al cerrar y devuelve el foco', async () => {
  const user = userEvent.setup();
  const email = 'perfil@example.test';
  const request = vi.spyOn(api, 'get').mockResolvedValue({
    data: { email, cargo: { codigo: 'EP', nombre: 'Enfermera Profesional' } },
  });
  const changePassword = vi.fn();
  const changeEmail = vi.fn();
  const logout = vi.fn();

  render(<>
    <ProfileMenu
      usuario={{ id: 42, nombre_completo: 'Cuenta de revisión', username: 'revision' }}
      triggerRef={createRef()}
      onChangePassword={changePassword}
      onChangeEmail={changeEmail}
      onLogout={logout}
    />
    <button type="button">Fuera del perfil</button>
  </>);

  const button = screen.getByRole('button', { name: 'Menú de perfil' });
  expect(request).not.toHaveBeenCalled();
  expect(screen.queryByText(email)).toBeNull();
  expect(screen.queryByText('@revision')).toBeNull();

  button.focus();
  await user.keyboard('{Enter}');
  expect(await screen.findByText(email)).toBeTruthy();
  expect(screen.getByText('Enfermero profesional')).toBeTruthy();
  expect(request).toHaveBeenCalledWith('/auth/perfil', { signal: expect.any(AbortSignal) });
  expect(Object.values(localStorage)).not.toContain(email);
  expect(Object.values(sessionStorage)).not.toContain(email);
  await user.tab();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cambiar contraseña' }));
  await user.keyboard('{Escape}');
  expect(document.activeElement).toBe(button);
  expect(button.getAttribute('aria-expanded')).toBe('false');
  expect(screen.queryByText(email)).toBeNull();
  expect(request.mock.calls[0][1].signal.aborted).toBe(true);

  await user.click(button);
  await user.click(screen.getByRole('button', { name: 'Fuera del perfil' }));
  expect(button.getAttribute('aria-expanded')).toBe('false');

  for (const [name, callback] of [
    ['Cambiar contraseña', changePassword],
    ['Cambiar correo electrónico', changeEmail],
    ['Cerrar sesión', logout],
  ]) {
    await user.click(button);
    await user.click(screen.getByRole('button', { name }));
    expect(callback).toHaveBeenCalledTimes(1);
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText(email)).toBeNull();
  }
});
