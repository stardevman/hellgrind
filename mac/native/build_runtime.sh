#!/bin/bash
# Docker'sız Mac paketinin çalışma ortamını derler: mac/build/runtime
#   Python 3.12 (python-build-standalone) + backend paketleri (torch dahil), PostgreSQL 16 (zonky, taşınabilir),
#   Valkey (Redis uyumlu, kaynaktan), MinIO, FFmpeg/ffprobe (Homebrew + dylibbundler), DejaVu yazı tipleri,
#   Next.js paneli (statik), ses modelleri (Okur, Duyu-small), backend kodu, hgctl.py.
# Yalnızca Apple silikonlu (arm64) bir macOS'ta çalışır (GitHub: macos-15). Gerekenler: Xcode araçları, Homebrew,
# Node 22, gh (sürüm sorgusu), Go (MinIO yedek yolu). Ücretli hiçbir servis çağrılmaz.
set -euo pipefail
cd "$(dirname "$0")/../.."
ROOT=$(pwd)
RT="$ROOT/mac/build/runtime"
DL="$ROOT/mac/build/downloads"
[ "$(uname -m)" = arm64 ] || { echo "Yalnızca Apple silikonunda derlenir" >&2; exit 1; }
rm -rf "$RT"
mkdir -p "$RT/bin" "$DL"

step() { echo; echo "› $*"; }

step "Python 3.12 (python-build-standalone)"
PBS_JSON=$(gh api repos/astral-sh/python-build-standalone/releases/latest)
PY_ASSET=$(echo "$PBS_JSON" | jq -r '.assets[].name' \
  | grep -E '^cpython-3\.12\.[0-9]+\+[0-9]+-aarch64-apple-darwin-install_only\.tar\.gz$' | head -1)
PBS_TAG=$(echo "$PBS_JSON" | jq -r .tag_name)
curl -fsSL -o "$DL/$PY_ASSET" "https://github.com/astral-sh/python-build-standalone/releases/download/$PBS_TAG/${PY_ASSET//+/%2B}"
curl -fsSL -o "$DL/SHA256SUMS" "https://github.com/astral-sh/python-build-standalone/releases/download/$PBS_TAG/SHA256SUMS"
WANT=$(grep " $PY_ASSET\$" "$DL/SHA256SUMS" | cut -d' ' -f1)
GOT=$(shasum -a 256 "$DL/$PY_ASSET" | cut -d' ' -f1)
[ -n "$WANT" ] && [ "$WANT" = "$GOT" ] || { echo "Python SHA-256 tutmadı" >&2; exit 1; }
tar -xzf "$DL/$PY_ASSET" -C "$RT"          # → $RT/python
PY="$RT/python/bin/python3"
"$PY" --version

step "Backend paketleri (requirements, live, quality)"
"$PY" -m pip install --no-cache-dir --upgrade pip
"$PY" -m pip install --no-cache-dir -r backend/requirements.txt -r backend/requirements-live.txt \
  -r backend/requirements-quality.txt
"$PY" -m pip uninstall -y pytest >/dev/null 2>&1 || true
"$PY" -c "import fastapi, celery, psycopg, boto3, torch, open_clip, cv2, onnxruntime; print('paketler tamam', torch.__version__)"

step "PostgreSQL 16 (zonky embedded-postgres-binaries, darwin-arm64v8)"
MAVEN=https://repo1.maven.org/maven2/io/zonky/test/postgres/embedded-postgres-binaries-darwin-arm64v8
PGV=$(curl -fsSL "$MAVEN/maven-metadata.xml" | grep -oE '<version>16\.[0-9.]+</version>' | sed -E 's/<\/?version>//g' \
  | sort -t. -k1,1n -k2,2n -k3,3n | tail -1)
JAR="embedded-postgres-binaries-darwin-arm64v8-$PGV.jar"
curl -fsSL -o "$DL/$JAR" "$MAVEN/$PGV/$JAR"
WANT=$(curl -fsSL "$MAVEN/$PGV/$JAR.sha1")
[ "$(shasum -a 1 "$DL/$JAR" | cut -d' ' -f1)" = "${WANT:0:40}" ] || { echo "PostgreSQL SHA-1 tutmadı" >&2; exit 1; }
mkdir -p "$DL/pg" "$RT/pgsql"
unzip -o -q "$DL/$JAR" -d "$DL/pg"
tar -xJf "$DL"/pg/postgres-darwin-*.txz -C "$RT/pgsql"
"$RT/pgsql/bin/postgres" --version

