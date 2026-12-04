"""Prompt bestecisi: sağlayıcılara giden prompt'un tek kaynağı.

compose_prompt(shot, assets, bible) deterministiktir ve her zaman aynı sırayı izler:
  1. ışık öneki (ve palet)          stil kılavuzundan, her çekimde aynı ifade
  2. hareket tarzı                   stil kılavuzundan
  3. çekim tarifi ve kamera          sahnenin kendi istemi
  4. varlıklar                       her biri kendi render stili kuralıyla (kılavuzun tür kuralı ya da varlığın istisnası)
  5. "yalnızca listelenen karakterler" kısıtı
  6. negatifler                      kılavuz + çekim + kadro negatifi + durum sözcüklerinin zıtları ("eyes dark" ->
                                     glowing eyes) + karakter değişmezlerinin zıtları ("exactly one antenna" -> second
                                     antenna, extra antenna)
Senaryodaki ve yönetmen notundaki durum sözcükleri (dark, switched off, broken, closed…) istemin EN SONUNA, referans ve
değişmezlerden sonra açık öncelikle yazılır: "Exception for this shot, overriding the reference images and the invariants:
the eyes are dark — unlit, no glow." Yönetmen notu ("Değişiklik iste") "Director note: …" olarak eklenir.
Stil çekim bazında elle yazılmaz: ışık ve hareket dili yalnızca kılavuzdan gelir.

Ücretli modda Türkçe metinler (çekim tarifi, mekân ve nesne adları ve tarifleri, Türkçe yazılmış kılavuz alanları)
Claude ile İngilizceye çevrilir (hermes/translate.py); karakter adları korunur. Ücretsiz modda metin olduğu gibidir.
"""
import re
from dataclasses import dataclass

from app.core import states as st
from app.hermes import lint, translate
from app.style.bible import effective_style

STYLE_TEXT = {
    "clean_3d": "clean 3D render, smooth stable surfaces, crisp edges, consistent geometry in motion",
    "painterly": "painterly watercolor look, visible brush texture, soft washes",
    "stylized_2d": "stylized 2D animation, flat shading, clean line art",
}
TYPE_LABEL = {"location": "Location", "character": "Character", "prop": "Prop"}
TYPE_ORDER = ("location", "character", "prop")
SHOT_TEXT = {"extreme_wide": "extreme wide shot", "wide": "wide shot", "pov": "point-of-view shot", "medium": "medium shot",
             "over_shoulder": "over-the-shoulder shot", "close_up": "close-up", "extreme_close_up": "extreme close-up"}
MOVE_TEXT = {"static": "static camera", "dolly_in": "slow dolly in", "dolly_out": "slow dolly out", "pan": "pan",
             "tilt": "tilt", "crane": "crane move", "orbit": "orbiting camera", "tracking": "tracking shot",
             "handheld": "handheld camera"}
ANGLE_TEXT = {"low": "low angle", "eye": "eye-level", "high": "high angle"}


@dataclass(frozen=True)
class Composed:
    prompt: str
    negative: str
    prefix: str          # 1 + 2: aynı stil sürümündeki her çekimde birebir aynı
    states: tuple = ()   # karenin durumları [(isim, durum)]: durum referansı ve durum kapısı (core/states.py)
    events: tuple = ()   # çekimdeki durum değişimleri [(isim, "on" | "off")]: "eyes flicker and light up"
    exception: str = ""  # durum istisnası cümlesi (kırp + iyileştir ve açı karesinin istemleri de taşır)


def sentence(text: str | None) -> str:
    text = " ".join((text or "").split()).rstrip(" ,;")
    if not text:
        return ""
    return text if text[-1] in ".!?…" else text + "."


def style_text(style: str) -> str:
    return STYLE_TEXT.get(style, style)


MOTION_TEXT = {   # video isteminde kamera hareketi açıkça (Kıvılcım SH01: "pan" yalnızca kamera listesinde kaldı, videoda yoktu)
    "pan": "the camera slowly pans horizontally across the scene from left to right",
    "tilt": "the camera slowly tilts upward", "dolly_in": "the camera slowly pushes in toward the subject",
    "dolly_out": "the camera slowly pulls back from the subject", "crane": "the camera rises smoothly on a crane",
    "orbit": "the camera slowly orbits around the subject", "tracking": "the camera tracks alongside the movement",
    "handheld": "a slightly shaky handheld camera follows the action",
}


def side_text(side) -> str:
    side = int(side or 0)
    return f"{abs(side)}° to the {'right' if side > 0 else 'left'} of the scene's main axis" if abs(side) >= 10 else ""


