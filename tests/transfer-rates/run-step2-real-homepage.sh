#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
MYSQL_BASE="$(dirname "$(dirname "$(readlink -f /opt/homebrew/bin/mysqld)")")"
STAGE_DIR="/tmp/onroute-wp-step2"
WP_ROOT="$STAGE_DIR/public_html"
WP_PORT="${WP_PORT:-18966}"
WP_CDP_PORT="${WP_CDP_PORT:-19266}"
WP_TAR="/tmp/onroute-wp-dl/latest.tar.gz"
STEP1_COMMIT="${STEP1_COMMIT:-9a56724}"

if [ ! -f "$WP_TAR" ]; then
  echo "Falta archivo WordPress en $WP_TAR" >&2
  exit 1
fi

rm -rf "$STAGE_DIR"
mkdir -p "$STAGE_DIR/mysql/data" "$WP_ROOT"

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
"$MYSQL_BASE/bin/mysql" --socket="$STAGE_DIR/mysql/mysql.sock" -u root -e "CREATE DATABASE wp_onroute_step2 CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"

cat > "$WP_ROOT/wp-config.php" <<PHP
<?php
define( 'DB_NAME', 'wp_onroute_step2' );
define( 'DB_USER', 'root' );
define( 'DB_PASSWORD', '' );
define( 'DB_HOST', 'localhost:$STAGE_DIR/mysql/mysql.sock' );
define( 'DB_CHARSET', 'utf8mb4' );
define( 'DB_COLLATE', '' );
define( 'AUTH_KEY',         'onroute-step2-auth-key-1234567890' );
define( 'SECURE_AUTH_KEY',  'onroute-step2-secure-auth-key-1234567890' );
define( 'LOGGED_IN_KEY',    'onroute-step2-logged-in-key-1234567890' );
define( 'NONCE_KEY',        'onroute-step2-nonce-key-1234567890' );
define( 'AUTH_SALT',        'onroute-step2-auth-salt-1234567890' );
define( 'SECURE_AUTH_SALT', 'onroute-step2-secure-auth-salt-1234567890' );
define( 'LOGGED_IN_SALT',   'onroute-step2-logged-in-salt-1234567890' );
define( 'NONCE_SALT',       'onroute-step2-nonce-salt-1234567890' );
\$table_prefix = 'wp_';
define( 'WP_DEBUG', true );
define( 'WP_DEBUG_LOG', '$STAGE_DIR/wp-debug.log' );
define( 'WP_DEBUG_DISPLAY', false );
if ( ! defined( 'ABSPATH' ) ) {
    define( 'ABSPATH', __DIR__ . '/' );
}
require_once ABSPATH . 'wp-settings.php';
PHP

echo "3) Instalando WordPress y simulando estado completado del Paso 1 ($STEP1_COMMIT)..."
# Desplegar archivos del sitio del Paso 1 (desde el commit 1 de la rama: portada aún con price-matrix.js)
git -C "$REPO_ROOT" archive "$STEP1_COMMIT" index.html assets shared variations pages uploads guia-traslados-riviera-maya.html llms.txt favicon.svg favicon.ico | tar -x -C "$WP_ROOT"

# config.js de pruebas (sin clave real para evitar cargar Google Maps externo; el harness de pruebas inyecta Autocomplete local)
cat > "$WP_ROOT/config.js" <<'JS'
window.GOOGLE_MAPS_API_KEY = '';
window.TIPO_CAMBIO_MXN_USD = 17.50;
JS

# Instalar el paquete exacto del plugin del Paso 1
mkdir -p "$WP_ROOT/wp-content/plugins/onroute-transfer-rates"
cp "$REPO_ROOT/wp-plugins/onroute-transfer-rates/onroute-transfer-rates.php" "$WP_ROOT/wp-content/plugins/onroute-transfer-rates/"
cp -R "$REPO_ROOT/wp-plugins/onroute-transfer-rates/includes" "$WP_ROOT/wp-content/plugins/onroute-transfer-rates/"
cp -R "$REPO_ROOT/wp-plugins/onroute-transfer-rates/admin" "$WP_ROOT/wp-content/plugins/onroute-transfer-rates/"