step "Valkey (Redis uyumlu, BSD lisanslı; kaynaktan)"
VK_TAG=$(gh api repos/valkey-io/valkey/releases/latest --jq .tag_name)
curl -fsSL -o "$DL/valkey.tar.gz" "https://github.com/valkey-io/valkey/archive/refs/tags/$VK_TAG.tar.gz"
rm -rf "$DL/valkey" && mkdir -p "$DL/valkey"
tar -xzf "$DL/valkey.tar.gz" -C "$DL/valkey" --strip-components=1
make -C "$DL/valkey" -j"$(sysctl -n hw.ncpu)" BUILD_TLS=no MALLOC=libc valkey-server >/dev/null
cp "$DL/valkey/src/valkey-server" "$RT/bin/"
"$RT/bin/valkey-server" --version

step "MinIO"
if brew install minio >/dev/null 2>&1 && [ -x "$(brew --prefix)/bin/minio" ]; then
  cp "$(brew --prefix)/bin/minio" "$RT/bin/minio"
else
  GOBIN="$DL/go-bin" go install github.com/minio/minio@latest
  cp "$DL/go-bin/minio" "$RT/bin/minio"
fi
"$RT/bin/minio" --version | head -1

step "FFmpeg ve ffprobe (Homebrew; bağımlı kitaplıklar pakete kopyalanır)"
brew install ffmpeg dylibbundler >/dev/null
cp "$(brew --prefix)/bin/ffmpeg" "$(brew --prefix)/bin/ffprobe" "$RT/bin/"
chmod u+w "$RT/bin/ffmpeg" "$RT/bin/ffprobe"
dylibbundler -cd -of -b -x "$RT/bin/ffmpeg" -x "$RT/bin/ffprobe" -d "$RT/bin/lib" -p @executable_path/lib/ >/dev/null
if otool -L "$RT/bin/ffmpeg" "$RT/bin/lib"/*.dylib | grep -E "$(brew --prefix)|/usr/local/(opt|Cellar)"; then
  echo "FFmpeg hâlâ Homebrew yollarına bağlı" >&2; exit 1
fi
"$RT/bin/ffmpeg" -hide_banner -filters | grep -qE ' (loudnorm|sidechaincompress|lut3d|drawtext|blackdetect|freezedetect) ' \
  || { echo "FFmpeg süzgeçleri eksik" >&2; exit 1; }
"$RT/bin/ffmpeg" -hide_banner -encoders | grep -q libx264 || { echo "libx264 yok" >&2; exit 1; }

step "DejaVu yazı tipleri"
curl -fsSL -o "$DL/dejavu.tar.bz2" \
  https://github.com/dejavu-fonts/dejavu-fonts/releases/download/version_2_37/dejavu-fonts-ttf-2.37.tar.bz2
mkdir -p "$RT/fonts"
tar -xjf "$DL/dejavu.tar.bz2" -C "$DL"
cp "$DL"/dejavu-fonts-ttf-2.37/ttf/DejaVuSans*.ttf "$DL"/dejavu-fonts-ttf-2.37/LICENSE "$RT/fonts/"

step "Panel (Next.js, statik)"
(cd frontend && npm ci --no-audit --no-fund && NEXT_TELEMETRY_DISABLED=1 npm run build)
cp -R frontend/out "$RT/panel"

step "Backend kodu, şema, servis yöneticisi"
mkdir -p "$RT/backend" "$RT/db"
git archive --format=tar HEAD backend | tar -x -C "$RT" --exclude backend/tests --exclude backend/Dockerfile \
  --exclude 'backend/celerybeat-schedule*'
git archive --format=tar HEAD db/init | tar -x -C "$RT"
git show HEAD:.env.example > "$RT/env.example"
cp mac/native/hgctl.py mac/native/import_docker.py "$RT/"

step "Ses modelleri (Okur, Duyu-small)"
"$PY" backend/scripts/fetch_models.py "$RT/models-voice" --voice

step "Önderleme ve temizlik"
find "$RT/python" -name '__pycache__' -type d -prune -exec rm -rf {} + 2>/dev/null || true
"$PY" -m compileall -q -j0 "$RT/python/lib/python3.12" "$RT/backend" >/dev/null || true
rm -rf "$RT/python/lib/python3.12/test" "$RT/python/lib/python3.12/idlelib" "$RT/python/lib/python3.12/tkinter" \
  "$RT/python/lib/python3.12/site-packages/torch/include"
test ! -e "$RT/backend/.env" && test ! -e "$RT/.env"
du -sh "$RT" "$RT"/*
echo "✓ çalışma ortamı: $RT"
