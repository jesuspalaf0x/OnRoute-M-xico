#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
MYSQL_BASE="$(dirname "$(dirname "$(readlink -f /opt/homebrew/bin/mysqld)")")"
STAGE_DIR="/tmp/onroute-wp-gmaps-test"
WP_ROOT="$STAGE_DIR/public_html"
WP_PORT="${WP_PORT:-18989}"
WP_CDP_PORT="${WP_CDP_PORT:-19289}"
WP_TAR="/tmp/onroute-wp-dl/latest.tar.gz"
SHOT_DIR="${SHOT_DIR:-$STAGE_DIR/screenshots}"

if [ ! -f "$WP_TAR" ]; then
  echo "Falta archivo WordPress en $WP_TAR" >&2
  exit 1
fi
if [ ! -f "$REPO_ROOT/config.js" ]; then
  echo "Falta config.js con GOOGLE_MAPS_API_KEY en $REPO_ROOT/config.js" >&2
  exit 1
fi

rm -rf "$STAGE_DIR"
mkdir -p "$STAGE_DIR/mysql/data" "$WP_ROOT" "$SHOT_DIR"

MYSQL_PID=""
PHP_PID=""
cleanup() {
  if [ -n "$PHP_PID" ]; then kill "$PHP_PID" 2>/dev/null || true; wait "$PHP_PID" 2>/dev/null || true; fi
  if [ -n "$MYSQL_PID" ]; then kill "$MYSQL_PID" 2>/dev/null || true; wait "$MYSQL_PID" 2>/dev/null || true; fi
}
trap cleanup EXIT

echo "1) Extrayendo WordPress oficial en $WP_ROOT..."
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
"$MYSQL_BASE/bin/mysql" --socket="$STAGE_DIR/mysql/mysql.sock" -u root -e "CREATE DATABASE wp_onroute_gmaps CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"

echo "3) Instalando WordPress + plugin Tabulador + config.js existente..."
cat > "$WP_ROOT/wp-config.php" <<PHP
<?php
define( 'DB_NAME', 'wp_onroute_gmaps' );
define( 'DB_USER', 'root' );
define( 'DB_PASSWORD', '' );
define( 'DB_HOST', 'localhost:$STAGE_DIR/mysql/mysql.sock' );
define( 'DB_CHARSET', 'utf8mb4' );
define( 'DB_COLLATE', '' );
define( 'AUTH_KEY',         'onroute-gmaps-auth-key-1234567890' );
define( 'SECURE_AUTH_KEY',  'onroute-gmaps-secure-auth-key-1234567890' );
define( 'LOGGED_IN_KEY',    'onroute-gmaps-logged-in-key-1234567890' );
define( 'NONCE_KEY',        'onroute-gmaps-nonce-key-1234567890' );
define( 'AUTH_SALT',        'onroute-gmaps-auth-salt-1234567890' );
define( 'SECURE_AUTH_SALT', 'onroute-gmaps-secure-auth-salt-1234567890' );
define( 'LOGGED_IN_SALT',   'onroute-gmaps-logged-in-salt-1234567890' );
define( 'NONCE_SALT',       'onroute-gmaps-nonce-salt-1234567890' );
\$table_prefix = 'wp_';
define( 'WP_DEBUG', true );
define( 'WP_DEBUG_LOG', '$STAGE_DIR/wp-debug.log' );
define( 'WP_DEBUG_DISPLAY', false );
if ( ! defined( 'ABSPATH' ) ) {
    define( 'ABSPATH', __DIR__ . '/' );
}
require_once ABSPATH . 'wp-settings.php';
PHP

# Copiar plugin, datos base y config.js existente del proyecto
mkdir -p "$WP_ROOT/wp-content/plugins/onroute-transfer-rates" "$WP_ROOT/uploads"
cp "$REPO_ROOT/wp-plugins/onroute-transfer-rates/onroute-transfer-rates.php" "$WP_ROOT/wp-content/plugins/onroute-transfer-rates/"
cp -R "$REPO_ROOT/wp-plugins/onroute-transfer-rates/includes" "$WP_ROOT/wp-content/plugins/onroute-transfer-rates/"
cp -R "$REPO_ROOT/wp-plugins/onroute-transfer-rates/admin" "$WP_ROOT/wp-content/plugins/onroute-transfer-rates/"
cp -R "$REPO_ROOT/uploads/Mapa de precios" "$WP_ROOT/uploads/"
cp "$REPO_ROOT/config.js" "$WP_ROOT/config.js"

php -r '
define("WP_INSTALLING", true);
$_SERVER["HTTP_HOST"] = "localhost:'"$WP_PORT"'";
$_SERVER["SERVER_NAME"] = "localhost";
$_SERVER["SERVER_PORT"] = "'"$WP_PORT"'";
$_SERVER["REQUEST_URI"] = "/wp-admin/install.php";
require "'"$WP_ROOT"'/wp-load.php";
require_once ABSPATH . "wp-admin/includes/upgrade.php";
require_once ABSPATH . "wp-admin/includes/plugin.php";
wp_install("OnRoute Satellite Test WP", "admin1", "admin1@onroute.test", false, "", "AdminPass123!");
update_option("siteurl", "http://localhost:'"$WP_PORT"'");
update_option("home", "http://localhost:'"$WP_PORT"'");
update_option("permalink_structure", "/%postname%/");
flush_rewrite_rules(true);
activate_plugin("onroute-transfer-rates/onroute-transfer-rates.php");
$res = OnRoute_TR_Importer::import(null, null, 1);
if (is_wp_error($res)) {
    fwrite(STDERR, $res->get_error_message() . "\n");
    exit(1);
}
echo "WordPress listo: plugin activo, v" . $res["version_number"] . " (" . $res["zones_count"] . " zonas, " . $res["rates_count"] . " tarifas).\n";
'

cat > "$STAGE_DIR/router.php" <<PHP
<?php
\$uri = parse_url(\$_SERVER['REQUEST_URI'], PHP_URL_PATH);
\$file = '$WP_ROOT' . rawurldecode(\$uri);
if (\$uri !== '/' && is_file(\$file)) {
    return false;
}
if (is_dir(\$file) && is_file(rtrim(\$file, '/') . '/index.php')) {
    \$_SERVER['SCRIPT_FILENAME'] = rtrim(\$file, '/') . '/index.php';
    require \$_SERVER['SCRIPT_FILENAME'];
    exit;
}
\$_SERVER['SCRIPT_FILENAME'] = '$WP_ROOT/index.php';
require '$WP_ROOT/index.php';
PHP

echo "4) Levantando WordPress real en http://localhost:${WP_PORT}..."
PHP_CLI_SERVER_WORKERS=4 php -S "127.0.0.1:${WP_PORT}" -t "$WP_ROOT" "$STAGE_DIR/router.php" >"$STAGE_DIR/php-wp.log" 2>&1 &
PHP_PID=$!
sleep 1

WP_URL="http://localhost:${WP_PORT}" WP_CDP_PORT="${WP_CDP_PORT}" SHOT_DIR="$SHOT_DIR" node "$SCRIPT_DIR/run-wp-gmaps-satellite-e2e.mjs"

if [ -s "$STAGE_DIR/wp-debug.log" ]; then
  echo "[FAIL] Se detectaron errores en wp-debug.log:" >&2
  cat "$STAGE_DIR/wp-debug.log" >&2
  exit 1
fi
echo "[PASS] wp-debug.log limpio (0 errores PHP/MySQL)"
