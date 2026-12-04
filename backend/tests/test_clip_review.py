"""Claude'un klip yorumu: hangi adaylara bakılır, Claude'a ne gider, yorum panele nasıl düşer, bütçe nasıl korunur.

Claude her testte sahtedir: hiçbir test ağa çıkmaz."""
import json
import subprocess
import sys
import uuid
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace as N

import pytest
from sqlalchemy import select, text

from app import storage
from app.budget import consent, history, killswitch
from app.config import settings
from app.db import session_scope
from app.live import PaidCallBlocked, review_llm
from app.models import Asset, Character, ClipReview, Revision, Scene, SceneCharacter, Variation
from app.quality import clip_review

GOOD = {"findings": [], "verdict": "good", "summary": "Klip güzel, sincap hep aynı.", "suggestion": ""}
BAD = {"findings": [{"at_s": 2.5, "severity": "major", "text": "Sincabın yüzü tilkiye dönüyor.",
                     "box": {"x0": 100, "y0": 60, "x1": 140, "y1": 90}}], "verdict": "bad",
       "summary": "Sincap başka bir hayvana dönüşüyor.", "suggestion": "Üret sekmesinde Durağan'ı seçin."}


def media(path, color="red", seconds=None):
    """Küçük bir görsel ya da video (ffmpeg)."""
    src = f"color=c={color}:s=320x180" + (f":r=8:d={seconds}" if seconds else "")
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", src, *([] if seconds else ["-frames:v", "1"]),
                    *(["-pix_fmt", "yuv420p"] if seconds else []), str(path)], check=True)
    return str(path)


# ---------- veritabanısız ----------

def test_free_mode_never_asks_claude(monkeypatch):
    monkeypatch.setattr(settings, "dry_run", True)
    monkeypatch.setattr(settings, "anthropic_api_key", "sk-test-not-used")
    monkeypatch.setattr(clip_review, "session_scope", lambda: pytest.fail("ücretsiz modda veritabanına bakıldı"))
    assert "Ücretsiz" in clip_review.unavailable()
    assert clip_review.queue(str(uuid.uuid4()), ["x"]) == 0 and clip_review.changed("x") == 0
    with clip_review.watch(str(uuid.uuid4())):
        pass
    sys.modules.pop("anthropic", None)
    with pytest.raises(PaidCallBlocked):
        review_llm.ask("p", "s", "v", "sys", [], 10, {}, "low")
    assert "anthropic" not in sys.modules


def test_one_frame_per_second_within_limits_and_the_price_follows_the_length():
    assert [clip_review.frame_count(d) for d in (0, 3, 9.4, 15, 30)] == [6, 6, 9, 15, 16]
    assert clip_review.image_tokens(1024, 576) == 37 * 21
    assert 0 < clip_review.estimate(5) < clip_review.estimate(15) < 0.15


def test_the_still_option_is_offered_only_to_a_clip_with_a_start_picture():
    job = clip_review.Job("r", "p", "s", "v", "k", "S001_SH01", "Sincap yürür.")
    for template in (clip_review.SYSTEM, clip_review.CLOSER):
        job.start_key = None
        assert "Durağan" not in clip_review.instructions(job, template)
        job.start_key = "keyframes/x.jpg"
        text_ = clip_review.instructions(job, template, clip_review.BOX.format(w=1024, h=576))
        assert "Durağan" in text_ and "{" not in text_ and "1024 x 576" in text_ and "Kling 4.0" in text_
        job.engine = "kling4"                                    # Kling klibine "Kling'i deneyin" denmez
        assert "Kling" not in clip_review.instructions(job, template)
        job.engine = None


