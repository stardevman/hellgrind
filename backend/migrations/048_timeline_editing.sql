-- Kurgu ekranının ayrıntılı düzenleme alanları (yalnızca montajı etkiler; hiçbir çekim yeniden üretilmez):
--   scenes.edit: V1'deki çekimin kurgu ayarları {"transition": {"type", "duration"}, "trim_in", "trim_out", "speed",
--                "gain_db", "muted"}; filmin birleştirilmesinde uygulanır, görsel özete girmez.
--   timeline_overlays.file_key boş olabilir: metin klipleri dosyasızdır (yazı, biçimiyle birlikte params içinde).
ALTER TABLE scenes ADD COLUMN IF NOT EXISTS edit JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE timeline_overlays ALTER COLUMN file_key DROP NOT NULL;
