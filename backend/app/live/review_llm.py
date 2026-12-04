"""ÜCRETLİ: Claude bir klibin karelerini değerlendirir. Her çağrı önce `guard("anthropic_api_key")` çağırır ve bütçe
rezervasyonundan geçer (tahmin rezerve edilir, gerçek bedel yanıtın belirteç kullanımından yazılır). Filmin ya da sekansın
kalan bütçesi tahmine yetmiyorsa rezervasyon denenmez: yorum yüzünden üretim donmaz. İzin penceresi sormaz: her klibin
kontrol edilmesi yönetmenin kalıcı kararıdır (2026-12-04; budget/consent.py). `anthropic` paketi yalnızca fonksiyon içinde
yüklenir. İstem, kareler ve yanıtın denetimi `app.quality.clip_review`'dadır.

Model ve çaba Ayarlar'dan (REVIEW_MODEL; REVIEW_EFFORT: şüpheli anlara ikinci bakışın çabası). Düşünme uyarlamalıdır (modelin varsayılanı); yanıt JSON şemasıyla
sınırlıdır; ret durumunda sunucu tarafı yedek model devreye girer."""
import json

from sqlalchemy import text

from app.budget import history, killswitch, pricing
from app.config import settings
from app.engine.providers import TransientError
from app.live import guard, require_package
from app.live.assistant_llm import FALLBACK_BETA, usage_usd
from app.live.translate_llm import FALLBACK_MODELS

LABEL = "anthropic:clip_review"
MAX_OUTPUT_TOKENS = 8000


def _remaining(project_id: str, scene_id: str) -> float:
    """Filmin kalan bütçesi; çekimin sekansında tavan varsa onun kalanı daha azsa o."""
    from app.db import session_scope
    with session_scope() as s:
        film = s.execute(text("SELECT budget_limit_usd - spent_usd - reserved_usd FROM projects WHERE id = :p"),
                         {"p": project_id}).scalar()
        cap = s.execute(text("""SELECT q.budget_cap_usd - q.spent_usd - q.reserved_usd FROM sequences q
                                JOIN scenes c ON c.sequence_id = q.id WHERE c.id = :s AND q.budget_cap_usd IS NOT NULL"""),
                        {"s": scene_id}).scalar()
    return float(film if cap is None else min(film, cap))


def ask(project_id: str, scene_id: str, variation_id: str, system: str, content: list[dict], input_tokens: int, schema: dict,
        effort: str) -> dict:
    """Tek bakış: {"answer": şemaya uyan sözlük, "model", "usd"}."""
    from app.quality.clip_review import OUTPUT_TOKENS, ReviewSkipped
    api_key = guard("anthropic_api_key")
    require_package("anthropic")
    import anthropic                                   # ücretli paket: yalnızca fonksiyon içinde
    model = settings.review_model
    estimate = pricing.estimate_llm(input_tokens, OUTPUT_TOKENS, model=model)
    remaining = _remaining(project_id, scene_id)
    if remaining < estimate:
        raise ReviewSkipped(f"Kalan bütçe ({max(remaining, 0):.2f} $) yorumun tahminine ({estimate:.2f} $) yetmiyor.")
    output = {"effort": effort, "format": {"type": "json_schema", "schema": schema}}
    extra = {"betas": [FALLBACK_BETA], "extra_body": {"fallbacks": "default"}} if model.startswith(FALLBACK_MODELS) else {}
    client = anthropic.Anthropic(api_key=api_key, max_retries=3)
    try:
        with killswitch.spend(project_id, estimate, LABEL, scene_id=scene_id, variation_id=variation_id) as charge:
            resp = client.beta.messages.create(model=model, max_tokens=MAX_OUTPUT_TOKENS, system=system,
                                               messages=[{"role": "user", "content": content}], output_config=output, **extra)
            tokens_in, tokens_out, usd = usage_usd(resp.usage, model)
            history.step(resp.model, resp.id, input_tokens=tokens_in, output_tokens=tokens_out, purpose="clip_review")
            charge.actual = usd                        # yanıt kullanılamasa da bedeli işlenir
    except (anthropic.RateLimitError, anthropic.InternalServerError, anthropic.APIConnectionError) as e:
        raise TransientError(f"Claude API geçici olarak yanıt vermedi: {e}") from e
    if resp.stop_reason != "end_turn":
        raise ReviewSkipped(f"Claude bu klip için yorum yazmadı ({resp.stop_reason}).")
    return {"answer": json.loads(next(b.text for b in resp.content if b.type == "text")), "model": resp.model,
            "usd": float(usd)}
