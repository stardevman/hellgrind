-- Happy Wan (Alibaba), Higgsfield'da: image-to-video ve reference-to-video, 2-45 sn, 480p / 720p / 1080p. MAGI-2'nin yerine
-- (MAGI-2 hesaba açık değildi). 'magi2' enum'da kalır: PostgreSQL enum değeri silmez, eski kayıtların etiketidir.
ALTER TYPE engine_kind ADD VALUE IF NOT EXISTS 'happywan';