def test_the_suspicious_area_is_enlarged_with_a_margin_and_stays_in_the_frame():
    x0, y0, x1, y1 = clip_review.zoom_area({"x0": 500, "y0": 290, "x1": 620, "y1": 430}, (1024, 576))
    assert x0 < 500 / 1024 and x1 > 620 / 1024 and y0 < 290 / 576 and y1 > 430 / 576
    assert (x1 - x0) * 1024 == pytest.approx((y1 - y0) * 576 * 4 / 3)
    corner = clip_review.zoom_area({"x0": 1000, "y0": 570, "x1": 1300, "y1": 900}, (1024, 576))      # kareden taşan kutu
    assert corner[2:] == pytest.approx((1.0, 1.0)) and min(corner) >= 0
    assert clip_review.zoom_area(None, (1024, 576))[1::2] == pytest.approx((0.0, 1.0))               # kutu yoksa karenin ortası


def test_the_answer_is_trimmed_and_an_unusable_one_is_refused():
    found = [{"at_s": t, "severity": "major", "text": f"Kusur {i} "} for i, t in enumerate((-1, 3.26, 99, 1, 2))]
    got = clip_review.parse({**BAD, "findings": [*found]}, 12.0)
    assert [(f["at_s"], f["text"]) for f in got["findings"]] == [(0.0, "Kusur 0"), (3.3, "Kusur 1"), (12.0, "Kusur 2")]
    assert clip_review.parse(GOOD, 5)["suggestion"] is None
    long = clip_review.parse({**GOOD, "summary": "sincap " * 60}, 5)["summary"]                          # dar sütunda kısa kalır
    assert len(long) <= 181 and long.endswith("sincap…")
    for broken in ({**GOOD, "verdict": "harika"}, {**GOOD, "summary": " "}):
        with pytest.raises(clip_review.ReviewSkipped):
            clip_review.parse(broken, 5)


def test_no_text_the_panel_shows_names_the_model():
    """Yönetmen kararı (2026-12-04): panelde model adı yazmaz. Yorum ve belge metinleri ile modele giden istemler hariç."""
    import ast
    import pathlib
    found = []
    for path in pathlib.Path(clip_review.__file__).parents[1].rglob("*.py"):
        tree = ast.parse(path.read_text(encoding="utf8"))
        docs = {id(n.body[0].value) for n in ast.walk(tree)
                if isinstance(n, (ast.Module, ast.FunctionDef, ast.ClassDef, ast.AsyncFunctionDef)) and n.body
                and isinstance(n.body[0], ast.Expr) and isinstance(n.body[0].value, ast.Constant)}
        found += [f"{path.name}:{n.lineno}" for n in ast.walk(tree) if isinstance(n, ast.Constant) and isinstance(n.value, str)
                  and "Claude" in n.value and id(n) not in docs]
    assert found == []


# ---------- üretimden yoruma ----------

@pytest.fixture
def paid_review(monkeypatch, tmp_path):
    """Yorum yapılabilir; görev kuyruğa verilmez, istekleri `sent`te birikir. `asked`: Claude'a giden (iş, sistem, içerik)."""
    from app.worker import tasks
    box = N(sent=[], asked=[], answer=dict(GOOD), second=None, error=None)
    monkeypatch.setattr(settings, "work_dir", str(tmp_path))
    monkeypatch.setattr(clip_review, "unavailable", lambda: None)
    monkeypatch.setattr(tasks.review_clips, "delay", lambda **kw: box.sent.append(kw))

    def ask(job, system, content, tokens, first):
        box.asked.append((job, system, content))
        if box.error:
            raise box.error
        return {"answer": dict(box.answer if first or box.second is None else box.second), "model": "claude-test", "usd": 0.04}
    monkeypatch.setattr(clip_review, "ASK", ask)

    def work():
        sent, box.sent = box.sent, []
        return [x for kw in sent for x in clip_review.run(**kw)]
    box.work = work
    return box


