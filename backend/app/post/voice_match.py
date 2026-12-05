"""Toplu yüklemede kayıtların repliklere eşlenmesi: dosya adından ya da içerikten (Ses sayfası).

Kayıtların adı çoğu zaman çekim kodunu taşımaz ("ayse_03.wav", "sahne2_tam.wav"); çekim kodları da ancak senaryo
işlenince belli olur. Bu yüzden her kayıt önce adından, olmazsa içeriğinden eşlenir:

  1. Ad: "S001_SH01_2.wav" o repliğe, "S001_SH01.wav" çekimin, "S001.wav" sahnenin bütün repliklerine (sahne kaydı,
     app/post/takes.py ile bölünür). Adında karakter adı ve sıra numarası varsa ("ayse_03") karakterin o sıradaki
     repliği öneri olur.
  2. İçerik: kayıt Duyu-small ile yazıya dökülür (app/quality/asr.py, yerel ve ücretsiz) ve tek tek repliklerle ya da
     aynı sekansın ardışık replik dizileriyle karşılaştırılır. En düşük harf hata oranlı aday seçilir; birden çok
     replikli aday sahne kaydıdır. Karakter adı geçen dosyada tek replik adayları o karakterinkilerdir.

Eşleme hiçbir şeyi değiştirmez: yalnızca öneridir; panel önerileri gösterir, yönetmen yükler. "Emin" olmayan öneri
(eşleşme zayıf ya da başka bir adayla neredeyse aynı) elle seçime düşer. Kilitli sekansın replikleri aday değildir.
"""
import os
import re
from dataclasses import dataclass, field

from app.hermes.rules import tr_lower

MIN_CONTAIN = 0.5       # repliğin kelimelerinin en az bu kadarı dökümde geçmeli (aday ön elemesi)
LEN_RATIO = (0.6, 1.6)  # adayın harf sayısı dökümünkinin bu katları arasında olmalı
SURE_CER = 0.3          # emin eşleşmenin en yüksek harf hata oranı
MAX_CER = 0.45          # bundan kötüsü öneri bile sayılmaz
MARGIN = 0.08           # emin olmak için ikinci adaydan en az bu kadar iyi olmalı
MAX_RUN = 12            # sahne kaydı en çok bu kadar repliği kapsar
TOP = 6                 # kelime hata oranıyla öne çıkan bu kadar aday harf hata oranıyla karşılaştırılır
STEM = 4                # ön elemede kelimeler bu kadar harflik gövdeyle karşılaştırılır


def stems(words) -> set[str]:
    """Kelime gövdeleri (ilk STEM harf): ek ya da döküm hatası ("makine" / "makineler", "dinliyor" / "dinleyiyor")
    ön elemede adayı düşürmesin; karar harf hata oranıyladır."""
    return {w[:STEM] for w in words}


@dataclass
class Line:
    track_id: str
    scene_id: str
    scene_code: str
    n: int
    character: str | None
    text: str
    final: bool
    sequence: str | None
    order: int
    plain: str = ""
    words: set = field(default_factory=set)

    def view(self) -> dict:
        return {"track_id": self.track_id, "scene_id": self.scene_id, "scene_code": self.scene_code, "n": self.n,
                "character": self.character, "text": self.text}


def lines_of(state: dict) -> list[Line]:
    """Ses sayfasının verisinden (voice.state) kilitsiz sekansların replikleri, film sırasıyla."""
    out = []
    for g in state["sequences"]:
        if g["locked"]:
            continue
        for sh in g["shots"]:
            for ln in sh["lines"]:
                out.append(Line(ln["track_id"], sh["scene_id"], sh["scene_code"], ln["n"], ln["character"],
                                ln["text"] or "", ln["final"], g["id"], len(out)))
    return out


def fold(text: str) -> str:
    """Ad karşılaştırması için: Türkçe küçük harf, şapkasız ve Türkçe harfsiz ("Ayşe" -> "ayse")."""
    return tr_lower(text or "").translate(str.maketrans("çğıöşüâîû", "cgiosuaiu"))


def hint(filename: str, lines: list[Line]) -> dict:
    """Dosya adındaki karakter adı ve sıra numarası: {"character": ad ya da None, "number": sayı ya da None}."""
    tokens = [t for t in re.split(r"[^a-z0-9]+", fold(os.path.splitext(filename)[0])) if t]
    names = sorted({ln.character for ln in lines if ln.character}, key=lambda c: -len(c))
    character = next((c for c in names if all(w in tokens for w in fold(c).split())), None)
    numbers = [int(t) for t in tokens if t.isdigit() and 0 < int(t) < 1000]
    return {"character": character, "number": numbers[-1] if numbers else None}


def by_name(filename: str, lines: list[Line]) -> dict | None:
    """Adından eşleme: {"lines": [...], "sure": bool, "via": "name"} ya da None."""
    from app.post import voice
    line = voice.parse_line_file(filename)
    if line:
        hit = [ln for ln in lines if ln.scene_code == line[0] and ln.n == line[1]]
        return {"lines": hit, "sure": True, "via": "name"} if hit else None
    take = voice.parse_take_file(filename)
    if take:
        hit = [ln for ln in lines if ln.scene_code == take or ln.scene_code.startswith(take + "_")]
        return {"lines": hit, "sure": True, "via": "name"} if hit else None
    h = hint(filename, lines)
    if h["character"] and h["number"]:
        own = [ln for ln in lines if ln.character == h["character"]]
        if h["number"] <= len(own):
            return {"lines": [own[h["number"] - 1]], "sure": False, "via": "name"}
    return None


