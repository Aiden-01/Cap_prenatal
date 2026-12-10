import test from 'node:test';
import assert from 'node:assert/strict';
import { safeReturn } from '../src/utils/safeReturn.js';

test('solo conserva el retorno MP con el fragmento opaco de formato exacto', () => {
  const ruta = '/seguimiento-mp/expediente';
  const referencia = '8d6d72ad-99fb-46ac-8b8c-465c24b105f0';
  assert.equal(safeReturn(`${ruta}#${referencia}`), `${ruta}#${referencia}`);
  for (const value of [ruta, `${ruta}?id=53#${referencia}`, `${ruta}#${referencia}/../pacientes/53`, `${ruta}#token=secreto`, `${ruta}#https://otro.example.invalid`, `${ruta}/${referencia}`]) {
    assert.equal(safeReturn(value), '/dashboard');
  }
});
test('return only accepts exact approved internal paths without personal/access parameters', () => {
  assert.equal(safeReturn('/pacientes'), '/pacientes');
  assert.equal(safeReturn('/reportes/seguimiento-inasistencias'), '/dashboard');
  for (const path of [undefined, '//evil.invalid', 'https://evil.invalid', '/\\evil.invalid', '/reportes?token=fiction', '/pacientes/123', '/reportes#patient', '%2f%2fevil.invalid', { to: '/reportes' }]) assert.equal(safeReturn(path), '/dashboard');
});