@pytest.fixture
def shot(mk_project, mk_scene, s3, tmp_path):
    """Kitap sayfasından başlayan 6 sn'lik bir çekim ve bir aday ekleyen yardımcı."""
    pid = mk_project(limit=10.0, candidate_mode="single")
    sid = mk_scene(pid, status="done", duration_s=6.0)
    page, still = f"keyframes/{sid}/p.jpg", f"assets/{sid}/still/s.png"
    storage.put_file(media(tmp_path / "p.jpg", "blue"), page, "image/jpeg")
    storage.put_file(media(tmp_path / "s.png", "green"), still, "image/png")
    with session_scope() as s:
        sc = s.get(Scene, sid)
        sc.description, sc.keyframe_key, sc.camera = "Sincap kovuktan bakar.", page, {"shot": "wide", "movement": "dolly_in"}
        a = Asset(project_id=pid, type="character", name="Sincap", description="Kırmızı sincap", status="still_approved")
        s.add(a)
        s.flush()
        ch = Character(project_id=pid, name="Sincap", asset_id=a.id, reference_images=[still], pinecone_namespace="t")
        s.add(ch)
        s.flush()
        s.add(SceneCharacter(scene_id=sid, character_id=ch.id))

    def add(rank=1, status="refined", quarantine=False, **params):
        vid = str(uuid.uuid4())
        key = f"{'quarantine/' if quarantine else ''}variations/{sid}/{vid}.mp4"
        storage.put_file(media(tmp_path / f"{vid}.mp4", "red", 6), key)
        with session_scope() as s:
            s.add(Variation(id=vid, scene_id=sid, tier="probe", engine="h3max", seed=1, prompt_revision=0, status=status,
                            refined_rank=rank, video_key=None if quarantine else key,
                            params={"keyframe_key": page, **({"quarantine_key": key} if quarantine else {}), **params}))
        return vid
    return N(project=pid, scene=sid, page=page, still=still, add=add)


def rows(pid):
    with session_scope() as s:
        out = s.scalars(select(ClipReview).where(ClipReview.project_id == pid).order_by(ClipReview.created_at)).all()
        s.expunge_all()
    return out


def test_a_new_candidate_is_compared_with_the_page_and_the_comment_reaches_the_panel(api, shot, paid_review):
    paid_review.answer = BAD
    with clip_review.watch(shot.project):
        vid = shot.add(last_frame_kind="start")
    assert [len(x["review_ids"]) for x in paid_review.sent] == [1] and rows(shot.project)[0].status == "running"
    assert paid_review.work() == ["done"]
    job, system, content = paid_review.asked[0]                                     # ilk bakış: bütün klip
    texts = [b["text"] for b in content if b["type"] == "text"]
    assert "Sincap kovuktan bakar." in texts[0] and "Sincap (Kırmızı sincap)" in texts[0]
    assert "meant to end on its start picture" in texts[0] and "slow dolly in" in texts[0]
    assert texts[1:3] == ["START PICTURE:", "REFERENCE, Sincap:"] and texts[3:9] == [f"{t}.5 s:" for t in range(6)]
    assert sum(b["type"] == "image" for b in content) == 8 and "Durağan" in system and "320 x 180" in system
    _, system, content = paid_review.asked[1]                                       # ikinci bakış: şüpheli an, büyütülmüş
    texts = [b["text"] for b in content if b["type"] == "text"]
    assert "Sincap başka bir hayvana dönüşüyor." in texts[0] and texts[1] == "REFERENCE, Sincap:"
    assert texts[2:] == ["FINDING 1, at 2.5 s: Sincabın yüzü tilkiye dönüyor.", "The same area of the start picture:",
                         *[f"{x} s, enlarged:" for x in (1.3, 1.9, 2.5, 3.1, 3.7)], "Decide again and write the review."]
    assert "Decide again" in system and sum(b["type"] == "image" for b in content) == 7
    sc = api.get(f"/api/projects/{shot.project}/overview").json()["scenes"][0]
    got = next(v for v in sc["variations"] if v["id"] == vid)["claude"]
    assert got["verdict"] == "bad" and got["findings"] == [{"at_s": 2.5, "severity": "major", "text": "Sincabın yüzü tilkiye dönüyor."}]
    assert got["usd"] == 0.08 and not got["outdated"]
    events = [json.loads(x) for x in killswitch.r().lrange(killswitch.EVENTS.format(shot.project), 0, -1)]
    assert [e["kind"] for e in events if e["kind"].startswith("clip_review")] == ["clip_reviewed"]
    with session_scope() as s:                                     # yorum adayın durumuna dokunmaz
        v = s.get(Variation, vid)
        assert (v.status, v.refined_rank, s.get(Scene, shot.scene).status) == ("refined", 1, "done")


