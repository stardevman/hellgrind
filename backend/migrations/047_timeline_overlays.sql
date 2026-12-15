-- Kurgu ekranının üst görüntü izleri (V2, V3 …): V1'deki çekimlerin üstüne bindirilen video ya da görsel klipler.
-- Zamanlar ses kanalları gibi sekansın başına göredir; üst iz alttakini örter. Klip görüntü üretmez, para harcamaz.
CREATE TABLE IF NOT EXISTS timeline_overlays (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id   UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  sequence_id  UUID REFERENCES sequences(id) ON DELETE CASCADE,
  lane         INT  NOT NULL CHECK (lane BETWEEN 2 AND 9),
  file_key     TEXT NOT NULL,
  thumb_key    TEXT,
  start_s      REAL NOT NULL DEFAULT 0 CHECK (start_s >= 0),
  duration_s   REAL NOT NULL CHECK (duration_s > 0),
  params       JSONB NOT NULL DEFAULT '{}'::jsonb,
  content_hash TEXT NOT NULL,
  is_active    BOOLEAN NOT NULL DEFAULT true,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS timeline_overlays_active_idx ON timeline_overlays (project_id, sequence_id) WHERE is_active;
