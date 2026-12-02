-- MAGI-2 (Sand AI), Higgsfield'da: image-to-video ve reference-to-video, 4-30 sn, 1080p. Varsayılan değildir; Ayarlar'daki
-- taslak/final motoru ya da projenin draft_engine / final_engine ayarıyla seçilir. Mevcut çekimlere dokunulmaz.
ALTER TYPE engine_kind ADD VALUE IF NOT EXISTS 'magi2';