def _distance(a: str, b: str) -> int:
    from app.quality.asr import _distance
    return _distance(a, b)


def cer(expected: str, heard: str) -> float:
    want, got = expected.replace(" ", ""), heard.replace(" ", "")
    return 1.0 if not want else min(_distance(want, got) / len(want), 1.0)


def by_voice(heard: str, lines: list[Line], character: str | None = None) -> list[dict]:
    """İçerikten adaylar, en iyisi başta: [{"lines": [...], "cer": oran}]. lines'ın plain/words alanları dolu olmalı."""
    from app.quality.asr import plain
    h = plain(heard)
    if not h:
        return []
    hw, size = stems(h.split()), len(h.replace(" ", ""))
    contain = [len(ln.words & hw) / len(ln.words) if ln.words else 0.0 for ln in lines]
    out = []
    for i, first in enumerate(lines):
        if contain[i] < MIN_CONTAIN:
            continue
        run = []
        for j in range(i, min(i + MAX_RUN, len(lines))):
            if contain[j] < MIN_CONTAIN or lines[j].sequence != first.sequence:
                break
            run.append(lines[j])
            if len(run) == 1 and character and first.character != character:
                continue                                  # adı geçen karakterin dosyası: tek replik onun olmalı
            text = " ".join(x.plain for x in run)
            if LEN_RATIO[0] * size <= len(text.replace(" ", "")) <= LEN_RATIO[1] * size:
                words = text.split()                       # ön sıralama kelimeyle (hızlı), karar harfle
                out.append({"lines": list(run), "text": text, "wer": _distance(words, h.split()) / len(words)})
    out = sorted(out, key=lambda c: c["wer"])[:TOP]
    for c in out:
        c["cer"] = round(cer(c.pop("text"), h), 3)
        c.pop("wer")
    return sorted(out, key=lambda c: (c["cer"], -len(c["lines"]), any(x.final for x in c["lines"]), c["lines"][0].order))


def match(files: list[dict], lines: list[Line], transcribe=None) -> list[dict]:
    """files: [{"key", "filename", ...}]. transcribe(dosya) -> döküm (yoksa yalnızca addan eşlenir).
    Dönen, aynı sırayla: {**dosya, "kind": "line"|"take"|"none", "lines": [...], "sure", "via", "cer", "heard",
    "reason"}. Bir replik en çok bir dosyaya önerilir; önce en iyi eşleşen dosya yerini alır."""
    from app.quality.asr import plain
    for ln in lines:
        ln.plain = plain(ln.text)
        ln.words = stems(ln.plain.split())
    options: list[list[dict]] = []
    heard: list[str | None] = []
    for f in files:
        named = by_name(f["filename"], lines)
        said = transcribe(f) if transcribe and not (named and named["sure"]) else None
        heard.append(said)
        opts = [{**named, "cer": 0.0 if named["sure"] else None}] if named else []
        if said is not None:
            h = hint(f["filename"], lines)
            voiced = [{**c, "sure": False, "via": "voice"} for c in by_voice(said, lines, h["character"]) if c["cer"] <= MAX_CER]
            if named and not named["sure"]:               # addan gelen öneriyi içerik doğrularsa öne geçer, yoksa yedektir
                ids = {x.track_id for x in named["lines"]}
                same = next((c for c in voiced if {x.track_id for x in c["lines"]} == ids), None)
                opts = [same, *(c for c in voiced if c is not same)] if same else [*voiced, *opts]
            else:
                opts = [*opts, *voiced]
        options.append(opts)

    def best(i):
        o = options[i]
        return (0 if o and o[0]["cer"] == 0.0 and o[0]["sure"] else 1, o[0]["cer"] if o and o[0]["cer"] is not None else 2.0)

    taken: set[str] = set()
    result: list[dict | None] = [None] * len(files)
    for i in sorted(range(len(files)), key=best):
        f, free = files[i], [o for o in options[i] if not taken & {x.track_id for x in o["lines"]}]
        top = free[0] if free else None
        if top is None or (top["cer"] is not None and top["cer"] > MAX_CER):
            reason = ("replikleri başka kayıtlara eşlendi" if options[i] else
                      "konuşma duyulmadı" if heard[i] == "" else
                      "eşleşen replik yok" if heard[i] is not None else "adından eşlenemedi")
            result[i] = {**f, "kind": "none", "lines": [], "sure": False, "via": None, "cer": None, "heard": heard[i],
                         "reason": reason}
            continue
        sure = top["sure"]
        if top["via"] == "voice":
            rival = next((o for o in free[1:] if o["via"] == "voice" and o["lines"] != top["lines"]), None)
            sure = top["cer"] <= SURE_CER and (rival is None or rival["cer"] - top["cer"] >= MARGIN)
        taken |= {x.track_id for x in top["lines"]}
        result[i] = {**f, "kind": "take" if len(top["lines"]) > 1 else "line", "lines": [x.view() for x in top["lines"]],
                     "sure": bool(sure), "via": top["via"], "cer": top["cer"], "heard": heard[i],
                     "reason": None if sure else "emin değil"}
    return result