def camera_text(camera: dict | None) -> str:
    camera = camera or {}
    parts = [SHOT_TEXT.get(camera.get("shot")), MOVE_TEXT.get(camera.get("movement")), ANGLE_TEXT.get(camera.get("angle")),
             side_text(camera.get("side"))]
    if camera.get("lens_mm"):
        parts.append(f"{camera['lens_mm']} mm lens")
    parts = [p for p in parts if p]
    text = sentence("Camera: " + ", ".join(parts)) if parts else ""
    motion = MOTION_TEXT.get(camera.get("movement"))
    return " ".join(x for x in (text, sentence(f"Camera movement: {motion}") if motion else "") if x)


def style_prefix(bible) -> str:
    if bible is None:
        return ""
    lighting = sentence(translate.to_english(bible.lighting_prefix or ""))
    if bible.palette:
        lighting = " ".join(x for x in (lighting, sentence("Palette: " + ", ".join(bible.palette))) if x)
    return " ".join(x for x in (lighting, sentence(translate.to_english(bible.motion_style or ""))) if x)


def asset_text(asset, bible, names=(), lang: str | None = None, state: tuple = (None, ())) -> str:
    """state: (durum anahtarı, durum parçaları) — bu karakter durumdaysa tarif ve değişmezler durumla yazılır
    (core/states.state_text: "off" iken ışık sözcükleri çıkar, "round glass eyes (dark and unlit)")."""
    from app.core.states import state_text
    name = asset.name if asset.type == "character" else translate.to_english_name(asset.name, lang)
    what = f"{TYPE_LABEL[asset.type]} {name}"
    description = state_text(translate.to_english(" ".join((asset.description or "").split()), names, lang).rstrip("."),
                             *state)
    body = ", ".join(x for x in (description, style_text(effective_style(asset, bible))) if x)
    return " ".join(x for x in (sentence(f"{what}: {body}"), invariant_text(asset, names, lang, state),
                                scale_text(asset, names, lang)) if x)


def scale_text(asset, names=(), lang: str | None = None) -> str:
    """Gerçek boyut (varlık sayfasında; ör. Pip: "tiny, palm-sized; much smaller than a hen"): referans görseli yakın
    plan olsa da karede bu boyutta çizilir (Pip SH03: avuç büyüklüğündeki civciv baldır boyunda çizilmişti)."""
    scale = " ".join(str(getattr(asset, "scale", None) or "").split())
    if not scale:
        return ""
    return sentence(f"{asset.name}'s real size: {translate.to_english(scale, names, lang).rstrip('.')}; draw {asset.name} "
                    "at this size relative to the other characters and the setting, not at the size in its reference image")


def invariant_text(asset, names=(), lang: str | None = None, state: tuple = (None, ())) -> str:
    """Tasarım değişmezleri (varlık sayfasında; ör. Bolt: "exactly one bent antenna with a small bulb"): her kare ve
    video istemine eklenir; model ayrıntıyı (anten sayısı) unutmasın. Karakter durumdaysa durumla yazılır."""
    from app.core.states import state_text
    items = [state_text(translate.to_english(" ".join(str(x).split()), names, lang).rstrip("."), *state)
             for x in (getattr(asset, "invariants", None) or []) if str(x).strip()]
    return sentence(f"{asset.name} must always have: {'; '.join(items)}") if items else ""


QUANTITY = re.compile(r"^(?:exactly\s+)?(?:one|a\s+single|single|a|an)\s+", re.IGNORECASE)
SPLIT = re.compile(r"\s+(?:with|in|over|under|on|and)\s+|,\s*", re.IGNORECASE)
ARTICLE = re.compile(r"^(?:a|an|the|one|two|its|his|her|their)\s+", re.IGNORECASE)


def _head(phrase: str) -> str:
    """İsim öbeğinin baş ismi (son kelime): "small bulb" -> "bulb", "white t-shirt" -> "t-shirt"."""
    words = [w for w in re.split(r"\s+", ARTICLE.sub("", phrase.strip(" .;:"))) if w]
    return words[-1].lower() if words else ""


