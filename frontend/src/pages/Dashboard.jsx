import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Users, ClipboardList, AlertTriangle,
  Baby, Phone
} from "lucide-react";
import api from "../api/axios";
import { listarCasosMpPendientes, SEGUIMIENTO_MP_ACTUALIZADO } from "../api/seguimientoMp";
import { useAuth } from "../hooks/useAuth";
import { ACCESS, accessIdentity, availableModules, canAccess, hasPermission } from "../utils/accessRules";
import DashboardMapSummary from "../components/DashboardMapSummary";
import { getErrorMessage } from "../utils/errorMessage";
import { getMissingAppointmentTabState } from "../utils/missingAppointmentQueue";
import AppointmentCalendar from "../components/AppointmentCalendar";
import MissingAppointmentQueue from "../components/MissingAppointmentQueue";
import CasosMpPendientes from "../components/CasosMpPendientes";
import { formatClinicalDate, parseClinicalDate } from "../utils/gestationalAge";
import { getGuatemalaDateInputValue } from "../utils/guatemalaTime";

const COLOR_VARIANTS = {
  primary: "var(--primary)",
  accent: "var(--accent)",
  danger: "var(--danger)",
  warn: "var(--warn)",
  muted: "var(--text-muted)",
};

const MS_DAY = 86400000;
const LIMITE_CASOS_MP = 20;
const INTERVALO_CASOS_MP = 30_000;
const LISTADO_MP_INICIAL = { casos: [], total: 0, pagina: 1, loading: false, error: "" };

function StatCard({ label, value, variant = "primary", Icon, onClick, sublabel }) {
  const isEmpty = Number(value ?? 0) === 0;
  const icon = COLOR_VARIANTS[isEmpty ? "muted" : variant];

  return (
    <div
      className="card stat-card"
      onClick={onClick}
      style={{
        display: "flex",
        alignItems: "center",
        gap: "1.25rem",
        cursor: onClick ? "pointer" : "default",
        transition: "transform 0.15s, box-shadow 0.15s, border-color 0.15s",
        minWidth: 0,
      }}
      onMouseEnter={(e) => {
        if (onClick) {
          e.currentTarget.style.transform = "translateY(-1px)";
          e.currentTarget.style.boxShadow = "var(--shadow-md)";
        }
      }}
      onMouseLeave={(e) => {
        if (onClick) {
          e.currentTarget.style.transform = "";
          e.currentTarget.style.boxShadow = "";
        }
      }}
    >
      <div style={{
        width: 46,
        height: 46,
        borderRadius: 8,
        background: isEmpty ? "var(--surface2)" : "var(--primary-lt)",
        border: `1px solid ${isEmpty ? "var(--border)" : "color-mix(in srgb, var(--primary) 18%, var(--border))"}`,
        display: "grid",
        placeItems: "center",
        flexShrink: 0,
      }}>
        <Icon size={22} style={{ color: icon }} />
      </div>
      <div style={{ minWidth: 0 }}>
        <div style={{
          fontSize: "1.65rem",
          fontFamily: "DM Sans, sans-serif",
          fontWeight: 800,
          color: "var(--text)",
          lineHeight: 1,
        }}>
          {value ?? "—"}
        </div>
        <div style={{ color: "var(--text-muted)", fontSize: "0.82rem", marginTop: 4 }}>
          {label}
        </div>
        <div style={{ fontSize: "0.72rem", color: "var(--text-muted)", fontWeight: 600, marginTop: 2 }}>
          {sublabel}
        </div>
      </div>
    </div>
  );
}

function PatientName({ children }) {
  return (
    <span
      title={children || ""}
      style={{
        display: "block",
        maxWidth: 220,
        overflow: "hidden",
        textOverflow: "ellipsis",
        whiteSpace: "nowrap",
        fontWeight: 500,
      }}>
      {children}
    </span>
  );
}

