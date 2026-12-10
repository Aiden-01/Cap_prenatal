import { useCallback, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { useMemo } from "react";
import { createContext, useContext } from "react";
import { useEffect } from "react";
import api from "../api/axios";
import { notificarSeguimientoMpActualizado, obtenerSeguimientosMp } from "../api/seguimientoMp";
import { useAuth } from "../hooks/useAuth";
import { ACCESS, accessIdentity, canAccess, hasPermission } from "../utils/accessRules";
import { useGlobalToast } from "../context/ToastContext";
import {
  Building2, User, Heart, Baby, ShieldAlert, CheckCircle,
  AlertTriangle, ChevronLeft, ChevronRight, Save
} from "lucide-react";
import { getErrorMessage } from "../utils/errorMessage";
import { useFieldErrors } from "../hooks/useFieldErrors";
import { useChatbotScreenContext } from "../hooks/useChatbotScreenContext";
import { captureFormField, patientFieldId } from "../utils/chatbotFocusedField";
import { ESTABLECIMIENTO_CATALOGS, ESTABLECIMIENTO_DEFAULTS } from "../utils/establecimientoCatalogs";
import PatientVersionConflict from "../components/PatientVersionConflict";
import { normalizeClinicalDate } from "../utils/riskAgeRules";
import { getGuatemalaDateInputValue } from "../utils/guatemalaTime";
import { crearDecisionSeguimientoMp, evaluarEdadInstitucional } from "../utils/seguimientoMpEdad";
import { CamposVerificacionEdadMp, ModalVerificacionEdadMp } from "../components/VerificacionEdadMp";

const FormErrorContext = createContext({
  fieldError: () => "",
  inputClass: () => "input-field",
});

function useFormErrorUi() {
  return useContext(FormErrorContext);
}

// ─── STEPS ──────────────────────────────────────────────────
const STEPS = [
  {
    label: "Establecimiento",
    icon: Building2,
    description: "Identifica el expediente y confirma la unidad responsable del registro.",
  },
  {
    label: "Paciente",
    icon: User,
    description: "Completa la identidad, ubicación, contacto y contexto personal de la paciente.",
  },
  {
    label: "Gestación",
    icon: Baby,
    description: "Documenta la gestación actual y los antecedentes obstétricos relevantes.",
  },
  {
    label: "Antecedentes",
    icon: Heart,
    description: "Registra condiciones personales y familiares para una valoración integral.",
  },
  {
    label: "Riesgo social",
    icon: ShieldAlert,
    description: "Consigna factores sociales sensibles con una lectura clara por trimestre.",
  },
  {
    label: "Confirmar",
    icon: CheckCircle,
    description: "Revisa la información principal antes de guardar el expediente clínico.",
  },
];

const FIELD_LABELS = {
  no_expediente: "No. expediente",
  cui: "CUI",
  nombres: "Nombres",
  apellidos: "Apellidos",
  fecha_nacimiento: "Fecha de nacimiento",
  edad_manual: "Edad",
  municipio: "Municipio",
  categoria_servicio: "Categoria",
  nombre_establecimiento: "Nombre del Establecimiento",
  distrito: "Distrito",
  area_salud: "Área de Salud",
  nivel_estudios: "Nivel de estudios",
  ultimo_anio_aprobado: "Ultimo anio aprobado",
  estado_civil: "Estado civil",
  pueblo: "Pueblo",
  fur: "FUR",
  fpp: "FPP",
  gestas_previas: "Gestas previas",
  abortos: "Abortos",
  partos: "Partos",
  partos_vaginales: "Partos vaginales",
  cesareas: "Cesareas",
  nacidos_vivos: "Nacidos vivos",
  nacidos_muertos: "Nacidos muertos",
  hijos_viven: "Hijos que viven",
  muertos_antes_1sem: "Muertos antes 1a semana",
  muertos_despues_1sem: "Muertos despues 1a semana",
  fin_embarazo_anterior: "Fecha fin embarazo anterior",
  antec_diabetes_tipo: "Diabetes",
  antec_emb_ectopico_num: "Embarazo ectopico",
};

function inferPacienteFieldErrors(err) {
  const code = err?.response?.data?.code;
  const message = getErrorMessage(err, "");
  const lower = message.toLowerCase();

  if (code === "DUPLICATE_RESOURCE" && lower.includes("cui")) return { cui: message };
  if (code === "DUPLICATE_RESOURCE" && lower.includes("expediente")) return { no_expediente: message };
  return {};
}

const MUNICIPIOS_PETEN = [
  { value: "El Chal", label: "El Chal" },
  { value: "Flores", label: "Flores" },
  { value: "San José", label: "San José" },
  { value: "San Benito", label: "San Benito" },
  { value: "San Andrés", label: "San Andrés" },
  { value: "La Libertad", label: "La Libertad" },
  { value: "San Francisco", label: "San Francisco" },
  { value: "Santa Ana", label: "Santa Ana" },
  { value: "Dolores", label: "Dolores" },
  { value: "San Luis", label: "San Luis" },
  { value: "Sayaxché", label: "Sayaxché" },
  { value: "Melchor de Mencos", label: "Melchor de Mencos" },
  { value: "Poptún", label: "Poptún" },
  { value: "Las Cruces", label: "Las Cruces" },
];

const IDIOMAS_MAYAS = [
  "Poqomchi'",
  "Achi'",
  "Q'eqchi'",
  "Ch'orti'",
  "Kaqchikel",
  "Poqomam",
  "Sipakapense",
  "Tz'utujil",
  "Mam",
  "Ixil",
  "Sakapulteko",
  "Uspanteko",
  "Awakateko",
  "Chalchiteko",
  "Akateko",
  "Chuj",
  "Jakalteko/Popti'",
  "Q'anjob'al",
  "Tektiteko",
  "K'iche'",
  "Itza'",
  "Mopan",
];

const IDIOMA_MAYA_DEFAULT = "Q'eqchi'";

const COMUNIDAD_AUTOMATICA_POR_PUEBLO = {
  mestizo: "Español",
  ladino: "Español",
  ladino_mestizo: "Español",
  "ladino/mestizo": "Español",
  garifuna: "Garífuna",
  xinca: "Xinka",
  xinka: "Xinka",
};

const PUEBLO_OPTIONS = [
  { value: "maya", label: "Maya" },
  { value: "garifuna", label: "Garífuna" },
  { value: "xinca", label: "Xinka" },
  { value: "mestizo", label: "Ladino/Mestizo" },
  { value: "otro", label: "Otro" },
];

function esMunicipioElChal(municipio) {
  return String(municipio || "").trim().toLowerCase() === "el chal";
}

function normalizarPueblo(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function normalizarBusqueda(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function getComunidadLinguisticaConfig(pueblo) {
  const puebloNormalizado = normalizarPueblo(pueblo);
  const automaticValue = COMUNIDAD_AUTOMATICA_POR_PUEBLO[puebloNormalizado] || "";

  if (automaticValue) {
    return {
      mode: "automatic",
      value: automaticValue,
      helpText: "Este valor se asigna automáticamente según el pueblo seleccionado.",
    };
  }

  if (puebloNormalizado === "maya") {
    return {
      mode: "maya",
      value: "",
      helpText: "Seleccione el idioma maya correspondiente.",
    };
  }

  return {
    mode: "free",
    value: "",
    helpText: "Escriba la comunidad lingüística correspondiente.",
  };
}

function getPuebloPayloadValue(pueblo) {
  const puebloNormalizado = normalizarPueblo(pueblo);
  if (["ladino", "ladino_mestizo", "ladino/mestizo"].includes(puebloNormalizado)) return "mestizo";
  if (puebloNormalizado === "xinka") return "xinca";
  return pueblo || "";
}

// ─── HELPERS DE CAMPO ────────────────────────────────────────
function Field({ label, required, children, name, controlId }) {
  const { fieldError } = useFormErrorUi();
  const error = name ? fieldError(name) : "";
  return (
    <div className="form-group">
      <label className="input-label" htmlFor={controlId}>
        {label}{required && <span style={{ color: "var(--danger)", marginLeft: 2 }}>*</span>}
      </label>
      {children}
      {error && <div className="field-error-text">{error}</div>}
    </div>
  );
}

function Input({ label, name, type = "text", required, form, set, inputRef, ...rest }) {
  const { inputClass } = useFormErrorUi();
  return (
    <Field label={label} required={required} name={name}>
      <input
        className={inputClass(name)}
        name={name}
        type={type}
        data-chatbot-field={patientFieldId(name)}
        ref={inputRef}
        value={form[name] ?? ""}
        onChange={(e) => set(name, type === "number" ? (e.target.value === "" ? "" : Number(e.target.value)) : e.target.value)}
        {...rest}
      />
    </Field>
  );
}

function Select({ label, name, options, required, form, set, disabled = false, helpText = "", emptyOption = true }) {
  const { inputClass } = useFormErrorUi();
  return (
    <Field label={label} required={required} name={name} controlId={name}>
      <select
        className={`${inputClass(name)} ${disabled ? "community-locked-field" : ""}`}
        name={name}
        id={name}
        value={form[name] ?? ""}
        data-chatbot-field={patientFieldId(name)}
        onChange={(e) => set(name, e.target.value)}
        disabled={disabled}
      >
        {emptyOption && <option value="">— Seleccionar —</option>}
        {options.map((o) => (
          <option key={o.value ?? o} value={o.value ?? o} disabled={o.disabled}>{o.label ?? o}</option>
        ))}
      </select>
      {helpText && <p className="community-field-help">{helpText}</p>}
    </Field>
  );
}

function EstablecimientoSelect({ label, name, form, set, editando }) {
  const values = ESTABLECIMIENTO_CATALOGS[name];
  const legacy = editando && !values.includes(form[name]);
  const options = legacy
    ? [{ value: form[name] ?? "", label: form[name] || "Sin valor registrado", disabled: true }, ...values]
    : values;
  return <Select label={label} name={name} form={form} set={set} options={options} emptyOption={false}
    helpText={legacy ? "Valor histórico fuera del catálogo. Se conserva mientras no seleccione otro valor." : ""} />;
}

function ComunidadLinguisticaField({ form, set }) {
  const { inputClass } = useFormErrorUi();
  const config = getComunidadLinguisticaConfig(form.pueblo);

  if (config.mode === "automatic") {
    return (
      <Field label="Comunidad Lingüística" name="comunidad_linguistica">
        <input
          className={`${inputClass("comunidad_linguistica")} community-locked-field`}
          name="comunidad_linguistica"
          value={config.value}
          readOnly
          aria-readonly="true"
        />
        <p className="community-field-help">{config.helpText}</p>
      </Field>
    );
  }

  if (config.mode === "maya") {
    return (
      <Field label="Comunidad Lingüística" required name="comunidad_linguistica">
        <select
          className={inputClass("comunidad_linguistica")}
          name="comunidad_linguistica"
          value={form.comunidad_linguistica ?? ""}
          onChange={(event) => set("comunidad_linguistica", event.target.value)}
        >
          <option value="">— Seleccionar —</option>
          {IDIOMAS_MAYAS.map((idioma) => (
            <option key={idioma} value={idioma}>{idioma}</option>
          ))}
        </select>
        <p className="community-field-help">{config.helpText}</p>
      </Field>
    );
  }

  return (
    <Field label="Comunidad Lingüística" name="comunidad_linguistica">
      <input
        className={inputClass("comunidad_linguistica")}
        name="comunidad_linguistica"
        value={form.comunidad_linguistica ?? ""}
        onChange={(event) => set("comunidad_linguistica", event.target.value)}
        placeholder="Especifique comunidad lingüística"
      />
      <p className="community-field-help">{config.helpText}</p>
    </Field>
  );
}

function ComunidadField({
  form,
  set,
  comunidades,
  loading,
  error,
  modoLibreElChal,
  setModoLibreElChal,
  onSelectComunidad,
}) {
  const { inputClass } = useFormErrorUi();
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [busqueda, setBusqueda] = useState(null);
  const municipioElChal = esMunicipioElChal(form.municipio);
  const query = normalizarBusqueda(busqueda ?? form.comunidad);
  const opcionesFiltradas = useMemo(() => {
    return comunidades.filter((comunidad) => {
      const coincideBusqueda = !query || normalizarBusqueda(comunidad.nombre).includes(query);
      const coincideTerritorio = form.comunidad_id || !form.territorio || String(comunidad.territorio) === String(form.territorio);
      const coincideSector = form.comunidad_id || !form.sector || String(comunidad.sector) === String(form.sector);
      return coincideBusqueda && coincideTerritorio && coincideSector;
    });
  }, [comunidades, form.comunidad_id, form.sector, form.territorio, query]);

  const seleccionarOpcionLibre = () => {
    set("comunidad", busqueda ?? form.comunidad ?? "");
    setBusqueda(null);
    setModoLibreElChal(true);
    setDropdownOpen(false);
  };

  if (!municipioElChal || modoLibreElChal) {
    return (
      <Field label="Comunidad" name="comunidad">
        <input
          className={inputClass("comunidad")}
          name="comunidad"
          maxLength={150}
          value={form.comunidad ?? ""}
          data-chatbot-field={patientFieldId("comunidad")}
          onChange={(e) => set("comunidad", e.target.value)}
        />
        {municipioElChal && (
          <button
            type="button"
            className="btn-secondary community-catalog-toggle"
            onClick={() => setModoLibreElChal(false)}
          >
            Usar catálogo
          </button>
        )}
        <p style={{ margin: "0.45rem 0 0", color: "var(--text-muted)", fontSize: "0.78rem", lineHeight: 1.35 }}>
          {municipioElChal
            ? "Seleccione una comunidad del catálogo para ubicar correctamente a la paciente en el mapa de riesgo."
            : "La comunidad se registrará como texto libre y no se ubicará en el mapa de riesgo de El Chal."}
        </p>
      </Field>
    );
  }

  return (
    <Field label="Comunidad" name="comunidad">
      <div className="community-autocomplete">
        <input
          className={inputClass("comunidad")}
          name="comunidad"
          maxLength={150}
          value={busqueda ?? form.comunidad ?? ""}
          data-chatbot-field={patientFieldId("comunidad")}
          onChange={(e) => {
            setBusqueda(e.target.value);
            setDropdownOpen(true);
          }}
          onFocus={() => setDropdownOpen(true)}
          onBlur={() => window.setTimeout(() => {
            setDropdownOpen(false);
            setBusqueda(null);
          }, 120)}
          placeholder="Buscar comunidad de El Chal"
          autoComplete="off"
        />

        {dropdownOpen && (
          <div className="community-autocomplete__dropdown">
            <div className="community-autocomplete__results">
              {loading && (
                <div className="community-autocomplete__message">
                  Cargando comunidades...
                </div>
              )}
              {!loading && error && (
                <div className="community-autocomplete__message is-error">
                  {error}
                </div>
              )}
              {!loading && !error && opcionesFiltradas.map((comunidad) => {
                const selected = Number(form.comunidad_id) === Number(comunidad.id);
                return (
                  <button
                    key={comunidad.id}
                    type="button"
                    className={`community-autocomplete__option ${selected ? "is-selected" : ""}`}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => {
                      onSelectComunidad(comunidad);
                      setBusqueda(null);
                      setDropdownOpen(false);
                    }}
                  >
                    <span className="community-autocomplete__name">{comunidad.nombre}</span>
                    <span className="community-autocomplete__meta">
                      Territorio {comunidad.territorio} · Sector {comunidad.sector}
                    </span>
                  </button>
                );
              })}
              {!loading && !error && opcionesFiltradas.length === 0 && (
                <div className="community-autocomplete__message">
                  No se encontraron comunidades.
                </div>
              )}
            </div>

            <button
              type="button"
              className="community-autocomplete__free"
              onMouseDown={(event) => event.preventDefault()}
              onClick={seleccionarOpcionLibre}
            >
              No aparece en el catálogo
            </button>
          </div>
        )}
      </div>

      <p style={{ margin: "0.45rem 0 0", color: "var(--text-muted)", fontSize: "0.78rem", lineHeight: 1.35 }}>
        {form.comunidad_id
          ? "Territorio y sector se completan automáticamente al seleccionar una comunidad del catálogo."
          : "Seleccione una comunidad del catálogo para ubicar correctamente a la paciente en el mapa de riesgo."}
      </p>
    </Field>
  );
}

function Toggle({ label, name, form, set }) {
  const val = form[name] ?? false;
  return (
    <div
      onClick={() => set(name, !val)}
      className={`toggle-control ${val ? "is-on" : ""}`}
    >
      <div className="toggle-mark">
        {val && "✓"}
      </div>
      <span className="toggle-label">
        {label}
      </span>
    </div>
  );
}

function TrimesterChecks({ label, names, form, set }) {
  return (
    <div className="trimester-row">
      <span className="trimester-label">{label}</span>
      <div className="trimester-options">
        <Toggle label="1er trimestre" name={names[0]} form={form} set={set} />
        <Toggle label="2do trimestre" name={names[1]} form={form} set={set} />
        <Toggle label="3er trimestre" name={names[2]} form={form} set={set} />
      </div>
    </div>
  );
}

function AgeRiskChecks({ form }) {
  const selected = form.rango_edad;
  const items = [
    { value: "14_19", label: "14 a 19" },
    { value: "menor_14", label: "< de 14" },
    { value: "mayor_35", label: "> de 35" },
  ];

  return (
    <div className="form-group">
      <label className="input-label">Clasificación por edad</label>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(110px,1fr))", gap: "0.5rem" }}>
        {items.map((item) => {
          const checked = selected === item.value;
          return (
            <div
              key={item.value}
              style={{
                display: "flex", alignItems: "center", gap: "0.5rem",
                padding: "0.5rem 0.65rem", borderRadius: 8,
                background: checked ? "var(--primary-lt)" : "var(--surface2)",
                border: `1.5px solid ${checked ? "var(--primary)" : "var(--border)"}`,
              }}
            >
              <div style={{
                width: 16, height: 16, borderRadius: 4,
                background: checked ? "var(--primary)" : "var(--border)",
                display: "grid", placeItems: "center", flexShrink: 0,
              }}>
                {checked && <span style={{ color: "#fff", fontSize: "0.65rem", fontWeight: 800 }}>✓</span>}
              </div>
              <span style={{ fontSize: "0.82rem", color: checked ? "var(--primary)" : "var(--text-muted)", fontWeight: checked ? 600 : 400 }}>
                {item.label}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function calcularFppDesdeFur(fur) {
  if (!fur) return "";
  const [year, month, day] = String(fur).split("-").map(Number);
  if (!year || !month || !day) return "";
  const fecha = new Date(Date.UTC(year, month - 1, day));
  if (Number.isNaN(fecha.getTime())) return "";
  fecha.setUTCDate(fecha.getUTCDate() + 280);
  return fecha.toISOString().split("T")[0];
}

// ─── ESTADO INICIAL ──────────────────────────────────────────
const INIT = {
  // Establecimiento
  no_expediente: "", cui: "",
  ...ESTABLECIMIENTO_DEFAULTS,
  categoria_servicio: "CAP",
  // Datos personales
  nombres: "", apellidos: "",
  fecha_nacimiento: "", edad_manual: "", edad_calculada: "", rango_edad: "",
  procedencia_fecha_nacimiento: "desconocida",
  clasificacion_alfa_beta: "",
  domicilio: "", municipio: "El Chal", territorio: "",
  sector: "", comunidad: "", comunidad_id: null, telefono: "",
  nivel_estudios: "", ultimo_anio_aprobado: "",
  profesion_oficio: "", estado_civil: "",
  vive_sola: false,
  nombre_esposo_conviviente: "",
  cobertura_igss: false, cobertura_privada: false, cobertura_privada_detalle: "",
  viene_referida: false, referida_de: "",
  es_migrante: false, migrante_municipio_depto_pais: "",
  pueblo: "", comunidad_linguistica: "",
  // Gestación actual
  fur: "", fpp: "",
  eg_confiable_fur: false, eg_confiable_usg: false,
  // Antecedentes obstétricos
  gestas_previas: 0, abortos: 0, partos: 0, partos_vaginales: 0, cesareas: 0,
  nacidos_vivos: 0, nacidos_muertos: 0, hijos_viven: 0,
  muertos_antes_1sem: 0, muertos_despues_1sem: 0,
  cirugia_genito_urinaria: false, infertilidad: false,
  fin_embarazo_anterior: "", fin_embarazo_menos_1anio: false,
  embarazo_planeado: false, fracaso_metodo: "",
  rn_nc: false, rn_normal: false, rn_menor_2500g: false, rn_mayor_4000g: false,
  antec_vih_positivo: false, antec_emb_ectopico_num: 0, antec_emb_ectopico: false,
  antec_gemelares: false, abortos_3_espont_consecutivos: false, antec_violencia: false,
  // Antecedentes personales
  antec_diabetes: false, antec_diabetes_tipo: "", antec_tbc: false, antec_hipertension: false,
  antec_preeclampsia: false, antec_eclampsia: false, antec_cardiopatia: false,
  antec_nefropatia: false, antec_otra_condicion: false, antec_otra_condicion_desc: "",
  cirugia_genito_urinaria_pers: false,
  // Antecedentes familiares
  fam_diabetes: false, fam_tbc: false, fam_hipertension: false,
  fam_preeclampsia: false, fam_eclampsia: false,
  fam_cardiopatia: false, fam_gemelos: false,
  fam_otra_condicion_medica_grave: false,
  // Riesgo social
  fuma_activamente: false, fuma_pasivamente: false,
  consume_drogas: false, consume_alcohol: false,
  fuma_activamente_1er_trimestre: false,
  fuma_activamente_2do_trimestre: false,
  fuma_activamente_3er_trimestre: false,
  fuma_pasivamente_1er_trimestre: false,
  fuma_pasivamente_2do_trimestre: false,
  fuma_pasivamente_3er_trimestre: false,
  consume_alcohol_1er_trimestre: false,
  consume_alcohol_2do_trimestre: false,
  consume_alcohol_3er_trimestre: false,
  consume_drogas_1er_trimestre: false,
  consume_drogas_2do_trimestre: false,
  consume_drogas_3er_trimestre: false,
  violencia_1er_trimestre: false, violencia_2do_trimestre: false,
  violencia_3er_trimestre: false, embarazo_abuso_sexual: false,
  tiene_ficha_riesgo: false,
};

function calcularEdad(fecha) {
  if (!fecha) return { texto: "", anios: "" };

  const nacimiento = new Date(`${fecha}T00:00:00`);
  const hoy = new Date();
  if (Number.isNaN(nacimiento.getTime()) || nacimiento > hoy) {
    return { texto: "", anios: "" };
  }

  let anios = hoy.getFullYear() - nacimiento.getFullYear();
  let meses = hoy.getMonth() - nacimiento.getMonth();
  let dias = hoy.getDate() - nacimiento.getDate();

  if (dias < 0) {
    meses -= 1;
    const ultimoDiaMesAnterior = new Date(hoy.getFullYear(), hoy.getMonth(), 0).getDate();
    dias += ultimoDiaMesAnterior;
  }

  if (meses < 0) {
    anios -= 1;
    meses += 12;
  }

  return {
    texto: `${anios} año${anios !== 1 ? "s" : ""}, ${meses} mes${meses !== 1 ? "es" : ""} y ${dias} día${dias !== 1 ? "s" : ""}`,
    anios,
  };
}

function buildPacientePayload(form) {
  const comunidadLinguisticaConfig = getComunidadLinguisticaConfig(form.pueblo);
  const comunidadLinguistica = comunidadLinguisticaConfig.mode === "automatic"
    ? comunidadLinguisticaConfig.value
    : String(form.comunidad_linguistica || "").trim();
  const payload = {
    ...form,
    pueblo: getPuebloPayloadValue(form.pueblo),
    comunidad_linguistica: comunidadLinguistica,
    comunidad_id: form.comunidad_id ?? null,
    fpp: form.fpp || calcularFppDesdeFur(form.fur),
    antec_diabetes: Boolean(form.antec_diabetes_tipo),
    fuma_activamente: Boolean(
      form.fuma_activamente_1er_trimestre ||
      form.fuma_activamente_2do_trimestre ||
      form.fuma_activamente_3er_trimestre
    ),
    fuma_pasivamente: Boolean(
      form.fuma_pasivamente_1er_trimestre ||
      form.fuma_pasivamente_2do_trimestre ||
      form.fuma_pasivamente_3er_trimestre
    ),
    consume_alcohol: Boolean(
      form.consume_alcohol_1er_trimestre ||
      form.consume_alcohol_2do_trimestre ||
      form.consume_alcohol_3er_trimestre
    ),
    consume_drogas: Boolean(
      form.consume_drogas_1er_trimestre ||
      form.consume_drogas_2do_trimestre ||
      form.consume_drogas_3er_trimestre
    ),
    antec_emb_ectopico: Number(form.antec_emb_ectopico_num || 0) > 0,
  };
  if (payload.comunidad_id) {
    delete payload.comunidad;
    delete payload.territorio;
    delete payload.sector;
  }
  return payload;
}

// ─── COMPONENTE PRINCIPAL ────────────────────────────────────
export default function NuevaPaciente() {
  const { usuario } = useAuth();
  const canViewPatients = canAccess(usuario, ACCESS.patients);
  const { id } = useParams();
  const location = useLocation();
  const { setFocusedField } = useChatbotScreenContext();
  const [step, setStep]       = useState(0);
  const [form, setForm]       = useState(INIT);
  const [cuiError, setCuiError] = useState("");
  const [loading, setLoading] = useState(false);
  const [versionConflict, setVersionConflict] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [reloadError, setReloadError] = useState("");
  const [comunidadesActivas, setComunidadesActivas] = useState([]);
  const [comunidadesLoading, setComunidadesLoading] = useState(true);
  const [comunidadesError, setComunidadesError] = useState("");
  const [modoLibreElChal, setModoLibreElChal] = useState(false);
  const [edadMpEditada, setEdadMpEditada] = useState(false);
  const [fechaCaptacionMp, setFechaCaptacionMp] = useState("");
  const [decisionEdadMp, setDecisionEdadMp] = useState(null);
  const [renapMp, setRenapMp] = useState(null);
  const [contextoMp, setContextoMp] = useState(null);
  const [revisionMp, setRevisionMp] = useState(0);
  const cuiInputRef           = useRef(null);
  const fechaNacimientoRef = useRef(null);
  const fechaCaptacionMpRef = useRef(null);
  const campoOrigenMp = useRef(null);
  const formularioOriginal = useRef(null);
  const navigate              = useNavigate();
  const toast                 = useGlobalToast();
  const editando              = Boolean(id);
  const puedeVerMp = canViewPatients && hasPermission(usuario, "seguimiento_mp.ver");
  const puedeAtestiguarMp = puedeVerMp && hasPermission(usuario, "seguimiento_mp.confirmar");
  const identidadMp = accessIdentity(usuario);
  const contextoClaveMp = JSON.stringify([id, identidadMp, revisionMp]);
  const contextoVigenteMp = contextoMp?.clave === contextoClaveMp ? contextoMp : null;
  const casoMp = contextoVigenteMp?.caso;
  const puedeGuardarMp = !editando || Boolean(contextoVigenteMp?.embarazoActivo && !contextoVigenteMp.error
    && !casoMp?.invalidado_en && casoMp?.estado_verificacion !== "confirmada");
  const captacionMp = casoMp?.fecha_captacion ? normalizeClinicalDate(casoMp.fecha_captacion) || "" : fechaCaptacionMp;
  const hoyGuatemalaMp = getGuatemalaDateInputValue();
  const evidenciaMp = {
    fechaNacimiento: form.fecha_nacimiento,
    procedencia: form.procedencia_fecha_nacimiento,
    fechaCaptacion: captacionMp,
    hoyGuatemala: hoyGuatemalaMp,
  };
  const evaluacionCaptacionMp = evaluarEdadInstitucional(evidenciaMp);
  const captacionInvalidaMp = Boolean(captacionMp) && evaluacionCaptacionMp.resultado === "fecha_invalida";
  const evaluacionEdadMp = captacionInvalidaMp && !casoMp?.fecha_captacion
    ? evaluarEdadInstitucional({ ...evidenciaMp, fechaCaptacion: "" })
    : evaluacionCaptacionMp;
  const avisoEdadMp = edadMpEditada && evaluacionEdadMp.resultado === "bajo_umbral";
  const claveEdadMp = JSON.stringify([
    id, identidadMp, form.fecha_nacimiento, form.procedencia_fecha_nacimiento, captacionMp || hoyGuatemalaMp,
  ]);
  const edadMpCorrecta = decisionEdadMp?.clave === claveEdadMp && decisionEdadMp.correcta;
  const renapMpConfirmado = renapMp === claveEdadMp;
  const abrirModalEdadMp = step === 1 && avisoEdadMp && decisionEdadMp?.clave !== claveEdadMp;
  const chatbotForm = editando ? "editar_paciente" : "nueva_paciente";
  useEffect(() => () => setFocusedField(null), [step, location.key, setFocusedField]);
  const fieldErrors           = useFieldErrors(FIELD_LABELS, inferPacienteFieldErrors);

  const set = (k, v) => {
    if (k === "cui") setCuiError("");
    fieldErrors.clearFieldError(k);

    if (k === "pueblo") {
      const config = getComunidadLinguisticaConfig(v);
      fieldErrors.clearFieldError("comunidad_linguistica");
      setForm((current) => ({
        ...current,
        pueblo: v,
        comunidad_linguistica: config.mode === "automatic"
          ? config.value
          : config.mode === "maya"
            ? IDIOMA_MAYA_DEFAULT
            : "",
      }));
      return;
    }

    if (k === "municipio") {
      setModoLibreElChal(false);
      setForm((current) => ({
        ...current,
        municipio: v,
        ...(current.comunidad_id && !esMunicipioElChal(v)
          ? { comunidad_id: null, territorio: "", sector: "" }
          : {}),
      }));
      return;
    }

    if (k === "comunidad") {
      setForm((current) => ({
        ...current,
        comunidad: v,
        comunidad_id: null,
        ...(current.comunidad_id ? { territorio: "", sector: "" } : {}),
      }));
      return;
    }

    fieldErrors.setFormValue(setForm, k, v);
  };

  const seleccionarComunidad = (comunidad) => {
    fieldErrors.clearFieldError("comunidad");
    fieldErrors.clearFieldError("comunidad_id");
    fieldErrors.clearFieldError("territorio");
    fieldErrors.clearFieldError("sector");
    setModoLibreElChal(false);
    setForm((current) => ({
      ...current,
      comunidad: comunidad.nombre,
      comunidad_id: comunidad.id,
      territorio: String(comunidad.territorio ?? ""),
      sector: String(comunidad.sector ?? ""),
    }));
  };
  const cuiIncompleto = form.cui && !/^\d{13}$/.test(form.cui);
  const goToCuiField = () => {
    setStep(0);
    setTimeout(() => cuiInputRef.current?.focus(), 0);
  };

  useEffect(() => {
    let alive = true;

    api.get("/comunidades/activas")
      .then(({ data }) => {
        if (!alive) return;
        setComunidadesActivas(Array.isArray(data) ? data : []);
      })
      .catch((err) => {
        if (!alive) return;
        setComunidadesError(getErrorMessage(err, "Error al cargar comunidades."));
      })
      .finally(() => {
        if (alive) setComunidadesLoading(false);
      });

    return () => {
      alive = false;
    };
  }, []);

  const aplicarPaciente = useCallback((data) => {
    const valoresEstablecimiento = Object.fromEntries(
      Object.keys(ESTABLECIMIENTO_CATALOGS).map((field) => [field, data[field] ?? null])
    );
    const fechaNacimiento = data.fecha_nacimiento ? data.fecha_nacimiento.split("T")[0] : "";
    const edadDesdeFecha = calcularEdad(fechaNacimiento);
    const comunidadConfig = getComunidadLinguisticaConfig(data.pueblo);
    const loadedForm = {
      ...INIT,
      ...data,
      ...valoresEstablecimiento,
      fecha_nacimiento: fechaNacimiento,
      procedencia_fecha_nacimiento: data.procedencia_fecha_nacimiento || "desconocida",
      edad_manual: data.edad_manual ?? edadDesdeFecha.anios,
      edad_calculada: data.edad_calculada ?? edadDesdeFecha.texto,
      fur: normalizeClinicalDate(data.fur) || "",
      fpp: normalizeClinicalDate(data.fpp) || "",
      fin_embarazo_anterior: data.fin_embarazo_anterior ? data.fin_embarazo_anterior.split("T")[0] : "",
      antec_emb_ectopico_num: data.antec_emb_ectopico_num ?? (data.antec_emb_ectopico ? 1 : 0),
      comunidad_linguistica: comunidadConfig.mode === "automatic"
        ? comunidadConfig.value
        : (data.comunidad_linguistica ?? ""),
      comunidad_id: data.comunidad_id ?? null,
    };
    formularioOriginal.current = loadedForm;
    setForm(loadedForm);
    setEdadMpEditada(false);
    setFechaCaptacionMp("");
    setDecisionEdadMp(null);
    setRenapMp(null);
    setContextoMp(null);
  }, []);

  useEffect(() => {
    if (!editando) return;
    let alive = true;

    api.get(`/pacientes/${id}`)
      .then(({ data }) => {
        if (alive) aplicarPaciente(data);
      })
      .catch(() => { if (alive) toast("Error al cargar datos de la paciente", "error"); });
    return () => { alive = false; };
  }, [editando, id, toast, aplicarPaciente]);

  useEffect(() => {
    if (!editando || !edadMpEditada) return;
    const controller = new AbortController();
    const { signal } = controller;
    // El resumen de completitud identifica el embarazo activo sin cargar su ficha clínica.
    Promise.all([
      api.get(`/pacientes/${id}/completitud`, { signal }).catch((error) => {
        if (error?.response?.status === 404) return { data: null };
        throw error;
      }),
      puedeVerMp ? obtenerSeguimientosMp(id, { signal }) : Promise.resolve([]),
    ]).then(([{ data }, casos]) => {
      if (signal.aborted) return;
      const embarazoActivo = data?.embarazo_id;
      const caso = embarazoActivo
        ? casos.find((seguimiento) => String(seguimiento.embarazo_id) === String(embarazoActivo))
        : null;
      setContextoMp({ clave: contextoClaveMp, embarazoActivo, caso });
    }).catch(() => {
      if (!signal.aborted) setContextoMp({ clave: contextoClaveMp, error: true });
    });
    return () => controller.abort();
  }, [editando, edadMpEditada, id, puedeVerMp, contextoClaveMp]);

  const clasificarEdad = (edad) => {
    if (edad === "" || edad === null || edad === undefined) return "";
    if (edad < 14) return "menor_14";
    if (edad <= 19) return "14_19";
    if (edad <= 35) return "20_35";
    return "mayor_35";
  };

  const fechaDesdeEdad = (edad) => {
    if (!Number.isInteger(edad) || edad < 10 || edad > 60) return "";
    const [anio, mes, dia] = getGuatemalaDateInputValue().split("-").map(Number);
    const ultimoDia = new Date(Date.UTC(anio - edad, mes, 0)).getUTCDate();
    const fecha = new Date(Date.UTC(anio - edad, mes - 1, Math.min(dia, ultimoDia)));
    return fecha.toISOString().split("T")[0];
  };

  const reiniciarDecisionMp = () => {
    setEdadMpEditada(true);
    setDecisionEdadMp(null);
    setRenapMp(null);
  };

  const handleFechaNacimiento = (val) => {
    const edad = calcularEdad(val);
    campoOrigenMp.current = fechaNacimientoRef.current;
    reiniciarDecisionMp();
    fieldErrors.clearFieldError("fecha_nacimiento");
    fieldErrors.clearFieldError("edad_manual");
    setForm((f) => ({
      ...f,
      fecha_nacimiento: val,
      procedencia_fecha_nacimiento: val ? "exacta_declarada" : "desconocida",
      edad_manual: edad.anios,
      edad_calculada: edad.texto,
      rango_edad: clasificarEdad(edad.anios),
    }));
  };

  const handleEdadManual = (val) => {
    const edad = val === "" ? "" : Number(val);
    const fecha = fechaDesdeEdad(edad);
    const edadCalculada = calcularEdad(fecha);
    reiniciarDecisionMp();

    fieldErrors.clearFieldError("edad_manual");
    fieldErrors.clearFieldError("fecha_nacimiento");
    setForm((f) => ({
      ...f,
      edad_manual: edad,
      fecha_nacimiento: fecha,
      procedencia_fecha_nacimiento: edad === "" ? "desconocida" : "estimada",
      edad_calculada: edadCalculada.texto,
      rango_edad: clasificarEdad(edad),
    }));
  };

  const handleFechaCaptacionMp = (fecha) => {
    campoOrigenMp.current = fechaCaptacionMpRef.current;
    reiniciarDecisionMp();
    setFechaCaptacionMp(fecha);
  };

  const confirmarEdadMp = (correcta) => {
    setDecisionEdadMp({ clave: claveEdadMp, correcta });
    setRenapMp(null);
  };

  // FPP automática al ingresar FUR
  const handleFUR = (val) => {
    fieldErrors.clearFieldError("fur");
    fieldErrors.clearFieldError("fpp");
    setForm((f) => ({
      ...f,
      fur: val,
      fpp: val ? calcularFppDesdeFur(val) : "",
    }));
  };

  const next = () => setStep((s) => Math.min(s + 1, STEPS.length - 1));
  const back = () => setStep((s) => Math.max(s - 1, 0));

  const handleSubmit = async () => {
    if (loading || reloading || versionConflict) return;
    if (editando && (!Number.isInteger(form.version) || String(form.id) !== String(id))) return;
    if (!form.no_expediente || !form.nombres || !form.apellidos) {
      const details = [
        !form.no_expediente && { campo: "no_expediente", mensaje: "Campo requerido" },
        !form.nombres && { campo: "nombres", mensaje: "Campo requerido" },
        !form.apellidos && { campo: "apellidos", mensaje: "Campo requerido" },
      ].filter(Boolean);
      fieldErrors.setErrorsFromResponse({ response: { data: { details } } }, "Campos requeridos");
      setStep(!form.no_expediente ? 0 : 1);
      toast("No. expediente, nombres y apellidos son requeridos", "error");
      return;
    }
    if (cuiIncompleto) {
      setCuiError("El CUI debe tener exactamente 13 dígitos.");
      fieldErrors.setErrorsFromResponse(
        { response: { data: { details: [{ campo: "cui", mensaje: "El CUI debe tener exactamente 13 digitos" }] } } },
        "CUI invalido"
      );
      goToCuiField();
      toast("El CUI debe tener exactamente 13 dígitos", "error");
      return;
    }
    const comunidadLinguisticaConfig = getComunidadLinguisticaConfig(form.pueblo);
    if (comunidadLinguisticaConfig.mode === "maya" && !String(form.comunidad_linguistica || "").trim()) {
      fieldErrors.setErrorsFromResponse(
        { response: { data: { details: [{ campo: "comunidad_linguistica", mensaje: "Seleccione el idioma maya correspondiente" }] } } },
        "Campos requeridos"
      );
      setStep(1);
      toast("Seleccione la comunidad lingüística para pueblo Maya", "error");
      return;
    }
    setLoading(true);
    fieldErrors.clearFieldErrors();
    try {
      const payload = buildPacientePayload(form);

      if (editando) {
        // Comparar con el formulario cargado evita guardar defaults/derivados que
        // solo se calcularon para la presentación, sin intervención del usuario.
        const originalPayload = buildPacientePayload(formularioOriginal.current);
        for (const field of Object.keys(payload)) {
          if (field !== "version" && Object.is(payload[field], originalPayload[field])) delete payload[field];
        }
        // La FPP puede haberse corregido manualmente: enviarla junto a una FUR
        // modificada evita que el backend la recalcule por omisión.
        if (Object.hasOwn(payload, "fur")) payload.fpp = form.fpp || calcularFppDesdeFur(form.fur);
        if (form.procedencia_fecha_nacimiento === "exacta_declarada"
          && (Object.hasOwn(payload, "fecha_nacimiento") || Object.hasOwn(payload, "procedencia_fecha_nacimiento"))) {
          payload.fecha_nacimiento = form.fecha_nacimiento;
          payload.procedencia_fecha_nacimiento = form.procedencia_fecha_nacimiento;
        }
      }

      if ((!editando || edadMpEditada) && puedeGuardarMp) {
        const decision = crearDecisionSeguimientoMp({
          version: casoMp?.version ?? 0,
          fechaCaptacion: captacionInvalidaMp ? "" : captacionMp,
          renapConfirmado: renapMpConfirmado,
          fueRevisada: edadMpCorrecta,
          puedeConfirmar: puedeAtestiguarMp,
          evaluacion: evaluacionEdadMp,
        });
        if (decision) payload.seguimiento_mp = decision;
      }

      const { data } = editando
        ? await api.put(`/pacientes/${id}`, payload)
        : await api.post("/pacientes", payload);

      if (payload.seguimiento_mp) notificarSeguimientoMpActualizado();
      if (editando && edadMpEditada && (!contextoVigenteMp || contextoVigenteMp.error)
        && ["bajo_umbral", "requiere_verificacion"].includes(evaluacionEdadMp.resultado)) {
        toast("Datos clínicos guardados. Revise el seguimiento de edad desde el expediente.", "info");
      }

      if (editando && Number.isInteger(data.version)) {
        formularioOriginal.current = { ...form, version: data.version };
        setForm((current) => ({ ...current, version: data.version }));
      }
      toast(editando ? "Paciente actualizada exitosamente" : "Paciente registrada exitosamente", "success");
      setTimeout(() => navigate(canViewPatients ? `/pacientes/${editando ? id : data.id}` : "/dashboard"), 800);
    } catch (e) {
      if (e?.response?.status === 409 && e?.response?.data?.code === "PATIENT_VERSION_CONFLICT") {
        setVersionConflict(true);
        return;
      }
      if (e?.response?.status === 409 && [
        "SEGUIMIENTO_MP_CONFLICTO", "SEGUIMIENTO_MP_CAPTACION_CONFLICTO", "SEGUIMIENTO_MP_EMBARAZO_REQUERIDO",
      ].includes(e.response.data?.code)) {
        setRevisionMp((revision) => revision + 1);
        setDecisionEdadMp(null);
        setRenapMp(null);
        setStep(1);
        toast("Cambió el seguimiento. Revise la edad y vuelva a guardar.", "error");
        return;
      }
      const result = fieldErrors.setErrorsFromResponse(e, "Error al guardar");
      const msg = result.message;
      if (msg.toLowerCase().includes("cui")) {
        setCuiError(msg);
        goToCuiField();
      } else if (result.firstField === "no_expediente" || result.firstField === "cui" || Object.hasOwn(ESTABLECIMIENTO_CATALOGS, result.firstField)) {
        setStep(0);
      } else if (result.firstField === "nombres" || result.firstField === "apellidos") {
        setStep(1);
      }
      toast(msg, "error");
    } finally {
      setLoading(false);
    }
  };

  const reloadPatient = async () => {
    if (reloading) return;
    setReloading(true);
    setReloadError("");
    try {
      const { data } = await api.get(`/pacientes/${id}`);
      if (!Number.isInteger(data.version) || data.version < 1) throw new Error("Versión inválida");
      aplicarPaciente(data);
      fieldErrors.clearFieldErrors();
      setCuiError("");
      setModoLibreElChal(false);
      setVersionConflict(false);
      setStep(0);
      toast("Versión reciente cargada. Revise los datos antes de continuar.", "success");
    } catch {
      setReloadError("No se pudo cargar el expediente. Sus datos siguen en el formulario. Intente nuevamente.");
    } finally {
      setReloading(false);
    }
  };

  const p = { form, set };
  const comunidadCatalogoSeleccionada = Boolean(form.comunidad_id);
  const nombrePaciente = `${form.nombres || ""} ${form.apellidos || ""}`.trim();
  const CurrentStepIcon = STEPS[step].icon;

  return (
    <div className="clinical-form-page">
      {/* HEADER */}
      <div className="clinical-form-header">
        <button className="btn-secondary" onClick={() => navigate(canViewPatients ? "/pacientes" : "/dashboard")}>
          <ChevronLeft size={15} /> Volver
        </button>
        <div className="clinical-form-title">
          <span className="clinical-form-kicker">
            {editando ? "Actualización de expediente" : "Nuevo ingreso clínico"}
          </span>
          <h1>
            {editando ? "Editando datos de la paciente" : "Nueva paciente"}
          </h1>
          <p>
            {editando
              ? nombrePaciente || "Cargando datos de la paciente..."
              : "Ficha Clínica Prenatal y Puerperio — MSPAS"}
          </p>
        </div>
      </div>

      {versionConflict && <PatientVersionConflict onReload={reloadPatient} loading={reloading} error={reloadError} />}

      {/* STEPPER */}
      <div className="clinical-stepper" role="tablist" aria-label="Etapas del registro de paciente">
        {STEPS.map((s, i) => {
          const Icon = s.icon;
          const done    = i < step;
          const current = i === step;
          return (
            <button
              key={i}
              onClick={() => setStep(i)}
              type="button"
              role="tab"
              aria-selected={current}
              aria-current={current ? "step" : undefined}
              className={`clinical-step ${done ? "is-done" : ""} ${current ? "is-current" : ""}`}
            >
              <Icon size={14} />
              {done ? "✓ " : ""}{s.label}
            </button>
          );
        })}
      </div>

      {/* FORM CARD */}
      <div className="card clinical-form-card" onFocusCapture={(event) => {
        const selected = captureFormField(event.target.dataset.chatbotField, chatbotForm, location.key);
        if (selected) setFocusedField(selected);
      }}>
        <FormErrorContext.Provider value={fieldErrors}>
        <div key={step} className="clinical-stage-intro">
          <div className="clinical-stage-icon" aria-hidden="true">
            <CurrentStepIcon size={22} />
          </div>
          <div className="clinical-stage-copy">
            <span>Etapa {step + 1} de {STEPS.length}</span>
            <h2>{STEPS[step].label}</h2>
            <p>{STEPS[step].description}</p>
          </div>
          <div className="clinical-stage-count" aria-hidden="true">
            {String(step + 1).padStart(2, "0")}
          </div>
        </div>
        {fieldErrors.summary.length > 0 && (
          <div className="error-box" style={{ marginBottom: "1rem" }}>
            <strong>Revisa estos datos:</strong>{" "}
            {fieldErrors.summary.map((error) => `${error.label}: ${error.message}`).join(" | ")}
          </div>
        )}
        {/* ── STEP 0: ESTABLECIMIENTO ── */}
        {step === 0 && (
          <div>
            <div className="form-section">
              <div className="form-section-header">Datos del Establecimiento</div>
              <div className="form-section-body col-2">
                <Input label="No. de Expediente" name="no_expediente" required form={form} set={set} placeholder="Ej: 01/2026" />
                <Input
                  label="CUI (DPI)"
                  name="cui"
                  form={form}
                  set={(name, value) => set(name, String(value).replace(/\D/g, "").slice(0, 13))}
                  placeholder="13 dígitos"
                  maxLength={13}
                  inputMode="numeric"
                  pattern="[0-9]*"
                  inputRef={cuiInputRef}
                />
                {cuiError && (
                  <div style={{
                    gridColumn: "1 / -1",
                    display: "flex",
                    alignItems: "flex-start",
                    gap: "0.55rem",
                    padding: "0.75rem 0.85rem",
                    borderRadius: 8,
                    border: "1px solid var(--danger)",
                    background: "var(--danger-lt)",
                    color: "var(--danger)",
                    fontSize: "0.82rem",
                    fontWeight: 600,
                  }}>
                    <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                    <span>{cuiError}</span>
                  </div>
                )}
                <EstablecimientoSelect label="Nombre del Establecimiento" name="nombre_establecimiento" {...p} editando={editando} />
                <EstablecimientoSelect label="Distrito" name="distrito" {...p} editando={editando} />
                <EstablecimientoSelect label="Área de Salud" name="area_salud" {...p} editando={editando} />
                <Select label="Categoría" name="categoria_servicio" form={form} set={set}
                  options={[
                    { value: "CCS", label: "CCS" },
                    { value: "PS",  label: "PS" },
                    { value: "CS_B", label: 'CS "B"' },
                    { value: "CS_A", label: 'CS "A"' },
                    { value: "CAP",  label: "CAP" },
                  ]}
                />
              </div>
            </div>
          </div>
        )}

        {/* ── STEP 1: DATOS PERSONALES ── */}
        {step === 1 && (
          <div>
            <div className="form-section">
              <div className="form-section-header">Datos de la Embarazada</div>
              <div className="form-section-body col-2">
                <Input label="Nombres" name="nombres" required form={form} set={set} />
                <Input label="Apellidos" name="apellidos" required form={form} set={set} />
                <Field label="Fecha de Nacimiento" name="fecha_nacimiento" controlId="fecha_nacimiento">
                  <input
                    ref={fechaNacimientoRef}
                    className={fieldErrors.inputClass("fecha_nacimiento")}
                    type="date"
                    id="fecha_nacimiento"
                    name="fecha_nacimiento"
                    max={getGuatemalaDateInputValue()}
                    data-chatbot-field={patientFieldId("fecha_nacimiento")}
                    value={form.fecha_nacimiento}
                    onChange={(e) => handleFechaNacimiento(e.target.value)}
                  />
                  {form.fecha_nacimiento && form.procedencia_fecha_nacimiento === "desconocida" && (
                    <button type="button" className="btn-secondary" onClick={() => handleFechaNacimiento(form.fecha_nacimiento)}>
                      Declarar la fecha como exacta
                    </button>
                  )}
                </Field>
                <Field label="Edad" name="edad_manual" controlId="edad_manual">
                  <input
                    className={fieldErrors.inputClass("edad_manual")}
                    name="edad_manual"
                    id="edad_manual"
                    type="number"
                    min="10"
                    max="60"
                    value={form.edad_manual ?? ""}
                    onChange={(e) => handleEdadManual(e.target.value)}
                    placeholder="Si no conoce la fecha, ingrese edad"
                    readOnly={Boolean(form.fecha_nacimiento && form.procedencia_fecha_nacimiento !== "estimada")}
                  />
                </Field>
                {(!editando || edadMpEditada) && (
                  <CamposVerificacionEdadMp
                    fechaCaptacion={captacionMp}
                    fechaCaptacionRef={fechaCaptacionMpRef}
                    onFechaCaptacion={handleFechaCaptacionMp}
                    renapConfirmado={renapMpConfirmado}
                    onRenapConfirmado={(confirmado) => setRenapMp(confirmado ? claveEdadMp : null)}
                    puedeConfirmar={puedeAtestiguarMp && puedeGuardarMp && evaluacionEdadMp.resultado === "bajo_umbral"}
                    fueRevisada={edadMpCorrecta && puedeGuardarMp}
                    estimada={form.procedencia_fecha_nacimiento !== "exacta_declarada"}
                    soloCaptacion={evaluacionEdadMp.resultado === "alcanza_umbral"}
                    fechaCaptacionBloqueada={Boolean(casoMp?.fecha_captacion)}
                    fechaCaptacionInvalida={captacionInvalidaMp}
                    onRevisarEdad={!edadMpCorrecta && avisoEdadMp ? () => {
                      campoOrigenMp.current = fechaNacimientoRef.current;
                      setDecisionEdadMp(null);
                    } : undefined}
                  />
                )}
                {edadMpCorrecta && editando && contextoVigenteMp && !puedeGuardarMp && (
                  <p role="status">Edad ingresada revisada. Consulte el seguimiento del embarazo correspondiente desde el expediente.</p>
                )}
                <AgeRiskChecks form={form} />
                {form.edad_calculada && (
                  <div className="age-preview">
                    Edad calculada: <strong>{form.edad_calculada}</strong>
                  </div>
                )}
                <Select label="Alfabeta" name="clasificacion_alfa_beta" form={form} set={set}
                  options={[
                    { value: "SI", label: "Sí" },
                    { value: "NO", label: "No" },
                  ]}
                />
                <Input label="Domicilio" name="domicilio" form={form} set={set} />
                <Select label="Municipio" name="municipio" form={form} set={set} options={MUNICIPIOS_PETEN} />
                <ComunidadField
                  form={form}
                  set={set}
                  comunidades={comunidadesActivas}
                  loading={comunidadesLoading}
                  error={comunidadesError}
                  modoLibreElChal={modoLibreElChal}
                  setModoLibreElChal={setModoLibreElChal}
                  onSelectComunidad={seleccionarComunidad}
                />
                <Select label="Territorio" name="territorio" form={form} set={set}
                  options={["1", "2", "3", "4"]}
                  disabled={comunidadCatalogoSeleccionada}
                  helpText={comunidadCatalogoSeleccionada ? "Se completa automáticamente por la comunidad seleccionada." : ""}
                />
                <Select label="Sector" name="sector" form={form} set={set}
                  options={["A", "B"]}
                  disabled={comunidadCatalogoSeleccionada}
                  helpText={comunidadCatalogoSeleccionada ? "Se completa automáticamente por la comunidad seleccionada." : ""}
                />
                <Input label="Teléfono" name="telefono" form={form} set={set} />
              </div>
            </div>

            <div className="form-section">
              <div className="form-section-header">Situación Personal</div>
              <div className="form-section-body col-2">
                <Select label="Nivel de Estudios" name="nivel_estudios" form={form} set={set}
                  options={[
                    { value: "ninguno",      label: "Ninguno" },
                    { value: "primaria",     label: "Primaria" },
                    { value: "basico",       label: "Básico" },
                    { value: "diversificado",label: "Diversificado" },
                    { value: "universitaria",label: "Universitaria" },
                  ]}
                />
                <Input label="Último año aprobado" name="ultimo_anio_aprobado" type="number" form={form} set={set} />
                <Input label="Profesión u oficio" name="profesion_oficio" form={form} set={set} />
                <Select label="Estado Civil" name="estado_civil" form={form} set={set}
                  options={[
                    { value: "casada",    label: "Casada" },
                    { value: "unida",     label: "Unida" },
                    { value: "soltera",   label: "Soltera" },
                    { value: "separada",  label: "Separada" },
                  ]}
                />
                <Field label="¿Vive sola?" name="vive_sola">
                  <select
                    className={fieldErrors.inputClass("vive_sola")}
                    name="vive_sola"
                    value={form.vive_sola === "" ? "" : String(form.vive_sola)}
                    onChange={(e) => set("vive_sola", e.target.value === "true")}
                  >
                    <option value="">— Seleccionar —</option>
                    <option value="true">Sí</option>
                    <option value="false">No</option>
                  </select>
                </Field>
                <Input label="Nombre del esposo/conviviente" name="nombre_esposo_conviviente" form={form} set={set} />
              </div>
            </div>

            <div className="form-section">
              <div className="form-section-header">Identidad y Origen</div>
              <div className="form-section-body col-2">
                <Select label="Pueblo" name="pueblo" form={form} set={set}
                  options={PUEBLO_OPTIONS}
                />
                <ComunidadLinguisticaField form={form} set={set} />
              </div>
              <div className="form-section-body col-2" style={{ marginTop: "0.75rem" }}>
                <Toggle label="Es migrante" name="es_migrante" {...p} />
                {form.es_migrante && (
                  <Input label="Municipio/Dpto/País de origen" name="migrante_municipio_depto_pais" form={form} set={set} />
                )}
              </div>
            </div>

            <div className="form-section">
              <div className="form-section-header">Cobertura y Referencia</div>
              <div className="form-section-body col-2">
                <Toggle label="Cobertura IGSS" name="cobertura_igss" {...p} />
                <Toggle label="Cobertura Privada" name="cobertura_privada" {...p} />
                {form.cobertura_privada && (
                  <Input label="Especifique cobertura privada" name="cobertura_privada_detalle" form={form} set={set} />
                )}
                <Toggle label="Viene referida" name="viene_referida" {...p} />
                {form.viene_referida && (
                  <Input label="¿De dónde?" name="referida_de" form={form} set={set} />
                )}
              </div>
            </div>
          </div>
        )}

        {/* ── STEP 2: GESTACIÓN ACTUAL ── */}
        {step === 2 && (
          <div>
            <div className="form-section">
              <div className="form-section-header">Gestación Actual</div>
              <div className="form-section-body col-2">
                <Field label="FUR (Fecha Última Regla)" required name="fur">
                  <input className={fieldErrors.inputClass("fur")} name="fur" type="date" value={form.fur}
                    data-chatbot-field={patientFieldId("fur")}
                    onChange={(e) => handleFUR(e.target.value)} />
                </Field>
                <Input label="FPP (Fecha Probable de Parto)" name="fpp" type="date" form={form} set={set} />
                <Toggle label="EG confiable por FUR" name="eg_confiable_fur" {...p} />
                <Toggle label="EG confiable por USG" name="eg_confiable_usg" {...p} />
              </div>
            </div>

            <div className="form-section">
              <div className="form-section-header">Antecedentes Obstétricos</div>
              <div className="form-section-body col-4">
                <Input label="Gestas previas" name="gestas_previas" type="number" form={form} set={set} />
                <Input label="Abortos" name="abortos" type="number" form={form} set={set} />
                <Input label="Partos" name="partos" type="number" form={form} set={set} />
                <Input label="Partos vaginales" name="partos_vaginales" type="number" form={form} set={set} />
                <Input label="Cesáreas" name="cesareas" type="number" form={form} set={set} />
                <Input label="Nacidos vivos" name="nacidos_vivos" type="number" form={form} set={set} />
                <Input label="Nacidos muertos" name="nacidos_muertos" type="number" form={form} set={set} />
                <Input label="Hijos que viven" name="hijos_viven" type="number" form={form} set={set} />
                <Input label="Muertos antes 1ª sem." name="muertos_antes_1sem" type="number" form={form} set={set} />
                <Input label="Muertos después 1ª sem." name="muertos_despues_1sem" type="number" form={form} set={set} />
                <Input label="Emb. ectópico" name="antec_emb_ectopico_num" type="number" form={form} set={set} min="0" />
              </div>
              <div className="form-section-body col-2" style={{ marginTop: "0.75rem" }}>
                <Toggle label="Antecedentes gemelares" name="antec_gemelares" {...p} />
                <Toggle label="3 espont. consecutivos" name="abortos_3_espont_consecutivos" {...p} />
              </div>
              <div style={{ padding: "0 1rem 1rem" }}>
                <div style={{
                  border: "1.5px solid var(--border)", borderRadius: 10,
                  padding: "0.85rem", background: "var(--surface2)",
                }}>
                  <div style={{ fontSize: "0.75rem", color: "var(--primary)", fontWeight: 700, marginBottom: "0.65rem", textTransform: "uppercase", letterSpacing: "0.06em" }}>
                    Ultimo Previo
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(130px,1fr))", gap: "0.55rem" }}>
                    <Toggle label="N/C" name="rn_nc" {...p} />
                    <Toggle label="Normal" name="rn_normal" {...p} />
                    <Toggle label="< 2500g" name="rn_menor_2500g" {...p} />
                    <Toggle label=">= 4000g" name="rn_mayor_4000g" {...p} />
                  </div>
                </div>
              </div>
            </div>

            <div className="form-section">
              <div className="form-section-header">Fin del Embarazo Anterior</div>
              <div className="form-section-body col-2">
                <Input label="Fecha fin embarazo anterior" name="fin_embarazo_anterior" type="date" form={form} set={set} />
                <Toggle label="Menos de 1 año desde último embarazo" name="fin_embarazo_menos_1anio" {...p} />
              </div>
            </div>

            <div className="form-section">
              <div className="form-section-header">Planificación</div>
              <div className="form-section-body col-2">
                <Toggle label="Embarazo planeado" name="embarazo_planeado" {...p} />
                <Select label="Fracaso de método anticonceptivo" name="fracaso_metodo" form={form} set={set}
                  options={[
                    { value: "no",        label: "No usaba" },
                    { value: "barrera",   label: "Barrera" },
                    { value: "hormonal",  label: "Hormonal" },
                    { value: "DIU",       label: "DIU" },
                    { value: "natural",   label: "Natural" },
                    { value: "emergencia",label: "Emergencia" },
                  ]}
                />
              </div>
            </div>
          </div>
        )}

        {/* ── STEP 3: ANTECEDENTES ── */}
        {step === 3 && (
          <div>
            <div className="form-section">
              <div className="form-section-header">Antecedentes Personales</div>
              <div className="form-section-body col-2" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(200px,1fr))", gap: "0.6rem" }}>
                <Toggle label="Tuberculosis" name="antec_tbc" {...p} />
                <Select label="Diabetes" name="antec_diabetes_tipo" form={form} set={set}
                  options={[
                    { value: "1", label: "Tipo 1" },
                    { value: "2", label: "Tipo 2" },
                    { value: "G", label: "Gestacional" },
                  ]}
                />
                <Toggle label="Hipertensión arterial" name="antec_hipertension" {...p} />
                <Toggle label="Preeclampsia" name="antec_preeclampsia" {...p} />
                <Toggle label="Eclampsia" name="antec_eclampsia" {...p} />
                <Toggle label="Otra condición médica grave" name="antec_otra_condicion" {...p} />
                <Toggle label="Cirugía génito-urinaria" name="cirugia_genito_urinaria_pers" {...p} />
                <Toggle label="Infertilidad" name="infertilidad" {...p} />
                <Toggle label="Cardiopatía" name="antec_cardiopatia" {...p} />
                <Toggle label="Nefropatía" name="antec_nefropatia" {...p} />
                <Toggle label="Violencia" name="antec_violencia" {...p} />
                <Toggle label="VIH+" name="antec_vih_positivo" {...p} />
              </div>
              {form.antec_otra_condicion && (
                <div style={{ marginTop: "0.75rem" }}>
                  <Input label="Describa la condición" name="antec_otra_condicion_desc" form={form} set={set} />
                </div>
              )}
            </div>

            <div className="form-section">
              <div className="form-section-header">Antecedentes Familiares</div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(200px,1fr))", gap: "0.6rem", padding: "1rem" }}>
                <Toggle label="Diabetes" name="fam_diabetes" {...p} />
                <Toggle label="Tuberculosis" name="fam_tbc" {...p} />
                <Toggle label="Hipertensión" name="fam_hipertension" {...p} />
                <Toggle label="Preeclampsia" name="fam_preeclampsia" {...p} />
                <Toggle label="Eclampsia" name="fam_eclampsia" {...p} />
                <Toggle label="Otra condición médica grave" name="fam_otra_condicion_medica_grave" {...p} />
              </div>
            </div>
          </div>
        )}

        {/* ── STEP 4: RIESGO SOCIAL ── */}
        {step === 4 && (
          <div>
            <div className="form-section">
              <div className="form-section-header">Hábitos por trimestre</div>
              <div className="trimester-list">
                <TrimesterChecks
                  label="Fuma activamente"
                  names={["fuma_activamente_1er_trimestre", "fuma_activamente_2do_trimestre", "fuma_activamente_3er_trimestre"]}
                  {...p}
                />
                <TrimesterChecks
                  label="Fuma pasivamente"
                  names={["fuma_pasivamente_1er_trimestre", "fuma_pasivamente_2do_trimestre", "fuma_pasivamente_3er_trimestre"]}
                  {...p}
                />
                <TrimesterChecks
                  label="Consume alcohol"
                  names={["consume_alcohol_1er_trimestre", "consume_alcohol_2do_trimestre", "consume_alcohol_3er_trimestre"]}
                  {...p}
                />
                <TrimesterChecks
                  label="Consume drogas"
                  names={["consume_drogas_1er_trimestre", "consume_drogas_2do_trimestre", "consume_drogas_3er_trimestre"]}
                  {...p}
                />
              </div>
            </div>

            <div className="form-section">
              <div className="form-section-header">Violencia (por trimestre)</div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(200px,1fr))", gap: "0.6rem", padding: "1rem" }}>
                <Toggle label="Violencia 1er trimestre" name="violencia_1er_trimestre" {...p} />
                <Toggle label="Violencia 2do trimestre" name="violencia_2do_trimestre" {...p} />
                <Toggle label="Violencia 3er trimestre" name="violencia_3er_trimestre" {...p} />
              </div>
            </div>

            <div className="form-section">
              <div className="form-section-header">Embarazo producto de violencia sexual</div>
              <div style={{ padding: "1rem" }}>
                <Toggle label="Sí, embarazo producto de violencia sexual" name="embarazo_abuso_sexual" {...p} />
              </div>
            </div>

            <div className="form-section">
              <div className="form-section-header">Ficha de Riesgo Obstétrico</div>
              <div style={{ padding: "1rem" }}>
                <Toggle label="Ya se llenó ficha de riesgo obstétrico" name="tiene_ficha_riesgo" {...p} />
                <p style={{ fontSize: "0.8rem", color: "var(--text-muted)", marginTop: "0.5rem" }}>
                  Podrá registrar la ficha de riesgo completa desde el expediente de la paciente.
                </p>
              </div>
            </div>
          </div>
        )}

        {/* ── STEP 5: CONFIRMAR ── */}
        {step === 5 && (
          <div>
            <div style={{
              background: "var(--surface2)", borderRadius: 12, padding: "1.25rem",
              marginBottom: "1rem", border: "1px solid var(--border)",
            }}>
              <h3 style={{ fontSize: "0.9rem", fontWeight: 700, color: "var(--primary)", marginBottom: "1rem" }}>
                Resumen del registro
              </h3>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(220px,1fr))", gap: "0.75rem" }}>
                {[
                  ["No. Expediente", form.no_expediente],
                  ["CUI", form.cui],
                  ["Nombres", form.nombres],
                  ["Apellidos", form.apellidos],
                  ["Establecimiento", form.nombre_establecimiento],
                  ["Categoría", form.categoria_servicio],
                  ["Municipio", form.municipio],
                  ["Comunidad", form.comunidad],
                  ["Pueblo", form.pueblo],
                  ["Estado civil", form.estado_civil],
                  ["FUR", form.fur],
                  ["FPP", form.fpp],
                  ["Gestas previas", form.gestas_previas],
                  ["Partos", form.partos],
                  ["Partos vaginales", form.partos_vaginales],
                  ["Cesáreas", form.cesareas],
                  ["Abortos", form.abortos],
                ].map(([lbl, val]) => val !== "" && val !== null && val !== undefined ? (
                  <div key={lbl}>
                    <div style={{ fontSize: "0.68rem", color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: "0.07em", fontWeight: 600 }}>{lbl}</div>
                    <div style={{ fontSize: "0.88rem", color: "var(--text)", fontWeight: 500, marginTop: 2 }}>{String(val)}</div>
                  </div>
                ) : null)}
              </div>
            </div>

            {(!form.no_expediente || !form.nombres || !form.apellidos) && (
              <div style={{
                background: "var(--danger-lt)", border: "1.5px solid var(--danger)",
                borderRadius: 10, padding: "0.9rem 1.1rem",
                color: "var(--danger)", fontSize: "0.85rem", fontWeight: 500,
              }}>
                ⚠ Faltan campos requeridos: No. expediente, Nombres y Apellidos.
                Regresa a los pasos anteriores para completarlos.
              </div>
            )}
          </div>
        )}

        {/* NAVEGACIÓN */}
        <div className="clinical-form-actions">
          <button
            className="btn-secondary"
            onClick={back}
            disabled={step === 0}
            style={{ display: "flex", alignItems: "center", gap: "0.4rem" }}
          >
            <ChevronLeft size={15} /> Atrás
          </button>

          <div className="clinical-form-actions-copy" aria-live="polite">
            <span>Paso {step + 1} de {STEPS.length}</span>
            <strong>{STEPS[step].label}</strong>
          </div>

          {step < STEPS.length - 1 ? (
            <button
              className="btn-primary"
              onClick={next}
              style={{ display: "flex", alignItems: "center", gap: "0.4rem" }}
            >
              Siguiente <ChevronRight size={15} />
            </button>
          ) : (
            <button
              className="btn-primary"
              onClick={handleSubmit}
              disabled={loading || reloading || versionConflict || (editando && (!Number.isInteger(form.version) || String(form.id) !== String(id))) || !form.no_expediente || !form.nombres || !form.apellidos}
              style={{ display: "flex", alignItems: "center", gap: "0.4rem" }}
            >
              <Save size={15} />
              {loading ? "Guardando..." : editando ? "Guardar cambios" : "Registrar paciente"}
            </button>
          )}
        </div>
        {abrirModalEdadMp && (
          <ModalVerificacionEdadMp
            edad={evaluacionEdadMp.edad}
            onConfirmar={() => confirmarEdadMp(true)}
            onRevisar={() => confirmarEdadMp(false)}
            returnFocusRef={campoOrigenMp}
          />
        )}
        </FormErrorContext.Provider>
      </div>
    </div>
  );
}
