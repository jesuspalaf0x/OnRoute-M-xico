#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
MYSQL_BASE="$(dirname "$(dirname "$(readlink -f /opt/homebrew/bin/mysqld)")")"
STAGE_DIR="${STAGE_DIR:-/tmp/onroute-wp-surfaces-staging}"
WP_ROOT="$STAGE_DIR/public_html"
WP_PORT="${WP_PORT:-18977}"
FX_PORT="${FX_PORT:-18978}"
WP_CDP_PORT="${WP_CDP_PORT:-19277}"
EVIDENCE_DIR="${EVIDENCE_DIR:-$STAGE_DIR/evidence}"
KEEP_ALIVE="${KEEP_ALIVE:-0}"

WP_TAR="${WP_TAR:-}"
if [ -z "$WP_TAR" ]; then
  for cand in /tmp/onroute-wp-dl/latest.tar.gz /tmp/onroute-sat.VZYB8M/wordpress.tar.gz /tmp/onroute-step2-review.Km4BRlzg/wordpress.tar.gz; do
    if [ -f "$cand" ]; then
      WP_TAR="$cand"
      break
    fi
  done
fi

if [ -z "$WP_TAR" ] || [ ! -f "$WP_TAR" ]; then
  echo "Falta tarball oficial de WordPress (defina WP_TAR)" >&2
  exit 1
fi

rm -rf "$STAGE_DIR"
mkdir -p "$STAGE_DIR/mysql/data" "$WP_ROOT" "$EVIDENCE_DIR"

MYSQL_PID=""
PHP_PID=""
FX_PID=""
kill_tree() {
  local pid="$1"
  if [ -n "$pid" ]; then
    pkill -TERM -P "$pid" 2>/dev/null || true
    kill -TERM "$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
  fi
}
cleanup() {
  if [ "$KEEP_ALIVE" = "1" ]; then
    echo "Entorno de pruebas activo en http://127.0.0.1:${WP_PORT} (PHP PID=${PHP_PID}, MySQL PID=${MYSQL_PID}, FX PID=${FX_PID})"
    return
  fi
  kill_tree "$PHP_PID"
  kill_tree "$FX_PID"
  kill_tree "$MYSQL_PID"
  pkill -TERM -f "php -S 127.0.0.1:${WP_PORT}" 2>/dev/null || true
  pkill -TERM -f "php -S 127.0.0.1:${FX_PORT}" 2>/dev/null || true
}
trap cleanup EXIT

# Limpiar workers huérfanos de corridas previas en los puertos de staging
pkill -TERM -f "php -S 127.0.0.1:${WP_PORT}" 2>/dev/null || true
pkill -TERM -f "php -S 127.0.0.1:${FX_PORT}" 2>/dev/null || true
sleep 0.3

echo "1) Extrayendo WordPress oficial desde $WP_TAR en $WP_ROOT..."
tar -xzf "$WP_TAR" -C "$STAGE_DIR"
mv "$STAGE_DIR/wordpress/"* "$WP_ROOT/"
rmdir "$STAGE_DIR/wordpress"

echo "2) Iniciando MySQL 8.4 InnoDB temporal..."
"$MYSQL_BASE/bin/mysqld" --no-defaults --initialize-insecure --datadir="$STAGE_DIR/mysql/data" --basedir="$MYSQL_BASE" 2>"$STAGE_DIR/mysql/init.log"
"$MYSQL_BASE/bin/mysqld" --no-defaults --datadir="$STAGE_DIR/mysql/data" --basedir="$MYSQL_BASE" --socket="$STAGE_DIR/mysql/mysql.sock" --pid-file="$STAGE_DIR/mysql/mysql.pid" --skip-networking --mysqlx=0 --log-error="$STAGE_DIR/mysql/error.log" &
MYSQL_PID=$!

for i in $(seq 1 40); do
  if "$MYSQL_BASE/bin/mysql" --socket="$STAGE_DIR/mysql/mysql.sock" -u root -e "SELECT 1" >/dev/null 2>&1; then
    break
  fi
  sleep 0.25
done
"$MYSQL_BASE/bin/mysql" --socket="$STAGE_DIR/mysql/mysql.sock" -u root -e "CREATE DATABASE wp_onroute_surfaces CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"

# Servidor mock local de proveedor FX (controlado por archivo JSON en $STAGE_DIR/fx-mock-state.json)
FX_MOCK_STATE="$STAGE_DIR/fx-mock-state.json"
FX_MOCK_LOG="$STAGE_DIR/fx-mock-requests.jsonl"
echo '{"mode":"ok","spot":19.00,"primary_delay_ms":0,"backup_delay_ms":0}' > "$FX_MOCK_STATE"
: > "$FX_MOCK_LOG"

