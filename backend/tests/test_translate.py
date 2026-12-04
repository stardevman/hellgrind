"""Prompt çevirisi: Türkçe metinler görüntü modellerine Claude'un İngilizcesiyle gider, adlar korunur, çeviriler saklanır.

Claude her testte sahtedir: hiçbir test ağa çıkmaz."""
import json
import sys
from types import SimpleNamespace as N

import pytest
from sqlalchemy import select

from app.budget import consent, history, killswitch
from app.config import settings
from app.db import session_scope
from app.engine.providers import TransientError
from app.hermes import translate
from app.hermes.ingest import ingest
from app.live import PaidCallBlocked, translate_llm
from app.models import Scene, Translation
from app.style.composer import compose_prompt

SCRIPT = "DIŞ. ORMAN - GECE\n\nSincap sağa doğru yürür. [KARAKTER: Sincap] [NESNE: Bohça]\n\nSincap durur ve yukarı bakar.\n"


@pytest.fixture
def paid(monkeypatch):
    monkeypatch.setattr(settings, "dry_run", False)
    monkeypatch.setattr(settings, "anthropic_api_key", "sk-ant-test-key")
    monkeypatch.setattr(translate, "enabled", lambda: True)


@pytest.fixture
def table(monkeypatch):
    """Saklanan çeviriler bellekte: veritabanı gerektirmeyen testler."""
    rows: dict[str, tuple[str, frozenset]] = {}
    monkeypatch.setattr(translate, "_rows", lambda hashes: {h: rows[h] for h in hashes if h in rows})
    monkeypatch.setattr(translate, "enabled", lambda: True)
    return lambda **kw: rows.update({translate.text_hash(k): (v, frozenset()) for k, v in kw["texts"].items()})


@pytest.fixture
def claude(pg, paid, monkeypatch):
    """Sahte Claude: her çağrının metinlerini kaydeder, "EN(...)" döner (tabloda varsa tablodakini)."""
    fake = N(calls=[], names=[], table={}, error=None)

    def ask(project_id, texts, names):
        if fake.error:
            raise fake.error
        fake.calls.append(list(texts))
        fake.names.append(list(names))
        return {"texts": [fake.table.get(t, f"EN({t})") for t in texts], "model": "claude-test", "usd": 0.01}
    monkeypatch.setattr(translate_llm, "ask", ask)
    translate._memory.clear()
    yield fake
    translate._memory.clear()
    with session_scope() as s:
        for row in s.scalars(select(Translation).where(Translation.model == "claude-test")):
            s.delete(row)


# ---------- dil sezgisi ----------

@pytest.mark.parametrize("text,turkish", [
    ("Kerem çatının kenarında durup sakin şehre bakıyor.", True),
    ("Köprü sarsılır.", True),
    ("Kerem stands on a rooftop at sunset, looking over a calm city.", False),
    ("Ayşe looks at the sky.", False),                       # Türkçe ad, İngilizce cümle
    ("Camera: wide shot, pan, eye-level, 24 mm lens.", False),
])
def test_turkish_sentences_are_told_apart_from_english_ones(text, turkish):
    assert translate.looks_turkish(text) is turkish


def test_one_turkish_sentence_is_enough_and_the_script_language_decides_short_ones():
    assert translate.needs_translation("Taksi gelir.", "tr") and not translate.needs_translation("Taksi gelir.", None)
    assert translate.needs_translation("The city sleeps in the fog. Köprü sarsılır.", "en")
    assert not translate.needs_translation("Kerem looks at the city.", "tr")
    assert not translate.needs_translation("— 24 —", "tr")
    # İngilizce yazılmış paragraf, Türkçe başlıklı senaryoda da çevrilmez (ör. "DIŞ. KİTAP - GÜN" altında İngilizce tarif)
    assert not translate.needs_translation("Ponpon sits alone in the middle of the page. Camera completely still.", "tr")
    assert translate.needs_translation("Ponpon sits alone in the middle of the page. Kamera hiç kıpırdamaz, ışık söner.", "tr")


