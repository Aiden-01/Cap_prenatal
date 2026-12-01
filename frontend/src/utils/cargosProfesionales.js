export function etiquetaCargoProfesional(codigo, nombre) {
  const clave = typeof codigo === 'string' ? codigo.trim().toUpperCase() : '';
  switch (clave) {
    case 'MED': return 'Médico';
    case 'EP': return 'Enfermero profesional';
    case 'AE': return 'Auxiliar de enfermería';
    default: return nombre ?? '';
  }
}
