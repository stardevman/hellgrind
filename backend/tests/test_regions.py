"""İzinli bölge listesi (vast.ai): yalnızca açıkça onaylanmış veri merkezleri ve ülkeler; yasaklı topraklar ve konumu
bilinmeyenler hiçbir zaman. Ağ yok."""
import pytest

from app.config import settings
from app.core import regions


@pytest.mark.parametrize("geo", ["Puerto Rico, PR", "San Juan, Puerto Rico, US", "Puerto Rico, US", "Guam, GU",
                                 "St. Thomas, VI", "Pago Pago, AS", "Saipan, MP", "Wake Island, UM",
                                 "Canary Islands, IC", "Tenerife, Canarias, ES", "Cayenne, GF", "Saint-Denis, RE",
                                 "Guadeloupe, GP", "Martinique, MQ", "Mayotte, YT", "Saint-Martin, MF",
                                 "Ponta Delgada, Azores, PT", "Funchal, Madeira, PT", "Texas, US", "Bavaria, DE",
                                 "Seoul, KR", "London, GB", None, "", "Somewhere"])
def test_forbidden_and_unknown_locations_are_never_accepted(geo, monkeypatch):
    monkeypatch.setattr(settings, "h3_allow_nordic", True)
    assert regions.location_allowed(geo) is False


def test_only_approved_countries_are_accepted(monkeypatch):
    assert regions.location_allowed("Quebec, CA") and not regions.location_allowed("Oslo, NO")
    assert not regions.location_allowed("Istanbul, TR")                 # izinli listede değil (yasaklı da değil)
    monkeypatch.setattr(settings, "h3_allow_nordic", True)
    assert regions.location_allowed("Oslo, NO") and regions.location_allowed("Reykjavik, IS")
    # Kanada'da bile yasaklı toprak adı geçiyorsa reddedilir (yanlış etiketli teklif)
    assert not regions.location_allowed("Puerto Rico, CA")