cat > "$STAGE_DIR/fx-mock-server.php" <<PHP
<?php
\$stateFile = '$FX_MOCK_STATE';
\$logFile = '$FX_MOCK_LOG';
\$uri = parse_url(\$_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH);
\$raw = @file_get_contents(\$stateFile);
\$cfg = is_string(\$raw) ? json_decode(\$raw, true) : ['mode' => 'down'];
if (!is_array(\$cfg)) {
    \$cfg = ['mode' => 'down'];
}
\$delayMs = 0;
if (\$uri === '/primary' && isset(\$cfg['primary_delay_ms'])) {
    \$delayMs = max(0, (int)\$cfg['primary_delay_ms']);
} elseif (\$uri === '/backup' && isset(\$cfg['backup_delay_ms'])) {
    \$delayMs = max(0, (int)\$cfg['backup_delay_ms']);
} elseif (isset(\$cfg['delay_ms'])) {
    \$delayMs = max(0, (int)\$cfg['delay_ms']);
}
\$startMs = (int) round(microtime(true) * 1000);
if (\$delayMs > 0) {
    usleep(\$delayMs * 1000);
}
\$endMs = (int) round(microtime(true) * 1000);
\$ok = (\$cfg['mode'] ?? '') === 'ok';
\$status = \$ok ? 200 : 503;
@file_put_contents(\$logFile, json_encode([
    'path' => \$uri,
    'mode' => \$cfg['mode'] ?? 'down',
    'configured_delay_ms' => \$delayMs,
    'actual_elapsed_ms' => \$endMs - \$startMs,
    'status' => \$status,
    'started_at_ms' => \$startMs,
    'finished_at_ms' => \$endMs,
]) . "\n", FILE_APPEND | LOCK_EX);
if (!\$ok) {
    http_response_code(503);
    header('Content-Type: application/json');
    echo json_encode(['error' => 'fx_provider_unavailable', 'path' => \$uri]);
    exit;
}
http_response_code(200);
header('Content-Type: application/json');
echo json_encode(['result' => 'success', 'base_code' => 'USD', 'rates' => ['MXN' => (float)\$cfg['spot']]]);
PHP

PHP_CLI_SERVER_WORKERS=4 php -S "127.0.0.1:${FX_PORT}" "$STAGE_DIR/fx-mock-server.php" >"$STAGE_DIR/php-fx.log" 2>&1 &
FX_PID=$!

cat > "$WP_ROOT/wp-config.php" <<PHP
<?php
define( 'DB_NAME', 'wp_onroute_surfaces' );
define( 'DB_USER', 'root' );
define( 'DB_PASSWORD', '' );
define( 'DB_HOST', 'localhost:$STAGE_DIR/mysql/mysql.sock' );
define( 'DB_CHARSET', 'utf8mb4' );
define( 'DB_COLLATE', '' );
define( 'AUTH_KEY',         'onroute-surf-auth-key-1234567890' );
define( 'SECURE_AUTH_KEY',  'onroute-surf-secure-auth-key-1234567890' );
define( 'LOGGED_IN_KEY',    'onroute-surf-logged-in-key-1234567890' );
define( 'NONCE_KEY',        'onroute-surf-nonce-key-1234567890' );
define( 'AUTH_SALT',        'onroute-surf-auth-salt-1234567890' );
define( 'SECURE_AUTH_SALT', 'onroute-surf-secure-auth-salt-1234567890' );
define( 'LOGGED_IN_SALT',   'onroute-surf-logged-in-salt-1234567890' );
define( 'NONCE_SALT',       'onroute-surf-nonce-salt-1234567890' );
\$table_prefix = 'wp_';
define( 'ONROUTE_TR_FX_PRIMARY_URL', 'http://127.0.0.1:${FX_PORT}/primary' );
define( 'ONROUTE_TR_FX_BACKUP_URL',  'http://127.0.0.1:${FX_PORT}/backup' );
define( 'ONROUTE_TR_FX_TIMEOUT_SECONDS', 6 );
define( 'WP_DEBUG', true );
define( 'WP_DEBUG_LOG', '$STAGE_DIR/wp-debug.log' );
define( 'WP_DEBUG_DISPLAY', false );
if ( ! defined( 'ABSPATH' ) ) {
    define( 'ABSPATH', __DIR__ . '/' );
}
require_once ABSPATH . 'wp-settings.php';
PHP

echo "3) Simulando estado previo (archivos estáticos de 2ce03e9 en public_html)..."
git -C "$REPO_ROOT" archive "2ce03e9" index.html assets shared variations pages uploads guia-traslados-riviera-maya.html llms.txt favicon.svg favicon.ico | tar -x -C "$WP_ROOT"

