import { useCallback, useEffect, useId, useRef, useState } from "react";
import { ClipboardList, FileCheck, FileText, ShieldAlert } from "lucide-react";
import {
  obtenerHistorialSeguimientoMp,
  obtenerSeguimientosMp,
  registrarNumeroCasoMp,
  registrarVerificacionMp,
  validarNumeroCasoMp,
} from "../api/seguimientoMp";
import { hasPermission } from "../utils/accessRules";
import { getErrorMessage } from "../utils/errorMessage";
import { getGuatemalaDateInputValue } from "../utils/guatemalaTime";
import SeguimientoMpDialog from "./SeguimientoMpDialog";

const PENDIENTE_NUMERO = "Pendiente de registrar número de caso del MP";
const EVENTOS_HISTORIAL = {
  dejar_pendiente: "Verificación pendiente",
  confirmar: "Verificación documental registrada",
  registrar_numero: "Registro del número de caso",
  corregir_numero: "Corrección del número de caso",
  invalidar: "Seguimiento invalidado",
  rectificar_captacion: "Fecha de captación rectificada",
  reabrir_verificacion: "Verificación reabierta",
  cancelar_despacho: "Despacho cancelado",
};
const FECHA_HISTORIAL = new Intl.DateTimeFormat("es-GT", {
  timeZone: "America/Guatemala",
  dateStyle: "medium",
  timeStyle: "short",
});

function pendienteDeNumero(caso) {
  return caso.estado_verificacion === "confirmada" && caso.aplicabilidad === "aplica" && !caso.tiene_numero;
}

function mensajeMp(error, fallback) {
  if (error?.response?.status === 403) return "Ya no dispone de autorización para esta operación.";
  return getErrorMessage(error, fallback);
}

function NumeroCasoDialog({ caso, pacienteId, onClose, onSaved, onReload, returnFocusRef }) {
  const inputRef = useRef(null);
  const savingRef = useRef(false);
  const inputId = useId();
  const errorId = useId();
  const [valor, setValor] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [blockedVersion, setBlockedVersion] = useState(null);
  const [denied, setDenied] = useState(false);
  const resolved = caso.invalidado_en || !pendienteDeNumero(caso);
  const requiereActualizar = blockedVersion === caso.version;

  async function guardar(event) {
    event.preventDefault();
    if (savingRef.current || resolved || requiereActualizar || denied) return;
    const numero = validarNumeroCasoMp(valor);
    if (!numero) {
      setError("Ingrese un número de caso válido de hasta 120 caracteres.");
      inputRef.current?.focus();
      return;
    }

    savingRef.current = true;
    setBusy(true);
    setError("");
    try {
      const guardado = await registrarNumeroCasoMp(pacienteId, caso.embarazo_id, {
        version: caso.version,
        numero_mp: numero,
      });
      onSaved(guardado, "Número de caso registrado correctamente.");
    } catch (err) {
      const status = err?.response?.status;
      if (status === 409) {
        setBlockedVersion(caso.version);
        setError("El seguimiento cambió mientras lo editaba. Su número ingresado se conservó. Revise el estado actualizado antes de guardar.");
        await onReload();
      } else {
        if (status === 403) setDenied(true);
        setError(mensajeMp(err, "No se pudo registrar el número de caso."));
      }
    } finally {
      savingRef.current = false;
      setBusy(false);
    }
  }

  return (
    <SeguimientoMpDialog
      title="Registrar número de caso"
      description="Ingrese el identificador asignado por el Ministerio Público."
      icon={FileText}
      onClose={onClose}
      initialFocusRef={inputRef}
      returnFocusRef={returnFocusRef}
      busy={busy}
    >
      <form onSubmit={guardar} noValidate>
        <div className="mp-dialog-fields">
          <label htmlFor={inputId} className="input-label">Número de caso del MP</label>
          <input
            id={inputId}
            ref={inputRef}
            className="input-field"
            value={valor}
            onChange={(event) => { setValor(event.target.value); if (blockedVersion === null) setError(""); }}
            maxLength={120}
            autoComplete="off"
            disabled={busy || resolved || denied}
            aria-invalid={Boolean(error) && blockedVersion === null && !denied}
            aria-describedby={error ? errorId : undefined}
            required
          />
          {error && <p id={errorId} className="mp-feedback mp-feedback--error" role="alert">{error}</p>}
          {resolved && <p role="status">El seguimiento ya no requiere registrar un número.</p>}
        </div>
        <div className="mp-dialog-actions">
          <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>Cerrar</button>
          {requiereActualizar && !resolved && (
            <button type="button" className="btn-secondary" onClick={onReload} disabled={busy}>Actualizar seguimiento</button>
          )}
          <button type="submit" className="btn-primary" disabled={busy || resolved || requiereActualizar || denied}>
            {busy ? "Guardando…" : "Guardar número"}
          </button>
        </div>
      </form>
    </SeguimientoMpDialog>
  );
}

