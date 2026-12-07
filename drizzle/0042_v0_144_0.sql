-- v0.144.0 — Rondas apuntadas POR OTRO del grupo (en el mismo torneo), a la
-- espera de que su dueño las confirme. Tabla aparte: sin migrar, solo un
-- organizador puede apuntar rondas de otro, como hasta ahora.
-- Idempotente. Aplicar primero en la rama dev de Neon.

CREATE TABLE IF NOT EXISTS rondas_por_otro (
  match_id text PRIMARY KEY REFERENCES matches(id) ON DELETE CASCADE,
  player_id text NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  apuntada_por text NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  estado text NOT NULL DEFAULT 'pendiente',
  creada_at timestamptz NOT NULL DEFAULT now(),
  resuelta_at timestamptz
);
CREATE INDEX IF NOT EXISTS rondas_por_otro_player_idx ON rondas_por_otro (player_id, estado);

DO $$ BEGIN
  ALTER TABLE rondas_por_otro ADD CONSTRAINT rondas_por_otro_estado_chk CHECK (estado IN ('pendiente', 'confirmada', 'corregida'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
