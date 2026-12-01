import { useEffect, useId, useState } from 'react';
import { cargarCargosActivos } from '../../api/catalogos';
import { etiquetaCargoProfesional } from '../../utils/cargosProfesionales';

export default function PerfilProfesionalFields({ value, onChange, usuario, required = false, disabled = false, onReady }) {
  const id = useId();
  const [state, setState] = useState({ loading: true, cargos: [], error: '' });
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    cargarCargosActivos(controller.signal)
      .then(cargos => {
        if (!controller.signal.aborted) { setState({ loading: false, cargos, error: '' }); onReady?.(true); }
      }).catch(() => {
        if (!controller.signal.aborted) { setState({ loading: false, cargos: [], error: 'No se pudieron cargar los cargos.' }); onReady?.(false); }
      });
    return () => controller.abort();
  }, [reload, onReady]);
  const asignado = usuario?.cargo_id;
  // Solo el cargo asignado a este usuario puede aparecer como opción inactiva.
  const cargoAsignado = asignado && !state.cargos.some(item => String(item.id) === String(asignado))
    ? { id: asignado, codigo: usuario.cargo_codigo, nombre: usuario.cargo_nombre || `Opción ${asignado}`, activo: usuario.cargo_activo }
    : null;
  const cargos = cargoAsignado ? [cargoAsignado, ...state.cargos] : state.cargos;
  return <div className="perfil-fields" aria-busy={state.loading}>
    {state.loading && <p role="status">Cargando cargos…</p>}
    {state.error && <div role="alert" className="error-box">{state.error} <button type="button" className="btn-secondary" onClick={() => { setState(current => ({ ...current, loading: true, error: '' })); onReady?.(false); setReload(n => n + 1); }}>Reintentar</button></div>}
    <div className="form-group">
      <label className="input-label" htmlFor={`${id}-cargo`}>Cargo laboral{required ? ' *' : ''}</label>
      <select className="input-field" id={`${id}-cargo`} value={value.cargo_id ?? ''} required={required} disabled={disabled || state.loading || Boolean(state.error)} onChange={e => onChange('cargo_id', e.target.value ? Number(e.target.value) : null)}>
        <option value="">{required ? 'Selecciona un cargo' : 'Sin cargo asignado'}</option>
        {cargos.map(item => <option key={item.id} value={item.id}>
          {etiquetaCargoProfesional(item.codigo, item.nombre)}{item.activo === false ? ' (inactivo, asignado)' : ''}
        </option>)}
      </select>
    </div>
  </div>;
}
