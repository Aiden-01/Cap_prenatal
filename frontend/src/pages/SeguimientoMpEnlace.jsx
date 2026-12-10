import { useEffect, useState } from "react";
import { Link, Navigate, useLocation } from "react-router-dom";
import api from "../api/axios";
import { useAuth } from "../hooks/useAuth";
import { accessIdentity } from "../utils/accessRules";
import { REFERENCIA_MP } from "../utils/safeReturn";

function ResolverExpediente({ referencia }) {
  const [resultado, setResultado] = useState(null);

  useEffect(() => {
    const controller = new AbortController();
    api.post("/seguimiento-mp/referencias", { referencia }, { signal: controller.signal })
      .then(({ data }) => {
        if (controller.signal.aborted) return;
        const { paciente_id: pacienteId, embarazo_id: embarazoId } = data ?? {};
        const valido = [pacienteId, embarazoId].every((id) => Number.isSafeInteger(id) && id > 0);
        setResultado(valido ? `/pacientes/${pacienteId}?embarazo_id=${embarazoId}` : false);
      })
      .catch(() => { if (!controller.signal.aborted) setResultado(false); });
    return () => controller.abort();
  }, [referencia]);

  if (resultado) return <Navigate to={resultado} replace />;
  if (resultado === null) return <p className="card" role="status">Abriendo expediente…</p>;
  return <EnlaceNoDisponible />;
}

function EnlaceNoDisponible() {
  return (
    <div className="card">
      <p role="alert">No se pudo abrir el expediente desde este enlace.</p>
      <Link className="btn-secondary" to="/dashboard" replace>Volver al Dashboard</Link>
    </div>
  );
}

export default function SeguimientoMpEnlace() {
  const { hash } = useLocation();
  const { usuario } = useAuth();
  const referencia = hash.slice(1);
  if (!REFERENCIA_MP.test(referencia)) return <EnlaceNoDisponible />;
  return <ResolverExpediente key={`${accessIdentity(usuario)}:${referencia}`} referencia={referencia} />;
}
