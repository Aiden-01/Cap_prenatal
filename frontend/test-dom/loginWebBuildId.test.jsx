// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, test, vi } from 'vitest';
import { getWebBuildId } from '../src/utils/webBuildId';

vi.mock('../src/hooks/useAuth', () => ({
  consumeAuthNotice: () => null,
  useAuth: () => ({ login: vi.fn() }),
}));

afterEach(cleanup);

test('identifica solo el hash público del archivo emitido por Vite', () => {
  expect(getWebBuildId('https://example.test/cap/assets/index-a_B12-Xy.js?cache=ignored')).toBe('a_B12-Xy');
  expect(getWebBuildId('http://localhost/src/utils/webBuildId.js')).toBeNull();
  expect(getWebBuildId('https://example.test/api/index-a_B12-Xy.js')).toBeNull();
  expect(getWebBuildId('not a URL')).toBeNull();
});

test.each([
  ['a_B12-Xy', true],
  [null, false],
])('el inicio de sesión conserva el formulario con versión %s', async (buildId, visible) => {
  vi.resetModules();
  vi.doMock('../src/utils/webBuildId', () => ({ getWebBuildId: () => buildId }));
  try {
    const { default: Login } = await import('../src/pages/Login');
    render(<MemoryRouter><Login /></MemoryRouter>);
    expect(screen.getByRole('heading', { name: 'Iniciar sesión' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Ingresar al sistema' })).toBeTruthy();
    expect(Boolean(screen.queryByText(/^Versión web/))).toBe(visible);
  } finally {
    vi.doUnmock('../src/utils/webBuildId');
  }
});