function BadgeDias({ dias }) {
  const urgente = dias <= 7;
  const proximo = dias <= 14;
  const bg = urgente ? "var(--danger-lt)" : proximo ? "var(--warn-lt)" : "var(--primary-lt)";
  const color = urgente ? "var(--danger)" : proximo ? "var(--warn)" : "var(--primary)";
  const texto = dias === 0 ? "Hoy" : dias === 1 ? "Mañana" : `${dias} días`;

  return (
    <span style={{
      padding: "0.2rem 0.6rem",
      borderRadius: 20,
      background: bg,
      color,
      fontSize: "0.75rem",
      fontWeight: 700,
      whiteSpace: "nowrap",
    }}>
      {texto}
    </span>
  );
}

function getFppInfo(fppValue) {
  const fpp = parseClinicalDate(fppValue);
  if (!fpp) {
    return { label: "—", color: "var(--text-muted)", title: "Fecha probable de parto: sin dato" };
  }

  const today = parseClinicalDate(getGuatemalaDateInputValue());
  const daysRemaining = (fpp.getTime() - today.getTime()) / MS_DAY;
  const weeksRemaining = Math.max(0, Math.ceil(daysRemaining / 7));

  return {
    label: formatClinicalDate(fppValue),
    color: weeksRemaining < 4
      ? "var(--danger)"
      : weeksRemaining < 8
        ? "var(--warn)"
        : "var(--text)",
    title: `${weeksRemaining} semanas para la fecha probable de parto`,
  };
}

function FppText({ value }) {
  const fpp = getFppInfo(value);
  return (
    <span title={fpp.title} style={{ color: fpp.color, fontWeight: 600, fontSize: "0.85rem" }}>
      {fpp.label}
    </span>
  );
}

function SeccionTabla({ titulo, badge, badgeVariant = "blue", vacia, children }) {
  return (
    <div className="card" style={{ padding: 0, overflow: "hidden" }}>
      <div className="table-card-header">
        <h2>
          {titulo}
        </h2>
        <span className={`badge badge-${badgeVariant}`}>{badge}</span>
      </div>
      {vacia ? (
        <div style={{ padding: "2rem", textAlign: "center", color: "var(--text-muted)", fontSize: "0.88rem" }}>
          {vacia}
        </div>
      ) : (
        <div style={{ overflowX: "auto" }}>{children}</div>
      )}
    </div>
  );
}

export default function Dashboard() {
  const { usuario } = useAuth();
  return <DashboardContent key={accessIdentity(usuario)} usuario={usuario} />;
}