def test_a_false_alarm_is_dropped_by_the_closer_look(shot, paid_review):
    paid_review.answer, paid_review.second = BAD, GOOD
    clip_review.queue(shot.project, [shot.add()])
    assert paid_review.work() == ["done"] and len(paid_review.asked) == 2
    row = rows(shot.project)[0]
    assert (row.verdict, row.findings, row.suggestion) == ("good", [], None)


def test_a_clip_is_paid_once_until_the_director_asks_again(api, shot, paid_review):
    vid = shot.add()
    assert clip_review.queue(shot.project, [vid]) == 1 and clip_review.queue(shot.project, [vid]) == 0    # sıradayken ikinci yok
    paid_review.work()
    assert clip_review.queue(shot.project, [vid]) == 0 and len(paid_review.asked) == 1
    with session_scope() as s:
        s.get(Scene, shot.scene).description = "Sincap uyur."
    sc = api.get(f"/api/projects/{shot.project}/overview").json()["scenes"][0]
    assert sc["variations"][0]["claude"]["outdated"] and clip_review.queue(shot.project, [vid]) == 0      # kendiliğinden ödenmez
    assert api.post(f"/api/scenes/{shot.scene}/claude-review").status_code == 202
    assert paid_review.work() == ["done"] and len(paid_review.asked) == 2 and len(rows(shot.project)) == 1
    assert not clip_review.view(rows(shot.project)[0]).get("outdated")


def test_rejected_candidates_are_checked_but_copies_and_retired_ones_are_not(shot, paid_review):
    with pytest.raises(RuntimeError):
        with clip_review.watch(shot.project):                      # görev hata verse de ödenmiş klibe bakılır
            rejected = shot.add(rank=None, status="purged", quarantine=True)
            shot.add(rank=None, status="passed", upscaled_from=rejected)
            shot.add(rank=None, status="purged", quarantine=True, stage="first_frame")
            raise RuntimeError("montaj")
    assert [str(r.variation_id) for r in rows(shot.project)] == [rejected]
    with session_scope() as s:
        s.execute(text("UPDATE projects SET settings = settings || '{\"candidate_mode\": \"multi\"}' WHERE id = :p"),
                  {"p": shot.project})
    with clip_review.watch(shot.project):
        shot.add(rank=None, status="purged", quarantine=True)
        winner = shot.add(rank=1)
    assert str(rows(shot.project)[-1].variation_id) == winner and len(rows(shot.project)) == 2


def test_the_project_can_switch_it_off_and_a_frozen_one_waits(api, shot, paid_review):
    assert api.patch(f"/api/projects/{shot.project}", json={"settings": {"clip_review": "evet"}}).status_code == 422
    assert api.patch(f"/api/projects/{shot.project}", json={"settings": {"clip_review": False}}).status_code == 200
    with clip_review.watch(shot.project):
        vid = shot.add()
    assert rows(shot.project) == [] and clip_review.changed(vid) == 0
    assert api.get(f"/api/projects/{shot.project}/claude-review").json()["on"] is False
    assert api.post(f"/api/scenes/{shot.scene}/claude-review?variation_id={vid}").status_code == 202      # elle istenebilir
    killswitch.freeze(shot.project, "test")
    assert api.post(f"/api/projects/{shot.project}/claude-review").status_code == 423


def test_a_corrected_clip_gets_its_own_comment(shot, paid_review, tmp_path):
    vid = shot.add()
    clip_review.queue(shot.project, [vid])
    paid_review.work()
    key = f"revisions/{vid}/fix.mp4"
    storage.put_file(media(tmp_path / "fix.mp4", "yellow", 6), key)
    with session_scope() as s:
        rev = Revision(id=uuid.uuid4(), variation_id=vid, scene_id=shot.scene, version=1, kind="video", source_key=key,
                       video_key=key, content_hash="x")
        s.add(rev)
        s.flush()
        s.get(Variation, vid).revision_id = rev.id
    assert clip_review.changed(vid) == 1 and paid_review.work() == ["done"]
    assert [r.clip_key for r in rows(shot.project)] == [f"variations/{shot.scene}/{vid}.mp4", key]


