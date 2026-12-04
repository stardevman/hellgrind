"""Montajın ara klipleri için worker'ın yerel diskinde içerik-adresli önbellek (ortak biçime çevrilmiş klip, geçiş, gövde).

Kurgu ekranında her değişiklik filmi yeniden birleştirir; değişmeyen klipler yeniden kodlanmasın diye saklanır. Yalnızca
türetilmiş dosyalar durur: silinirse ilk montajda yeniden üretilir, hiçbir şey kaybolmaz. Dosya adı içeriğin özetidir
(kaynağın ETag'i + ayarlar); aynı klip hiçbir zaman başka bir görüntüyle karışmaz."""
import fcntl
import os
import time

from app.config import settings
from app.core.hashing import stable_hash

VERSION = 2                         # kodlama ayarları değişince artırılır (eski klipler kullanılmaz)
LIMIT_BYTES = 3 << 30
IDLE_S = 3600                       # yalnızca bu süredir kullanılmamış dosya silinir (çalışan bir montaj okuyor olabilir)


class ClipCache:
    def __init__(self, root: str | None = None, limit: int = LIMIT_BYTES):
        self.root, self.limit = root or os.path.join(settings.work_dir, "clips"), limit
        os.makedirs(self.root, exist_ok=True)

    def get(self, spec: list, make) -> str:
        """Dosya varsa yolu; yoksa make(hedef) ile üretilir. Final ve kaba kurgu aynı anda birleşirken aynı klip bir kez
        kodlanır (kilit); yarım kalan dosya hiçbir zaman kullanılmaz."""
        path = os.path.join(self.root, stable_hash([VERSION, spec]) + ".mp4")
        if not os.path.exists(path):
            with open(path + ".lock", "w") as lock:
                fcntl.flock(lock, fcntl.LOCK_EX)
                if not os.path.exists(path):
                    part = path[:-4] + ".part.mp4"
                    make(part)
                    os.replace(part, path)
        os.utime(path)                                        # son kullanım (prune buna bakar)
        return path

    def prune(self) -> int:
        """Sınır aşılınca en uzun süredir kullanılmayanlar silinir. Silinen dosya sayısı döner."""
        files = sorted((e.stat().st_mtime, e.stat().st_size, e.path) for e in os.scandir(self.root) if e.is_file())
        total, removed, recent = sum(size for _, size, _ in files), 0, time.time() - IDLE_S
        for used, size, path in files:
            if total <= self.limit or used > recent:
                break
            try:
                os.remove(path)
            except FileNotFoundError:                         # başka bir worker süreci sildi
                continue
            total, removed = total - size, removed + 1
        return removed
