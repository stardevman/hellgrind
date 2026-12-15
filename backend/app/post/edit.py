"""Kurgu ekranının ayrıntılı düzenleme kuralları (saf fonksiyonlar; veritabanı ve dosya yok).

Bunlar yalnızca filmin birleştirilmesini etkiler; hiçbir çekim yeniden üretilmez, para harcanmaz:
  - V1 çekimi (scenes.edit): giriş geçişi (FFmpeg xfade), baştan/sondan kırpma, hız, ses düzeyi, sessiz.
  - Üst iz klibi (timeline_overlays.params): görsel/video ya da metin; opaklık, ölçek, konum, döndürme, giriş/çıkış
    solması, kaynak giriş noktası (video).
  - İzler: V1, V2 … ve A1 (anlatım/diyalog), A2 (müzik), A3 (efekt/ortam), A4 …; gizlenen/susturulan izdeki
    kanallar ve klipler filme girmez (çekimlerin kendi sesi bu ayardan etkilenmez).
Varsayılan değerler özete (film anahtarına) girmez: eski filmlerin anahtarı değişmez."""
import math
import os

# ---------- V1 çekimi ----------

TRANSITIONS = {                     # panel adı -> FFmpeg xfade geçişi
    "fade": "fade", "fadeblack": "fadeblack", "fadewhite": "fadewhite", "dissolve": "dissolve",
    "wipeleft": "wipeleft", "wiperight": "wiperight", "slideleft": "slideleft", "slideright": "slideright",
    "smoothleft": "smoothleft", "circleopen": "circleopen", "zoomin": "zoomin",
}
TRANSITION_TR = {
    "fade": "Çapraz geçiş", "fadeblack": "Siyahtan geçiş", "fadewhite": "Beyazdan geçiş", "dissolve": "Dağılma",
    "wipeleft": "Silme (sola)", "wiperight": "Silme (sağa)", "slideleft": "Kaydırma (sola)",
    "slideright": "Kaydırma (sağa)", "smoothleft": "Yumuşak kayma", "circleopen": "Daire açılma", "zoomin": "Yakınlaşma",
}
SHOT_DEFAULTS = {"trim_in": 0.0, "trim_out": 0.0, "speed": 1.0, "gain_db": 0.0, "muted": False, "transition": None}
MIN_SHOT_S = 0.2                    # kırpmadan sonra kalan en kısa çekim


def shot_edit(raw: dict | None) -> dict:
    """Çekimin kurgu ayarları, varsayılanlarla birleştirilmiş ve sınırlanmış."""
    e = {**SHOT_DEFAULTS, **{k: v for k, v in (raw or {}).items() if k in SHOT_DEFAULTS}}
    e["trim_in"] = max(0.0, float(e["trim_in"] or 0))
    e["trim_out"] = max(0.0, float(e["trim_out"] or 0))
    e["speed"] = min(4.0, max(0.25, float(e["speed"] or 1)))
    e["gain_db"] = min(12.0, max(-60.0, float(e["gain_db"] or 0)))
    e["muted"] = bool(e["muted"])
    tr = e["transition"]
    e["transition"] = ({"type": tr["type"], "duration": min(3.0, max(0.1, float(tr.get("duration") or 0.5)))}
                       if isinstance(tr, dict) and tr.get("type") in TRANSITIONS else None)
    return e


def edit_spec(raw: dict | None) -> dict:
    """Varsayılandan farklı ayarlar (film özetine yalnızca bunlar girer)."""
    e = shot_edit(raw)
    return {k: v for k, v in sorted(e.items()) if v != SHOT_DEFAULTS[k]}


def atempo(speed: float) -> str:
    """Ses hızı: atempo 0.5–2 aralığında zincirlenir (perde korunur)."""
    parts, s = [], speed
    while s > 2.0:
        parts.append("atempo=2.0")
        s /= 2.0
    while s < 0.5:
        parts.append("atempo=0.5")
        s /= 0.5
    parts.append(f"atempo={s:.6f}")
    return ",".join(parts)


def shot_window(edit: dict, source_s: float) -> tuple[float, float, float]:
    """(kaynaktan başlangıç, kaynaktan alınan süre, filmdeki süre): kırpma kaynağın içinde kalır, en az MIN_SHOT_S."""
    t_in = min(edit["trim_in"], max(0.0, source_s - MIN_SHOT_S))
    keep = max(MIN_SHOT_S, source_s - t_in - edit["trim_out"])
    return t_in, keep, keep / edit["speed"]