def test_the_comment_follows_a_rejected_clip_into_the_film(api, shot, paid_review):
    """Elenen klibi yönetmen filme alınca video karantinadan çıkar: yorumu görünür kalır ve ikinci kez ödenmez."""
    vid = shot.add(rank=None, status="purged", quarantine=True)
    clip_review.queue(shot.project, [vid])
    paid_review.work()
    key = f"variations/{shot.scene}/{vid}.mp4"
    storage.copy(f"quarantine/{key}", key)
    with session_scope() as s:
        v = s.get(Variation, vid)
        v.video_key, v.status, v.refined_rank = key, "refined", 1
    seen = lambda: api.get(f"/api/projects/{shot.project}/overview").json()["scenes"][0]["variations"][0]["claude"]
    assert seen()["verdict"] == "good"
    assert api.get(f"/api/projects/{shot.project}/claude-review").json()["pending"] == 0
    assert clip_review.queue(shot.project, [vid]) == 0 and len(paid_review.asked) == 1
    assert clip_review.queue(shot.project, [vid], force=True) == 1 and paid_review.work() == ["done"]      # elle: aynı satır
    assert [r.clip_key for r in rows(shot.project)] == [key] and seen()["verdict"] == "good"


def test_the_whole_film_can_be_checked_with_its_price(api, shot, paid_review):
    shot.add()
    shot.add(rank=None, status="passed")
    state = api.get(f"/api/projects/{shot.project}/claude-review").json()
    assert state["pending"] == 1 and state["available"] and 0 < state["estimate_usd"] < 0.1
    assert api.post(f"/api/projects/{shot.project}/claude-review").json() == {"queued": 1}
    assert api.get(f"/api/projects/{shot.project}/claude-review").json()["pending"] == 0
    assert api.post(f"/api/scenes/{shot.scene}/claude-review").status_code == 409                       # zaten bakıyor
    assert api.post(f"/api/scenes/{shot.scene}/claude-review?variation_id={uuid.uuid4()}").status_code == 404


def test_a_failed_review_says_why_and_can_be_asked_again(api, shot, paid_review):
    vid = shot.add()
    clip_review.queue(shot.project, [vid])
    paid_review.error = clip_review.ReviewSkipped("Kalan bütçe (0.01 $) yetmiyor.")
    assert paid_review.work() == ["skipped"]
    paid_review.error = RuntimeError("bağlantı koptu")
    assert clip_review.queue(shot.project, [vid]) == 1 and paid_review.work() == ["failed"]
    assert "bağlantı koptu" in clip_review.view(rows(shot.project)[0])["error"]
    paid_review.error = None
    assert clip_review.queue(shot.project, [vid]) == 1                     # worker kapandı: "bakıyor" asılı kalmaz
    with session_scope() as s:
        s.execute(text("UPDATE clip_reviews SET updated_at = now() - interval '20 minutes' WHERE project_id = :p"),
                  {"p": shot.project})
    assert clip_review.view(rows(shot.project)[0])["status"] == "failed"
    assert clip_review.queue(shot.project, [vid]) == 1
    assert paid_review.work() == ["done", "skip"]                          # iki kez teslim edilen iş bir kez ödenir
    assert datetime.now(timezone.utc) - rows(shot.project)[0].updated_at < timedelta(minutes=1)


# ---------- Claude çağrısı ----------

class FakeAnthropic:
    """anthropic paketinin yerine geçer: isteği kaydeder, hazır yanıtı döner."""
    class RateLimitError(Exception): ...
    class InternalServerError(Exception): ...
    class APIConnectionError(Exception): ...

    def __init__(self, stop="end_turn", error=None):
        self.requests, self.stop, self.error = [], stop, error

    def Anthropic(self, **_):
        def create(**kw):
            self.requests.append(kw)
            if self.error:
                raise self.error
            return N(model="claude-opus-5-5", id="msg_1", stop_reason=self.stop, usage=N(input_tokens=10000, output_tokens=500),
                     content=[N(type="thinking"), N(type="text", text=json.dumps(GOOD))])
        return N(beta=N(messages=N(create=create)))