def invariant_negatives(invariants) -> list[str]:
    """Değişmezlerden otomatik zıtlar (negatif istem): tasarım zincir boyunca kaymasın.
    "exactly one bent antenna with a small bulb" -> second antenna, extra antenna, missing antenna, extra bulb, missing bulb;
    "round yellow glasses (always worn)" -> missing glasses; tekil isim için "extra X, missing X", çoğul için "missing X"."""
    out: list[str] = []
    for item in invariants or ():
        text = re.sub(r"\([^)]*\)", " ", str(item)).strip()
        if not text:
            continue
        single = bool(QUANTITY.match(text))
        for i, part in enumerate(p for p in SPLIT.split(QUANTITY.sub("", text)) if p.strip()):
            noun = _head(part)
            if len(noun) < 3:
                continue
            plural = noun.endswith("s") and not noun.endswith("ss")
            if single and i == 0:
                out += [f"second {noun}", f"extra {noun}", f"two {noun}s", f"missing {noun}"]
            elif single:                          # "with a small bulb": tek parça (Kıvılcım SH03: antende iki ampul)
                out += [f"two {noun}s", f"double {noun}", f"second {noun}", f"extra {noun}", f"missing {noun}"]
            elif plural:
                out += [f"missing {noun}"]
            else:
                out += [f"extra {noun}", f"missing {noun}"]
    return list(dict.fromkeys(out))


# Senaryodaki durum sözcükleri (ör. SH03 "eyes dark"): olumlu isteme açıkça, zıtları negatife
STATES = {
    "dark": ("glowing", "lit", "bright"), "unlit": ("glowing", "lit"), "off": ("glowing", "lit", "switched on"),
    "switched off": ("glowing", "lit", "switched on"), "turned off": ("glowing", "lit", "switched on"),
    "powered off": ("glowing", "lit", "switched on"),
    "dim": ("bright", "glowing"), "lifeless": ("glowing", "animated"), "broken": ("intact", "repaired"),
    "closed": ("open",), "shut": ("open",), "open": ("closed", "shut"), "empty": ("full",), "lit": ("dark", "unlit"),
    "glowing": ("dark", "unlit"), "cracked": ("intact",), "wet": ("dry",),
}
UNLIT = {"dark", "unlit", "off", "switched off", "turned off", "powered off", "lifeless"}
# Durumun açık tarifi ("Exception for this shot: the eyes are dark — unlit, no glow")
# "off" durumunda istemde ışık sözcüğü geçmez (Kıvılcım: "glow" kelimesi bile yanık gözü çağırıyordu)
STATE_TEXT = {"dark": "dark and unlit, emitting no light", "unlit": "unlit, emitting no light",
              "off": "switched off — dark, emitting no light", "switched off": "switched off — dark, emitting no light",
              "turned off": "switched off — dark, emitting no light", "powered off": "switched off — dark, emitting no light",
              "lifeless": "lifeless and inactive, emitting no light", "lit": "lit and glowing", "glowing": "lit and glowing"}
STATE_WORDS = "|".join(re.escape(w).replace(r"\ ", r"\s+") for w in sorted(STATES, key=len, reverse=True))
# "with its eyes dark", "the lamp is off", "Bolt is still switched off", "eyes dark and unlit": isim + (is/are/...) +
# durum (+ "and" + durum); "a broken lamp": durum + isim ("half-open door" durum değildir)
STATE_AFTER = re.compile(rf"\b(?P<with>with\s+)?(?:(?:its|his|her|their|the|a|an)\s+)?(?P<noun>[a-z-]{{3,}})\s+"
                         rf"(?P<verb>(?:(?:is|are|stay|stays|remain|remains|still|now|all|completely)\s+)*)"
                         rf"(?P<one>{STATE_WORDS})(?:\s+and\s+(?P<two>{STATE_WORDS}))?\b", re.IGNORECASE)
STATE_BEFORE = re.compile(rf"(?<![\w-])({STATE_WORDS})\s+([a-z-]{{3,}})\b", re.IGNORECASE)
# Yalın "off" çoğu zaman edattır ("shakes the water off itself", "jumps off the rock"): yalnızca fiille ("the lamp is off"),
# "with ... off" kalıbında ya da açılıp kapanan bir şeyde ("lamp off") ve ardından nesne gelmiyorsa durumdur
OFF_OBJECT = re.compile(r"\s+(?:the|a|an|its|his|her|their|of|to|from|into|onto|it|him|them|\w+sel(?:f|ves))\b", re.IGNORECASE)
SWITCHABLE = {"eyes", "lamp", "lamps", "lantern", "lanterns", "screen", "screens", "headlights", "bulb", "bulbs", "torch",
              "monitor", "engine", "machine", "robot"}