# Páginas complementarias
cat > "$WP_ROOT/step1-check.html" <<'HTML'
<!doctype html><html><head><meta charset="utf-8"><script src="/shared/price-matrix.js"></script></head><body>step1</body></html>
HTML
cat > "$WP_ROOT/step2-check.html" <<'HTML'
<!doctype html><html><head><meta charset="utf-8"><script>window.TIPO_CAMBIO_MXN_USD=17.50;</script><script src="/shared/fx.v2.js"></script><script src="/shared/published-rates.v2.js"></script></head><body>step2</body></html>
HTML

# Instalar WordPress, activar el plugin e importar v1 (Paso 1 completado)
php -r '
define("WP_INSTALLING", true);
$_SERVER["HTTP_HOST"] = "127.0.0.1:'"$WP_PORT"'";
$_SERVER["SERVER_NAME"] = "127.0.0.1";
$_SERVER["SERVER_PORT"] = "'"$WP_PORT"'";
$_SERVER["REQUEST_URI"] = "/wp-admin/install.php";
require "'"$WP_ROOT"'/wp-load.php";
require_once ABSPATH . "wp-admin/includes/upgrade.php";
require_once ABSPATH . "wp-admin/includes/plugin.php";
wp_install("OnRoute Step2 WP", "admin1", "admin1@onroute.test", false, "", "AdminPass123!");
update_option("siteurl", "http://127.0.0.1:'"$WP_PORT"'");
update_option("home", "http://127.0.0.1:'"$WP_PORT"'");
update_option("permalink_structure", "/%postname%/");
flush_rewrite_rules(true);
$act = activate_plugin("onroute-transfer-rates/onroute-transfer-rates.php");
if (is_wp_error($act)) { fwrite(STDERR, $act->get_error_message() . "\n"); exit(1); }
$imp = OnRoute_TR_Importer::import(null, null, 1);
if (is_wp_error($imp)) { fwrite(STDERR, $imp->get_error_message() . "\n"); exit(1); }
echo "Paso 1 listo: plugin activo, v" . $imp["version_number"] . " (" . $imp["quotable_count"] . " cotizables / " . $imp["blocked_count"] . " bloqueadas).\n";
'

# Router equivalente a DirectoryIndex index.html index.php de Apache/cPanel
cat > "$STAGE_DIR/router.php" <<PHP
<?php
\$uri = parse_url(\$_SERVER['REQUEST_URI'], PHP_URL_PATH);
if (\$uri === '/' || \$uri === '/index.html') {
    header('Content-Type: text/html; charset=utf-8');
    header('Cache-Control: no-store');
    readfile('$WP_ROOT/index.html');
    exit;
}
\$file = '$WP_ROOT' . rawurldecode(\$uri);
if (is_file(\$file)) {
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

echo "4) Levantando WordPress + Portada real en http://127.0.0.1:${WP_PORT}..."
PHP_CLI_SERVER_WORKERS=4 php -S "127.0.0.1:${WP_PORT}" -t "$WP_ROOT" "$STAGE_DIR/router.php" >"$STAGE_DIR/php-wp.log" 2>&1 &
PHP_PID=$!
sleep 1

WP_URL="http://127.0.0.1:${WP_PORT}" WP_ROOT="$WP_ROOT" REPO_ROOT="$REPO_ROOT" WP_CDP_PORT="${WP_CDP_PORT}" node "$SCRIPT_DIR/run-step2-real-homepage-e2e.mjs"

if [ -s "$STAGE_DIR/wp-debug.log" ]; then
  echo "[FAIL] Se detectaron errores en wp-debug.log:" >&2
  cat "$STAGE_DIR/wp-debug.log" >&2
  exit 1
fi
echo "[PASS] wp-debug.log limpio (0 errores PHP/MySQL durante y después del Paso 2)"
