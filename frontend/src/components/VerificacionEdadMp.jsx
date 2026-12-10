import { useRef } from "react";
import { ShieldAlert } from "lucide-react";
import SeguimientoMpDialog from "./SeguimientoMpDialog";
import { formatearEdadInstitucional } from "../utils/seguimientoMpEdad";
import { getGuatemalaDateInputValue } from "../utils/guatemalaTime";

export function ModalVerificacionEdadMp({ edad, onConfirmar, onRevisar, returnFocusRef }) {
  const revisarRef = useRef(null);
  return (
    <SeguimientoMpDialog
      title="Verificación de edad requerida"
      description="La edad ingresada requiere seguimiento institucional. Confirme que la información registrada sea correcta antes de continuar."
      icon={ShieldAlert}
      onClose={onRevisar}
      initialFocusRef={revisarRef}
      returnFocusRef={returnFocusRef}
    >
      <p className="mp-verification-age">Edad cronológica calculada: <strong>{formatearEdadInstitucional(edad)}</strong></p>
      <div className="mp-dialog-actions">
        <button ref={revisarRef} type="button" className="btn-secondary" onClick={onRevisar}>Revisar</button>
        <button type="button" className="btn-primary" onClick={onConfirmar}>Edad correcta</button>
      </div>
    </SeguimientoMpDialog>
  );
}

export function CamposVerificacionEdadMp({
  fechaCaptacion, onFechaCaptacion, renapConfirmado, onRenapConfirmado,
  puedeConfirmar, fueRevisada, estimada, fechaCaptacionBloqueada = false,
  fechaCaptacionInvalida = false, fechaCaptacionRef, onRevisarEdad, soloCaptacion = false,
}) {
  return (
    <section className="mp-verification-panel" aria-label={soloCaptacion ? "Fecha de captación" : "Verificación documental de edad"}>
      {!soloCaptacion && <h3 className="mp-verification-heading"><ShieldAlert size={18} aria-hidden="true" /> Verificación documental de edad</h3>}
      {!soloCaptacion && (estimada ? (
        <p>La edad estimada o de origen desconocido requiere verificación documental. Puede guardar y continuar la atención.</p>
      ) : (
        <p>El cálculo definitivo usa la fecha documentada de captación. Mientras falte, la alerta se evalúa con la fecha de hoy en Guatemala.</p>
      ))}
      <div className="mp-verification-fields">
        <label>
          <span className="input-label">Fecha de captación documentada</span>
          <input
            ref={fechaCaptacionRef}
            className="input-field"
            type="date"
            max={getGuatemalaDateInputValue()}
            value={fechaCaptacion}
            onChange={(event) => onFechaCaptacion(event.target.value)}
            readOnly={fechaCaptacionBloqueada}
            aria-invalid={fechaCaptacionInvalida || undefined}
          />
        </label>
        {puedeConfirmar && !estimada && fueRevisada && fechaCaptacion && !fechaCaptacionInvalida && (
          <label className="mp-check-field">
            <input type="checkbox" checked={renapConfirmado} onChange={(event) => onRenapConfirmado(event.target.checked)} />
            Verifiqué la fecha de nacimiento con información oficial del RENAP
          </label>
        )}
      </div>
      {fechaCaptacionInvalida && <p role="alert">Revise la fecha de captación. Puede guardar los datos clínicos mientras revisa este dato.</p>}
      {fueRevisada ? (
        <div role="status">
          <p>Edad ingresada revisada. El número de caso del Ministerio Público podrá registrarse después.</p>
          <p>{renapConfirmado && puedeConfirmar && !fechaCaptacionInvalida
            ? "Se notificará a la Encargada de Salud Reproductiva al guardar correctamente el expediente."
            : "La verificación documental queda pendiente. Al completarla y guardar el expediente, se notificará a la Encargada de Salud Reproductiva."}</p>
        </div>
      ) : onRevisarEdad ? (
        <button type="button" className="btn-secondary" onClick={onRevisarEdad}>Volver a revisar la edad</button>
      ) : null}
    </section>
  );
}