STOP = {"with", "and", "the", "its", "his", "her", "while", "into", "from", "that", "this", "light", "shot", "but",
        # fiiller ("falls off", "sits lifeless", "jumps off"): isim değil
        "falls", "turns", "switches", "runs", "jumps", "gets", "comes", "goes", "takes", "puts", "steps", "walks", "sits",
        "stands", "looks", "flips", "pulls", "pushes", "drops", "knocks", "slides", "tips", "kicks", "rolls", "breaks",
        "cuts", "sets", "lays", "lies", "keeps", "stays", "remains", "was", "were", "has", "have", "had", "been", "being",
        "seems", "appears", "becomes", "fades", "dies", "shuts", "lights", "glows", "blinks", "flickers",
        # sıfatlar ("a small broken tooth", "an open wooden door"): durum onlara değil isme aittir
        "small", "little", "tiny", "big", "large", "huge", "old", "new", "long", "tall", "short", "wooden", "metal", "stone",
        "glass", "heavy", "thin", "thick"}


def _noun_ok(noun: str) -> bool:
    n = noun.lower()
    return not (n in STOP or n in STATES or n.endswith(("ed", "ing")) or n in ("is", "are"))


def state_list(text: str | None) -> list[tuple[str, str]]:
    """[(isim, durum)] İngilizce metinden: "Bolt is still switched off, eyes dark and unlit" ->
    [("bolt", "switched off"), ("eyes", "dark"), ("eyes", "unlit")]."""
    found = []
    for m in STATE_AFTER.finditer(text or ""):
        if m["one"].lower() == "off" and not m["two"] and (
                OFF_OBJECT.match(text, m.end()) or not (m["with"] or m["verb"] or m["noun"].lower() in SWITCHABLE)):
            continue
        found += [(m["noun"], s) for s in (m["one"], m["two"]) if s]
    found += [(m.group(2), m.group(1)) for m in STATE_BEFORE.finditer(text or "") if m.group(1).lower() != "off"]
    out = []
    for noun, state in found:
        state_l = " ".join(state.lower().split())
        if _noun_ok(noun) and state_l in STATES and (noun.lower(), state_l) not in out:
            out.append((noun.lower(), state_l))
    return out


def state_terms(text: str | None, glow_colors=()) -> tuple[list[str], list[str]]:
    """(olumlu, negatif): "with its eyes dark" -> (["eyes dark"], ["glowing eyes", "lit eyes", "bright eyes",
    "eyes glow"]). glow_colors: değişmezlerde geçen renkler ("blue" -> "blue glow")."""
    return state_terms_from(state_list(text), glow_colors)


def state_exception(text: str | None) -> str:
    """Durum, referans görseli ve değişmezlerden SONRA ve açık öncelikle (Kıvılcım SH03/SH04: referansta yanık gözler ve
    "blue glass eyes" değişmezi "eyes dark" durumunu eziyordu)."""
    return state_exception_from(state_list(text), text or "")


def state_terms_from(states, glow_colors=()) -> tuple[list[str], list[str]]:
    """state_terms'in durum listesinden çalışan hâli (kare durumu metinden değil olaydan da gelebilir)."""
    pos, neg = [], []
    for noun, state in states:
        pos.append(f"{noun} {state}")
        neg += [f"{opposite} {noun}" for opposite in STATES.get(state, ())]
        if state in UNLIT:
            neg += [f"{noun} glow", *(f"{c} glow" for c in glow_colors)]
    return pos, list(dict.fromkeys(neg))


def state_exception_from(states, text: str = "", before: bool = False) -> str:
    """Durum istisnası, durum listesinden. before: başlangıç karesi olaydan önce (SH05 "eyes flicker and light up": ilk
    karede gözler henüz karanlık)."""
    parts = []
    for noun, state in states:
        verb = "are" if noun.endswith("s") and not noun.endswith("ss") else "is"
        subject = noun.capitalize() if verb == "is" and noun not in ("eyes",) and text.find(noun.capitalize()) >= 0 \
            else f"the {noun}"
        parts.append(f"{subject} {verb} {'still ' if before else ''}{STATE_TEXT.get(state, state)}")
    parts = list(dict.fromkeys(parts))
    if not parts:
        return ""
    head = ("Exception for this shot's first frame, before the action happens, overriding the reference images and the "
            "invariants: ") if before else "Exception for this shot, overriding the reference images and the invariants: "
    return sentence(head + "; ".join(parts))


COLORS = ("blue", "red", "green", "yellow", "orange", "purple", "pink", "white", "amber", "cyan", "golden")


