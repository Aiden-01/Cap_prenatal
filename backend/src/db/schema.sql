-- ============================================================
-- SISTEMA DE EXPEDIENTES CLÍNICOS PRENATALES - CAP EL CHAL
-- Schema completo v2.0
-- Basado en: Ficha Clínica Prenatal y Puerperio MSPAS
--            (Programa Nacional de Salud Reproductiva)
-- Autor tesis: Hugo Yondani Corado Hernández (690-21-10427)
-- UMG — Facultad de Ingeniería en Sistemas
-- ============================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ============================================================
-- AUTENTICACIÓN
-- ============================================================

CREATE TABLE IF NOT EXISTS roles (
  id          SERIAL PRIMARY KEY,
  nombre      VARCHAR(50) UNIQUE NOT NULL, -- 'director' | 'admin' | 'personal_salud'
  descripcion TEXT
);

CREATE TABLE IF NOT EXISTS usuarios (
  id              SERIAL PRIMARY KEY,
  nombre_completo VARCHAR(150) NOT NULL,
  username        VARCHAR(80)  UNIQUE NOT NULL,
  password_hash   VARCHAR(255) NOT NULL,
  rol_id          INTEGER NOT NULL REFERENCES roles(id),
  activo          BOOLEAN DEFAULT TRUE,
  created_at      TIMESTAMPTZ DEFAULT NOW(),
  updated_at      TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS auth_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  refresh_token_hash CHAR(64) NOT NULL,
  previous_refresh_token_hash CHAR(64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_activity_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  absolute_expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  revoked_reason VARCHAR(80),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT auth_sessions_absolute_after_created
    CHECK (absolute_expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS idx_auth_sessions_usuario
  ON auth_sessions (usuario_id);
CREATE UNIQUE INDEX IF NOT EXISTS ux_auth_sessions_refresh_token_hash
  ON auth_sessions (refresh_token_hash);
CREATE INDEX IF NOT EXISTS idx_auth_sessions_active_user
  ON auth_sessions (usuario_id, absolute_expires_at)
  WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_auth_sessions_expiration
  ON auth_sessions (absolute_expires_at, revoked_at);

CREATE TABLE IF NOT EXISTS schema_migrations (
  filename TEXT PRIMARY KEY,
  checksum CHAR(64) NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS permisos (
  id          SERIAL PRIMARY KEY,
  codigo      VARCHAR(80) UNIQUE NOT NULL,
  descripcion VARCHAR(255) NOT NULL,
  categoria   VARCHAR(50) NOT NULL
);

CREATE TABLE IF NOT EXISTS usuario_permisos (
  id              SERIAL PRIMARY KEY,
  usuario_id      INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  permiso_id      INTEGER NOT NULL REFERENCES permisos(id) ON DELETE CASCADE,
  otorgado_por    INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  fecha_otorgado  TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(usuario_id, permiso_id)
);

INSERT INTO permisos (codigo, descripcion, categoria)
VALUES ('auditoria.ver', 'Consultar historial de auditoria', 'auditoria')
ON CONFLICT (codigo) DO UPDATE SET descripcion = EXCLUDED.descripcion, categoria = EXCLUDED.categoria;

-- Historial: solo director por defecto; admin requiere concesión manual.
-- personal_salud no puede recibir auditoria.ver (validado en permisosService).
INSERT INTO usuario_permisos (usuario_id, permiso_id)
SELECT u.id, p.id FROM usuarios u
JOIN roles r ON r.id = u.rol_id
JOIN permisos p ON p.codigo = 'auditoria.ver'
WHERE r.nombre = 'director'
ON CONFLICT (usuario_id, permiso_id) DO NOTHING;

-- ============================================================
-- MÓDULO 1 — DATOS GENERALES DE LA PACIENTE
-- Página 1-4 de la Ficha Clínica Prenatal y Puerperio MSPAS
-- Separación clara: no_expediente (del servicio) vs cui (DPI persona)
-- ============================================================

CREATE TABLE IF NOT EXISTS pacientes (
  id                        SERIAL PRIMARY KEY,

  -- ── Identificación del expediente y la persona ──────────────
  no_expediente             VARCHAR(30) UNIQUE NOT NULL, -- Número asignado por el servicio
  cui                       VARCHAR(13),                 -- DPI guatemalteco (13 dígitos)

  -- ── Datos del establecimiento ───────────────────────────────
  nombre_establecimiento    VARCHAR(150),
  distrito                  VARCHAR(100),
  area_salud                VARCHAR(150),
  -- Categoría del servicio: CCS | PS | CS_B | CS_A
  categoria_servicio        VARCHAR(10) CHECK (categoria_servicio IN ('CCS','PS','CS_B','CS_A','CAP')),

  -- ── Datos de la embarazada ───────────────────────────────────
  nombres                   VARCHAR(150) NOT NULL,
  apellidos                 VARCHAR(150) NOT NULL,
  fecha_nacimiento          DATE,
  edad_manual               INTEGER,
  edad_calculada            VARCHAR(80),
  -- Clasificación edad al momento del registro (calculada en backend, guardada para histórico)
  rango_edad                VARCHAR(10) CHECK (rango_edad IN ('menor_14','14_19','20_35','mayor_35')),
  -- Alfa/Beta (sistema clasificación interna MSPAS)
  clasificacion_alfa_beta   VARCHAR(5)  CHECK (clasificacion_alfa_beta IN ('SI','NO','ALFA','BETA')),

  domicilio                 VARCHAR(255),
  municipio                 VARCHAR(100),
  territorio                VARCHAR(100),
  sector                    VARCHAR(80),
  comunidad                 VARCHAR(100),
  telefono                  VARCHAR(20),

  -- Cobertura
  cobertura_igss            BOOLEAN DEFAULT FALSE,
  cobertura_privada         BOOLEAN DEFAULT FALSE,
  cobertura_privada_detalle VARCHAR(100),

  -- Referencia
  viene_referida            BOOLEAN DEFAULT FALSE,
  referida_de               VARCHAR(150),

  -- Estudios y situación personal
  -- Nivel: ninguno | primaria | secundaria | universitaria
  nivel_estudios            VARCHAR(20) CHECK (nivel_estudios IN ('ninguno','primaria','basico','diversificado','universitaria','secundaria')),
  ultimo_anio_aprobado      INTEGER,
  profesion_oficio          VARCHAR(100),

  -- Estado civil: casada | unida | soltera | separada | vive_sola
  estado_civil              VARCHAR(15) CHECK (estado_civil IN ('casada','unida','soltera','separada','vive_sola')),
  vive_sola                 BOOLEAN DEFAULT FALSE,

  nombre_esposo_conviviente VARCHAR(200),

  -- Migración
  es_migrante               BOOLEAN DEFAULT FALSE,
  migrante_municipio_depto_pais VARCHAR(150),

  -- Identidad étnica: maya | garifuna | xinca | mestizo | otro
  pueblo                    VARCHAR(15) CHECK (pueblo IN ('maya','garifuna','xinca','mestizo','otro')),
  comunidad_linguistica     VARCHAR(80),

  -- ── Hábitos / factores de riesgo social ─────────────────────
  fuma_activamente          BOOLEAN DEFAULT FALSE,
  fuma_pasivamente          BOOLEAN DEFAULT FALSE,
  consume_drogas            BOOLEAN DEFAULT FALSE,
  consume_alcohol           BOOLEAN DEFAULT FALSE,
  fuma_activamente_1er_trimestre BOOLEAN DEFAULT FALSE,
  fuma_activamente_2do_trimestre BOOLEAN DEFAULT FALSE,
  fuma_activamente_3er_trimestre BOOLEAN DEFAULT FALSE,
  fuma_pasivamente_1er_trimestre BOOLEAN DEFAULT FALSE,
  fuma_pasivamente_2do_trimestre BOOLEAN DEFAULT FALSE,
  fuma_pasivamente_3er_trimestre BOOLEAN DEFAULT FALSE,
  consume_alcohol_1er_trimestre  BOOLEAN DEFAULT FALSE,
  consume_alcohol_2do_trimestre  BOOLEAN DEFAULT FALSE,
  consume_alcohol_3er_trimestre  BOOLEAN DEFAULT FALSE,
  consume_drogas_1er_trimestre   BOOLEAN DEFAULT FALSE,
  consume_drogas_2do_trimestre   BOOLEAN DEFAULT FALSE,
  consume_drogas_3er_trimestre   BOOLEAN DEFAULT FALSE,

  -- Violencia (desglosada por trimestre según nueva ficha)
  violencia_1er_trimestre   BOOLEAN DEFAULT FALSE,
  violencia_2do_trimestre   BOOLEAN DEFAULT FALSE,
  violencia_3er_trimestre   BOOLEAN DEFAULT FALSE,

  -- Embarazo producto de abuso sexual
  embarazo_abuso_sexual     BOOLEAN DEFAULT FALSE,

  -- ── Gestación actual ────────────────────────────────────────
  fur                       DATE,                        -- Fecha Última Regla
  fpp                       DATE,                        -- Fecha Probable de Parto
  eg_confiable_fur          BOOLEAN DEFAULT FALSE,       -- EG confiable por FUR
  eg_confiable_usg          BOOLEAN DEFAULT FALSE,       -- EG confiable por USG

  -- ── Antecedentes obstétricos ─────────────────────────────────
  gestas_previas            INTEGER DEFAULT 0,
  abortos                   INTEGER DEFAULT 0,
  partos                    INTEGER DEFAULT 0,
  partos_vaginales          INTEGER DEFAULT 0,
  cesareas                  INTEGER DEFAULT 0,
  nacidos_vivos             INTEGER DEFAULT 0,
  nacidos_muertos           INTEGER DEFAULT 0,
  hijos_viven               INTEGER DEFAULT 0,
  muertos_antes_1sem        INTEGER DEFAULT 0,           -- muertos < 1 semana
  muertos_despues_1sem      INTEGER DEFAULT 0,           -- muertos > 1 semana
  cirugia_genito_urinaria   BOOLEAN DEFAULT FALSE,
  infertilidad              BOOLEAN DEFAULT FALSE,

  -- Último embarazo previo
  fin_embarazo_anterior     DATE,
  fin_embarazo_menos_1anio  BOOLEAN DEFAULT FALSE,

  -- Embarazo planeado / método anticonceptivo
  embarazo_planeado         BOOLEAN DEFAULT FALSE,
  -- Fracaso de método: no | barrera | hormonal | DIU | natural | emergencia
  fracaso_metodo            VARCHAR(15) CHECK (fracaso_metodo IN ('no','barrera','hormonal','DIU','natural','emergencia')),

  -- ── Antecedentes personales ──────────────────────────────────
  antec_diabetes            BOOLEAN DEFAULT FALSE,
  antec_diabetes_tipo       VARCHAR(1) CHECK (antec_diabetes_tipo IN ('1','2','G')),
  antec_tbc                 BOOLEAN DEFAULT FALSE,
  antec_hipertension        BOOLEAN DEFAULT FALSE,
  antec_preeclampsia        BOOLEAN DEFAULT FALSE,
  antec_eclampsia           BOOLEAN DEFAULT FALSE,
  antec_cardiopatia         BOOLEAN DEFAULT FALSE,
  antec_nefropatia          BOOLEAN DEFAULT FALSE,
  antec_otra_condicion      BOOLEAN DEFAULT FALSE,
  antec_otra_condicion_desc VARCHAR(200),
  cirugia_genito_urinaria_pers BOOLEAN DEFAULT FALSE,

  -- ── Antecedentes familiares ──────────────────────────────────
  fam_diabetes              BOOLEAN DEFAULT FALSE,
  fam_tbc                   BOOLEAN DEFAULT FALSE,
  fam_hipertension          BOOLEAN DEFAULT FALSE,
  fam_preeclampsia          BOOLEAN DEFAULT FALSE,
  fam_eclampsia             BOOLEAN DEFAULT FALSE,
  fam_cardiopatia           BOOLEAN DEFAULT FALSE,
  fam_gemelos               BOOLEAN DEFAULT FALSE,       -- Antecedente de gemelares
  fam_otra_condicion_medica_grave BOOLEAN DEFAULT FALSE,

  -- Peso neonatal previo
  rn_nc                     BOOLEAN DEFAULT FALSE,
  rn_normal                 BOOLEAN DEFAULT FALSE,
  rn_menor_2500g            BOOLEAN DEFAULT FALSE,
  rn_mayor_4000g            BOOLEAN DEFAULT FALSE,
  antec_vih_positivo        BOOLEAN DEFAULT FALSE,
  antec_emb_ectopico_num    INTEGER DEFAULT 0,
  antec_emb_ectopico        BOOLEAN DEFAULT FALSE,
  antec_gemelares           BOOLEAN DEFAULT FALSE,
  abortos_3_espont_consecutivos BOOLEAN DEFAULT FALSE,
  antec_violencia           BOOLEAN DEFAULT FALSE,

  -- ── Ficha de riesgo obstétrico ───────────────────────────────
  -- Referencia a si ya se llenó (el detalle está en tabla aparte)
  tiene_ficha_riesgo        BOOLEAN DEFAULT FALSE,

  -- ── Auditoría ────────────────────────────────────────────────
  registrado_por            INTEGER REFERENCES usuarios(id),
  created_at                TIMESTAMPTZ DEFAULT NOW(),
  updated_at                TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- MÓDULO 2 — VACUNAS
-- Página 1-4, sección Vacunas
-- Previo embarazo | Durante embarazo | Postparto/aborto
-- Vacunas: TD | Tdap | Influenza | SR/SPR
-- ============================================================

CREATE TABLE IF NOT EXISTS embarazos (
  id                SERIAL PRIMARY KEY,
  paciente_id       INTEGER NOT NULL REFERENCES pacientes(id) ON DELETE CASCADE,
  numero_embarazo   INTEGER NOT NULL CHECK (numero_embarazo >= 1),
  estado            VARCHAR(15) NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo','puerperio','cerrado')),
  fur               DATE,
  fpp               DATE,
  fecha_inicio      DATE DEFAULT CURRENT_DATE,
  fecha_cierre      DATE,
  observaciones     TEXT,
  registrado_por    INTEGER REFERENCES usuarios(id),
  created_at        TIMESTAMPTZ DEFAULT NOW(),
  updated_at        TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (paciente_id, numero_embarazo)
);

UPDATE embarazos
SET estado = LOWER(BTRIM(estado))
WHERE estado IS NOT NULL
  AND estado <> LOWER(BTRIM(estado))
  AND LOWER(BTRIM(estado)) IN ('activo','puerperio','cerrado');

WITH embarazos_activos_duplicados AS (
  SELECT id,
         ROW_NUMBER() OVER (
           PARTITION BY paciente_id
           ORDER BY numero_embarazo DESC, id DESC
         ) AS orden
  FROM embarazos
  WHERE estado = 'activo'
)
UPDATE embarazos e
SET estado = 'cerrado',
    fecha_cierre = COALESCE(e.fecha_cierre, CURRENT_DATE),
    observaciones = CONCAT_WS(
      E'\n',
      NULLIF(e.observaciones, ''),
      'Cerrado automaticamente por migracion: se conserva solo un embarazo activo por paciente.'
    ),
    updated_at = NOW()
FROM embarazos_activos_duplicados d
WHERE e.id = d.id
  AND d.orden > 1;

CREATE UNIQUE INDEX IF NOT EXISTS ux_embarazo_activo_paciente
  ON embarazos(paciente_id)
  WHERE estado = 'activo';

CREATE TABLE IF NOT EXISTS vacunas_paciente (
  id              SERIAL PRIMARY KEY,
  paciente_id     INTEGER NOT NULL REFERENCES pacientes(id) ON DELETE CASCADE,
  embarazo_id     INTEGER REFERENCES embarazos(id) ON DELETE CASCADE,

  -- Tipo: td | tdap | influenza | spr_sr
  tipo_vacuna     VARCHAR(20) NOT NULL CONSTRAINT vacunas_paciente_tipo_vacuna_check
                    CHECK (tipo_vacuna IN ('td','tdap','influenza','spr_sr')),

  -- Momento: previo_embarazo | durante_embarazo | postparto_aborto
  momento         VARCHAR(25) NOT NULL CHECK (momento IN ('previo_embarazo','durante_embarazo','postparto_aborto')),

  -- Posicion clinica de la dosis dentro del esquema correspondiente
  numero_dosis    INTEGER NOT NULL DEFAULT 1,
  fecha_dosis     DATE,

  registrado_por  INTEGER REFERENCES usuarios(id),
  created_at      TIMESTAMPTZ DEFAULT NOW(),
  CONSTRAINT vacunas_paciente_numero_dosis_clinica_check CHECK (
    (tipo_vacuna = 'td' AND numero_dosis BETWEEN 1 AND 5)
    OR (tipo_vacuna = 'tdap' AND numero_dosis = 1)
    OR (tipo_vacuna = 'spr_sr' AND numero_dosis BETWEEN 1 AND 2)
    OR (tipo_vacuna = 'influenza' AND numero_dosis = 1)
  ),
  CONSTRAINT vacunas_paciente_fecha_clinica_check CHECK (fecha_dosis IS NOT NULL)
);

-- ============================================================
-- MÓDULO 3 — CONTROLES PRENATALES (Atenciones 1 a 4 + Otras)
-- Páginas 1-4, 2-4 y 3-4 de la ficha
-- Cada fila = una atención/control prenatal
-- ============================================================

CREATE TABLE IF NOT EXISTS controles_prenatales (
  id                        SERIAL PRIMARY KEY,
  paciente_id               INTEGER NOT NULL REFERENCES pacientes(id) ON DELETE CASCADE,
  embarazo_id               INTEGER REFERENCES embarazos(id) ON DELETE CASCADE,
  -- 1-4 controles estándar MSPAS; 5+ son "otras atenciones"
  numero_control            INTEGER NOT NULL CHECK (numero_control >= 1),

  fecha                     DATE NOT NULL,
  hora                      TIME,

  motivo_consulta           TEXT,

  -- ── Signos de peligro (checklist triage) ────────────────────
  peligro_hemorragia_vaginal    BOOLEAN DEFAULT FALSE,
  peligro_palidez               BOOLEAN DEFAULT FALSE,
  peligro_dolor_cabeza          BOOLEAN DEFAULT FALSE,
  peligro_hipertension          BOOLEAN DEFAULT FALSE,
  peligro_dolor_epigastrico     BOOLEAN DEFAULT FALSE,
  peligro_trastornos_visuales   BOOLEAN DEFAULT FALSE,
  peligro_fiebre                BOOLEAN DEFAULT FALSE,
  peligro_otro                  VARCHAR(200),

  -- Edad gestacional al momento del control (semanas)
  edad_gestacional_semanas  INTEGER,
  nombre_acompanante        VARCHAR(150),
  nombre_cargo_atiende      VARCHAR(150),

  -- ── Examen físico (Página 2-4) ───────────────────────────────
  pa_sistolica              INTEGER,
  pa_diastolica             INTEGER,
  frecuencia_cardiaca       INTEGER,
  frecuencia_respiratoria   INTEGER,
  temperatura               DECIMAL(4,1),
  perimetro_braquial_cm     DECIMAL(4,1),     -- NUEVO en nueva ficha
  peso_kg                   DECIMAL(5,2),
  talla_cm                  DECIMAL(5,2),
  imc                       DECIMAL(4,2),
  examen_bucodental         BOOLEAN,          -- Si/No
  examen_mamas              BOOLEAN,          -- Si/No

  -- ── Examen obstétrico ────────────────────────────────────────
  altura_uterina_cm         DECIMAL(4,1),
  fcf                       INTEGER,           -- Frecuencia cardíaca fetal
  movimientos_fetales       BOOLEAN,
  situacion_fetal           VARCHAR(50),
  presentacion_fetal        VARCHAR(50),

  -- ── Examen ginecológico ──────────────────────────────────────
  sangre_manchado           BOOLEAN DEFAULT FALSE,
  verrugas_herpes_papilomas BOOLEAN DEFAULT FALSE,  -- NUEVO
  flujo_vaginal             BOOLEAN DEFAULT FALSE,
  otros_ginecologico        TEXT,

  -- ── Laboratorios (Página 2-4) ────────────────────────────────
  -- Hematología
  hematologia_realizada     BOOLEAN DEFAULT FALSE,
  hematologia_resultado     VARCHAR(100),

  -- Glicemia en ayunas
  glicemia_realizada        BOOLEAN DEFAULT FALSE,
  glicemia_resultado        VARCHAR(100),

  -- Grupo y RH
  grupo_rh_realizado        BOOLEAN DEFAULT FALSE,
  grupo_rh_resultado        VARCHAR(20),      -- ej: "O+" / "A-"

  -- Orina
  orina_realizada           BOOLEAN DEFAULT FALSE,
  orina_bacteriuria         BOOLEAN,
  orina_proteinuria         BOOLEAN,

  -- Heces
  heces_realizada           BOOLEAN DEFAULT FALSE,
  heces_resultado           VARCHAR(100),

  -- VIH
  vih_realizado             BOOLEAN DEFAULT FALSE,
  vih_resultado             VARCHAR(20),      -- positivo | negativo
  vih_resultado_valor       VARCHAR(50),

  -- VDRL/RPR
  vdrl_realizado            BOOLEAN DEFAULT FALSE,
  vdrl_resultado            VARCHAR(20),      -- positivo | negativo
  vdrl_tratamiento_indicado BOOLEAN DEFAULT FALSE,  -- MSPAS indica anotar si positivo

  -- TORCH
  torch_realizado           BOOLEAN DEFAULT FALSE,
  torch_resultado_positivo  BOOLEAN,
  torch_resultado_valor     VARCHAR(100),

  -- Papanicolau / IVAA
  papanicolau_ivaa_realizado  BOOLEAN DEFAULT FALSE,
  papanicolau_ivaa_fecha_toma DATE,
  papanicolau_ivaa_resultado  VARCHAR(100),           -- positivo | negativo

  -- Hepatitis B
  hepatitis_b_realizado     BOOLEAN DEFAULT FALSE,
  hepatitis_b_resultado     VARCHAR(50),              -- positivo | negativo

  -- Otros laboratorios
  otros_lab                 TEXT,

  -- ── Estudios complementarios (USG) ──────────────────────────
  usg_realizado             BOOLEAN DEFAULT FALSE,
  usg_hallazgos             TEXT,

  -- ── Suplementación (Página 3-4) ──────────────────────────────
  sulfato_ferroso           BOOLEAN DEFAULT FALSE,
  sulfato_ferroso_tabletas  INTEGER,
  acido_folico              BOOLEAN DEFAULT FALSE,
  acido_folico_tabletas     INTEGER,
  suplementacion_hallazgos  TEXT,
  suplementacion_tratamiento TEXT,

  -- ── Orientaciones brindadas (Página 2-4, sección Orientaciones)
  orient_plan_emergencia_parto  BOOLEAN DEFAULT FALSE,
  orient_alimentacion_embarazo  BOOLEAN DEFAULT FALSE,
  orient_senales_peligro        BOOLEAN DEFAULT FALSE,
  orient_lactancia_materna      BOOLEAN DEFAULT FALSE,
  orient_planificacion_familiar BOOLEAN DEFAULT FALSE,
  orient_importancia_postparto  BOOLEAN DEFAULT FALSE,
  orient_vacunacion_nino        BOOLEAN DEFAULT FALSE,
  orient_pre_post_prueba_vih    BOOLEAN DEFAULT FALSE,
  orient_importancia_atenciones BOOLEAN DEFAULT FALSE,
  orient_tratamiento_its_pareja BOOLEAN DEFAULT FALSE,
  orient_otros                  TEXT,

  -- ── IC, Tx ───────────────────────────────────────────────────
  impresion_clinica         TEXT,
  tratamiento               TEXT,
  cita_siguiente            DATE,

  -- ── Auditoría ────────────────────────────────────────────────
  registrado_por            INTEGER REFERENCES usuarios(id),
  created_at                TIMESTAMPTZ DEFAULT NOW(),
  updated_at                TIMESTAMPTZ DEFAULT NOW(),

  UNIQUE (paciente_id, numero_control)
);

-- ============================================================
-- MÓDULO 4 — MORBILIDAD DURANTE EL EMBARAZO
-- Página 3-4: consultas intercurrentes (2 registros en la ficha física)
-- En BD se guardan N registros por paciente
-- ============================================================

CREATE TABLE IF NOT EXISTS morbilidad_embarazo (
  id                        SERIAL PRIMARY KEY,
  paciente_id               INTEGER NOT NULL REFERENCES pacientes(id) ON DELETE CASCADE,
  embarazo_id               INTEGER REFERENCES embarazos(id) ON DELETE CASCADE,

  fecha                     DATE NOT NULL,
  hora                      TIME,
  motivo_consulta           TEXT,
  historia_enfermedad_actual TEXT,
  revision_por_sistemas     TEXT,
  examen_fisico             TEXT,
  impresion_clinica         TEXT,
  tratamiento_referencia    TEXT,
  nombre_cargo_atiende      VARCHAR(150),

  registrado_por            INTEGER REFERENCES usuarios(id),
  created_at                TIMESTAMPTZ DEFAULT NOW(),
  updated_at                TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- MÓDULO 5 — PUERPERIO
-- Página 4-4: Primera y Segunda atención del puerperio
-- En BD se guardan como registros independientes (numero_atencion 1|2)
-- ============================================================

CREATE TABLE IF NOT EXISTS controles_puerperio (
  id                          SERIAL PRIMARY KEY,
  paciente_id                 INTEGER NOT NULL REFERENCES pacientes(id) ON DELETE CASCADE,
  embarazo_id                 INTEGER REFERENCES embarazos(id) ON DELETE CASCADE,
  -- 1 = Primera atención, 2 = Segunda atención
  numero_atencion             INTEGER NOT NULL CHECK (numero_atencion IN (1, 2)),

  fecha                       DATE NOT NULL,
  hora                        TIME,

  -- ── Signos de peligro ────────────────────────────────────────
  signos_peligro              TEXT,  -- descripción libre si hay signos

  -- ── Datos del parto ──────────────────────────────────────────
  dias_despues_parto          INTEGER,
  lugar_atencion_parto        VARCHAR(150),
  quien_atendio_parto         VARCHAR(150),
  recien_nacido_vivo          BOOLEAN,
  -- Tipo: vaginal | cesarea | fórceps | otro
  tipo_parto                  VARCHAR(20) CHECK (tipo_parto IN ('vaginal','cesarea','forceps','otro')),
  tuvo_apego_inmediato        BOOLEAN,
  lactancia_materna_exclusiva BOOLEAN,
  herida_operatoria           VARCHAR(200),  -- descripción si aplica

  -- ── Signos vitales ───────────────────────────────────────────
  pa_sistolica                INTEGER,
  pa_diastolica               INTEGER,
  frecuencia_cardiaca         INTEGER,
  frecuencia_respiratoria     INTEGER,
  temperatura                 DECIMAL(4,1),

  -- ── Examen ───────────────────────────────────────────────────
  examen_mamas                TEXT,
  -- loquios, episiorrafía, hallazgos patológicos
  examen_ginecologico         TEXT,

  -- ── IC, Consejería, Tx ───────────────────────────────────────
  orientacion_consejeria      TEXT,
  impresion_clinica           TEXT,
  tratamiento                 TEXT,
  nombre_cargo_atiende        VARCHAR(150),

  -- ── Auditoría ────────────────────────────────────────────────
  registrado_por              INTEGER REFERENCES usuarios(id),
  created_at                  TIMESTAMPTZ DEFAULT NOW(),
  updated_at                  TIMESTAMPTZ DEFAULT NOW(),

  UNIQUE (paciente_id, numero_atencion)
);

-- ============================================================
-- MÓDULO 6 — PLAN DE PARTO
-- Formulario independiente MSPAS (sin cambios estructurales)
-- ============================================================

CREATE TABLE IF NOT EXISTS planes_parto (
    id                              SERIAL PRIMARY KEY,
    paciente_id                     INTEGER NOT NULL REFERENCES pacientes(id) ON DELETE CASCADE,
    embarazo_id                     INTEGER REFERENCES embarazos(id) ON DELETE CASCADE,
  fecha                           DATE NOT NULL,

  nombre_conyuge                  VARCHAR(200),
  telefono                        VARCHAR(20),
  fecha_nacimiento                DATE,
  estado_civil                    VARCHAR(30),
  pueblo                          VARCHAR(30),
  escolaridad                     VARCHAR(30),
  con_quien_vive                  VARCHAR(50),
  idioma                          VARCHAR(80),
  ha_tenido_atencion_prenatal     BOOLEAN DEFAULT FALSE,

  no_embarazos                    INTEGER,
  no_partos                       INTEGER,
  no_abortos                      INTEGER,
  no_hijos_vivos                  INTEGER,
  no_hijos_muertos                INTEGER,
  fur                             DATE,
  fecha_probable_parto            DATE,
  no_cesareas                     INTEGER,
  fecha_ultima_cesarea            DATE,
  edad_gestacional_semanas        INTEGER,

  parto_anterior_hospital         BOOLEAN DEFAULT FALSE,
  parto_anterior_caimi            BOOLEAN DEFAULT FALSE,
  parto_anterior_comadrona        BOOLEAN DEFAULT FALSE,
  parto_anterior_clinica_privada  BOOLEAN DEFAULT FALSE,
  parto_anterior_otro             VARCHAR(80),

  peligro_dolor_cabeza            BOOLEAN DEFAULT FALSE,
  peligro_vision_borrosa          BOOLEAN DEFAULT FALSE,
  peligro_embarazo_multiple       BOOLEAN DEFAULT FALSE,
  peligro_hemorragia_vaginal      BOOLEAN DEFAULT FALSE,
  peligro_edema_mi                BOOLEAN DEFAULT FALSE,
  peligro_nino_transverso         BOOLEAN DEFAULT FALSE,
  peligro_dolor_estomago          BOOLEAN DEFAULT FALSE,
  peligro_salida_liquidos         BOOLEAN DEFAULT FALSE,
  peligro_convulsiones            BOOLEAN DEFAULT FALSE,
  peligro_fiebre                  BOOLEAN DEFAULT FALSE,
  peligro_ausencia_mov_fetales    BOOLEAN DEFAULT FALSE,
  peligro_placenta_no_salia       BOOLEAN DEFAULT FALSE,

  posicion_parto                  VARCHAR(50),
  lugar_atencion_parto            VARCHAR(50),
  horas_distancia                 NUMERIC(4,1),
  kms_servicio                    DECIMAL(6,2),
  casa_materna_cercana            BOOLEAN DEFAULT FALSE,
  usara_casa_materna              BOOLEAN DEFAULT FALSE,

  como_trasladara                 VARCHAR(80),
  quien_acompanara                VARCHAR(150),
  bebida_durante_parto            VARCHAR(150),
  bebida_despues_parto            VARCHAR(150),
  ropa_nino                       BOOLEAN DEFAULT FALSE,
  ropa_madre                      BOOLEAN DEFAULT FALSE,
  otros_articulos                 TEXT,
  lleva_dpi_madre                 BOOLEAN DEFAULT FALSE,
  lleva_dpi_conyuge               BOOLEAN DEFAULT FALSE,
  lleva_partida_nacimiento        BOOLEAN DEFAULT FALSE,

  cuenta_ahorro                   BOOLEAN DEFAULT FALSE,
  comunicado_comite               BOOLEAN DEFAULT FALSE,

  con_quien_hijos                 VARCHAR(80),
  quien_cuida_casa                VARCHAR(80),
  telefono_vehiculo               VARCHAR(20),

  responsable_activar             VARCHAR(80),
  nombre_activara_plan            VARCHAR(150),
  nombre_proveedor_salud          VARCHAR(150),

  registrado_por                  INTEGER REFERENCES usuarios(id),
  created_at                      TIMESTAMPTZ DEFAULT NOW(),
  updated_at                      TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE planes_parto ADD COLUMN IF NOT EXISTS no_registro VARCHAR(80);
ALTER TABLE planes_parto ADD COLUMN IF NOT EXISTS servicio_salud VARCHAR(200);
ALTER TABLE planes_parto ADD COLUMN IF NOT EXISTS lugar_residencia VARCHAR(250);
ALTER TABLE planes_parto ADD COLUMN IF NOT EXISTS edad_gestacional_au INTEGER;
ALTER TABLE planes_parto ADD COLUMN IF NOT EXISTS acompana_traslado VARCHAR(80);
ALTER TABLE planes_parto ADD COLUMN IF NOT EXISTS acompana_parto VARCHAR(80);

-- ============================================================
-- MÓDULO 7 — FICHA DE RIESGO OBSTÉTRICO
-- 25 criterios con clasificación automática STORED
-- Sin cambios estructurales respecto a v1.0
-- ============================================================

CREATE TABLE IF NOT EXISTS fichas_riesgo_obstetrico (
  id                                SERIAL PRIMARY KEY,
  paciente_id                       INTEGER NOT NULL REFERENCES pacientes(id) ON DELETE CASCADE,
  embarazo_id                       INTEGER REFERENCES embarazos(id) ON DELETE CASCADE,
  fecha                             DATE NOT NULL,

  telefono                          VARCHAR(20),
  pueblo                            VARCHAR(30),
  migrante                          BOOLEAN DEFAULT FALSE,
  estado_civil                      VARCHAR(30),
  escolaridad                       VARCHAR(50),
  ocupacion                         VARCHAR(100),
  nombre_esposo_conviviente         VARCHAR(200),
  edad_esposo                       INTEGER,
  pueblo_esposo                     VARCHAR(30),
  escolaridad_esposo                VARCHAR(50),
  ocupacion_esposo                  VARCHAR(100),
  distancia_servicio_km             DECIMAL(6,2),
  tiempo_horas                      DECIMAL(4,2),
  fecha_ultima_regla                DATE,
  fecha_probable_parto              DATE,
  no_embarazos                      INTEGER,
  no_partos                         INTEGER,
  no_cesareas                       INTEGER,
  no_abortos                        INTEGER,
  no_hijos_vivos                    INTEGER,
  no_hijos_muertos                  INTEGER,
  edad_embarazo_semanas             INTEGER,

  -- Criterios 1-7: Antecedentes obstétricos
  muerte_fetal_neonatal_previa      BOOLEAN DEFAULT FALSE,
  abortos_espontaneos_3mas          BOOLEAN DEFAULT FALSE,
  gestas_3mas                       BOOLEAN DEFAULT FALSE,
  peso_ultimo_bebe_menor_2500g      BOOLEAN DEFAULT FALSE,
  peso_ultimo_bebe_mayor_4500g      BOOLEAN DEFAULT FALSE,
  antec_hipertension_preeclampsia   BOOLEAN DEFAULT FALSE,
  cirugias_tracto_reproductivo      BOOLEAN DEFAULT FALSE,

  -- Criterios 8-19: Embarazo actual
  embarazo_multiple                 BOOLEAN DEFAULT FALSE,
  menor_20_anos                     BOOLEAN DEFAULT FALSE,
  mayor_35_anos                     BOOLEAN DEFAULT FALSE,
  paciente_rh_negativo              BOOLEAN DEFAULT FALSE,
  hemorragia_vaginal                BOOLEAN DEFAULT FALSE,
  vih_positivo_sifilis              BOOLEAN DEFAULT FALSE,
  presion_diastolica_90mas          BOOLEAN DEFAULT FALSE,
  anemia                            BOOLEAN DEFAULT FALSE,
  desnutricion_obesidad             BOOLEAN DEFAULT FALSE,
  dolor_abdominal                   BOOLEAN DEFAULT FALSE,
  sintomatologia_urinaria           BOOLEAN DEFAULT FALSE,
  ictericia                         BOOLEAN DEFAULT FALSE,

  -- Criterios 20-25: Historia clínica general
  diabetes                          BOOLEAN DEFAULT FALSE,
  enfermedad_renal                  BOOLEAN DEFAULT FALSE,
  enfermedad_corazon                BOOLEAN DEFAULT FALSE,
  hipertension_arterial             BOOLEAN DEFAULT FALSE,
  consumo_drogas_alcohol_tabaco     BOOLEAN DEFAULT FALSE,
  otra_enfermedad_severa            BOOLEAN DEFAULT FALSE,
  otra_enfermedad_descripcion       TEXT,

  -- Clasificación automática
  tiene_riesgo                      BOOLEAN GENERATED ALWAYS AS (
    muerte_fetal_neonatal_previa OR abortos_espontaneos_3mas OR gestas_3mas OR
    peso_ultimo_bebe_menor_2500g OR peso_ultimo_bebe_mayor_4500g OR
    antec_hipertension_preeclampsia OR cirugias_tracto_reproductivo OR
    embarazo_multiple OR menor_20_anos OR mayor_35_anos OR
    paciente_rh_negativo OR hemorragia_vaginal OR vih_positivo_sifilis OR
    presion_diastolica_90mas OR anemia OR desnutricion_obesidad OR
    dolor_abdominal OR sintomatologia_urinaria OR ictericia OR
    diabetes OR enfermedad_renal OR enfermedad_corazon OR
    hipertension_arterial OR consumo_drogas_alcohol_tabaco OR
    otra_enfermedad_severa
  ) STORED,

  referida_a                        VARCHAR(255),
  nombre_personal_atendio           VARCHAR(150),

  registrado_por                    INTEGER REFERENCES usuarios(id),
  created_at                        TIMESTAMPTZ DEFAULT NOW(),
  updated_at                        TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- MODULO MAPA DE RIESGO OBSTETRICO - CATALOGO DE COMUNIDADES
-- ============================================================

CREATE TABLE IF NOT EXISTS comunidades (
  id SERIAL PRIMARY KEY,
  nombre VARCHAR(150) NOT NULL,
  territorio SMALLINT NOT NULL CHECK (territorio BETWEEN 1 AND 4),
  sector CHAR(1) NOT NULL CHECK (sector IN ('A', 'B')),
  lat DECIMAL(10,7) NOT NULL,
  lng DECIMAL(10,7) NOT NULL,
  activo BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  created_by INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  updated_by INTEGER REFERENCES usuarios(id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_comunidades_nombre
  ON comunidades (nombre);

ALTER TABLE comunidades
  ADD COLUMN IF NOT EXISTS activo BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS created_by INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS updated_by INTEGER REFERENCES usuarios(id) ON DELETE SET NULL;

UPDATE comunidades
SET activo = TRUE
WHERE activo IS NULL;

UPDATE comunidades
SET created_at = COALESCE(created_at, NOW()),
    updated_at = COALESCE(updated_at, created_at, NOW());

ALTER TABLE comunidades
  ALTER COLUMN activo SET DEFAULT TRUE,
  ALTER COLUMN activo SET NOT NULL,
  ALTER COLUMN created_at SET DEFAULT NOW(),
  ALTER COLUMN updated_at SET DEFAULT NOW();

INSERT INTO comunidades (nombre, territorio, sector, lat, lng) VALUES
('El Chal - Barrio El Paraiso',  1, 'A', 16.6413305, -89.6532061),
('El Chal - Barrio El Milagro',  1, 'A', 16.6437140, -89.6506727),
('El Chal - Barrio San Jose',    1, 'A', 16.6398064, -89.6487991),
('El Chal - Barrio San Carlos',  1, 'A', 16.6427232, -89.6459623),
('El Quetzal',                   1, 'A', 16.6405946, -89.6227465),
('El Pumpal',                    1, 'A', 16.6065883, -89.7420528),
('Colpeten',                     2, 'A', 16.6218176, -89.5774469),
('La Puente',                    2, 'A', 16.6239266, -89.5527262),
('Santa Cruz',                   2, 'A', 16.6707291, -89.5535994),
('San Juan',                     2, 'A', 16.6319576, -89.6052651),
('Santa Rosita',                 2, 'A', 16.5441646, -89.5837132),
('Nuevas Delicias',              2, 'B', 16.4928588, -89.6593942),
('La Lucha',                     2, 'B', 16.4520810, -89.6622162),
('Nuevo Paraiso La Machaca',     2, 'B', 16.4362489, -89.7393241),
('El Eden',                      2, 'B', 16.5020347, -89.6613821),
('Las Vegas',                    2, 'B', 16.4372110, -89.7381540),
('Grupo San Luis',               2, 'B', 16.4757422, -89.6190326),
('Poxte II',                     2, 'B', 16.4748152, -89.7336811),
('Cooperativa Las Flores',       3, 'A', 16.5524902, -89.7181597),
('Agricultores Unidos',          3, 'A', 16.5578381, -89.6663828),
('Cooperativa La Amistad',       3, 'A', 16.5502894, -89.7013798),
('El Esfuerzo',                  3, 'A', 16.5025075, -89.6837772),
('Kilometro 13',                 3, 'A', 16.5561570, -89.6798629),
('La Verde',                     3, 'A', 16.4989726, -89.7138009),
('Poxte I',                      3, 'B', 16.4555599, -89.7974020),
('Eben-Ezer',                    3, 'B', 16.5279709, -89.7923922),
('El Quetzalito',                3, 'B', 16.5347976, -89.7629436),
('San Rafael Amatitlan',         3, 'B', 16.4401001, -89.8170178),
('Santa Amelia',                 4, 'A', 16.4080343, -89.8948164),
('Mojarras I',                   4, 'A', 16.3801059, -89.8741604),
('Mojarras II',                  4, 'A', 16.40226282131863, -89.8990505105014),
('San Jorge',                    4, 'A', 16.338472657333902, -89.8784960339523),
('Sesaltul',                     4, 'A', 16.3794715, -89.8405779),
('Guacamayas I',                 4, 'A', 16.3577902, -89.8530546),
('Guacamayas II',                4, 'A', 16.3609375, -89.8279112),
('La Guadalupe',                 4, 'B', 16.5106962, -89.9100160),
('Las Rosas',                    4, 'B', 16.4542490, -89.9089697),
('Union Bayer',                  4, 'B', 16.4813219, -89.8432352),
('Finca Africa',                 4, 'B', 16.4530400, -89.8777100),
('La Oriental',                  4, 'B', 16.4654899, -89.9200571),
('Los Angeles',                  4, 'B', 16.4854540, -89.8905001)
ON CONFLICT (nombre) DO UPDATE SET
  territorio = EXCLUDED.territorio,
  sector = EXCLUDED.sector,
  lat = EXCLUDED.lat,
  lng = EXCLUDED.lng;

ALTER TABLE pacientes
  ADD COLUMN IF NOT EXISTS comunidad_id INTEGER REFERENCES comunidades(id);

CREATE INDEX IF NOT EXISTS idx_pacientes_comunidad_id
  ON pacientes(comunidad_id);

UPDATE pacientes p
SET comunidad_id = c.id
FROM comunidades c
WHERE p.comunidad_id IS NULL
  AND LOWER(BTRIM(COALESCE(p.municipio, ''))) = 'el chal'
  AND TRIM(LOWER(p.comunidad)) = TRIM(LOWER(c.nombre));

CREATE TABLE IF NOT EXISTS comunidades_aliases (
  id SERIAL PRIMARY KEY,
  comunidad_id INTEGER NOT NULL REFERENCES comunidades(id) ON DELETE CASCADE,
  alias VARCHAR(150) NOT NULL,
  UNIQUE (comunidad_id, alias)
);

WITH aliases(nombre, alias) AS (
  VALUES
    ('El Chal - Barrio El Paraiso', 'El Paraiso'),
    ('El Chal - Barrio El Paraiso', 'Barrio El Paraiso'),
    ('El Chal - Barrio El Paraiso', 'Paraiso'),
    ('El Chal - Barrio El Milagro', 'El Milagro'),
    ('El Chal - Barrio El Milagro', 'Barrio El Milagro'),
    ('El Chal - Barrio San Jose', 'San Jose'),
    ('El Chal - Barrio San Jose', 'Barrio San Jose'),
    ('El Chal - Barrio San Carlos', 'San Carlos'),
    ('El Chal - Barrio San Carlos', 'Barrio San Carlos'),
    ('Nuevo Paraiso La Machaca', 'Nuevo Paraiso'),
    ('Nuevo Paraiso La Machaca', 'La Machaca'),
    ('Nuevo Paraiso La Machaca', 'Paraiso La Machaca'),
    ('Cooperativa Las Flores', 'Las Flores'),
    ('Cooperativa La Amistad', 'La Amistad'),
    ('San Rafael Amatitlan', 'San Rafael'),
    ('San Rafael Amatitlan', 'San Rafael Amatitlan'),
    ('Union Bayer', 'Union Bayer'),
    ('Finca Africa', 'Africa')
)
INSERT INTO comunidades_aliases (comunidad_id, alias)
SELECT c.id, a.alias
FROM aliases a
JOIN comunidades c ON c.nombre = a.nombre
ON CONFLICT (comunidad_id, alias) DO NOTHING;

WITH alias_match AS (
  SELECT DISTINCT ON (p.id)
    p.id AS paciente_id,
    ca.comunidad_id
  FROM pacientes p
  JOIN comunidades_aliases ca ON (
    regexp_replace(
      translate(LOWER(BTRIM(COALESCE(p.comunidad, ''))), 'áéíóúüñ', 'aeiouun'),
      '[^a-z0-9]+',
      '',
      'g'
    ) = regexp_replace(
      translate(LOWER(BTRIM(ca.alias)), 'áéíóúüñ', 'aeiouun'),
      '[^a-z0-9]+',
      '',
      'g'
    )
    OR regexp_replace(
      translate(LOWER(BTRIM(COALESCE(p.comunidad, ''))), 'áéíóúüñ', 'aeiouun'),
      '[^a-z0-9]+',
      '',
      'g'
    ) LIKE '%' || regexp_replace(
      translate(LOWER(BTRIM(ca.alias)), 'áéíóúüñ', 'aeiouun'),
      '[^a-z0-9]+',
      '',
      'g'
    ) || '%'
  )
  WHERE p.comunidad_id IS NULL
    AND LOWER(BTRIM(COALESCE(p.municipio, ''))) = 'el chal'
    AND COALESCE(BTRIM(p.comunidad), '') <> ''
  ORDER BY p.id, LENGTH(ca.alias) DESC
)
UPDATE pacientes p
SET comunidad_id = alias_match.comunidad_id
FROM alias_match
WHERE p.id = alias_match.paciente_id
  AND p.comunidad_id IS NULL;

-- ============================================================
-- ÍNDICES PARA PERFORMANCE
-- ============================================================

CREATE TABLE IF NOT EXISTS auditoria_eventos (
  id                BIGSERIAL PRIMARY KEY,
  usuario_id        INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  accion            VARCHAR(30) NOT NULL CHECK (
    accion IN (
      'login','logout','login_fallido','login_usuario_inactivo',
      'crear','actualizar','eliminar','estado',
      'consultar','generar_pdf','exportar'
    )
  ),
  modulo            VARCHAR(80),
  entidad_afectada  VARCHAR(80),
  id_entidad        TEXT,
  tabla             VARCHAR(80) NOT NULL,
  registro_id       TEXT,
  paciente_id       INTEGER REFERENCES pacientes(id) ON DELETE SET NULL,
  embarazo_id       INTEGER REFERENCES embarazos(id) ON DELETE SET NULL,
  datos_anteriores  JSONB,
  datos_nuevos      JSONB,
  ip                VARCHAR(80),
  user_agent        TEXT,
  descripcion       TEXT,
  fecha_hora        TIMESTAMPTZ DEFAULT NOW(),
  created_at        TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE auditoria_eventos ADD COLUMN IF NOT EXISTS modulo VARCHAR(80);
ALTER TABLE auditoria_eventos ADD COLUMN IF NOT EXISTS entidad_afectada VARCHAR(80);
ALTER TABLE auditoria_eventos ADD COLUMN IF NOT EXISTS id_entidad TEXT;
ALTER TABLE auditoria_eventos ADD COLUMN IF NOT EXISTS fecha_hora TIMESTAMPTZ DEFAULT NOW();

ALTER TABLE auditoria_eventos DROP CONSTRAINT IF EXISTS auditoria_eventos_accion_check;
ALTER TABLE auditoria_eventos ADD CONSTRAINT auditoria_eventos_accion_check
  CHECK (
    accion IN (
      'login','logout','login_fallido','login_usuario_inactivo',
      'crear','actualizar','eliminar','estado',
      'consultar','generar_pdf','exportar'
    )
  );

UPDATE auditoria_eventos
SET modulo = COALESCE(modulo, tabla),
    entidad_afectada = COALESCE(entidad_afectada, tabla),
    id_entidad = COALESCE(id_entidad, registro_id),
    fecha_hora = COALESCE(fecha_hora, created_at, NOW())
WHERE modulo IS NULL
   OR entidad_afectada IS NULL
   OR id_entidad IS NULL
   OR fecha_hora IS NULL;

CREATE INDEX IF NOT EXISTS idx_auditoria_usuario ON auditoria_eventos(usuario_id);
CREATE INDEX IF NOT EXISTS idx_auditoria_paciente ON auditoria_eventos(paciente_id);
CREATE INDEX IF NOT EXISTS idx_auditoria_embarazo ON auditoria_eventos(embarazo_id);
CREATE INDEX IF NOT EXISTS idx_auditoria_tabla_registro ON auditoria_eventos(tabla, registro_id);
CREATE INDEX IF NOT EXISTS idx_auditoria_created_at ON auditoria_eventos(created_at);
CREATE INDEX IF NOT EXISTS idx_auditoria_modulo ON auditoria_eventos(modulo);
CREATE INDEX IF NOT EXISTS idx_auditoria_entidad ON auditoria_eventos(entidad_afectada, id_entidad);
CREATE INDEX IF NOT EXISTS idx_auditoria_fecha_hora ON auditoria_eventos(fecha_hora);
CREATE INDEX IF NOT EXISTS idx_auditoria_fecha_usuario ON auditoria_eventos(fecha_hora DESC, usuario_id);
CREATE INDEX IF NOT EXISTS idx_auditoria_fecha_paciente ON auditoria_eventos(fecha_hora DESC, paciente_id);
CREATE INDEX IF NOT EXISTS idx_auditoria_accion_fecha ON auditoria_eventos(accion, fecha_hora DESC);
CREATE INDEX IF NOT EXISTS idx_auditoria_cursor
  ON auditoria_eventos ((COALESCE(fecha_hora, created_at)) DESC NULLS LAST, id DESC);

-- ============================================================
-- CAMPOS MINIMOS DE CONTROL - MODELO HIBRIDO DE AUDITORIA
-- ============================================================

ALTER TABLE usuarios
  ADD COLUMN IF NOT EXISTS created_by INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS updated_by INTEGER REFERENCES usuarios(id) ON DELETE SET NULL;

ALTER TABLE pacientes
  ADD COLUMN IF NOT EXISTS updated_by INTEGER REFERENCES usuarios(id) ON DELETE SET NULL;

ALTER TABLE embarazos
  ADD COLUMN IF NOT EXISTS updated_by INTEGER REFERENCES usuarios(id) ON DELETE SET NULL;

ALTER TABLE controles_prenatales
  ADD COLUMN IF NOT EXISTS updated_by INTEGER REFERENCES usuarios(id) ON DELETE SET NULL;

ALTER TABLE controles_puerperio
  ADD COLUMN IF NOT EXISTS updated_by INTEGER REFERENCES usuarios(id) ON DELETE SET NULL;

ALTER TABLE morbilidad_embarazo
  ADD COLUMN IF NOT EXISTS updated_by INTEGER REFERENCES usuarios(id) ON DELETE SET NULL;

ALTER TABLE fichas_riesgo_obstetrico
  ADD COLUMN IF NOT EXISTS updated_by INTEGER REFERENCES usuarios(id) ON DELETE SET NULL;

ALTER TABLE planes_parto
  ADD COLUMN IF NOT EXISTS updated_by INTEGER REFERENCES usuarios(id) ON DELETE SET NULL;

ALTER TABLE vacunas_paciente
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS updated_by INTEGER REFERENCES usuarios(id) ON DELETE SET NULL;

UPDATE vacunas_paciente
SET updated_at = created_at
WHERE updated_at IS NULL;

ALTER TABLE vacunas_paciente
  ALTER COLUMN updated_at SET DEFAULT NOW();

ALTER TABLE vacunas_paciente ADD COLUMN IF NOT EXISTS embarazo_id INTEGER REFERENCES embarazos(id) ON DELETE CASCADE;
ALTER TABLE controles_prenatales ADD COLUMN IF NOT EXISTS embarazo_id INTEGER REFERENCES embarazos(id) ON DELETE CASCADE;
ALTER TABLE morbilidad_embarazo ADD COLUMN IF NOT EXISTS embarazo_id INTEGER REFERENCES embarazos(id) ON DELETE CASCADE;
ALTER TABLE controles_puerperio ADD COLUMN IF NOT EXISTS embarazo_id INTEGER REFERENCES embarazos(id) ON DELETE CASCADE;
ALTER TABLE planes_parto ADD COLUMN IF NOT EXISTS embarazo_id INTEGER REFERENCES embarazos(id) ON DELETE CASCADE;
ALTER TABLE fichas_riesgo_obstetrico ADD COLUMN IF NOT EXISTS embarazo_id INTEGER REFERENCES embarazos(id) ON DELETE CASCADE;

INSERT INTO embarazos (paciente_id, numero_embarazo, estado, fur, fpp, fecha_inicio, registrado_por)
SELECT p.id, 1, 'activo', p.fur, p.fpp, COALESCE(p.fur, p.created_at::date, CURRENT_DATE), p.registrado_por
FROM pacientes p
WHERE NOT EXISTS (
  SELECT 1 FROM embarazos e WHERE e.paciente_id = p.id
);

UPDATE vacunas_paciente v
SET embarazo_id = e.id
FROM embarazos e
WHERE v.embarazo_id IS NULL AND v.paciente_id = e.paciente_id AND e.estado = 'activo';

UPDATE controles_prenatales c
SET embarazo_id = e.id
FROM embarazos e
WHERE c.embarazo_id IS NULL AND c.paciente_id = e.paciente_id AND e.estado = 'activo';

UPDATE morbilidad_embarazo m
SET embarazo_id = e.id
FROM embarazos e
WHERE m.embarazo_id IS NULL AND m.paciente_id = e.paciente_id AND e.estado = 'activo';

UPDATE controles_puerperio cp
SET embarazo_id = e.id
FROM embarazos e
WHERE cp.embarazo_id IS NULL AND cp.paciente_id = e.paciente_id AND e.estado = 'activo';

UPDATE planes_parto pp
SET embarazo_id = e.id
FROM embarazos e
WHERE pp.embarazo_id IS NULL AND pp.paciente_id = e.paciente_id AND e.estado = 'activo';

UPDATE fichas_riesgo_obstetrico r
SET embarazo_id = e.id
FROM embarazos e
WHERE r.embarazo_id IS NULL AND r.paciente_id = e.paciente_id AND e.estado = 'activo';

WITH planes_parto_duplicados AS (
  SELECT
    id,
    ROW_NUMBER() OVER (
      PARTITION BY embarazo_id
      ORDER BY fecha DESC NULLS LAST, updated_at DESC NULLS LAST, id DESC
    ) AS fila
  FROM planes_parto
  WHERE embarazo_id IS NOT NULL
)
DELETE FROM planes_parto pp
USING planes_parto_duplicados d
WHERE pp.id = d.id AND d.fila > 1;

CREATE INDEX IF NOT EXISTS idx_pacientes_expediente   ON pacientes(no_expediente);
CREATE INDEX IF NOT EXISTS idx_pacientes_cui          ON pacientes(cui);
CREATE UNIQUE INDEX IF NOT EXISTS ux_pacientes_cui_unico
  ON pacientes(cui)
  WHERE cui IS NOT NULL AND BTRIM(cui) <> '';
CREATE INDEX IF NOT EXISTS idx_pacientes_apellidos    ON pacientes(apellidos);
CREATE INDEX IF NOT EXISTS idx_pacientes_nombres      ON pacientes(nombres);
CREATE INDEX IF NOT EXISTS idx_controles_paciente     ON controles_prenatales(paciente_id);
CREATE INDEX IF NOT EXISTS idx_controles_fecha        ON controles_prenatales(fecha);
CREATE INDEX IF NOT EXISTS idx_morbilidad_paciente    ON morbilidad_embarazo(paciente_id);
CREATE INDEX IF NOT EXISTS idx_puerperio_paciente     ON controles_puerperio(paciente_id);
DROP INDEX IF EXISTS ux_riesgo_paciente_unico;
DROP INDEX IF EXISTS ux_vacunas_paciente_dosis;
ALTER TABLE controles_prenatales DROP CONSTRAINT IF EXISTS controles_prenatales_paciente_id_numero_control_key;
ALTER TABLE controles_puerperio DROP CONSTRAINT IF EXISTS controles_puerperio_paciente_id_numero_atencion_key;

CREATE UNIQUE INDEX IF NOT EXISTS ux_riesgo_embarazo_unico ON fichas_riesgo_obstetrico(embarazo_id);
CREATE UNIQUE INDEX IF NOT EXISTS ux_plan_parto_embarazo_unico ON planes_parto(embarazo_id);
CREATE INDEX IF NOT EXISTS idx_riesgo_paciente        ON fichas_riesgo_obstetrico(paciente_id);
DROP INDEX IF EXISTS ux_vacunas_embarazo_dosis;
CREATE UNIQUE INDEX IF NOT EXISTS ux_vacunas_td_paciente_posicion
  ON vacunas_paciente(paciente_id, numero_dosis)
  WHERE tipo_vacuna = 'td';
CREATE UNIQUE INDEX IF NOT EXISTS ux_vacunas_spr_sr_paciente_posicion
  ON vacunas_paciente(paciente_id, numero_dosis)
  WHERE tipo_vacuna = 'spr_sr';
DROP INDEX IF EXISTS ux_vacunas_tdap_embarazo;
CREATE UNIQUE INDEX ux_vacunas_tdap_embarazo
  ON vacunas_paciente(embarazo_id)
  WHERE tipo_vacuna = 'tdap'
    AND embarazo_id IS NOT NULL
    AND momento IN ('durante_embarazo', 'postparto_aborto');
CREATE UNIQUE INDEX IF NOT EXISTS ux_controles_embarazo_numero ON controles_prenatales(embarazo_id, numero_control);
CREATE UNIQUE INDEX IF NOT EXISTS ux_controles_id_embarazo ON controles_prenatales(id, embarazo_id);
CREATE UNIQUE INDEX IF NOT EXISTS ux_puerperio_embarazo_numero ON controles_puerperio(embarazo_id, numero_atencion);
CREATE INDEX IF NOT EXISTS idx_embarazos_paciente      ON embarazos(paciente_id);
CREATE INDEX IF NOT EXISTS idx_controles_embarazo      ON controles_prenatales(embarazo_id);
CREATE INDEX IF NOT EXISTS idx_riesgo_embarazo         ON fichas_riesgo_obstetrico(embarazo_id);
CREATE INDEX IF NOT EXISTS idx_vacunas_paciente       ON vacunas_paciente(paciente_id);
CREATE INDEX IF NOT EXISTS idx_usuarios_username      ON usuarios(username);

-- ============================================================
-- MODULO DE CITAS PRENATALES - CORTE DESDE CITAS-01A
-- No se reconstruyen citas historicas desde cita_siguiente.
-- ============================================================

CREATE TABLE IF NOT EXISTS citas_prenatales (
  id                       BIGSERIAL PRIMARY KEY,
  embarazo_id              INTEGER NOT NULL REFERENCES embarazos(id) ON DELETE CASCADE,
  fecha_programada         DATE NOT NULL,
  estado                   VARCHAR(20) NOT NULL DEFAULT 'programada',
  control_origen_id        INTEGER NOT NULL,
  control_cumplimiento_id  INTEGER,
  reprogramada_desde_id    BIGINT,
  seguimiento_inasistencia_desde_id BIGINT,
  registrado_por           INTEGER REFERENCES usuarios(id),
  updated_by               INTEGER REFERENCES usuarios(id),
  created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT citas_prenatales_estado_check CHECK (
    estado IN ('programada', 'atendida', 'cancelada', 'reprogramada', 'inasistente')
  ),
  CONSTRAINT citas_prenatales_cumplimiento_estado_check CHECK (
    (estado = 'atendida' AND control_cumplimiento_id IS NOT NULL)
    OR (estado <> 'atendida' AND control_cumplimiento_id IS NULL)
  ),
  CONSTRAINT citas_prenatales_controles_distintos_check CHECK (
    control_cumplimiento_id IS NULL OR control_cumplimiento_id <> control_origen_id
  ),
  CONSTRAINT citas_prenatales_reprogramacion_no_circular_check CHECK (
    reprogramada_desde_id IS NULL OR reprogramada_desde_id <> id
  ),
  CONSTRAINT citas_prenatales_seguimiento_no_circular_check CHECK (
    seguimiento_inasistencia_desde_id IS NULL OR seguimiento_inasistencia_desde_id <> id
  ),
  CONSTRAINT citas_prenatales_derivacion_exclusiva_check CHECK (
    reprogramada_desde_id IS NULL OR seguimiento_inasistencia_desde_id IS NULL
  ),
  CONSTRAINT citas_prenatales_id_embarazo_key UNIQUE (id, embarazo_id),
  CONSTRAINT citas_prenatales_control_origen_embarazo_fkey
    FOREIGN KEY (control_origen_id, embarazo_id)
    REFERENCES controles_prenatales(id, embarazo_id)
    ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT citas_prenatales_control_cumplimiento_embarazo_fkey
    FOREIGN KEY (control_cumplimiento_id, embarazo_id)
    REFERENCES controles_prenatales(id, embarazo_id)
    ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT citas_prenatales_reprogramada_desde_embarazo_fkey
    FOREIGN KEY (reprogramada_desde_id, embarazo_id)
    REFERENCES citas_prenatales(id, embarazo_id)
    ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT citas_prenatales_seguimiento_embarazo_fkey
    FOREIGN KEY (seguimiento_inasistencia_desde_id, embarazo_id)
    REFERENCES citas_prenatales(id, embarazo_id)
    ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_citas_control_origen_raiz
  ON citas_prenatales(control_origen_id)
  WHERE reprogramada_desde_id IS NULL
    AND seguimiento_inasistencia_desde_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS ux_citas_control_cumplimiento
  ON citas_prenatales(control_cumplimiento_id)
  WHERE control_cumplimiento_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS ux_citas_reprogramada_desde
  ON citas_prenatales(reprogramada_desde_id)
  WHERE reprogramada_desde_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS ux_citas_seguimiento_inasistencia_desde
  ON citas_prenatales(seguimiento_inasistencia_desde_id)
  WHERE seguimiento_inasistencia_desde_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS ux_citas_programada_embarazo
  ON citas_prenatales(embarazo_id)
  WHERE estado = 'programada' AND control_cumplimiento_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_citas_programadas_fecha
  ON citas_prenatales(fecha_programada)
  WHERE estado = 'programada' AND control_cumplimiento_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_citas_embarazo_fecha
  ON citas_prenatales(embarazo_id, fecha_programada DESC);

-- ============================================================
-- DESPACHOS TECNICOS DE AUTOMATIZACIONES
-- No almacena detalle clinico ni destinatarios.
-- ============================================================

CREATE TABLE IF NOT EXISTS automatizacion_despachos (
  id                 BIGSERIAL PRIMARY KEY,
  tipo               VARCHAR(80) NOT NULL,
  periodo_desde      DATE NOT NULL,
  periodo_hasta      DATE NOT NULL,
  estado             VARCHAR(24) NOT NULL,
  token_hash         CHAR(64),
  total_registros    INTEGER NOT NULL DEFAULT 0,
  numero_intento     INTEGER NOT NULL DEFAULT 1,
  motivo_resolucion  VARCHAR(80),
  reservado_at       TIMESTAMPTZ,
  enviado_at         TIMESTAMPTZ,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT automatizacion_despachos_periodo_check CHECK (
    periodo_desde <= periodo_hasta
  ),
  CONSTRAINT automatizacion_despachos_estado_check CHECK (
    estado IN ('reservado', 'enviado', 'sin_resultados', 'reintento_autorizado')
  ),
  CONSTRAINT automatizacion_despachos_total_check CHECK (total_registros >= 0),
  CONSTRAINT automatizacion_despachos_intento_check CHECK (numero_intento >= 1),
  CONSTRAINT automatizacion_despachos_token_check CHECK (
    (estado = 'reservado'
      AND token_hash IS NOT NULL
      AND reservado_at IS NOT NULL
      AND enviado_at IS NULL)
    OR (estado = 'enviado'
      AND token_hash IS NOT NULL
      AND reservado_at IS NOT NULL
      AND enviado_at IS NOT NULL)
    OR (estado = 'sin_resultados'
      AND token_hash IS NULL
      AND total_registros = 0
      AND reservado_at IS NULL
      AND enviado_at IS NULL)
    OR (estado = 'reintento_autorizado'
      AND token_hash IS NULL
      AND reservado_at IS NOT NULL
      AND enviado_at IS NULL)
  ),
  CONSTRAINT automatizacion_despachos_tipo_periodo_key UNIQUE (
    tipo, periodo_desde, periodo_hasta
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_automatizacion_despachos_token
  ON automatizacion_despachos(token_hash)
  WHERE token_hash IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_automatizacion_despachos_estado_periodo
  ON automatizacion_despachos(tipo, estado, periodo_desde DESC);

-- ============================================================
-- AJUSTES INCREMENTALES PACIENTES
-- ============================================================

ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS vive_sola BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS cobertura_igss BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS cobertura_privada BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS viene_referida BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS es_migrante BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS eg_confiable_fur BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS eg_confiable_usg BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS cirugia_genito_urinaria BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS infertilidad BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS fin_embarazo_menos_1anio BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS embarazo_planeado BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS antec_diabetes_tipo VARCHAR(1);
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS antec_diabetes BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS antec_tbc BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS antec_hipertension BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS antec_preeclampsia BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS antec_eclampsia BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS antec_cardiopatia BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS antec_nefropatia BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS antec_otra_condicion BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS cirugia_genito_urinaria_pers BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS fam_diabetes BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS fam_tbc BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS fam_hipertension BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS fam_preeclampsia BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS fam_eclampsia BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS fam_cardiopatia BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS fam_gemelos BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS fam_otra_condicion_medica_grave BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS nacidos_muertos INTEGER DEFAULT 0;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS rn_nc BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS rn_normal BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS rn_menor_2500g BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS rn_mayor_4000g BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS antec_vih_positivo BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS antec_emb_ectopico_num INTEGER DEFAULT 0;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS antec_emb_ectopico BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS antec_gemelares BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS abortos_3_espont_consecutivos BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS partos INTEGER DEFAULT 0;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS antec_violencia BOOLEAN DEFAULT FALSE;

UPDATE pacientes
SET antec_emb_ectopico_num = 1
WHERE antec_emb_ectopico = TRUE
  AND COALESCE(antec_emb_ectopico_num, 0) = 0;

ALTER TABLE vacunas_paciente ADD COLUMN IF NOT EXISTS embarazo_id INTEGER REFERENCES embarazos(id) ON DELETE CASCADE;
ALTER TABLE controles_prenatales ADD COLUMN IF NOT EXISTS embarazo_id INTEGER REFERENCES embarazos(id) ON DELETE CASCADE;
ALTER TABLE morbilidad_embarazo ADD COLUMN IF NOT EXISTS embarazo_id INTEGER REFERENCES embarazos(id) ON DELETE CASCADE;
ALTER TABLE controles_puerperio ADD COLUMN IF NOT EXISTS embarazo_id INTEGER REFERENCES embarazos(id) ON DELETE CASCADE;
ALTER TABLE planes_parto ADD COLUMN IF NOT EXISTS embarazo_id INTEGER REFERENCES embarazos(id) ON DELETE CASCADE;
ALTER TABLE fichas_riesgo_obstetrico ADD COLUMN IF NOT EXISTS embarazo_id INTEGER REFERENCES embarazos(id) ON DELETE CASCADE;

INSERT INTO embarazos (paciente_id, numero_embarazo, estado, fur, fpp, fecha_inicio, registrado_por)
SELECT p.id, 1, 'activo', p.fur, p.fpp, COALESCE(p.fur, p.created_at::date, CURRENT_DATE), p.registrado_por
FROM pacientes p
WHERE NOT EXISTS (
  SELECT 1 FROM embarazos e WHERE e.paciente_id = p.id
);

UPDATE vacunas_paciente v
SET embarazo_id = e.id
FROM embarazos e
WHERE v.embarazo_id IS NULL AND v.paciente_id = e.paciente_id AND e.estado = 'activo';

UPDATE controles_prenatales c
SET embarazo_id = e.id
FROM embarazos e
WHERE c.embarazo_id IS NULL AND c.paciente_id = e.paciente_id AND e.estado = 'activo';

UPDATE morbilidad_embarazo m
SET embarazo_id = e.id
FROM embarazos e
WHERE m.embarazo_id IS NULL AND m.paciente_id = e.paciente_id AND e.estado = 'activo';

UPDATE controles_puerperio cp
SET embarazo_id = e.id
FROM embarazos e
WHERE cp.embarazo_id IS NULL AND cp.paciente_id = e.paciente_id AND e.estado = 'activo';

UPDATE planes_parto pp
SET embarazo_id = e.id
FROM embarazos e
WHERE pp.embarazo_id IS NULL AND pp.paciente_id = e.paciente_id AND e.estado = 'activo';

UPDATE fichas_riesgo_obstetrico r
SET embarazo_id = e.id
FROM embarazos e
WHERE r.embarazo_id IS NULL AND r.paciente_id = e.paciente_id AND e.estado = 'activo';

ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS fuma_activamente_1er_trimestre BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS fuma_activamente_2do_trimestre BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS fuma_activamente_3er_trimestre BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS fuma_pasivamente_1er_trimestre BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS fuma_pasivamente_2do_trimestre BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS fuma_pasivamente_3er_trimestre BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS consume_alcohol_1er_trimestre BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS consume_alcohol_2do_trimestre BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS consume_alcohol_3er_trimestre BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS consume_drogas_1er_trimestre BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS consume_drogas_2do_trimestre BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS consume_drogas_3er_trimestre BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS fuma_activamente BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS fuma_pasivamente BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS consume_alcohol BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS consume_drogas BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS violencia_1er_trimestre BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS violencia_2do_trimestre BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS violencia_3er_trimestre BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS embarazo_abuso_sexual BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS tiene_ficha_riesgo BOOLEAN DEFAULT FALSE;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS edad_manual INTEGER;
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS edad_calculada VARCHAR(80);

ALTER TABLE pacientes DROP CONSTRAINT IF EXISTS pacientes_categoria_servicio_check;
ALTER TABLE pacientes ADD CONSTRAINT pacientes_categoria_servicio_check
  CHECK (categoria_servicio IN ('CCS','PS','CS_B','CS_A','CAP')) NOT VALID;

ALTER TABLE pacientes DROP CONSTRAINT IF EXISTS pacientes_clasificacion_alfa_beta_check;
ALTER TABLE pacientes ADD CONSTRAINT pacientes_clasificacion_alfa_beta_check
  CHECK (clasificacion_alfa_beta IN ('SI','NO','ALFA','BETA')) NOT VALID;

ALTER TABLE pacientes DROP CONSTRAINT IF EXISTS pacientes_nivel_estudios_check;
ALTER TABLE pacientes ADD CONSTRAINT pacientes_nivel_estudios_check
  CHECK (nivel_estudios IN ('ninguno','primaria','basico','diversificado','universitaria','secundaria')) NOT VALID;

ALTER TABLE pacientes DROP CONSTRAINT IF EXISTS pacientes_estado_civil_check;
ALTER TABLE pacientes ADD CONSTRAINT pacientes_estado_civil_check
  CHECK (estado_civil IN ('casada','unida','soltera','separada','vive_sola')) NOT VALID;

ALTER TABLE pacientes DROP CONSTRAINT IF EXISTS pacientes_antec_diabetes_tipo_check;
ALTER TABLE pacientes ADD CONSTRAINT pacientes_antec_diabetes_tipo_check
  CHECK (antec_diabetes_tipo IN ('1','2','G')) NOT VALID;

UPDATE pacientes
SET fpp = (fur + INTERVAL '280 days')::date
WHERE fpp IS NULL AND fur IS NOT NULL;

UPDATE embarazos
SET fpp = (fur + INTERVAL '280 days')::date
WHERE fpp IS NULL AND fur IS NOT NULL;

ALTER TABLE embarazos DROP CONSTRAINT IF EXISTS embarazos_estado_check;
ALTER TABLE embarazos ADD CONSTRAINT embarazos_estado_check
  CHECK (estado IN ('activo','puerperio','cerrado')) NOT VALID;

-- Integridad paciente-embarazo (CPREN-51), mismo modelo que 021.
-- CPREN-51. Ejecutar exclusivamente mediante migrate.js (transaccion por archivo).
-- No modifica filas. Un mismatch aborta VALIDATE y revierte TODO el archivo.
-- UNIQUE requiere construir un indice; planificar ventana de mantenimiento.
SET LOCAL lock_timeout = '5s';

DO $$
DECLARE
  tabla TEXT;
  nombre TEXT;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'embarazos'::regclass
      AND conname = 'embarazos_id_paciente_key'
  ) THEN
    ALTER TABLE embarazos ADD CONSTRAINT embarazos_id_paciente_key UNIQUE (id, paciente_id);
  END IF;

  FOREACH tabla IN ARRAY ARRAY[
    'controles_prenatales', 'vacunas_paciente', 'controles_puerperio',
    'morbilidad_embarazo', 'planes_parto', 'fichas_riesgo_obstetrico'
  ] LOOP
    nombre := tabla || '_embarazo_paciente_fkey';
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conrelid = tabla::regclass AND conname = nombre
    ) THEN
      EXECUTE format(
        'ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (embarazo_id, paciente_id) '
        'REFERENCES embarazos(id, paciente_id) MATCH SIMPLE '
        'ON UPDATE NO ACTION ON DELETE CASCADE NOT VALID', tabla, nombre
      );
    END IF;
  END LOOP;

  FOREACH tabla IN ARRAY ARRAY[
    'controles_prenatales', 'vacunas_paciente', 'controles_puerperio',
    'morbilidad_embarazo', 'planes_parto', 'fichas_riesgo_obstetrico'
  ] LOOP
    EXECUTE format('ALTER TABLE %I VALIDATE CONSTRAINT %I',
      tabla, tabla || '_embarazo_paciente_fkey');
  END LOOP;
END $$;

-- CPREN-65. Aplicar con migrate.js, dentro de su transacción por archivo.
-- PostgreSQL inicializa también los registros existentes con versión 1.
ALTER TABLE pacientes ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1;

-- CPREN-115: catálogos independientes de roles y usuarios. PostgreSQL UTF8, >= 13.
-- La clave ignora mayúsculas, diacríticos y espacios repetidos/extremos.
-- No requiere unaccent ni extensiones nuevas; los valores visibles se conservan.
CREATE OR REPLACE FUNCTION catalogo_personal_clave(valor TEXT)
RETURNS TEXT LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT lower(btrim(regexp_replace(
    regexp_replace(normalize(valor, NFKD), U&'[\0300-\036f]', '', 'g'),
    '[[:space:]]+', ' ', 'g')))
$$;

CREATE OR REPLACE FUNCTION catalogo_personal_actualizar_fecha()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.created_at := OLD.created_at;
  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END;
$$;

CREATE TABLE IF NOT EXISTS cargos_personal (
  id SERIAL PRIMARY KEY,
  codigo VARCHAR(40),
  nombre VARCHAR(150) NOT NULL,
  descripcion VARCHAR(500),
  activo BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT cargos_personal_nombre_valido CHECK (catalogo_personal_clave(nombre) <> ''),
  CONSTRAINT cargos_personal_codigo_valido CHECK (codigo IS NULL OR catalogo_personal_clave(codigo) <> '')
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_cargos_personal_nombre ON cargos_personal (catalogo_personal_clave(nombre));
CREATE UNIQUE INDEX IF NOT EXISTS ux_cargos_personal_codigo ON cargos_personal (catalogo_personal_clave(codigo)) WHERE codigo IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_cargos_personal_estado_nombre ON cargos_personal (activo, nombre, id);
DROP TRIGGER IF EXISTS cargos_personal_fecha ON cargos_personal;
CREATE TRIGGER cargos_personal_fecha BEFORE UPDATE ON cargos_personal
FOR EACH ROW EXECUTE FUNCTION catalogo_personal_actualizar_fecha();


-- Referencias iniciales aportadas por CAP; códigos orientativos, no acreditaciones.
INSERT INTO cargos_personal (codigo, nombre) VALUES
  ('AE', 'Auxiliar de Enfermería'),
  ('EP', 'Enfermera Profesional'),
  (NULL, 'Médico/a'),
  (NULL, 'Nutricionista'),
  (NULL, 'Laboratorista'),
  (NULL, 'Digitador/a'),
  (NULL, 'Auxiliar de Archivo'),
  ('TSR', 'Técnico de Salud Rural')
ON CONFLICT DO NOTHING;

-- CPREN-116: asignaciones opcionales, sin inferencias ni backfill de usuarios.
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS cargo_id INTEGER
  REFERENCES cargos_personal(id) ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS idx_usuarios_cargo ON usuarios (cargo_id);

-- CPREN-117: capacidades funcionales separadas de la clasificación profesional.
-- No concede permisos clínicos, altera roles ni infiere profesiones de nombres/IDs.
INSERT INTO permisos (codigo, descripcion, categoria) VALUES
  ('notas_evolucion.ver', 'Consultar notas de evolución médica', 'notas_evolucion'),
  ('notas_evolucion.registrar', 'Capturar notas médicas sin asumir autoría del responsable', 'notas_evolucion'),
  ('notas_evolucion.finalizar_captura', 'Finalizar captura administrativa de nota médica; no firma ni validación clínica', 'notas_evolucion'),
  ('notas_enfermeria.ver', 'Consultar notas de evolución de enfermería', 'notas_enfermeria'),
  ('notas_enfermeria.registrar', 'Capturar notas de enfermería sin asumir autoría del responsable', 'notas_enfermeria'),
  ('notas_enfermeria.finalizar_captura', 'Finalizar captura administrativa de enfermería; no firma ni validación clínica', 'notas_enfermeria'),
  ('ordenes_medicas.ver', 'Consultar órdenes médicas', 'ordenes_medicas'),
  ('ordenes_medicas.transcribir', 'Transcribir indicaciones de otro profesional sin emitirlas', 'ordenes_medicas'),
  ('ordenes_medicas.finalizar_captura', 'Finalizar captura administrativa de orden; no firma ni emisión', 'ordenes_medicas'),
  ('ordenes_medicas.emitir', 'Emitir órdenes médicas; exige además responsable médico autorizado', 'ordenes_medicas'),
  ('catalogos_profesionales.gestionar', 'Gestionar catálogos y clasificación profesional; exige rol administrativo', 'catalogos_profesionales')
ON CONFLICT (codigo) DO NOTHING;

-- Preserva la capacidad administrativa de CPREN-115/116 y concesiones existentes.
INSERT INTO usuario_permisos (usuario_id, permiso_id)
SELECT u.id, p.id FROM usuarios u
JOIN roles r ON r.id = u.rol_id
JOIN permisos p ON p.codigo = 'catalogos_profesionales.gestionar'
WHERE r.nombre IN ('admin', 'director')
ON CONFLICT (usuario_id, permiso_id) DO NOTHING;

-- Valor conservador para todos los cargos existentes. No equivale a colegiación.
ALTER TABLE cargos_personal ADD COLUMN IF NOT EXISTS clasificacion_profesional TEXT
  NOT NULL DEFAULT 'sin_clasificar';
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'cargos_personal'::regclass
      AND conname = 'cargos_personal_clasificacion_profesional_check'
  ) THEN
    ALTER TABLE cargos_personal ADD CONSTRAINT cargos_personal_clasificacion_profesional_check
      CHECK (clasificacion_profesional IN ('sin_clasificar', 'medico', 'enfermeria_ae', 'enfermeria_ep', 'no_clinico'));
  END IF;
END $$;

-- CPREN-118: notas narrativas con contexto opcional y autoría histórica separada.
-- Aplicar mediante migrate.js en su transacción; no altera filas ni tablas clínicas previas.
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS notas_clinicas (
  id SERIAL PRIMARY KEY,
  paciente_id INTEGER NOT NULL REFERENCES pacientes(id) ON DELETE RESTRICT,
  embarazo_id INTEGER,
  control_prenatal_id INTEGER,
  tipo VARCHAR(24) NOT NULL,
  fecha_atencion DATE,
  hora_atencion TIME(0) WITHOUT TIME ZONE,
  contenido TEXT NOT NULL DEFAULT '',
  estado VARCHAR(24) NOT NULL DEFAULT 'borrador',
  es_principal BOOLEAN NOT NULL DEFAULT FALSE,
  responsable_usuario_id INTEGER REFERENCES usuarios(id) ON DELETE RESTRICT,
  responsable_snapshot JSONB NOT NULL,
  capturista_usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE RESTRICT,
  finalizador_usuario_id INTEGER REFERENCES usuarios(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  finalizada_at TIMESTAMPTZ,
  version INTEGER NOT NULL DEFAULT 1,
  clave_idempotencia UUID NOT NULL,
  solicitud_hash CHAR(64) NOT NULL,
  CONSTRAINT notas_clinicas_tipo_check CHECK (tipo IN ('nota_evolucion', 'nota_enfermeria')),
  CONSTRAINT notas_clinicas_estado_check CHECK (estado IN ('borrador', 'captura_finalizada')),
  CONSTRAINT notas_clinicas_version_check CHECK (version >= 1),
  CONSTRAINT notas_clinicas_contenido_limite_check CHECK (char_length(contenido) <= 20000),
  CONSTRAINT notas_clinicas_solicitud_hash_check CHECK (solicitud_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT notas_clinicas_control_contexto_check CHECK (control_prenatal_id IS NULL OR embarazo_id IS NOT NULL),
  CONSTRAINT notas_clinicas_principal_contexto_check CHECK (NOT es_principal OR control_prenatal_id IS NOT NULL),
  CONSTRAINT notas_clinicas_finalizacion_check CHECK (
    (estado = 'borrador' AND finalizador_usuario_id IS NULL AND finalizada_at IS NULL)
    OR (estado = 'captura_finalizada' AND finalizador_usuario_id IS NOT NULL AND finalizada_at IS NOT NULL
      AND fecha_atencion IS NOT NULL AND hora_atencion IS NOT NULL AND contenido ~ '[^[:space:]]')
  ),
  CONSTRAINT notas_clinicas_responsable_clase_check CHECK ((
    (tipo = 'nota_evolucion' AND responsable_snapshot->>'clasificacion_profesional' = 'medico')
    OR (tipo = 'nota_enfermeria' AND responsable_snapshot->>'clasificacion_profesional' IN ('enfermeria_ae', 'enfermeria_ep'))
  ) IS TRUE),
  CONSTRAINT notas_clinicas_embarazo_paciente_fkey FOREIGN KEY (embarazo_id, paciente_id)
    REFERENCES embarazos(id, paciente_id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT notas_clinicas_control_embarazo_fkey FOREIGN KEY (control_prenatal_id, embarazo_id)
    REFERENCES controles_prenatales(id, embarazo_id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT notas_clinicas_capturista_clave_key UNIQUE (capturista_usuario_id, clave_idempotencia)
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_notas_clinicas_control_tipo_principal
  ON notas_clinicas (control_prenatal_id, tipo) WHERE es_principal;
CREATE INDEX IF NOT EXISTS idx_notas_clinicas_paciente_fecha
  ON notas_clinicas (paciente_id, fecha_atencion DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_notas_clinicas_embarazo_fecha
  ON notas_clinicas (embarazo_id, fecha_atencion DESC, id DESC) WHERE embarazo_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_notas_clinicas_responsable ON notas_clinicas (responsable_usuario_id)
  WHERE responsable_usuario_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_notas_clinicas_finalizador ON notas_clinicas (finalizador_usuario_id)
  WHERE finalizador_usuario_id IS NOT NULL;

CREATE OR REPLACE FUNCTION notas_clinicas_proteger_registro()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'notas_clinicas_no_borrado',
      MESSAGE = 'Las notas clínicas no admiten borrado físico';
  END IF;
  IF OLD.estado = 'captura_finalizada' THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'notas_clinicas_finalizada_inmutable',
      MESSAGE = 'La captura finalizada es inmutable';
  END IF;
  IF ROW(NEW.id, NEW.paciente_id, NEW.embarazo_id, NEW.control_prenatal_id, NEW.tipo,
      NEW.es_principal, NEW.capturista_usuario_id, NEW.created_at, NEW.clave_idempotencia, NEW.solicitud_hash)
    IS DISTINCT FROM ROW(OLD.id, OLD.paciente_id, OLD.embarazo_id, OLD.control_prenatal_id, OLD.tipo,
      OLD.es_principal, OLD.capturista_usuario_id, OLD.created_at, OLD.clave_idempotencia, OLD.solicitud_hash) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'notas_clinicas_identidad_inmutable',
      MESSAGE = 'El contexto y la identidad original de captura son inmutables';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'notas_clinicas_incremento_version',
      MESSAGE = 'La versión debe aumentar exactamente una unidad';
  END IF;
  IF NEW.estado = 'captura_finalizada'
    AND ROW(NEW.fecha_atencion, NEW.hora_atencion, NEW.contenido,
      NEW.responsable_usuario_id, NEW.responsable_snapshot)
    IS DISTINCT FROM ROW(OLD.fecha_atencion, OLD.hora_atencion, OLD.contenido,
      OLD.responsable_usuario_id, OLD.responsable_snapshot) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'notas_clinicas_finalizacion_solo_estado',
      MESSAGE = 'Finalizar captura no modifica contenido ni responsable';
  END IF;
  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'notas_clinicas'::regclass AND tgname = 'notas_clinicas_proteger_registro') THEN
    CREATE TRIGGER notas_clinicas_proteger_registro BEFORE UPDATE OR DELETE ON notas_clinicas
      FOR EACH ROW EXECUTE FUNCTION notas_clinicas_proteger_registro();
  END IF;
END $$;

-- CPREN-119: elegibilidad explícita; sin backfill ni notas ficticias.
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS controles_seguimiento_notas (
  control_prenatal_id INTEGER PRIMARY KEY,
  embarazo_id INTEGER NOT NULL,
  paciente_id INTEGER NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (control_prenatal_id, embarazo_id)
    REFERENCES controles_prenatales(id, embarazo_id) ON UPDATE RESTRICT ON DELETE CASCADE,
  FOREIGN KEY (embarazo_id, paciente_id)
    REFERENCES embarazos(id, paciente_id) ON UPDATE RESTRICT ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS controles_notas_requeridas (
  control_prenatal_id INTEGER NOT NULL REFERENCES controles_seguimiento_notas(control_prenatal_id) ON DELETE CASCADE,
  tipo VARCHAR(24) NOT NULL CHECK (tipo IN ('nota_evolucion', 'nota_enfermeria')),
  responsable_snapshot JSONB NOT NULL,
  confirmado_por INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (control_prenatal_id, tipo),
  CHECK ((jsonb_typeof(responsable_snapshot) = 'object'
    AND responsable_snapshot->>'nombre_completo' IS NOT NULL
    AND ((tipo = 'nota_evolucion' AND responsable_snapshot->>'clasificacion_profesional' = 'medico')
      OR (tipo = 'nota_enfermeria' AND responsable_snapshot->>'clasificacion_profesional' IN ('enfermeria_ae','enfermeria_ep')))) IS TRUE)
);

-- Solo INSERT real. El UPSERT de un número de control ya existente no activa históricos.
CREATE OR REPLACE FUNCTION activar_seguimiento_nuevo_control()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO controles_seguimiento_notas(control_prenatal_id, embarazo_id, paciente_id)
    VALUES(NEW.id, NEW.embarazo_id, NEW.paciente_id) ON CONFLICT DO NOTHING;
  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'controles_prenatales'::regclass
    AND tgname = 'activar_seguimiento_nuevo_control') THEN
    CREATE TRIGGER activar_seguimiento_nuevo_control AFTER INSERT ON controles_prenatales
      FOR EACH ROW EXECUTE FUNCTION activar_seguimiento_nuevo_control();
  END IF;
END $$;

-- Las decisiones son adiciones por tipo; no se reemplazan responsables silenciosamente.
CREATE OR REPLACE FUNCTION proteger_requerimiento_nota()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'requerimiento_nota_inmutable',
    MESSAGE = 'La confirmación documental no admite reemplazo';
END;
$$;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'controles_notas_requeridas'::regclass
    AND tgname = 'proteger_requerimiento_nota') THEN
    CREATE TRIGGER proteger_requerimiento_nota BEFORE UPDATE ON controles_notas_requeridas
      FOR EACH ROW EXECUTE FUNCTION proteger_requerimiento_nota();
  END IF;
END $$;

-- CHECKPOINT-10: contrato vigente de responsable basado exclusivamente en cargos.
CREATE OR REPLACE FUNCTION notas_clinicas_validar_snapshot()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.responsable_snapshot IS NOT DISTINCT FROM OLD.responsable_snapshot
    AND NEW.responsable_usuario_id IS NOT DISTINCT FROM OLD.responsable_usuario_id THEN
    RETURN NEW;
  END IF;
  IF NOT COALESCE((
    jsonb_typeof(NEW.responsable_snapshot) = 'object'
    AND NEW.responsable_snapshot ?& ARRAY['tipo', 'usuario_id', 'nombre_completo', 'cargo_id',
      'cargo_nombre', 'clasificacion_profesional']
    AND NEW.responsable_snapshot - ARRAY['tipo', 'usuario_id', 'nombre_completo', 'cargo_id',
      'cargo_nombre', 'clasificacion_profesional'] = '{}'::jsonb
    AND jsonb_typeof(NEW.responsable_snapshot->'nombre_completo') = 'string'
    AND char_length(btrim(NEW.responsable_snapshot->>'nombre_completo')) BETWEEN 1 AND 150
    AND jsonb_typeof(NEW.responsable_snapshot->'cargo_nombre') = 'string'
    AND char_length(btrim(NEW.responsable_snapshot->>'cargo_nombre')) BETWEEN 1 AND 150
    AND (
      (NEW.responsable_snapshot->>'tipo' = 'usuario' AND NEW.responsable_usuario_id IS NOT NULL
        AND NEW.responsable_snapshot->'usuario_id' = to_jsonb(NEW.responsable_usuario_id)
        AND jsonb_typeof(NEW.responsable_snapshot->'cargo_id') = 'number')
      OR (NEW.responsable_snapshot->>'tipo' = 'externo' AND NEW.responsable_usuario_id IS NULL
        AND NEW.responsable_snapshot->'usuario_id' = 'null'::jsonb
        AND NEW.responsable_snapshot->'cargo_id' = 'null'::jsonb)
    )
  ), FALSE) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'notas_clinicas_snapshot_formato_check',
      MESSAGE = 'La instantánea del responsable no cumple el contrato de cargos';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS notas_clinicas_validar_snapshot ON notas_clinicas;
CREATE TRIGGER notas_clinicas_validar_snapshot BEFORE INSERT OR UPDATE ON notas_clinicas
  FOR EACH ROW EXECUTE FUNCTION notas_clinicas_validar_snapshot();

-- CHECKPOINT-10: correo normalizado, nullable para cuentas legadas.
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS email VARCHAR(254);

CREATE OR REPLACE FUNCTION usuarios_normalizar_email()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.email IS NOT NULL THEN NEW.email := lower(btrim(NEW.email)); END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS usuarios_normalizar_email ON usuarios;
CREATE TRIGGER usuarios_normalizar_email BEFORE INSERT OR UPDATE OF email ON usuarios
  FOR EACH ROW EXECUTE FUNCTION usuarios_normalizar_email();

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'usuarios'::regclass
    AND conname = 'usuarios_email_valido') THEN
    ALTER TABLE usuarios ADD CONSTRAINT usuarios_email_valido CHECK (
      email IS NULL OR (email = lower(btrim(email)) AND char_length(email) BETWEEN 3 AND 254
        AND email ~ '^[^[:space:]@]+@[^[:space:]@.]+(\.[^[:space:]@.]+)+$')
    );
  END IF;
END;
$$;
CREATE UNIQUE INDEX IF NOT EXISTS ux_usuarios_email ON usuarios (lower(email));

-- CHECKPOINT-11: esquema objetivo basado en códigos de cargos
-- CHECKPOINT-11: no modifica 023–029 ni asigna códigos a cargos existentes.
-- Revisar códigos clínicos antes de aplicar; no se infiere identidad por nombre.
SET LOCAL lock_timeout = '5s';
DO $$ BEGIN
  IF EXISTS (SELECT upper(btrim(codigo)) FROM cargos_personal WHERE upper(btrim(codigo)) IN ('MED','AE','EP')
    GROUP BY upper(btrim(codigo)) HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'Códigos clínicos duplicados; se requiere revisión administrativa';
  END IF;
END $$;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='cargos_personal' AND column_name='clasificacion_profesional') THEN
    IF EXISTS (SELECT 1 FROM cargos_personal WHERE
      (upper(btrim(codigo))='MED' AND clasificacion_profesional NOT IN ('medico','sin_clasificar')) OR
      (upper(btrim(codigo))='AE' AND clasificacion_profesional NOT IN ('enfermeria_ae','sin_clasificar')) OR
      (upper(btrim(codigo))='EP' AND clasificacion_profesional NOT IN ('enfermeria_ep','sin_clasificar'))) THEN
      RAISE EXCEPTION 'Código clínico contradictorio; revisar catálogo antes de migrar';
    END IF;
  END IF;
END $$;
ALTER TABLE notas_clinicas DROP CONSTRAINT IF EXISTS notas_clinicas_responsable_clase_check;
ALTER TABLE cargos_personal DROP COLUMN IF EXISTS clasificacion_profesional;
UPDATE permisos SET descripcion='Gestionar catálogo de cargos; exige rol administrativo'
  WHERE codigo='catalogos_profesionales.gestionar';
CREATE OR REPLACE FUNCTION notas_clinicas_validar_snapshot()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.responsable_snapshot IS NOT DISTINCT FROM OLD.responsable_snapshot
    AND NEW.responsable_usuario_id IS NOT DISTINCT FROM OLD.responsable_usuario_id THEN
    RETURN NEW;
  END IF;
  IF NOT COALESCE((
    jsonb_typeof(NEW.responsable_snapshot) = 'object'
    AND NEW.responsable_snapshot ?& ARRAY['tipo', 'usuario_id', 'nombre_completo', 'cargo_id',
      'cargo_nombre', 'cargo_codigo']
    AND NEW.responsable_snapshot - ARRAY['tipo', 'usuario_id', 'nombre_completo', 'cargo_id',
      'cargo_nombre', 'cargo_codigo'] = '{}'::jsonb
    AND jsonb_typeof(NEW.responsable_snapshot->'nombre_completo') = 'string'
    AND char_length(btrim(NEW.responsable_snapshot->>'nombre_completo')) BETWEEN 1 AND 150
    AND jsonb_typeof(NEW.responsable_snapshot->'cargo_nombre') = 'string'
    AND char_length(btrim(NEW.responsable_snapshot->>'cargo_nombre')) BETWEEN 1 AND 150
    AND NEW.responsable_snapshot->>'cargo_codigo' IN ('MED', 'AE', 'EP')
    AND (
      (NEW.responsable_snapshot->>'tipo' = 'usuario' AND NEW.responsable_usuario_id IS NOT NULL
        AND NEW.responsable_snapshot->'usuario_id' = to_jsonb(NEW.responsable_usuario_id)
        AND jsonb_typeof(NEW.responsable_snapshot->'cargo_id') = 'number')
      OR (NEW.responsable_snapshot->>'tipo' = 'externo' AND NEW.responsable_usuario_id IS NULL
        AND NEW.responsable_snapshot->'usuario_id' = 'null'::jsonb
        AND NEW.responsable_snapshot->'cargo_id' = 'null'::jsonb)
    )
  ), FALSE) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'notas_clinicas_snapshot_formato_check',
      MESSAGE = 'La instantánea del responsable no cumple el contrato de cargos';
  END IF;
  IF NOT ((NEW.tipo='nota_evolucion' AND NEW.responsable_snapshot->>'cargo_codigo'='MED')
    OR (NEW.tipo='nota_enfermeria' AND NEW.responsable_snapshot->>'cargo_codigo' IN ('AE','EP'))) THEN
    RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='Cargo incompatible con tipo de nota';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS notas_clinicas_validar_snapshot ON notas_clinicas;
CREATE TRIGGER notas_clinicas_validar_snapshot BEFORE INSERT OR UPDATE ON notas_clinicas
  FOR EACH ROW EXECUTE FUNCTION notas_clinicas_validar_snapshot();

-- El seguimiento conserva decisiones históricas inmutables; el contrato nuevo
-- se aplica a nuevas confirmaciones, sin reescribir snapshots anteriores.
DO $$ DECLARE item record; BEGIN
  FOR item IN SELECT conname FROM pg_constraint WHERE conrelid='controles_notas_requeridas'::regclass
    AND contype='c' AND pg_get_constraintdef(oid) LIKE '%clasificacion_profesional%' LOOP
    EXECUTE format('ALTER TABLE controles_notas_requeridas DROP CONSTRAINT %I', item.conname);
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='controles_notas_requeridas'::regclass AND conname='requerimiento_snapshot_cargo') THEN
    ALTER TABLE controles_notas_requeridas ADD CONSTRAINT requerimiento_snapshot_cargo CHECK ((
      jsonb_typeof(responsable_snapshot)='object'
      AND responsable_snapshot ?& ARRAY['tipo','usuario_id','nombre_completo','cargo_id','cargo_nombre','cargo_codigo']
      AND responsable_snapshot - ARRAY['tipo','usuario_id','nombre_completo','cargo_id','cargo_nombre','cargo_codigo']='{}'::jsonb
      AND char_length(btrim(responsable_snapshot->>'nombre_completo')) BETWEEN 1 AND 150
      AND char_length(btrim(responsable_snapshot->>'cargo_nombre')) BETWEEN 1 AND 150
      AND ((tipo='nota_evolucion' AND responsable_snapshot->>'cargo_codigo'='MED')
        OR (tipo='nota_enfermeria' AND responsable_snapshot->>'cargo_codigo' IN ('AE','EP')))
    ) IS TRUE) NOT VALID;
  END IF;
END $$;

-- CPREN-127: ubicación territorial por catálogo o texto libre.
-- Conserva la ubicación original de filas vinculadas antes de retirar sus duplicados.
SET LOCAL lock_timeout = '5s';

ALTER TABLE pacientes ALTER COLUMN comunidad TYPE VARCHAR(150);

CREATE TABLE IF NOT EXISTS pacientes_ubicacion_legado (
  paciente_id INTEGER PRIMARY KEY REFERENCES pacientes(id) ON DELETE CASCADE,
  comunidad_id_original INTEGER NOT NULL,
  comunidad VARCHAR(150),
  territorio VARCHAR(100),
  sector VARCHAR(80)
);

INSERT INTO pacientes_ubicacion_legado (paciente_id, comunidad_id_original, comunidad, territorio, sector)
SELECT id, comunidad_id, comunidad, territorio, sector
FROM pacientes
WHERE comunidad_id IS NOT NULL
ON CONFLICT (paciente_id) DO NOTHING;

UPDATE pacientes
SET comunidad = NULL, territorio = NULL, sector = NULL
WHERE comunidad_id IS NOT NULL
  AND (comunidad IS NOT NULL OR territorio IS NOT NULL OR sector IS NOT NULL);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'pacientes'::regclass AND conname = 'pacientes_ubicacion_catalogada_check'
  ) THEN
    ALTER TABLE pacientes ADD CONSTRAINT pacientes_ubicacion_catalogada_check
      CHECK (comunidad_id IS NULL OR (comunidad IS NULL AND territorio IS NULL AND sector IS NULL));
  END IF;
END $$;

-- CPREN-129: recuperación de contraseña por correo registrado.
SET LOCAL lock_timeout = '5s';
CREATE TABLE IF NOT EXISTS cuenta_codigos_email (
  id UUID PRIMARY KEY,
  usuario_id INTEGER NOT NULL UNIQUE REFERENCES usuarios(id) ON DELETE CASCADE,
  codigo_mac CHAR(64) NOT NULL,
  vence_at TIMESTAMPTZ NOT NULL,
  intentos INTEGER NOT NULL DEFAULT 0 CHECK (intentos BETWEEN 0 AND 5)
);

CREATE TABLE IF NOT EXISTS cuenta_autorizaciones_recuperacion (
  token_mac CHAR(64) PRIMARY KEY,
  usuario_id INTEGER NOT NULL UNIQUE REFERENCES usuarios(id) ON DELETE CASCADE,
  vence_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS cuenta_limites_email (
  clave_mac CHAR(64) PRIMARY KEY,
  cantidad INTEGER NOT NULL CHECK (cantidad > 0),
  vence_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cuenta_limites_email_vence ON cuenta_limites_email (vence_at);

-- La invalidación comparte la transacción con los cambios de la cuenta.
CREATE OR REPLACE FUNCTION usuarios_revocar_recuperacion()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.email IS DISTINCT FROM OLD.email OR NEW.password_hash IS DISTINCT FROM OLD.password_hash
      OR (OLD.activo IS TRUE AND NEW.activo IS FALSE) THEN
    DELETE FROM cuenta_codigos_email WHERE usuario_id = OLD.id;
    DELETE FROM cuenta_autorizaciones_recuperacion WHERE usuario_id = OLD.id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS usuarios_revocar_recuperacion ON usuarios;
CREATE TRIGGER usuarios_revocar_recuperacion BEFORE UPDATE OF email, password_hash, activo ON usuarios
  FOR EACH ROW EXECUTE FUNCTION usuarios_revocar_recuperacion();

-- CPREN-126: desafío autenticado para confirmar una nueva dirección.
CREATE TABLE IF NOT EXISTS cuenta_cambios_correo (
  usuario_id INTEGER PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
  sesion_id UUID NOT NULL REFERENCES auth_sessions(id) ON DELETE CASCADE,
  id UUID NOT NULL,
  codigo_mac CHAR(64) NOT NULL,
  vence_at TIMESTAMPTZ NOT NULL,
  intentos INTEGER NOT NULL DEFAULT 0 CHECK (intentos BETWEEN 0 AND 5)
);

CREATE INDEX IF NOT EXISTS idx_cuenta_cambios_correo_sesion ON cuenta_cambios_correo (sesion_id);
CREATE INDEX IF NOT EXISTS idx_cuenta_cambios_correo_vence ON cuenta_cambios_correo (vence_at);

-- Seguimiento institucional por embarazo. Sin reclasificación histórica ni concesiones automáticas.
ALTER TABLE pacientes
  ADD COLUMN IF NOT EXISTS procedencia_fecha_nacimiento TEXT NOT NULL DEFAULT 'desconocida'
  CONSTRAINT pacientes_procedencia_fecha_nacimiento_check
  CHECK (
    procedencia_fecha_nacimiento IN ('exacta_declarada', 'estimada', 'desconocida')
    AND (procedencia_fecha_nacimiento <> 'exacta_declarada' OR fecha_nacimiento IS NOT NULL)
  );

CREATE TABLE IF NOT EXISTS seguimientos_mp (
  id                        BIGSERIAL PRIMARY KEY,
  embarazo_id               INTEGER NOT NULL UNIQUE REFERENCES embarazos(id) ON DELETE RESTRICT,
  detectado_en              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  detectado_por             INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE RESTRICT,
  fecha_captacion           DATE,
  captacion_documentada_en  TIMESTAMPTZ,
  captacion_documentada_por INTEGER REFERENCES usuarios(id) ON DELETE RESTRICT,
  estado_verificacion       TEXT NOT NULL DEFAULT 'pendiente'
    CHECK (estado_verificacion IN ('pendiente', 'confirmada')),
  confirmado_en             TIMESTAMPTZ,
  confirmado_por            INTEGER REFERENCES usuarios(id) ON DELETE RESTRICT,
  metodo_verificacion       TEXT,
  edad_anios                SMALLINT,
  edad_meses                SMALLINT,
  edad_dias                 SMALLINT,
  aplicabilidad             TEXT NOT NULL DEFAULT 'por_determinar'
    CHECK (aplicabilidad IN ('por_determinar', 'aplica', 'no_aplica')),
  via                       TEXT CHECK (via IN ('umbral_edad', 'revision_clinica')),
  resuelto_en               TIMESTAMPTZ,
  resuelto_por              INTEGER REFERENCES usuarios(id) ON DELETE RESTRICT,
  numero_mp                 VARCHAR(120),
  numero_registrado_en      TIMESTAMPTZ,
  numero_registrado_por     INTEGER REFERENCES usuarios(id) ON DELETE RESTRICT,
  invalidado_en             TIMESTAMPTZ,
  invalidado_por            INTEGER REFERENCES usuarios(id) ON DELETE RESTRICT,
  version                   INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),

  CONSTRAINT seguimientos_mp_captacion_check CHECK (
    num_nonnulls(fecha_captacion, captacion_documentada_en, captacion_documentada_por) IN (0, 3)
  ),
  CONSTRAINT seguimientos_mp_verificacion_check CHECK (
    (estado_verificacion = 'pendiente' AND num_nonnulls(confirmado_en, confirmado_por, metodo_verificacion) = 0)
    OR (estado_verificacion = 'confirmada' AND confirmado_en IS NOT NULL AND confirmado_por IS NOT NULL
      AND metodo_verificacion IS NOT DISTINCT FROM 'renap')
  ),
  CONSTRAINT seguimientos_mp_edad_check CHECK (
    num_nonnulls(edad_anios, edad_meses, edad_dias) = 0
    OR (fecha_captacion IS NOT NULL AND num_nonnulls(edad_anios, edad_meses, edad_dias) = 3
      AND edad_anios >= 0 AND edad_meses BETWEEN 0 AND 11 AND edad_dias BETWEEN 0 AND 30)
  ),
  CONSTRAINT seguimientos_mp_aplicabilidad_check CHECK (
    (aplicabilidad = 'por_determinar' AND resuelto_en IS NULL AND resuelto_por IS NULL
      AND via IS DISTINCT FROM 'umbral_edad')
    OR (aplicabilidad IN ('aplica', 'no_aplica') AND estado_verificacion = 'confirmada'
      AND fecha_captacion IS NOT NULL AND edad_anios IS NOT NULL
      AND num_nonnulls(via, resuelto_en, resuelto_por) = 3
      AND (aplicabilidad = 'aplica' OR via = 'revision_clinica'))
  ),
  CONSTRAINT seguimientos_mp_numero_check CHECK (
    num_nonnulls(numero_mp, numero_registrado_en, numero_registrado_por) = 0
    OR (num_nonnulls(numero_mp, numero_registrado_en, numero_registrado_por) = 3
      AND numero_mp = BTRIM(numero_mp) AND numero_mp <> '' AND numero_mp !~ '[[:cntrl:]]')
  ),
  CONSTRAINT seguimientos_mp_invalidacion_check CHECK (
    num_nonnulls(invalidado_en, invalidado_por) IN (0, 2)
  )
);

CREATE INDEX IF NOT EXISTS idx_seguimientos_mp_pendientes
  ON seguimientos_mp (detectado_en, id)
  WHERE estado_verificacion = 'confirmada' AND aplicabilidad = 'aplica'
    AND numero_mp IS NULL AND invalidado_en IS NULL;

CREATE INDEX IF NOT EXISTS idx_seguimientos_mp_verificacion
  ON seguimientos_mp (detectado_en, id)
  WHERE estado_verificacion = 'pendiente' AND invalidado_en IS NULL;

CREATE INDEX IF NOT EXISTS idx_seguimientos_mp_revision
  ON seguimientos_mp (detectado_en, id)
  WHERE estado_verificacion = 'confirmada' AND aplicabilidad = 'por_determinar' AND invalidado_en IS NULL;

CREATE TABLE IF NOT EXISTS seguimientos_mp_historial (
  id             BIGSERIAL PRIMARY KEY,
  seguimiento_id BIGINT NOT NULL REFERENCES seguimientos_mp(id) ON DELETE RESTRICT,
  actor_id        INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE RESTRICT,
  accion          TEXT NOT NULL CHECK (BTRIM(accion) <> ''),
  fecha           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  version         INTEGER NOT NULL CHECK (version > 0),
  cambios         JSONB NOT NULL CHECK (jsonb_typeof(cambios) = 'object')
);

CREATE INDEX IF NOT EXISTS idx_seguimientos_mp_historial_caso
  ON seguimientos_mp_historial (seguimiento_id, version DESC, id DESC);

-- Un despacho lógico por caso. No almacena destinatarios ni contenido clínico.
CREATE TABLE IF NOT EXISTS seguimientos_mp_despachos (
  seguimiento_id     BIGINT PRIMARY KEY REFERENCES seguimientos_mp(id) ON DELETE RESTRICT,
  clave_idempotencia VARCHAR(160) NOT NULL UNIQUE CHECK (BTRIM(clave_idempotencia) <> ''),
  estado             TEXT NOT NULL DEFAULT 'pendiente'
    CHECK (estado IN ('pendiente', 'enviada', 'fallida', 'cancelada')),
  motivo_operativo   VARCHAR(80),
  creado_en          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  actualizado_en     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  intentos           INTEGER NOT NULL DEFAULT 0 CHECK (intentos >= 0),
  proximo_intento_en TIMESTAMPTZ,
  enviado_en         TIMESTAMPTZ,
  id_proveedor       VARCHAR(160),
  reserva_hasta      TIMESTAMPTZ,
  token_intento      UUID,

  CONSTRAINT seguimientos_mp_despachos_envio_check CHECK (
    (estado = 'enviada' AND enviado_en IS NOT NULL AND id_proveedor IS NOT NULL)
    OR (estado <> 'enviada' AND enviado_en IS NULL AND id_proveedor IS NULL)
  ),
  CONSTRAINT seguimientos_mp_despachos_reserva_check CHECK (
    num_nonnulls(reserva_hasta, token_intento) = 0
    OR (estado = 'pendiente' AND num_nonnulls(reserva_hasta, token_intento) = 2)
  )
);

CREATE INDEX IF NOT EXISTS idx_seguimientos_mp_despachos_ejecutables
  ON seguimientos_mp_despachos (proximo_intento_en, seguimiento_id)
  WHERE estado = 'pendiente' AND proximo_intento_en IS NOT NULL;

INSERT INTO permisos (codigo, descripcion, categoria) VALUES
  ('seguimiento_mp.ver', 'Consultar seguimiento institucional de embarazos', 'seguimiento_mp'),
  ('seguimiento_mp.confirmar', 'Confirmar edad mediante información oficial de RENAP', 'seguimiento_mp'),
  ('seguimiento_mp.revisar_clinicamente', 'Determinar aplicabilidad mediante revisión clínica', 'seguimiento_mp'),
  ('seguimiento_mp.registrar_numero', 'Registrar o actualizar el número de caso del Ministerio Público', 'seguimiento_mp'),
  ('seguimiento_mp.corregir', 'Rectificar o invalidar seguimientos institucionales', 'seguimiento_mp'),
  ('seguimiento_mp.ver_historial', 'Consultar historial reservado de seguimiento institucional', 'seguimiento_mp')
ON CONFLICT (codigo) DO NOTHING;

-- Referencia opaca. La consulta del expediente sigue requiriendo permiso y sesión.
ALTER TABLE seguimientos_mp
  ADD COLUMN IF NOT EXISTS referencia_correo UUID NOT NULL DEFAULT gen_random_uuid();

CREATE UNIQUE INDEX IF NOT EXISTS idx_seguimientos_mp_referencia_correo
  ON seguimientos_mp (referencia_correo);

-- El sobre de correo y el destinatario se reconstruyen desde configuración segura.
ALTER TABLE seguimientos_mp_despachos
  ADD COLUMN IF NOT EXISTS primer_intento_en TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS huella_solicitud TEXT
    CHECK (huella_solicitud IS NOT NULL AND huella_solicitud ~ '^[0-9a-f]{64}$' AND primer_intento_en IS NOT NULL
      OR huella_solicitud IS NULL AND primer_intento_en IS NULL),
  ADD COLUMN IF NOT EXISTS entrega_incierta BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS ultimo_token_intento UUID;
