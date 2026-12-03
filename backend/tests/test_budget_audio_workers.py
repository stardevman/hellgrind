"""Bütçe düzenleme ve klibin kendi sesinin filme girmemesi. Ağ yok."""
import json

from sqlalchemy import text

from app.budget import killswitch
from app.db import session_scope


# ---------- bütçe ----------

def test_the_budget_can_be_changed_and_the_change_is_recorded(api, api_project):
    pid = api_project(4.0)
    with killswitch.spend(pid, 1.0, "h3:480p") as ch:
        ch.actual = 1.0
    r = api.patch(f"/api/projects/{pid}", json={"budget_limit_usd": 5})
    assert r.status_code == 200 and api.get(f"/api/projects/{pid}/budget").json()["limit"] == 5.0
    assert api.patch(f"/api/projects/{pid}", json={"budget_limit_usd": 0.5}).status_code == 422     # harcananın altı
    kinds = [json.loads(x) for x in killswitch.r().lrange(killswitch.EVENTS.format(pid), 0, -1)]
    assert any(e["kind"] == "budget_changed" and e["old"] == 4.0 and e["new"] == 5.0 for e in kinds)
    with session_scope() as s:
        actions = s.execute(text("SELECT action, payload FROM curation_events WHERE project_id = :p"), {"p": pid}).all()
    assert any(a == "budget_change" and json.dumps(p).find("5") >= 0 for a, p in actions)


# ---------- klibin kendi sesi ----------

def test_the_final_mux_never_uses_the_clip_audio(tmp_path):
    from app.post.mux import AudioInput, build_command
    from tests.media_utils import make_video
    video = make_video(tmp_path / "v.mp4", seconds=2.0, size="160x90", fps=24)
    tone = tmp_path / "t.wav"
    import subprocess
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", "sine=f=440:d=1", str(tone)], check=True)
    cmd = build_command(str(video), [AudioInput(path=str(tone))], [], str(tmp_path / "o.mp4"))
    maps = [cmd[i + 1] for i, x in enumerate(cmd) if x == "-map"]
    assert maps == ["0:v", "[aout]"]                                              # klibin kendi sesi (0:a) alınmaz