def film_offset(clip: dict, at_s: float) -> float:
    """Çekimin kendi klibindeki bir an (ör. repliğin başı), çekimin filmdeki başlangıcından kaç saniye sonra: kırpma düşülür,
    hız uygulanır. clip: kesme listesindeki çekim (kurgu ayarı yoksa an değişmez)."""
    return (at_s - float(clip.get("source_in_s") or 0)) / float(clip.get("speed") or 1)


def transition_of(edit: dict, prev_s: float, cur_s: float) -> tuple[str, float] | None:
    """Giriş geçişi: (xfade adı, süre); süre iki çekimin kısasının %45'ini aşamaz (geçiş klibi yutmasın)."""
    tr = edit.get("transition")
    if not tr:
        return None
    d = min(tr["duration"], 0.45 * min(prev_s, cur_s))
    return (TRANSITIONS[tr["type"]], round(d, 3)) if d >= 0.04 else None


# ---------- izler ----------

def track_lane(kind: str, params: dict | None) -> str:
    """Ses kanalının izi: elle açılan iz (A4 …) ya da türün izi (A1 anlatım, A2 müzik, A3 efekt/ortam)."""
    lane = int((params or {}).get("lane") or 0)
    if lane >= 4:
        return f"A{lane}"
    return {"dialogue": "A1", "music": "A2"}.get(kind, "A3")


def lanes_off(settings: dict | None) -> set[str]:
    """Filme girmeyen izler: gizlenen görüntü izleri ve susturulan ses izleri (proje ayarı timeline_lanes)."""
    cfg = (settings or {}).get("timeline_lanes") or {}
    return set(cfg.get("hidden") or []) | set(cfg.get("muted") or [])


# ---------- üst iz klipleri (görsel/video ve metin) ----------

MEDIA_DEFAULTS = {"opacity": 1.0, "scale": 1.0, "x": 0.5, "y": 0.5, "rotation": 0.0, "fade_in_s": 0.0,
                  "fade_out_s": 0.0, "fit": "contain", "in_s": 0.0}
TEXT_DEFAULTS = {"text": "Metin", "size": 7.0, "color": "#ffffff", "bold": True, "align": "center", "box": False,
                 "box_color": "#000000", "box_opacity": 0.55, "outline": 0.0, "shadow": True, "opacity": 1.0,
                 "x": 0.5, "y": 0.82, "fade_in_s": 0.0, "fade_out_s": 0.0}
INFO_KEYS = {"filename", "media", "kind", "source_s"}     # klibin kimliği; özete props olarak girmez
_FONT_DIR = os.environ.get("HG_FONT_DIR", "/usr/share/fonts/truetype/dejavu")   # Mac uygulaması kendi kopyasını verir
FONTS = {True: f"{_FONT_DIR}/DejaVuSans-Bold.ttf", False: f"{_FONT_DIR}/DejaVuSans.ttf"}


def is_text(params: dict | None) -> bool:
    return (params or {}).get("kind") == "text"


def overlay_props(params: dict | None) -> dict:
    defaults = TEXT_DEFAULTS if is_text(params) else MEDIA_DEFAULTS
    return {**defaults, **{k: v for k, v in (params or {}).items() if k in defaults}}


def props_spec(params: dict | None) -> dict:
    """Varsayılandan farklı özellikler (film özetine yalnızca bunlar girer; metnin yazısı her zaman)."""
    defaults = TEXT_DEFAULTS if is_text(params) else MEDIA_DEFAULTS
    props = overlay_props(params)
    out = {k: v for k, v in sorted(props.items()) if v != defaults[k]}
    if is_text(params):
        out["text"] = props["text"]
    return out


def _hex(color: str) -> str:
    c = (color or "#ffffff").lstrip("#")
    return "0x" + (c if len(c) == 6 and all(ch in "0123456789abcdefABCDEF" for ch in c) else "ffffff")


