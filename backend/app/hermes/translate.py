"""Prompt çevirisi: görüntü ve video modellerine giden Türkçe tarifleri Claude İngilizceye çevirir.

Yönetmen senaryoyu Türkçe yazar ve Türkçe görür; modeller İngilizce istemi izlediği için sağlayıcıya her zaman İngilizce
gider. Çeviri yalnızca bestecinin çıktısına uygulanır (style/composer.py): senaryo, çekim tarifi ve görsel özet Türkçe
kalır, böylece çeviri hiçbir çekimin yeniden üretilmesine yol açmaz.

- Çeviriler `translations` tablosunda durur (metnin özeti -> İngilizcesi). Panelin Senaryo sayfasındaki çeviri simgesi
  aynı satırı gösterir: görülen metin, modele giden metindir. Metin değişmedikçe yeniden çevrilmez.
- Claude yalnızca bir projenin bütçesiyle çağrılır (`billing`): görevler (worker) ve panelin değiştiren istekleri bu
  bağlamda koşar. Salt okunur istekler yalnızca tabloya bakar; çevrilmemiş metin orada Türkçe görünür.
- Bir çekimin metni eksikse projenin çevrilmemiş bütün metinleri tek istekte çevrilir: daha ucuz ve Claude hikâyenin
  tamamını görür.
- Karakter adları aynen kalır (varlık ve referans cümleleri aynı adı kullanır); ad Türkçe bir sözse ilk geçtiği yerde
  İngilizcesi parantezle eklenir: "Sincap (the squirrel)".
- Ücretsiz modda hiçbir şey çağrılmaz, metin olduğu gibidir (yerel çizici çeviriye bakmaz).

Ağ yok: çağrı `app.live.translate_llm.ask` içindedir (ücretli kilit, bütçe rezervasyonu)."""
import logging
import re
import time
from contextlib import contextmanager
from contextvars import ContextVar

from sqlalchemy import select, text as sql
from sqlalchemy.dialects.postgresql import insert

from app.config import settings
from app.core.hashing import stable_hash

log = logging.getLogger("hellgrind.translate")

VERSION = 1                                     # çeviri kuralları değişince artar (eski çeviriler yenilenir)
BATCH_ITEMS, BATCH_CHARS = 40, 12_000           # bir istekteki en çok metin
CACHE_S = 10.0                                  # süreç içi önbellek (panel 2 sn'de bir yoklar)

TR_LETTERS = set("çğıöşüÇĞİÖŞÜ")
TR_WORDS = frozenset("""
ve ile bir bu şu o da de ki mi mı mu mü için gibi kadar daha çok en ama fakat ya veya hem ne her hiç sonra önce
üzerinde altında içinde arasında yanında karşı doğru gibi olan var yok değil diye ise bile şimdi yavaşça hızla
""".split())
EN_WORDS = frozenset("""
the a an and or of to in on at with from by for into onto over under through as is are was were be his her their
its he she they it this that these those while then who which looking stands walks runs
""".split())
SENTENCE = re.compile(r"(?<=[.!?…])\s+")


class TranslationUnavailable(RuntimeError):
    """Türkçe tarif var ama çevrilemedi: sağlayıcıya Türkçe gitmesin (para boşa harcanır)."""


def enabled() -> bool:
    return not settings.dry_run


# ---------- dil ----------

def _tr_lower(s: str) -> str:
    return s.replace("I", "ı").replace("İ", "i").lower()


def _votes(text: str) -> tuple[int, int]:
    words = re.findall(r"[^\W\d_]+", text)
    return (sum(1 for w in words if TR_LETTERS & set(w) or _tr_lower(w) in TR_WORDS),
            sum(1 for w in words if w.lower() in EN_WORDS))


def looks_turkish(text: str) -> bool:
    """Kaba ama yeterli: Türkçeye özgü harfler ve sık kelimeler, İngilizce sık kelimelerden fazlaysa Türkçe."""
    tr, en = _votes(text)
    return tr > en


def looks_english(text: str) -> bool:
    tr, en = _votes(text)
    return en > tr


def needs_translation(text: str, lang: str | None) -> bool:
    """Bir cümlesi bile Türkçeyse metnin tamamı çevrilir. Türkçe senaryoda İngilizce görünmeyen her cümle Türkçedir ("Taksi
    gelir." gibi kısa cümlede Türkçe harf olmayabilir); dili bilinmeyen ya da bütünü İngilizce olan metinde ("... Camera
    completely still.") yalnızca Türkçe görünenler."""
    if lang == "tr" and looks_english(text):
        lang = None
    return any(re.search(r"[^\W\d_]", p) and (not looks_english(p) if lang == "tr" else looks_turkish(p))
               for p in SENTENCE.split(text.strip()))


# ---------- saklanan çeviriler ----------

def tidy(text: str | None) -> str:
    return " ".join((text or "").split())


def text_hash(text: str) -> str:
    return stable_hash(["translation", VERSION, tidy(text)])


_memory: dict[str, tuple[float, tuple[str, frozenset] | None]] = {}


