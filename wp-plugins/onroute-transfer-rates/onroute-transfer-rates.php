<?php
/**
 * Plugin Name: OnRoute México - Tabulador de Traslados
 * Description: Tabulador administrativo de tarifas de traslados con mapa satelital interactivo de polígonos, grupos exclusivos de descuentos/incrementos, borrador, publicación, historial y reversión.
 * Version: 1.2.2
 * Author: OnRoute México
 * Requires PHP: 8.0
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

define( 'ONROUTE_TR_VERSION', '1.2.2' );
define( 'ONROUTE_TR_PLUGIN_FILE', __FILE__ );
define( 'ONROUTE_TR_PLUGIN_DIR', plugin_dir_path( __FILE__ ) );
define( 'ONROUTE_TR_PLUGIN_URL', plugin_dir_url( __FILE__ ) );

define( 'ONROUTE_TR_CAP_VIEW', 'onroute_rates_view' );
define( 'ONROUTE_TR_CAP_EDIT', 'onroute_rates_edit' );
define( 'ONROUTE_TR_CAP_PUBLISH', 'onroute_rates_publish' );

require_once ONROUTE_TR_PLUGIN_DIR . 'includes/class-schema.php';
require_once ONROUTE_TR_PLUGIN_DIR . 'includes/class-pricing-engine.php';
require_once ONROUTE_TR_PLUGIN_DIR . 'includes/class-fx-provider.php';
require_once ONROUTE_TR_PLUGIN_DIR . 'includes/class-public-surfaces.php';
require_once ONROUTE_TR_PLUGIN_DIR . 'includes/class-publisher.php';
require_once ONROUTE_TR_PLUGIN_DIR . 'includes/class-repository.php';
require_once ONROUTE_TR_PLUGIN_DIR . 'includes/class-importer.php';
require_once ONROUTE_TR_PLUGIN_DIR . 'includes/class-rest-controller.php';

/**
 * Activación: crea/actualiza tablas InnoDB y registra capacidades separadas solo en administrator.
 */
register_activation_hook( __FILE__, function () {
	OnRoute_TR_Schema::install();
	OnRoute_TR_Public_Surfaces::register_rewrite_rules();
	OnRoute_TR_FX::ensure_periodic_schedule();
	flush_rewrite_rules( false );
} );

register_deactivation_hook( __FILE__, function () {
	if ( function_exists( 'wp_clear_scheduled_hook' ) ) {
		wp_clear_scheduled_hook( OnRoute_TR_FX::CRON_HOOK );
		wp_clear_scheduled_hook( OnRoute_TR_FX::PERIODIC_CRON_HOOK );
	}
	delete_option( OnRoute_TR_FX::OPTION_LOCK );
	flush_rewrite_rules( false );
} );

/**
 * Verifica migraciones pendientes de esquema/capacidades en ejecuciones normales.
 */
add_action( 'plugins_loaded', function () {
	OnRoute_TR_Schema::maybe_upgrade();
} );

/**
 * Registra rutas dinámicas para /guia-traslados-riviera-maya.html y /llms.txt.
 */
add_filter( 'query_vars', function ( array $vars ): array {
	$vars[] = OnRoute_TR_Public_Surfaces::QUERY_VAR;
	return $vars;
} );

add_action( 'init', function () {
	OnRoute_TR_FX::maybe_handle_background_request();
	OnRoute_TR_Public_Surfaces::register_rewrite_rules();
	OnRoute_TR_Public_Surfaces::maybe_flush_rewrite_rules();
	OnRoute_TR_FX::ensure_periodic_schedule();
}, 1 );

add_action( OnRoute_TR_FX::CRON_HOOK, [ 'OnRoute_TR_FX', 'run_cron_fallback' ] );
add_action( OnRoute_TR_FX::PERIODIC_CRON_HOOK, [ 'OnRoute_TR_FX', 'run_periodic_refresh_if_due' ] );

add_action( 'parse_request', function ( $wp ) {
	OnRoute_TR_Public_Surfaces::maybe_serve_request( $wp );
}, 5 );

/**
 * Registra endpoints REST bajo onroute-rates/v1.
 */
add_action( 'rest_api_init', function () {
	$controller = new OnRoute_TR_REST_Controller();
	$controller->register_routes();
} );

/**
 * Registra pantalla de administración en wp-admin.
 */
