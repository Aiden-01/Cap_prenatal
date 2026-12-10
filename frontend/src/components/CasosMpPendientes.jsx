import { FolderOpen } from "lucide-react";
import { Link } from "react-router-dom";

const formatoFecha = new Intl.DateTimeFormat("es-GT", {
  dateStyle: "medium",
  timeZone: "America/Guatemala",
});

function formatFechaDeteccion(valor) {
  const fecha = new Date(valor ?? "");
  return Number.isNaN(fecha.getTime()) ? "—" : formatoFecha.format(fecha);
}

function formatEdad({ edad_anios, edad_meses, edad_dias }) {
  if (edad_anios == null || edad_meses == null || edad_dias == null) return "—";
  return [
    `${edad_anios} ${edad_anios === 1 ? "año" : "años"}`,
    `${edad_meses} ${edad_meses === 1 ? "mes" : "meses"}`,
    `${edad_dias} ${edad_dias === 1 ? "día" : "días"}`,
  ].join(", ");
}

export default function CasosMpPendientes({ casos, total, pagina, limite, loading, onPage, panelRef }) {
  const paginas = Math.ceil(total / limite);

  return (
    <section className="card mp-dashboard-panel" ref={panelRef} aria-labelledby="mp-dashboard-title" aria-busy={loading}>
      <div className="table-card-header">
        <h2 id="mp-dashboard-title">Casos MP pendientes</h2>
      </div>
      <ul className="mp-dashboard-list">
        {casos.map((caso) => {
          const nombre = [caso.nombres, caso.apellidos].filter(Boolean).join(" ");
          const ruta = `/pacientes/${encodeURIComponent(caso.paciente_id)}?embarazo_id=${encodeURIComponent(caso.embarazo_id)}`;
          return (
            <li className="mp-dashboard-row" key={caso.id}>
              <div className="mp-dashboard-patient">
                <strong>{nombre || `Paciente ${caso.paciente_id}`}</strong>
                <span className="badge badge-yellow">Pendiente de número MP</span>
              </div>
              <dl className="mp-dashboard-details">
                <div><dt>Edad al detectar</dt><dd>{formatEdad(caso)}</dd></div>
                <div><dt>Comunidad o servicio</dt><dd>{caso.comunidad || caso.nombre_establecimiento || "—"}</dd></div>
                <div><dt>Fecha de detección</dt><dd><time dateTime={caso.detectado_en}>{formatFechaDeteccion(caso.detectado_en)}</time></dd></div>
                <div><dt>Tiempo transcurrido</dt><dd>{caso.dias_transcurridos} {caso.dias_transcurridos === 1 ? "día" : "días"}</dd></div>
              </dl>
              <Link className="btn-secondary" to={ruta} aria-label={`Consultar expediente de ${nombre || `paciente ${caso.paciente_id}`}`}>
                <FolderOpen size={16} aria-hidden="true" /> Consultar expediente
              </Link>
            </li>
          );
        })}
      </ul>
      {paginas > 1 && (
        <nav className="mp-dashboard-pagination" aria-label="Páginas de casos MP pendientes">
          <button type="button" className="btn-secondary" disabled={loading || pagina === 1} onClick={() => onPage(pagina - 1)}>
            Anterior
          </button>
          <span role="status">Página {pagina} de {paginas}</span>
          <button type="button" className="btn-secondary" disabled={loading || pagina === paginas} onClick={() => onPage(pagina + 1)}>
            Siguiente
          </button>
        </nav>
      )}
    </section>
  );
}