cat > "$WP_ROOT/config.js" <<'JS'
window.GOOGLE_MAPS_API_KEY = '';
window.TIPO_CAMBIO_MXN_USD = 17.50;
JS

echo "4) Instalando paquete limpio del plugin v1.2.0 (build-plugin-zip.sh) en wp-content/plugins (inicialmente INACTIVO)..."
PLUGIN_ZIP="$STAGE_DIR/onroute-transfer-rates-1.2.0.zip"
bash "$SCRIPT_DIR/build-plugin-zip.sh" "$PLUGIN_ZIP" >/dev/null
rm -rf "$WP_ROOT/wp-content/plugins/onroute-transfer-rates"
unzip -q "$PLUGIN_ZIP" -d "$WP_ROOT/wp-content/plugins/"

echo "5) Instalando WordPress (dejando plugin presente en disco pero INACTIVO para probar bloqueo de despliegue)..."
php -r '
define("WP_INSTALLING", true);
$_SERVER["HTTP_HOST"] = "127.0.0.1:'"$WP_PORT"'";
$_SERVER["SERVER_NAME"] = "127.0.0.1";
$_SERVER["SERVER_PORT"] = "'"$WP_PORT"'";
$_SERVER["REQUEST_URI"] = "/wp-admin/install.php";
require "'"$WP_ROOT"'/wp-load.php";
require_once ABSPATH . "wp-admin/includes/upgrade.php";
wp_install("OnRoute Pruebas Superficies", "admin1", "admin1@onroute.test", false, "", "AdminPass123!");
update_option("siteurl", "http://127.0.0.1:'"$WP_PORT"'");
update_option("home", "http://127.0.0.1:'"$WP_PORT"'");
update_option("permalink_structure", "/%postname%/");
flush_rewrite_rules(true);
echo "WordPress instalado (plugin aún INACTIVO en disco).\n";
'

# Bandera de inyección de fallo en una sola URL (/llms.txt) para probar reversión automática del cambio
FAULT_FLAG="$STAGE_DIR/fail-live-llms.flag"
rm -f "$FAULT_FLAG"

cat > "$STAGE_DIR/router.php" <<PHP
<?php
\$uri = parse_url(\$_SERVER['REQUEST_URI'], PHP_URL_PATH);
if (\$uri === '/' || \$uri === '/index.html') {
    header('Content-Type: text/html; charset=utf-8');
    header('Cache-Control: no-cache, must-revalidate');
    readfile('$WP_ROOT/index.html');
    exit;
}
\$file = '$WP_ROOT' . rawurldecode(\$uri);
if (is_file(\$file)) {
    return false;
}
if (\$uri === '/llms.txt' && is_file('$FAULT_FLAG')) {
    http_response_code(500);
    header('Content-Type: text/plain; charset=utf-8');
    echo 'Simulated single-URL failure on /llms.txt during switchover';
    exit;
}
if (is_dir(\$file) && is_file(rtrim(\$file, '/') . '/index.php')) {
    \$_SERVER['SCRIPT_FILENAME'] = rtrim(\$file, '/') . '/index.php';
    require \$_SERVER['SCRIPT_FILENAME'];
    exit;
}
\$_SERVER['SCRIPT_FILENAME'] = '$WP_ROOT/index.php';
require '$WP_ROOT/index.php';
PHP

echo "6) Levantando WordPress de pruebas en http://127.0.0.1:${WP_PORT} (FX mock en http://127.0.0.1:${FX_PORT})..."
PHP_CLI_SERVER_WORKERS=4 php -S "127.0.0.1:${WP_PORT}" -t "$WP_ROOT" "$STAGE_DIR/router.php" >"$STAGE_DIR/php-wp.log" 2>&1 &
PHP_PID=$!
sleep 1

WP_URL="http://127.0.0.1:${WP_PORT}" \
WP_ROOT="$WP_ROOT" \
STAGE_DIR="$STAGE_DIR" \
REPO_ROOT="$REPO_ROOT" \
WP_CDP_PORT="${WP_CDP_PORT}" \
FX_MOCK_STATE="$FX_MOCK_STATE" \
FX_MOCK_LOG="$FX_MOCK_LOG" \
FAULT_FLAG="$FAULT_FLAG" \
EVIDENCE_DIR="$EVIDENCE_DIR" \
node "$SCRIPT_DIR/run-public-surfaces-e2e.mjs"

if [ -s "$STAGE_DIR/wp-debug.log" ]; then
  echo "[FAIL] Se detectaron errores en wp-debug.log:" >&2
  cat "$STAGE_DIR/wp-debug.log" >&2
  exit 1
fi
echo "[PASS] wp-debug.log limpio (0 errores PHP/MySQL)"
