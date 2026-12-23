<?php
/**
 * Bootstrap de pruebas contra MySQL real (InnoDB) simulando la capa mínima de WordPress/wpdb.
 */

if ( ! defined( 'ABSPATH' ) ) {
	define( 'ABSPATH', dirname( __DIR__, 2 ) . '/' );
}
if ( ! defined( 'WP_CONTENT_DIR' ) ) {
	define( 'WP_CONTENT_DIR', sys_get_temp_dir() . '/onroute-tr-test-content' );
}
if ( ! defined( 'ONROUTE_TR_CACHE_DIR' ) ) {
	define( 'ONROUTE_TR_CACHE_DIR', getenv( 'ONROUTE_CACHE_DIR' ) ?: ( sys_get_temp_dir() . '/onroute-tr-test-cache' ) );
}
if ( ! defined( 'ARRAY_A' ) ) {
	define( 'ARRAY_A', 'ARRAY_A' );
}
if ( ! defined( 'ONROUTE_TR_CAP_VIEW' ) ) {
	define( 'ONROUTE_TR_CAP_VIEW', 'onroute_rates_view' );
	define( 'ONROUTE_TR_CAP_EDIT', 'onroute_rates_edit' );
	define( 'ONROUTE_TR_CAP_PUBLISH', 'onroute_rates_publish' );
}

class WP_Error {
	private string $code;
	private string $message;
	private $data;

	public function __construct( string $code = '', string $message = '', $data = '' ) {
		$this->code    = $code;
		$this->message = $message;
		$this->data    = $data;
	}
	public function get_error_code(): string { return $this->code; }
	public function get_error_message(): string { return $this->message; }
	public function get_error_data() { return $this->data; }
}

function is_wp_error( $thing ): bool {
	return $thing instanceof WP_Error;
}

class WP_REST_Request {
	private array $params;
	private array $headers;
	private ?array $json;

	public function __construct( array $params = [], ?array $json = null, array $headers = [] ) {
		$this->params  = $params;
		$this->json    = $json;
		$this->headers = array_change_key_case( $headers, CASE_LOWER );
	}
	public function get_param( string $key ) { return $this->params[ $key ] ?? null; }
	public function get_json_params(): ?array { return $this->json; }
	public function get_header( string $key ) {
		$norm = strtolower( str_replace( '-', '_', $key ) );
		return $this->headers[ $norm ] ?? $this->headers[ strtolower( $key ) ] ?? null;
	}
}

class WP_REST_Response {
	public $data;
	public int $status;
	public array $headers = [];

	public function __construct( $data = null, int $status = 200 ) {
		$this->data   = $data;
		$this->status = $status;
	}
	public function header( string $key, string $value ): void {
		$this->headers[ $key ] = $value;
	}
	public function get_status(): int { return $this->status; }
	public function get_data() { return $this->data; }
	public function get_headers(): array { return $this->headers; }
}

class WP_Test_Role {
	public array $caps = [];
	public function add_cap( string $cap ): void { $this->caps[ $cap ] = true; }
	public function has_cap( string $cap ): bool { return ! empty( $this->caps[ $cap ] ); }
}

$GLOBALS['__wp_test_roles'] = [
	'administrator' => new WP_Test_Role(),
	'editor'        => new WP_Test_Role(),
	'subscriber'    => new WP_Test_Role(),
];
$GLOBALS['__wp_test_roles']['administrator']->add_cap( 'manage_options' );
$GLOBALS['__wp_test_current_role'] = 'administrator';
$GLOBALS['__wp_test_current_caps'] = null;
$GLOBALS['__wp_test_user_id']      = 1;
$GLOBALS['__wp_test_options']      = [];
$GLOBALS['__wp_test_routes']       = [];

function get_role( string $name ) {
	return $GLOBALS['__wp_test_roles'][ $name ] ?? null;
}

function wp_test_set_user( int $user_id, string $role = 'administrator', ?array $explicit_caps = null ): void {
	$GLOBALS['__wp_test_user_id']      = $user_id;
	$GLOBALS['__wp_test_current_role'] = $role;
	$GLOBALS['__wp_test_current_caps'] = $explicit_caps;
}

function get_current_user_id(): int {
	return (int) $GLOBALS['__wp_test_user_id'];
}

function current_user_can( string $cap ): bool {
	if ( is_array( $GLOBALS['__wp_test_current_caps'] ) ) {
		return in_array( $cap, $GLOBALS['__wp_test_current_caps'], true );
	}
	$role = get_role( $GLOBALS['__wp_test_current_role'] );
	return $role ? $role->has_cap( $cap ) : false;
}

function get_option( string $key, $default = false ) {
	return array_key_exists( $key, $GLOBALS['__wp_test_options'] ) ? $GLOBALS['__wp_test_options'][ $key ] : $default;
}

function update_option( string $key, $val, $autoload = null ): bool {
	$GLOBALS['__wp_test_options'][ $key ] = $val;
	return true;
}

function wp_json_encode( $data, int $flags = 0 ) {
	return json_encode( $data, $flags );
}

function wp_mkdir_p( string $dir ): bool {
	return is_dir( $dir ) || @mkdir( $dir, 0755, true );
}

