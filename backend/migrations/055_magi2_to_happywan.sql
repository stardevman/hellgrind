-- MAGI-2 seçilmiş çekimler ve projeler Happy Wan'a geçer (MAGI-2 hesaba açık değildi, hiç klip üretmedi). Varyasyonların
-- motor etiketi geçmiş kaydıdır, değişmez. Enum değeri 054'te ayrı işlemde eklendi (aynı işlemde kullanılamaz).
UPDATE scenes SET engine = 'happywan' WHERE engine = 'magi2';
UPDATE projects SET settings = jsonb_set(settings, '{draft_engine}', '"happywan"') WHERE settings->>'draft_engine' = 'magi2';
UPDATE projects SET settings = jsonb_set(settings, '{final_engine}', '"happywan"') WHERE settings->>'final_engine' = 'magi2';