def _rows(hashes: list[str]) -> dict[str, tuple[str, frozenset]]:
    from app.db import session_scope
    from app.models import Translation
    now = time.monotonic()
    out, ask = {}, []
    for h in dict.fromkeys(hashes):
        hit = _memory.get(h)
        if hit is None or now - hit[0] > CACHE_S:
            ask.append(h)
        elif hit[1] is not None:
            out[h] = hit[1]
    if ask:
        with session_scope() as s:
            found = {t.text_hash: (t.english, frozenset(t.names or []))
                     for t in s.scalars(select(Translation).where(Translation.text_hash.in_(ask)))}
        if len(_memory) > 5000:
            _memory.clear()
        for h in ask:
            _memory[h] = (now, found.get(h))
        out |= found
    return out


def _mentions(text: str, name: str) -> bool:
    return bool(name) and re.search(r"(?<!\w)" + re.escape(_tr_lower(name)), _tr_lower(text)) is not None


def _current(source: str, row: tuple[str, frozenset] | None, names) -> str | None:
    """Saklanan çeviri hâlâ geçerliyse kendisi: kadroya sonradan giren bir ad çeviride kaybolmuşsa ("Gül güler" ->
    "The rose laughs") yeniden çevrilmelidir."""
    if row is None:
        return None
    english, asked = row
    lost = [n for n in names if n not in asked and _mentions(source, n) and not _mentions(english, n)]
    return None if lost else english


def lookup(texts: list[str], names=(), lang: str | None = None) -> list[dict]:
    """Panel için, çağrı yapmadan: {"state": "english" (zaten İngilizce) | "done" | "missing", "english"}."""
    rows = _rows([text_hash(t) for t in texts if needs_translation(t, lang)])
    out = []
    for t in texts:
        if not needs_translation(t, lang):
            out.append({"state": "english", "english": tidy(t)})
            continue
        english = _current(t, rows.get(text_hash(t)), names)
        out.append({"state": "done" if english else "missing", "english": english})
    return out


# ---------- çeviri ----------

class _Bill:
    def __init__(self, project_id: str, strict: bool):
        self.project_id, self.strict, self.warmed = str(project_id), strict, False


_bill: ContextVar[_Bill | None] = ContextVar("hg_translation_bill", default=None)


def begin(project_id: str, strict: bool = True) -> None:
    """Bu bağlamda (görev ya da istek) eksik çeviriler projenin bütçesinden Claude'a yaptırılır. strict: çevrilemezse
    TranslationUnavailable (üretim: Türkçe istem gönderilmez); değilse metin olduğu gibi döner."""
    _bill.set(_Bill(project_id, strict))


def end() -> None:
    _bill.set(None)


@contextmanager
def billing(project_id: str, strict: bool = True):
    token = _bill.set(_Bill(project_id, strict))
    try:
        yield
    finally:
        _bill.reset(token)


def unavailable() -> str | None:
    """Claude çağrılamıyorsa nedeni (Türkçe), çağrılabiliyorsa None. Anahtarın değeri okunmaz."""
    from app.live import key_state, missing_packages
    if settings.dry_run:
        return "ücretsiz modda Claude çağrılmaz"
    if not key_state("anthropic_api_key")["set"]:
        return "ANTHROPIC_API_KEY tanımlı değil (Ayarlar › Anthropic)"
    if "anthropic" in missing_packages("anthropic"):
        return "anthropic paketi kurulu değil: imajı yeniden derleyin"
    return None


def model() -> str:
    return (settings.translation_model or "").strip() or settings.hermes_model


def _batches(texts: list[str]):
    batch, size = [], 0
    for t in texts:
        if batch and (len(batch) >= BATCH_ITEMS or size + len(t) > BATCH_CHARS):
            yield batch
            batch, size = [], 0
        batch.append(t)
        size += len(t)
    if batch:
        yield batch


def fill(project_id: str, texts: list[str], names=(), lang: str | None = None) -> int:
    """Eksik olanları Claude'a çevirtip saklar; çevrilen metin sayısı. Aynı projede iki süreç aynı metni iki kez
    ödemesin diye proje başına kilitle sıraya girer ve kilitten sonra yeniden bakar."""
    from app.db import session_scope
    names = sorted({n for n in names if n})

    def missing() -> list[str]:
        want = list(dict.fromkeys(tidy(t) for t in texts if t and needs_translation(t, lang)))
        return [t for t, x in zip(want, lookup(want, names, lang)) if x["state"] == "missing"]
    if not missing():
        return 0
    reason = unavailable()
    if reason:
        raise TranslationUnavailable(f"Türkçe senaryo İngilizceye çevrilemedi: {reason}. Görüntü modelleri Türkçe tarifi "
                                     "anlamaz, bu yüzden Türkçe istem gönderilmez.")
    from app.live import translate_llm
    with session_scope() as s:
        s.execute(sql("SELECT pg_advisory_xact_lock(hashtext(:k))"), {"k": f"translate:{project_id}"})
        _memory.clear()                                  # başka bir süreç az önce çevirmiş olabilir
        todo = missing()
        for batch in _batches(todo):
            got = translate_llm.ask(project_id, batch, [n for n in names if any(_mentions(t, n) for t in batch)])
            _save(project_id, batch, got["texts"], names, got["model"])
    return len(todo)


