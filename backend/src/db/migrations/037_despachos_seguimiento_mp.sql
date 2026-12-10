SET LOCAL lock_timeout = '5s';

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