def alpha_expr(at: float, length: float, fade_in: float, fade_out: float, opacity: float) -> str:
    """drawtext alpha: opaklık × giriş/çıkış solması (zaman filmin zamanıdır)."""
    terms = []
    if fade_in > 0:
        terms.append(f"(t-{at:.3f})/{fade_in:.3f}")
    if fade_out > 0:
        terms.append(f"({at + length:.3f}-t)/{fade_out:.3f}")
    ramp = "1"
    for term in terms:
        ramp = f"min({ramp},{term})"
    return f"{opacity:.3f}*clip({ramp},0,1)" if terms else f"{opacity:.3f}"


def media_chain(i: int, p: dict, width: int, height: int, fps) -> str:
    """i. girdiden (görsel ya da video) bindirilecek katman [o{i}]: kaynak penceresi, sığdırma/doldurma, ölçek,
    döndürme, opaklık ve solma; zamanı filmin zamanına kaydırılır."""
    props = overlay_props(p.get("params"))
    length = p["length"]
    bw, bh = max(2, round(width * props["scale"])), max(2, round(height * props["scale"]))
    chain = [f"trim=start={props['in_s']:.3f}:duration={length:.3f}", "setpts=PTS-STARTPTS", f"fps={fps}"]
    if props["fit"] == "cover":
        chain += [f"scale=w={bw}:h={bh}:force_original_aspect_ratio=increase", f"crop={bw}:{bh}"]
    else:
        chain.append(f"scale=w={bw}:h={bh}:force_original_aspect_ratio=decrease")
    chain += ["setsar=1", "format=rgba"]
    if props["rotation"]:
        rad = math.radians(props["rotation"])
        chain.append(f"rotate={rad:.5f}:c=none:ow='rotw({rad:.5f})':oh='roth({rad:.5f})'")
    if props["opacity"] < 1:
        chain.append(f"colorchannelmixer=aa={max(0.0, props['opacity']):.3f}")
    if props["fade_in_s"] > 0:
        chain.append(f"fade=t=in:st=0:d={min(props['fade_in_s'], length):.3f}:alpha=1")
    if props["fade_out_s"] > 0:
        d = min(props["fade_out_s"], length)
        chain.append(f"fade=t=out:st={max(0.0, length - d):.3f}:d={d:.3f}:alpha=1")
    chain.append(f"setpts=PTS-STARTPTS+{p['at']:.3f}/TB")
    return f"[{i}:v]" + ",".join(chain) + f"[o{i}]"


def overlay_args(p: dict) -> str:
    props = overlay_props(p.get("params"))
    at, end = p["at"], p["at"] + p["length"]
    return (f"overlay=x='main_w*{props['x']:.4f}-overlay_w/2':y='main_h*{props['y']:.4f}-overlay_h/2'"
            f":enable='between(t,{at:.3f},{end:.3f})':eof_action=pass:format=auto")


def text_filter(p: dict, textfile: str, height: int) -> str:
    """Metin klibi: drawtext (DejaVu Sans; çok satırlı metin hizalı), opaklık ve solma alpha ifadesiyle."""
    props = overlay_props(p.get("params"))
    size = max(8, round(height * float(props["size"]) / 100))
    at, length = p["at"], p["length"]
    align = {"left": "L", "right": "R"}.get(props["align"], "C")
    x = {"L": f"w*{props['x']:.4f}", "R": f"w*{props['x']:.4f}-text_w"}.get(align, f"w*{props['x']:.4f}-text_w/2")
    args = [f"fontfile={FONTS[bool(props['bold'])]}", f"textfile={textfile}", "expansion=none",
            f"fontsize={size}", f"fontcolor={_hex(props['color'])}", f"text_align={align}",
            f"line_spacing={round(size * 0.18)}", f"x='{x}'", f"y='h*{props['y']:.4f}-text_h/2'",
            f"alpha='{alpha_expr(at, length, props['fade_in_s'], props['fade_out_s'], props['opacity'])}'",
            f"enable='between(t,{at:.3f},{at + length:.3f})'"]
    if props["box"]:
        args += ["box=1", f"boxcolor={_hex(props['box_color'])}@{props['box_opacity']:.2f}",
                 f"boxborderw={round(size * 0.35)}"]
    if props["outline"]:
        args += [f"borderw={max(1, round(size * float(props['outline'])))}", "bordercolor=0x000000"]
    if props["shadow"]:
        args += [f"shadowx={max(1, round(size / 18))}", f"shadowy={max(1, round(size / 18))}",
                 "shadowcolor=0x000000@0.6"]
    return "drawtext=" + ":".join(args)