def _save(project_id: str, sources: list[str], english: list[str], names, model_id: str) -> None:
    from app.db import session_scope
    from app.models import Translation
    rows = [{"text_hash": text_hash(t), "source": t, "english": tidy(e), "names": [n for n in names if _mentions(t, n)],
             "model": model_id, "project_id": project_id} for t, e in zip(sources, english)]
    with session_scope() as s:
        stmt = insert(Translation).values(rows)
        s.execute(stmt.on_conflict_do_update(index_elements=["text_hash"], set_={
            k: getattr(stmt.excluded, k) for k in ("english", "names", "model", "project_id")}))
    for row in rows:
        _memory.pop(row["text_hash"], None)


def project_texts(s, project_id: str) -> tuple[list[tuple[str, str | None]], list[str]]:
    """Projenin istemlere giren bütün metinleri, hikâye sırasıyla [(metin, dili)], ve karakter adları."""
    from app.models import Asset, Scene, SceneAsset
    from app.style import bible
    out: list[tuple[str | None, str | None]] = []
    scenes = list(s.scalars(select(Scene).where(Scene.project_id == project_id, Scene.left_script.is_(False)).order_by(Scene.seq_order)))
    for sc in scenes:
        spec = sc.prompt_spec or {}
        out += [(x, spec.get("lang")) for x in (*split_prompt(spec.get("prompt"), sc.description), sc.director_note)]
        out.append((spec.get("negative"), None))
    linked = select(SceneAsset.asset_id).where(SceneAsset.scene_id.in_([sc.id for sc in scenes]))
    assets = list(s.scalars(select(Asset).where((Asset.project_id == project_id) | Asset.id.in_(linked)).order_by(Asset.name)))
    lang = next(((sc.prompt_spec or {}).get("lang") for sc in scenes if sc.prompt_spec), None)
    for a in assets:
        out += [(x, lang) for x in (a.description, a.scale, *(a.invariants or []))]
        if a.type != "character":
            out.append((a.name, lang))
    style = bible.active(s, project_id)
    if style is not None:
        out += [(x, None) for x in (style.lighting_prefix, style.motion_style, style.negative)]
    return [(tidy(t), lg) for t, lg in out if t and tidy(t)], [a.name for a in assets if a.type == "character"]


def fill_project(project_id: str) -> int:
    from app.db import session_scope
    with session_scope() as s:
        texts, names = project_texts(s, project_id)
    tr = [t for t, lang in texts if needs_translation(t, lang)]
    return fill(project_id, tr, names, "tr") if tr else 0


def to_english(text: str, names=(), lang: str | None = None) -> str:
    """Metnin İngilizcesi; zaten İngilizceyse ya da ücretsiz modda kendisi. names: aynen kalacak karakter adları; lang:
    metnin geldiği senaryonun dili ("tr" / "en"), biliniyorsa."""
    if not text or not enabled() or not needs_translation(text, lang):
        return text
    names = [n for n in names if n]
    done = lookup([text], names, lang)[0]["english"]
    bill = _bill.get()
    if done or bill is None:
        return done or text
    from app.budget import killswitch
    try:
        if not bill.warmed:                              # ilk eksikte projenin bütün metinleri tek istekte
            bill.warmed = True
            fill_project(bill.project_id)
            done = lookup([text], names, lang)[0]["english"]
        if not done:
            fill(bill.project_id, [text], names, lang)
            done = lookup([text], names, lang)[0]["english"]
    except killswitch.ProjectFrozen:
        raise
    except Exception as e:                               # noqa: BLE001 — panel isteği çeviri yüzünden düşmesin
        if bill.strict:
            raise
        log.warning("çeviri yapılamadı, metin olduğu gibi: %s", e)
    return done or text


def split_prompt(prompt: str | None, description: str | None) -> tuple[str, str]:
    """Çekimin istemi "MEKÂN - ZAMAN. paragraf" biçimindedir: (baş, paragraf). Paragraf panelde görülen metnin kendisidir,
    ayrı çevrilir; böylece panelin gösterdiği çeviri modele aynen gider."""
    prompt, description = tidy(prompt), tidy(description)
    if description and prompt.endswith(description):
        return prompt[:-len(description)].strip(), description
    return prompt, ""


def shot_to_english(prompt: str, description: str | None, names=(), lang: str | None = None) -> str:
    head, body = split_prompt(prompt, description)
    if not head or not body:
        return to_english(prompt, names, lang)
    return f"{to_english(head, names, lang)} {to_english(body, names, lang)}"


def to_english_name(name: str, lang: str | None = None) -> str:
    """Mekân ve nesne adları ("Terk Edilmiş Dökümhane" -> "Abandoned Foundry")."""
    return to_english(name, lang=lang).rstrip(".").strip() or name
