-- Claude çevirileri (Türkçe -> İngilizce, hermes/translate.py): panelde gösterilen çeviri ile görüntü modeline giden metin
-- aynı satırdır. Anahtar metnin özetidir: metin değişmedikçe yeniden çevrilmez (ücretli çağrı tekrar etmez).
--   names: çeviride korunması istenen karakter adları; sonradan kadroya giren bir ad çeviride yoksa metin yeniden çevrilir.
CREATE TABLE IF NOT EXISTS translations (
    text_hash   text PRIMARY KEY,
    source      text NOT NULL,
    english     text NOT NULL,
    names       jsonb NOT NULL DEFAULT '[]',
    model       text NOT NULL,
    project_id  uuid REFERENCES projects(id) ON DELETE SET NULL,
    created_at  timestamptz NOT NULL DEFAULT now()
);
