"""Filmin birleşme durumu (final ve kaba kurgu ayrı): Redis'te proje ve tür başına tek kayıt.

Kurgu ekranında her değişiklik bir birleştirme ister ve bir montaj başladığı andaki kurguyu kullanır. Bundan üç kural çıkar:
  - Son istekten sonra başlamış bir montaj bütün istekleri kapsar; kuyrukta bekleyen diğerleri çalışmadan biter (begin).
  - Önce başlayıp geç biten montaj, sonrakinin filminin üstüne yazmaz: yönetmenin son değişikliği kaybolmaz (claim).
  - Panel filmin güncellenmekte olduğunu, neden birleşemediğini ya da bitmemiş çekimleri beklediğini gösterir (view)."""
import time
import uuid

from app.budget import killswitch

KEY = "hg:film:{}:{}"                # proje, tür
KINDS = ("final", "draft")
TTL_S = 30 * 86400
STALLED_S = 1800                     # bu süredir bitmeyen montaj: worker durmuş ya da iş kaybolmuş olabilir

BEGIN = """
local s = redis.call('HMGET', KEYS[1], 'requested_at', 'started_at', 'task')
if ARGV[3] == '0' and s[1] and s[2] and tonumber(s[2]) >= tonumber(s[1]) and s[3] ~= ARGV[2] then return 0 end
redis.call('HSET', KEYS[1], 'started_at', ARGV[1], 'task', ARGV[2])
redis.call('EXPIRE', KEYS[1], ARGV[4])
return 1"""
FINISH = """
local done = redis.call('HGET', KEYS[1], 'done')
if done and tonumber(done) > tonumber(ARGV[1]) then return 0 end
redis.call('HSET', KEYS[1], 'done', ARGV[1], 'error', ARGV[2])
return 1"""


def requested(project_id: str, kind: str) -> None:
    """Kuyruğa almadan hemen önce: bu andan önce başlamış bir montaj isteği kapsamaz."""
    key = KEY.format(project_id, kind)
    killswitch.r().hset(key, "requested_at", time.time())
    killswitch.r().expire(key, TTL_S)


def held(project_id: str, kind: str) -> None:
    """Kurgu değişti ama bitmemiş çekim var: film kendiliğinden birleştirilmedi (eksik kurgu üretilmez)."""
    key = KEY.format(project_id, kind)
    killswitch.r().hset(key, "held_at", time.time())
    killswitch.r().expire(key, TTL_S)


def begin(project_id: str, kind: str, task_id: str | None, force: bool = False) -> float | None:
    """Montajın başlangıcı. Son istekten sonra başka bir montaj başlamışsa None: o, bu isteği de kapsıyor. Worker çöküp
    aynı görev yeniden teslim edilirse (aynı task_id) ve elle birleştirmede (force) her zaman başlar."""
    now = time.time()
    ok = killswitch.r().eval(BEGIN, 1, KEY.format(project_id, kind), now, task_id or uuid.uuid4().hex, int(force), TTL_S)
    return now if ok else None


def finished(project_id: str, kind: str, started: float, error: str = "") -> None:
    killswitch.r().eval(FINISH, 1, KEY.format(project_id, kind), started, error)


def claim(project_id: str, kind: str, started: float) -> bool:
    """Film projeye yazılabilir mi: kurguyu daha sonra okumuş bir montajın filmi yazılmadıysa evet. Proje satırı kilitliyken
    çağrılır."""
    key = KEY.format(project_id, kind)
    if started < float(killswitch.r().hget(key, "written") or 0):
        return False
    killswitch.r().hset(key, "written", started)
    killswitch.r().expire(key, TTL_S)
    return True


def view(project_id: str, kind: str) -> dict:
    """Panel: updating (since: son isteğin zamanı), error (son montajın hatası), waiting (son değişiklik bitmemiş çekim olduğu
    için filme girmedi)."""
    s = killswitch.r().hgetall(KEY.format(project_id, kind))
    asked = max(float(s.get("requested_at") or 0), float(s.get("started_at") or 0))
    updating = asked > float(s.get("done") or 0)
    error = None if updating else s.get("error") or None
    if updating and time.time() - asked > STALLED_S:
        updating, error = False, "Birleştirme başladı ama bitmedi (worker durmuş olabilir)"
    return {"updating": updating, "since": asked if updating else None, "error": error,
            "waiting": float(s.get("held_at") or 0) > asked}


def forget(project_id: str) -> None:
    killswitch.r().delete(*(KEY.format(project_id, k) for k in KINDS))
