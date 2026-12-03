"""Değişen dosyalarla ilgili test dosyalarını seçer (`make test-quick`). Yalnızca git ve Python gerekir; ana makinede koşar.

Seçim: değişen test dosyaları + değişen modülü doğrudan kullanan testler (içe aktarma ya da "app.modül.ad" yolu) + her
değişiklikte koşan ucuz sözleşme testleri. Testlerin çoğunun andığı ortak modüller (app.models, app.config, app.db...) seçimde
sayılmaz (yoksa küçük bir sütun eklemek bütün paketi seçerdi); yalnızca adını taşıyan test dosyası seçilir (test_iteration). Modülü dolaylı kullanan testler seçilmez: bu komut geliştirme sırasında hızlı
geri bildirim içindir, canlıya almadan önce tam paket (`make test`) koşar.

Kullanım: python3 backend/scripts/affected_tests.py [temel]   temel: karşılaştırılan commit (varsayılan HEAD; commit edilmemiş
                                                             ve yeni dosyalar her zaman dahildir)
Çıktı: tests/... yolları, boşlukla ayrılmış."""
import ast
import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
BACKEND = ROOT / "backend"
TESTS = BACKEND / "tests"
HUB = 25                                                        # bundan çok test dosyasının andığı modül ortaktır
ALWAYS = ("test_paid_guard.py", "test_panel_next.py")          # ücretli kilit; panel ile API sözleşmesi (saniyeler)


def changed(base: str = "HEAD") -> list[str]:
    def git(*args):
        return subprocess.run(["git", "-C", str(ROOT), *args], capture_output=True, text=True, check=True).stdout.split("\n")
    return sorted({x for x in git("diff", "--name-only", base) + git("ls-files", "--others", "--exclude-standard") if x})


def references(source: str) -> set[str]:
    """Kaynağın andığı bütün noktalı adlar: "from app.hermes import translate" -> app.hermes, app.hermes.translate;
    metin içindeki "app.worker.dispatch.Batch.launch" (monkeypatch yolu) -> her öneki."""
    out: set[str] = set()
    for node in ast.walk(ast.parse(source)):
        if isinstance(node, ast.Import):
            names = [a.name for a in node.names]
        elif isinstance(node, ast.ImportFrom) and node.module and not node.level:
            names = [node.module] + [f"{node.module}.{a.name}" for a in node.names]
        elif isinstance(node, ast.Constant) and isinstance(node.value, str) and node.value.startswith("app.") and " " not in node.value:
            parts = node.value.split(".")
            names = [".".join(parts[:i]) for i in range(2, len(parts) + 1)]
        else:
            continue
        out.update(names)
    return out


def module_of(path: str) -> str | None:
    """backend/app/hermes/translate.py -> app.hermes.translate; backend/tests/h3_fake.py -> tests.h3_fake."""
    p = pathlib.PurePosixPath(path)
    if p.suffix != ".py" or p.parts[:1] != ("backend",) or p.parts[1] not in ("app", "tests", "scripts"):
        return None
    parts = p.with_suffix("").parts[1:]
    return ".".join(parts[:-1] if parts[-1] == "__init__" else parts)


def select(paths: list[str], tests: dict[str, str]) -> list[str]:
    """paths: değişen yollar (depo köküne göre); tests: {dosya adı: kaynağı}."""
    picked: set[str] = set()
    modules, words = set(), set()
    for path in paths:
        name = pathlib.PurePosixPath(path).name
        if path.startswith("backend/tests/") and name in tests:
            picked.add(name)
        elif (module := module_of(path)) is not None:
            modules.add(module)
        elif path.startswith(("backend/", "db/", "comfy-workflows/")) and path.endswith((".yaml", ".json", ".sql", ".txt")):
            words.add(name)                                    # ör. pricing.yaml: adını anan testler
    refs = {name: references(source) for name, source in tests.items()}
    stems = tuple(f"test_{m.rsplit('.', 1)[-1]}" for m in modules)
    modules = {m for m in modules if sum(m in x for x in refs.values()) <= HUB}
    for name, source in tests.items():
        if modules & refs[name] or (stems and name.startswith(stems)) or any(w in source for w in words):
            picked.add(name)
    return sorted(picked | ({t for t in ALWAYS if t in tests} if paths else set()))


def main() -> None:
    tests = {p.name: p.read_text(encoding="utf-8") for p in sorted(TESTS.glob("test_*.py"))}
    print(" ".join(f"tests/{t}" for t in select(changed(*sys.argv[1:2]), tests)))


if __name__ == "__main__":
    main()
