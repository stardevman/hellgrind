"""Hızlı test komutunun (`make test-quick`) seçimi: değişen dosyadan ilgili test dosyalarına."""
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "scripts"))
from affected_tests import ALWAYS, HUB, select  # noqa: E402

TESTS = {"test_translate.py": "from app.hermes import translate\n",
         "test_grade.py": "def test_x(monkeypatch):\n    from app.post.grade import run\n    monkeypatch.setattr('app.worker.dispatch.Batch.launch', run)\n",
         "test_prices.py": "PRICES = 'pricing.yaml'\n", "test_models.py": "import app.models\n", **{t: "" for t in ALWAYS},
         **{f"test_n{i}.py": "from app.models import Scene\n" for i in range(HUB)}}


def picked(*paths):
    return set(select(list(paths), TESTS)) - set(ALWAYS)


def test_a_changed_module_picks_the_tests_that_use_it_directly():
    assert picked("backend/app/hermes/translate.py") == {"test_translate.py"}
    assert picked("backend/app/post/grade.py") == {"test_grade.py"}
    assert picked("backend/app/worker/dispatch.py") == {"test_grade.py"}           # monkeypatch yolu
    assert picked("backend/pricing.yaml") == {"test_prices.py"}
    assert picked("backend/tests/test_prices.py") == {"test_prices.py"}


def test_a_shared_module_does_not_pull_in_the_whole_suite():
    assert picked("backend/app/models.py") == {"test_models.py"}


def test_panel_and_paid_guard_contracts_run_on_every_change_but_not_without_one():
    assert set(select(["frontend/src/components/ScriptPage.tsx"], TESTS)) == set(ALWAYS)
    assert select([], TESTS) == []
