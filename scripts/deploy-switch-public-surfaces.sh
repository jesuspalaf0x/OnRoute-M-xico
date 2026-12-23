#!/usr/bin/env bash
set -euo pipefail

# ============================================================
# Cambio seguro y verificable de /guia-traslados-riviera-maya.html y /llms.txt
# desde copias estáticas a respuestas dinámicas servidas por WordPress.
#
# Garantías:
# 1. Registra justo antes de cada intento si cada URL era archivo estático o
#    respuesta dinámica.
# 2. Verifica por HTTP que WordPress sirva la matriz activa y ambas superficies
#    dinámicas (/index.php?onroute_tr_surface=guide|llms) ANTES de tocar archivos.
# 3. Conserva respaldos históricos fuera de public_html para recuperación manual y
#    genera respaldos propios de cada intento que retire archivos estáticos.
# 4. Tras el cambio, verifica por HTTP las URLs reales /guia-traslados-riviera-maya.html
#    y /llms.txt (HTTP 200, Content-Type, revisión activa e importes vigentes).
# 5. Ante cualquier fallo, restaura ÚNICAMENTE los archivos que ESTE intento retiró
#    (usando sus propios respaldos). Si ambas URLs ya eran dinámicas antes del intento,
#    NO escribe archivos estáticos en public_html.
# 6. Si falla cualquier verificación, aborta con código != 0 para que .cpanel.yml
#    NO publique index.html.
# ============================================================

DEPLOY_ARG="${1:-../../public_html}"
if [ ! -d "$DEPLOY_ARG" ]; then
  echo "[ERROR] Directorio de despliegue no encontrado: $DEPLOY_ARG" >&2
  exit 1
fi

DEPLOYPATH_ABS="$(cd "$DEPLOY_ARG" && pwd)"
PARENT_DIR="$(dirname "$DEPLOYPATH_ABS")"
BACKUP_DIR="${ONROUTE_SURFACES_BACKUP_DIR:-$PARENT_DIR/onroute-backups/public-surfaces}"

