-- Kling 4.0, Higgsfield'da: yalnızca image-to-video (başlangıç karesi zorunlu), 3-30 sn, 720p ya da 1080p. Varsayılan
-- değildir; çekimde, projenin draft_engine / final_engine ayarıyla ya da Ayarlar'da seçilir. Mevcut çekimlere dokunulmaz.
ALTER TYPE engine_kind ADD VALUE IF NOT EXISTS 'kling4';
