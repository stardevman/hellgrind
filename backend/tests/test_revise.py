"""Senaryo değişince çekimler metne göre eşlenir: araya eklenen sahne diğerlerini kaydırmaz, silinen çekim filmden çıkar."""
import pytest
from sqlalchemy import select, text

from app.core.rerender import Stage
from app.db import session_scope
from app.hermes.ingest import ingest
from app.hermes.revise import Row, assign_codes
from app.models import Scene
from tests.scene_utils import mark_finished, plans

PAGES = ["Sincap sağa doğru yürür ve kuyruğunu sallar.", "Mamut karda ağır ağır ilerler.", "Yağmur yağar, gemi dalgalarda sallanır.",
         "Kadın kapıyı açar ve gülümser."]
NEW = "Kırmızı bir balon gökyüzüne yükselir."


def script(*pages) -> str:
    return "\n\n".join(f"DIŞ. KİTAP - GÜN\n\n{p}" for p in pages) + "\n"


def rows(*texts, **kw):
    return [Row(f"S{n:03d}_SH01", f"DIŞ. KİTAP - GÜN\n{t}", **kw) for n, t in enumerate(texts, start=1)]


def shots(*texts):
    return [(f"S{n:03d}_SH01", f"DIŞ. KİTAP - GÜN\n{t}") for n, t in enumerate(texts, start=1)]


# ---------- eşleme (veritabanı gerekmez) ----------

def test_the_first_script_keeps_the_parsers_codes():
    assert assign_codes([], shots("a", "b")) == (["S001_SH01", "S002_SH01"], [])


def test_a_scene_in_the_middle_gets_the_next_free_number_and_moves_nobody():
    codes, left = assign_codes(rows(*PAGES), shots(*PAGES[:2], NEW, *PAGES[2:]))
    assert codes == ["S001_SH01", "S002_SH01", "S005_SH01", "S003_SH01", "S004_SH01"] and left == []


def test_an_edited_page_keeps_its_shot_and_a_removed_one_is_reported():
    codes, left = assign_codes(rows(*PAGES), shots(PAGES[0], "Mamut karda ağır ağır ilerler ve durur.", PAGES[3]))
    assert codes == ["S001_SH01", "S002_SH01", "S004_SH01"] and left == ["S003_SH01"]


def test_work_is_never_handed_to_an_unrelated_paragraph_but_an_untouched_shot_is_reused():
    assert assign_codes(rows(PAGES[0]), shots(NEW)) == (["S002_SH01"], ["S001_SH01"])
    assert assign_codes(rows(PAGES[0], fresh=True), shots(NEW)) == (["S001_SH01"], [])


def test_a_shot_inside_a_scene_and_a_changed_heading():
    old = [Row("S001_SH01", "DIŞ. YOL - GÜN\nKerem koşar."), Row("S001_SH02", "DIŞ. YOL - GÜN\nAyşe bekler.")]
    new = [("S001_SH01", "DIŞ. YOL - GECE\nKerem koşar."), ("S001_SH02", f"DIŞ. YOL - GECE\n{NEW}"), ("S001_SH03", "DIŞ. YOL - GECE\nAyşe bekler.")]
    assert assign_codes(old, new) == (["S001_SH01", "S001_SH03", "S001_SH02"], [])


def test_a_text_that_comes_back_gets_its_old_shot():
    old = rows(*PAGES)
    old[1] = Row(old[1].code, old[1].text, left=True)
    codes, left = assign_codes([old[0], old[2], old[3], old[1]], shots(*PAGES))
    assert codes == ["S001_SH01", "S002_SH01", "S003_SH01", "S004_SH01"] and left == []


# ---------- veritabanı ----------

def film(pid):
    with session_scope() as s:
        return [(sc.scene_code, sc.description, sc.in_cut, sc.left_script) for sc in
                s.scalars(select(Scene).where(Scene.project_id == pid).order_by(Scene.seq_order))]


def test_an_inserted_scene_plans_work_only_for_itself(mk_project):
    pid = mk_project()
    ingest(pid, script(*PAGES), auto_music=False)
    mark_finished(pid)
    result = ingest(pid, script(PAGES[0], NEW, *PAGES[1:]), auto_music=False)
    assert result["created"] == ["S005_SH01"] and result["orphaned"] == []
    assert [c for c, *_ in film(pid)] == ["S001_SH01", "S005_SH01", "S002_SH01", "S003_SH01", "S004_SH01"]
    assert {c for c, st in plans(pid).items() if st != Stage.NONE} == {"S005_SH01"}      # diğerleri yeniden üretilmez
    again = ingest(pid, script(PAGES[0], NEW, *PAGES[1:]), auto_music=False)
    assert again["created"] == [] and len(again["unchanged"]) == 5


