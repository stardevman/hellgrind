.PHONY: up down reset smoke test test-quick logs ps panel web-dev web-build web-test dmg

up:        ## Tüm servisleri derle ve başlat
	docker compose up -d --build

smoke:     ## Uçtan uca duman testi
	docker compose exec api python -m scripts.smoke

test:      ## Tam test paketi (db/, panel kaynağı ve depo kökündeki iki dosya bağlanır; DB/depo testleri ayrı hellgrind_test veritabanında koşar)
	docker compose run --rm -v "$(CURDIR)/db:/db:ro" -v "$(CURDIR)/frontend/src:/frontend/src:ro" -v "$(CURDIR)/.gitignore:/.gitignore:ro" -v "$(CURDIR)/.env.example:/.env.example:ro" -e DRY_RUN=1 -e CONFIG_ENV_FILE= api python -m pytest -q

# Çalışma klasörü bağlanır (imajı yeniden derlemek gerekmez); kalite modelleri yüklenmez (gerçek modelli testler CI'daki gibi
# atlanır): az bellekle, saniyeler içinde başlar. BASE: karşılaştırılan commit, ör. make test-quick BASE=HEAD~1
# VIDEO=0: gerçek klip üreten testler atlanır (video hattına dokunmayan işlerde saniyeler sürer)
BASE ?= HEAD
VIDEO ?= 1
test-quick: ## Yalnızca değişen dosyalarla ilgili testler; canlıya almadan önce tam paketi (make test) çalıştır
	@files="$$(python3 backend/scripts/affected_tests.py $(BASE))"; \
	if [ -z "$$files" ]; then echo "Değişiklik yok: koşacak test yok."; exit 0; fi; \
	echo "Seçilen test dosyası: $$(echo $$files | wc -w)"; \
	docker compose run --rm --no-deps -v "$(CURDIR)/backend:/app" -v "$(CURDIR)/db:/db:ro" -v "$(CURDIR)/frontend/src:/frontend/src:ro" -v "$(CURDIR)/.gitignore:/.gitignore:ro" -v "$(CURDIR)/.env.example:/.env.example:ro" -e DRY_RUN=1 -e CONFIG_ENV_FILE= -e QUALITY_MODEL_DIR=/modeller-yuklenmez api python -m pytest -q -p no:cacheprovider --durations=5 $(if $(filter 0,$(VIDEO)),-m "not video") $$files

web-dev:   ## Panel geliştirme sunucusu (http://localhost:3000/panel/; /api çalışan API'ye, varsayılan :8000, yönlenir)
	cd frontend && npm install && npm run dev

web-build: ## Paneli statik olarak derle (frontend/out); imaj bunu kendisi yapar
	cd frontend && npm ci && npm run build

web-test:  ## Panelin tip denetimi ve birim testleri (Node 22)
	cd frontend && npm ci && npm run typecheck && npm test

panel:     ## Paneli tarayıcıda aç (macOS/Linux)
	@python3 -m webbrowser http://localhost:8000 || true

dmg:       ## Docker'sız Mac uygulamasını ve DMG'sini derle (Apple silikonlu macOS; çıktı mac/dist/)
	./mac/build.sh

logs:
	docker compose logs -f api worker worker-gen

ps:
	docker compose ps

down:
	docker compose down

reset:     ## Veritabanı ve MinIO dahil her şeyi sil
	docker compose down -v