function register_rest_route( string $ns, string $route, array $args ): void {
	$GLOBALS['__wp_test_routes'][] = [ 'namespace' => $ns, 'route' => $route, 'args' => $args ];
}

class WPDB_Mysqli_Test {
	public string $prefix = 'wp_';
	public int $insert_id = 0;
	public string $last_error = '';
	public mysqli $conn;

	public function __construct( string $host, string $user, string $pass, string $db, ?string $socket = null, int $port = 3306 ) {
		mysqli_report( MYSQLI_REPORT_OFF );
		$this->conn = new mysqli( $host, $user, $pass, $db, $port, $socket ?: null );
		if ( $this->conn->connect_errno ) {
			throw new RuntimeException( 'MySQL connect failed: ' . $this->conn->connect_error );
		}
		$this->conn->set_charset( 'utf8mb4' );
	}

	public function get_charset_collate(): string {
		return 'DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci';
	}

	public function prepare( string $query, ...$args ): string {
		if ( count( $args ) === 1 && is_array( $args[0] ) ) {
			$args = $args[0];
		}
		$i = 0;
		return preg_replace_callback( '/%(d|f|s)/', function ( $m ) use ( $args, &$i ) {
			$val = $args[ $i++ ] ?? null;
			if ( $m[1] === 'd' ) {
				return (string) intval( $val );
			}
			if ( $m[1] === 'f' ) {
				return (string) floatval( $val );
			}
			return "'" . $this->conn->real_escape_string( (string) $val ) . "'";
		}, $query );
	}

	public function query( string $sql ) {
		$this->last_error = '';
		$res              = $this->conn->query( $sql );
		if ( $res === false ) {
			$this->last_error = $this->conn->error;
			return false;
		}
		$this->insert_id = (int) $this->conn->insert_id;
		return $res === true ? $this->conn->affected_rows : $res->num_rows;
	}

	public function get_results( string $sql, string $output = ARRAY_A ): array {
		$this->last_error = '';
		$res              = $this->conn->query( $sql );
		if ( ! $res ) {
			$this->last_error = $this->conn->error;
			return [];
		}
		$rows = [];
		while ( $row = $res->fetch_assoc() ) {
			$rows[] = $row;
		}
		$res->free();
		return $rows;
	}

	public function get_row( string $sql, string $output = ARRAY_A ): ?array {
		$rows = $this->get_results( $sql, $output );
		return $rows[0] ?? null;
	}

	public function get_var( string $sql ) {
		$row = $this->get_row( $sql, ARRAY_A );
		if ( ! $row ) {
			return null;
		}
		return reset( $row );
	}
}

$socket = getenv( 'ONROUTE_MYSQL_SOCKET' ) ?: '/tmp/onroute-mysql-test/mysql.sock';
$dbName = getenv( 'ONROUTE_MYSQL_DB' ) ?: 'onroute_test';
$GLOBALS['wpdb'] = new WPDB_Mysqli_Test( 'localhost', 'root', '', $dbName, $socket );

$plugin_dir = dirname( __DIR__, 2 ) . '/wp-plugins/onroute-transfer-rates';
if ( ! defined( 'ONROUTE_TR_PLUGIN_DIR' ) ) {
	define( 'ONROUTE_TR_PLUGIN_DIR', $plugin_dir . '/' );
}
if ( ! defined( 'ONROUTE_TR_FX_PRIMARY_URL' ) ) {
	define( 'ONROUTE_TR_FX_PRIMARY_URL', '' );
	define( 'ONROUTE_TR_FX_BACKUP_URL', '' );
}
require_once $plugin_dir . '/includes/class-schema.php';
require_once $plugin_dir . '/includes/class-pricing-engine.php';
require_once $plugin_dir . '/includes/class-fx-provider.php';
require_once $plugin_dir . '/includes/class-public-surfaces.php';
require_once $plugin_dir . '/includes/class-publisher.php';
require_once $plugin_dir . '/includes/class-repository.php';
require_once $plugin_dir . '/includes/class-importer.php';
require_once $plugin_dir . '/includes/class-rest-controller.php';

/**
 * Helper exclusivo de pruebas para reiniciar bases desechables antes de ejecutar la importación inicial.
 * Nunca existe en el plugin de producción.
 */
function onroute_tr_test_reset_db( $wpdb = null ): void {
	if ( ! $wpdb ) {
		global $wpdb;
	}
	$t = OnRoute_TR_Schema::tables( $wpdb );
	$wpdb->query( "UPDATE {$t['state']} SET active_revision_id = NULL WHERE id = 1" );
	$wpdb->query( "DELETE FROM {$t['group_zones']}" );
	$wpdb->query( "DELETE FROM {$t['groups']}" );
	$wpdb->query( "DELETE FROM {$t['rates']}" );
	$wpdb->query( "DELETE FROM {$t['revisions']}" );
	$wpdb->query( "DELETE FROM {$t['zones']}" );
	$wpdb->query( "DELETE FROM {$t['audit_log']}" );
	$cache = OnRoute_TR_Publisher::get_cache_file_path();
	if ( is_file( $cache ) ) {
		@unlink( $cache );
	}
}
