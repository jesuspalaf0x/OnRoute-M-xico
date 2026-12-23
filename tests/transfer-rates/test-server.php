<?php
/**
 * Servidor HTTP local de pruebas (php -S 127.0.0.1:PORT test-server.php)
 * Sirve el panel admin del tabulador, la REST API real (onroute-rates/v1) contra MySQL InnoDB,
 * y una página de prueba del cotizador público con shared/published-rates.js y shared/fx.js.
 */
$uri    = parse_url( $_SERVER['REQUEST_URI'], PHP_URL_PATH ) ?: '/';
$method = $_SERVER['REQUEST_METHOD'] ?: 'GET';
$repo_root   = dirname( __DIR__, 2 );
$plugin_root = $repo_root . '/wp-plugins/onroute-transfer-rates';

// 1. Assets estáticos del plugin admin y del sitio público
if ( str_starts_with( $uri, '/admin-assets/' ) ) {
	$rel  = basename( $uri );
	$file = $plugin_root . '/admin/assets/' . $rel;
	if ( is_file( $file ) ) {
		$ct = str_ends_with( $rel, '.css' ) ? 'text/css; charset=utf-8' : 'application/javascript; charset=utf-8';
		header( 'Content-Type: ' . $ct );
		readfile( $file );
		exit;
	}
}
if ( str_starts_with( $uri, '/shared/' ) || str_starts_with( $uri, '/uploads/' ) ) {
	$decoded = rawurldecode( $uri );
	$file    = $repo_root . $decoded;
	if ( is_file( $file ) ) {
		$ext = pathinfo( $file, PATHINFO_EXTENSION );
		$ct  = match ( $ext ) {
			'js', 'jsx' => 'application/javascript; charset=utf-8',
			'json', 'geojson' => 'application/json; charset=utf-8',
			'css' => 'text/css; charset=utf-8',
			default => 'application/octet-stream',
		};
		header( 'Content-Type: ' . $ct );
		readfile( $file );
		exit;
	}
}

// 2. Página HTML del panel wp-admin de pruebas
if ( $uri === '/admin' || $uri === '/admin/' ) {
	if ( ! defined( 'ABSPATH' ) ) {
		define( 'ABSPATH', $repo_root . '/' );
	}
	header( 'Content-Type: text/html; charset=utf-8' );
	?>
<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <title>Tabulador de Traslados · Entorno de Pruebas</title>
  <script>(function(){try{window.ONROUTE_THEME_SCOPE='tabulador';var k='onroute-theme',s=null;try{s=localStorage.getItem(k)}catch(e){}var m=(s==='light'||s==='dark')?s:'auto';var d=new Date(),n=d.getHours()*60+d.getMinutes();var t=m==='auto'?((n>=450&&n<1140)?'light':'dark'):m;document.documentElement.dataset.onrouteTrTheme=t;document.documentElement.dataset.onrouteTrMode=m;}catch(e){}})();</script>
  <link rel="stylesheet" href="/admin-assets/tabulador.css">
  <script src="/admin-assets/theme.js"></script>
</head>
<body style="margin:0;background:#f0f0f1;">
  <script>
    window.ONROUTE_TR_CONFIG = {
      restBase: '/wp-json/onroute-rates/v1',
      nonce: 'test-nonce',
      caps: { view: true, edit: true, publish: true, import: true }
    };
  </script>
  <?php require $plugin_root . '/admin/page-tabulador.php'; ?>
  <script src="/admin-assets/tabulador.js"></script>
</body>
</html>
	<?php
	exit;
}

// 3. Página de prueba del cliente público (shared/published-rates.js + shared/fx.js)
if ( $uri === '/public-test' ) {
	header( 'Content-Type: text/html; charset=utf-8' );
	?>
<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <title>Public Rates Verification</title>
  <script>
    window.TIPO_CAMBIO_MXN_USD = 17.50;
    window.ONROUTE_RATES_ENDPOINT = '/wp-json/onroute-rates/v1/public/matrix';
  </script>
  <script src="/shared/fx.v2.js"></script>
  <script src="/shared/published-rates.v2.js"></script>
</head>
<body>
  <div id="pub-status">ready</div>
</body>
</html>
	<?php
	exit;
}