# ---------- besteci ----------

def test_the_composer_sends_the_stored_translation_the_panel_shows(table):
    table(texts={"DÖKÜMHANE - GECE.": "Foundry - night.", "Gül yavaşça içeri girer.": "Gül walks in slowly.",
                 "Kızıl saçlı genç bir kadın": "A young woman with red hair", "Terk Edilmiş Dökümhane": "Abandoned Foundry"})
    loc = N(type="location", name="Terk Edilmiş Dökümhane", description=None, render_style="painterly")
    ch = N(type="character", name="Gül", description="Kızıl saçlı genç bir kadın", render_style="clean_3d")
    out = compose_prompt({"prompt": "DÖKÜMHANE - GECE. Gül yavaşça içeri girer.", "description": "Gül yavaşça içeri girer.",
                          "characters": ["Gül"], "lang": "tr", "camera": {"shot": "wide"}}, [loc, ch], None).prompt
    assert out.startswith("Foundry - night. Gül walks in slowly. Camera: wide shot.")
    assert "Location Abandoned Foundry:" in out and "Character Gül: A young woman with red hair" in out


def test_free_mode_and_english_scripts_are_untouched(monkeypatch):
    monkeypatch.setattr(translate, "_rows", lambda hashes: pytest.fail("ücretsiz modda tabloya bakıldı"))
    monkeypatch.setattr(translate, "enabled", lambda: not settings.dry_run)
    assert translate.to_english("Köprü sarsılır.", lang="tr") == "Köprü sarsılır."
    monkeypatch.setattr(translate, "enabled", lambda: True)
    shot = {"prompt": "ROOFTOP - SUNSET. Kerem stands on a rooftop at sunset.", "characters": ["Kerem"], "lang": "en"}
    assert compose_prompt(shot, [], None).prompt.startswith("ROOFTOP - SUNSET. Kerem stands on a rooftop at sunset.")


# ---------- çağrı ne zaman yapılır ----------

def test_a_view_never_calls_claude_but_a_task_translates_the_whole_project_once(mk_project, claude):
    pid = mk_project()
    ingest(pid, SCRIPT)
    assert translate.to_english("Sincap sağa doğru yürür.", ["Sincap"], "tr") == "Sincap sağa doğru yürür."
    assert claude.calls == []
    with translate.billing(pid):
        assert translate.to_english("Sincap sağa doğru yürür.", ["Sincap"], "tr") == "EN(Sincap sağa doğru yürür.)"
        translate.to_english("Sincap durur ve yukarı bakar.", ["Sincap"], "tr")
    assert len(claude.calls) == 1 and claude.names == [["Sincap"]]
    assert claude.calls[0][:3] == ["ORMAN - GECE.", "Sincap sağa doğru yürür.", "Sincap durur ve yukarı bakar."]
    assert {"Orman", "Bohça"} <= set(claude.calls[0])
    assert translate.to_english("Sincap durur ve yukarı bakar.", ["Sincap"], "tr").startswith("EN(")     # artık görünür
    with translate.billing(pid):
        translate.fill_project(pid)
    assert len(claude.calls) == 1                                                  # ikinci kez ödenmez


def test_every_prompt_text_of_the_project_is_covered_by_the_one_call(mk_project, claude):
    """Üretimin kurduğu istemdeki her Türkçe parça, proje çevirisinin kapsamındadır (ayrı ayrı çağrı yapılmaz)."""
    from app.core.state import load_assets, load_characters
    from app.engine.iteration import compose_for_scene
    pid = mk_project()
    ingest(pid, SCRIPT)
    with session_scope() as s, translate.billing(pid):
        for sc in s.scalars(select(Scene).where(Scene.project_id == pid)):
            sc.director_note = "Kuyruğu daha çok sallansın"
            s.commit()
            out = compose_for_scene(sc, load_characters(s, sc.id), load_assets(s, sc.id), None).prompt
            assert f"EN({sc.description})" in out and "EN(Kuyruğu daha çok sallansın)" in out
    assert len(claude.calls) == 1


