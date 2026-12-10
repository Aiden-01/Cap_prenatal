import { useRef, useState } from "react";
import { Baby } from "lucide-react";
import { getErrorMessage } from "../utils/errorMessage";
import { crearDecisionSeguimientoMp, evaluarEdadInstitucional } from "../utils/seguimientoMpEdad";
import SeguimientoMpDialog from "./SeguimientoMpDialog";
import { CamposVerificacionEdadMp, ModalVerificacionEdadMp } from "./VerificacionEdadMp";

export default function NuevoEmbarazoMpDialog({ paciente, title, puedeConfirmar, onClose, onSave, onConflict, returnFocusRef }) {
  const [fur, setFur] = useState("");
  const [fpp, setFpp] = useState("");
  const [captacion, setCaptacion] = useState("");
  const [decision, setDecision] = useState(null);
  const [renap, setRenap] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const fechaCaptacionRef = useRef(null);
  const furRef = useRef(null);
  const busyRef = useRef(false);
  const datosEdad = { fechaNacimiento: paciente.fecha_nacimiento, procedencia: paciente.procedencia_fecha_nacimiento };
  const evaluacion = evaluarEdadInstitucional({ ...datosEdad, fechaCaptacion: captacion });
  const fechaCaptacionInvalida = Boolean(captacion && evaluacion.resultado === "fecha_invalida");
  const provisional = fechaCaptacionInvalida ? evaluarEdadInstitucional(datosEdad) : evaluacion;
  const evidenceKey = JSON.stringify([datosEdad.fechaNacimiento, datosEdad.procedencia, captacion]);
  const fueRevisada = decision?.key === evidenceKey && decision.aceptada;
  const mostrarModalEdad = !busy && evaluacion.resultado === "bajo_umbral" && decision?.key !== evidenceKey;

  function resolverAviso(aceptada) {
    setDecision({ key: evidenceKey, aceptada });
    setRenap(false);
  }

  async function guardar(event) {
    event.preventDefault();
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError("");
    const seguimiento = crearDecisionSeguimientoMp({
      version: 0,
      fechaCaptacion: fechaCaptacionInvalida ? "" : captacion,
      renapConfirmado: renap,
      fueRevisada,
      puedeConfirmar,
      evaluacion: provisional,
    });
    try {
      await onSave({ fur, fpp, ...(seguimiento ? { seguimiento_mp: seguimiento, version_paciente: paciente.version } : {}) });
    } catch (err) {
      if (err?.response?.status === 409) {
        setRenap(false);
        setError("El expediente cambió. Revise los datos actualizados antes de volver a guardar.");
        await onConflict();
      } else setError(getErrorMessage(err, "No se pudo registrar el embarazo."));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  if (mostrarModalEdad) {
    return (
      <ModalVerificacionEdadMp
        edad={evaluacion.edad}
        onConfirmar={() => resolverAviso(true)}
        onRevisar={() => resolverAviso(false)}
        returnFocusRef={fechaCaptacionRef}
      />
    );
  }

  return (
    <SeguimientoMpDialog
      title={title}
      description="Registre las fechas disponibles de este embarazo. Puede continuar con la verificación documental pendiente."
      icon={Baby}
      initialFocusRef={decision?.key === evidenceKey ? fechaCaptacionRef : furRef}
      onClose={onClose}
      returnFocusRef={returnFocusRef}
      busy={busy}
    >
      <form onSubmit={guardar} noValidate>
        <div className="mp-dialog-fields">
          <label>
            <span className="input-label">FUR</span>
            <input type="date" ref={furRef} className="input-field" value={fur} disabled={busy} onChange={(event) => setFur(event.target.value)} />
          </label>
          <label>
            <span className="input-label">FPP</span>
            <input type="date" className="input-field" value={fpp} disabled={busy} onChange={(event) => setFpp(event.target.value)} />
          </label>
          <fieldset className="mp-dialog-fieldset" disabled={busy}>
            <CamposVerificacionEdadMp
              fechaCaptacion={captacion}
              onFechaCaptacion={(valor) => {
                if (valor === captacion) return;
                setCaptacion(valor);
                setRenap(false);
                setDecision(null);
              }}
              renapConfirmado={renap}
              onRenapConfirmado={setRenap}
              puedeConfirmar={puedeConfirmar && evaluacion.resultado === "bajo_umbral"}
              fueRevisada={fueRevisada}
              estimada={provisional.resultado === "requiere_verificacion"}
              fechaCaptacionInvalida={fechaCaptacionInvalida}
              fechaCaptacionRef={fechaCaptacionRef}
              onRevisarEdad={evaluacion.resultado === "bajo_umbral" ? () => setDecision(null) : undefined}
            />
          </fieldset>
        </div>
        {error && <p className="mp-feedback mp-feedback--error" role="alert">{error}</p>}
        <div className="mp-dialog-actions">
          <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>Cancelar</button>
          <button type="submit" className="btn-primary" disabled={busy}>{busy ? "Guardando…" : "Guardar embarazo"}</button>
        </div>
      </form>
    </SeguimientoMpDialog>
  );
}
