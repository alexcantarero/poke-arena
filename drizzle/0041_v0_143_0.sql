-- v0.143.0 — Las partidas del PTCG Live una a una (para la matriz de
-- emparejamientos). Tabla aparte: sin migrar, la importación sigue guardando
-- solo la sesión, como en la v0.141. Del rival se guarda SOLO su arquetipo,
-- nunca su nick. Idempotente. Aplicar primero en la rama dev de Neon.

CREATE TABLE IF NOT EXISTS live_partidas (
  id text PRIMARY KEY,
  player_id text NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  deck_id text NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
  sesion_id text REFERENCES live_sesiones(id) ON DELETE CASCADE,
  archetype_id text NOT NULL,
  rival_archetype_id text,
  resultado text NOT NULL,
  empece boolean,
  fecha date NOT NULL,
  rango integer,
  huella text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS live_partidas_huella_idx ON live_partidas (player_id, huella);
CREATE INDEX IF NOT EXISTS live_partidas_fecha_idx ON live_partidas (fecha);

DO $$ BEGIN
  ALTER TABLE live_partidas ADD CONSTRAINT live_partidas_resultado_chk CHECK (resultado IN ('w', 'l'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