// 4. Despachador de REST API real: /wp-json/onroute-rates/v1/...
if ( str_starts_with( $uri, '/wp-json/onroute-rates/v1/' ) ) {
	require_once __DIR__ . '/wp-test-bootstrap.php';
	$sub  = substr( $uri, strlen( '/wp-json/onroute-rates/v1' ) );
	$raw  = file_get_contents( 'php://input' );
	$json = ( is_string( $raw ) && $raw !== '' ) ? json_decode( $raw, true ) : [];
	$hdrs = function_exists( 'getallheaders' ) ? getallheaders() : [];

	// Permite simular fallo 503 de verificación si el cliente pasa ?simulate_down=1
	if ( $sub === '/public/matrix' && isset( $_GET['simulate_down'] ) ) {
		http_response_code( 503 );
		header( 'Content-Type: application/json; charset=utf-8' );
		echo json_encode( [ 'code' => 'no_active_revision', 'message' => 'Simulación sin revisión activa' ] );
		exit;
	}

	$ctrl   = new OnRoute_TR_REST_Controller();
	$result = null;

	if ( $method === 'GET' && $sub === '/public/matrix' ) {
		$result = $ctrl->get_public_matrix( new WP_REST_Request( [], null, $hdrs ) );
	} elseif ( $method === 'GET' && $sub === '/admin/bootstrap' ) {
		$result = $ctrl->get_admin_bootstrap( new WP_REST_Request( [], null, $hdrs ) );
	} elseif ( $method === 'GET' && $sub === '/admin/publish-preview' ) {
		$result = $ctrl->get_publish_preview( new WP_REST_Request( [], null, $hdrs ) );
	} elseif ( $method === 'POST' && $sub === '/admin/publish' ) {
		$result = $ctrl->post_publish( new WP_REST_Request( [], $json, $hdrs ) );
	} elseif ( $method === 'GET' && $sub === '/admin/revisions' ) {
		$result = $ctrl->get_revisions( new WP_REST_Request( [], null, $hdrs ) );
	} elseif ( $method === 'POST' && $sub === '/admin/import' ) {
		$result = $ctrl->post_import( new WP_REST_Request( [], $json, $hdrs ) );
	} elseif ( $method === 'POST' && $sub === '/admin/groups' ) {
		$result = $ctrl->create_group( new WP_REST_Request( [], $json, $hdrs ) );
	} elseif ( preg_match( '#^/admin/groups/(\d+)$#', $sub, $m ) ) {
		$req = new WP_REST_Request( [ 'id' => (int) $m[1] ], $json, $hdrs );
		if ( $method === 'PUT' ) {
			$result = $ctrl->update_group( $req );
		} elseif ( $method === 'DELETE' ) {
			$result = $ctrl->delete_group( $req );
		}
	} elseif ( preg_match( '#^/admin/rates/(\d+)/(\d+)$#', $sub, $m ) ) {
		$req = new WP_REST_Request( [ 'origin_id' => (int) $m[1], 'dest_id' => (int) $m[2] ], $json, $hdrs );
		if ( $method === 'PUT' ) {
			$result = $ctrl->put_draft_rate( $req );
		} elseif ( $method === 'DELETE' ) {
			$result = $ctrl->delete_draft_rate( $req );
		}
	} elseif ( $method === 'POST' && preg_match( '#^/admin/revisions/(\d+)/revert$#', $sub, $m ) ) {
		$result = $ctrl->post_revert_revision( new WP_REST_Request( [ 'id' => (int) $m[1] ], $json, $hdrs ) );
	} elseif ( $method === 'POST' && preg_match( '#^/admin/revisions/(\d+)/restore-draft$#', $sub, $m ) ) {
		$result = $ctrl->post_restore_draft( new WP_REST_Request( [ 'id' => (int) $m[1] ], $json, $hdrs ) );
	} else {
		http_response_code( 404 );
		header( 'Content-Type: application/json; charset=utf-8' );
		echo json_encode( [ 'code' => 'not_found', 'message' => 'Ruta no encontrada: ' . $sub ] );
		exit;
	}

	header( 'Content-Type: application/json; charset=utf-8' );
	if ( is_wp_error( $result ) ) {
		$data   = $result->get_error_data();
		$status = is_array( $data ) && isset( $data['status'] ) ? (int) $data['status'] : 400;
		http_response_code( $status );
		echo json_encode( [
			'code'    => $result->get_error_code(),
			'message' => $result->get_error_message(),
			'data'    => $data,
		], JSON_UNESCAPED_UNICODE );
		exit;
	}

	http_response_code( $result->get_status() );
	foreach ( $result->get_headers() as $k => $v ) {
		header( "{$k}: {$v}" );
	}
	if ( $result->get_status() !== 304 ) {
		echo json_encode( $result->get_data(), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES );
	}
	exit;
}

http_response_code( 404 );
echo 'Not found';