function DashboardContent({ usuario }) {
  const [stats,          setStats]          = useState(null);
  const [proximasParir,  setProximasParir]  = useState([]);
  const [sinControl,     setSinControl]     = useState([]);
  const [loading,        setLoading]        = useState(true);
  const [loadingAlertas, setLoadingAlertas] = useState(true);
  const [alertErrors, setAlertErrors] = useState({});
  const [tabActiva,      setTabActiva]      = useState("citas");
  const [statsError,     setStatsError]     = useState("");
  const [sinProximaCita, setSinProximaCita] = useState([]);
  const [loadingSinCita, setLoadingSinCita] = useState(true);
  const [sinCitaError,   setSinCitaError]   = useState("");
  const [casosMp, setCasosMp] = useState(LISTADO_MP_INICIAL);
  const sinCitaRequestRef = useRef(null);
  const mpRequestRef = useRef(null);
  const mpPaginaRef = useRef(1);
  const mpPanelRef = useRef(null);
  const mpTabRef = useRef(null);
  const citasTabRef = useRef(null);
  const devolverFocoMpRef = useRef(false);
  const dashboardMountedRef = useRef(true);

  const navigate = useNavigate();
  const mesActual = new Date().toLocaleDateString("es-GT", { month: "long" });
  const canViewAppointments = canAccess(usuario, ACCESS.patients);
  const canViewMp = canViewAppointments && hasPermission(usuario, "seguimiento_mp.ver");
  const canViewReports = canAccess(usuario, ACCESS.reports);
  const canViewMap = canAccess(usuario, ACCESS.riskMap);
  const canRegisterPatient = !canViewAppointments && canAccess(usuario, ACCESS.newPatient);
  const secondaryModules = availableModules(usuario).filter(module => ['/usuarios', '/comunidades', '/historial'].includes(module.path));
  const canManageAppointments = canViewAppointments && hasPermission(usuario, "controles.editar");

  const loadMissingAppointments = useCallback(async () => {
    if (!canViewAppointments || !dashboardMountedRef.current) return false;
    sinCitaRequestRef.current?.abort();
    const controller = new AbortController();
    sinCitaRequestRef.current = controller;
    setLoadingSinCita(true);
    setSinCitaError("");
    try {
      const { data } = await api.get("/citas/sin-proxima", { signal: controller.signal });
      if (dashboardMountedRef.current && !controller.signal.aborted) {
        setSinProximaCita(Array.isArray(data?.items) ? data.items : []);
      }
      return true;
    } catch (error) {
      if (dashboardMountedRef.current && error?.code !== "ERR_CANCELED" && !controller.signal.aborted) {
        setSinCitaError(getErrorMessage(error, "No se pudo cargar la cola sin próxima cita."));
      }
      return false;
    } finally {
      if (dashboardMountedRef.current && sinCitaRequestRef.current === controller) {
        sinCitaRequestRef.current = null;
        setLoadingSinCita(false);
      }
    }
  }, [canViewAppointments]);

  useEffect(() => {
    dashboardMountedRef.current = true;
    return () => {
      dashboardMountedRef.current = false;
      sinCitaRequestRef.current?.abort();
    };
  }, []);

  const loadStats = useCallback(async () => {
    if (!canViewReports || !dashboardMountedRef.current) return;
    setLoading(true);
    setStatsError("");
    try {
      const { data } = await api.get("/reportes/estadisticas");
      if (dashboardMountedRef.current) setStats(data);
    } catch (error) {
      if (dashboardMountedRef.current) setStatsError(getErrorMessage(error, "No fue posible cargar el resumen del dashboard."));
    } finally {
      if (dashboardMountedRef.current) setLoading(false);
    }
  }, [canViewReports]);

  useEffect(() => {
    if (!canViewReports) return undefined;
    let active = true;
    const controller = new AbortController();
    api.get("/reportes/estadisticas", { signal: controller.signal })
      .then(({ data }) => {
        if (active) setStats(data);
      })
      .catch((error) => {
        if (active) setStatsError(getErrorMessage(error, "No fue posible cargar el resumen del dashboard."));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; controller.abort(); };
  }, [canViewReports]);

  useEffect(() => {
    if (!canViewReports) return undefined;
    let active = true;
    const controller = new AbortController();
    const request = { signal: controller.signal };
    Promise.allSettled([
      api.get("/reportes/proximas-a-parir", request),
      api.get("/reportes/sin-control-reciente", request),
    ]).then(([parto, sincontrol]) => {
      if (!active) return;
      if (parto.status === "fulfilled") setProximasParir(parto.value.data);
      if (sincontrol.status === "fulfilled") setSinControl(sincontrol.value.data);
      setAlertErrors({
        parto: parto.status === "rejected" ? getErrorMessage(parto.reason, "No se pudieron cargar las próximas al parto.") : "",
        sincontrol: sincontrol.status === "rejected" ? getErrorMessage(sincontrol.reason, "No se pudieron cargar los controles recientes.") : "",
      });
      setLoadingAlertas(false);
    });
    return () => { active = false; controller.abort(); };
  }, [canViewReports]);

  useEffect(() => {
    if (!canViewAppointments) return undefined;
    const frame = requestAnimationFrame(loadMissingAppointments);
    return () => {
      cancelAnimationFrame(frame);
      sinCitaRequestRef.current?.abort();
    };
  }, [canViewAppointments, loadMissingAppointments]);

  const loadMpPendientes = useCallback(async function cargar(pagina = 1, forzar = false) {
    if (!canViewMp || !dashboardMountedRef.current) return;
    if (!forzar && mpRequestRef.current?.pagina === pagina) return;

    mpRequestRef.current?.controller.abort();
    const controller = new AbortController();
    mpRequestRef.current = { pagina, controller };
    mpPaginaRef.current = pagina;
    setCasosMp(actual => ({ ...actual, loading: true, error: "" }));

    function retirarTabMp() {
      const foco = document.activeElement;
      devolverFocoMpRef.current = mpTabRef.current === foco || Boolean(mpPanelRef.current?.contains(foco));
      setTabActiva(actual => actual === "mp" ? "citas" : actual);
    }

    try {
      const respuesta = await listarCasosMpPendientes({ pagina, limite: LIMITE_CASOS_MP, signal: controller.signal });
      if (controller.signal.aborted) return;
      const { casos, total } = respuesta ?? {};
      if (!Number.isInteger(total) || total < 0 || !Array.isArray(casos)) throw new Error("Respuesta de seguimiento MP inválida");

      const ultimaPagina = Math.ceil(total / LIMITE_CASOS_MP);
      if (total > 0 && pagina > ultimaPagina) {
        await cargar(ultimaPagina);
        return;
      }
      if (total === 0) {
        mpPaginaRef.current = 1;
        retirarTabMp();
      }
      setCasosMp({ casos, total, pagina, loading: false, error: "" });
    } catch (error) {
      if (controller.signal.aborted) return;
      mpPaginaRef.current = 1;
      retirarTabMp();
      setCasosMp({
        ...LISTADO_MP_INICIAL,
        error: error?.response?.status === 403 ? "permiso" : "consulta",
      });
    } finally {
      if (mpRequestRef.current?.controller === controller) mpRequestRef.current = null;
    }
  }, [canViewMp]);

  useEffect(() => {
    if (!canViewMp) return undefined;
    const frame = requestAnimationFrame(() => loadMpPendientes());
    const recargarAlVolver = () => {
      if (document.visibilityState === "visible") loadMpPendientes(mpPaginaRef.current);
    };
    const recargarTrasGuardado = () => loadMpPendientes(mpPaginaRef.current, true);
    document.addEventListener("visibilitychange", recargarAlVolver);
    window.addEventListener("focus", recargarAlVolver);
    window.addEventListener(SEGUIMIENTO_MP_ACTUALIZADO, recargarTrasGuardado);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("visibilitychange", recargarAlVolver);
      window.removeEventListener("focus", recargarAlVolver);
      window.removeEventListener(SEGUIMIENTO_MP_ACTUALIZADO, recargarTrasGuardado);
      mpRequestRef.current?.controller.abort();
      mpRequestRef.current = null;
    };
  }, [canViewMp, loadMpPendientes]);

  useEffect(() => {
    if (casosMp.total === 0 && devolverFocoMpRef.current) {
      devolverFocoMpRef.current = false;
      citasTabRef.current?.focus();
    }
  }, [casosMp.total]);

  const fmtFecha = (d) => {
    const iso = String(d || "").slice(0, 10);
    return iso ? new Date(`${iso}T12:00:00`).toLocaleDateString("es-GT") : "—";
  };

  const missingAppointmentTab = getMissingAppointmentTabState(sinProximaCita);

  const TABS = [
    {
      id: "citas",
      label: "Calendario de citas",
      alert: false,
    },
    {
      id: "parto",
      label: `Próximas al Parto (${proximasParir.length})`,
      alert: proximasParir.some((p) => p.dias_restantes <= 7),
    },
    {
      id: "sincita",
      ...missingAppointmentTab,
    },
    {
      id: "sincontrol",
      label: `Sin control (${sinControl.length})`,
      alert: sinControl.length > 0,
    },
    ...(canViewMp && casosMp.total > 0
      ? [{ id: "mp", label: "Casos MP pendientes", count: casosMp.total }]
      : []),
  ].filter(tab => ['citas', 'sincita', 'mp'].includes(tab.id) ? canViewAppointments : canViewReports);
  const activeTab = TABS.some(tab => tab.id === tabActiva) ? tabActiva : TABS[0]?.id;

  useEffect(() => {
    if (activeTab !== "mp") return undefined;
    const intervalo = window.setInterval(() => {
      if (document.visibilityState === "visible") loadMpPendientes(mpPaginaRef.current);
    }, INTERVALO_CASOS_MP);
    return () => window.clearInterval(intervalo);
  }, [activeTab, loadMpPendientes]);

  return (
    <div className="dashboard-page">
      <div className="dashboard-heading">
        <div>
          <h1>Inicio</h1>
          <p>Bienvenido/a, {usuario?.nombre_completo}</p>
        </div>
        <span className="dashboard-date-chip">
          Seguimiento de {mesActual}
        </span>
      </div>

      {canViewReports && (loading ? (
        <p style={{ color: "var(--text-muted)" }}>Cargando estadísticas...</p>
      ) : statsError && !stats ? (
        <div className="dashboard-load-error" role="alert">
          <span>{statsError}</span>
          <button type="button" className="btn-secondary" onClick={loadStats}>Reintentar</button>
        </div>
      ) : (
        <>
          <div className="stat-grid">
            <StatCard
              label="Embarazos activos"
              value={stats?.embarazos_activos}
              variant="primary"
              Icon={Users}
              sublabel="seguimientos prenatales vigentes"
              onClick={canViewAppointments ? () => navigate("/pacientes") : undefined}
            />
            <StatCard
              label="Controles este mes"
              value={stats?.controles_este_mes}
              variant="accent"
              Icon={ClipboardList}
              sublabel={`controles registrados en ${mesActual}`}
            />
            <StatCard
              label="Pacientes con riesgo"
              value={stats?.pacientes_con_riesgo}
              variant="danger"
              Icon={AlertTriangle}
              sublabel="requieren seguimiento prioritario"
              onClick={() => { setTabActiva("sincontrol"); }}
            />
            <StatCard
              label="Próximas al Parto"
              value={stats?.proximas_a_parir_count ?? proximasParir.length}
              variant="warn"
              Icon={Baby}
              sublabel="en los próximos 30 días"
              onClick={() => setTabActiva("parto")}
            />
          </div>
        </>
      ))}
      {canViewMap && <DashboardMapSummary onOpen={() => navigate('/mapa-riesgo')} />}
      {canRegisterPatient && (
        <section className="card" aria-label="Registro de pacientes">
          <h2>Registrar paciente</h2>
          <p>Inicia un expediente nuevo. El formulario se abrirá cuando decidas registrar a una paciente.</p>
          <button type="button" className="btn-primary" onClick={() => navigate('/nuevo')}>Registrar paciente</button>
        </section>
      )}
      {!canViewReports && !canViewAppointments && !canViewMap && !canRegisterPatient && (
        <section aria-label="Bienvenida">
          {secondaryModules.length ? <>
            <p>Accede a las herramientas de administración autorizadas para tu cuenta.</p>
            {secondaryModules.map(module => <button key={module.path} type="button" className="btn-secondary" onClick={() => navigate(module.path)}>Abrir {module.label.toLowerCase()}</button>)}
          </> : <p>Tu cuenta no tiene módulos asignados. Consulta al administrador para obtener acceso.</p>}
        </section>
      )}

      {TABS.length > 0 && <div>
            {canViewMp && casosMp.error && (
              <div className="dashboard-load-error" role="alert">
                {casosMp.error === "permiso" ? (
                  <span>No tienes permiso para consultar los casos MP pendientes.</span>
                ) : (
                  <>
                    <span>No se pudieron consultar los casos MP pendientes.</span>
                    <button type="button" className="btn-secondary" onClick={() => loadMpPendientes()}>Reintentar</button>
                  </>
                )}
              </div>
            )}
            <div className="content-tabs">
              {TABS.map((t) => (
                <button
                  key={t.id}
                  ref={t.id === "citas" ? citasTabRef : t.id === "mp" ? mpTabRef : undefined}
                  type="button"
                  aria-pressed={activeTab === t.id}
                  aria-label={t.count ? `${t.label} (${t.count})` : undefined}
                  onClick={() => {
                    setTabActiva(t.id);
                    if (t.id === "sincita" && canViewAppointments) loadMissingAppointments();
                  }}
                  className={`content-tab ${activeTab === t.id ? "is-active" : ""}`}
                >
                  {t.label}
                  {t.count ? <span className="badge badge-yellow mp-tab-count" aria-hidden="true">{t.count}</span> : null}
                  {t.alert && (
                    <span style={{
                      width: 7,
                      height: 7,
                      borderRadius: "50%",
                      background: "var(--danger)",
                      flexShrink: 0,
                    }} />
                  )}
                </button>
              ))}
            </div>

            {activeTab === "citas" && (
              canViewAppointments ? (
                <AppointmentCalendar
                  canManageAppointments={canManageAppointments}
                  onViewPatient={(patientId) => navigate(`/pacientes/${patientId}`)}
                />
              ) : (
                <div className="card" role="status">
                  No tiene permiso para consultar el calendario de citas.
                </div>
              )
            )}

            {alertErrors[activeTab] && <div role="alert" className="dashboard-load-error">{alertErrors[activeTab]}</div>}

            {activeTab === "mp" && (
              <CasosMpPendientes
                casos={casosMp.casos}
                total={casosMp.total}
                pagina={casosMp.pagina}
                limite={LIMITE_CASOS_MP}
                loading={casosMp.loading}
                onPage={loadMpPendientes}
                panelRef={mpPanelRef}
              />
            )}

            {activeTab === "parto" && !alertErrors.parto && (
              <SeccionTabla
                titulo="Próximas al Parto - 30 días"
                badge={`${proximasParir.length} paciente${proximasParir.length !== 1 ? "s" : ""}`}
                badgeVariant={proximasParir.some((p) => p.dias_restantes <= 7) ? "red" : "yellow"}
                vacia={
                  loadingAlertas ? "Cargando..."
                  : !proximasParir.length ? "No hay pacientes con FPP en los próximos 30 días."
                  : null
                }
              >
                <table className="tabla">
                  <thead>
                    <tr>
                      <th>Paciente</th>
                      <th>No. Expediente</th>
                      <th>FPP</th>
                      <th>Tiempo restante</th>
                      <th>Último control</th>
                      <th>Comunidad</th>
                      <th>Teléfono</th>
                      <th>Riesgo</th>
                    </tr>
                  </thead>
                  <tbody>
                    {proximasParir.map((p) => (
                      <tr key={p.id} style={{ cursor: canViewAppointments ? "pointer" : "default" }}
                        onClick={canViewAppointments ? () => navigate(`/pacientes/${p.id}`) : undefined}>
                        <td><PatientName>{p.nombre}</PatientName></td>
                        <td><span className="badge badge-blue">{p.no_expediente}</span></td>
                        <td><FppText value={p.fpp} /></td>
                        <td><BadgeDias dias={p.dias_restantes} /></td>
                        <td style={{ fontSize: "0.82rem", color: "var(--text-muted)" }}>
                          {p.ultimo_control
                            ? `Control ${p.ultimo_control}`
                            : <span style={{ color: "var(--danger)", fontWeight: 600 }}>Sin controles</span>}
                        </td>
                        <td style={{ fontSize: "0.82rem", color: "var(--text-muted)" }}>
                          {p.comunidad || "—"}
                        </td>
                        <td>
                          {p.telefono
                            ? <span style={{ display: "flex", alignItems: "center", gap: "0.3rem", fontSize: "0.82rem" }}>
                                <Phone size={12} style={{ color: "var(--accent)" }} />{p.telefono}
                              </span>
                            : <span style={{ color: "var(--text-muted)", fontSize: "0.82rem" }}>—</span>}
                        </td>
                        <td>
                          {p.tiene_riesgo
                            ? <span className="badge badge-red">Riesgo</span>
                            : <span className="badge badge-green">OK</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </SeccionTabla>
            )}

            {activeTab === "sincontrol" && !alertErrors.sincontrol && (
              <SeccionTabla
                titulo="Sin control en las últimas 4 semanas"
                badge={`${sinControl.length} paciente${sinControl.length !== 1 ? "s" : ""}`}
                badgeVariant={sinControl.length > 0 ? "red" : "green"}
                vacia={
                  loadingAlertas ? "Cargando..."
                  : !sinControl.length ? "Todas las pacientes tienen controles recientes."
                  : null
                }
              >
                <table className="tabla">
                  <thead>
                    <tr>
                      <th>Paciente</th>
                      <th>No. Expediente</th>
                      <th>Último control</th>
                      <th>Días sin control</th>
                      <th>FPP</th>
                      <th>Comunidad</th>
                      <th>Teléfono</th>
                      <th>Riesgo</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sinControl.map((p) => (
                      <tr key={p.id} style={{ cursor: canViewAppointments ? "pointer" : "default" }}
                        onClick={canViewAppointments ? () => navigate(`/pacientes/${p.id}`) : undefined}>
                        <td><PatientName>{p.nombre}</PatientName></td>
                        <td><span className="badge badge-blue">{p.no_expediente}</span></td>
                        <td style={{ fontSize: "0.82rem", color: "var(--text-muted)" }}>
                          {p.ultimo_control_fecha
                            ? `${fmtFecha(p.ultimo_control_fecha)} (C${p.ultimo_control_numero})`
                            : <span style={{ color: "var(--danger)", fontWeight: 600 }}>Ninguno</span>}
                        </td>
                        <td>
                          <span style={{
                            padding: "0.2rem 0.6rem",
                            borderRadius: 20,
                            fontSize: "0.75rem",
                            fontWeight: 700,
                            background: !p.dias_sin_control || p.dias_sin_control > 56
                              ? "var(--danger-lt)" : "var(--warn-lt)",
                            color: !p.dias_sin_control || p.dias_sin_control > 56
                              ? "var(--danger)" : "var(--warn)",
                          }}>
                            {p.dias_sin_control ? `${p.dias_sin_control} días` : "Sin controles"}
                          </span>
                        </td>
                        <td><FppText value={p.fpp} /></td>
                        <td style={{ fontSize: "0.82rem", color: "var(--text-muted)" }}>
                          {p.comunidad || "—"}
                        </td>
                        <td>
                          {p.telefono
                            ? <span style={{ display: "flex", alignItems: "center", gap: "0.3rem", fontSize: "0.82rem" }}>
                                <Phone size={12} style={{ color: "var(--accent)" }} />{p.telefono}
                              </span>
                            : <span style={{ color: "var(--text-muted)", fontSize: "0.82rem" }}>—</span>}
                        </td>
                        <td>
                          {p.tiene_riesgo
                            ? <span className="badge badge-red">Riesgo</span>
                            : <span style={{ color: "var(--text-muted)", fontSize: "0.85rem" }}>—</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </SeccionTabla>
            )}

            {activeTab === "sincita" && (
              canViewAppointments ? (
                <MissingAppointmentQueue
                  canManageAppointments={canManageAppointments}
                  items={sinProximaCita}
                  loading={loadingSinCita}
                  error={sinCitaError}
                  onRefresh={loadMissingAppointments}
                />
              ) : (
                <div className="card" role="status">
                  No tiene permiso para consultar pacientes sin próxima cita.
                </div>
              )
            )}
      </div>}
    </div>
  );
}