def test_a_name_marked_later_is_translated_again(mk_project, claude):
    pid = mk_project()
    claude.table["Gül güler."] = "The rose laughs."
    with translate.billing(pid):
        assert translate.to_english("Gül güler.", [], "tr") == "The rose laughs."
        claude.table["Gül güler."] = "Gül laughs."
        assert translate.to_english("Gül güler.", ["Gül"], "tr") == "Gül laughs."
        claude.table["Gül güler."] = "The rose laughs."                           # Claude adı yine korumazsa döngü olmaz
        assert translate.to_english("Gül güler.", ["Gül"], "tr") == "Gül laughs."


def test_turkish_never_reaches_the_model_when_claude_is_unavailable(mk_project, claude, monkeypatch):
    pid = mk_project()
    monkeypatch.setattr(settings, "anthropic_api_key", "")
    with translate.billing(pid), pytest.raises(translate.TranslationUnavailable, match="ANTHROPIC_API_KEY"):
        translate.to_english("Köprü sarsılır.", lang="tr")
    with translate.billing(pid, strict=False):                                     # panel isteği düşmez
        assert translate.to_english("Köprü sarsılır.", lang="tr") == "Köprü sarsılır."
    with translate.billing(pid):
        assert translate.to_english("The bridge shakes.", lang="en") == "The bridge shakes."


def test_worker_tasks_carry_their_project_as_the_payer():
    from app.worker import celery_app
    pid = "0f0e0d0c-0b0a-4908-8706-050403020100"
    celery_app._translation_billing(args=(pid, "x"))
    assert translate._bill.get().project_id == pid and translate._bill.get().strict
    celery_app._translation_billing_end()
    assert translate._bill.get() is None
    celery_app._translation_billing(args=())
    assert translate._bill.get() is None


def test_every_stage_of_a_production_chain_pays_for_its_missing_translations():
    """Üretim zinciri projeyi adıyla gönderir (project_id=...): eskiden fatura açılmıyor, değişen metin modele Türkçe gidiyordu."""
    from app.core.rerender import Stage
    from app.worker import celery_app
    from app.worker.dispatch import build_chain
    pid, sid = "0f0e0d0c-0b0a-4908-8706-050403020100", "1f0e0d0c-0b0a-4908-8706-050403020100"
    steps = build_chain(pid, sid, Stage.STORYBOARD | Stage.VISUAL | Stage.LIPSYNC | Stage.GRADE | Stage.MUX).tasks
    assert len(steps) == 5
    for step in steps:
        celery_app._translation_billing(args=step.args, kwargs=step.kwargs)
        try:
            assert translate._bill.get() is not None and translate._bill.get().project_id == pid, step.task
        finally:
            celery_app._translation_billing_end()


# ---------- API ----------

def test_the_panel_looks_up_for_free_and_translates_on_request(api, api_project, claude):
    pid = api_project()
    body = {"texts": ["Sincap  sağa\ndoğru yürür.", "The squirrel walks to the right."], "names": ["Sincap"], "lang": "tr"}
    got = api.post("/api/translations/lookup", json=body).json()
    assert [x["state"] for x in got["items"]] == ["missing", "english"] and got["unavailable"] is None and claude.calls == []
    got = api.post(f"/api/projects/{pid}/translations", json=body).json()
    assert got["items"][0] == {"state": "done", "english": "EN(Sincap sağa doğru yürür.)"} and len(claude.calls) == 1
    assert api.post("/api/translations/lookup", json=body).json()["items"] == got["items"]


def test_free_mode_shows_stored_translations_but_makes_none(api, api_project, claude, monkeypatch):
    pid = api_project()
    body = {"texts": ["Köprü sarsılır."], "lang": "tr"}
    api.post(f"/api/projects/{pid}/translations", json=body)
    monkeypatch.setattr(settings, "dry_run", True)
    got = api.post("/api/translations/lookup", json=body).json()
    assert got["items"][0]["state"] == "done" and "ücretsiz modda" in got["unavailable"]
    r = api.post(f"/api/projects/{pid}/translations", json={"texts": ["Yeni bir cümle yazılır."], "lang": "tr"})
    assert r.status_code == 409 and len(claude.calls) == 1


