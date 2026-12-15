-- Claude'un klip yorumu (quality/clip_review.py): üretilen adayın karelerini klibin başladığı görselle, karakter
-- referanslarıyla ve çekimin metniyle karşılaştırıp yazdığı kısa Türkçe değerlendirme. Yalnızca yorumdur: adayın durumunu,
-- filmi ve üretimi değiştirmez.
--   clip_key: bakılan video (adayın kendisi ya da etkin elle düzeltmesi). Klip başına tek yorum; yeniden istenirse üstüne yazılır.
--   text_hash: yorum yazılırken çekimin metni; metin değişince yorum panelde "güncel değil" görünür, kendiliğinden yenilenmez.
CREATE TABLE IF NOT EXISTS clip_reviews (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id    uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    scene_id      uuid NOT NULL REFERENCES scenes(id) ON DELETE CASCADE,
    variation_id  uuid NOT NULL REFERENCES variations(id) ON DELETE CASCADE,
    clip_key      text NOT NULL,
    text_hash     text NOT NULL,
    status        text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'done', 'failed', 'skipped')),
    verdict       text CHECK (verdict IN ('good', 'minor', 'bad')),
    summary       text,
    findings      jsonb NOT NULL DEFAULT '[]',
    suggestion    text,
    model         text,
    cost_usd      numeric(10, 4) NOT NULL DEFAULT 0,
    error         text,
    created_at    timestamptz NOT NULL DEFAULT now(),
    updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS clip_reviews_clip ON clip_reviews (variation_id, clip_key);
CREATE INDEX IF NOT EXISTS clip_reviews_project ON clip_reviews (project_id);