function VerificarCaptacionDialog({ caso, pacienteId, versionPaciente, onClose, onSaved, onReload, returnFocusRef }) {
  const [fechaNueva, setFechaNueva] = useState("");
  const [renap, setRenap] = useState(false);
  const [decision, setDecision] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [conflicto, setConflicto] = useState(false);
  const busyRef = useRef(false);
  const isRevision = caso.via === "revision_clinica" || caso.estado_verificacion === "confirmada";
  const fecha = caso.fecha_captacion || fechaNueva;
  const canSave = Boolean(renap && fecha && (!isRevision || decision) && !conflicto && !caso.invalidado_en);

  async function guardar(event) {
    event.preventDefault();
    if (!canSave || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError("");
    try {
      const guardado = await registrarVerificacionMp(pacienteId, caso.embarazo_id, {
        version: caso.version,
        version_paciente: versionPaciente,
        fecha_captacion: fecha,
        accion: "confirmar",
        renap_confirmado: true,
        ...(isRevision ? { via: "revision_clinica", aplicabilidad: decision } : {}),
      });
      onSaved(guardado, "Verificación documental registrada.");
    } catch (err) {
      if (err?.response?.status === 409) {
        setConflicto(true);
        setError("El expediente cambió. Cierre esta ventana y vuelva a abrirla tras revisar los datos actualizados.");
        await onReload();
      } else setError(mensajeMp(err, "No se pudo guardar la verificación."));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  return (
    <SeguimientoMpDialog
      title={isRevision ? "Revisión clínica de aplicabilidad" : "Verificación documental de edad"}
      description="Use la fecha de captación documentada y confirme la fecha de nacimiento mediante información oficial del RENAP."
      icon={FileCheck}
      busy={busy}
      onClose={onClose}
      returnFocusRef={returnFocusRef}
    >
      <form onSubmit={guardar}>
        <div className="mp-dialog-fields">
          <label>
            <span className="input-label">Fecha documentada de captación</span>
            <input
              className="input-field"
              type="date"
              value={fecha}
              max={getGuatemalaDateInputValue()}
              onChange={(event) => { setFechaNueva(event.target.value); setRenap(false); }}
              readOnly={Boolean(caso.fecha_captacion)}
              disabled={busy}
              required
            />
          </label>
          <label className="mp-check-field">
            <input type="checkbox" checked={renap} disabled={busy} onChange={(event) => setRenap(event.target.checked)} required />
            Verifiqué la fecha de nacimiento con información oficial del RENAP.
          </label>
          {isRevision && (
            <label>
              <span className="input-label">Resultado de la revisión clínica</span>
              <select className="input-field" value={decision} disabled={busy} onChange={(event) => setDecision(event.target.value)} required>
                <option value="">Seleccione el resultado</option>
                <option value="aplica">Aplica el seguimiento institucional</option>
                <option value="no_aplica">No aplica el seguimiento institucional</option>
              </select>
            </label>
          )}
          {error && <p className="mp-feedback mp-feedback--error" role="alert">{error}</p>}
        </div>
        <div className="mp-dialog-actions">
          <button className="btn-secondary" type="button" onClick={onClose} disabled={busy}>Cerrar</button>
          <button className="btn-primary" type="submit" disabled={!canSave || busy}>{busy ? "Guardando…" : "Guardar verificación"}</button>
        </div>
      </form>
    </SeguimientoMpDialog>
  );
}

function HistorialDialog({ caso, pacienteId, onClose, returnFocusRef }) {
  const [pagina, setPagina] = useState(1);
  const [request, setRequest] = useState(0);
  const [resultado, setResultado] = useState(null);
  const cargado = resultado?.pagina === pagina && resultado?.request === request;

  useEffect(() => {
    const controller = new AbortController();
    obtenerHistorialSeguimientoMp(pacienteId, caso.embarazo_id, { pagina, signal: controller.signal })
      .then((filas) => { if (!controller.signal.aborted) setResultado({ pagina, request, filas }); })
      .catch((error) => {
        if (!controller.signal.aborted) setResultado({ pagina, request, error: mensajeMp(error, "No se pudo consultar el historial.") });
      });
    return () => controller.abort();
  }, [caso.embarazo_id, pacienteId, pagina, request]);

  return (
    <SeguimientoMpDialog title="Historial de seguimiento MP" icon={ClipboardList} onClose={onClose} returnFocusRef={returnFocusRef}>
      {cargado && resultado.filas && caso.numero_mp && <p>Número de caso actual: <strong>{caso.numero_mp}</strong></p>}
      {!cargado && <p role="status">Cargando historial…</p>}
      {cargado && resultado.error && <p className="mp-feedback mp-feedback--error" role="alert">{resultado.error}</p>}
      {cargado && resultado.filas && (resultado.filas.length ? (
        <ol className="mp-history-entries">
          {resultado.filas.map((entrada) => {
            const anterior = entrada.cambios?.anteriores?.numero_mp;
            const nuevo = entrada.cambios?.nuevos?.numero_mp;
            return (
              <li key={entrada.id}>
                <strong>{EVENTOS_HISTORIAL[entrada.accion] || "Actualización del seguimiento"}</strong>
                {entrada.fecha && <p>{FECHA_HISTORIAL.format(new Date(entrada.fecha))}</p>}
                {anterior && <p>Número anterior: {anterior}</p>}
                {nuevo && <p>Número registrado: {nuevo}</p>}
              </li>
            );
          })}
        </ol>
      ) : <p>Sin cambios en esta página.</p>)}
      <div className="mp-dialog-actions">
        {cargado && resultado.error && <button className="btn-secondary" type="button" onClick={() => setRequest((value) => value + 1)}>Reintentar</button>}
        {pagina > 1 && <button className="btn-secondary" type="button" onClick={() => setPagina((value) => value - 1)}>Anterior</button>}
        {cargado && resultado.filas?.length === 20 && <button className="btn-secondary" type="button" onClick={() => setPagina((value) => value + 1)}>Siguiente</button>}
        <button className="btn-primary" type="button" onClick={onClose}>Cerrar</button>
      </div>
    </SeguimientoMpDialog>
  );
}

export default function SeguimientoMpExpediente({
  pacienteId,
  versionPaciente,
  procedencia,
  usuario,
  embarazoSeleccionadoId,
  onSeleccionarEmbarazo,
  onEditarFecha,
  onReloadPatient,
}) {
  const [casos, setCasos] = useState([]);
  const [error, setError] = useState("");
  const [modal, setModal] = useState(null);
  const [aviso, setAviso] = useState("");
  const mountedRef = useRef(false);
  const requestRef = useRef(null);
  const returnFocusRef = useRef(null);
  const sectionRef = useRef(null);
  const puedeRegistrar = hasPermission(usuario, "seguimiento_mp.registrar_numero");
  const puedeConfirmar = hasPermission(usuario, "seguimiento_mp.confirmar");
  const puedeRevisar = hasPermission(usuario, "seguimiento_mp.revisar_clinicamente");
  const puedeHistorial = hasPermission(usuario, "seguimiento_mp.ver_historial");

  const cargar = useCallback(async () => {
    if (!mountedRef.current) return;
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    try {
      const data = await obtenerSeguimientosMp(pacienteId, { signal: controller.signal });
      if (controller.signal.aborted) return;
      if (!Array.isArray(data)) throw new Error("No se pudo consultar el seguimiento institucional.");
      setCasos(data);
      setError("");
    } catch (err) {
      if (controller.signal.aborted) return;
      if ([401, 403].includes(err?.response?.status)) {
        setCasos([]);
        setModal(null);
        setAviso("");
      }
      setError(mensajeMp(err, "No se pudo consultar el seguimiento institucional."));
    }
  }, [pacienteId]);

  useEffect(() => {
    mountedRef.current = true;
    void cargar();
    window.addEventListener("focus", cargar);
    return () => {
      mountedRef.current = false;
      requestRef.current?.abort();
      window.removeEventListener("focus", cargar);
    };
  }, [cargar]);

  const casoModal = modal && casos.find((caso) => caso.id === modal.casoId);
  const enSeguimiento = casos.filter((caso) => !caso.invalidado_en);
  const porNumero = enSeguimiento.filter(pendienteDeNumero);
  const porVerificar = enSeguimiento.filter((caso) => caso.estado_verificacion === "pendiente");
  const enRevision = puedeRevisar ? enSeguimiento.filter((caso) => (
    caso.estado_verificacion === "confirmada" && caso.aplicabilidad === "por_determinar"
  )) : [];

  function abrirModal(tipo, casoId, evento) {
    returnFocusRef.current = evento.currentTarget;
    setModal({ tipo, casoId });
  }

  function guardarResultado(guardado, mensaje) {
    if (!mountedRef.current) return;
    setCasos((actuales) => actuales.map((caso) => (caso.id === guardado.id ? { ...caso, ...guardado } : caso)));
    returnFocusRef.current = sectionRef.current;
    setAviso(mensaje);
    setModal(null);
    void cargar();
  }

  function enlaceEmbarazo(caso) {
    return String(caso.embarazo_id) !== embarazoSeleccionadoId && (
      <button className="btn-secondary" type="button" onClick={() => onSeleccionarEmbarazo(caso.embarazo_id)}>
        Consultar embarazo {caso.numero_embarazo}
      </button>
    );
  }

  if (!casos.length && !error && !aviso) return null;

  return (
    <section ref={sectionRef} tabIndex={-1} aria-label="Seguimiento institucional MP" className="mp-expediente">
      {aviso && <p role="status" className="mp-feedback mp-feedback--success">{aviso}</p>}
      {error && (
        <div className="mp-feedback mp-feedback--error" role="alert">
          <p>{error}</p>
          <button className="btn-secondary" type="button" onClick={cargar}>Reintentar</button>
        </div>
      )}
      {(porNumero.length + porVerificar.length + enRevision.length) > 0 && (
        <div className="mp-banner-list">
          {porNumero.map((caso) => (
            <article key={caso.id} className="mp-banner mp-banner--number">
              <ShieldAlert size={23} aria-hidden="true" />
              <div className="mp-banner-content">
                <h2 className="mp-banner-heading">{PENDIENTE_NUMERO}</h2>
                <p>Registre el número de caso asignado por el Ministerio Público cuando esté disponible.</p>
                <p>Embarazo {caso.numero_embarazo}</p>
              </div>
              <div className="mp-banner-actions">
                {enlaceEmbarazo(caso)}
                {puedeRegistrar && <button type="button" className="btn-primary" onClick={(event) => abrirModal("numero", caso.id, event)}>Registrar número de caso</button>}
              </div>
            </article>
          ))}
          {[...porVerificar, ...enRevision].map((caso) => (
            <article key={caso.id} className="mp-banner mp-banner--verification">
              <ClipboardList size={23} aria-hidden="true" />
              <div className="mp-banner-content">
                <h2 className="mp-banner-heading">
                  {caso.estado_verificacion === "pendiente" ? "Verificación documental de edad pendiente" : "Revisión clínica de aplicabilidad pendiente"}
                </h2>
                <p>La atención puede continuar mientras se revisa el embarazo {caso.numero_embarazo}.</p>
              </div>
              <div className="mp-banner-actions">
                {enlaceEmbarazo(caso)}
                {puedeConfirmar && (caso.via !== "revision_clinica" || puedeRevisar) && (
                  procedencia === "exacta_declarada"
                    ? <button type="button" className="btn-primary" onClick={(event) => abrirModal("verificar", caso.id, event)}>
                        {caso.estado_verificacion === "pendiente" ? "Verificar edad" : "Revisar aplicabilidad"}
                      </button>
                    : onEditarFecha && <button type="button" className="btn-secondary" onClick={onEditarFecha}>Editar fecha de nacimiento</button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
      {puedeHistorial && casos.length > 0 && (
        <details className="mp-history">
          <summary>Historial de seguimiento MP</summary>
          <div className="mp-banner-actions">
            {casos.map((caso) => <button key={caso.id} type="button" className="btn-secondary" onClick={(event) => abrirModal("historial", caso.id, event)}>Historial del embarazo {caso.numero_embarazo}</button>)}
          </div>
        </details>
      )}
      {casoModal && modal.tipo === "numero" && puedeRegistrar && (
        <NumeroCasoDialog caso={casoModal} pacienteId={pacienteId} onClose={() => setModal(null)} onSaved={guardarResultado} onReload={cargar} returnFocusRef={returnFocusRef} />
      )}
      {casoModal && modal.tipo === "verificar" && puedeConfirmar && (
        <VerificarCaptacionDialog caso={casoModal} pacienteId={pacienteId} versionPaciente={versionPaciente} onClose={() => setModal(null)} onSaved={guardarResultado} onReload={async () => { await Promise.all([cargar(), onReloadPatient?.()]); }} returnFocusRef={returnFocusRef} />
      )}
      {casoModal && modal.tipo === "historial" && puedeHistorial && (
        <HistorialDialog caso={casoModal} pacienteId={pacienteId} onClose={() => setModal(null)} returnFocusRef={returnFocusRef} />
      )}
    </section>
  );
}
