"""Hell Grind Mac uygulamasının servis yöneticisi (Docker'sız tam paket).

Uygulamanın içindeki çalışma ortamıyla (runtime/) bütün hattı bu Mac'te başlatır: PostgreSQL, Valkey (Redis uyumlu),
MinIO, API, inceleme uygulaması, iki Celery işçisi ve beat. Veri ~/Library/Application Support/Hellgrind/native altında
durur (HG_HOME ile değiştirilebilir). Hiçbir ücretli servisi çağırmaz; mod (.env'deki DRY_RUN) olduğu gibi kullanılır,
.env yoksa ücretsiz modla oluşturulur.

  hgctl.py run            hattı başlatır ve ön planda tutar (SIGTERM/SIGINT ile hepsini düzgün kapatır)
  hgctl.py env            servislerin ortam değişkenlerini yazar (duman testi için)
  hgctl.py fetch-models   kalite modellerini indirir (~3,6 GB; ücretsiz, Hugging Face / OpenCV)
  hgctl.py import-docker  Docker'daki (make up) veritabanını ve videoları bu kuruluma aktarır

Durum satırları "HG-STATUS ", hazır olunca "HG-READY <panel adresi>", ölümcül hata "HG-ERROR " ile başlar; Mac
uygulaması bunları okur.
"""
import json
import os
import pathlib
import shutil
import signal
import socket
import subprocess
import sys
import time
import urllib.request

RUNTIME = pathlib.Path(os.environ.get("HG_RUNTIME") or pathlib.Path(__file__).resolve().parent)
HOME = pathlib.Path(os.environ.get("HG_HOME") or pathlib.Path.home() / "Library/Application Support/Hellgrind/native")
BACKEND = RUNTIME / "backend"
PY = RUNTIME / "python/bin/python3"

PORTS = {
    "api": int(os.environ.get("HG_API_PORT", 8700)),
    "review": int(os.environ.get("HG_REVIEW_PORT", 8701)),
    "postgres": int(os.environ.get("HG_PG_PORT", 54329)),
    "redis": int(os.environ.get("HG_REDIS_PORT", 63799)),
    "minio": int(os.environ.get("HG_MINIO_PORT", 9700)),
    "minio_console": int(os.environ.get("HG_MINIO_CONSOLE_PORT", 9701)),
}
PANEL_URL = f"http://localhost:{PORTS['api']}/panel/"
DB_NAME, DB_USER = "hellgrind", "hg"
S3_USER, S3_PASS = "minio", "minio12345"          # yalnızca 127.0.0.1'de dinler
# Bunlar .env'de ne yazarsa yazsın bu kurulumun kendi servislerini gösterir.
INFRA_KEYS = ("DATABASE_URL", "REDIS_URL", "S3_ENDPOINT_URL", "S3_PUBLIC_ENDPOINT_URL", "S3_ACCESS_KEY",
              "S3_SECRET_KEY", "CONFIG_ENV_FILE", "PRICING_FILE", "PANEL_WEB_DIR", "QUALITY_MODEL_DIR", "WORK_DIR",
              "SAMPLES_DIR")


def status(msg: str) -> None:
    print(f"HG-STATUS {msg}", flush=True)


def die(msg: str) -> "NoReturn":  # noqa: F821
    print(f"HG-ERROR {msg}", flush=True)
    sys.exit(1)


# ---------- hazırlık ----------

def read_env(path: pathlib.Path) -> dict[str, str]:
    out: dict[str, str] = {}
    if not path.exists():
        return out
    for line in path.read_text(encoding="utf-8").splitlines():
        s = line.strip()
        if not s or s.startswith("#") or "=" not in s:
            continue
        k, v = s.split("=", 1)
        v = v.strip()
        if len(v) >= 2 and v[0] == v[-1] and v[0] in "\"'":
            v = v[1:-1]
        out[k.strip()] = v
    return out


def prepare() -> None:
    for d in ("pg", "redis", "minio", "models", "logs", "tmp", "samples"):
        (HOME / d).mkdir(parents=True, exist_ok=True)
    env = HOME / ".env"
    if not env.exists():
        shutil.copy(RUNTIME / "env.example", env)
        env.chmod(0o600)
        status(".env oluşturuldu (ücretsiz mod)")
    if not (HOME / "pricing.yaml").exists():
        shutil.copy(BACKEND / "pricing.yaml", HOME / "pricing.yaml")
    # Ses modelleri (Okur, Duyu-small) uygulamanın içinde gelir; yalnızca eksikler kopyalanır.
    voice = RUNTIME / "models-voice"
    if voice.exists():
        for src in voice.rglob("*"):
            dst = HOME / "models" / src.relative_to(voice)
            if src.is_dir():
                dst.mkdir(parents=True, exist_ok=True)
            elif not dst.exists():
                shutil.copy2(src, dst)


