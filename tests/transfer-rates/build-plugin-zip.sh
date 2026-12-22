#!/usr/bin/env bash
set -euo pipefail

# Genera el paquete instalable limpio (.zip) del plugin OnRoute México - Tabulador de Traslados.
# Excluye explícitamente tests/, herramientas de desarrollo, .DS_Store y archivos de configuración privada.
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
PLUGIN_SRC="$REPO_ROOT/wp-plugins/onroute-transfer-rates"
VERSION="$(grep -E "define\(\s*'ONROUTE_TR_VERSION'" "$PLUGIN_SRC/onroute-transfer-rates.php" | sed -E "s/.*'([^']+)'\s*\).*/\1/")"
OUT_ZIP="${1:-/tmp/onroute-transfer-rates-${VERSION}.zip}"

STAGE="$(mktemp -d /tmp/onroute-pkg-XXXXXX)"
cleanup() { rm -rf "$STAGE"; }
trap cleanup EXIT

mkdir -p "$STAGE/onroute-transfer-rates"
cp "$PLUGIN_SRC/onroute-transfer-rates.php" "$STAGE/onroute-transfer-rates/"
cp -R "$PLUGIN_SRC/includes" "$STAGE/onroute-transfer-rates/"
cp -R "$PLUGIN_SRC/admin" "$STAGE/onroute-transfer-rates/"

# Eliminar archivos basura del sistema operativo si existieran
find "$STAGE" -name '.DS_Store' -delete

mkdir -p "$(dirname "$OUT_ZIP")"
rm -f "$OUT_ZIP"
(cd "$STAGE" && zip -rq "$OUT_ZIP" "onroute-transfer-rates")

echo "Paquete generado: $OUT_ZIP"
unzip -l "$OUT_ZIP"