add_action( 'admin_menu', function () {
	$hook = add_menu_page(
		'Tabulador de Traslados · OnRoute México',
		'Tabulador Traslados',
		ONROUTE_TR_CAP_VIEW,
		'onroute-transfer-rates',
		function () {
			if ( ! current_user_can( ONROUTE_TR_CAP_VIEW ) ) {
				wp_die( 'No tienes permisos para acceder al Tabulador de Traslados.' );
			}
			require ONROUTE_TR_PLUGIN_DIR . 'admin/page-tabulador.php';
		},
		'dashicons-location-alt',
		26
	);

	add_action( 'admin_head', function () use ( $hook ) {
		if ( ! function_exists( 'get_current_screen' ) ) {
			return;
		}
		$screen = get_current_screen();
		if ( ! $screen || $screen->id !== $hook ) {
			return;
		}
		// Aplica tema antes del primer pintado únicamente para el contenedor #onroute-rates-app (sin tocar el resto de wp-admin).
		echo "<script>(function(){try{window.ONROUTE_THEME_SCOPE='tabulador';var k='onroute-theme',s=null;try{s=localStorage.getItem(k)}catch(e){}var m=(s==='light'||s==='dark')?s:'auto';var d=new Date(),n=d.getHours()*60+d.getMinutes();var t=m==='auto'?((n>=450&&n<1140)?'light':'dark'):m;document.documentElement.dataset.onrouteTrTheme=t;document.documentElement.dataset.onrouteTrMode=m;}catch(e){}})();</script>\n";
	}, 1 );

	add_action( 'admin_enqueue_scripts', function ( $current_hook ) use ( $hook ) {
		if ( $current_hook !== $hook ) {
			return;
		}
		wp_enqueue_style(
			'onroute-tr-admin',
			ONROUTE_TR_PLUGIN_URL . 'admin/assets/tabulador.css',
			[],
			ONROUTE_TR_VERSION
		);

		wp_enqueue_script(
			'onroute-tr-theme',
			ONROUTE_TR_PLUGIN_URL . 'admin/assets/theme.js',
			[],
			ONROUTE_TR_VERSION,
			false
		);

		// Reutilizar la configuración existente del sitio (/config.js) únicamente en esta pantalla.
		$admin_deps  = [ 'onroute-tr-theme' ];
		$config_file = ABSPATH . 'config.js';
		$has_config  = is_readable( $config_file );
		if ( $has_config ) {
			wp_enqueue_script(
				'onroute-tr-site-config',
				home_url( '/config.js' ),
				[],
				(string) filemtime( $config_file ),
				true
			);
			$admin_deps[] = 'onroute-tr-site-config';
		}

		wp_enqueue_script(
			'onroute-tr-admin',
			ONROUTE_TR_PLUGIN_URL . 'admin/assets/tabulador.js',
			$admin_deps,
			ONROUTE_TR_VERSION,
			true
		);
		wp_localize_script( 'onroute-tr-admin', 'ONROUTE_TR_CONFIG', [
			'restBase'   => esc_url_raw( rest_url( 'onroute-rates/v1' ) ),
			'nonce'      => wp_create_nonce( 'wp_rest' ),
			'caps'       => [
				'view'    => current_user_can( ONROUTE_TR_CAP_VIEW ),
				'edit'    => current_user_can( ONROUTE_TR_CAP_EDIT ),
				'publish' => current_user_can( ONROUTE_TR_CAP_PUBLISH ),
				'import'  => current_user_can( 'manage_options' ),
			],
			'googleMaps' => [
				'enabled'   => true,
				'language'  => 'es',
				'hasConfig' => $has_config,
			],
		] );
	} );
} );

/**
 * Comando WP-CLI opcional para importación inicial idempotente (sin borrado destructivo).
 */
if ( defined( 'WP_CLI' ) && WP_CLI ) {
	WP_CLI::add_command( 'onroute-rates import', function ( $args, $assoc_args ) {
		$geo    = $assoc_args['geojson'] ?? null;
		$matrix = $assoc_args['matrix'] ?? null;
		$result = OnRoute_TR_Importer::import( $geo, $matrix, get_current_user_id() );
		if ( is_wp_error( $result ) ) {
			WP_CLI::error( $result->get_error_message() );
		}
		WP_CLI::success( sprintf(
			'Importación completada: %d zonas, %d tarifas base, revisión v%d (%d cotizables, %d bloqueadas).',
			$result['zones_count'],
			$result['rates_count'],
			$result['version_number'],
			$result['quotable_count'],
			$result['blocked_count']
		) );
	} );
}