# ---------- Claude çağrısı ----------

class FakeAnthropic:
    """anthropic paketinin yerine geçer: isteği kaydeder, hazır yanıtı döner."""
    class RateLimitError(Exception): ...
    class InternalServerError(Exception): ...
    class APIConnectionError(Exception): ...

    def __init__(self, texts, stop="end_turn", error=None):
        self.requests, self.texts, self.stop, self.error = [], texts, stop, error

    def Anthropic(self, **_):
        def create(**kw):
            self.requests.append(kw)
            if self.error:
                raise self.error
            return N(model="claude-opus-5-5", id="msg_1", stop_reason=self.stop, usage=N(input_tokens=1000, output_tokens=500),
                     content=[N(type="thinking"), N(type="text", text=json.dumps({"texts": self.texts}))])
        return N(beta=N(messages=N(create=create)))


def ledger(pid):
    from sqlalchemy import text
    with session_scope() as s:
        return [(k, float(a), p) for k, a, p in s.execute(text(
            "SELECT kind, amount_usd, provider FROM cost_ledger WHERE project_id = :p ORDER BY created_at"), {"p": pid})]


def test_the_call_is_budgeted_and_needs_no_consent(mk_project, paid, monkeypatch):
    fake = FakeAnthropic(["Sincap (the squirrel) walks."])
    monkeypatch.setitem(sys.modules, "anthropic", fake)
    pid = mk_project(limit=5)
    got = translate_llm.ask(pid, ["Sincap yürür."], ["Sincap"])
    assert got["texts"] == ["Sincap (the squirrel) walks."]
    req = fake.requests[0]
    assert req["model"] == "claude-opus-5-5" and req["output_config"]["format"]["type"] == "json_schema"
    assert json.loads(req["messages"][0]["content"]) == {"names": ["Sincap"], "texts": ["Sincap yürür."]}
    rows = ledger(pid)
    assert [r[0] for r in rows] == ["reserve", "commit"] and rows[1][1] == pytest.approx(0.004 + 0.01)
    assert consent.kind_of(translate_llm.LABEL) is None and consent.kind_of("anthropic") == "llm"
    assert history.describe(translate_llm.LABEL).operation == "translate"


def test_a_failed_or_incomplete_answer_is_never_used(mk_project, paid, monkeypatch):
    pid = mk_project(limit=5)
    monkeypatch.setitem(sys.modules, "anthropic", FakeAnthropic(["Tek"]))
    with pytest.raises(translate.TranslationUnavailable, match="2 metin yerine 1"):
        translate_llm.ask(pid, ["Bir.", "İki."], [])
    monkeypatch.setitem(sys.modules, "anthropic", FakeAnthropic(["x"], stop="max_tokens"))
    with pytest.raises(translate.TranslationUnavailable, match="max_tokens"):
        translate_llm.ask(pid, ["Bir."], [])
    monkeypatch.setitem(sys.modules, "anthropic", FakeAnthropic([], error=FakeAnthropic.RateLimitError("429")))
    with pytest.raises(TransientError):
        translate_llm.ask(pid, ["Bir."], [])
    assert ledger(pid)[-1][0] == "release"


def test_a_small_budget_is_not_frozen_by_a_translation(mk_project, paid, monkeypatch):
    fake = FakeAnthropic(["x"])
    monkeypatch.setitem(sys.modules, "anthropic", fake)
    pid = mk_project(limit=0.01)
    with pytest.raises(translate.TranslationUnavailable, match="Kalan bütçe"):
        translate_llm.ask(pid, ["Köprü sarsılır."], [])
    assert fake.requests == [] and not killswitch.is_frozen(pid)


def test_free_mode_blocks_the_call(mk_project):
    with pytest.raises(PaidCallBlocked):
        translate_llm.ask(mk_project(), ["Köprü sarsılır."], [])
