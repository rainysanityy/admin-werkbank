-- Whiteboard: gemeinsame Zeichenflächen (Werkzeug „whiteboard“, Freigabe je Rolle über tool_grants).
-- Jede Änderung erhöht die Folgenummer der Tafel (seq); Elemente tragen die seq ihrer letzten Änderung,
-- damit Clients nur Änderungen seit ihrem Stand abholen. Gelöschte Elemente bleiben kurz als Grabstein
-- (deleted = true), damit alle Clients die Löschung mitbekommen; das Backend räumt sie nach 1 Tag ab.
SET search_path TO werkbank;

CREATE TABLE whiteboards (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name           TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  seq            BIGINT NOT NULL DEFAULT 0,
  created_by_sub TEXT NOT NULL,
  created_by     TEXT NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by     TEXT NOT NULL,
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE whiteboard_elements (
  board_id    UUID NOT NULL REFERENCES whiteboards(id) ON DELETE CASCADE,
  id          TEXT NOT NULL CHECK (id ~ '^[A-Za-z0-9_-]{6,40}$'),
  data        JSONB NOT NULL CHECK (octet_length(data::text) <= 65536),
  deleted     BOOLEAN NOT NULL DEFAULT false,
  seq         BIGINT NOT NULL,
  updated_by  TEXT NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (board_id, id)
);
CREATE INDEX whiteboard_elements_seq_idx ON whiteboard_elements(board_id, seq);

GRANT SELECT, INSERT, UPDATE, DELETE ON whiteboards, whiteboard_elements TO werkbank_app;