def service_env() -> dict[str, str]:
    e = dict(os.environ)
    dotenv = read_env(HOME / ".env")
    e.update({k: v for k, v in dotenv.items() if k not in INFRA_KEYS})
    e.update({
        "DATABASE_URL": f"postgresql+psycopg://{DB_USER}:hg@127.0.0.1:{PORTS['postgres']}/{DB_NAME}",
        "REDIS_URL": f"redis://127.0.0.1:{PORTS['redis']}/0",
        "S3_ENDPOINT_URL": f"http://127.0.0.1:{PORTS['minio']}",
        "S3_PUBLIC_ENDPOINT_URL": f"http://localhost:{PORTS['minio']}",
        "S3_ACCESS_KEY": S3_USER, "S3_SECRET_KEY": S3_PASS,
        "CONFIG_ENV_FILE": str(HOME / ".env"),
        "PRICING_FILE": str(HOME / "pricing.yaml"),
        "PANEL_WEB_DIR": str(RUNTIME / "panel"),
        "QUALITY_MODEL_DIR": str(HOME / "models"),
        "HF_HOME": str(HOME / "models/hf"),
        "HF_HUB_OFFLINE": "1", "TRANSFORMERS_OFFLINE": "1",
        "WORK_DIR": str(HOME / "tmp"),
        "SAMPLES_DIR": str(HOME / "samples"),
        "HG_FONT_DIR": str(RUNTIME / "fonts"),
        "PATH": f"{RUNTIME / 'bin'}:{RUNTIME / 'python/bin'}:/usr/bin:/bin:/usr/sbin:/sbin",
        "PYTHONUNBUFFERED": "1",
        "PYTHONDONTWRITEBYTECODE": "1",
        "OBJC_DISABLE_INITIALIZE_FORK_SAFETY": "YES",
        "MINIO_ROOT_USER": S3_USER, "MINIO_ROOT_PASSWORD": S3_PASS,
        "MINIO_BROWSER": "off",
        "MINIO_UPDATE": "off",
        "HG_NATIVE": "1",
    })
    e.pop("PYTHONHOME", None)
    e.pop("PYTHONPATH", None)
    return e


def port_free(port: int) -> bool:
    with socket.socket() as s:
        s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            s.bind(("127.0.0.1", port))
            return True
        except OSError:
            return False


def wait_for(check, what: str, timeout: float) -> None:
    end = time.time() + timeout
    while time.time() < end:
        try:
            if check():
                return
        except Exception:
            pass
        time.sleep(0.5)
    die(f"{what} {int(timeout)} sn içinde hazır olmadı (günlük: {HOME / 'logs'})")


def http_ok(url: str) -> bool:
    with urllib.request.urlopen(url, timeout=2) as r:
        return r.status == 200


# ---------- süreçler ----------

