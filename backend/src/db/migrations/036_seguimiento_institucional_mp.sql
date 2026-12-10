SET LOCAL lock_timeout = '5s';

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
