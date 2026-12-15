# Hell Grind — Otonom AI Animasyon Fabrikası

Senaryodan film üreten otonom bir animasyon hattı. Bu aşamada hattın **tamamı yerel ve ücretsiz** bileşenlerle çalışır: hiçbir ücretli servis çağrılmaz, hiçbir kredi kartı gerekmez. Üretim, bir kontrol paneliyle izlenir ve yönetilir. Uzun vadeli hedef 90 dakikalık bir filmdir.

![Kontrol paneli](docs/panel.png)

## Neler yapar

1. **Senaryoyu okur.** Standart senaryo biçimini (sahne başlığı, konuşan karakter, aksiyon) kural tabanlı ayrıştırıcıyla çekimlere böler. Her çekim için kamera, duygu, süre ve aksiyon yoğunluğu çıkarır.
2. **Eksik referansla üretmez.** Model eksik bilgiyi uydurur: çekimde geçen her karakter, mekân ve nesnenin onaylı ve kilitli bir referansı yoksa o çekim *engellenir* ve hiçbir şey harcanmaz. Referanslar *Varlıklar* sayfasında yüklenir, kısa bir hareket testinden geçer ve yönetmen onayıyla kilitlenir.
3. **Tek bir stil dili kullanır.** Işık dili, hareket tarzı ve render kuralları projenin sürümlü *stil kılavuzundan* gelir ve her çekimin prompt'una aynı ifadeyle eklenir. Kılavuz değişince önce hangi çekimlerin yeniden üretileceği ve kaça mal olacağı gösterilir; yönetmen onaylamadan hiçbir şey üretilmez.
4. **Önce storyboard, sonra kaba kurgu.** Her çekimin storyboard karesi yönetmen onayından geçer (istenirse zorunlu). Taslak geçiş yalnızca test turuyla filmin kaba kurgusunu çıkarır; yalnızca zayıf bulunan çekimler tam turla iyileştirilir.
5. **Her çekim için yöntem seçtirir.** Çekim yapay zekâyla üretilebilir, bir previs (3D taslak) rehberinden çıkarılabilir ya da dışarıda bitirilip yüklenebilir. Üretilen klipler elle düzeltilip yeniden yüklenebilir; orijinal korunur.
6. **Çekimleri üretir.** Varsayılan olarak her çekim için **tek aday** üretir. Skor düşükse (kalite kapısından kaldıysa) kendiliğinden yeni aday üretmez: Kurgu sayfasındaki denetçi "Yeni aday üreteyim mi?" diye sorar, kaç aday istendiğine göre tahmini ek maliyeti ve kalan bütçeyi gösterir; yeni adaylar yalnızca onayla üretilir ve en yüksek skorlu olan kurguya girer (önceki aday silinmez). Proje ayarı `candidate_mode: "multi"` eski akışı açar: önce hızlı bir *test turu*, sonra dalgalar halinde *tam tur*. Ücretsiz modda klipler yerel bir prosedürel motorla çizilir; ücretli modda taslak **MiniMax H3 Max**, final **Seedance 2.5** ile fal.ai'de üretilir (kendi barındırdığımız MiniMax H3 kapalıdır).
7. **Kalite kontrolünden geçirir.** Siyah ya da donmuş klipleri gerçek FFmpeg filtreleriyle bulur, eşiği geçemeyeni anında eler ve geriye en iyi birkaç klibi *rafine havuz* olarak bırakır.
8. **Rengi ve sürekliliği denetler.** Film geneli bir LUT ve çekim bazında renk ayarı uygular; ardışık çekimler arasındaki renk sıçramalarını bulur ve tek tıkla uygulanabilir bir düzeltme önerir.
9. **Sesi ve montajı yapar.** Türkçe geçici konuşma (yerel Okur modeli; yedek espeak-ng), sesin replikle uyuştuğunun denetimi (yerel Duyu-small), diyalog altında müziğin kısılması, ses seviyesi dengeleme.
10. **Filmi birleştirir.** Hazır sahneleri sekanslarına göre sırayla tek videoda toplar. Müzik sekans düzeyindedir ve çekimler arasında kesilmeden akar. Tıklanabilir bir kesme listesi üretir.
11. **Yönetmenin zevkini kaydeder.** Her seçim, eleme, iyileştirme işareti ve onay bir *kürasyon olayı* olarak saklanır; *Teslim* sayfasının raporu aynı kaliteye kaç üretimle ulaşıldığını gösterir, film DaVinci Resolve ya da Premiere'e EDL, OpenTimelineIO ya da çekim paketi olarak aktarılır.
12. **Parayı korur.** Her çağrı önce bütçeden rezervasyon alır. Limit aşılacaksa proje anında donar (Kill-Switch). Ücretsiz modda harcama, gerçek sağlayıcı fiyatlarıyla *sanal* olarak tutulur.

Bir şeyi değiştirdiğinizde yalnızca etkilenen aşamalar yeniden çalışır:

| Değişen girdi | Yeniden çalışanlar | Görüntü motoru |
|---|---|---|
| İstem, kamera, motor, süre, karakter sürümü, bir varlığın referansı ya da etkin stil kılavuzu | Storyboard karesi, görüntü, ses, montaj | çağrılır |
| Bir diyalog satırı | Ses ve montaj | çağrılmaz |
| Küratör rafine havuzdan başka bir klip seçer | Ses ve montaj | çağrılmaz |
| Rafine #1 elle düzeltilir (revizyon yüklenir) ya da orijinaline dönülür | Ses ve montaj | çağrılmaz |
| Dış çekim yüklenir | Ses ve montaj | çağrılmaz, harcama yok |
| Çekimin renk ayarı ya da film LUT'u | Renk ve montaj | çağrılmaz |
| Bir çekime özel müzik ya da seviyesi | Yalnızca montaj | çağrılmaz |
| Sekans ya da film müziği, bestecinin stem'i | Yalnızca film birleştirme | çağrılmaz |
| Hiçbiri | Hiçbiri | çağrılmaz |

## Gereksinimler

- Docker ve Docker Compose
- Boş portlar: `8000` (panel ve API), `9000` ve `9001` (MinIO), `5555` (Flower), `5433` (PostgreSQL), `6379` (Redis)

FFmpeg, espeak-ng, yazı tipleri, ses modelleri (Okur, Duyu-small) ve kalite skorlayıcısının modelleri Docker imajının içindedir; makinenize bir şey kurmanız
gerekmez. İmaj, gerçek kalite skorlayıcısı (CPU'luk torch ve ~1,5 GB model) yüzünden ~3,4 GB'tır; ilk kurulum modelleri
indirir. Skorlayıcısız hafif imaj (~0,9 GB; yalnızca sahte skorla ücretsiz mod): `docker compose build --build-arg QUALITY=0`.

## Kurulum

```bash
cp .env.example .env          # varsayılanlar ücretsizdir; ücretli anahtarlar boş kalır
docker compose up -d --build  # tüm servisleri derler ve başlatır
curl localhost:8000/healthz   # {"ok":true,"dry_run":true}
```

Servisler: `postgres`, `redis`, `minio`, `api`, `review` (müşteri inceleme uygulaması, 8100; dışarıya yalnızca bu açılır), `worker` (montaj, ses, kontrol), `worker-gen` (üretim: tek süreç, iş
parçacığı havuzu; kalite skorlayıcısı ~3,6 GB bir kez yüklenir), `beat`, `flower`. Veritabanı şeması ilk açılışta kurulur; sonraki şema değişiklikleri API açılışında `backend/migrations/*.sql` dosyalarından, veritabanı silinmeden uygulanır.

| Adres | Ne |
|---|---|
| http://localhost:8000 | Kontrol paneli (Next.js; `/panel/`) |
| http://localhost:8000/docs | API belgeleri |
| http://localhost:9001 | MinIO konsolu (kullanıcı `minio`, parola `minio12345`) |
| http://localhost:5555 | Flower (görev kuyruğu) |

### Mac uygulaması (DMG, Docker'sız)

Panel, Docker gerektirmeyen bir Mac uygulaması olarak da kurulur (Apple silikonu, macOS 13+). **Hell Grind.app** bütün hattı
içinde taşır (`Contents/Resources/runtime`): Python 3.12 ve backend paketleri (torch dahil), PostgreSQL 16, Valkey (Redis
uyumlu), MinIO, FFmpeg/ffprobe, DejaVu yazı tipleri, derlenmiş panel ve ses modelleri (Okur, Duyu-small).

- **Servisler:** `runtime/hgctl.py` başlatır ve izler (Postgres, Valkey, MinIO, API, inceleme uygulaması, iki Celery işçisi
  iş parçacığı havuzuyla, beat); çöken servisi yeniden başlatır, uygulama kapanınca hepsini düzgün kapatır. Yalnızca
  127.0.0.1'de dinlerler; Docker kurulumuyla çakışmasın diye portlar farklıdır (panel `http://localhost:8700/panel/`,
  Postgres 54329, Valkey 63799, MinIO 9700).
- **Veri:** `~/Library/Application Support/Hellgrind/native` (veritabanı, depo, `.env`, `pricing.yaml`, modeller, günlükler).
  `.env` yoksa `.env.example`'dan ücretsiz modla oluşur; paket hiçbir zaman `.env` taşımaz.
- **Docker'dan aktarım:** *Hat › Docker'daki Projeleri Aktar…* `make up` ile çalışan kurulumun veritabanını (localhost:5433) ve
  MinIO'sunu (localhost:9000) salt okunur kopyalar (`runtime/import_docker.py`); iki tarafta da bulunan sütunlar aktarılır.
- **Kalite modelleri** (~3,6 GB) pakete girmez: *Hat › Kalite Modellerini İndir…* (ücretsiz modda gerekmez).
- **Derleme:** GitHub'da **Actions › mac-app** (PR'da kendiliğinden ya da *Run workflow*): Apple silikonlu macOS makinesinde
  çalışma ortamını derler, uygulamanın içinden hattı başlatıp duman testini koşar, DMG'yi Artifacts'e yükler. Yerelde `make dmg`.
- **İmza:** ad-hoc (Apple Developer hesabı yok). İlk açılışta *Sistem Ayarları › Gizlilik ve Güvenlik › Yine de Aç* gerekir
  (DMG'deki `Önce oku.txt`). *Hat › Sunucuya Bağlan…* başka bir bilgisayardaki Hell Grind'i açar.
- espeak-ng pakette yoktur: konuşma Okur ile (ya da ElevenLabs), Okur yoksa yapay tonla yapılır.

## Kullanım

Panel DaVinci Resolve'un düzenini izler: çalışma alanı en üstten başlar, bütün denetimler tek **alt banttadır**. Solda
ev simgesi ve proje (dizi bölümüyse `Dizi › Sezon › Bölüm` kırıntısı). Ev simgesi ya da proje adı **Proje yöneticisini**
açar (diziler sezon sezon, bağımsız filmler, "Yeni film", "Yeni dizi", sezon başına "Yeni bölüm", açık projeyi diziye
bağlama ve silme); hiç proje yokken bu ekran kendiliğinden açılır. Sezon ve bölüm parçaları kendi menülerini yukarı açar. Ortada küçük simgeli sayfalar; sağda
üretimi durdurma / devam ettirme simgesi (Kill-Switch; durdurmak onay ister) ve **Ayarlar** (dişli).
Bütçe (harcanan, ayrılan, kalan ve yumuşak sınır), çalışma modu ve skor rozeti **Ayarlar › Bütçe ve durum** bölümündedir;
ücretli mod açıkken dişlide kırmızı nokta görünür. Sayfalar bir sıra değil **menüdür**: Senaryo, Ses, Stil,
Görsel, Varlıklar, Storyboard, Kurgu, (yönetici modunda Karşılaştır), Renk, Teslim (<kbd>Shift</kbd>+<kbd>1</kbd>…<kbd>9</kbd>,
onuncu sayfa <kbd>Shift</kbd>+<kbd>0</kbd>). Her
sayfa her an açılır; yalnızca çekim
gerektirenler senaryo işlenene dek kapalıdır. Simgenin köşesindeki rozet sayfanın özetidir (kilitli varlık, onaylı kare,
hazır ya da engelli çekim, renk sıçraması, film); nokta o sayfada bekleyen bir iş olduğunu söyler (kırmızı engelleyici,
amber uyarı, gri sıradan).

Alt bantta Yapılacaklar ya da Sıradaki düğmesi yoktur; bekleyen işler sekmelerdeki rozet ve noktalarla görünür. Eksikler arka planda dört üretim grubuna göre hesaplanır (`frontend/src/lib/steps.ts`):

| Grup | Sayfalar | Eksik sayılanlar |
| --- | --- | --- |
| Hazırlık | Senaryo, Ses, Stil, Varlıklar | senaryo işlenmemiş; çekimlerdeki varlıklar kilitsiz; stil kılavuzu etkin değil; ses-önce açıksa kilitsiz sekans |
| Onay | Storyboard | onaysız kare (proje ayarı kare onayını zorunlu kılıyorsa) |
| Üretim | Kurgu, Karşılaştır | engelli, plan onayı ya da inceleme bekleyen çekim; bitmemiş çekim; çözülmemiş müşteri notu |
| Bitirme | Renk, Teslim | renk sıçraması; birleştirilmemiş film; kalan QC kontrolü; eksik hak zinciri belgesi |

Alt bandın sağındaki **Ayarlar** düğmesi herkese açıktır; Ayarlar'ın **Kullanıcı ve yönetici** bölümü modu seçer. **Kullanıcı modu** son kullanıcı içindir: her sayfada yalnızca
filmi yapmak için gerekenler (senaryo, varlık onayı, storyboard, kurgu, renk, teslim, bütçe ve **Üretimi durdur**) kalır.
**Yönetici modu** bütün ayrıntıları açar: **Ayarlar** (ücretli servisler, anahtarlar, model ve uç noktalar, çalışma modu,
fiyat tablosu), **Geçmiş** (servis çağrıları ve harcama, alt banttaki makbuz simgesi), mod ve kalite skoru rozetleri, motor ve plan ayrıntıları, mevcut
projenin üretim yoğunluğu, Seedance tamamlama ve upscale, elle düzeltme ve Karşılaştır sayfası.

Yönetici modu `.env`'deki `ADMIN_PASSWORD` ile korunur: tanımlıysa **Yönetici** seçeneği şifre sorar ve Ayarlar ile Geçmiş uçları
(`/api/settings*`, `/api/history*`) sunucuda da şifresiz reddedilir (401). Giriş 12 saat geçerli, HttpOnly bir çereze yazılır;
**Kullanıcı** seçeneğine dönmek oturumu kapatır, şifre değişince bütün oturumlar düşer (yeniden başlatma gerekmez). 15 dakikada 10
hatalı denemeden sonra giriş geçici olarak kilitlenir. Şifre panelden yazılamaz; `.env`'i elle düzenleyin. Boşsa yönetici
modu şifresiz açılır: yalnızca kendi makinenizde kullanın. Seçilen mod tarayıcıda hatırlanır.

Rehber turu ilk açılışta kendiliğinden başlar: sayfa menüsünü, Proje yöneticisini, sayfaları, Ayarlar'daki bütçe bölümünü ve Ayarlar düğmesini sırayla gösterir
(<kbd>←</kbd> <kbd>→</kbd> ile gezilir, <kbd>Esc</kbd> kapatır). Alt banttaki **Rehberler** (?) düğmesi turu yeniden açar.

**Kitaptan çizgi film rehberi** (Rehberler › Kitaptan çizgi film): kitap sayfaları ve hazır seslerle (anlatım, müzik,
efekt) baştan sona bir bölüm. Rehber ekranı kapatmaz; uygulama kullanılırken açık kalır, gerçek düğmeleri sırayla
vurgular, her adımın durumunu (yapıldı / bekliyor) gösterir ve kaldığı adımı hatırlar. Akış: yönetici modu ve
`VIDEO_INPUT_MODE=keyframe` → yeni proje → Senaryo'da her sayfa için ayrı bir **SAHNE** (yer: KİTAP;
konuşma yok, yalnızca karede açıkça görünen karakterler **KARAKTER** düğmesiyle) → karakterlere kitaptan durağan referans,
onay ve kilit → çekimlerden mekân bağını kaldırma → her çekime kitap sayfasını kırpmadan **ilk kare** olarak yükleme →
"Yeni sahne" geçişi, süre, model sesi kapalı → üretim ve aday seçimi → Ses › **Anlatım ve dış sesler**'den hazır
sesleri yükleme → filmi birleştirme ve dışa aktarma. Anlatım kanalı (`kind=dialogue`, yalnızca yüklenen dosya) filmde
müziği sidechain ile kısar ve teslim paketinde diyalog stem'ine girer; hiçbir çekim yeniden üretilmez.

Görünüm adres çubuğunda tutulur (proje, sayfa, çekim, varyasyon, karşılaştırılan adaylar, varlık): bağlantıyı paylaşınca
aynı görünüm açılır.

1. **Senaryo** sayfası: henüz proje yoksa **Yeni proje** formu açılır: proje adı ve sanal bütçe (20 USD gelir). Üretim
   yoğunluğu sorulmaz; yeni proje *Önizleme* ön ayarıyla açılır (çoklu aday modunda en çok 4 test ve 8 tam klip), sonradan
   yönetici modunda Ayarlar › **Üretim ayarları**'ndan değişir. Senaryo, yanındaki **etkileşimli düzenleyiciye** yazılır:
   - Ne olduğunu düz paragraflarla yazın; her paragraf bir çekimdir. <kbd>Enter</kbd> yeni paragraf açar, paragrafın başında
     <kbd>Backspace</kbd> öncekiyle birleştirir, <kbd>⌘Z</kbd> / <kbd>⇧⌘Z</kbd> geri alır ve yineler.
   - Soldaki **Biçim** kutusunun düğmeleri imlecin olduğu paragrafa biçim ekler: **CUT TO:** (kesme; yeniden basınca kalkar), **SEKANS**,
     **SAHNE** (iç/dış, yer, zaman), **KONUŞMA** (kim, duygu, replik), **KARAKTER** ve **NESNE** (o çekimde görünenler;
     imleç sahne başlığındaysa sahnenin tamamında). Eklenen biçim metnin içinde düzenlenir, × ile kalkar; adlar, yerler ve
     duygular yazarken önerilir.
   - Biçimi bilen elle de yazabilir: `DIŞ. ORMAN - GECE`, `CUT TO:`, `# SEKANS: Yolculuk` ya da `KEREM` yazıp Enter'a basmak
     satırı biçime çevirir. Hazır senaryo yapıştırılınca bloklara ayrılır.
   - Sahneler birbirinden ayrılır: başlık *Sahne 12* gibi numaralı, gri bir şerittir ve ince bir çizgi sahnenin son
     paragrafına kadar iner. Sahnenin yeri ve zamanı isteğe bağlıdır; boş bırakılan başlık da yeni sahne açar.
   - Yarım kalan bir konuşma varsa üretim başlamaz; eksik yer düzenleyicide gösterilir.
   - Yazdıklarınız kendiliğinden taslak olarak saklanır (yalnızca bu tarayıcıda; yeni proje ve her proje için ayrı): başka
     sayfaya geçince, yenileyince ya da tarayıcı kapanınca kaybolmaz. Senaryo işlenince taslak silinir; **Taslağı sil** /
     **Değişiklikleri geri al** taslağı atar.
   **Senaryoyu işle ve üret**'e basınca Kurgu sayfası açılır. Açık projede soldaki kutuda yalnızca proje adı, bütçe ve (yönetici modunda)
   video motoru durur; kalan üretim ayarları **Ayarlar › Üretim ayarları**'ndadır.

   **İşlenmiş senaryoyu değiştirmek:** düzenleyici farkı işlenmiş senaryoya göre gösterir. Yeni paragraf yeşil çizgili ve *Yeni*
   etiketli, değişen sarı çizgilidir (yeni kelimeler boyalı, altında eski metin ve **Eskisine dön**), silinen kırmızıdır
   (**Geri getir**). Üstteki özet (*3 yeni · 1 değişti · 1 silindi*) sıradaki değişikliğe götürür. **Değişiklikleri işle** yalnızca
   bu çekimleri etkiler: çekimler sıraya göre değil metne göre eşlenir (`hermes/revise.py`), araya eklenen sahne diğerlerini
   kaydırmaz ve boştaki bir sonraki numarayı alır. Silinen paragrafın çekimi silinmez; filmden çıkar ve kendiliğinden
   üretilmez, metni geri yazılırsa ya da Kurgu'da **Filme geri al** denirse döner.
   Ücretli modda **Değişiklikleri işle** video üretmez: yalnızca ses ve montaj güncellenir, sonuçta *Video bekliyor:
   S002_SH01* gibi yeni ve metni değişen çekimler yazar; onları Kurgu'da seçip fiyatı yazan **Üret** düğmesiyle başlatırsın.
   Panelden eklenen anlatım replikleri senaryoyu yeniden işlemekle kapanmaz; yalnızca senaryodan silinen replik kapanır.
2. İlk seferde çekimlerin hepsi **Engellendi** durumundadır: karakterlerin (Kerem, Ayşe) ve mekânların (Terk Edilmiş
   Dökümhane, Çöken Köprü) henüz onaylı referansı yoktur. Denetçideki *Eksik referans* bağlantıları ilgili varlığa götürür.
3. **Varlıklar** sayfası (solda tür ve durum süzgeçleri, ortada varlık ızgarası, sağda seçili varlık):
   1. Referans yükleyin (karakter için 360° dönüş videosu, ifade sayfası ya da ses örneği; mekân ve nesne için durağan görsel).
      Elinizde dosya yoksa **Görsel stüdyosunda üret** ile Görsel sayfasında üretip beğendiğinizi atayın (aşağıya bakın)
      ya da **Yerel taslak üret** ile prosedürel motordan bir taslak referans çıkarın.
   2. **Durağanı onayla**.
   3. **Hareket testi üret**: kısa, düşük çözünürlüklü bir klip. Durağanda iyi görünen bir varlık hareket halinde bozulabilir;
      testi izleyin. Kusurlu (siyah ya da donmuş) test onaylanamaz, **Hareket testini yenile** ile yenisini üretin.
   4. **Hareket testini onayla**, sonra **Kilitle**. Hareket testi onaylanmadan varlık kilitlenemez.

   Ücretsiz modda hareket testi üretilmez: yerel çizici referans görselini kullanmaz, adlı bir siluet çizer ve varlık
   hakkında bir şey söylemez. Bu modda 3. ve 4. adımlar yoktur; durağanı onaylanan varlık doğrudan **Kilitle** ile
   kilitlenir (`LOCAL_MOTION_TEST=1` eski siluet testini geri açar).
   İsterseniz önce **Stil** sayfasında **Örnekle doldur** (altın saat ışığı, çizgi film hareketi, suluboya mekân + temiz 3D
   nesneler) ile ilk sürümü kaydedip etkinleştirin; hareket testleri de bu stille üretilir.
