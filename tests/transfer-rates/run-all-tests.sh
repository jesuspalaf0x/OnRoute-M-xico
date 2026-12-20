#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MYSQL_BASE="$(dirname "$(dirname "$(readlink -f /opt/homebrew/bin/mysqld)")")"
MYSQL_DIR="/tmp/onroute-mysql-test"
CACHE_DIR="/tmp/onroute-cache-test"
PORT="${ONROUTE_TEST_PORT:-18923}"
CDP_PORT="${ONROUTE_CDP_PORT:-19223}"

rm -rf "$MYSQL_DIR" "$CACHE_DIR"
mkdir -p "$MYSQL_DIR/data" "$CACHE_DIR"

MYSQL_PID=""
PHP_PID=""
cleanup() {
  if [ -n "$PHP_PID" ]; then kill "$PHP_PID" 2>/dev/null || true; wait "$PHP_PID" 2>/dev/null || true; fi
  if [ -n "$MYSQL_PID" ]; then kill "$MYSQL_PID" 2>/dev/null || true; wait "$MYSQL_PID" 2>/dev/null || true; fi
}
trap cleanup EXIT

echo "1) Inicializando MySQL 8.4 InnoDB temporal en $MYSQL_DIR..."
"$MYSQL_BASE/bin/mysqld" --no-defaults --initialize-insecure --datadir="$MYSQL_DIR/data" --basedir="$MYSQL_BASE" 2>"$MYSQL_DIR/init.log"
"$MYSQL_BASE/bin/mysqld" --no-defaults --datadir="$MYSQL_DIR/data" --basedir="$MYSQL_BASE" --socket="$MYSQL_DIR/mysql.sock" --pid-file="$MYSQL_DIR/mysql.pid" --skip-networking --mysqlx=0 --log-error="$MYSQL_DIR/error.log" &
MYSQL_PID=$!

for i in $(seq 1 40); do
  if "$MYSQL_BASE/bin/mysql" --socket="$MYSQL_DIR/mysql.sock" -u root -e "SELECT 1" >/dev/null 2>&1; then
    break
  fi
  sleep 0.25
done

"$MYSQL_BASE/bin/mysql" --socket="$MYSQL_DIR/mysql.sock" -u root -e "CREATE DATABASE onroute_test CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"

export ONROUTE_MYSQL_SOCKET="$MYSQL_DIR/mysql.sock"
export ONROUTE_MYSQL_DB="onroute_test"
export ONROUTE_CACHE_DIR="$CACHE_DIR"

echo ""
echo '2) Ejecutando pruebas de backend, importación, $1,400, publicación y reversión...'
php "$SCRIPT_DIR/run-backend-tests.php"

echo ""
echo "3) Ejecutando prueba real de concurrencia (2 procesos simultáneos contra InnoDB)..."
php "$SCRIPT_DIR/run-concurrency-test.php"

echo ""
echo "4) Reiniciando a v1 limpio y ejecutando pruebas E2E en Google Chrome headless..."
php -r '
require "'"$SCRIPT_DIR"'/wp-test-bootstrap.php";
OnRoute_TR_Schema::install();
onroute_tr_test_reset_db();
$r = OnRoute_TR_Importer::import(null, null, 1);
if (is_wp_error($r)) { fwrite(STDERR, $r->get_error_message()."\n"); exit(1); }
echo "Reset limpio a v" . $r["version_number"] . " listo para E2E.\n";
'

php -S "127.0.0.1:${PORT}" "$SCRIPT_DIR/test-server.php" >"$MYSQL_DIR/php-server.log" 2>&1 &
PHP_PID=$!
sleep 0.6

ONROUTE_TEST_URL="http://127.0.0.1:${PORT}" ONROUTE_CDP_PORT="${CDP_PORT}" node "$SCRIPT_DIR/run-e2e-browser.mjs"

echo ""
echo "TODAS LAS SUITES DE VALIDACIÓN PASARON CORRECTAMENTE."
