from celery import Celery
from celery.signals import task_postrun, task_prerun, worker_process_init
from kombu import Queue

from app.config import settings

celery = Celery("hellgrind", broker=settings.redis_url, include=["app.worker.tasks"])

celery.conf.update(
    task_ignore_result=True,
    task_acks_late=True,                 # worker çökerse görev kuyruğa geri döner
    task_reject_on_worker_lost=True,
    worker_prefetch_multiplier=1,
    task_track_started=True,
    task_queues=[Queue("gen"), Queue("post"), Queue("control")],
    task_default_queue="control",
    task_routes={
        "hg.generate_scene": {"queue": "gen"},
        "hg.override_full": {"queue": "gen"},
        "hg.more_candidates": {"queue": "gen"},
        "hg.motion_test": {"queue": "gen"},
        "hg.studio_image": {"queue": "gen"},        # görsel stüdyosu
        "hg.storyboard_scene": {"queue": "gen"},
        "hg.end_board_scene": {"queue": "gen"},
        "hg.complete_draft": {"queue": "gen"},      # Seedance taslağını 1080p'ye tamamlama (ücretli)
        "hg.upscale_clip": {"queue": "gen"},        # upscale (ücretli)
        "hg.lipsync_scene": {"queue": "post"},
        "hg.grade_scene": {"queue": "post"},
        "hg.mux_scene": {"queue": "post"},
        "hg.voice_temp": {"queue": "post"},
        "hg.voice_check": {"queue": "post"},         # ses denetimi (yerel Duyu-small)
        "hg.assemble_animatic": {"queue": "post"},
        "hg.qc": {"queue": "post"},
        "hg.delivery_package": {"queue": "post"},
        "hg.continuity": {"queue": "post"},
        "hg.auto_match": {"queue": "post"},
        "hg.write_prompt": {"queue": "control"},     # sahne istemi yazıcı (LLM; ücretli, kısa)
        "hg.assemble_timeline": {"queue": "post"},
        "hg.*": {"queue": "control"},
    },
    broker_transport_options={"visibility_timeout": 6 * 3600},
    timezone="UTC",
    beat_schedule={
        "budget-watchdog": {"task": "hg.watchdog", "schedule": 30.0},
        "reap-stale-reservations": {"task": "hg.reap_stale", "schedule": 300.0},
    },
)


@worker_process_init.connect
def _reset_db_pool(**_):
    # Fork sonrası ebeveynden kalan bağlantıları paylaşma
    from app.db import engine
    engine.dispose(close=False)


@task_prerun.connect
def _refresh_config(**_):
    # Panelden değişen ücretli servis ayarları (.env) her görevden önce tazelenir: worker yeniden başlatılmaz.
    from app import runtime_config
    runtime_config.refresh_if_changed()


@task_prerun.connect
def _translation_billing(args=None, kwargs=None, **_):
    # Projesi belli görevlerde eksik çeviriler o projenin bütçesinden yapılır (hermes/translate.py). Üretim zincirleri
    # projeyi adıyla (project_id=...), tek görevler ilk argüman olarak gönderir: ikisine de bakılır.
    from app.hermes import translate
    project = (kwargs or {}).get("project_id") or (args[0] if args else None)
    if isinstance(project, str) and len(project) == 36:
        translate.begin(project)


@task_postrun.connect
def _translation_billing_end(**_):
    from app.hermes import translate
    translate.end()