4. Hepsi kilitlenince **Varlıklar** sayfasında **Engellenen çekimleri yeniden dene**'ye basın. Üretim başlar.
5. **Kurgu** sayfası bir kurgu yazılımı gibidir:
   - Solda **çekim havuzu** (sekanslara göre, durum ve harcamayla) ve **olay akışı**.
   - **Anında dinleme:** izleyici **Film** modundayken ses eklemek, taşımak ya da düzeyini değiştirmek beklemeden duyulur; film arka
     planda yenilenir. Önizlemede zamanlama filmle aynıdır, düzeyler yaklaşıktır; dosyası olmayan otomatik müzik çalmaz.
   - Ortada **izleyici**: zaman kodu (24 kare/sn), kare kare ilerleme, döngü, sesi kapatma (yalnızca izlerken, filmi etkilemez); *Çekim*, *Film* ve *Kaba kurgu* kaynakları.
     Kısayollar: <kbd>Boşluk</kbd>/<kbd>K</kbd> oynat-duraklat, <kbd>J</kbd>/<kbd>L</kbd> bir saniye, <kbd>←</kbd>/<kbd>→</kbd>
     bir kare, <kbd>↑</kbd>/<kbd>↓</kbd> önceki/sonraki çekim.
   - İzleyicinin sağında dar bir sütunda seçili çekimin **adayları**: aynı çekim için üretilen klipler; filmde yalnızca
     biri oynar ve **filmde** etiketiyle yeşil çerçevelidir. Üzerine gelince izleyicinin üstünde büyük önizleme ve ayrıntı
     (sıra, skor, çözünürlük, seed) açılır. Bir adaya tıklayınca izleyicide oynar ve **Filmde kullan** düğmesi çıkar
     (yalnızca ses ve montaj yeniden çalışır); aday zaman çizelgesindeki çekimin üstüne de sürüklenebilir. Kullanıcı
     modunda elenenler gizlidir (**N elenen adayı göster** açar); yönetici modunda hepsi görünür: gri ve kırmızı çapraz
     çizgili kalite kontrolünde elendi, soluk havuza giremedi, mor ve nefes alan üretiliyor. Kazanan klibin parça bölme
     ayrıntısı ve havuzdaki taslak toplamı da yönetici modundadır.
   - Altta **zaman çizelgesi** (Premiere / CapCut düzeni): sekans bandı, üst görüntü izleri (V2, V3 …: görsel, video,
     metin), görüntü izi V1 (çekimler, film şeridiyle), A1 diyalog/anlatım, A2 müzik, A3 efekt ve **Ekle** menüsünden
     açılan kanallar (A4 …). Bir adayı çekimin üstüne bırakmak filmdeki klibi değiştirir; bilgisayardan dosya (video, görsel,
     ses) izlere sürüklenebilir. **Ekle** menüsü dosya, metin, işaretçi ve yeni kanalı tek yerde toplar. Ekle › Dosya ile eklenen görsel sabit bir çekimdir;
     onu canlandırmak için çekimin **Üret** sekmesinde *Videoda ne olsun?* kutusuna kısa bir tarif yazıp **Canlandır**'a bas
     (para harcanmaz), sonra Durağan / Hareketli seçip fiyatı yazan düğmeyle videoyu üret: video bu görselden başlar. H3 Max
     çekimlerinde düğmenin yanındaki yıldırım **H3 Max Turbo**'yu açar: yalnızca görselden başlayan videoda, yarı fiyatına
     (480p 0,025 $/sn); fiyat düğmede hemen güncellenir, seçmek tek başına yeniden üretim başlatmaz. Cetvele tıklamak filmi oraya sarar; film oynarken oynatma kafası
     çekimler üzerinde ilerler ve denetçi o çekime geçer. Düzenleme (hiçbiri görüntü üretmez, para harcamaz; yalnızca film
     yeniden birleşir, hepsi <kbd>Cmd/Ctrl</kbd>+<kbd>Z</kbd> ile geri alınır):
     - Klibi sürükle = taşı (izler arası da), kenarı sürükle = kırp, <kbd>Alt</kbd>+sürükle =
       kopyala, <kbd>Shift</kbd>+tık = çoklu seçim, <kbd>Delete</kbd> = sil. Sürüklenen klip
       kenarlara ve oynatma kafasına yapışır. Seçili klibin panelindeki **Böl** ya da <kbd>Cmd/Ctrl</kbd>+<kbd>K</kbd> klibi
       oynatma kafasında böler; başlıkta yalnızca geri al ve yinele durur. <kbd>Cmd/Ctrl</kbd>+<kbd>C</kbd>/<kbd>V</kbd>/<kbd>D</kbd>
       kopyala/yapıştır/çoğalt, <kbd>,</kbd> <kbd>.</kbd> bir kare kaydır (<kbd>Shift</kbd> ile 10),
       <kbd>M</kbd> işaretçi (çift tık: ad ve renk), <kbd>T</kbd> metin, <kbd>Cmd/Ctrl</kbd>+tekerlek ya da <kbd>=</kbd>/<kbd>-</kbd>
       yakınlaştır, <kbd>\</kbd> sığdır.
     - **V1**: çekimi sürükle = sırasını değiştir (başka bir sekansın ortasına bırakılan o sekansa katılır; senaryo yeniden
       işlenirse senaryodaki sıraya döner), kenarı sürükle = baştan/sondan kırp, kesmedeki elmas = **geçiş** (çapraz,
       siyahtan, beyazdan, dağılma, silme, kaydırma, daire, yakınlaşma; süreyle). Geçiş menüsünde bir geçişin üzerine
       gelince iki çekimin gerçek kareleriyle hemen oynar (montajın formülüyle: filmde de aynısı görünür). Tıklamak uygular, menü
       kapanır ve izleyici geçişi hemen, kesmeden bir saniye önceden oynatıp geçişten sonra durur; **Filmde izle** aynısını elle yapar. Denetçinin **Kurgu**
       sekmesi çekimin hızını (0,25×–4×), ses düzeyini/sessizliğini, kırpmasını ve giriş geçişini ayarlar.
     - **Film arka planda güncellenir:** kurguyu değiştiren her şeyden sonra (geçiş, kırpma, sıra, ses, metin; filmden
       çıkarılan ya da eklenen çekim, seçilen başka aday, renk) film kendiliğinden yeniden birleşir; yalnızca ilk film elle,
       **Teslim** sayfasında birleştirilir; Kurgu ekranında birleştirme düğmesi yoktur. Değişmeyen klipler yeniden kodlanmaz, art arda değişikliklerde yalnızca son kurgu birleşir. Başlıkta
       filmin durumu kısa bir yazıyla durur (*Film güncelleniyor*, *Film eski*, *Film birleştirilemedi*); tıklayınca Teslim
       açılır, nedeni orada birleştirme düğmesinin altında yazar. İzleyicide izlenen kare yerinde kalır. Film yenilenirken
       beklenmez: izleyici çekimlerin kliplerini zaman çizelgesinin son hâliyle (sıra, kırpma, hız, geçiş) oynatır, sesler,
       yazılar ve üst izdeki görseller de son hâlleriyle çalınır ve görünür (*canlı önizleme*; `lib/liveFilm.ts`). Henüz hiç
       birleştirilmemiş filmde de izleyicinin **Film** düğmesi böyle çalışır. Bitmemiş çekim
       yüzünden bekleyen değişiklik, son çekim bitince kendiliğinden filme girer.
     - İz başlığında, üzerine gelince, **göz** (üst iz gizlenir, filme girmez), **hoparlör** (izdeki kanallar susar; çekimlerin kendi sesi
       değişmez) ve **kilit** (iz düzenlenmez). Ses kliplerinde dalga biçimi görünür.
     - Seçili klibin özellikleri sağdaki panelde: zaman, süre, aç/kapat; seste ses düzeyi ve solmalar; görsel/videoda
       opaklık, ölçek, konum, döndürme, sığdır/doldur, solmalar; metinde yazı, boyut, renk, kalınlık, hizalama, kutu,
       kontur, gölge. Seçili görsel ya da metin izleyicide kutu olarak görünür: sürükle = konum, köşe = ölçek.
   - Sağda **denetçi**, dört sekmede. **Üret** tek başına yeterlidir: görsel (tıkla ya da üstüne bırak, hemen yüklenir),
     **Durağan** (kamera sabit, video aynı görselde biter) ya da **Hareketli** (serbest ilerler) ve tahmini fiyatı üstünde
     yazan tek düğme (**Videoyu üret**, klibi olan çekimde **Bu sahneyi baştan üret**). Üretimi engelleyen bir şey varsa
     düğmenin üstünde tek cümleyle nedeni yazar; görseli onaylı ama kilitlenmemiş varlıkta düğmenin yerine **Onaylı görselle
     devam et** gelir: projenin `asset_min_status` ayarını `still_approved` yapar (üretim başlatmaz). **Kurgu**: hız, ses düzeyi, kırpma,
     geçiş. **Ses**: diyalog ve **Müziği değiştir** (*Sekansın tamamı* sekans müziğini değiştirir, hiçbir çekim yeniden
     üretilmez; *Yalnızca bu çekim* çekime özel müzik koyar); **Sekans**: bütçe tavanı, film kanalları ve **Stem yükle**.
     **Ayrıntı**: video ayarları (çözünürlük, süre, model sesi), motor ve kamera hareketi, **İyileştir**, başlangıç karesi ve
     zincir, **Varlıklar** ve **Nesne bağla**, rafine havuz ve **Bunu kullan** (yalnızca ses ve montaj yeniden çalışır), renk
     bağlantısı, **Yöntem**. Yönetici modunda ayrıca koşul, uç nokta, referans numaraları, **Kuru çalıştır**, tamamlama ve
     upscale ile **Elle düzeltme**.
   Her eylemden sonra panel hangi aşamaların çalışacağını yazar.
6. **Karşılaştır** sayfası aynı çekimin 2–4 adayını yan yana, tek taşıma çubuğuyla **eşzamanlı** oynatır (denetçide
   **Adayları karşılaştır**; aday şeridinde <kbd>Shift</kbd>+tık ile istediğin klipleri seçebilirsin):
   - Varsayılan olarak rafine havuz açılır; üstteki şeritten elenenler dahil izlenebilen her aday eklenip çıkarılabilir.
   - **Izgara** ya da **Perde (1 ↔ 2)**: iki adayı üst üste koyup kaydırılabilir bir perdeyle karşılaştırır.
   - Kare kare ilerleme (<kbd>←</kbd> <kbd>→</kbd>, <kbd>Shift</kbd> ile 1 sn), <kbd>Boşluk</kbd> oynat/duraklat, 0,25×–1× hız,
     döngü; <kbd>1</kbd>–<kbd>4</kbd> bir adayı tek başına büyütür.
   - Ölçüm tablosu birleşik skoru (gerçek skorlayıcıyla stil, tarif ve yüz uyumunu da) yan yana koyar, her satırda öndekini
     işaretler ve farkı yazar. Havuzdaki bir aday **Bunu kullan** ile seçilir; seçim kürasyon kaydına düşer.
7. **Renk** sayfası: seçili çekimin önce/sonra görüntüsü (**Bu çekim**) ya da önceki çekimle yan yana (**Geçiş**),
   kaydırıcılarla pozlama, kontrast, doygunluk, gama ve sıcaklık (çift tık nötre döndürür; kaydırıcılar yalnızca önizlemeyi
   değiştirir, **Rengi uygula** çekimi yeniden renklendirip montajlar), film LUT'u ve **Sürekliliği denetle**. Süreklilik,
   aynı sekansta art arda gelen çekimlerin orta karelerini karşılaştırır; eşik ΔL 3 ya da ΔE 4, kamera değişiminde 1,5 kat,
   yeni sahne başlığında 2 kat gevşek (mekân değişince farklı görünüm beklenir). Her sıçrama sade dille anlatılır (sonraki
   çekim daha koyu/açık, sıcak/soğuk ya da tonu farklı) ve üç adımla çözülür: **Geçişi göster** (iki kare yan yana),
   **Öneriyi dene** (öneri kaydırıcılara yüklenir, uygulanmaz), **Rengi uygula** ya da **Öneriyi uygula**. Alttaki klip
   şeridinde sıçramalar kırmızı çentikle işaretlidir. Üretim durdurulmuşken renk uygulanamaz; sayfa bunu söyler.
