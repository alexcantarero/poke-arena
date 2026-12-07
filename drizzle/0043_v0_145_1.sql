-- v0.145.1 — CP oficiales importados por jugador y temporada.
-- Idempotente. Revisar y aplicar primero en la rama dev de Neon.

CREATE TABLE IF NOT EXISTS player_official_cp (
  player_id text NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  season integer NOT NULL,
  cp integer NOT NULL CHECK (cp >= 0),
  source_zone text NOT NULL CHECK (source_zone IN ('es', 'eu')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (player_id, season)
);

CREATE INDEX IF NOT EXISTS player_official_cp_season_idx ON player_official_cp (season);