def glow_colors(invariants) -> list[str]:
    """Işık yayan değişmezlerdeki renkler: "round glass eyes (glow blue only when switched on)" -> ["blue"]. Işıktan söz
    etmeyen değişmezin rengi ("red button on its back") sayılmaz."""
    text = " ".join(str(x).lower() for x in invariants or () if re.search(r"\b(glow\w*|lit|light\w*|shin\w*)\b",
                                                                          str(x).lower()))
    return [c for c in COLORS if re.search(rf"\b{c}\b", text)]


def _join_negative(*parts: str) -> str:
    seen, out = set(), []
    for part in parts:
        for item in (part or "").split(","):
            item = item.strip()
            if item and item.lower() not in seen:
                seen.add(item.lower())
                out.append(item)
    return ", ".join(out)


def compose_prompt(shot: dict, assets, bible) -> Composed:
    """shot: {"prompt", "negative"?, "camera"?, "characters": [ad], "lang"?}; assets: çekimdeki varlıklar; bible: etkin
    kılavuz ya da None. lang: çekim tarifinin dili ("tr" / "en"); çeviri bunu esas alır."""
    prefix = style_prefix(bible)
    lang = shot.get("lang")
    cast = list(shot.get("characters") or [])
    names = cast + [a.name for a in assets if a.type == "character"]
    ordered = sorted(assets, key=lambda a: (TYPE_ORDER.index(a.type), a.name))
    described = translate.shot_to_english(shot.get("prompt") or "", shot.get("description"), names, lang)
    note = translate.to_english(" ".join((shot.get("note") or "").split()), names, lang)
    english = lang == "en" or described != (shot.get("prompt") or "") or not translate.looks_turkish(described)
    invariants = [i for a in ordered if a.type == "character" for i in (getattr(a, "invariants", None) or [])]
    state_source = " ".join(x for x in (described, note) if x) if english else ""
    # Karenin durumu (core/states.frame_states): başlangıç karesi olaydan önceki, son kare olaydan sonraki durum
    evs = st.events(described) if english else []
    frame = shot.get("frame")
    found = state_list(state_source) if english else []
    states = st.frame_states(found, evs, frame)
    key = st.state_key(states)
    nonhuman = list(shot.get("nonhuman") or [])
    nouns = {n for n, _ in states}
    targets = [a.name for a in ordered if a.type == "character" and (a.name.lower() in nouns or a.name in nonhuman)]
    parts = [n for n in nouns if n not in {x.lower() for x in targets}] or [st.BODY_DEFAULT]
    _, opposite = state_terms_from(states, glow_colors(invariants))
    if key == "off" and any(n in ("eyes", st.BODY_DEFAULT) for n in parts):      # tek gözün yanması (Kıvılcım)
        opposite += ["one glowing eye", "mismatched eyes", "glowing eye"]
    before = frame == "start" and bool(evs) and not found
    exception = state_exception_from(states, (state_source + " " + " ".join(targets)), before=before)
    # Sıra: tarif, kamera, varlıklar (referans ve değişmezler), kadro kısıtı, yönetmen notu, durum istisnası (en son,
    # açık öncelikle: değişmezi ve referansı ezer)
    # karakter girişi (entry_mode walk_in): ilk karede henüz görünmez, videoda sağdan girer
    entering = list(shot.get("entering") or [])
    verb = "is" if len(entering) == 1 else "are"
    entry = ""
    if entering and frame == "start":
        entry = sentence(f"{' and '.join(entering)} {verb} not yet in view in this first frame; they walk in from the "
                         "right later in the shot")
    elif entering and frame is None:
        entry = sentence(f"{' and '.join(entering)} {'walks' if len(entering) == 1 else 'walk'} into the frame from the "
                         "right")
    # ilk kare olaydan önceki an: tarif "hemen öncesi" olarak verilir (SH05: gözler henüz yanmadı)
    body = [prefix, sentence(("The moment just before this happens: " if before else "") + described), entry,
            camera_text(shot.get("camera")),
            *(asset_text(a, bible, names, lang, (key, parts) if a.name in targets else (None, ())) for a in ordered),
            lint.cast_constraint(cast), sentence("Director note: " + note) if note else "", exception]
    designs = [x for a in ordered if a.type == "character"
               for x in invariant_negatives(translate.to_english(" ".join(str(i).split()), names, lang)
                                            for i in (getattr(a, "invariants", None) or []))]
    negative = _join_negative(translate.to_english(bible.negative or "") if bible else "",
                              translate.to_english(shot.get("negative", "") or "", names, lang), lint.CAST_NEGATIVE,
                              ", ".join(opposite), ", ".join(designs))
    return Composed(prompt=" ".join(x for x in body if x), negative=negative, prefix=prefix, states=tuple(states),
                    events=tuple(evs), exception=exception)