@pytest.fixture
def key(monkeypatch):
    monkeypatch.setattr(settings, "dry_run", False)
    monkeypatch.setattr(settings, "anthropic_api_key", "sk-ant-test-key")


def test_the_call_is_budgeted_on_the_shot_and_needs_no_consent(shot, key, monkeypatch):
    fake = FakeAnthropic()
    monkeypatch.setitem(sys.modules, "anthropic", fake)
    vid = shot.add()
    got = review_llm.ask(shot.project, shot.scene, vid, "sys", [{"type": "text", "text": "x"}], 12000, clip_review.schema(True), "low")
    assert got["answer"] == GOOD and got["usd"] == pytest.approx(0.05)
    req = fake.requests[0]
    assert req["model"] == settings.review_model and req["output_config"]["effort"] == "low"
    finding = req["output_config"]["format"]["schema"]["properties"]["findings"]["items"]
    assert "box" in finding["required"] and "box" not in clip_review.schema(False)["properties"]["findings"]["items"]["required"]
    assert "temperature" not in req
    with session_scope() as s:
        kinds = s.execute(text("SELECT kind, scene_id FROM cost_ledger WHERE project_id = :p ORDER BY created_at"),
                          {"p": shot.project}).all()
        assert [k for k, _ in kinds] == ["reserve", "commit"] and {str(x) for _, x in kinds} == {shot.scene}
        assert float(s.get(Scene, shot.scene).spent_usd) == pytest.approx(0.05)
    assert consent.kind_of(review_llm.LABEL) is None and history.describe(review_llm.LABEL).operation == "clip_review"


def test_a_small_budget_is_never_frozen_by_a_comment(shot, key, monkeypatch):
    fake = FakeAnthropic()
    monkeypatch.setitem(sys.modules, "anthropic", fake)
    vid = shot.add()
    with session_scope() as s:
        s.execute(text("UPDATE projects SET spent_usd = 9.99 WHERE id = :p"), {"p": shot.project})
    with pytest.raises(clip_review.ReviewSkipped, match="Kalan bütçe"):
        review_llm.ask(shot.project, shot.scene, vid, "sys", [], 12000, {}, "low")
    with session_scope() as s:                                             # sekansın tavanı da sayılır
        s.execute(text("UPDATE projects SET spent_usd = 0 WHERE id = :p"), {"p": shot.project})
        seq = s.execute(text("""INSERT INTO sequences (project_id, code, title, seq_order, budget_cap_usd, spent_usd)
                                VALUES (:p, 'SEQ01', 'Yuva', 1, 1.0, 0.99) RETURNING id"""), {"p": shot.project}).scalar()
        s.get(Scene, shot.scene).sequence_id = seq
    with pytest.raises(clip_review.ReviewSkipped, match="Kalan bütçe"):
        review_llm.ask(shot.project, shot.scene, vid, "sys", [], 12000, {}, "low")
    assert fake.requests == [] and not killswitch.is_frozen(shot.project)


def test_a_refusal_or_an_outage_is_not_a_comment(shot, key, monkeypatch):
    from app.engine.providers import TransientError
    vid = shot.add()
    monkeypatch.setitem(sys.modules, "anthropic", FakeAnthropic(stop="refusal"))
    with pytest.raises(clip_review.ReviewSkipped, match="refusal"):
        review_llm.ask(shot.project, shot.scene, vid, "sys", [], 100, {}, "low")
    monkeypatch.setitem(sys.modules, "anthropic", FakeAnthropic(error=FakeAnthropic.RateLimitError("429")))
    with pytest.raises(TransientError):
        review_llm.ask(shot.project, shot.scene, vid, "sys", [], 100, {}, "low")
    with session_scope() as s:
        assert s.execute(text("SELECT kind FROM cost_ledger WHERE project_id = :p ORDER BY created_at DESC LIMIT 1"),
                         {"p": shot.project}).scalar() == "release"
