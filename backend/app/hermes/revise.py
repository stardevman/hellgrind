"""Değişen senaryonun çekimlerini projedeki çekimlerle eşler: sıraya göre değil, metne göre.

Ayrıştırıcı kodları sırayla verir (S001_SH01, S002_SH01...). Yeniden yüklemede bu kodlar kullanılsaydı araya eklenen bir sahne
sonraki bütün çekimleri bir kaydırır, hepsi "değişmiş" sayılıp yeniden üretilir, yüklenen ilk kareler de yanlış paragrafa
kalırdı. Bunun yerine:

- Önce sahneler (aynı kod öneki), sonra eşleşen sahnenin çekimleri, sıralarını koruyarak en benzer metinle eşlenir.
- Eşleşen çekim kodunu ve kaydını korur; metni değiştiyse yalnızca o yeniden üretilir.
- Yeni çekim boştaki bir sonraki numarayı alır (film sırası `seq_order`dır, kod yalnızca addır).
- Metni senaryodan çıkan çekim `left` listesindedir; metni aynen geri gelirse eski kaydına döner. Önceki senaryoda da yazmayan
  çekimi (API'den eklenmiş) çağıran yerinde bırakır (ingest.py).

Panelin "değişti / yeni / silindi" işaretleri (frontend/src/lib/revision.ts) aynı benzerlik kuralını kullanır."""
from collections import Counter
from dataclasses import dataclass

EXACT, SAME_BODY = 3.0, 2.0
SIMILAR = 0.2                   # bundan az benzeyen metin başka bir paragraftır (üretilmiş çekim ona devredilmez)
FRESH = 0.02                    # üstünde hiçbir emek olmayan çekim (ne kare ne klip) bambaşka bir metne de devredilebilir


@dataclass(frozen=True)
class Row:
    code: str
    text: str                   # script_text: başlık + tarif + replikler
    fresh: bool = False
    left: bool = False

    @property
    def head(self) -> str:
        return self.code.split("_SH")[0]


def words(text: str) -> Counter:
    return Counter("".join(c if c.isalnum() else " " for c in text.casefold()).split())


def dice(a: Counter, b: Counter) -> float:
    total = a.total() + b.total()
    return 2 * (a & b).total() / total if total else 0.0


def body(text: str) -> str:
    """Çekimin kendi metni, sahne başlığı olmadan."""
    return text.split("\n", 1)[1] if "\n" in text else text


def align(score: list[list[float]]) -> dict[int, int]:
    """Sırayı bozmadan toplam puanı en yüksek eşleme {yeni: eski}; 0 puanlı çift eşlenmez."""
    n, m = len(score), len(score[0]) if score else 0
    best = [[0.0] * (m + 1) for _ in range(n + 1)]
    for i in range(n - 1, -1, -1):
        for j in range(m - 1, -1, -1):
            pair = score[i][j] + best[i + 1][j + 1] if score[i][j] > 0 else 0.0
            best[i][j] = max(pair, best[i + 1][j], best[i][j + 1])
    out, i, j = {}, 0, 0
    while i < n and j < m:
        if score[i][j] > 0 and best[i][j] == score[i][j] + best[i + 1][j + 1]:
            out[i], i, j = j, i + 1, j + 1
        elif best[i][j] == best[i + 1][j]:
            i += 1
        else:
            j += 1
    return out


def _score(new: list[str], old: list[str], a: Counter, b: Counter, fresh: bool) -> float:
    if new == old:
        return EXACT
    if [body(x) for x in new] == [body(x) for x in old]:
        return SAME_BODY
    s = dice(a, b)
    return s if s >= SIMILAR else FRESH if fresh else 0.0


def _match(new: list[list[str]], old: list[list[str]], fresh: list[bool]) -> dict[int, int]:
    wn = [words("\n".join(body(x) for x in g)) for g in new]
    wo = [words("\n".join(body(x) for x in g)) for g in old]
    return align([[_score(g, h, wn[i], wo[j], fresh[j]) for j, h in enumerate(old)] for i, g in enumerate(new)]) if old else {}


def _runs(items, key) -> list[list]:
    out: list[list] = []
    for x in items:
        if out and key(out[-1][-1]) == key(x):
            out[-1].append(x)
        else:
            out.append([x])
    return out


def assign_codes(rows: list[Row], shots: list[tuple[str, str]]) -> tuple[list[str], list[str]]:
    """rows: projenin senaryodan gelen çekimleri, film sırasıyla; shots: yeni senaryonun [(ayrıştırıcının kodu, script_text)].
    Dönen: (çekim başına kod, senaryodan çıkan çekimlerin kodları)."""
    if not rows:
        return [code for code, _ in shots], []
    used = {r.code for r in rows}
    heads = {r.head for r in rows}

    def number(prefix: str, taken, width: int, limit: int) -> str:
        top = max((int(x) for x in taken if x.isdigit() and int(x) < limit), default=0)
        return f"{prefix}{top + 1:0{width}d}"

    def new_head() -> str:
        head = number("S", (h[1:] for h in heads), 3, 1000)
        heads.add(head)
        return head

    def new_shot(head: str) -> str:
        # SH90 ve sonrası Kurgu'dan eklenen kliplerindir (api/methods.py SH99'dan geriye verir)
        code = number(f"{head}_SH", (c.split("_SH")[1] for c in used if c.startswith(head + "_SH")), 2, 90)
        used.add(code)
        return code

    groups = _runs(list(enumerate(shots)), lambda x: x[1][0].split("_SH")[0])
    active = _runs([r for r in rows if not r.left], lambda r: r.head)
    gone = _runs([r for r in rows if r.left], lambda r: r.head)
    texts = [[text for _, (_, text) in g] for g in groups]
    pairs = _match(texts, [[r.text for r in g] for g in active], [all(r.fresh for r in g) for g in active])
    codes: dict[int, str] = {}
    heads_of: dict[int, str | None] = {}                     # eşleşmeyen çekim -> gireceği sahne (None: yeni sahne)
    for i, g in enumerate(groups):
        old = active[pairs[i]] if i in pairs else next((x for x in gone if [r.text for r in x] == texts[i]), None)
        if old is None:
            heads_of.update({at: None for at, _ in g})
            continue
        inner = _match([[t] for t in texts[i]], [[r.text] for r in old], [r.fresh for r in old])
        for k, (at, _) in enumerate(g):
            if k in inner:
                codes[at] = old[inner[k]].code
            else:
                heads_of[at] = old[0].head
    # metni birebir aynı, boşta kalan çekim (başka sahneye taşınmış ya da daha önce senaryodan çıkmış) kendi kaydına döner
    spare = {r.text: r.code for r in rows if r.code not in codes.values()}
    for g in groups:
        fresh_head = None
        for at, (_, text) in g:
            if at in codes:
                continue
            if text in spare:
                codes[at] = spare.pop(text)
                continue
            head = heads_of[at] or fresh_head
            if head is None:
                head = fresh_head = new_head()
            codes[at] = new_shot(head)
    kept = set(codes.values())
    return [codes[i] for i in range(len(shots))], [r.code for r in rows if r.code not in kept]