def test_a_removed_scene_leaves_the_film_and_comes_back_with_its_text(mk_project, dispatched):
    from app.api.plan import dispatch_all
    pid = mk_project()
    ingest(pid, script(*PAGES), auto_music=False)
    result = ingest(pid, script(PAGES[0], *PAGES[2:]), auto_music=False)
    assert result["orphaned"] == ["S002_SH01"]
    assert film(pid)[-1] == ("S002_SH01", PAGES[1], False, True)
    assert ingest(pid, script(PAGES[0], *PAGES[2:]), auto_music=False)["orphaned"] == []     # bir kez bildirilir
    with session_scope() as s:
        assert "S002_SH01" not in dispatch_all(s, pid)["planned"]                          # kendiliğinden üretilmez
    ingest(pid, script(*PAGES), auto_music=False)
    assert film(pid)[1] == ("S002_SH01", PAGES[1], True, False)


def test_a_clip_added_on_the_timeline_stays_after_its_neighbour(mk_project):
    pid = mk_project()
    ingest(pid, script(*PAGES[:2]), auto_music=False)
    with session_scope() as s:
        s.execute(text("""INSERT INTO scenes (project_id, scene_code, seq_order, script_text, description, method)
                          VALUES (:p, 'S001_SH99', 2, '', 'Eklenen klip', 'external')"""), {"p": pid})
        s.execute(text("UPDATE scenes SET seq_order = 3 WHERE project_id = :p AND scene_code = 'S002_SH01'"), {"p": pid})
    assert ingest(pid, script(NEW, *PAGES[:2]), auto_music=False)["orphaned"] == []
    assert [c for c, *_ in film(pid)] == ["S003_SH01", "S001_SH01", "S001_SH99", "S002_SH01"]


def test_a_shot_that_was_never_in_the_script_stays_in_the_film(mk_project):
    """Ponpon H3 tam film: sayfaların ikinci çekimleri API'den eklenmişti, senaryoda hiç yazmıyordu."""
    pid = mk_project()
    ingest(pid, script(*PAGES[:2]), auto_music=False)
    with session_scope() as s:
        s.execute(text("""INSERT INTO scenes (project_id, scene_code, seq_order, script_text, description)
                          VALUES (:p, 'S001_SH02', 2, 'DIŞ. KİTAP - GÜN\nYakın plan: kuyruk.', 'Yakın plan: kuyruk.')"""), {"p": pid})
        s.execute(text("UPDATE scenes SET seq_order = 3 WHERE project_id = :p AND scene_code = 'S002_SH01'"), {"p": pid})
    assert ingest(pid, script(PAGES[0], NEW, PAGES[1]), auto_music=False)["orphaned"] == []
    assert [(c, cut, left) for c, _, cut, left in film(pid)] == [("S001_SH01", True, False), ("S001_SH02", True, False),
                                                                 ("S003_SH01", True, False), ("S002_SH01", True, False)]


def test_a_paragraph_moved_to_another_scene_keeps_its_shot():
    old = [Row("S001_SH01", "DIŞ. A\nKerem koşar."), Row("S001_SH02", "DIŞ. A\nAyşe bekler."), Row("S002_SH01", "DIŞ. A\nKöprü çöker.")]
    new = [("S001_SH01", "DIŞ. A\nKerem koşar."), ("S002_SH01", "DIŞ. A\nKöprü çöker."), ("S002_SH02", "DIŞ. A\nAyşe bekler.")]
    assert assign_codes(old, new) == (["S001_SH01", "S002_SH01", "S001_SH02"], [])


def test_the_director_can_take_a_removed_shot_back(api, api_project, dispatched):
    pid = api_project()
    api.post(f"/api/projects/{pid}/script", json={"text": script(*PAGES), "auto_render": False})
    api.post(f"/api/projects/{pid}/script", json={"text": script(*PAGES[:3]), "auto_render": False})
    last = next(x for x in api.get(f"/api/projects/{pid}/overview").json()["scenes"] if x["scene_code"] == "S004_SH01")
    assert last["left_script"] is True and last["in_cut"] is False
    assert api.post(f"/api/scenes/{last['id']}/cut", json={"included": True}).status_code == 200
    assert film(pid)[-1][2:] == (True, False)


@pytest.mark.parametrize("n", [300])
def test_a_long_script_is_matched_quickly(n):
    import time
    pages = [f"{i}. sayfada karakter {i * 7} numaralı eve girer ve {i * 13} adım atar." for i in range(n)]
    t = time.monotonic()
    codes, left = assign_codes(rows(*pages), shots(*pages[:100], NEW, *pages[100:]))
    assert codes[100] == f"S{n + 1:03d}_SH01" and left == [] and time.monotonic() - t < 5