# Garantizar que el directorio de respaldo NUNCA quede dentro de public_html
case "$BACKUP_DIR" in
  "$DEPLOYPATH_ABS"|"$DEPLOYPATH_ABS"/*)
    echo "[ERROR] El directorio de respaldo ($BACKUP_DIR) no puede estar dentro de public_html ($DEPLOYPATH_ABS)." >&2
    exit 1
    ;;
esac

# Determinar URL base del sitio (variable explícita -> opción home de WordPress -> fallback producción)
SITE_URL="${ONROUTE_DEPLOY_SITE_URL:-}"
if [ -z "$SITE_URL" ] && [ -f "$DEPLOYPATH_ABS/wp-load.php" ]; then
  SITE_URL="$(php -r '
    $_SERVER["HTTP_HOST"] = $_SERVER["HTTP_HOST"] ?? "onroutemx.com";
    $_SERVER["REQUEST_URI"] = "/";
    @require $argv[1];
    if (function_exists("home_url")) {
      echo rtrim((string) home_url("/"), "/");
    }
  ' "$DEPLOYPATH_ABS/wp-load.php" 2>/dev/null || true)"
fi
SITE_URL="${SITE_URL:-https://onroutemx.com}"
SITE_URL="${SITE_URL%/}"

GUIDE_PUBLIC="$DEPLOYPATH_ABS/guia-traslados-riviera-maya.html"
LLMS_PUBLIC="$DEPLOYPATH_ABS/llms.txt"
GUIDE_HIST_BACKUP="$BACKUP_DIR/guia-traslados-riviera-maya.html"
LLMS_HIST_BACKUP="$BACKUP_DIR/llms.txt"

# Registrar el estado exacto previo a ESTE intento
PRE_GUIDE_MODE="dynamic"
PRE_LLMS_MODE="dynamic"
if [ -f "$GUIDE_PUBLIC" ]; then
  PRE_GUIDE_MODE="static"
fi
if [ -f "$LLMS_PUBLIC" ]; then
  PRE_LLMS_MODE="static"
fi
echo "[0/4] Estado previo al intento: guia=${PRE_GUIDE_MODE}, llms=${PRE_LLMS_MODE} (respaldos históricos en ${BACKUP_DIR})"

TMP_DIR="$(mktemp -d /tmp/onroute-switch-XXXXXX)"
cleanup_tmp() {
  rm -rf "$TMP_DIR"
}
trap cleanup_tmp EXIT

fetch_http() {
  local url="$1"
  local hdr_file="$2"
  local body_file="$3"
  local status="000"
  status="$(curl -sS -L --max-time 15 -D "$hdr_file" -o "$body_file" -w '%{http_code}' -H 'Cache-Control: no-cache' "$url" 2>"$TMP_DIR/curl.err" || true)"
  echo "$status"
}

echo "[1/4] Verificando por HTTP la matriz pública y las respuestas dinámicas previas en $SITE_URL..."

MATRIX_HDR="$TMP_DIR/matrix.hdr"
MATRIX_BODY="$TMP_DIR/matrix.json"
MATRIX_STATUS="$(fetch_http "${SITE_URL}/wp-json/onroute-rates/v1/public/matrix" "$MATRIX_HDR" "$MATRIX_BODY")"

if [ "$MATRIX_STATUS" != "200" ]; then
  echo "[ABORT] /wp-json/onroute-rates/v1/public/matrix respondió HTTP ${MATRIX_STATUS}. El plugin puede estar inactivo o sin revisión publicada. No se modificaron archivos." >&2
  exit 1
fi

EXPECTED_JSON="$TMP_DIR/expected.json"
if ! php -r '
$raw = file_get_contents($argv[1]);
$data = json_decode((string)$raw, true);
if (!is_array($data) || ($data["status"] ?? "") !== "active") {
  fwrite(STDERR, "Payload sin status=active\n");
  exit(1);
}
$ver = (int)($data["version"] ?? 0);
$rid = (int)($data["revision_id"] ?? 0);
$matrix = $data["matrix"] ?? null;
$catalog = $data["route_catalog"]["homepage_cards"] ?? null;
if ($ver < 1 || $rid < 1 || !is_array($matrix) || !is_array($catalog) || count($catalog) === 0) {
  fwrite(STDERR, "Payload incompleto (version/revision_id/matrix/route_catalog)\n");
  exit(1);
}
$tulumBase = array_flip(array_map("strval", $data["tulum_base_zones"] ?? []));
$minOut = (float)($data["minimum_outside_tulum_mxn"] ?? 1400);
$fmtNum = function($n) {
  $r = round((float)$n, 2);
  return (abs($r - round($r)) < 1e-9) ? number_format((int)round($r), 0, ".", ",") : number_format($r, 2, ".", ",");
};
$resolve = function($origin, $dests) use ($matrix, $tulumBase, $minOut, $fmtNum) {
  $out = !isset($tulumBase[$origin]);
  $row = is_array($matrix[$origin] ?? null) ? $matrix[$origin] : [];
  $prices = [];
  foreach ($dests as $d) {
    if (array_key_exists($d, $row) && is_numeric($row[$d])) {
      $p = (float)$row[$d];
      if (!$out || $p >= $minOut) $prices[] = $p;
    }
  }
  if (count($prices) === 0) return ["mxn" => "Cotización asistida", "min" => null, "max" => null];
  $mn = min($prices); $mx = max($prices);
  $mxn = ($mx - $mn > 1e-9) ? "$" . $fmtNum($mn) . " – $" . $fmtNum($mx) . " MXN" : "$" . $fmtNum($mn) . " MXN";
  return ["mxn" => $mxn, "min" => $mn, "max" => $mx];
};

$tqoCentro = $resolve("Aeropuerto de Tulum", ["Centro Tulum"]);
$tqoZh = $resolve("Aeropuerto de Tulum", ["Zona Hotelera 1","Zona Hotelera 2","Zona Hotelera 3","Zona Hotelera 4","Zona Hotelera 5"]);
$cunCentro = $resolve("Aeropuerto Cancún", ["Centro Tulum"]);

$fx = is_array($data["fx"] ?? null) ? $data["fx"] : [];
$fxAvail = !empty($fx["available"]) && isset($fx["effective_rate"]) && is_numeric($fx["effective_rate"]);
$fxRate = $fxAvail ? (float)$fx["effective_rate"] : null;
$tqoCentroUsd = ($fxAvail && $tqoCentro["min"] !== null) ? "$" . number_format((int)ceil($tqoCentro["min"] / $fxRate), 0, ".", ",") . " USD" : null;

echo json_encode([
  "version" => $ver,
  "revision_id" => $rid,
  "tqo_centro_mxn" => $tqoCentro["mxn"],
  "tqo_zh_mxn" => $tqoZh["mxn"],
  "cun_centro_mxn" => $cunCentro["mxn"],
  "fx_available" => $fxAvail,
  "fx_rate" => $fxAvail ? number_format($fxRate, 2, ".", "") : null,
  "fx_date_iso" => $fxAvail ? (string)($fx["fetched_at_iso"] ?? "") : null,
  "tqo_centro_usd" => $tqoCentroUsd,
], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
' "$MATRIX_BODY" > "$EXPECTED_JSON"; then
  echo "[ABORT] La matriz pública no devolvió una revisión activa válida con catálogo. No se modificaron archivos." >&2
  exit 1
fi

verify_surface_response() {
  local surface="$1"
  local url="$2"
  local status="$3"
  local hdr_file="$4"
  local body_file="$5"

  php -r '
$surface = $argv[1];
$url = $argv[2];
$status = (int)$argv[3];
$hdrRaw = (string)file_get_contents($argv[4]);
$body = (string)file_get_contents($argv[5]);
$exp = json_decode((string)file_get_contents($argv[6]), true);

if ($status !== 200) {
  fwrite(STDERR, "[CHECK FAIL] {$url}: HTTP {$status} (esperado 200)\n");
  exit(1);
}

$headers = [];
foreach (preg_split("/\r\n|\n|\r/", $hdrRaw) as $line) {
  if (strpos($line, ":") !== false) {
    list($k, $v) = explode(":", $line, 2);
    $headers[strtolower(trim($k))] = trim($v);
  }
}

$ct = strtolower($headers["content-type"] ?? "");
$expectedCt = ($surface === "guide") ? "text/html" : "text/plain";
if (strpos($ct, $expectedCt) === false) {
  fwrite(STDERR, "[CHECK FAIL] {$url}: Content-Type inesperado \"{$ct}\" (esperado {$expectedCt})\n");
  exit(1);
}
if (($headers["x-onroute-rates-status"] ?? "") !== "active") {
  fwrite(STDERR, "[CHECK FAIL] {$url}: falta cabecera X-OnRoute-Rates-Status: active (recibido \"" . ($headers["x-onroute-rates-status"] ?? "") . "\")\n");
  exit(1);
}
if ((int)($headers["x-onroute-rates-version"] ?? 0) !== (int)$exp["version"]) {
  fwrite(STDERR, "[CHECK FAIL] {$url}: X-OnRoute-Rates-Version=" . ($headers["x-onroute-rates-version"] ?? "") . " != {$exp["version"]}\n");
  exit(1);
}
if ((int)($headers["x-onroute-rates-revision"] ?? 0) !== (int)$exp["revision_id"]) {
  fwrite(STDERR, "[CHECK FAIL] {$url}: X-OnRoute-Rates-Revision=" . ($headers["x-onroute-rates-revision"] ?? "") . " != {$exp["revision_id"]}\n");
  exit(1);
}

if ($surface === "guide") {
  if (strpos($body, "data-rates-version=\"" . $exp["version"] . "\"") === false) {
    fwrite(STDERR, "[CHECK FAIL] {$url}: HTML sin data-rates-version=\"{$exp["version"]}\"\n");
    exit(1);
  }
  foreach (["tqo_centro_mxn", "tqo_zh_mxn", "cun_centro_mxn"] as $key) {
    if (strpos($body, $exp[$key]) === false) {
      fwrite(STDERR, "[CHECK FAIL] {$url}: HTML no contiene importe esperado {$key}={$exp[$key]}\n");
      exit(1);
    }
  }
  if ($exp["fx_available"] && $exp["tqo_centro_usd"] && strpos($body, $exp["tqo_centro_usd"]) === false) {
    fwrite(STDERR, "[CHECK FAIL] {$url}: HTML no contiene referencia USD esperada {$exp["tqo_centro_usd"]}\n");
    exit(1);
  }
} else {
  if (strpos($body, "Revisión publicada:** v" . $exp["version"]) === false) {
    fwrite(STDERR, "[CHECK FAIL] {$url}: llms.txt sin Revisión publicada v{$exp["version"]}\n");
    exit(1);
  }
  foreach (["tqo_centro_mxn", "tqo_zh_mxn", "cun_centro_mxn"] as $key) {
    if (strpos($body, $exp[$key]) === false) {
      fwrite(STDERR, "[CHECK FAIL] {$url}: llms.txt no contiene importe esperado {$key}={$exp[$key]}\n");
      exit(1);
    }
  }
  if ($exp["fx_available"] && $exp["tqo_centro_usd"] && strpos($body, $exp["tqo_centro_usd"]) === false) {
    fwrite(STDERR, "[CHECK FAIL] {$url}: llms.txt no contiene referencia USD esperada {$exp["tqo_centro_usd"]}\n");
    exit(1);
  }
}
' "$surface" "$url" "$status" "$hdr_file" "$body_file" "$EXPECTED_JSON"
}

PRE_GUIDE_URL="${SITE_URL}/index.php?onroute_tr_surface=guide"
PRE_LLMS_URL="${SITE_URL}/index.php?onroute_tr_surface=llms"

PRE_GUIDE_STATUS="$(fetch_http "$PRE_GUIDE_URL" "$TMP_DIR/pre_guide.hdr" "$TMP_DIR/pre_guide.body")"
if ! verify_surface_response "guide" "$PRE_GUIDE_URL" "$PRE_GUIDE_STATUS" "$TMP_DIR/pre_guide.hdr" "$TMP_DIR/pre_guide.body"; then
  echo "[ABORT] Verificación previa de la guía dinámica falló. Estado previo intacto (guia=${PRE_GUIDE_MODE}, llms=${PRE_LLMS_MODE})." >&2
  exit 1
fi

PRE_LLMS_STATUS="$(fetch_http "$PRE_LLMS_URL" "$TMP_DIR/pre_llms.hdr" "$TMP_DIR/pre_llms.body")"
if ! verify_surface_response "llms" "$PRE_LLMS_URL" "$PRE_LLMS_STATUS" "$TMP_DIR/pre_llms.hdr" "$TMP_DIR/pre_llms.body"; then
  echo "[ABORT] Verificación previa de llms.txt dinámico falló. Estado previo intacto (guia=${PRE_GUIDE_MODE}, llms=${PRE_LLMS_MODE})." >&2
  exit 1
fi

echo "[2/4] Respaldando únicamente las copias estáticas presentes antes de este intento en $BACKUP_DIR..."
mkdir -p "$BACKUP_DIR"

ATTEMPT_ID="$(date -u +%Y%m%dT%H%M%SZ)-$$"
ATTEMPT_GUIDE_BACKUP=""
ATTEMPT_LLMS_BACKUP=""
REMOVED_GUIDE=0
REMOVED_LLMS=0

if [ "$PRE_GUIDE_MODE" = "static" ]; then
  ATTEMPT_GUIDE_BACKUP="$BACKUP_DIR/guia-traslados-riviera-maya.${ATTEMPT_ID}.html"
  cp -p "$GUIDE_PUBLIC" "$ATTEMPT_GUIDE_BACKUP"
  cp -p "$GUIDE_PUBLIC" "$GUIDE_HIST_BACKUP"
  if [ ! -s "$ATTEMPT_GUIDE_BACKUP" ]; then
    echo "[ABORT] No se pudo respaldar $GUIDE_PUBLIC en $ATTEMPT_GUIDE_BACKUP." >&2
    exit 1
  fi
fi

if [ "$PRE_LLMS_MODE" = "static" ]; then
  ATTEMPT_LLMS_BACKUP="$BACKUP_DIR/llms.${ATTEMPT_ID}.txt"
  cp -p "$LLMS_PUBLIC" "$ATTEMPT_LLMS_BACKUP"
  cp -p "$LLMS_PUBLIC" "$LLMS_HIST_BACKUP"
  if [ ! -s "$ATTEMPT_LLMS_BACKUP" ]; then
    echo "[ABORT] No se pudo respaldar $LLMS_PUBLIC en $ATTEMPT_LLMS_BACKUP." >&2
    exit 1
  fi
fi

# Restaura ÚNICAMENTE los archivos que ESTE intento retiró, usando sus propios respaldos.
restore_attempt_state() {
  local restored=0
  if [ "$REMOVED_GUIDE" = "1" ] && [ -n "$ATTEMPT_GUIDE_BACKUP" ] && [ -f "$ATTEMPT_GUIDE_BACKUP" ]; then
    echo "[ROLLBACK] Restaurando guia-traslados-riviera-maya.html retirado por este intento desde $ATTEMPT_GUIDE_BACKUP..." >&2
    cp -p "$ATTEMPT_GUIDE_BACKUP" "$GUIDE_PUBLIC"
    restored=1
  fi
  if [ "$REMOVED_LLMS" = "1" ] && [ -n "$ATTEMPT_LLMS_BACKUP" ] && [ -f "$ATTEMPT_LLMS_BACKUP" ]; then
    echo "[ROLLBACK] Restaurando llms.txt retirado por este intento desde $ATTEMPT_LLMS_BACKUP..." >&2
    cp -p "$ATTEMPT_LLMS_BACKUP" "$LLMS_PUBLIC"
    restored=1
  fi
  if [ "$restored" = "0" ]; then
    echo "[ROLLBACK] Ningún archivo estático fue retirado por este intento (estado previo: guia=${PRE_GUIDE_MODE}, llms=${PRE_LLMS_MODE}). No se escriben copias estáticas en public_html; respaldos históricos preservados en $BACKUP_DIR." >&2
  fi
}

echo "[3/4] Retirando copias estáticas presentes antes de este intento (si existían)..."
if [ "$PRE_GUIDE_MODE" = "static" ]; then
  rm -f "$GUIDE_PUBLIC"
  REMOVED_GUIDE=1
fi
if [ "$PRE_LLMS_MODE" = "static" ]; then
  rm -f "$LLMS_PUBLIC"
  REMOVED_LLMS=1
fi

echo "[4/4] Verificando por HTTP las URLs reales /guia-traslados-riviera-maya.html y /llms.txt..."
LIVE_GUIDE_URL="${SITE_URL}/guia-traslados-riviera-maya.html"
LIVE_LLMS_URL="${SITE_URL}/llms.txt"

LIVE_GUIDE_STATUS="$(fetch_http "$LIVE_GUIDE_URL" "$TMP_DIR/live_guide.hdr" "$TMP_DIR/live_guide.body")"
GUIDE_OK=1
if ! verify_surface_response "guide" "$LIVE_GUIDE_URL" "$LIVE_GUIDE_STATUS" "$TMP_DIR/live_guide.hdr" "$TMP_DIR/live_guide.body"; then
  GUIDE_OK=0
fi

LIVE_LLMS_STATUS="$(fetch_http "$LIVE_LLMS_URL" "$TMP_DIR/live_llms.hdr" "$TMP_DIR/live_llms.body")"
LLMS_OK=1
if ! verify_surface_response "llms" "$LIVE_LLMS_URL" "$LIVE_LLMS_STATUS" "$TMP_DIR/live_llms.hdr" "$TMP_DIR/live_llms.body"; then
  LLMS_OK=0
fi

if [ "$GUIDE_OK" != "1" ] || [ "$LLMS_OK" != "1" ]; then
  restore_attempt_state
  echo "[ABORT] Falló la verificación posterior (guide_ok=${GUIDE_OK}, llms_ok=${LLMS_OK}). Estado previo restaurado (guia=${PRE_GUIDE_MODE}, llms=${PRE_LLMS_MODE}) y despliegue detenido antes de publicar index.html." >&2
  exit 1
fi

echo "[OK] Ambas URLs dinámicas verificadas correctamente en $SITE_URL (previo: guia=${PRE_GUIDE_MODE}, llms=${PRE_LLMS_MODE}; respaldos históricos en $BACKUP_DIR)."
