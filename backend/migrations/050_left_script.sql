-- Senaryodan çıkarılan çekim: kaydı, klipleri ve kareleri durur ama filme girmez ve kendiliğinden üretilmez. Metni senaryoya geri
-- gelirse (ya da yönetmen filme geri alırsa) aynı çekim döner.
ALTER TABLE scenes ADD COLUMN IF NOT EXISTS left_script boolean NOT NULL DEFAULT false;