8. **Teslim** sayfası: **Tamamlanan N sahneyi birleştir** (ya da kaba kurgu), film ve kesme şeridi; dışa aktarma kuyruğu (EDL,
   OpenTimelineIO, çekim paketi, storyboard PDF'i, kürasyon kaydı) ve verimlilik raporu.
9. Alt banttaki **Üretimi durdur** simgesi Kill-Switch'tir (önce onay sorar): kuyruktaki işler iptal olur, yeni iş başlamaz. **Üretime devam et**
   kaldığı yerden sürdürür; tamamlanmış klipler yeniden üretilmez ve yeniden ücretlendirilmez.

API'yi doğrudan da kullanabilirsiniz:

```bash
curl -s localhost:8000/api/meta | jq .presets
curl -s -X POST localhost:8000/api/projects -H 'content-type: application/json' \
  -d '{"title":"Film","budget_limit_usd":60,"settings":{"probe_n":4,"full_n":8,"wave_size":4,"max_spend_per_10min":30}}'
curl -s localhost:8000/api/projects/<id>/overview | jq .scenes[0].status
```

### Senaryo biçimi

Düzenleyici arka uca aşağıdaki düz metni gönderir (`POST /api/projects/{id}/script`); API'yi doğrudan kullanırken ya da hazır
bir senaryoyu yapıştırırken bu biçim geçerlidir.

```
İÇ. TERK EDİLMİŞ DÖKÜMHANE - GECE          ← sahne başlığı (İÇ., DIŞ., İÇ/DIŞ., INT., EXT.)

Kızıl bir ışık kazanların arasından süzülüyor.   ← aksiyon: her paragraf yeni bir çekim
Kerem bir taksiye biner. [NESNE: Taksi]          ← nesne: yalnızca bu çekime bağlanır
[KARAKTER: Ayşe]                                 ← konuşmayan karakter: kadroya girer

KEREM                                       ← konuşan karakter: büyük harfli, en çok 4 kelime
(tedirgin)                                  ← parantez: duygu ipucu
Burada kimse yok mu?
```

Mekân sahne başlığından çıkar, gün zamanı atılır: `İÇ. TERK EDİLMİŞ DÖKÜMHANE - GECE` → *Terk Edilmiş Dökümhane*. `[NESNE: Taksi, Bavul]` işareti bir paragrafın içindeyse o çekime, tek başına bir satırdaysa sahnenin bütün çekimlerine bağlanır; işaret metinden ve replikten silinir. Karakter, mekân ve nesneler ilk görüldüklerinde *taslak* varlık olarak oluşur.

Film sekanslara bölünür: `# SEKANS: Havalimanı` satırı yeni bir sekans başlatır ve sonraki sahne başlıkları ona aittir (sekans satırını sahne başlığından önce yazın). Hiç sekans satırı yoksa bütün sahneler tek sekanstadır (*Sekans 1*). Örnek senaryo iki sekanslıdır: *Dökümhane* ve *Köprü*.

Kadro, konuşan karakterlerden ve `[KARAKTER: Ayşe]` ile işaretlenenlerden oluşur; kadrodaki bir karakter adı geçtiği her
çekime bağlanır. Konuşmayan bir karakteri işaretlemezseniz prompt "kimse yok" der ve görüntü modeli onu çizmez. İşaret
paragraf içindeyse o çekime, tek başına bir satırdaysa sahnenin bütün çekimlerine bağlanır. Projede zaten olan karakterler
işaretsiz de tanınır.

Senaryo İngilizce de yazılabilir: `INT.` / `EXT.`, `# SEQUENCE:`, `[CHARACTER: Kerem]`, `[PROP: Taxi]`; İngilizce duygu
(afraid, angry, whisper...) ve aksiyon kelimeleri (run, jump, explode...) de tanınır. Türkçe harf içermeyen senaryoda adlar
İngilizce kurallarla yazılır (`IRIS` → *Iris*).

Karakter adındaki uzantılar (`KEREM (D.S.)`) atılır. Duygu, Türkçe kök sözlüğünden çıkarılır (korku, öfke, gerilim...). Aksiyon kelimeleri (koş, atla, patla, düş, kop, sarsıl...) çekimi geniş açı ve yüksek aksiyon yoğunluğuna çevirir. Her çekim MiniMax H3'e yönlenir; Seedance yalnızca yönetmen denetçiden seçerse kullanılır (ücretsiz modda yalnızca sanal fiyatı değiştirir).

## Testler

İki katman vardır:

```bash
make test-quick   # geliştirirken: yalnızca değişen dosyalarla ilgili testler (BASE=HEAD~1: son commit de dahil; VIDEO=0: klip üretenler atlanır)
make test         # tam paket, canlıya almadan önce: Docker içinde, PostgreSQL, Redis ve MinIO ile
make smoke   # uçtan uca duman testi: gerçek HTTP ve worker ile (~2 dk)
```

- **`make web-test`** panelin tip denetimini ve birim testlerini (metinler, karşılaştırma mantığı, tasarım sözleşmesi) çalıştırır; makinede Node 22 gerekir.
- **`make test`**, veritabanı ve nesne deposu gerektiren testleri de çalıştırır. Geliştirme verinize dokunmaz: `hellgrind_test` adlı ayrı bir veritabanı ve `hellgrind-test` adlı ayrı bir kova kullanır. Depo kökündeki `db/` klasörünü bağlar ki testler şemayı kurabilsin; `frontend/src`'yi de bağlar ki `test_panel_next.py` panelin çağırdığı her uç noktanın arka uçta o yöntemle var olduğunu ve her durum, duygu, varlık ve olay değerinin Türkçe karşılığı olduğunu denetleyebilsin.
- **CI** (`.github/workflows/ci.yml`) Ubuntu üzerinde FFmpeg ve espeak-ng ile `DRY_RUN=1 pytest -q` çalıştırır; ayrı bir iş paneli derler (`npm ci`, tip denetimi, birim testleri, `next build`). CI'da veritabanı servisi ve kalite skorlayıcısının modelleri yoktur; altyapı ya da gerçek model gerektiren testler kendiliğinden *atlanır*. Tam doğrulama `make test` iledir (imajda modeller hazırdır).
- **`make smoke`** şunları denetler: ücretli çağrılar engelli; ana projede kare onayı zorunludur: onaysız çekimlerde hiçbir varyasyon üretilmez, storyboard PDF'i dört çekimi sırayla içerir, taslak geçiş yalnızca test turu çalıştırır ve kaba kurguyu kendiliğinden birleştirir, iyileştirme geçişi yalnızca işaretli çekimi tam tura alır; film altın saat stil kılavuzuyla üretilir ve iki farklı çekimin prompt'u aynı önekle başlar; stil değişince önizleme dört çekimi ve sanal maliyeti listeler, onaydan önce hiçbir şey üretilmez, etkinleştirince çekimler yeni önekle yeniden üretilir; yeni projede örnek senaryonun dört çekimi de engellenir ve hiçbir şey harcanmaz; taslak varlık kilitlenemez; gerçek bir dönüş videosu yüklenince 8 kare örneklenir; varlıklar (ücretsiz modda hareket testi olmadan) kilitlenince çekimler üretilir, panelden bağlanan taslak bir nesneyi içeren çekim kilitlenene dek engelli kalır ve hiç harcama yapmaz; örnek senaryo 4 sahneye ayrılıp hepsi `done` olur, her sahnede rafine havuz 1–3 klip, bilerek bozulan siyah ve donmuş klipler elenmiştir; yalnızca müzik değişince yalnızca montaj çalışır ve harcama değişmez; küratör seçimi yalnızca ses ve montajı çalıştırır; değişiklik yoksa plan boştur; film 4 sahneyle birleşir ve sekans müziği kesmelerde sürer; düz kesmeden sonraki geçiş filme girer, art arda değişikliklerde yalnızca sonuncusu birleşir, filmden çıkarılan çekim filmden kalkar ve hepsi geri alınınca aynı film döner; dış çekim üretim harcaması olmadan biter ve rafine #1'in elle düzeltmesi yalnızca ses ve montajı çalıştırır; renk değişince yalnızca renk ve montaj çalışır, bilerek farklı renklendirilen çekim süreklilik uyarısı üretir ve önerilen düzeltme uygulanınca uyarı kalkar; sekans müziği değişince yalnızca film yeniden birleştirilir; panel eylemleri (seçim, iyileştirme işareti, kare onayı ve değişiklik isteği, varlık kilidi, revizyon, stil etkinleştirme, baştan üretim) kürasyon kaydına sahne, varyasyon ve skor bağlamıyla düşer; metrikler panelin gördüğü sayılarla tutarlıdır; EDL dört çekimi doğru in/out zaman kodlarıyla içerir; çekim paketi zip'i açılır ve her çekimin diyalog, müzik ve efekt stem'leri çekim süresindedir; projenin her sanal çağrısı servis geçmişinde bir satırdır, işlenen tutarların toplamı harcamaya eşittir ve CSV her çağrıyı içerir; bütün çekimler MiniMax H3'e yönlenir; sekans tavanı (0,10 USD) dolunca yalnızca o sekans durur, diğeri biter; 0,05 USD'lik projede sahne `frozen`, proje `paused` olur, harcama bütçeyi aşmaz ve yeni render isteği 423 döner (ana projenin eski h3 motoru klip başına birkaç sent tuttuğu için bütçeler küçüktür). Başarıyla biterse **TÜM KONTROLLER GEÇTİ** yazar. Geliştirme veritabanına `duman-testi` başlıklı projeler ekler, hiçbir şeyi silmez. Ücretli mod açıksa hiçbir şey başlatmadan durur (çıkış kodu 2): önce panelden ücretsiz moda dönün.

## Varlık kütüphanesi ve referans eksiksizliği

Referans verilmeyen bir taksiye model rastgele yolcular ekler. Bu yüzden:

- Her karakter, mekân ve nesne bir **varlıktır**. Durum akışı: `draft` (taslak) → `still_approved` (durağan onaylı) → `motion_tested` (hareket testi onaylı) → `locked` (kilitli).
- **Üretim öncesi kontrol** (`hermes/lint.py`): görüntü üretimi planlanan bir çekimde gereken durumun altında bir varlık varsa çekim `blocked` olur, `last_error` alanına neyin eksik olduğu Türkçe yazılır ve hiçbir rezervasyon yapılmaz. Kontrol hem kuyruğa vermeden önce hem de worker'da üretim başlamadan önce yapılır.
- Prompt'a her zaman "yalnızca listelenen karakterler" kısıtı eklenir; negatif prompt'a kalabalık ve fazladan kişiler yazılır.
- **Karakter referans paketi:** 360° dönüş videosu, ifade sayfası, ses örneği ve `voice_id`. Dönüş videosundan eşit aralıkla 8 kare örneklenir; ilki yüz referansıdır. Vektörler ücretsiz modda karelerin HSV histogramlarından yerel olarak hesaplanır (gerçek yüz vektörleri ücretli aşamadadır). Ses kimliği karakterde kalır.
- Görsel bir referans değişince varlığın **sürümü** artar ve varlık taslağa döner; sürüm görsel özete girdiği için o varlığı kullanan çekimler yeniden üretilir. Onay ve kilit durumu özete girmez: kilitlemek tek başına yeniden üretim tetiklemez. Aynı dosyayı yeniden yüklemek hiçbir şeyi değiştirmez. Kilitli varlık değiştirilemez; önce kilidi açılır.
- **Hareket testi** her üretim gibi bütçe rezervasyonundan geçer (ücretsiz modda sanal, taslak motorunun fiyatıyla) ve gerçek anomali tespitinden geçer. Test varlığın sürümüne bağlıdır: referans ya da tarif değişince eski test onaylanamaz.
- API: `GET/POST /api/projects/{id}/assets`, `GET/PATCH /api/assets/{id}`, `POST /api/assets/{id}/references?kind=still|turnaround|expressions|voice_sample&filename=...` (dosya istek gövdesinde), `POST /api/assets/{id}/references/placeholder`, `POST /api/assets/{id}/approve-still`, `/motion-test`, `/approve-motion`, `/lock`, `/unlock`, `POST /api/scenes/{id}/assets` ve `DELETE /api/scenes/{id}/assets/{asset_id}`.

## Görsel stüdyosu (Görsel sayfası)

Varlık görseli için dışarıya çıkmaya gerek yok: **Görsel** sayfasında görsel üretilir ve tek tıkla bir varlığa referans
olarak atanır.

- **Metinden** (Qwen-Image-2512) ya da **Kaynaktan düzenle** (Qwen-Image-Edit-2511): en çok 3 kaynak, istemde
  `image 1`, `image 2`, `image 3` olarak anılır. Kaynak, bir varlığın durağan görseli, ifade sayfası ya da dönüş videosunun
  ilk karesi ya da galerideki bir görsel olabilir (**Kaynak yap**).
- **Ne için:** bir varlık seçilirse istem bestecisi varlığın tarifini, değişmez özelliklerini ve kadro kısıtını ekler; boş
  istem, Varlıklar'daki referans görseli istemidir (tam boy, düz arka plan). Varlıksız istemde tür (serbest, karakter, mekân,
  nesne) stil kılavuzunun doku kuralını seçer. **Stil kılavuzunu uygula** ışık dilini ve paleti ekler (hareket tarzı durağan
  görsele eklenmez). Boy (1:1, 16:9, 9:16, 4:3, 3:4; Qwen'in doğal boyları), adet (1–4), yönetici modunda tohum.
- Galeri: **Seç** (★), **Gizle** (silinmez, "Gizlenenler" ile geri gelir), **Benzerini üret** (istemi ve ayarları forma alır,
  yeni tohum), **İndir**, **Modele giden istem**. **Varlığa ata** görseli seçilen varlığın durağan görseli (karakterde ifade
  sayfası da olabilir) yapar ya da **Ekle ve ata** ile yeni bir varlık oluşturur. Atama Varlıklar'daki yüklemeyle aynı yoldan
  geçer: sürüm artar, eski referans geçmişe taşınır, varlık taslağa döner ve onay akışı yeniden işler. Varlıklar sayfasındaki
  **Görsel stüdyosunda üret** düğmesi bu sayfayı o varlık hedef seçili olarak açar.
- **Ücretsiz modda** yerel prosedürel taslak çizilir; fal.ai fiyatı (Qwen-Image 0,02 $/MP, Qwen-Image-Edit 0,03 $/MP,
  megapiksel yukarı yuvarlanır) sanal olarak bütçeden düşer. **Ücretli modda** çağrı yalnızca `app/live/fal_qwen.studio_image`
  içindedir (`guard("fal_key")` + bütçe rezervasyonu) ve fal.ai anahtarı ister; Türkçe istem modele gitmeden yerel olarak
  çevrilir. Referans modunda (`VIDEO_INPUT_MODE=reference`) hat kendiliğinden görsel üretmez; stüdyo yalnızca elle çalışır.
- Üretim worker'da (gen kuyruğu, `hg.studio_image`) çalışır. Çıktı içerik-adreslidir (`studio/{proje}/{girdi özeti}.png`):
  aynı istem, boy, tohum ve kaynaklar yeniden istenirse dosya kullanılır, bedel yazılmaz. Üretim, seçim, gizleme ve atama
  kürasyon kaydına düşer (`image_generate`, `image_favorite`, `image_hide`, `image_assign`).
- API: `GET /api/images/options`, `GET/POST /api/projects/{id}/images` (`?hidden=true` gizlenenlerle),
  `PATCH /api/images/{id}` (`favorite`, `hidden`), `POST /api/images/{id}/assign` (`asset_id`, `kind=still|expressions`).

## Sekanslar ve film düzeyinde ses

- Her sahne bir sekansa aittir (`SEQ01`, `SEQ02`...). Panelde sahneler sekans başlıkları altında gruplanır; başlıkta çekim sayısı, harcama ve tavan görünür.
- **Müzik sekans düzeyindedir.** Senaryo yüklenince her sekans, çekimlerinin baskın duygusuna (sürelerine göre) uygun prosedürel bir müzik kanalı alır (−8 dB, yumuşak giriş ve çıkış). Çekimlere müzik eklenmez; çekime özel fon (ör. tek çekimlik efekt) isteğe bağlıdır. Faz 11'den önce oluşturulmuş projelerde çekim müzikleri yerinde kalır ve sekans müziği eklenmez (film çift müzik çalmasın).
- **Film birleştirme:** önce sahne klipleri kendi sesleriyle (diyalog ve varsa çekime özel fon) birleştirilir; sonra zaman çizelgesi kanalları sekans aralıklarına yerleştirilir (sekansın sonunu aşmaz), diyalog müziği sidechain ile bastırır ve en sonda loudnorm uygulanır. Kanalların içerik özetleri ve zamanlamaları film anahtarına girer.
- **Besteci desteği:** `POST /api/sequences/{id}/tracks?filename=tema.wav&start_s=4&gain_db=-6&fade_in_s=1` (dosya istek gövdesinde) zamanlanmış bir stem ekler; bir sekansta birden çok stem olabilir. JSON gövdeyle (`{"mood": "joy", "gain_db": -10}`) prosedürel müzik değişir; yüklenen stem'lere dokunulmaz. Film düzeyinde kanal için `POST /api/projects/{id}/tracks`. Kanallar `PATCH`/`DELETE /api/timeline-tracks/{id}` ile düzenlenir ya da kaldırılır. Her değişiklikte film kendiliğinden yeniden birleştirilir; hiçbir çekim yeniden üretilmez.
- **Sekans bütçe tavanı:** `PATCH /api/sequences/{id}` ile `budget_cap_usd`. Rezervasyon, proje limitinin yanında sekans tavanını da aynı işlemde denetler. Tavan dolunca yalnızca o sekans durur (`capped`), sahneleri `frozen` olur ve olay yazılır; proje ve diğer sekanslar üretmeye devam eder. Tavan yükseltilince ya da kaldırılınca sekans yeniden açılır. Projeyi *Üretime devam et* ile sürdürmek tavandaki sekansı açmaz.

## Storyboard, taslak geçiş ve kaba kurgu

Revizyonu en ucuz aşamada yapmak maliyeti en çok düşüren adımdır. Bu yüzden:

- **STORYBOARD aşaması** görüntü üretiminden önce gelir: her çekim için bir kare çizilir. Ücretsiz modda kare, prosedürel motorun çekim ortasındaki karesidir ve üzerine çekim kodu, kamera, süre ve replik yazılır; bedeli tek bir Flux karesinin fiyatıyla sanal olarak bütçeden düşer (ücretli Flux karesi Faz 18'de). Kare yalnızca görüntü yeniden üretilecekse ve çekimin görsel girdileri değiştiyse yeniden çizilir; bitmiş çekimler için kare istenmez.
- **Kare onayı:** *Storyboard* sayfasında her kare için **Onayla** ya da not bırakıp **Değişiklik iste**. Görsel girdileri değişen çekimin karesi yeniden çizilir ve onay yeniden istenir (stil değişikliği dahil). **Görüntü üretimi için kare onayı zorunlu** (`require_board_approval`, varsayılan kapalı) açıkken onaylanmamış çekimde hiçbir varyasyon üretilmez: üretim isteği yalnızca kareyi çizer ve çekimi *Kare onay bekliyor* durumunda bırakır; kontrol worker'da da yapılır. **Kareleri hazırla** görüntü üretmeden yalnızca kareleri çizer (varlık kontrolü uygulanmaz: storyboard varlıklar kilitlenmeden önce de hazırlanabilir).
- **Storyboard PDF'i:** `GET /api/projects/{id}/storyboard.pdf` (panelde **PDF indir**). Sayfa başına 6 kare; her sekans yeni sayfada başlar; çekim kodu, kamera, süre, diyalog, onay durumu ve not yazılır.
- **Taslak geçiş** (`POST /api/projects/{id}/draft-pass`, panelde **Taslak geçişi başlat**): görüntüsü üretilecek her çekim (onay zorunluysa yalnızca onaylılar) yalnızca test turuyla üretilir ve test turunda geçen ilk varyasyon kullanılır; tam tur hiç çalışmaz. Son taslak çekim bitince **kaba kurgu** kendiliğinden birleştirilir.
- **İyileştirme geçişi:** kaba kurguda zayıf bulunan çekimler sahne satırındaki **İyileştir** ile işaretlenir; `POST /api/projects/{id}/upgrade-pass` yalnızca işaretli taslak çekimlerde tam turu çalıştırır. Test turu klipleri aynı seed'lerle yeniden kullanılır: yalnızca tam tur dalgaları ücretlendirilir. Taslak klibi kaba kurgu için saklanır.
- Film bölümünde **Kaba kurgu** ve **Final** ayrı filmlerdir (`POST /api/projects/{id}/assemble?kind=draft`). Kaba kurgu taslak klipleri, final ise her çekimin şimdiki montajını kullanır.
- Proje ayarları sonradan `PATCH /api/projects/{id}` ile değiştirilebilir (ör. `{"settings": {"require_board_approval": true}}`).

## Üretim yöntemi, dış çekimler ve elle düzeltme

Karmaşık ya da çok özel hareketleri tarif ederek üretmek zordur. Profesyonel ekipler bu çekimleri Blender'da elle canlandırır, üretilen görselleri de elle düzeltir. Her çekimin bir **yöntemi** vardır (denetçide *Yöntem*):

- **Yapay zekâ üretimi** (varsayılan): kademeli üretim.
- **Previs rehberi:** `POST /api/scenes/{id}/guide?filename=previs.mp4` (dosya istek gövdesinde) 3D taslak videoyu yükler. Görüntü aşaması rehberden çıkar: ücretsiz modda rehber, etkin stil kılavuzunun ışık diline göre renklendirilip doğrudan kullanılır (bedeli bir video-to-video geçişinin sanal fiyatı); ücretli modda video-to-video stil aktarımı Faz 18'dedir ve para harcanmadan durur. Rehber dosyanın özeti görsel özete girer; varlık ve kare onayı kapıları uygulanır.
- **Dış çekim:** `POST /api/scenes/{id}/external?filename=cekim.mp4` dışarıda bitirilmiş videoyu yükler. Görüntü üretilmez ve storyboard çizilmez; klip anomali kontrolünden geçer (siyah ya da donmuş klip reddedilir), rafine #1 olur, sonra ses ve montajdan geçer. Dosyanın içerik özeti görsel özetin yerine geçer. Hiçbir üretim harcaması yapılmaz.
- Yöntem `POST /api/scenes/{id}/method` ile değişir. Dış çekime geçerken önceki üretilmiş klipler silinmez; üretime dönülürse yeniden kullanılır.
- **Yönlendirici önerisi:** aksiyon yoğunluğu çok yüksek (≥ 0,8) ve kamera hareketi özel (el kamerası, takip, yörünge, vinç) olan çekimde panel previs rehberini önerir; karar yönetmenindir.

**Elle düzeltme:** `POST /api/variations/{id}/revisions?kind=video|first_frame&filename=...&note=...` düzenlenmiş videoyu ya da ilk kareyi yükler. Her revizyon yeni bir sürümdür ve orijinal varyasyon olduğu gibi kalır; aynı dosyayı yeniden yüklemek yeni sürüm açmaz, kusurlu revizyon reddedilir. İlk kare düzeltmesi ücretsiz modda klibin başında kısa süre durup orijinale erir (ücretli modda düzenlenmiş kareden yeniden üretim Faz 18'dedir). Düzeltilen klip rafine #1 ise dudak senkronu anahtarı revizyon kimliğini içerir ve yalnızca dudak senkronu ile montaj yeniden çalışır. Geçmiş `GET /api/variations/{id}/revisions` ile görülür; `POST /api/variations/{id}/revisions/active` başka bir sürüme ya da orijinale döner.

## Renk aşaması ve süreklilik

- **GRADE aşaması** dudak senkronu ile montaj arasında çalışır: önce film geneli 3B LUT (`.cube`, FFmpeg `lut3d`), sonra çekimin ayarı: pozlama (EV), kontrast, doygunluk, gama (FFmpeg `eq`) ve renk sıcaklığı (Kelvin; 6500 nötr, düşük değer ısıtır). Ayar ve LUT bir özet olarak planlayıcıya girer: yalnızca renk değişince yalnızca renk ve montaj çalışır, görüntü ve dudak senkronu çalışmaz. Nötr ayar ve LUT yoksa aşama hiç çalışmaz.
- **Renk** sayfasında kaydırıcılı ayarlar, çekimin orta karesinden **önce/sonra** karşılaştırması (kaydetmeden önizleme) ve *Rengi uygula* / *Nötre dön* vardır. API: `POST /api/scenes/{id}/grade`, `GET /api/scenes/{id}/grade/preview.jpg?before=true` ya da ayarlarla.
- **Film LUT'u:** `POST /api/projects/{id}/lut?filename=film.cube` (dosya istek gövdesinde; biçim doğrulanır) ve `DELETE`. Bitmiş çekimlerin yalnızca rengi ve montajı yenilenir; görüntüsü üretilmemiş çekimler beklemez.
- **Süreklilik kontrolü** (`quality/consistency.py`): aynı sekanstaki ardışık çekimlerin orta karelerinden HSV histogramları çıkarılır ve Bhattacharyya mesafesi raporlanır. Histogram mesafesi kompozisyon farkını da ölçtüğü için karar, histogramlardan türetilen ortalama parlaklık, sıcaklık ve doygunluk farkıyla verilir (ölçekler 40, 40, 80: aynı paletteki farklı çekimler arasındaki farkın üstünde). Film birleşince kendiliğinden, panelde *Sürekliliği denetle* ile elle çalışır; montajı değişen çekimin geçişleri kendiliğinden yeniden ölçülür. API: `POST/GET /api/projects/{id}/continuity`.
- **Önerilen düzeltme:** sıçrama olan geçişte sonraki çekim için, önceki çekimin parlaklık ve sıcaklığına yaklaştıran ayar aranır. Aday ayarlar çekimin renklendirilmemiş karesine GRADE aşamasıyla birebir aynı filtreyle uygulanıp ölçülür; öneri bir tahmin değil, ölçülmüş bir sonuçtur. Panelde kesme şeridinin üstünde uyarı ve **Öneriyi uygula** düğmesi çıkar; sıçrama olan kesme kırmızı çizgiyle işaretlenir.

## Kürasyon kayıtları, verimlilik ve dışa aktarma

Rekabet avantajı aynı kaliteye daha az üretimle ulaşmak ve yönetmenin zevkini veriye dönüştürmektir.

- **Kürasyon kaydı:** durum değiştiren her API ucu (dolayısıyla her panel eylemi) başarılı olduğunda `curation_events` tablosuna bir satır yazar: eylem, sahne, varyasyon, istek, yanıtın özeti ve kalite modeli için bağlam (varyasyonun skoru, sırası, seed'i, anomalileri; sahnenin durumu, yöntemi, kesim katmanı). Başlıca eylemler: `promote` (havuzdan seçim), `upgrade_request`, `board_approve`, `board_reject`, `asset_lock`, `revision_upload`, `style_activate`, `force_rerender`. Reddedilen istekler (ör. dondurulmuş projede 423) kaydedilmez. Dışa aktarım: `GET /api/projects/{id}/curation.jsonl` (her satır bir karar); son kararlar `GET /api/projects/{id}/curation?limit=30`. İleride projeye özel kalite modeli bu veriyle eğitilecektir.
- **Verimlilik metrikleri** (`GET /api/projects/{id}/metrics`, panelde *Teslim* sayfasının raporu): kabul edilen çekim başına üretilen varyasyon (toplam ve sekans bazında), bitmiş film dakikası başına sanal maliyet, sekansların varyasyon ve harcama payları, eleme nedenleri (kalite kontrolü, havuza giremedi, yeni üretimle değişti, üretilemedi…), test turu başarı oranı ve ortalama düzeltme turu, kaba kurgudan finale iyileştirilen çekim oranı, harcama kalemleri. Varyasyon sayımına yalnızca çekim üretimleri girer (hareket testleri varlığa aittir, dış çekim bir üretim değildir); harcama projenin defterinden gelir.
- **Profesyonel dışa aktarma** (`GET /api/projects/{id}/export?format=...`, birleştirilmiş filmin kesme listesinden; film yoksa 409):
  - `edl`: CMX3600 EDL, 24 fps, non-drop. Her çekim bir olaydır; makara adı çekim kodudur (`S001SH01`), kayıt zaman kodları kesme listesinin in/out değerleridir, `FROM CLIP NAME` paketteki dosyayı gösterir. Kurgu ekranının geçişi `D` (erime) olayı olur, türü `EFFECT NAME` satırındadır; kırpma kaynağın giriş noktasına, hız `M2` satırına yazılır.
  - `otio`: OpenTimelineIO JSON (`Timeline.1`; görüntü ve ses izleri, geçişler, kırpma ve hız; renk sıçraması olan çekimlerde işaretçi).
  - `package`: zip; `film.edl`, `film.otio`, `kesme_listesi.json`, `kurasyon.jsonl` ve her çekim için `NNN_KOD/` klasörü: `final.mp4`, `rafine/` (havuzdaki adaylar, revizyonlar dahil), `stems/dialogue.wav`, `music.wav`, `sfx.wav` (48 kHz, çekim süresinde; sekans müziği çekime düşen dilimiyle) ve `cekim.json`. EDL ile birlikte açıldığında stem'ler çekimlerin yerine oturur.

## Kalite skoru

Kalite kapısı her klibi (ücretli modda önce ilk kareyi) **birleşik skorla** ve gerçek anomali tespitiyle (FFmpeg: siyah, donmuş, okunamayan) yargılar. Skor iki türlüdür; panelin üst bandı hangisinin kullanıldığını gösterir:

- **Sahte** (ücretsiz modun varsayılanı): seed'e bağlı, tekrarlanabilir Gauss dağılımlı skor. Yerel prosedürel klipler gerçek bir sahneye benzemediği için ücretsiz akış (duman testi dahil) bununla çalışır.
- **Gerçek** (`app/quality/scorer.py`; ücretli modun varsayılanı, `QUALITY_SCORER=real` ile ücretsiz modda da): yerel modellerle ve ücretsizdir, ağ kullanmaz.
  - **Stil ve istem uyumu** (OpenCLIP, çok dilli XLM-RoBERTa ViT-B-32): klipten eşit aralıkla 4 kare alınır; her kare stil kılavuzunun ışık ve hareket diliyle ve çekimin (Türkçe) tarifiyle karşılaştırılır. Rakip metinler kusur tarifleri (bulanık, bozuk, siyah, tek renk, gürültü, yazı) ve genel altyazılardır ("an image", "a photo"): tarif görüntüyü genel bir altyazıdan daha iyi açıklamalıdır. Olumlu metnin softmax olasılığı alınır (0–1).
  - **Yüz kimliği** (YuNet yüz bulucu + SFace): karakterlerin onaylı referans görsellerindeki yüzler, karelerde bulunan yüzlerle karşılaştırılır; OpenCV'nin aynı kişi eşiği (kosinüs 0,363) çevresinde 0–1'e çevrilir. Karede yüz yoksa (geniş plan, arkası dönük) skoru düşürmez.
  - **Birleşik skor** = stil ve istem uyumu; yüz görünüyorsa %60 uyum + %40 kimlik (`SCORE_FACE_WEIGHT`). Eşikler proje ayarlarındaki `clip_threshold` (0,85) ve `excellent_threshold` (0,92) değerleridir.
  - Ölçüm dökümü varyasyonla saklanır (`params.score_detail`) ve panelde kare açıklamasında görünür: ör. "stil 0,91, tarif 0,97, Kerem yüzü 0,66".
- Ölçümler: altın saat stilindeki kareler 0,81–0,98, aynı sahnenin başka paletli kareleri çoğunlukla 0,25'in altında; bir portre kendi Türkçe tarifiyle 1,00, ilgisiz bir tarifle 0,005; siyah, tek renk ve gürültü ~0; aynı kişinin beş yıl arayla çekilmiş iki fotoğrafı kimlikte 0,997, başka biri 0,005. **Kalibrasyon gerçek üretimle henüz sınanmadı**: ilk ücretli partide eşikler, rakip metinler ve yüz payı gözden geçirilmeli; kürasyon kayıtları bunun verisidir. Yüz modelleri insan yüzüyle eğitilmiştir; çok stilize karakterlerde kimlik ölçümü zayıf kalabilir.
- **Lisanslar**: OpenCLIP modeli (LAION) ve YuNet MIT, SFace Apache 2.0; ticari kullanıma açıktır. Ses modelleri: Okur ağırlıkları CC BY 4.0 (ticari kullanım serbest, kaynak belirtmek şart: Okur sesi filme girdiyse teslim ve dışa aktarma paketine `OKUR_TTS.txt` eklenir; çalıştırıcı kodu Apache 2.0, `app/post/okur/LICENSE` ve `NOTICE`), Duyu-small Apache 2.0 (`app/quality/duyu/LICENSE`). Piper'ın tek Türkçe sesi (dfki) ticari olmayan lisanslı (CC BY-NC-SA) olduğu için kullanılmadı. Spesifikasyonda adı geçen InsightFace'in hazır modelleri (buffalo_l) yalnızca ticari olmayan araştırma lisanslı olduğu için kullanılmadı. Model dosyaları sürüme ve SHA-256 özetine sabitlenmiştir (`scripts/fetch_models.py`).

## Stil kılavuzu

Çekimlerin aynı filme ait görünmesini en çok tutarlı ışık dili sağlar. Profesyonel ekipler bir formül bulup (ör. suluboya mekân + altın saat ışığı) her çekimde aynı ifadeyle tekrarlar. Bu yüzden:

- Stil kılavuzu proje başına **sürümlüdür**: ışık öneki, hareket tarzı, render kuralları (varlık türü → `clean_3d`, `painterly`, `stylized_2d` ya da serbest metin), negatifler, palet ve notlar. Her düzenleme yeni bir sürümdür; aynı anda tek sürüm etkindir ve eski bir sürüm yeniden etkinleştirilebilir.
- **Prompt bestecisi** (`style/composer.py`) sağlayıcılara giden prompt'un tek kaynağıdır ve her zaman aynı sırayı izler: ışık öneki (ve palet), hareket tarzı, çekim tarifi ve kamera, her varlığın kendi render kuralıyla tarifi, "yalnızca listelenen karakterler" kısıtı, negatifler. Aynı sürümdeki her çekimin prompt'u aynı önekle başlar. Hareket testleri de besteciden geçer.
- Hareket eden şeyler temiz 3D, çevre boyalıdır (varsayılan kurallar): yoğun boyalı doku hareket halinde bozulur. Bir varlığın `render_style` alanı boşsa kılavuzun tür kuralı geçerlidir; doluysa yalnızca o varlık için istisnadır.
- Stil çekim bazında yazılamaz: bir sahnenin istemine `lighting`, `style`, `motion_style` gibi anahtarlar eklemek reddedilir.
- **Etkin sürüm görsel özete girer.** Bu yüzden değişiklik iki adımdır: `POST /api/projects/{id}/style/preview` hangi üretilmiş çekimlerin yeniden üretileceğini ve tahmini sanal maliyeti (beklenen: bir test turu + bir tam dalga; en kötü: tüm düzeltme turları + `full_n`) döner, hiçbir şey yazmaz. Yönetmen onaylarsa `POST /api/projects/{id}/style/activate` (`render: true` ile etkilenen çekimler hemen kuyruğa girer). Sürüm kaydetmek (`POST /api/projects/{id}/style`) hiçbir çekimi etkilemez.
- Ücretsiz modda bile stilin etkisi görünür: prosedürel motor ışık önekindeki anahtar kelimeleri yorumlar. `golden-hour` (ya da "altın saat") sıcak ve alçak bir güneş, uzun gölgeler ve ufka yakın sıcak parıltı verir; `night`/`moonlight` ay ışığı, `overcast` yumuşak ve soluk ışık. Tanınmayan bir önek render'ı hiç değiştirmez.

## Animasyon dizisi üretim standartları

Müşteriye teslim edilen 2D animasyon dizisi için sektörün üretim alışkanlıkları panele taşındı. Hepsi ücretsiz modda çalışır ve sınanır.

### 2D stil ayarı (Stil sayfası)

- **Çizim türü: 2D / 3D.** Stil kılavuzunun her sürümünde bir çizim türü vardır (`style_bibles.medium`, migration 030). Video isteminin başındaki stil cümlesi buradan gelir:
  - 2D: "Render every character and environment in the same hand-drawn 2D animation style: clean line art, flat cel shading on characters and props, painted backgrounds."
  - 3D: eski sabit cümle ("…same 3D animated style as the characters").
- 2D kılavuzda varsayılan render kuralları da 2D'dir: karakter ve nesneler `stylized_2d` (temiz çizgi, düz gölge), mekânlar `painterly` (boyalı arka plan). Formda tür değişince elle değiştirilmemiş kurallar yeni türün varsayılanına geçer.
- Yeni sürümler 2D başlar. 030 öncesi sürümler 3D olarak işaretlendi: o istemlerle üretildiler. Stil kılavuzu olmayan projede de eski davranış (3D) sürer.
- Tür değişikliği yeni bir stil sürümüdür. Etki önizlemesi ve onay akışı aynen çalışır: önce hangi çekimlerin yeniden üretileceği görünür, onay olmadan hiçbir şey üretilmez.
- **On twos (12 çizim/sn görünümü)**, yönetici modunda:
  - Stil sürümüne girmez; proje ayarıdır (`on_twos`). `POST /api/projects/{id}/on-twos {"enabled": true}` ile açılıp kapanır.
  - Renk aşamasında FFmpeg her ikinci kareyi atıp kaynak hızına geri doldurur (`framestep=2,fps=…`). Kare sayısı ve süre değişmez, her çizim iki kare görünür.
  - Renk özetine girdiği için biten çekimlerde yalnızca GRADE + MUX çalışır; görüntü motoru çağrılmaz, harcama değişmez. Karar kürasyon kaydına `on_twos_change` olarak düşer.
- **Kare hızı kilidi (Ayarlar › Kare hızı)**, proje ayarı `fps_lock` (`23.976`, `24`, `25` ya da boş):
  - Çizgi film için önerilen 24 fps: H3, Seedance ve Veo zaten 24 fps üretir, çekimler birebir kalır. 25 fps yalnızca TV (Türkiye / Avrupa) teslimi için; 24 fps kaynakta saniyede bir kare tekrarlanır.
  - Kilit açıkken her çekim renk aşamasında kilitli hıza çevrilir (FFmpeg `fps`, süre korunur; Wan'ın 16 fps'i ya da dışarıdan yüklenen 25/30 fps çekim dahil). Kare tutma kilitli hız üzerinde yapılır, böylece iki karelik ritim montajda bozulmaz.
  - Kaba kurgu, film, teslim şartnamesi, QC ve EDL/OTIO aynı hızı kullanır. Kilitle çelişen şartname reddedilir (409); kilit kurulunca var olan şartnamenin kare hızı kilide çekilir.
  - `GET /api/projects/{id}/fps-lock` kilidi ve biten çekimlerin kaynak kare hızlarını, `POST /api/projects/{id}/fps-lock {"fps": "24"}` kilidi değiştirir. Biten çekimlerde yalnızca GRADE + MUX çalışır; görüntü motoru çağrılmaz. Karar kürasyon kaydına `fps_lock_change` olarak düşer. Kilit kapalıyken eski davranış sürer.
- **Renk sayfası › Kareler**, kare tutma açıkken ya da yönetici modunda: art arda altı kare önce ve sonra yan yana gösterilir (`GET /api/scenes/{id}/grade/strip.jpg?before=true` / `?twos=true`). Altlarındaki numaralar karede görünen çizimdir: 1 2 3 4 5 6 → 1 1 2 2 3 3.

### Ses-önce akışı (Ses sayfası, animatik)

Sektörde diyalog animasyondan önce kaydedilir; çekim süresi ve tempo sesten çıkar. Ses sayfası Senaryo'dan hemen sonradır: ikisi de alt banttaki Hikâye sekmesindedir (Hikâye, Görünüm, Storyboard, Kurgu, Teslim); kısayollar Shift+1…5.

- **Replikler** sekans ve çekim başlıkları altında listelenir. Her satırda şunlar var:
  - karakter ve metin;
  - kaynak rozeti: **Geçici** (Okur, espeak ya da ElevenLabs) veya **Final** (yüklendi);
  - denetim rozeti: **Uyuşuyor** ya da **Uyuşmuyor** (üstüne gelince modelin duyduğu metin ve harf hatası oranı);
  - dalga formu ve oynat düğmesi;
  - ölçülen ses süresi / repliğin çekimdeki yeri.
- Fark 0,5 sn'yi aşarsa amber uyarı çıkar: "Replik süresi çekimden belirgin farklı; görüntünün yeniden üretilmesi gerekebilir."
- **Geçici sesleri üret** seslendirilmemiş replikleri sentezler (`POST /api/projects/{id}/voice/temp`). Ardından her replik ölçülür ve denetlenir.
  - Motor **Okur** (ahakan/okur-tts v1.0): 9,8 M parametreli, açık verilerle eğitilmiş Türkçe metinden-sese modeli. CPU'da
    çalışır (bir replik ~0,1 sn), 48 kHz. Sayıları, saati, yüzdeyi ve sıra sayılarını kelimeyle okur; şapkalı yazımı
    (kâr, hâlâ) geri getirir. Model dosyası yoksa espeak-ng'ye düşer; rozet gerçekten kullanılan motoru gösterir.
  - Okur'un tek bir sesi vardır (erkek). Karakterler sabit bir perde kaydırmasıyla ayrılır (karakter kimliğinden; süre
    değişmez), duygu hızı hafifçe değiştirir. Bu geçici ses içindir: final ses kayıttan ya da ElevenLabs'ten gelir.
  - Çalıştırıcı repodadır (`app/post/okur`, Okur deposunun torch'suz uyarlaması); imaja yalnızca sürüme ve SHA-256'ya
    sabitlenmiş ONNX dosyaları iner. Sayı okuyucu `normalizer-tr`'nin Linux/arm64 tekerleği yoktur (Apple silikonunda
    Docker): orada yerleşik yedek okuyucu çalışır.
- **Ses denetimi** (Duyu-small, KaanAydinli/Duyu-small): repliğin sesi yerelde yazıya dökülür ve senaryodaki metinle
  karşılaştırılır. Geçici sesler üretilince ve final kayıt yüklenince kendiliğinden çalışır; eski projeler için
  **Sesleri denetle** düğmesi vardır (`POST /api/projects/{id}/voice/check`).
  - İki metin aynı biçime getirilir (model sayıyı rakamla yazar: "3. kat" ile "üçüncü kat" uyuşur), Türkçe küçük harf,
    noktalama ve şapka atılır. Harf hata oranı %25'i aşarsa replik **Uyuşmuyor** olur ve satırın altında duyulan metin
    yazar: yanlış repliğe yüklenmiş ya da metinden sapan kayıt animatiğe girmeden görünür. Kilidi engellemez.
  - Sonuç kanalın `params.check` alanındadır (dosya anahtarı ve metinle; ses ya da metin değişince eskir). Döküm
    içerik-adresli önbellektedir (`asr/{özet}.json`). `VOICE_CHECK=off` denetimi kapatır.
  - Model 19 M etkin parametreli, int8 ONNX (~56 MB), CPU'da gerçek zamanın ~14 katı hızlıdır; çalıştırıcısı repodadır
    (`app/quality/duyu`, değiştirilmeden alındı).
- **Toplu yükleme:** dosyalar sürükle-bırak ile, birden çok seçilebilir.
  - Adı `S001_SH01_2.wav` biçimindeki dosya o çekimin 2. repliğine kendiliğinden eşlenir.
  - Öteki ses dosyaları yüklenir ve sunucuya eşletilir (`POST /api/projects/{id}/voice/match`, yalnızca öneri,
    hiçbir şey değişmez; `app/post/voice_match.py`):
    - Ad: `S001_SH01.wav` çekimin, `S001.wav` sahnenin bütün replikleri (sahne kaydı). Adında karakter adı ve sıra
      numarası varsa (`ayse_03.wav`) karakterin 3. repliği öneri olur.
    - İçerik: kayıt sessizliklerinden parçalanıp parça parça yerelde yazıya dökülür (Duyu-small; uzun kayıt tek
      seferde belirgin kötü dökülür) ve tek tek repliklerle ya da aynı sekansın ardışık replik dizileriyle
      karşılaştırılır. Ön eleme kelime gövdesiyle (ilk 4 harf: ekler ve döküm hataları adayı düşürmez), karar harf
      hata oranıyladır. En iyi aday birden çok replikse kayıt sahne kaydıdır. Adı geçen karakterin dosyasında tek
      replik adayları o karakterinkilerdir; içerik addan önce gelir, içerik anlaşılmazsa ad yedek öneridir.
    - Bir replik en çok bir dosyaya önerilir. Zayıf (harf hatası %30'dan çok) ya da ikinci adaydan belirgin iyi
      olmayan öneri "emin değil" olarak elle seçime düşer, seçili gelir. Ses denetimi kapalıysa ya da model yoksa
      yalnızca addan eşlenir.
  - Eşlenemeyenler ayrı listede elle atanır: replik, birden çok replikli çekim ("bütün çekim") ya da sahne ("bütün
    sahne") seçilebilir.
  - Dosya önce `POST /api/projects/{id}/voice/upload?filename=…` ile içerik-adresli depoya gider, süresi ölçülür.
  - Tek replik mevcut `PUT /api/scenes/{id}/audio` (`source: upload`, `replaces: replik`) ile repliğin yerine geçer.
  - Senaryo yeniden işlenince final kayıt korunur (`params.line_hash`).
- **Sahne kaydı** (`POST /api/projects/{id}/voice/take {key, filename, track_ids}`, kürasyon `voice_take`;
  `app/post/takes.py`): birden çok repliği taşıyan tek kayıt sessizliklerden replik sayısı kadar parçaya bölünür ve
  parçalar film sırasıyla repliklerin final kaydı olur.
  - Konuşma bölümleri FFmpeg `silencedetect` ile bulunur (eşik kaydın tepe seviyesinin 32 dB altı; 0,25 sn'den kısa
    sessizlik bölmez). Bölme en uzun sessizliklerden yapılır: oyuncunun replik içindeki duraklaması repliği bölmez.
    Konuşma bölümü replik sayısından azsa kayıt bölünmez ve neden yazılır.
  - Parçalar konuşmanın 0,12 sn öncesinden sonrasına kadar kesilir, komşusunun ortasını geçmez; kayıttaki yeri
    kanalın `params.take` alanına yazılır. Her parça ses denetiminden geçer: yanlış yerden bölünen replik "Uyuşmuyor" olur.
  - Kilitte gerçek duraklar korunur: aynı kayıttaki ardışık repliklerin arası kayıttaki sessizlik kadardır (sabit
    0,35 sn yerine); kayıt çekimden çekime geçiyorsa aradaki sessizlik iki çekimin çıkış ve giriş paylarına yarı yarıya
    bölünür. Animatik de aynı zamanlamayı kullanır.
- **Sesi kilitle** sekans başına çalışır ve onay ister (`POST /api/sequences/{id}/voice-lock {"locked": true}`):
  - Kilitli sekansta "Kilitli" rozeti görünür, replik düzenleme ve yükleme kapanır.
  - Kilidi açmak ayrı onay ister. İkisi de kürasyon kaydına düşer (`voice_lock`, `voice_unlock`).
- **Çekim süresi sesten:** kilitte, görüntüsü henüz üretilmemiş çekimlerin süresi ve replik zamanlaması ölçülen sesten hesaplanır. Formül: 0,4 sn giriş payı + replikler (aralarında 0,35 sn; sahne kaydında kayıttaki sessizlik) + 0,6 sn çıkış payı. Alt sınır 2 sn; üst sınır çekimin video motorunun tek istekte ürettiği en uzun süredir (H3 Max 15, Seedance 2.5 ve Kling 4.0 30, Happy Wan 45, FLUX 3 Max 20 sn; eski motorlarda 10 sn). Sınıra çekilen çekim kilit sonucunda listelenir.
  - Çekim panelde "sesten" etiketiyle görünür (`scenes.duration_source = voice`, migration 031).
  - Görüntüsü üretilmiş çekim değişmez; yalnızca uyarı verilir. Planlayıcı değişmedi: "diyalog değişince görüntü yeniden üretilmez" kuralı yönetmen onayı bekliyor.
- **Proje ayarı `voice_first`** (varsayılan kapalı; yeni proje formunda ve henüz işlenmemiş projede **Ses kayıtlarım hazır**, sonra Ses sayfası › Ayrıntı):
  - Yeni projede açılırsa senaryo işlenince görüntü üretilmez, Ses sayfası açılır: kayıtlar yüklenir, sekansın sesi kilitlenir, çekim süreleri kayıtlardan gelir.
  - Açıkken sesi kilitlenmemiş sekansta görüntü üretimi başlamaz. Dağıtım `awaiting_voice` döner; planlayıcı aynı kalır.
  - Yapılacaklar listesi "N sekansın sesi kilitlenmedi" ve "N replik final sesi bekliyor" eksiklerini gösterir.
- **Animatik** (Storyboard › Animatik): çekimleri geçici ya da final sesle, sesin süresine göre dizer. Görseli hiç olmayan çekim kart olarak görünür.
  - **Hareketli animatik:** görseli olan çekim (yönetmenin yüklediği ilk kare, onaylı storyboard karesi, kadronun ve mekânın referans görselleri) durağan kare yerine sahnelenir. Beyaz zeminli görseller kesik kâğıt gibi yerleşir, karakterler duyguya göre oynar (nefes, iç çekme, gülme, boyun bükme, sıçrama…), kamera çekimin hareketini yapar, replikler alt yazı olarak görünür. Boyalı (zemini beyaz olmayan) kare arka plan olur, yalnızca kamera hareket eder.
  - Sahneleme planı çekimin `staging` alanındadır (JSON: konum, boy, hareketler, kamera anahtar kareleri). Boşsa kurallardan çıkarılır (kadraj, kamera hareketi, duygu, kadro). Bir çekim seçilince panelde düzenlenir, önizlenir ve kurallara döndürülür (`GET/PUT/DELETE /api/scenes/{id}/staging`, `POST /api/scenes/{id}/staging/preview`).
  - **Yapay zekâ ile yaz** (`POST /api/scenes/{id}/staging/write`, yalnızca ücretli modda; ücretsiz modda düğme kapalıdır ve çağrı yapılmaz): Claude çekimin ilk karesini, replik zamanlarını ve kuralların planını görüp aynı biçimde bir plan yazar: grup görselini karakterlere böler (katmanda `crop: [x0, x1]`, dilimler yerinde durur ve ayrı oynar), hareketleri anlatımın zamanlamasına oturtur, kamera hareketine gerekçe verir (panelde Türkçe not olarak görünür). Her çağrıdan önce izin kartı çıkar (tür "llm"), bütçe rezervasyonundan geçer; çekim başına yaklaşık 0,05 $. Geçersiz plan hatalarıyla bir kez geri gönderilir; yine geçersizse plan değişmez.
  - **Kukla rehberi** (`preview?dummy=true`): aynı planın görünüş taşımayan sürümü (düz renkli, adı yazılı siluetler; boyalı karede yalnızca çizgiler). Video modeline hareket ve kamera rehberi olarak verilmek içindir.
  - **Kukla rehberini video modeline ver** (çekim başına, `PUT /api/scenes/{id}/staging/guide {"on": true}`, varsayılan kapalı): sahnenin isteğine rehber referans videosu olarak eklenir (H3 Max `reference_video_urls`, istemde "Video 1"; Seedance 2.5 `video_urls`, "@Video1"). Rehber çekimin video süresiyle çizilir; parçadaki çekimlerin rehberleri sırayla tek videoda birleşir ve yalnızca parçanın **her** çekiminde açıksa gönderilir (H3 Max 2–15 sn). Üretimde yerel ve ücretsiz çizilir, sonra fal deposuna yüklenir. Bedeli artırır: H3 Max referans videosunu token'la sayar (ör. 480P 5 sn ≈ 12.480 token, 768P 5 sn ≈ 32.256 token; 4.096 token dahil, fazlası 0,02 $ / 1000), Seedance girdi saniyesini ekler. Ek bedel anahtarın yanında ve planın tahmininde görünür. Rehber görüntü özetine girer: plan değişince çekim yeniden üretilir.
  - Yerel çizilir ve FFmpeg ile birleştirilir (`POST /api/projects/{id}/animatic`; çıktı `animatic/{proje}/{özet}.mp4` ve kesme listesi). Çekim klipleri içerik-adreslidir; değişmeyen çekim yeniden çizilmez. Ücretsizdir.
  - Toplam süre ve sekans süreleri görünür.
- **Kurgu denetçisi › Ses:** kilit durumu, çekim süresi ve "sesten" etiketi görünür. Yönetici modunda iki ek bilgi var:
  - **Ses referansı: açık / kapalı.** Açıkken parçanın diyalog karışımı video isteğine eklenir. Alan adı şemadandır: Seedance 2.5'te `audio_urls`, H3 Max'te `reference_audio_urls`.
  - **Dudak senkronu durumu** (ücretsiz modda atlanır).
  - Ses referansı yalnızca istek planında ve kuru çalıştırmada görünür; karışım üretimde yerel olarak birleştirilip yüklenir. Bu görevde hiçbir ağ çağrısı yapılmadı.

### Müşteri onay döngüsü (Teslim › Müşteri, inceleme sayfası)

- **Onay kapıları:** Senaryo, Tasarım (varlıklar), Animatik, Taslak kurgu, Final ve Kabul.
  - Her kapının durumu: bekliyor, onaylandı ya da değişiklik istendi (`client_gates`, migration 032).
  - Değişiklik istenen kapı (engelleyici) ve müşteride bekleyen sürüm (uyarı) ilgili sekmenin noktasında görünür.
- **Sürüm etiketi:** müşteriye gönderilen her birleştirilmiş film `v001`, `v002`… diye etiketlenir (`POST /api/projects/{id}/versions {"gate": "final"}`).
  - Sürüm, gönderildiği anki filmi gösterir; sonradan birleştirilen film onu değiştirmez.
  - Teslim › Müşteri'de sürüm listesi ve hangi sürümün onaylandığı görünür.
- **İnceleme bağlantısı oluştur** (video kapıları): süreli, salt okunur, belirteçli bağlantı verir: `/panel/review/?token=…` (`POST /api/projects/{id}/review-links`; 1–30 gün; `DELETE /api/review-links/{id}` kapatır).
  - Sayfada yalnızca oynatıcı, proje ve sürüm adı, zaman kodlu not alanı (oynatıcının o anki zamanı otomatik alınır), "Onayla" ve "Değişiklik iste" var.
  - Belirteçli uçlar (`/api/review/{token}`, `…/video`, `…/notes`, `…/decision`) bütçe, motor, maliyet ya da iç ayrıntı döndürmez. Süresi dolan ya da kapatılan bağlantı 410 döner.
  - **Müşteriye yalnızca inceleme uygulaması açılır:** `review` servisi (8100, `app.review_main`) yalnızca inceleme sayfasını ve belirteçli uçları sunar; başka her yol 404'tür. Stüdyo (8000) proje, bütçe, render ve durdurma uçlarını girişsiz taşıdığı için dışarıya asla açılmaz. Dış adres `.env` içinde `REVIEW_PUBLIC_URL` ile verilir (ör. 8100'e yönlenen bir tünel ya da ters vekil); doluysa panel bağlantıyı bu adresle kopyalar.
  - Aynı kapıya yeni sürüm gönderilince kararı verilmemiş eski sürüm "yerini yenisi aldı" olur (migration 034): eski bağlantı yalnızca izlemeye açık kalır, karar ve not yeni sürümün bağlantısından verilir. Aynı sürüme aynı anda gelen iki karardan yalnızca biri geçer.
- Senaryo ve Tasarım kapıları video değildir. Müşterinin başka kanaldan gelen kararı Teslim › Müşteri'de "Müşteri onayladı" ya da "Değişiklik istedi" ile işaretlenir.
- **Notlar panele döner:**
  - Müşteri notu filmdeki zamandan çekime bağlanır.
  - Kurgu zaman çizelgesinde "MN Müşteri" izinde işaretçi olarak görünür: amber çözülmedi, yeşil çözüldü.
  - Kurgu › Notlar listesinde çözüldü / çözülmedi diye izlenir.
- **Revizyon turu sayacı:**
  - Kapının değişiklik isteği sayısı, sözleşmedeki sınırla gösterilir: "Revizyon 1/2". Sınır proje ayarıdır (`revision_rounds`, varsayılan 2); aşılınca kırmızı yazar ve yeni sürüm göndermek onay ister.
  - Her turun sanal maliyeti, önceki gönderimden bu yana yapılan harcamadır.
- **Kürasyon kaydı:** `client_note`, `client_approve`, `client_reject`, ayrıca `client_send`, `review_link`, `review_link_revoke`, `client_note_resolve`.

### Teslim şartnamesi, QC ve hak zinciri (Teslim › Teslim)

- **Teslim şartnamesi:**
  - Seçenekler: çözünürlük (1280×720 / 1920×1080 / 3840×2160), kare hızı (23,976 / 24 / 25), master kodeği (H.264 / ProRes 422 HQ), loudness hedefi (LUFS), altyazı (SRT), M&E mix ve yazısız sürüm.
  - Hazır ayarlar: "TV (Türkiye, 25 fps)" (1080p, 25, ProRes, -23 LUFS), "Web" (1080p, 24, H.264, -14 LUFS), "Platform (yüksek)" (2160p, 23,976, ProRes, -27 LUFS).
  - Kayıt: `PUT /api/projects/{id}/delivery` (`projects.delivery`, migration 033).
  - Final film bir sonraki birleştirmede bu biçimle çıkar: `post/timeline.py` çözünürlüğü, kare hızını ve loudness hedefini şartnameden alır, EDL/OTIO zaman tabanı da ona uyar.
  - Şartname yoksa eski sabitler (1280×720 ya da upscale edilmişse 1080p, 24 fps) sürer; mevcut filmler yeniden birleşmez.
- **QC raporu** (`POST /api/projects/{id}/qc`, final film üzerinde, yerel FFmpeg). Her kontrol geçti/kaldı ve zaman koduyla listelenir:
  - Siyah kare: `blackdetect`.
  - Donma: `freezedetect`.
  - Loudness: `ebur128`; entegre değer hedefin ±1 LU içinde, gerçek tepe ≤ -1 dBTP.
  - Fotosensitif: tam ekran ortalama parlaklıkta en az %10'luk zıt iki değişim bir parlama sayılır; herhangi bir saniyede 3'ten fazlası kalır. Harding / ITU-R BT.1702'nin yaklaşık karşılığıdır.
  - Çizgi titremesi: art arda üç karede açık-kapalı-açık salınan kenar piksellerinin payı yarım saniye boyunca %25'i aşarsa şüphe. Son karar gözle verilir.
  - PDF olarak indirilir (`GET /api/projects/{id}/qc.pdf`).
  - Kalan kontroller Kurgu zaman çizelgesinde "QC Kontrol" izinde kırmızı işaretçi olarak görünür.
- **Paket içeriği:** dosya listesi önce gösterilir:
  - master (`master.mov` ProRes ya da `master.mp4`) ve izleme kopyası (H.264, 720p);
  - stem'ler (diyalog, müzik, efekt) ve M&E;
  - `altyazi.srt` (replikler, ölçülen sesin süresiyle) ve yazısız sürüm;
  - EDL/OTIO ve QC raporu;
  - hak zinciri belgeleri, yapay zekâ beyanı, gerekirse `MINIMAX_H3.txt` ve `BENIOKU.txt`.
  - "Paketi oluştur" (`POST /api/projects/{id}/delivery/package`) zip'i yerel olarak kurar; QC güncel değilse önce QC çalışır.
- **Hak zinciri:** senaryo hak devri, ses oyuncusu sözleşmesi/rızası, müzik lisansı, model kullanım koşulları.
  - Her madde için belge yüklenebilir (`POST /api/projects/{id}/rights/{madde}?filename=…`).
  - **Yapay zekâ kullanım beyanı** servis geçmişinden otomatik üretilen tablodur: çekim, motor, işlem, tarih, mod (`GET /api/projects/{id}/rights/ai-declaration?format=csv`).
  - Eksik madde varken "Paketi oluştur" uyarır ama engellemez; eksikler pakette `BENIOKU.txt`'de işaretlenir. Yapılacaklar listesi eksik belgeleri ve kalan QC kontrollerini gösterir.

### 2D yayın güvenliği görünümleri

- **Güvenli alanlar:** action safe %93 (beyaz kesikli) ve title safe %90 (amber kesikli), ortada artı işareti.
  - Kurgu izleyicisinde görüntünün gerçek dikdörtgenine oturur (letterbox/pillarbox dahil); Storyboard karelerinde de görünür.
  - "Güvenli alanlar" anahtarı ya da her sayfada **G** tuşu açıp kapatır; seçim tarayıcıda hatırlanır.
- **Renk betiği** (Renk sayfası, klip şeridinin üstü):
  - Her sekansın baskın paleti yan yana; renk genişliği payıdır. Altında çekimlerin paleti, sağda stil kılavuzunun hedef paleti.
  - Paletler, her çekimin filmdeki klibinin orta karesinden deterministik k-ortalamalarla (LAB) çıkarılır.
  - ΔE, sekans paletinin hedefe ağırlıklı uzaklığıdır.
  - `GET /api/projects/{id}/color-script` klipler değişmedikçe önbellekten gelir; para harcamaz.
- **Boy sıralaması (line-up)** (Varlıklar › Boy sıralaması): karakterler uzundan kısaya, ortak taban çizgisinde ve 0,5 m'lik ızgarayla durur.
  - Boy, varlığın mevcut "Gerçek boyut" metninden okunur; yeni alan yok. Sıra: ölçü ("1,70 m", "30 cm"), sonra sözcük ("palm-sized", "çocuk", "dev"), yoksa varsayılan (insan 1,70 m, insan olmayan 1 m).
  - Tahminî boylar "~" ile işaretlenir.

### Dizi › Sezon › Bölüm (kırıntı yolu, dizi kütüphanesi, sürüm sabit)

Tasarım notu: [docs/dizi-hiyerarsisi.md](docs/dizi-hiyerarsisi.md). **Bölüm, bugünkü projedir:** bütçe, Kill-Switch, sürümler (v001…), müşteri kapıları, teslim ve kürasyon kaydı bölüm başına çalışır. Sezonu olmayan proje bağımsız film olarak kalır.

- **Kırıntı yolu** (alt bandın solu): `Dizi › Sezon 1 › Bölüm 3`. Dizi adı Proje yöneticisini, sezon ve bölüm parçaları kendi menülerini yukarı açar; Proje yöneticisi aynı ağacı kart kart gösterir.
  - Dizi menüsü: diziler (ilk bölüme gider), bağımsız filmler, "Yeni dizi…" (ilk sezonu ve 1. bölümüyle açılır) ve bağımsız filmi bir diziye bölüm olarak ekleme.
  - Sezon menüsü: sezonlar ve "Yeni sezon". Bölüm menüsü: numara, ad, durum ve teslim rozeti; "Yeni bölüm…".
  - URL'de yalnızca `?p=<bölüm>` kalır; dizi ve sezon bölümden türetilir.
- **Dizi kütüphanesi** (Varlıklar › Kapsam: Tümü / Dizi kütüphanesi / Bu bölüm):
  - Dizi varlığı bölüme kopyalanmaz, bağlanır. Senaryo işlenirken kütüphanede aynı adı taşıyan varlık kendiliğinden bağlanır; yoksa bölüme özel taslak açılır.
  - Kütüphaneye varlık eklemek ("Dizi kütüphanesine ekle") onu bu bölüme de bağlar. "Bu bölüme bağla" / "Bağı kaldır" (çekimde kullanılan varlığın bağı kaldırılamaz).
  - Dizi varlığının referans üretimi ve hareket testi panelin açık olduğu bölümün bütçesinden, ayarlarından ve stilinden yapılır.
- **Sürüm sabitleme:** bölüm varsayılan olarak kütüphanedeki son sürümü kullanır.
  - Dizi varlığının sürümü artınca (tarif, referans), o varlıkla görüntüsü üretilmiş bölümler eski sürüme sabitlenir: görsel özet sabit sürümü görür, hiçbir çekim kendiliğinden "değişmiş" olmaz.
  - Varlıklar sayfasında "Yeni sürüm var" kutusu ve Yapılacaklar listesinde uyarı çıkar. **Etkisini gör** yeniden üretilecek çekimleri ve tahmini sanal maliyeti gösterir (hiçbir şey yazmaz); **Yeni sürüme geç** bağı son sürüme taşır, **Geç ve yeniden üret** etkilenen çekimleri hemen kuyruğa verir.
  - Geçilmeden o varlıkla yeni görüntü üretilmez (lint kapalı olsa da çekim `blocked` olur): eski özetle yeni referans karışmaz.
- **Sürüm sabit (teslim kilidi):** Kabul kapısı onaylanınca (müşterinin inceleme bağlantısından ya da panelden) bölüm o film sürümüne ve dizi varlıklarının o anki sürümlerine kilitlenir.
  - Kırıntıda `Sürüm sabit · v004` rozeti ve bantta açıklama görünür.
  - Üretim, senaryo işleme, toplu ve taslak geçişler, stil etkinleştirme, bölüme özel varlık düzenlemesi ve dizi varlığının bağlanması 423 döner. Film birleştirme ve dışa aktarma açıktır.
  - Kilidi yalnızca yönetici, "kilidi aç" onay ifadesiyle açar (`POST /api/projects/{id}/unlock`); karar kürasyon kaydına düşer. Sabit sürümler korunur, hiçbir çekim kendiliğinden yeniden üretilmez.
- **Uç noktalar:** `GET/POST /api/series`, `POST /api/series/{id}/seasons`, `POST /api/seasons/{id}/episodes`, `POST /api/projects/{id}/episode` (sezona yerleştir / bağımsız filme dön), `GET/POST /api/projects/{id}/series-library`, `POST/DELETE /api/projects/{id}/series-assets/{asset}`, `GET/POST /api/projects/{id}/series-assets/{asset}/upgrade`, `POST /api/projects/{id}/unlock`.
- **Migration'lar:** `035_series.sql` (dizi, sezon, bölüm numarası), `036_series_assets.sql` (dizi kütüphanesi ve `episode_assets` bağları, sabit sürüm), `037_episode_lock.sql` (teslim kilidi). Sezon ve dizi bütçe tavanı (`038_series_budget.sql`, isteğe bağlı) henüz yok: bütçe bölüm ve sekans başınadır.
- **Kapsam dışı:** stil kılavuzu bölüm başına kalır; kürasyon kaydı, metrikler ve servis geçmişi bölüm başınadır.

## Panel asistanı (Claude)

Alt bandın sağındaki sohbet düğmesi asistanı açar. Asistan (`ASSISTANT_MODEL`, varsayılan `claude-opus-5-5`) projeyi
baştan sona izler: çekimlerin durumunu, skorlarını, anomalilerini, istemlerini ve bütçeyi okur, çekimin videosundan
kareleri çıkarıp kendisi bakar (`view_shot`), sorunu açıklar ve istenince düzeltir. Seçili çekim ve açık sayfa her
mesajla gider; "bu çekimde havada uçan bir şey var, düzelt" demek yeter.

- **Ücretsiz düzeltmeler hemen yapılır:** çekim tarifi, yönetmen notu, süre ve yönetmen istemi (`update_shot`); filmi
  yeniden birleştirme. Her değişiklik kürasyon kaydına `assistant_edit` olarak düşer, önceki değer saklanır.
- **Üreten her eylem onay ister:** yeniden üretim, yeni aday ve aday seçimi (ücretli modda dudak senkronu çalışabilir)
  sohbette tahmini bedelli bir kartla gelir: **İzin ver** (yalnızca bu eylem), **Bu oturum için tümüne izin ver** (bu
  sohbetteki sonraki eylemler sormadan başlar; "İzni kaldır" ile kapanır) ve **Vazgeç**. Onaylanan eylem panelin kendi
  uç noktasıyla başlar (Kill-Switch, bütçe rezervasyonu, referans eksiksizliği ve plan onayı aynen geçerli); karar
  kürasyon kaydına `assistant_approve` / `assistant_decline` olarak yazılır ve asistan sonucu bir sonraki mesajda öğrenir.
  Ücretli çağrı izin akışı (`app.budget.consent`) kuruluysa onay oraya da "izin verildi" olarak yazılır.
- **Bedel:** asistanın her yanıtı bir Claude çağrısıdır ve bütçe rezervasyonundan geçer (gerçek bedel belirteç
  kullanımından; sistem istemi ve geçmiş önbelleğe alınır). Kalan bütçe bir yanıtın tahminine yetmiyorsa çağrı yapılmaz
  ve proje dondurulmaz. Kareler nesne deposunda (`assistant/…`) saklanır.
- **Ücretsiz modda** Claude çağrılmaz: asistan yerel bir durum özeti (tamamlanan çekimler, harcama, hatalı çekimler)
  verir.
- **Uç noktalar:** `GET /api/projects/{id}/assistant`, `POST /api/projects/{id}/assistant/sessions`,
  `GET|DELETE /api/assistant/sessions/{id}`, `POST /api/assistant/sessions/{id}/messages` (yanıt arka planda yazılır,
  panel yoklar), `POST /api/assistant/actions/{id}/approve {scope: once|session}`, `POST /api/assistant/actions/{id}/decline`,
  `POST /api/assistant/sessions/{id}/allow-all?on=`. Migration: `043_assistant.sql`.

## Bütçe ve Kill-Switch

- Her çağrı önce `reserve` (atomik, limit aşılacaksa reddeder ve projeyi dondurur), sonra `commit` ya da hata durumunda `release` yapar.
- `spent ≥ limit × soft_budget_ratio` olunca *yumuşak limit* bayrağı kalkar: çok adaylı modda yeni tam dalga başlatılmaz, sahneler eldeki adaylarla tamamlanır; tek aday modunda üretim bütçe bitene kadar sürer. Panel **Bütçe azaldı** uyarısını bir kez, birkaç saniye gösterir; bütçe artırılınca bayrak iner.
- Hız bekçisi 30 saniyede bir son 10 dakikanın harcamasına bakar; `max_spend_per_10min` aşılırsa projeyi dondurur. Panel, yeni projeyi bu sınır bütçenin yarısı olacak şekilde açar: yerel motor saniyeler içinde üretir ve Seedance seçilmiş çekimler varsayılan 20 USD sınırını filmin ortasında doldurabilirdi.
- Bayat rezervasyon toplayıcı 5 dakikada bir, 60 dakikadan eski ve eşi olmayan rezervasyonları iade eder.
- Fiyatlar `backend/pricing.yaml` dosyasındadır: fal.ai, Higgsfield, ElevenLabs ve Claude fiyatları (Ekim 2026). Periyodik olarak güncelleyin.

### Ücretli ek işlemler için izin

Ücretli modda **video üretimi dışındaki** her ücretli çağrı (dudak senkronu, görsel üretimi: storyboard, ilk kare, referans,
görsel stüdyosu; ElevenLabs seslendirmesi; Claude ile metin; upscale) önce yönetmenin iznini bekler (`app/budget/consent.py`,
denetim bütçe rezervasyonunun girişinde, `killswitch.spend`). İzin yokken çağrı yapılmaz ve bütçeden para ayrılmaz; panelde
**Ücretli işlem için izin** penceresi açılır ve işlemi, çekimi ve tahmini tutarı gösterir:

- **İzin ver:** yalnızca listelenen işlem(ler) yapılır (aynı çekimde aynı tür için 30 dakika geçerlidir).
- **Bu oturum için tümüne izin ver:** panel bu sekmede açık kaldıkça bütün ücretli ek işlemler sormadan yapılır. Sekme
  kapanınca 15 dakika içinde düşer; **Ayarlar › Bütçe ve durum**'daki **İzni kaldır** hemen kaldırır.
- **Reddet:** çağrı yapılmaz. Reddedilen dudak senkronunda çekim senkronsuz biter; diğer türlerde çekim "İzin verilmedi"
  hatasıyla durur ve **Bu sahneyi baştan üret** izni yeniden sorar.

Video üretimi (H3 Max, Seedance, previs aktarımı, hareket testi), senaryo çevirisi ve Claude'un klip yorumu izin istemez;
ücretsiz modda hiçbir şey sorulmaz. İzin beklerken çekim **İzin bekliyor** durumunda kalır ve zincirin sonraki aşamaları çalışmaz; izin verilince
çekim kaldığı yerden sürer. Kararlar kürasyon kaydına yazılır. API: `GET /api/consent`, `POST /api/consent/{id}/grant`
(`scope: once|session`), `POST /api/consent/{id}/deny`, `POST /api/consent/allow` (bekleyen istek olmadan önceden izin),
`POST /api/consent/session/revoke`. İstek içinde yapılan ücretli çağrı izin beklerse uç nokta 428 döner; panel izni alınca
isteği yineler.

## Servis geçmişi (panelin Geçmiş sayfası)

Ücretli servislere yapılan her çağrı ayrıntılı bir kayıt bırakır; ücretsiz modda aynı iş, ücretli modda harcanacak tutarla
**sanal** olarak kaydedilir. Yönetici modunda alt banttaki **Geçmiş** düğmesi (ya da Ayarlar'daki servis sayfasından **Geçmiş**) açar:

- **Çağrılar:** zaman, işlem (video üretimi, ilk kare, storyboard karesi, varlık referansı, hareket testi, previs rehberinden
  video, düzenlenmiş kareden video, dudak senkronu, diyalog seslendirme, senaryo ayrıştırma), proje ve çekim ya da varlık,
  servis ve model, mod (gerçek ya da sanal), durum ve tutar. Proje, servis, mod, durum ve dönem süzgeçleri URL'de durur.
- **Ayrıntı:** sağlayıcıya gerçekten giden her istek (model ya da uç nokta, sağlayıcının istek kimliği, çözünürlük, kare sayısı,
  tohum, LoRA, belirteç ya da karakter sayısı, istem), tahmin ve işlenen tutar, süre, deneme numarası, bütçe rezervasyonu ve
  varsa hata (anahtar değerleri maskelenir). İstek kimliğiyle tutarı sağlayıcının panelinde doğrulayabilirsiniz; fal.ai yanıtı
  fatura tutarı döndürmediği için işlenen tutar fiyat tablosundan hesaplanır.
- **Özet:** gerçek ve sanal harcama, başarısız ve süren çağrılar; servis, model, işlem, proje ve gün dağılımı.
- **CSV indir:** süzgece uyan bütün çağrılar (UTF-8, Excel uyumlu).

Kayıt bütçe defteriyle aynı işlemde yazılır (`service_calls` tablosu, `app/budget/history.py`): rezervasyon satırı açar,
commit ya da release kapatır; geçmiş ile bütçe birbirinden ayrışmaz. Proje silinse de kayıt kalır (gerçek para harcanmıştır).
Ayarlar sayfasındaki servis harcamaları da bu kayıttan gelir ve gerçek ile sanal ayrı gösterilir. Bu sistemden önceki defter
kayıtları ilk açılışta aktarılır: modu ayar değişiklik kaydından, modeli etiketten çıkarılır ve panelde "tahmini" diye
işaretlenir. API: `GET /api/history`, `GET /api/history/summary`, `GET /api/history.csv`.

## Ücretli servisler (panelin Ayarlar sayfası)

Alt banttaki **Ayarlar** düğmesi (ya da mod rozeti) yönetici modunda bütün ücretli servisleri tek yerde gösterir ve düzenletir:

- **Servisler:** fal.ai (video: H3 Max ve Seedance; kareler, previs aktarımı, dudak senkronu), Higgsfield (isteğe bağlı: Kling 4.0 ve Happy Wan video), ElevenLabs (seslendirme) ve Anthropic (Hermes LLM). Her biri için anahtarın durumu (yalnızca maskeli: son 4 hane), **Bağlantıyı sına**, model ve uç nokta kimlikleri
  (varsayılana dönme ve model sayfası bağlantısıyla), motor seçimi (`TTS_ENGINE`, `HERMES_MODE`), kullanıldığı yerler, ilgili
  fiyatlar, bugüne kadarki harcama ve sağlayıcının hesap paneli bağlantısı.
- **Çalışma modu:** ücretsiz moddan ücretli moda geçiş, kutuya **ücretli moda geç** yazılarak onaylanır ve herhangi bir projede
  üretim sürerken reddedilir. Ücretsiz moda dönüş onaysızdır.
- **Fiyat tablosu:** `backend/pricing.yaml` panelde düzenlenir; kaydetmeden önce kodun kullandığı her fiyatın var ve pozitif
  olduğu denetlenir, yorumlar korunur. Bütçe rezervasyonları hemen yeni fiyatlarla yapılır.
- **Değişiklik kaydı:** kim neyi ne zaman değiştirdi (anahtar değerleri kaydedilmez).

Değişiklikler `.env` dosyasına (fiyatlar `backend/pricing.yaml`'a) yazılır; docker-compose bu dosyaları `api`, `worker`,
`worker-gen` ve `beat` konteynerlerine bağlar. Servisler **yeniden başlatılmadan** yeni ayarı kullanır: kayıt Redis'teki bir sayacı artırır, API
her istekte ve worker her görevden önce sayacı görüp `.env`'i yeniden okur. Panel yalnızca beyaz listedeki ücretli servis
ayarlarını yazabilir; veritabanı ve depo ayarlarına dokunamaz. Bağlantı sınaması yalnızca ücretsiz, salt okunur doğrulama
uçlarına gider (Anthropic model listesi, ElevenLabs hesap bilgisi, fal.ai ve Higgsfield kuyruk durumu) ve
üretim yapmaz.

### Ücretli deneme

1. **Ayarlar › fal.ai**'den anahtarı girin ve **Bağlantıyı sına**'ya basın; Türkçe senaryo için Anthropic anahtarı da gerekir.
2. **Ayarlar › Çalışma modu**: kutuya "ücretli moda geç" yazıp onaylayın (fal.ai anahtarı ya da kalite skorlayıcısı hazır
   değilse düğme kapalıdır).
3. **Senaryo › Yeni proje**: bütçeyi düşürün (ör. 3 USD), kısa ve diyalogsuz tek bir paragraf yazın ve **Senaryoyu işle ve
   üret**'e basın. Daha da ucuz deneme ayarları (480p, en çok 2 test + 2 tam klip, varlık onayı yalnızca uyarır, ses yerel)
   API'deki `trial` ön ayarındadır (`GET /api/meta` → `presets.trial`, `POST /api/projects` → `settings`). Tahmini maliyet
   `POST /api/estimate` ile hesaplanır.
4. **Kurgu** sayfasında adayları izleyin.
5. Bitince **Ayarlar › Çalışma modu › Ücretsiz moda dön**.

### Karakter referansıyla üretim

Bir karakterin görünüşünü bir görselle sabitlemek için: **Varlıklar** sayfasında karakteri seçip **Durağan görsel**
olarak yükleyin (ör. karakterin yüzünü net gösteren bir portre). Ücretli modda o karakterin geçtiği çekimlerin ilk
kareleri ve storyboard karesi Flux LoRA yerine **Flux Kontext** (`fal-ai/flux-pro/kontext`, görsel başına 0,04 USD) ile
bu görselden çizilir: yüz, saç, göz ve kıyafet korunur, sahne, poz ve kadraj prompt'tan gelir. Video yine bu kareden
(Seedance) üretilir. Görsel fal deposuna bir kez yüklenir (ücretsiz).

Taslak ve final motorlarında (H3 Max, Seedance 2.5) Flux kullanılmaz: kare yolunda karakterin durağan görseli ilk kareye
Qwen-Image-Edit-2511 ile girer (fal.ai'de; image 1 ana karakter), video bu kareden üretilir. Referans modunda (varsayılan)
çekimdeki karakterlerin, nesnelerin ve mekânın referans görselleri doğrudan video isteğine gider.

- Kontext tek görsel alır: çekimde birden çok referanslı karakter varsa ilki kullanılır. LoRA'sı olan karakterde LoRA
  kazanır.
- Kalite kapısı aynı görseli yüz kimliği için de kullanır (SFace); büyük portrelerde yüz bulunabilsin diye görsel
  ölçülmeden önce küçültülür.
- Durağan görsel yüklemek karakterin sürümünü artırır: o karakterin çekimleri bir sonraki üretimde yeniden çizilir.
- Uç nokta Ayarlar › fal.ai'den değiştirilebilir (`FAL_KONTEXT_ENDPOINT`), fiyatı `pricing.yaml`'da
  `image_per_image.flux_kontext`.

### Ücretli ses kapalı (deneme)

`paid_audio: false` proje ayarıyla (deneme ön ayarında kapalıdır) ücretli modda bile konuşma yerelde (Okur; model yoksa espeak)
üretilir ve dudak senkronu çağrılmaz: replikli çekimde rafine video olduğu gibi kullanılır. ElevenLabs ve fal dudak
senkronu bu projede hiç çağrılmaz. fal.ai anahtarı tanımlı değilse de dudak senkronu atlanır.

### Prompt çevirisi

Senaryoyu Türkçe yazar ve Türkçe görürsünüz; görüntü ve video modellerine her zaman İngilizce gider. Türkçe metinleri
(çekim tarifi, yönetmen notu, varlık tarifleri, mekân ve nesne adları, stil kılavuzu) **Claude** çevirir
(`ANTHROPIC_API_KEY`; model `TRANSLATION_MODEL`, Ayarlar › Anthropic).

- **Görmek için** Senaryo sayfasında paragrafın sağındaki küçük çeviri simgesinin üstüne gelin. Gösterilen metin modele giden
  metnin aynısıdır. Henüz çevrilmemişse Claude o anda senaryonun çevrilmemiş bütün paragraflarını birlikte çevirir (film
  kayıtlı olmalı: **Filmi kaydet** senaryoyu işlemeden filmi oluşturur).
- Simgeye hiç bakmasanız da eksik çeviri üretimden hemen önce yapılır. Claude çağrılamıyorsa (anahtar yok, bütçe yetmiyor)
  çekim Türkçe istemle üretilmez, sebebi çekimin hatasında yazar.
- Çeviriler saklanır (`translations` tablosu): metin değişmedikçe yeniden çevrilmez. Çeviri görsel özete girmez, hiçbir çekimi
  yeniden üretmez. Bütün film tek istekte çevrildiği için bedeli birkaç senttir; projenin bütçesinden düşer, izin penceresi
  sormaz ve Geçmiş'te "Senaryo çevirisi" olarak görünür.
- Karakter adları değişmez. Ad Türkçe bir sözse ilk geçtiği yerde İngilizcesi eklenir: `Sincap (the squirrel) walks…`. Replikler
  çevrilmez, Türkçe seslendirilir.
- Ücretsiz modda Claude çağrılmaz; yerel çizici Türkçe tarifi olduğu gibi kullanır. API: `POST /api/translations/lookup`
  (yalnızca saklananlar), `POST /api/projects/{id}/translations` (eksikleri çevirir). Gönderilen istem varyasyonun kaydında
  (`params.prompt`) durur.

### Claude'un klip yorumu

Ücretli modda üretilen her adaya **Claude** bakar: klipten saniyede bir kare alır (en az 6, en çok 16), bunları klibin başladığı
görselle (ör. kitap sayfası), karakterlerin onaylı görselleriyle ve sahnenin metniyle karşılaştırır. Bir kusurdan şüphelenirse o
bölgeye büyütülmüş ve daha sık karelerle **ikinci kez** bakar, yorum bu ikinci bakışın kararıdır. Yorum Kurgu'da solda,
**Adaylar** sütununda seçili klibin altında görünür.

- **Ne yazar:** sonuç (**Uygun**, **Küçük kusur**, **Sorunlu**), tek cümlelik özet, birkaç sözcükle kusurlar ve saniyeleri, bir öneri
  (ör. "Durağan'ı seçip yeniden üretin"). Panelde model adı yazmaz. Kusura basınca izleyici o saniyeyi gösterir. Küçük resmin köşesindeki nokta sonucun rengidir.
- **Yalnızca yorumdur:** adayın durumu, film ve kalite kapısı değişmez, yeni aday üretilmez. Kapının ölçümleri çizim tarzında ve
  karede küçük kalan karakterde yanılabildiği için ikinci bir gözdür.
- **Ne zaman:** yeni aday oluşunca ve elle düzeltilmiş klip yüklenince kendiliğinden; çok adaylı modda yalnızca rafine havuz.
  Klip başına tek yorum ödenir. Sahnenin metni sonradan değişirse yorumun altında **Yeniden kontrol ettir** çıkar.
- **Eski klipler:** klibin altındaki **Kontrol ettir** ya da Ayarlar › Üretim ayarları'ndaki **Yorumu olmayan N klibi
  kontrol ettir** (ikisi de fiyatıyla). Kendiliğinden kontrol aynı sayfadan kapanır (proje ayarı `clip_review`).
- **Bedel:** klip başına yaklaşık 0,05-0,11 $ (süreye ve ikinci bakış gerekip gerekmediğine göre). Filmin bütçesinden düşer, izin penceresi sormaz ve Geçmiş'te
  "Klip yorumu" olarak görünür. Kalan bütçe yetmiyorsa yorum atlanır, üretim durmaz.
- Model `REVIEW_MODEL` (Ayarlar › Anthropic), ikinci bakışın çabası `REVIEW_EFFORT`. Ücretsiz modda Claude çağrılmaz. API:
  `GET` ve `POST /api/projects/{id}/claude-review`, `POST /api/scenes/{id}/claude-review?variation_id=`.

Proje ücretli moda geçmeden önce oluşturulursa çekimler hemen yerel motorla üretilir ve sonradan geçişte yeniden üretilmez;
o durumda Kurgu'da **Bu sahneyi baştan üret** kullanın. Sanal bütçe tavanı ücretli modda gerçek harcamanın da sınırıdır:
dolunca Kill-Switch üretimi durdurur.

> Ayarlar ve Geçmiş yalnızca yönetici modunda açılır; paneli başkalarına açmadan önce `.env`'de `ADMIN_PASSWORD` tanımlayın
> (bkz. Ayarlar › Kullanıcı ve yönetici). Stüdyonun geri kalanında kullanıcı girişi yoktur: paneli internete açmayın.

## Video motoru: fal.ai (taslak MiniMax H3 Max, final Seedance 2.5)

Kendi barındırdığımız MiniMax H3 kaldırıldı: RunPod 2026-12-02'de, vast.ai 2026-12-04'te (kod, ComfyUI iş akışları, makine
yönetimi ve ayarlar). `.env`'de kalan `H3_*`, `VAST_*` ve `RUNPOD_*` satırları yok sayılır (`H3_KEYFRAME_REFERENCE` dışında),
silinebilir. Yönetmenin ücretli karşılaştırma testinde (aynı 5
referans, 10 sn, 16:9) kalite için **Seedance 2.5**, ucuz ve hızlı taslak için **MiniMax H3 Max** seçildi; Kling O3 elendi.

- **İş akışı:** yeni çekimler taslak motoruyla (`VIDEO_DRAFT_ENGINE=h3max`, proje ayarı `draft_engine` önce gelir) üretilir:
  çekim başına tek klip (kalite kapısından kalırsa en çok `fal_clip_attempts`, varsayılan 2). Beğenilen çekimde denetçideki
  **Seedance 2.5 ile yükselt** (ya da "İyileştir" işareti + iyileştirme geçişi) final motoruyla (`VIDEO_FINAL_ENGINE=seedance25`)
  yeniden üretir: aynı kare ve referanslar kullanılır (görsel özet motor ailesini görür, kare yeniden çizilmez), eski klip
  varyasyon olarak kalır. Eski `h3` çekimlerinin hazır klipleri filmde kalır; ücretli modda
  yeniden üretilemezler, denetçi H3 Max'e geçmeyi önerir (tek tık).
- **Mod (çekim başına):** onaylı başlangıç karesi (yüklenen kare ya da onaylanmış storyboard karesi) varsa image-to-video
  (bitiş karesi varsa `end_image_url`), yoksa reference-to-video: karakter, nesne ve mekân referans görselleri bu sırayla
  numaralanır, istem her birini tarifi ve numarasıyla yazar (Seedance `@Image1`, H3 Max `Image 1`; tarifteki `[Image1]` de
  kabul edilir). Denetçideki koşul seçici (`h3_mode`) bu iki moda eşlenir; seçilen modun gerekçesi denetçide yazar.
- **Kuyruk:** submit → status → result; `request_id` çekime yazılır (`scenes.fal_request`), görev yeniden başlarsa ya da panel
  kapanıp açılırsa bekleyen iş yeniden gönderilmez, sürdürülür. 4xx (ör. 422) yeniden denenmez, mesaj denetçide olduğu
  gibi görünür; yalnızca 5xx'te bir yeniden gönderim; zaman aşımında (Seedance 10 dk, H3 Max 6 dk) aynı iş bir pencere daha
  beklenir, sonra iptal edilir. Yerel dosyalar fal deposuna SHA-256 önbellekli yüklenir; çıktı gelir gelmez indirilip yerel
  depoya yazılır. Kayda tohum, `expanded_prompt` (H3), `draft_id` (Seedance) ve tahmini faturalanan birimler düşer.
- **Maliyet (bütçe kapısı çağrıdan önce):** Seedance 2.5 token = yükseklik × genişlik × (girdi videosu sn + çıktı sn) × 24 /
  1024; 480p/720p 0,0214 $, 1080p 0,0234 $ / 1000 token, video referansı varsa × 0,6; rezervasyona %25 pay (test: formül
  216 bin, fatura 260,28 bin token = 5,57 $). H3 Max: süre × 0,05 / 0,08 / 0,16 $ (480P / 768P / 1080P) + her girdi görseli
  1.024 token (4.096 dahil, fazlası 0,02 $ / 1000), × 1,05 (test: 10 sn 768P + 5 görsel ≈ 0,86 $). `pricing.yaml › fal_video`.
- **Kuru çalıştır:** `POST /api/scenes/{id}/render?dry_run=true` ve `GET /api/projects/{id}/render-plan?dry_run=true`
  fal.ai'ye gitmeden uç noktayı, tam istek gövdesini (dosyalar yerel anahtar ve SHA-256 olarak; yükleme yapılmaz), referans
  numaralandırmasını, maliyet tahminini ve motor/mod gerekçesini döndürür.
- **Kareler fal.ai'de**: Qwen-Image-2512 (`fal-ai/qwen-image-2512`, 0,02 $/MP), Qwen-Image-Edit-2511
  (`fal-ai/qwen-image-edit-2511`, 0,03 $/MP; zincir, compose, kırp + iyileştir), açı değişimi Multiple Angles LoRA ile
  (`fal-ai/qwen-image-edit-2511/lora`, 0,035 $/MP; `loras[].path` Hugging Face adresi, istem "<sks> azimut yükseklik
  uzaklık" biçiminde). Hazır `fal-ai/qwen-image-edit-2511-multiple-angles` uç noktası açıyı sayıyla ister ve "<sks>" metnini
  almaz, bu yüzden kullanılmaz. Kapılar (kimlik, kopya, ölçek, renk, çerçeve, sıçrama) değişmedi. Lightning'in fal karşılığı
  yok: `lightning` = 10 adım + `acceleration: high` (fiyat adımdan bağımsız).
- **Lisans:** fal.ai'deki MiniMax H3 Max "Commercial use" etiketlidir: çıktılarına lisans ya da bölge kısıtı uygulanmaz
  (kendi barındırdığımız MiniMax H3 ile üretilmiş eski kliplerin kısıtları sürer, bkz. *Eski MiniMax H3 klipleri: lisans*).

### En düşük maliyet, taslak tamamlama ve upscale

- **Varsayılanlar en ucuz** (test aşaması; proje ayarlarından yükseltilir): H3 Max 480P; Seedance 2.5 taslak (`draft:
  true`, 480p önizleme + `draft_id`). `SEEDANCE25_RESOLUTION` yalnızca taslak kapalıyken kullanılır.
- **Fiyatlar uç noktaya göre:** H3 Max image-to-video 0,03 / 0,048 / 0,096 $/sn (480P / 768P / 1080P), reference-to-video
  0,05 / 0,08 / 0,16 $/sn + 4.096 token'ı aşan referans için 0,02 $ / 1000 token. Seedance taslağı 480p token fiyatıyla
  (0,0214 $ / 1000 token). draft/complete yalnızca 1080p, 0,0234 $ / 1000 token (≈ 1,164 $/sn; 10 sn ≈ 11,6 $), tahmine
  %20 pay.
- **Taslağı 1080p'ye tamamla:** taslağın `draft_id`'si ve 7 günlük geçerliliği sahneye yazılır, panelde kalan süre görünür.
  Onay ekranı tahmini (ör. "≈ 11,6 $") ve daha ucuz seçeneği ("Upscale ile 1080p (≈ 0,07 $)") gösterir; bütçeyi aşan ya da
  süresi dolmuş tamamlama reddedilir. Tamamlanan parça klibi yeniden çekimlere kesilir; taslak kesimleri varyasyon kalır.
- **Upscale (1080p):** panelde klip ve çekim bazında; bütün film yalnızca API'den (Çekimler sekmesindeki düğme kaldırıldı); `UPSCALE_ENDPOINT` (varsayılan
  `fal-ai/bytedance-upscaler/upscale/video`: 30 fps'e kadar 1080p 0,0072 $/sn, 2K 0,0144, 4K 0,0288; 60 fps'te 2 kat, pro 10
  kat). Seçenekler: `fal-ai/kandinsky6-vsr` (0,00036 $ / çıktı MP / kare; en çok ~5 sn), `fal-ai/seedvr/upscale/video`
  (0,001 $ / MP), `fal-ai/flashvsr/upscale/video` (0,0005 $ / MP), `blackforestlabs/flux-video-upscale` (precise 1080p
  0,14 $/sn; en çok 20 sn). Upscale edilmiş klip ayrı varyasyondur (orijinal korunur), hedef fps kaynakla aynıdır (24).
  Upscale edilen çekimin otomatik renk eşlemesi sıfırlanır: eşleme upscale'den SONRA (film birleşince) yeniden yapılır;
  bütün film upscale'i son çekimin montajından sonra filmi yeniden birleştirir. Bütün klipler 1080p ise film de 1080p'dir.
- **İstem:** sahne kadrosu nesne olarak tanımlı canlıları da kapsar ("The cast of this scene: Nora, Pip and the Hens");
  çekime özel kadro yalnızca kendi satırında ("Only Nora and Pip in frame; the Hens are out of frame."); kamera dereceleri
  sade dile çevrilir ("from the left side", "low at ground level"); kamera cümlesi tekrar etmez. H3 Max istemi en çok 50.000
  karakter (şema), Seedance'ta sınır yok; aşılırsa önce tekrarlar, sonra görsel kısıtlar kısaltılır; planda karakter
  sayısı görünür.

### Passport Rush taksi testinden düzeltmeler (2026-10-12)

- Seedance 2.5 taslağında (`draft: true`) `generate_audio: false` fal'den 422 "Invalid parameters" aldı: taslakta ses her
  zaman açık gönderilir (fiyat aynı), modelin sesi indirilirken silinir; filmin sesi Hell Grind'den gelir.
- 4xx'te yeniden deneme yok: parçanın bütün çekimleri hemen `failed` olur, mesaj `last_error`'da; kilidi bekleyen kardeş
  görevler parçayı yeniden üretmez. Yönetmen yeniden render edince denenebilir.
- Referans modunda varlığın durağan görsel onayı yeterlidir (`asset_min_status` en çok `still_approved`); kuru çalıştırma
  dağıtımın referans denetimini aynen hesaplar (`lint`, `blocked`).
- Referans cümleleri tarifin tamamını ve varlığın değişmezlerini yazar ("Ada must always have: …").
- Parça üretilince bütün çekimlerin kazananı aynı anda değişir; kendi görevi olmayan çekimin ses/montajı kuyruğa verilir.
  Kazanan klibin motoru çekimin motorundan farklıysa denetçi bunu açıkça yazar.
- Klibi değişen çekimler (upscale, tamamlama, yükseltme) "eşleme bekliyor" olur; projede süren iş kalmayınca son
  montajdan sonra otomatik renk eşleme kendiliğinden çalışır (ücretli modda).
- Mekân referansı yalnızca görünüm içindir: her mekân satırında "Use Image N only for the look of the place
  (architecture, materials, colors, light); do not copy its camera position or viewpoint — stage the action as described
  in each shot." Çekimde kamera yüksekliği yazılmamışsa "camera at human eye level / street level". Mekânın tarifinde
  aerial, overhead, bird's-eye, from above, overpass geçiyorsa planda sarı uyarı: "Bu mekân referansı yukarıdan çekilmiş;
  sokak seviyesinde bir görsel yüklemeyi düşünün." (Wan 3.0 testi: üst geçitten çekilmiş otoyol referansı karakteri yola
  yukarıdan koşturdu.)

### Model karışımı ve parça bölme (karma kurgu testi)

- Bir whole_scene parçasının çekimleri yalnızca AYNI üretimden gelebilir. Yönetmen bir çekimde başka üretimin (ör. başka
  motorun) varyasyonunu seçerse uyarı: "Bu çekim başka bir üretimden; geçiş tutarsız olabilir. Bütün sahneyi bu motorla
  değiştir ya da bu çekimi ayrı üret." Tek tık: **Bütün sahneyi bu motorla değiştir** (`POST /api/scenes/{id}/generation/
  adopt`: o üretimin kesimleri bütün çekimlerin kazananı olur, yeniden üretim ve ücret yok) ya da sahneyi o motorla yeniden
  üret (`/scene-engine`, tahminli onay).
- Sahne içi model değişimi (`/shot-engine`, "Bu çekimi ayrı üret"): çekim ayrı üretilir (per_shot) ve önceki çekimin
  gerçek son karesiyle başlar (H3 Max `image_url`; Seedance `image_urls` başı + "starts exactly from @Image1"); sonraki
  çekim de aynı şekilde yeniden bağlanır. Model değişimi varsayılan olarak yalnızca sahne sınırında önerilir.
- Parça klibi sabit saniyelerden değil, klipteki gerçek kesmelerden bölünür (FFmpeg sahne değişimi skoru, eşik 0,3):
  kesmeler senaryodaki çekim sırasına eşlenir; sayı uymazsa en yakın (klip süresine ölçeklenmiş) planlı sınır kullanılır
  ve uyarı yazılır. Sınırlar planda ve Kurgu'da görünür.
- Karma ya da upscale'li kurguda klibi değişen her çekim (seçim, benimseme, upscale, tamamlama, yeniden üretim) "eşleme
  bekliyor" olur; montajdan sonra otomatik renk eşleme çalışır.

### Sahne sınırı karma testi düzeltmeleri

- **Montaj gerçek uzunluğu kullanır:** referans modu klipleri (parçadan kesilen segment, onun tamamlanmış ya da
  upscale'li kopyası) dudak senkronu ve montajda kırpılmaz; `duration_s` yalnızca plandır (ör. 3,917 sn'lik segment
  3,00'e inmez). Sahne müziği de gerçek uzunluğa göre üretilir. Kare yolu klipleri eskisi gibi hedef süreye kırpılır.
- **Senaryoyu yeniden kaydetmek:** metni değişmeyen çekimlerin süresi, kamerası, duygusu ve motoru korunur (yanıtta
  `unchanged`); yalnızca metni değişen çekim yeniden ayrıştırılır.
- **Seçim asla görüntü üretmez:** "Bunu kullan", yönetmen seçimi (override), ses, renk, revizyon ve otomatik renk eşleme
  yalnızca dudak senkronu, renk ve montaj çalıştırır (`post_only`). Plan `render=false` ile onaylanınca klibi olan çekim
  bitmiş hâline döner.
- **Stil değişikliği yalnızca işaretler:** `render:false` ile etkinleştirilen stil, tamamlanmış çekimleri "eski stil"
  olarak işaretler (`scenes.style_stale`, denetçide uyarı). Toplu ve otomatik dağıtımlar (render-all, senaryo yükleme)
  bu çekimleri yeniden üretmez; yönetmen sahne başına "Bu sahneyi baştan üret" ya da `render-all?restyle=true` ile ister.
  Eski sürüme dönülürse işaret kalkar.
- **Renk eşleme tek tur:** eşlemenin GRADE + MUX işleri yeni eşleme ya da kaba kurgu tetiklemez; turun son montajından
  sonra film bir kez birleşir ve bu birleşme eşlemeyi yeniden başlatmaz. Uygulanamayan çekimin sebebi olay mesajında
  (`color_auto_failed`: çekim + sebep). "Süreklilik kontrolü" düğmesi yalnızca ölçer.
- **Eksik montaj yok:** kendiliğinden birleştirme (kaba kurgu, upscale sonrası, eşleme sonrası, müzik değişince) yalnızca
  bütün çekimler bitmişken yapılır; değilse bekleyen çekimler olaya yazılır. Elle birleştirme her zaman mümkündür.
- **"Bu çekimi ayrı üret" onayı** maliyet tahminiyle açılır (`/shot-engine?dry_run=true`: yeniden üretilecek parçalar,
  toplam, kalan bütçe); onay gösterilen tutarla gider (`expected_usd`), bütçe kapısından geçer ve planı onaylar.

### Yönetmen istemi: LLM istem yazıcı, elle istem, sade kurallar istemi

fal playground'da elle yazılmış, yönetmen tarzı istemler (referans etiketleri eylemin içinde, somut sahneleme ve
oyunculuk, ses ayrı, ~2.000 karakter) otomatik istemden belirgin şekilde iyi sonuç verdi. Parçanın istemi artık üç
kaynaktan birinden gelir; plan hangisinin kullanıldığını gösterir (öncelik sırasıyla):

1. **Yönetmen istemi:** denetçideki planda "Yönetmen istemi yaz" (`PATCH /api/scenes/{id}` `{"prompt_override": "…"}`;
   boş metin siler). Parçanın ilk çekiminin `prompt_spec.override` alanına kaydedilir ve **olduğu gibi** gönderilir;
   yalnızca referans yazımı motora göre çevrilir (`[Image1]` / `@Image1` / `Image 1`). Kaydetmek planı ve onayı değiştirir,
   klibi yeniden üretmez (görsel özete girmez). Senaryo, stil ya da parça değişince silinmez; "eski olabilir" uyarısı çıkar.
   Kaydedince denetçide **"Bu istemle yeniden üret (≈$X)"** çıkar (`POST /api/scenes/{id}/prompt/rerender`, `dry_run=true`
   tahmin): tahminli onay planı onaylar ve bütün parçayı yeniden üretir; tahmin yükselmişse ya da bütçe yetmezse reddedilir.
2. **LLM istemi** (`PROMPT_WRITER=llm`, varsayılan): `PROMPT_WRITER_MODEL` (varsayılan `claude-opus-5-5`; boşsa
   `HERMES_MODEL`) parçanın istemini yazar (`ANTHROPIC_API_KEY`). Anthropic isteklerine örnekleme parametresi
   (temperature, top_p, top_k) hiçbir modelde gönderilmez (Opus 5.5 reddediyor). Girdi: senaryo paragrafları (mekân başlığı tekrarı olmadan), çekimlerin kamera/yükseklik/süre/duygu alanları,
   diyalog, kadro (kadrajda olan/olmayan), varlık tarifleri ve değişmezleri, referans numaraları (motorun biçiminde),
   stil (ışık, hareket), motor ve ses. Sistem istemi biçimi tarif eder (stil cümlesi + referans tanımları, "Shot k (a-bs),
   ölçek, kamera:" ve somut sahneleme, her eylemde referans etiketi, sonda animasyon + ses + en çok iki kısıt) ve
   yönetmenin iyi sonuç veren iki istemini örnek verir (`backend/app/engine/prompt_examples/`: `passport_rush.txt` fal
   playground istemi, `taxi_director.txt` taksi S001 yönetmen istemi). Doğrulama: çekim sayısı, sırası ve zamanları planla birebir, her referans en az bir çekimde eylem
   içinde, mekân bakış kuralı, "Mood:" ve "Visual constraints" yok, uzunluk 700–4.000 (hedef 1.500–2.500). Geçmezse bir
   kez hatalarla yeniden yazdırılır, yine geçmezse kurallar istemine düşülür ve uyarı verilir. Yazım `prompt_cache`
   tablosunda saklanır: girdi özeti değişmedikçe yeniden yazılmaz. Planda model, belirteç ve bedel görünür; yazılmadıysa
   tahmini bedel (`pricing.yaml › llm_models`: Opus 5.5 $4/$20, Sonnet 5.5 $2/$10, Haiku 5.5 $0,10/$0,50; 100k belirteci
   aşan istemde $0,50/$2,50, 1M belirteç başına). Çağrı hata verirse olayda tam mesaj, planda "LLM yazımı başarısız:
   <mesaj> — kurallar istemi kullanıldı" görünür; 10 dakika sonra ya da "İstemi LLM ile yaz" ile yeniden denenir. Yazım zamanı: parça plan onayına düşünce arka planda (`hg.write_prompt`), onay gerekmiyorsa üretimden
   hemen önce, ya da denetçide "İstemi LLM ile yaz" (`POST /api/scenes/{id}/prompt/write`, `dry_run=true` tahmin,
   `force=true` yeniden yaz). Ücretsiz modda ya da anahtar yokken çağrılmaz; kurallar istemi kullanılır, planda uyarı.
3. **Kurallar istemi** (LLM yokken): çekim satırlarında mekân başlığı ve "Mood:" yok; referans adları eylemde ilk
   geçtikleri yerde etiketli ("Ada (Image 1)"); kısıtlar iki cümle ("The cast of this scene is exactly …; no other
   people, animals or figures appear. No subtitles or text on screen; …").

### Referans + senaryo ile video (varsayılan; görsel üretimi yok)

`VIDEO_INPUT_MODE=reference` (varsayılan; `keyframe` eski kare yoludur, Qwen kodu duruyor): hat hiçbir kare ya da görsel
üretmez (Qwen, Flux, storyboard ve şerit çizimi yok; kare kapıları devreye girmez). Tek istisna yönetmenin elle kullandığı
Görsel stüdyosudur (varlık referansı üretmek için). Video yalnızca varlıkların onaylı
referans görselleri ve senaryodan üretilir.

- **Tüm sahne tek istekte** (`SCENE_RENDER_MODE=whole_scene`, varsayılan): aynı sahne başlığının çekimleri (S001_SH01,
  S001_SH02 …) tek istekte, çekim listesi biçimli istemle ("Shot 1 (0-3s), medium shot, static camera: … Nora says: "…".
  Mood: fear."). Toplam süre H3 Max'te 15, Seedance 2.5'te 30 saniyeyi aşarsa sahne çekim sınırlarından parçalara bölünür.
  Üretilen parça klibi çekim sınırlarından kesilir; her çekim kendi klibini alır (ses, renk, montaj ve kurgu değişmez).
  `per_shot`: her çekim ayrı istek.
- **Referanslar:** karakterler → nesneler → mekân, sabit sırayla numaralı (H3 Max "… is Image 1", Seedance "… is @Image1");
  gerçek boyut istemde ("Pip is tiny, palm-sized; much smaller than a hen."). Sınır: H3 Max 9 referans görseli (şema; toplam
  12 dosya), Seedance 30 (toplam 50); aşarsa çekim metinlerinde en az geçen mekân/nesne düşer, planda uyarı çıkar. Görseli
  olmayan varlık "eksik referans": render engellenir.
- **Süreklilik:** parçanın ilk çekimi `continuous` ise önceki klibin son karesi ffmpeg ile çıkarılır (üretim değil): H3
  Max'te `image_url`, referanslar `reference_image_urls`'te; Seedance'ta kare `image_urls`'ün başına konur, istem "the shot
  starts exactly from @Image1" der ve referans numaraları bir kayar. Kesmelerde kare verilmez. Önceki parça henüz
  üretilmediyse önce o üretilir.
- **Plan onayı** (`require_plan_approval`; boşsa ücretli modda açık): render'dan önce denetçideki kuru çalıştırma planı
  (motor, referanslar ve numaraları, istem, süre, maliyet) onaylanır (`POST /api/scenes/{id}/plan/approve`). Onay planın
  özetine bağlıdır: istem, referans, süre ya da motor değişince yeniden istenir.
- **Video kapıları:** üretilen klipten 0,5 sn'de bir örnek kare: kimlik (insan SFace, diğerleri OpenCLIP), kopya karakter
  sayımı, ölçek (gerçek boyut); kalırsa `fal_clip_attempts` kadar yeniden üretilir, sonra yönetmene kalır. Sonuçlar klip
  başına denetçide. Renk sürekliliği ve otomatik renk eşleme montajdan sonra.
- **Seedance 2.5 ile yükselt:** tek adımlı onay (tahmini toplam gösterilir); referans modunda bütün sahne yükseltilir, bu
  onay final planlarının onayıdır. Tahmin kalan bütçeyi aşarsa reddedilir.

## Higgsfield motorları: Kling 4.0 ve Happy Wan — isteğe bağlı

fal.ai'ye ek olarak iki model Higgsfield'in API'siyle kullanılabilir: **Kling 4.0** (motor kimliği `kling4`) ve Alibaba'nın
**Happy Wan**'ı (`happywan`; 2026-12-07'de MAGI-2'nin yerine geldi). Varsayılan değildirler; şu yollardan biriyle seçilirler:

- **Çekim denetçisi:** motor seçicide "Kling 4.0 (Higgsfield)" ya da "Happy Wan (Higgsfield)".
- **Proje ayarı:** `draft_engine` / `final_engine` (Ayarlar › Üretim ayarları).
- **Ayarlar › fal.ai › Taslak / Final video motoru:** `VIDEO_DRAFT_ENGINE` (yeni çekimler) ya da `VIDEO_FINAL_ENGINE`
  ("yükselt").

Anahtar **Ayarlar › Higgsfield**'e `KEY_ID:KEY_SECRET` biçiminde girilir (console.higgsfield.ai'de oluşturulur; iki parça
iki nokta üst üsteyle birlikte). **Bağlantıyı sına** var olmayan bir isteğin durumunu okur (404 = anahtar kabul edildi);
kuyruğa iş girmez. Taslak ya da final motoru Higgsfield'de iken anahtar yoksa ücretli moda geçilmez. Bakiye fal.ai'den
ayrıdır ve Higgsfield konsolundan yüklenir.

### Kling 4.0

- **Yalnızca ilk kareden (image-to-video, `kling-video/v4.0/image-to-video`):** çekimin yüklenen karesi (ör. kitap sayfası)
  ya da onaylı storyboard karesi videonun ilk karesidir; kare yoksa çekim üretilmez. Referans görselleri gitmez, denetçideki
  koşul seçimi bu motorda yoktur. Son kare "İlk kareyle aynı" seçilirse `end_image_url` olarak gider.
- **Sınırlar (API referansı ve ücretsiz `/estimate` ucu, 2026-12-04):** süre 3–30 sn (tam sayı), 720p ya da 1080p. Oran, ses,
  tohum ve negatif istem alanı yoktur; model her zaman sesli üretir, "Model sesi: Kapalı" iken ses indirilirken silinir.
- **Çözünürlük:** çekimin kendi seçimi, yoksa proje ayarı `kling4_resolution`, yoksa 720p.
- **Maliyet:** 720p 0,1257 $, 1080p 0,1879 $ / video saniyesi (`pricing.yaml › higgsfield_video.kling4`): 10 sn'lik çekim
  1,26 $ / 1,88 $.
- **Süre:** Higgsfield'de 5 sn'lik 720p klip 15 dakika sürdü. Panel bir işi en çok 58 dakika bekler; başlamış iş o zaman da
  kaybolmaz: "Bu sahneyi baştan üret" aynı videoyu beklemeyi sürdürür, ikinci kez ödenmez.

### Happy Wan

MAGI-2 (`magi2`) bu hesapta hiç açılmadı (403 `model_unavailable`) ve kaldırıldı; yerine Happy Wan geldi. Migration 055
MAGI-2 seçili çekimleri ve proje ayarlarını Happy Wan'a geçirir; `magi2` yalnızca eski kayıtların etiketidir, seçilemez.

- **Model (Higgsfield API referansı, 2026-12-07):** image-to-video (`alibaba/happy-wan/image-to-video`: ilk kare ve / veya
  son kare, en az biri) ve reference-to-video (`alibaba/happy-wan/reference-to-video`: en çok 50 görsel, 10 video (toplam en
  çok 45 sn), 10 ses). Süre 2–45 sn (tam sayı), 480p / 720p / 1080p, istem en çok 25.000 karakter; tohum ve negatif istem
  alanı yok. Yazıdan video da var (`alibaba/happy-wan/text-to-video`), hat kullanmaz.
- **Çözünürlük:** çekimin kendi seçimi, yoksa proje ayarı `happywan_resolution`, yoksa 480p.
- **Plan ve istem fal.ai motorlarıyla ortaktır:** referans modu, tüm sahne parçaları (45 sn'ye kadar tek istek), kuru
  çalıştırma ve plan onayı, kukla rehberi (`video_urls`), ses referansı (`audio_urls`, WAV'a çevrilir), video kapıları ve
  yükseltme aynı yoldan geçer. Referans görselleri istemde sırayla "Image 1", "Image 2" diye anılır (atıf sözdizimi
  belgelenmemiştir; ilk gerçek denemede doğrulayın). reference-to-video `image_url` almaz: sürekli geçişte önceki klibin son
  karesi Seedance'taki gibi `image_urls`'ün başına gider ve referans numaraları bir kayar.
- **Kuyruk (`app/live/higgsfield_video.py`, Kling 4.0 ile ortak):** dosyalar imzalı adrese yüklenir (anahtar yükleme
  adresine gitmez), iş `Idempotency-Key` ile gönderilir, durum 2 sn'den 10 sn'ye artan aralıkla sorgulanır. Kuyruk doluysa
  (429) `Retry-After` kadar beklenip yeniden gönderilir. Gönderilen iş Redis'e ve çekime yazılır: worker yeniden başlarsa iş
  yeniden gönderilmez, sürdürülür. 401 (anahtar), 402/403 (bakiye) ve `model_unavailable` üretimi durdurur; diğer 4xx ve
  içerik denetimi (`nsfw`) yeniden denenmez, mesaj denetçide görünür; 5xx'te iş bir kez yeniden gönderilir. Zaman aşımında
  (iki motorda da 29 dk) iş bir kez daha beklenir, sonra kuyruktaysa iptal edilir. Kill-Switch de kuyruktaki işi iptal eder.
  Başlamış iş iptal edilemez; kaydı durur ve aynı istek yeniden üretilince sürdürülür.
- **Maliyet:** (referans videolarının saniyesi + istenen video saniyesi) × çözünürlüğün saniye ücreti: 480p 0,05 $, 720p
  0,10 $, 1080p 0,20 $ (`pricing.yaml › higgsfield_video.happywan`; görsel ve ses referansı ücretsiz, üretilen ses dahil).
  10 sn'lik 480p sahne 0,50 $ (H3 Max 480P liste fiyatı aynı, ölçülen faturası %5 fazla); kukla rehberi de gönderilirse
  rehberin saniyeleri eklenir. İki motorda da Higgsfield yanıtı fatura tutarı döndürmez; kesin tutar Higgsfield
  konsolundadır. Servis geçmişinde "Higgsfield" satırı olarak görünür.

## Kare yolu: ilk kare, zincir ve süreklilik (`VIDEO_INPUT_MODE=keyframe`)

Aynı seed farklı çözünürlükte farklı kompozisyon verir; bu yüzden kare yolunda kompozisyon seed'le değil koşulla kontrol
edilir. Denetçideki koşul her çekim için seçilir (kısaltmalar H3 döneminden kalma: FL2VA image-to-video, Ref2VA
reference-to-video):

- **İlk kareden (FL2VA, varsayılan; karakterli çekimlerde de):** çekimin storyboard karesinin yazısız hâli (ya da
  yönetmenin yüklediği kare) her varyasyonun ilk karesidir; test turu (480p) ve tam tur (720p) aynı kareden başlar. Ücretli
  modda kare fal.ai'de çizilir: karakterli çekimde **Qwen-Image-Edit-2511** ile karakterin onaylı referansından
  (image 1 ana karakter — çekim tarifinde adı ilk geçen —, image 2 / 3 ikinci karakter ya da mekân;
  istem "Elif is the person in image 1" diye başlar, ardından çekim tarifi, kamera ve proje stili), karaktersiz çekimde
  Qwen-Image-2512 ile metinden. Ayarlar: `KEYFRAME_CHARACTER_PROVIDER` (qwen_edit varsayılan | qwen) ve
  `QWEN_EDIT_MODE` (Tam 40 adım / Orta 20 adım / Lightning 10 adım, hızlandırma yüksek; projede Ayarlar › Üretim ayarları'ndan da
  seçilir). Kare videoyla aynı kalite kapısından geçer;
  Qwen-Image-Edit karesinde ayrıca karedeki yüz referansa SFace ile en az `identity_threshold` (0,60) benzemelidir. Geçemezse
  yeni seed'le en çok 2 kez yeniden çizilir (her deneme maliyetiyle harcama geçmişine yazılır); yine olmazsa çekim "Kare
  inceleme gerekiyor" olur, kare ve skor denetçide görünür ve video üretilmez (**Kareyi yeniden çiz** yeni seed'ler dener;
  **Kareyi elle onayla** kareyi gözle kabul edip video aşamasına geçer). Robot, hayvan gibi karakterler Varlıklar'da
  "İnsan değil" olarak işaretlenir: onlarda yüz aranmaz, görsel benzerlik (OpenCLIP ve DINOv2) ölçülür. Varlıklarda
  **Değişmez özellikler** (ör. Bolt: "exactly one bent antenna with a small bulb") her kare ve video istemine eklenir.
  "Kimlik kayabilir" uyarısı yalnızca karakterli çekimin karesi düz Qwen-Image'dan geldiyse çıkar. Seedance çekimleri de
  aynı kareyi image-to-video başlangıcı olarak kullanır. Kareyi yine de
  onaylayabilir ya da **Kendi ilk kareni yükle** ile kendi karenizi verebilirsiniz (yüklenen kare storyboard'un yerine geçer,
  çizim ve ücret yoktur). İlk kare kaynağı yoksa (ne `keyframe.json` ne fal.ai anahtarı) FL2VA çekimi üretilmez ve neden
  denetçide yazar.
- **Sahneler arası süreklilik (anahtar kare zinciri):** bir sekansta çekimlerin ilk kareleri sırayla çizilir (K1, K2 …).
  Kn, Qwen-Image-Edit ile image 1 = K(n-1) ve karakterlerin durağan referanslarıyla çizilir (dünya tutarlılığı: oda,
  nesneler, ışık); yeni sahne başlığı zinciri kırar (kare referanslardan). Kn çizilmeden K(n+1) çizilmez; kare kalite
  kapısı Kn ile K(n-1) arasında karakter bölgesi dışındaki mekân benzerliğini (DINOv2) ölçer (`continuity_threshold` 0,70;
  kesmede `cut_continuity_threshold` 0,60). Bir kare yeniden çizilince ona bağlı kareler ve klipler "eski" olur; denetçide
  **Sonraki N kareyi yeniden çiz** çıkar ve etkisi (kare, klip, tahmini maliyet) önce gösterilir.
  - **Geçiş otomatik sınıflanır:** aynı mekân + aynı kadro + aynı kamera ölçeği → *devam* (continuous); kadro ya da kadraj
    değişirse → *kesme* (cut). Senaryoda `CUT TO:` / `KESME:` kesmeyi, `CONTINUOUS:` / `DEVAM:` devamı zorlar; yönetmen
    denetçiden çekim bazında da seçer. Gerekçe denetçide yazar ("kadro aynı: Bolt+Mila", "kadraj değişti: geniş → orta").
  - **Zincirden gelen karakterler:** önceki çekimin karesinde olan, bu çekimde adı geçmeyen ve senaryoda çıktığı yazılmayan
    karakter (bu çekimin yazılı kadrosu öncekinin alt kümesiyse) kadroya otomatik eklenir: referansı, değişmezleri ve kimlik
    kapısıyla; panelde "zincirden gelen" etiketiyle. Kadro başka birine geçiyorsa ya da senaryo karakterin çıktığını
    söylüyorsa (`Mila leaves the attic.`) edit istemi karakterin kareden çıkarılmasını açıkça ister.
  - **Kesme karesi kadrajı açıkça ister** ("Reframe the camera for this shot: a medium shot of Bolt, 35 mm lens"); kapı
    karakter alanının istenen ölçeğe kabaca uyduğunu da denetler, tutmazsa yeniden çizer (son denemede "inceleme önerilir").
  - **Kesmede kamera nasıl değişir (yöntem):** Qwen-Image-Edit image 1'in kompozisyonunu korur, kamerayı metinle taşımaz
    (Kıvılcım SH03: üç denemede de SH02'nin kamerası). Yöntem çekim başına seçilir (Kurgu › denetçi › Kesme; boşsa otomatik):
    **kırp + iyileştir** (ölçek daralıyor, açı ≤ 15°): önceki çekimin son karesinde odak karakterin kutusu (DINOv2 yama
    haritası; insanda yüz kutusu) bulunur, karakter orada yoksa önce aynı kamerayla yerleştirildiği bir ara kare çizilir;
    16:9 kırpılır (en az 1,5 kat; yakın planda karakter alanı ≥ %25 hedeflenir, gerekirse gövde alttan kesilir), 1280x704'e
    büyütülür ve Qwen-Edit Lightning "iyileştirme" geçişiyle netleştirilir; jump-cut kapısı ≥ 1,5 kat yakınlaşmayı geçerli
    sayar. **Açı LoRA'sı** (açı ≥ 30°): Qwen-Image-Edit-2511 Multiple Angles LoRA (`<sks> front-left quarter view low-angle
    shot close-up`; en yakın 45° adım); Ayarlar'da `QWEN_EDIT_ANGLES=on` ve dosya volume'da `models/loras/` altında olmalı;
    kapalıysa ya da iki deneme kapıdan kalırsa kırp + iyileştir'e düşer. **Geniş plandan çizim** (ölçek genişliyor). Tahmin
    uç noktası iki yolu ayrı kalem olarak gösterir; iş girdisi (LoRA adı ve gücü, kırpma kutusu) harcama geçmişine yazılır.
  - **Kadraja duyarlı kapı:** yakın planda (yakın, çok yakın) stil, ışık dili metni yerine çekimin onaylı karesine göre
    ölçülür (OpenCLIP görüntü benzerliği × LAB palet yakınlığı; kırp + iyileştir karesinde kırpıma, son karede ilk kareye);
    Kıvılcım SH03 klipleri metinle 0,06–0,33, kareyle 0,94–1,0. Karede küçük kalan insan olmayan karakterde (yama alanı
    < 0,10; geniş planda Bolt 0,04–0,08) DINOv2 benzerliği "ölçülemedi" sayılır, OpenCLIP benzerliği yine geçmeli.
    Kırp + iyileştir karesinde eşiğe ±0,02 yakın benzerlik "inceleme önerilir" olur. Kırp + iyileştir çekiminin son karesi
    ve video istemi kamerayı döndürmez (yan/dikey açı yazılmaz, son kare aynı dar kadrajda istenir).
  - **Renk sürekliliği, kamera değişince:** kesmede kamera değiştiyse (cut-in, açı LoRA'sı, kesme kamerası) sabit şeritler
    farklı içerik görür (Kıvılcım SH02 → SH03 yakın planda mavi pencere şeritleri kaplıyor: ΔE 5,6, gözle atlama yok).
    O geçişlerde şerit ve merkez dışı bütün alan ölçülerinin küçüğü alınır, eşik 1,5 kat gevşer (ΔL > 4,5 ya da ΔE > 6);
    Renk sayfası hangi ölçünün kullanıldığını yazar. "Çekimleri otomatik eşleştir" her çalışmada olay yazar: değişen
    çekimler, referans çekim ve atlananların sebebi (elle ayarlı, referansa zaten yakın, sınırlar içinde iyileşmedi…).
  - **Kırp + iyileştir son karesi:** karakter alanı başlangıç karesinin en az %80'i olmalı (Kıvılcım SH03: 0,297 → 0,226
    geriye açılmıştı); üç denemede tutmazsa son kare kullanılmaz, video son karesiz üretilir.
  - **Videoda mükerrer karakter:** video kapısı her 0,5 saniyede bir kare alıp yüzleri sayar (kimliği ölçülemeyecek kadar
    küçük yüzler de); çekimdeki insan sayısından fazla yüz en az iki örnek karede görülürse klip elenir, tek karede
    görülürse "inceleme önerilir". Nora SH01: ikinci Nora'nın belirdiği klip 0,75 ve 1,25 sn'de 2 yüz verdi; diğer 23 klip
    hiçbir karede 1'den fazla değil.
  - **Kırp + iyileştir sınırı:** kırpım 2,5 kattan fazla büyütülecekse (geniş planda boy boy karakterden yakın plan; Nora
    SH02 3,3×) ya da iyileştirme kırpımın kompozisyonunu korumazsa, o ve sonraki denemeler açı LoRA'sına (kapalıysa metinle
    kamera tarifine) düşer. Açı karesi yolunda da son kare başlangıç kadrajında kalmalı (alan ≥ %80, aynı plan ölçeği).
  - **Sıfırdan kurulum (compose):** yönetmen notunda poz/eylem fiili (kneel, sit, hold, cup, lie, jump, hop, stand on,
    diz çök, otur…) ya da çekimde gerçek boyutu yazılı karakter varsa kesme karesi boş tuvalde sıfırdan kurulur:
    image 1-2 karakterlerin durağan görselleri (yalnızca tasarım), image 3 mekânın görseli (yalnızca ışık ve ortam);
    kamera, poz, eylem ve boyut ilişkisi istemden. Pip SH03: mekân image 1 iken Nora referanstaki gibi ayakta, Pip
    baldır boyunda çizilmişti. Çekim tarifindeki poz fiilleri yalnızca öneridir (denetçide tek tıkla seçilir): kırp +
    iyileştir ve açı LoRA'sı önceki karenin pozunu taşıyarak başarılı oluyor.
  - **Gerçek boyut:** varlık sayfasında karakter ya da nesneye "Gerçek boyut" yazılır (ör. "tiny, palm-sized; much smaller
    than a hen"): istemlere girer ("draw Pip at this size, not at the size in its reference image") ve ölçek kapısı
    karakterin boyunu karedeki insanın yüz boyuyla karşılaştırır ("tiny/palm/minik/avuç" ≤ 1,5 yüz boyu, "small/küçük"
    ≤ 3; Pip SH03'teki dev civciv 2,8, SH01'deki doğru boy 1,2); tutmazsa yeniden çizilir, üç denemede kare reddedilir.
  - **Yüklenen ilk kare:** panelde görünür; son karesi yüklenen kareden aynı plan ölçeğinde çizilir (alan ≥ %80).
  - **Kare değişince:** her klip ilk ve son karenin içerik kimliğiyle (koşul) kaydedilir; kare yeniden çizilince eski
    koşulun klipleri yeniden kullanılmaz ve düzeltme sayacı sıfırlanır.
  - **Yönetmen seçimi:** kapıdan kalmış ama bugünkü kareden üretilmiş aday denetçide "Yine de kullan" ile 1. sıraya
    alınır (karantinadan geri alınır; kapının ölçümleri kayıtta kalır); test turu klibi için "Aynı seed ile 720p üret"
    tam tur çözünürlüğünde yeni klip üretir ve onu 1. sıraya koyar.
  - **Video nerede biter:** sonraki çekim *devam* ise FL2VA iki kare arasında üretilir (ilk kare Kn, `last_frame` K(n+1)).
    Değilse (kesme, yeni sahne, sekans sonu) video sonraki kareye "yolculuk" yapmaz: **çekim sonu karesi** Kn_end, Kn'den
    Qwen-Image-Edit Lightning ile çekimin kendi eylemi tamamlanmış hâli olarak çizilir (~0,007 $; kimlik, değişmez ve süreklilik
    kapılarından geçer; geçemezse video son karesiz üretilir) ve `last_frame` odur. Proje ayarı `chain_end_frame` ile kapatılır.
  - **Varış skoru:** klibin son karesi hedefe (K(n+1) ya da Kn_end) ne kadar vardı: DINOv2 tam kare benzerliği × 0,7 + son
    karedeki kimlik × 0,3. Kaydedilir ve rafine havuz sıralamasına girer (birleşik skor × 0,7 + varış × 0,3);
    `arrival_review_threshold` (0,85, gerçek veriyle kalibre edilecek) altı "inceleme önerilir". Devam eden çekimde DINOv2
    `transition_threshold` (0,80) altıysa aday elenir.
  - **Dikiş modu** (`seam_mode`): `keyframe` (varsayılan; çekimler paralel, dikiş anahtar karelerle) ya da `exact` (devam
    eden çekimin ilk karesi önceki çekimin kazanan klibinin gerçek son karesi; sıralı üretim, önceki çekim bitene kadar
    beklenir). `seam_crossfade_frames` (0-6) devam dikişlerinde filmde kısa geçiş yapar. Süreklilik denetimi devam
    dikişlerinde içerik benzerliğini de ölçer ("içerik sıçraması").
  - **Storyboard önce:** ücretli modda zincirli projede kare onayı varsayılan olarak zorunludur. Storyboard sayfasında
    zincir şeridi bütün ilk kareleri ve son kareleri geçişleriyle gösterir; **Şeridi onayla ve videoları başlat** tek tıkla
    onaylar (inceleme bekleyen kare onaylanmaz). Sorunlu kare yeniden çizilince sonraki kareler de (etki onayından sonra)
    yeniden çizilir.
  - **Tasarım kayması:** her edit isteminde "<karakter> must look exactly like image N" + değişmezler; değişmezlerden
    otomatik negatifler ("exactly one bent antenna" → second antenna, extra antenna, extra bulb). Senaryodaki durum
    sözcükleri (dark, off, broken, closed…) olumlu isteme "State: eyes dark." olarak, zıtları negatife yazılır.
  - **Tek örnek:** önceki karede zaten olan karakter "eklenmez", korunur ("keep the single Mila already in image 1
    unchanged"; durağan görseli yalnızca kimlik referansıdır) ve her istem "Each character appears exactly once" der.
    Kalite kapısı her karakterin karede tek örneğini arar: aynı kimliğe eşleşen birden fazla yüz (insan) ya da birbiriyle
    örtüşmeyen birden fazla benzer kırpım (robot) → "<karakter> karede birden fazla", kare elenir.
  - **Durum önce gelir:** senaryodaki ve yönetmen notundaki durum ("Bolt is still switched off, eyes dark and unlit")
    istemin en sonuna, referans ve değişmezlerden sonra yazılır: "Exception for this shot, overriding the reference images
    and the invariants: …"; negatife zıtları ("glowing eyes, lit eyes", değişmezdeki renkle "blue glow"). Değişmezi
    durumdan bağımsız yazın: "round glass eyes (glow blue only when switched on)". Son kare çekimin kendi durumunu korur.
  - **Kesmede kamera (30° kuralı):** kesmede ardışık iki çekim arasında en az bir plan ölçeği adımı (geniş → orta → yakın)
    ya da ≥ 30° yan açı farkı olur. Senaryo kamerası buna uymuyorsa (Kıvılcım: hepsi "orta, 35 mm") çekime kadroya göre bir
    kesme kamerası atanır (`camera_plan`; ör. Bolt'a yakın ve soldan alçak açı, iki kişilik orta ve ters açı); denetçide
    "otomatik kesme kamerası" etiketi görünür, kamerayı elle seçerseniz atanmaz. Kesme karesi önceki kareden değil mekânın
    geniş görüntüsünden (mekân durağan görseli, yoksa sahnenin ilk geniş planı) çizilir ve istem kamerayı açıkça taşır
    ("Move the camera closer and 35° to the left, slightly low angle: a close-up of Bolt"). **Jump cut kapısı:** kesmenin
    karesi önceki çekimin son karesiyle aynı kamerayla çizilmişse (karakter dışı bölgede ORB + homografi: iç oran ≥ 0,5,
    ölçek ~1, kayma < %5; Kıvılcım'daki üç kesme 0,82-0,90 / 0,97-1,00 / ≤ %1,1 ile yakalanır) kare yeniden çizilir, son
    denemede "jump cut riski" notu düşer. Kesme karesinin mekân benzerliği eşiği 0,35'tir (yeni bakış açısı).
  - **Kesme karesinin kaynağı:** kamera yaklaşıyor ya da aynı ölçekte dönüyorsa image 1 önceki çekimin son karesidir ve
    kamera ona göre tarif edilir (Kıvılcım: SH02 ve SH03 aynı geniş plandan çizilince aynı yeni açıya gitmişti); kamera
    uzaklaşıyorsa mekânın geniş görüntüsünden çizilir ve istem önceki çekimin bakış açısını tekrarlamamasını söyler.
    Kesme karesi her zaman "yeni bakış açısı: mekânda olmayan büyük nesne var mı" inceleme notunu alır. Yakın plan kadraj
    kapısı karakter alanını DINOv2 yama haritasıyla ölçer (SH03'teki küçük Bolt 0,09: yakın plan değil, yeniden çizilir).
  - **Durum kapısı, göz bölgesi:** parlama yalnızca yanan göz olabilecek toplu ve yeterince büyük lekelerden ölçülür;
    cam gözdeki pencere yansıması, yağmur çizgisi ve parıltı sayılmaz. Renk aktarımı kapılardan önce yapılır, kapılar
    saklanan kareyi ölçer. Kritik durumda **Kareyi elle onayla** şerit akışında zinciri sürdürür (sonraki halkalar çizilir),
    video şerit onayıyla başlar.
  - **Zincir durduğunda:** incelemedeki ya da güncel olmayan bir halkadan sonra hiçbir halka (devam çekimi dahil) çizilmez;
    önceki halka değişince sonraki halkalar onay beklemeye döner ve eski notları silinir.
  - **Karakter girişi:** aynı mekânda önceki çekimde olmayan karakter beliriyorsa denetçide seçilir: kesme (varsayılan,
    kamera belirgin değişir) ya da devam + giriş eylemi (ilk karede görünmez, videoda sağdan girer).
  - **Kamera hareketi:** pan, dolly, tilt gibi hareketler istemde ayrı bir cümleyle açıkça yazılır ("Camera movement: the
    camera slowly pans …"); kapı klipteki arka plan kaymasını ölçüp kaydeder, görülmezse "inceleme önerilir".
  - **Renk sürekliliği:** süreklilik denetimi karakter dışı bölgenin LAB ölçüsüyle karar verir (ΔL > 3 ya da ΔE > 4;
    sıcaklık da aynı bölgeden). Kıvılcım: renklendirilmemiş SH01 → SH02 ΔL −5,9 (atlama), diğer ardışık çekimler ΔL ≤ 2,3.
    Film birleşip denetim bitince **otomatik çekim eşleştirme** çalışır: sekansta karakter dışı ölçüsü medyana en yakın çekim
    referans olur, elle ayarlanmamış diğer çekimlerin pozlama, kontrast, doygunluk ve sıcaklığı sınırlar içinde çözülür ve
    GRADE + MUX çalışır (Renk sayfasında "otomatik eşleştirildi" ve **Geri al**; geri alınan çekim bir daha eşleştirilmez).
    Kaynakta: her kare çizilince karakter dışı bölgesinin LAB ortalaması ve sapması zincirdeki önceki kareye taşınır
    (sınırlı Reinhard aktarımı); H3 ilk karenin rengini taşıdığından fark baştan küçülür.
  - **Durum referansı ve durum kapısı:** Qwen-Image-Edit referans görselini metinden çok izler (gözleri yanık Bolt stili
    "eyes dark" istemini yendi). Çekim bir durumdaysa (kapalı / açık) karakterin kimlik referansı o durumun görseli olur:
    Varlıklar sayfasında **Durum: kapalı** (`state_off`) ya da **Durum: açık** (`state_on`) yüklenir (sürüm artmaz, kilitli
    varlığa da eklenir); yüklenmemişse sekansta aynı durumda olan ve durum kapısından geçen önceki karenin karakter kırpımı
    otomatik referans olur (`state_refs/…`). Durum kapısı karakter kırpımında ölçer: ışık rengi değişmezde yazıyorsa
    ("round glass eyes (glow blue only when switched on)") parlama çekirdeğinin payıyla (Kıvılcım: iki göz karanlık 0,13‰,
    tek göz yanık 0,6-0,8‰, iki göz yanık 4,5-4,8‰; eşik 0,3‰), yoksa OpenCLIP metin sondalarıyla. Tutmazsa kare yeniden
    çizilir; son denemede "inceleme önerilir: durum (eyes dark) tutmadı". OpenCLIP sondası her durumda kaydedilir; Kıvılcım
    karelerinde yanık ve karanlık gözleri güvenilir ayıramadığı için karar parlama ölçüsündedir.
  - **Durum değişen kare:** "off" çekimde karakterin görsel yuvasında yalnızca durum görseli vardır (normal durağan
    görsel hiçbir yuvada olmaz; iş girdisi yuva → anahtar olarak servis geçmişine ve günlüğe yazılır). image 1'de zaten olan
    karakter "unchanged" denmeden aynı yer ve pozda tutulur, tasarımı referansa göre düzeltilir ve durumu açıkça değiştirilir
    ("replace Bolt's eyes with dark unlit glass as in image 3"). "off" durumda tarif ve değişmezlerde ışık sözcüğü geçmez
    ("round glass eyes (dark and unlit)"); negatife "one glowing eye, mismatched eyes, glowing eye" eklenir. Durumu değiştiren
    olay ("eyes flicker and light up") ilk kareyi olaydan önceki durumda (gözler karanlık), son kareyi sonraki durumda çizer.
    Zincirde kritik durum (sonraki olay buna dayanıyor) son denemede de tutmazsa kare "Kare inceleme gerekiyor"da kalır ve
    video başlamaz; kritik değilse "inceleme önerilir" ile geçer.
  - **Sayılan parçalar:** "exactly one bent antenna with a small bulb" gibi değişmezler negatife "two bulbs, double bulb"
    olarak girer; nesne parçaları otomatik sayılamadığı için kare "… sayılamıyor, gözle kontrol edin" notunu alır.
  - **Eski kuralla üretilmiş klip:** kazanan klibin son karesi bugünkü dikiş kuralının beklediğiyle aynı değilse (geçiş
    sınıfı değişti, son kare eklendi ya da değişti) klip "eski kareden" işaretlenir ve plan (şerit onayı dahil) görüntüyü
    yeniden üretir.
  - **Değişiklik iste:** not, çekimin istemlerine "Director note: …" olarak girer (görsel özete girmez: notlu kare
    yeniden çizdirmeden de onaylanabilir). **Kareleri hazırla**
    önce etkisini gösterir (yeniden çizilecek kareler, eskiyecek klipler, tahmini maliyet), sonra değişiklik istenen kareyi
    yeni seed'lerle ve zincirde ondan türeyen kareleri sırayla yeniden çizer; eksik son kareleri de çizer. Denetçide
    **Bu kareyi ve sonrakileri yeniden çiz** aynı işi tek kare için yapar.
  - **Görsel önbelleği:** yeniden çizilen kare aynı dosyaya yazılır; panel adresi kare sürümünü taşır (`&v=`) ve
    `storyboard/` dosyaları ETag ile her seferinde doğrulanır.
  - **Süre:** H3 kare sayısını 17n+5'e yukarı yuvarlar (4 sn → 4,46 sn); montajda hedef süreye kesilir. Devam eden çekim
    baştan kesilir, varış ucu korunur.
- **Karakter referanslarıyla (Ref2VA, reference-to-video):** kare çizilmez; karakter, nesne ve mekân referans görselleri
  istekte gider ve istemde numaralarıyla anılır.

**Negatifler:** video motorları negatif istem almaz. Stil kılavuzunun ve çekimin negatifleri istemin sonuna
**pozitif kısıt** olarak eklenir ("bulanık" yerine "sharp focus with crisp, clean contours", "kalabalık" yerine "only the
listed characters are present"); istenmeyen şeyin adı isteme yazılmaz. Tanınmayan terimler servis geçmişinde "kısıta
çevrilemeyen negatifler" olarak görünür: kılavuzda pozitif bir ifadeyle yeniden yazın (`backend/app/style/constraints.py`).

### Toplu üretim: önce kareler, sonra videolar

Birden çok sahne birlikte işlenirken (**Hepsini üret**, senaryo işleme, taslak geçiş, stil ve renk değişikliği) önce bütün
storyboard kareleri kuyruğa girer; videolar ancak son kare bitince kuyruğa alınır. Karesi başarısız olan sahnenin videosu düşer; dondurma (Kill-Switch) bekleyen videoları
da iptal eder. Bu arada aynı sahne ikinci kez kuyruğa verilmez ("toplu üretimde" yanıtı). Tek sahnelik üretim eskisi gibidir.

### Eski MiniMax H3 klipleri: lisans

Kendi barındırdığımız MiniMax H3 (RunPod, vast.ai) kaldırıldı, ama onunla üretilmiş klipler projelerde durur ve MiniMax H3
Community License'a bağlıdır:

> Lisans, modelin **çıktılarının** (filmin) Avrupa Birliği, Birleşik Krallık, Güney Kore ve ABD'de kullanılmasını,
> dağıtılmasını ve gösterilmesini ayrı izin olmadan kapsamaz (§V.4). Çıktılar MiniMax H3 ve türevleri dışındaki hiçbir yapay
> zekâ modelini geliştirmek için kullanılamaz (§V.3). Yıllık geliri 20 milyon USD'yi aşan ticari kullanım yazılı izin ister;
> ticari ürünün arayüzünde "MiniMax H3" görünmelidir. Bu bir hukuki görüş değildir:
> https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/LICENSE

- Hattın model eğitimine giden tek yolu kürasyon kaydıdır (projeye özel kalite modeli için). `curation.jsonl` dışa
  aktarılırken gerçek H3 kliplerine bağlı kararlar ve H3 klibi üretilmiş sahnelerin kararları çıkarılır
  (`X-Hellgrind-H3-Records` başlığında sayısı; `?include_h3=true` denetim içindir ve onları `training_allowed: false`
  işaretiyle verir). Çekim paketi H3 çıktısı içeriyorsa `MINIMAX_H3.txt` bildirimi eklenir (`app/core/licensing.py`).
- Hatta LoRA ya da başka model eğitimi yapan kod yoktur.
- `h3_outputs` tablosu ve nesne deposundaki `h3-outputs/` dosyaları o dönemin ham çıktılarıdır; korunur, yeni kayıt eklenmez.

**fal.ai üzerinden Flux:** fal'ın FLUX.1 [dev] LoRA sayfası çıktıların ticari kullanıma açık olduğunu belirtir ("All
generated images are cleared for commercial use"); Flux Kontext [pro] BFL'in ücretli API modelidir. fal yolunu kullanırken
model ve çıktı lisansı fal'ın kullanım koşullarına bağlıdır; ticari dağıtımdan önce fal ve BFL koşullarını kendiniz
doğrulayın. Bu bir hukuki görüş değildir.

## Ücretli mod kilitli

`DRY_RUN=1` varsayılandır. Bu modda anahtar tanımlı olsa bile hiçbir ücretli API çağrılmaz:

- Ücretli kod yalnızca `backend/app/live/` altında durur ve yalnızca fonksiyon içinde yüklenir.
- Her giriş noktası `guard(anahtar_adı)` çağırır; `DRY_RUN=1` ya da boş anahtar `PaidCallBlocked` fırlatır. Kilit, bütçe rezervasyonundan **önce** çalışır; engellenen çağrı deftere iz bırakmaz.
- Testler bunu otomatik denetler: ücretli paketler `app/live` dışında import edilemez, anahtar değerleri `guard` dışında okunamaz, ücretsiz modda hiçbir ücretli paket yüklenmez, her giriş noktası tuzaklı bir ortamda hiçbir şeye dokunmadan engellenir.
- Gizli anahtarlar yalnızca `.env` içinde durur; `.env` commit'lenmez.

### Ücretli entegrasyonlar (Faz 18): yazıldı, hiç çalıştırılmadı

| Modül | Ne yapar |
|---|---|
| `live/fal_video.py` | İsteğe bağlı. Flux LoRA ile ilk kare (`fal-ai/flux-lora`), sonra Seedance (`bytedance/seedance-2.0/fast/image-to-video`; eski çekimlerde Wan 2.2 `fal-ai/wan/v2.2-a14b/image-to-video`); dudak senkronu `fal-ai/sync-lipsync/v2/pro`; previs aktarımı `fal-ai/wan/v2.2-a14b/video-to-video`. 429, 5xx ve zaman aşımı yeniden denenir. |
| `live/elevenlabs.py` | `eleven_multilingual_v2`; duygu `stability` ve `style` değerlerine eşlenir. |
| `live/hermes_llm.py` | LangGraph akışı: `Send` ile paralel çıkarma, doğrulama, en çok 2 tur onarım. Çıktı şeması kural tabanlı ayrıştırıcıyla aynı; replikler eksiltilemez ya da uydurulamaz. |

Uç nokta kimlikleri ve parametreler fal.ai ve ElevenLabs belgelerinden doğrulandı (2–3 Ekim 2026), paket imzaları gerçek paketlerden denetlendi. Testler sahte `fal_client`, sahte `httpx` ve sahte LLM kullanır; genel internete bağlantı testlerde yasaktır. Hiçbir ücretli çağrı hiçbir zaman yapılmadı. Her ücretli çağrı bütçe rezervasyonundan geçer (LLM çağrıları belirteç tahminiyle, sesler karakter sayısıyla, video ve dudak senkronu fiyat tablosuyla).

Ücretli modda akış:

- **Video:** varsayılan olarak fal.ai'de MiniMax H3 Max (taslak) ve Seedance 2.5 (final) doğrudan video üretir (bkz. *Video motoru: fal.ai*).
- **Önce görsel, sonra video (Seedance çekimleri):** her varyasyonun ilk karesi (Flux) ayrı üretilir, depoya konur ve videoyla aynı eşikle puanlanır (siyah ya da tek renk kare ve eşik altı skor elenir). Elenen karenin videosu hiç istenmez; panelde "ilk karede elendi, video üretilmedi" yazar. Video yalnızca geçen kareden üretilir; varyasyonun bedeli kare + videodur. Ücretsiz modda yerel motor doğrudan video çizer.
- **Storyboard karesi** bestecinin prompt'uyla tek bir Flux karesidir; üzerine çekim bilgisi yazılır. fal.ai anahtarı yoksa yerel kare çizilir (ücretsiz).
- **Previs rehberi** Wan 2.2 video-to-video ile stile aktarılır (`strength` 0,65: hareket ve kompozisyon rehberden, görünüm stil kılavuzundan). Ücretsiz modda rehber renklendirilip kullanılır ve aynı uç noktanın fiyatı sanal olarak düşer.
- **Referans üretimi** (*Varlıklar* sayfasında *Referans üret*): karakter için taslak motorundan yörünge hareketli 4 sn'lik dönüş videosu (durağan görseli varsa ondan başlar), mekân ve nesne için tek Flux karesi (fal.ai). Ücretsiz moddaki yerel taslak da artık bu fiyattan düşer.
- **Hareket testi** varlığın onaylı referans görselinden başlar (taslak motoruna ilk kare olarak verilir, Flux çağrılmaz): sınanan, onaylanan referansın kendisidir.
- **Düzenlenmiş ilk kare** yüklenince varyasyonun motoruyla prompt, seed, çözünürlük ve süresiyle videoya çevrilir; bedeli yalnızca videodur. Aynı kare yeniden yüklenirse yeniden ödenmez.
- İstek içindeki ücretli çağrının hataları Türkçe yanıtlanır: kilit 409, bütçe 423, sağlayıcının geçici hatası (3 denemeden sonra) 503.

Bilinmesi gerekenler:

- fal yanıtı fatura tutarı döndürmez; harcama `pricing.yaml` tahminidir. `tts_per_1k_chars` ve `llm_per_million_tokens` kalemleri doğrulanmış değildir: ücretli moda geçmeden önce kendi planınıza göre güncelleyin.
- Seedance en az 4 sn üretir ve tohum kabul etmez; 3 sn'lik bir çekim 4 sn faturalanır. Wan (eski çekimler) 17–161 kare (16 fps) üretir.
- **Ücretli modda kalite kapısı gerçek skorlayıcıyı kullanır** (bkz. *Kalite skoru*). Sahte skor ücretli modda hiçbir koşulda kabul edilmez; gerçek skorlayıcı kullanılamıyorsa (paket ya da model dosyası yok) kademeli üretim para harcanmadan önce durur. Sırada: düşük skorda istemi revize eden düzeltme grafiği, Pinecone ile karakter vektörleri ve iki katmanlı önbellek, kürasyon kayıtlarından projeye özel kalite modeli.
- Ücretli entegrasyonları denemek için ayrıca `pip install -r backend/requirements-live.txt` gerekir. Bunu açık onay olmadan yapmayın; `DRY_RUN=0` ile hiçbir şeyi açık onay olmadan çalıştırmayın.

## Ayarlar

`.env` dosyasından okunur (örnek: `.env.example`). Başlıcaları:

| Ayar | Varsayılan | Anlamı |
|---|---|---|
| `DRY_RUN` | `1` | 1: hiçbir ücretli çağrı yapılmaz |
| `DRY_RUN_DEFECT_RATE` | `0.12` | Bilerek bozuk (siyah/donmuş) klip oranı: kalite kapısını sınamak için |
| `DRY_RUN_SCORE_MEAN` / `_SD` | `0.89` / `0.05` | Sahte CLIP skor dağılımı |
| `DRY_RUN_FAIL_RATE` | `0` | Geçici hata oranı (yeniden deneme testi için) |
| `GEN_CONCURRENCY` | `3` | Bir dalgada eşzamanlı üretim sayısı |
| `PURGE_MODE` | `quarantine` | `quarantine`: elenenler `quarantine/` önekine taşınır; `hard`: silinir |
| `TTS_ENGINE` | `okur` | `okur` (yerel Türkçe model; dosyası yoksa espeak), `espeak`, `tone` (yapay ton) ya da `elevenlabs` (ücretli; ücretsiz modda ya da projede ücretli ses kapalıyken yerel motor kullanılır) |
| `VOICE_CHECK` | `auto` | `auto`: Duyu-small modeli varsa replik sesleri yazıya dökülüp metinle karşılaştırılır; `off`: denetim yok |
| `QUALITY_SCORER` | `auto` | `auto`: ücretsiz modda sahte, ücretli modda gerçek skor; `dry`: her zaman sahte (ücretli modda üretim başlamaz); `real`: her zaman gerçek (ücretsiz modda da denenebilir) |
| `SCORE_FACE_WEIGHT` | `0.4` | Birleşik skorda yüz kimliğinin payı (karede yüz görünüyorsa) |
| `TRANSLATION_MODEL` | `claude-opus-5-5` | Türkçe senaryoyu görüntü modelleri için İngilizceye çeviren Claude modeli |
| `REVIEW_MODEL`, `REVIEW_EFFORT` | `claude-opus-5-5`, `medium` | Üretilen her adaya yorum yazan Claude modeli ve şüpheli anlara ikinci bakışın çabası (low, medium, high, xhigh, max) |
| `FAL_KEY`, `HIGGSFIELD_KEY`, `ELEVENLABS_API_KEY`, `ANTHROPIC_API_KEY` | boş | Ücretli servis anahtarları (panelin Ayarlar sayfasından da girilir) |
| `KEYFRAME_CHARACTER_PROVIDER` | `qwen_edit` | Karakterli çekimin ilk karesi: `qwen_edit` (Qwen-Image-Edit-2511, karakterin onaylı referansından) ya da `qwen` (Qwen-Image, yalnızca metinden; kimlik kayabilir) |
| `QWEN_EDIT_ANGLES` | `off` | Multiple Angles LoRA (kesmede açı değişimi); fal.ai'de `QWEN_EDIT_ANGLES_LORA_URL` adresinden yüklenir |
| `QWEN_EDIT_ANGLES_LORA` | `qwen-image-edit-2511-multiple-angles-lora.safetensors` | LoRA dosya adı (fal/Qwen-Image-Edit-2511-Multiple-Angles-LoRA, Apache-2.0) |
| `QWEN_EDIT_ANGLES_STRENGTH` | `0.9` | LoRA gücü (önerilen 0,8-1,0) |
| `QWEN_EDIT_ANGLES_MODE` | `full` | Açı karesinin kalitesi (`full` / `medium` / `lightning`; Lightning ile uyumu ilk gerçek koşuda karşılaştırılacak) |
| `QWEN_EDIT_MODE` | `full` | Karakterli ilk kare kalitesi: `full` 40 adım cfg 4 (~195 sn), `medium` 20 adım cfg 4 (~100 sn), `lightning` 4 adım cfg 1 (~15 sn); proje ayarı `qwen_edit_mode` önce gelir |
| `FAL_FLUX_ENDPOINT`, `FAL_WAN_ENDPOINT`, `FAL_SEEDANCE_ENDPOINT`, `FAL_LIPSYNC_ENDPOINT`, `FAL_WAN_V2V_ENDPOINT` | fal.ai model kimlikleri | Ücretli üretimin uç noktaları; `.env.example`'daki değerler varsayılandır |
| `ELEVENLABS_MODEL` / `HERMES_MODEL` | `eleven_multilingual_v2` / `claude-sonnet-5-5` | Seslendirme ve senaryo ayrıştırma modelleri |
| `ELEVENLABS_LANGUAGE` | `tr` | ElevenLabs dil kodu (`tr` ya da `auto`). `eleven_v4` ve `eleven_v3` dili Türkçeye sabitler; `eleven_multilingual_v2` dil kodu almaz ve bazı kelimeleri (ör. "Nine") İngilizce okuyabilir. Model ya da dil değişince ElevenLabs replikleri ayrı bir anahtarla yeniden seslendirilir (Ses › Geçici sesleri üret); eski dosyalar silinmez |
| `HERMES_MODE` | `rules` | `rules` (ücretsiz) ya da `llm` (Anthropic) |
| `PROMPT_WRITER_MODEL` | `claude-opus-5-5` | İstem yazıcının modeli (boşsa `HERMES_MODEL`) |
| `ASSISTANT_MODEL` | `claude-opus-5-5` | Panel asistanının modeli (ücretli) |
| `ASSISTANT_EFFORT` | `medium` | Panel asistanının çabası: `low`, `medium`, `high`, `xhigh`, `max` |
| `PROMPT_WRITER` | `llm` | Sahne istemi: `llm` (Hermes modeli yönetmen tarzı istem yazar; ücretli, anahtar yoksa ya da ücretsiz modda kurallara düşer) ya da `rules` |
| `CONFIG_ENV_FILE` | `/config/.env` (docker-compose) | Panelin yazdığı ayar dosyası; boşsa panelden düzenleme kapalıdır |

Proje ayarları (proje oluştururken verilir; Ayarlar › Üretim ayarları'ndan aday sayıları, çözünürlükler ve kimlik eşiği değiştirilir): `clip_threshold` 0,85 · `identity_threshold` 0,60 (insan karakterde 0-1 yüz kimliği — SFace kosinüsünün aynı kişi eşiği 0,363 çevresinde — bunun altında kalan ya da yüzü hiç görünmeyen aday rafine havuza giremez; kısa kenarı 80 px'ten küçük yüzde kimlik ölçülmez, eleme olmaz) · `look_threshold` 0,80 ve `look_dino_threshold` 0,84 (insan olmayan karakter — robot, hayvan, yaratık —: kare/klip ile referans arasındaki OpenCLIP görüntü benzerliği ve karenin kırpımlarıyla DINOv2 benzerliği; ikisi de geçmeli; yüz aranmaz) · `continuity_threshold` 0,80 · `cut_continuity_threshold` 0,60 · `transition_threshold` 0,80 · `qwen_edit_mode` boş (Ayarlar'daki QWEN_EDIT_MODE; full / medium / lightning) · `excellent_threshold` 0,92 · `min_pass_rate` 0,3 · `probe_n` 10 · `full_n` 50 · `wave_size` 10 · `refined_k` 3 · `max_correction_rounds` 2 · `probe_resolution` 480p · `full_resolution` 720p · `soft_budget_ratio` 0,8 · `max_spend_per_10min` 20 · `loudness_lufs` −23 · `lint_strictness` block (`off`: kontrol yok, `warn`: olay yazılır ama üretilir, `block`: engellenir) · `asset_min_status` locked (ya da `still_approved`, `motion_tested`) · `clip_review` açık (ücretli modda her yeni adaya Claude yorum yazar).

## Depo yapısı

```
docker-compose.yml  Makefile  .env.example
db/init/001_core.sql           ilk şema (PostgreSQL ilk açılışta uygular)
frontend/                      yapım stüdyosu paneli: Next.js (App Router) + TypeScript + SWR, statik dışa aktarım
  src/app/                     sayfa, kök düzen, globals.css (tasarım belirteçleri)
  src/components/              AppFrame (alt bant), PageBar (beş ana sekme ve üstlerinde açılan sayfa menüsü), ProjectManager, SettingsPage (ücretli servisler), HistoryPage (servis geçmişi), ScriptPage, StylePage, AssetsPage, BoardPage, EditPage
                               (havuz, izleyici, adaylar, zaman çizelgesi), Inspector, ComparePage, ColorPage, DeliverPage
  src/lib/                     api (istemci), panel (ortak durum, URL), text, compare ve timeline (saf mantık), media, i18n, types
  tests/                       vitest: metinler, karşılaştırma, zaman çizelgesi, tasarım sözleşmesi
backend/
  pricing.yaml  migrations/    fiyat tablosu, şema değişiklikleri
  app/
    config.py db.py models.py schemas.py storage.py migrate.py main.py
    budget/      killswitch (rezervasyon, dondurma, bekçiler), pricing, history (servis geçmişi)
    core/        hashing, rerender (Stateless Re-render planlayıcısı), state
    hermes/      rules (ayrıştırıcı), ingest (veritabanına yazma), lint (üretim öncesi referans kontrolü)
    engine/      procedural (yerel render), providers, iteration (kademeli üretim),
                 references (kare örnekleme, vektör, yerel taslak), motion_test (hareket testi),
                 storyboard (kare, onay kapısı, PDF), methods (previs rehberi, dış çekim, elle düzeltme),
                 paid (ücretli çağrıların ortak yolu: kilit, rezervasyon, yeniden deneme)
    style/       bible (sürümler, etkin sürüm, etki önizlemesi), composer (prompt bestecisi)
    curation.py  kürasyon kaydı (@curated: her durum değiştiren uç bir olay yazar)
    quality/     anomaly (FFmpeg), gate (skor, rafine havuz), scorer (gerçek skor: OpenCLIP, YuNet + SFace),
                 consistency (renk sıçraması, öneri), metrics (verimlilik)
    post/        audio, mux, grade (LUT ve renk ayarı), pipeline (LIPSYNC, GRADE, MUX), timeline (film ve sekans müziği),
                 export (EDL, OpenTimelineIO, çekim paketi)
    api/         projects, scenes, methods, grade, sequences, storyboard, assets, style, budget, history, export, services, panel,
                 plan, deps, uploads
    worker/      celery_app, tasks, dispatch
    live/        ücretli kilit (guard), fal_engines (H3 Max, Seedance 2.5), fal_qwen (kareler), fal_video,
                 higgsfield_video (Kling 4.0, Happy Wan), elevenlabs, hermes_llm, translate_llm, probe
  requirements-live.txt        yalnızca ücretli entegrasyonlar için ek bağımlılıklar
  requirements-quality.txt     gerçek kalite skorlayıcısı (ücretsiz, yerel modeller; imajda kurulu)
  scripts/smoke.py  scripts/fetch_models.py   duman testi; model dosyalarını indirip doğrulama
  tests/
```

## Sorun giderme

- **Panel boş ya da "Sunucuya ulaşılamıyor" diyor:** `docker compose ps` ile servisleri, `docker compose logs api worker` ile günlükleri kontrol edin.
- **Sahneler "Engellendi" diyor:** çekimdeki bir varlık henüz kilitli değil. Satırdaki eksik referans bağlantısına tıklayıp varlığı onay akışından geçirin, sonra Varlıklar sayfasında *Engellenen çekimleri yeniden dene*'ye basın. Referans kontrolünü bir proje için kapatmak isterseniz proje ayarlarında `lint_strictness: "off"` verin.
- **Üretim başlamıyor:** worker çalışıyor mu? Proje dondurulmuş olabilir (bütçe rayındaki uyarı bandı); *Üretime devam et*'e basın.
- **Sıfırdan başlamak:** `make reset` veritabanı ve MinIO dahil **her şeyi siler**; çalıştırmadan önce emin olun.
- **`/panel/` "Panel derlenmemiş" diyor:** imaj panelsiz derlenmiş (ör. `docker build backend` ile, compose'un `frontend` bağlamı olmadan). `docker compose up -d --build` paneli imajın ilk aşamasında derler.
- **Paneli geliştirmek:** `make web-dev` Next.js geliştirme sunucusunu `http://localhost:3000/panel/` adresinde açar ve `/api` isteklerini `HG_API_URL` (varsayılan `http://localhost:8000`) adresine yönlendirir; API Docker'da çalışırken anında yenilenen bir panel elde edilir.
- **Yazı tipi yüklenmiyor:** panel Archivo'yu Google Fonts'tan alır; çevrimdışıyken sistem yazı tipine düşer, işlev etkilenmez.