class Svc:
    def __init__(self, name: str, cmd: list[str], cwd: pathlib.Path | None = None, stop_sig=signal.SIGTERM,
                 stop_timeout: float = 15):
        self.name, self.cmd, self.cwd, self.stop_sig, self.stop_timeout = name, cmd, cwd, stop_sig, stop_timeout
        self.proc: subprocess.Popen | None = None
        self.restarts: list[float] = []

    def start(self, env: dict) -> None:
        log = HOME / "logs" / f"{self.name}.log"
        if log.exists() and log.stat().st_size > 20 << 20:
            log.replace(log.with_suffix(".log.1"))
        f = open(log, "ab", buffering=0)
        f.write(f"\n=== {time.strftime('%Y-%m-%d %H:%M:%S')} başlatılıyor: {' '.join(self.cmd)}\n".encode())
        self.proc = subprocess.Popen(self.cmd, cwd=self.cwd, env=env, stdout=f, stderr=subprocess.STDOUT,
                                     stdin=subprocess.DEVNULL, start_new_session=True)
        f.close()

    def alive(self) -> bool:
        return self.proc is not None and self.proc.poll() is None

    def stop(self) -> None:
        if not self.alive():
            return
        try:
            os.killpg(self.proc.pid, self.stop_sig)
        except ProcessLookupError:
            return
        try:
            self.proc.wait(self.stop_timeout)
        except subprocess.TimeoutExpired:
            try:
                os.killpg(self.proc.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            self.proc.wait(5)


PIDS = HOME / "pids.json"


def kill_leftovers() -> None:
    """Önceki çalıştırma çöktüyse geride kalan süreçleri kapatır (yalnızca bu runtime'dan başlatılanlar)."""
    try:
        pids = json.loads(PIDS.read_text())
    except Exception:
        return
    for pid in pids:
        try:
            cmd = subprocess.run(["ps", "-o", "command=", "-p", str(pid)], capture_output=True, text=True).stdout
            if str(RUNTIME) in cmd:
                os.killpg(pid, signal.SIGTERM)
        except (ProcessLookupError, PermissionError, OSError):
            pass
    time.sleep(1)
    PIDS.unlink(missing_ok=True)


def start_postgres(env: dict) -> Svc:
    pg = RUNTIME / "pgsql/bin"
    data = HOME / "pg"
    if not (data / "PG_VERSION").exists():
        status("Veritabanı ilk kez kuruluyor…")
        r = subprocess.run([str(pg / "initdb"), "-D", str(data), "-U", DB_USER, "-A", "trust", "-E", "UTF8",
                            "--no-locale"], env=env, capture_output=True, text=True)
        (HOME / "logs/initdb.log").write_text(r.stdout + r.stderr)
        if r.returncode:
            die(f"initdb başarısız: {r.stderr.strip()[-400:]}")
    svc = Svc("postgres", [str(pg / "postgres"), "-D", str(data), "-p", str(PORTS["postgres"]),
                           "-c", "listen_addresses=127.0.0.1", "-c", "unix_socket_directories="],
              stop_sig=signal.SIGINT, stop_timeout=60)
    svc.start(env)
    return svc


def db_connect(dbname: str):
    import psycopg
    return psycopg.connect(host="127.0.0.1", port=PORTS["postgres"], user=DB_USER, dbname=dbname,
                           autocommit=True, connect_timeout=2)


def init_db() -> None:
    with db_connect("postgres") as c:
        if not c.execute("SELECT 1 FROM pg_database WHERE datname=%s", (DB_NAME,)).fetchone():
            c.execute(f'CREATE DATABASE "{DB_NAME}" OWNER "{DB_USER}"')
    with db_connect(DB_NAME) as c:
        if not c.execute("SELECT to_regclass('public.projects')").fetchone()[0]:
            status("Veritabanı şeması kuruluyor…")
            c.execute((RUNTIME / "db/init/001_core.sql").read_text())


def run() -> None:
    if not PY.exists():
        die(f"Çalışma ortamı eksik: {PY}")
    prepare()
    kill_leftovers()
    for name, port in PORTS.items():
        if not port_free(port):
            die(f"{port} portu başka bir uygulama tarafından kullanılıyor ({name}). Hell Grind zaten açık olabilir.")
    env = service_env()
    py = str(PY)
    services: list[Svc] = []
    stopping = False

    def shutdown(*_):
        nonlocal stopping
        if stopping:
            return
        stopping = True
        status("Servisler kapatılıyor…")
        for s in reversed(services):
            s.stop()
        PIDS.unlink(missing_ok=True)
        print("HG-STOPPED", flush=True)
        sys.exit(0)

    signal.signal(signal.SIGTERM, shutdown)
    signal.signal(signal.SIGINT, shutdown)
    signal.signal(signal.SIGHUP, shutdown)

    def launch(svc: Svc) -> Svc:
        svc.start(env)
        services.append(svc)
        PIDS.write_text(json.dumps([s.proc.pid for s in services if s.proc]))
        return svc

    try:
        status("Veritabanı başlatılıyor…")
        pg = start_postgres(env)
        services.append(pg)
        PIDS.write_text(json.dumps([pg.proc.pid]))
        wait_for(lambda: db_connect("postgres").close() is None, "Veritabanı", 60)
        init_db()

        status("Kuyruk ve nesne deposu başlatılıyor…")
        launch(Svc("redis", [str(RUNTIME / "bin/valkey-server"), "--bind", "127.0.0.1", "--port", str(PORTS["redis"]),
                             "--dir", str(HOME / "redis"), "--appendonly", "yes",
                             "--maxmemory-policy", "noeviction", "--protected-mode", "yes"]))
        launch(Svc("minio", [str(RUNTIME / "bin/minio"), "server", str(HOME / "minio"), "--quiet",
                             "--address", f"127.0.0.1:{PORTS['minio']}",
                             "--console-address", f"127.0.0.1:{PORTS['minio_console']}"]))
        wait_for(lambda: socket.create_connection(("127.0.0.1", PORTS["redis"]), 1).close() is None, "Valkey", 30)
        wait_for(lambda: http_ok(f"http://127.0.0.1:{PORTS['minio']}/minio/health/live"), "MinIO", 60)

        status("API ve işçiler başlatılıyor…")
        celery = [py, "-m", "celery", "-A", "app.worker.celery_app"]
        launch(Svc("api", [py, "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", str(PORTS["api"])],
                   cwd=BACKEND))
        launch(Svc("review", [py, "-m", "uvicorn", "app.review_main:app", "--host", "127.0.0.1",
                              "--port", str(PORTS["review"])], cwd=BACKEND))
        # macOS'ta fork, Objective-C ve torch ile güvenli değil: iki işçi de iş parçacığı havuzuyla çalışır.
        launch(Svc("worker", celery + ["worker", "-Q", "post,control", "--pool", "threads", "-c", "4",
                                       "-n", "worker@%h", "--loglevel=INFO"], cwd=BACKEND, stop_timeout=30))
        launch(Svc("worker-gen", celery + ["worker", "-Q", "gen", "--pool", "threads", "-c", "4",
                                           "-n", "gen@%h", "--loglevel=INFO"], cwd=BACKEND, stop_timeout=30))
        launch(Svc("beat", celery + ["beat", "--loglevel=INFO", "-s", str(HOME / "celerybeat-schedule")],
                   cwd=BACKEND))
        status("Panel hazırlanıyor (ilk açılışta veritabanı göçleri çalışır)…")
        wait_for(lambda: http_ok(f"http://127.0.0.1:{PORTS['api']}/healthz"), "API", 180)
        print(f"HG-READY {PANEL_URL}", flush=True)

        parent = os.getppid()
        while True:
            time.sleep(1)
            if os.getppid() != parent:          # Mac uygulaması kapandı ya da çöktü
                shutdown()
            for s in services:
                if s.alive():
                    continue
                now = time.time()
                s.restarts = [t for t in s.restarts if now - t < 120] + [now]
                if len(s.restarts) > 5:
                    print(f"HG-ERROR {s.name} sürekli kapanıyor (günlük: {HOME / 'logs' / (s.name + '.log')})",
                          flush=True)
                    shutdown()
                status(f"{s.name} kapandı (kod {s.proc.returncode}); yeniden başlatılıyor")
                time.sleep(2)
                s.start(env)
                PIDS.write_text(json.dumps([x.proc.pid for x in services if x.proc]))
    except SystemExit:
        if not stopping:
            for s in reversed(services):
                s.stop()
            PIDS.unlink(missing_ok=True)
        raise


# ---------- yardımcı komutlar ----------

def fetch_models() -> None:
    prepare()
    env = service_env()
    env.pop("HF_HUB_OFFLINE")
    env.pop("TRANSFORMERS_OFFLINE")
    models = str(HOME / "models")
    for args in ([models], [models, "--warm"]):
        r = subprocess.run([str(PY), "scripts/fetch_models.py", *args], cwd=BACKEND, env=env)
        if r.returncode:
            die("Kalite modelleri indirilemedi")
    status("Kalite modelleri hazır")


def main() -> None:
    cmd = sys.argv[1] if len(sys.argv) > 1 else "run"
    if cmd == "run":
        run()
    elif cmd == "env":
        prepare()
        e = service_env()
        for k in sorted(e):
            if k in INFRA_KEYS or k.startswith(("HG_", "HF_", "PATH")):
                print(f"{k}={e[k]}")
    elif cmd == "fetch-models":
        fetch_models()
    elif cmd == "import-docker":
        prepare()
        r = subprocess.run([str(PY), str(RUNTIME / "import_docker.py"), *sys.argv[2:]], cwd=BACKEND,
                           env=service_env())
        sys.exit(r.returncode)
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main()
