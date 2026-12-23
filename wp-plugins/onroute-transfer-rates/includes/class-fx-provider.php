<?php
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Fuente única de tipo de cambio USD/MXN para todas las superficies públicas
 * (cotizador, tarjetas de portada + WhatsApp, Guía HTML + JSON-LD y llms.txt).
 *
 * Diseño no bloqueante:
 * - Las lecturas públicas (get_state(false)) NUNCA hacen peticiones HTTP síncronas a
 *   proveedores externos: responden de inmediato con el último tipo de cambio válido
 *   (y su fecha original) o con available=false (solo MXN) si no existe historial,
 *   garantizando que el cotizador y la matriz en MXN respondan sin esperar a FX.
 * - Cuando la tasa venció o no existe historial, programa una actualización asíncrona
 *   en segundo plano vía WP-Cron (con candado anti-estampida).
 * - Al llegar una nueva tasa válida en segundo plano, persiste el estado en BD,
 *   resincroniza las cachés de matriz, guía y llms.txt y rota sus ETags aunque la
 *   revisión de tarifas en MXN siga siendo la misma.
 */
class OnRoute_TR_FX {
	const OPTION_STATE          = 'onroute_tr_fx_state';
	const OPTION_CONFIG         = 'onroute_tr_fx_config';
	const OPTION_LOCK           = 'onroute_tr_fx_refresh_lock';
	const CRON_HOOK             = 'onroute_tr_fx_refresh_event';
	const PERIODIC_CRON_HOOK    = 'onroute_tr_fx_periodic_refresh';
	const DEFAULT_MARGIN_MXN    = 1.50;
	const MIN_VALID_SPOT        = 12.0;
	const MAX_VALID_SPOT        = 40.0;
	const MIN_EFFECTIVE_RATE    = 10.0;
	const CACHE_TTL_SECONDS     = 21600; // 6 horas (igual que el cotizador)
	const FAIL_RETRY_SECONDS    = 300;   // 5 minutos entre reintentos si fallan proveedores
	const DEFAULT_TIMEOUT_SEC   = 5;     // Timeout por proveedor en segundo plano
	const DEFAULT_PRIMARY_URL   = 'https://open.er-api.com/v6/latest/USD';
	const DEFAULT_BACKUP_URL    = 'https://api.frankfurter.dev/v1/latest?base=USD&symbols=MXN';

	/**
	 * Devuelve configuración activa de proveedores, margen y TTL.
	 */
	public static function get_config(): array {
		$stored = function_exists( 'get_option' ) ? get_option( self::OPTION_CONFIG, [] ) : [];
		if ( ! is_array( $stored ) ) {
			$stored = [];
		}

		$margin = self::DEFAULT_MARGIN_MXN;
		if ( defined( 'ONROUTE_TR_FX_MARGIN_MXN' ) && is_numeric( ONROUTE_TR_FX_MARGIN_MXN ) ) {
			$margin = (float) ONROUTE_TR_FX_MARGIN_MXN;
		} elseif ( isset( $stored['margin_mxn'] ) && is_numeric( $stored['margin_mxn'] ) ) {
			$margin = (float) $stored['margin_mxn'];
		}

		$primary_url = self::DEFAULT_PRIMARY_URL;
		if ( defined( 'ONROUTE_TR_FX_PRIMARY_URL' ) && is_string( ONROUTE_TR_FX_PRIMARY_URL ) ) {
			$primary_url = ONROUTE_TR_FX_PRIMARY_URL;
		} elseif ( array_key_exists( 'primary_url', $stored ) && is_string( $stored['primary_url'] ) ) {
			$primary_url = $stored['primary_url'];
		}

		$backup_url = self::DEFAULT_BACKUP_URL;
		if ( defined( 'ONROUTE_TR_FX_BACKUP_URL' ) && is_string( ONROUTE_TR_FX_BACKUP_URL ) ) {
			$backup_url = ONROUTE_TR_FX_BACKUP_URL;
		} elseif ( array_key_exists( 'backup_url', $stored ) && is_string( $stored['backup_url'] ) ) {
			$backup_url = $stored['backup_url'];
		}

		$ttl = self::CACHE_TTL_SECONDS;
		if ( isset( $stored['ttl_seconds'] ) && is_numeric( $stored['ttl_seconds'] ) && (int) $stored['ttl_seconds'] >= 0 ) {
			$ttl = (int) $stored['ttl_seconds'];
		}

		$fail_retry = self::FAIL_RETRY_SECONDS;
		if ( isset( $stored['fail_retry_seconds'] ) && is_numeric( $stored['fail_retry_seconds'] ) && (int) $stored['fail_retry_seconds'] >= 0 ) {
			$fail_retry = (int) $stored['fail_retry_seconds'];
		}

		$timeout = self::DEFAULT_TIMEOUT_SEC;
		if ( defined( 'ONROUTE_TR_FX_TIMEOUT_SECONDS' ) && is_numeric( ONROUTE_TR_FX_TIMEOUT_SECONDS ) ) {
			$timeout = max( 1, (int) ONROUTE_TR_FX_TIMEOUT_SECONDS );
		} elseif ( isset( $stored['timeout_seconds'] ) && is_numeric( $stored['timeout_seconds'] ) ) {
			$timeout = max( 1, (int) $stored['timeout_seconds'] );
		}

		return [
			'margin_mxn'         => round( max( 0.0, $margin ), 2 ),
			'primary_url'        => trim( $primary_url ),
			'backup_url'         => trim( $backup_url ),
			'ttl_seconds'        => $ttl,
			'fail_retry_seconds' => $fail_retry,
			'timeout_seconds'    => $timeout,
		];
	}

	public static function compute_effective_rate( float $spot, float $margin = self::DEFAULT_MARGIN_MXN ): float {
		return round( max( self::MIN_EFFECTIVE_RATE, $spot - $margin ), 2 );
	}

	public static function to_usd( $mxn, ?float $effective_rate ): ?int {
		if ( $effective_rate === null || ! is_finite( $effective_rate ) || $effective_rate <= 0 ) {
			return null;
		}
		$amount = (float) $mxn;
		if ( ! is_finite( $amount ) || $amount <= 0 ) {
			return null;
		}
		return (int) ceil( $amount / $effective_rate );
	}

	/**
	 * Devuelve el estado vigente de FX.
	 *
	 * Por defecto ($force_sync = false) es 100% NO BLOQUEANTE:
	 * - Nunca espera a proveedores externos en el hilo de una petición pública.
	 * - Si la tasa está vencida o no existe aún, programa actualización en segundo plano
	 *   y devuelve de inmediato la última tasa válida (con su fecha original) o solo MXN.
	 */
	public static function get_state( bool $force_sync = false ): array {
		$cfg    = self::get_config();
		$stored = self::read_stored_state();

		if ( $force_sync ) {
			return self::refresh( $stored, $cfg );
		}

		$now           = time();
		$needs_refresh = false;
		$is_expired    = false;

		if ( $stored === null ) {
			$needs_refresh = true;
		} elseif ( self::has_valid_rate( $stored ) ) {
			$fetched_ts = self::parse_utc_ts( (string) ( $stored['fetched_at'] ?? '' ) );
			if ( $fetched_ts === null || ( $now - $fetched_ts ) >= $cfg['ttl_seconds'] ) {
				$is_expired = true;
				$attempt_ts = self::parse_utc_ts( (string) ( $stored['last_attempt_at'] ?? '' ) );
				if ( $attempt_ts === null || ( $now - $attempt_ts ) >= $cfg['fail_retry_seconds'] ) {
					$needs_refresh = true;
				}
			}
		} else {
			$attempt_ts = self::parse_utc_ts( (string) ( $stored['last_attempt_at'] ?? '' ) );
			if ( $attempt_ts === null || ( $now - $attempt_ts ) >= $cfg['fail_retry_seconds'] ) {
				$needs_refresh = true;
			}
		}

		if ( $needs_refresh ) {
			self::schedule_background_refresh( $cfg );
		}

		if ( $stored !== null && self::has_valid_rate( $stored ) ) {
			$effective_stored = $stored;
			if ( $is_expired ) {
				$effective_stored['status'] = 'stale_fallback';
			}
			return self::normalize_state( $effective_stored, $cfg['margin_mxn'] );
		}

		if ( $stored !== null ) {
			return self::normalize_state( $stored, $cfg['margin_mxn'] );
		}

		return self::normalize_state( [
			'status'         => 'unavailable',
			'available'      => false,
			'effective_rate' => null,
			'spot_rate'      => null,
			'margin_mxn'     => $cfg['margin_mxn'],
			'source'         => null,
			'fetched_at'     => null,
		], $cfg['margin_mxn'] );
	}

	/**
	 * Programa una actualización asíncrona de FX sin bloquear la petición pública:
	 * - Adquiere candado anti-estampida con token de un solo uso.
	 * - Dispara un worker loopback firmado (/index.php?onroute_tr_bg_fx=1&token=...) en modo
	 *   no bloqueante (blocking=false), independiente del candado global doing_cron de WP.
	 * - Mantiene WP-Cron (onroute_tr_fx_refresh_event) como respaldo duradero si el servidor
	 *   bloqueara loopbacks internos.
	 */
	public static function schedule_background_refresh( ?array $cfg = null, bool $force = false ): bool {
		if ( ! function_exists( 'get_option' ) || ! function_exists( 'update_option' ) ) {
			return false;
		}
		if ( $cfg === null ) {
			$cfg = self::get_config();
		}
		if ( $cfg['primary_url'] === '' && $cfg['backup_url'] === '' ) {
			return false;
		}

		$now      = time();
		$lock_ttl = max( 30, ( (int) $cfg['timeout_seconds'] * 2 ) + 15 );
		$lock     = get_option( self::OPTION_LOCK, null );
		$lock_ts  = is_array( $lock ) ? (int) ( $lock['ts'] ?? 0 ) : (int) $lock;
		if ( ! $force && $lock_ts > 0 && ( $now - $lock_ts ) < $lock_ttl ) {
			return false;
		}

		try {
			$token = bin2hex( random_bytes( 16 ) );
		} catch ( \Throwable $e ) {
			$token = hash( 'sha256', uniqid( 'onroute_fx_', true ) . microtime( true ) );
		}

		update_option(
			self::OPTION_LOCK,
			[
				'ts'    => $now,
				'token' => $token,
			],
			false
		);

		if ( function_exists( 'wp_schedule_single_event' ) && function_exists( 'wp_next_scheduled' ) ) {
			if ( ! wp_next_scheduled( self::CRON_HOOK ) ) {
				// Respaldo duradero vía WP-Cron después de lock_ttl por si el loopback interno no ejecutó.
				wp_schedule_single_event( $now + $lock_ttl, self::CRON_HOOK );
			}
		}

		self::trigger_background_worker_nonblocking( $token );
		return true;
	}

	/**
	 * Dispara el worker firmado en segundo plano (fire-and-forget) sin retrasar al visitante.
	 */
	private static function trigger_background_worker_nonblocking( string $token ): void {
		if ( ! function_exists( 'wp_remote_get' ) || ! function_exists( 'home_url' ) ) {
			return;
		}
		$worker_url = add_query_arg(
			[
				'onroute_tr_bg_fx' => '1',
				'token'            => $token,
			],
			home_url( '/index.php' )
		);
		@wp_remote_get( $worker_url, [
			'timeout'            => 0.15,
			'blocking'           => false,
			'redirection'        => 0,
			'reject_unsafe_urls' => false,
			'sslverify'          => false,
		] );
	}

	/**
	 * Atiende la petición interna firmada (/index.php?onroute_tr_bg_fx=1&token=...)
	 * ejecutando el refresco FX en segundo plano con ignore_user_abort(true).
	 */
	public static function maybe_handle_background_request(): void {
		if ( ! isset( $_GET['onroute_tr_bg_fx'] ) || (string) $_GET['onroute_tr_bg_fx'] !== '1' ) {
			return;
		}

		$token = isset( $_GET['token'] ) ? (string) wp_unslash( $_GET['token'] ) : '';
		$lock  = function_exists( 'get_option' ) ? get_option( self::OPTION_LOCK, null ) : null;
		$valid = is_array( $lock )
			&& ! empty( $lock['token'] )
			&& is_string( $lock['token'] )
			&& $token !== ''
			&& hash_equals( $lock['token'], $token )
			&& ( time() - (int) ( $lock['ts'] ?? 0 ) ) <= 120;

		if ( ! $valid ) {
			if ( function_exists( 'status_header' ) ) {
				status_header( 403 );
			}
			header( 'Cache-Control: no-store' );
			exit;
		}

		if ( function_exists( 'ignore_user_abort' ) ) {
			@ignore_user_abort( true );
		}
		if ( ! headers_sent() ) {
			if ( function_exists( 'status_header' ) ) {
				status_header( 204 );
			}
			header( 'Cache-Control: no-store, no-cache, must-revalidate' );
		}
		if ( function_exists( 'fastcgi_finish_request' ) ) {
			@fastcgi_finish_request();
		} elseif ( function_exists( 'litespeed_finish_request' ) ) {
			@litespeed_finish_request();
		}

		self::run_background_refresh();
		exit;
	}

	/**
	 * Callback ejecutado por el worker loopback firmado en segundo plano.
	 */
	public static function run_background_refresh(): void {
		if ( function_exists( 'ignore_user_abort' ) ) {
			@ignore_user_abort( true );
		}
		try {
			self::refresh();
		} finally {
			if ( function_exists( 'delete_option' ) ) {
				delete_option( self::OPTION_LOCK );
			}
			if ( function_exists( 'wp_clear_scheduled_hook' ) ) {
				wp_clear_scheduled_hook( self::CRON_HOOK );
			}
		}
	}

	/**
	 * Callback de respaldo vía WP-Cron: respeta el candado activo para nunca duplicar
	 * una ejecución en curso del worker loopback.
	 */
	public static function run_cron_fallback(): void {
		$cfg      = self::get_config();
		$lock_ttl = max( 30, ( (int) $cfg['timeout_seconds'] * 2 ) + 15 );
		$lock     = function_exists( 'get_option' ) ? get_option( self::OPTION_LOCK, null ) : null;
		$lock_ts  = is_array( $lock ) ? (int) ( $lock['ts'] ?? 0 ) : (int) $lock;
		if ( $lock_ts > 0 && ( time() - $lock_ts ) < $lock_ttl ) {
			return;
		}
		self::run_background_refresh();
	}

	/**
	 * Callback periódico horario de WP-Cron: solo actualiza si venció el TTL o no hay tasa válida.
	 */
	public static function run_periodic_refresh_if_due(): void {
		$cfg    = self::get_config();
		$stored = self::read_stored_state();
		$now    = time();

		if ( $stored !== null && self::has_valid_rate( $stored ) ) {
			$fetched_ts = self::parse_utc_ts( (string) ( $stored['fetched_at'] ?? '' ) );
			if ( $fetched_ts !== null && ( $now - $fetched_ts ) < $cfg['ttl_seconds'] ) {
				return;
			}
		}
		self::run_background_refresh();
	}

	/**
	 * Registra el evento periódico horario si todavía no existe en WP-Cron.
	 */
	public static function ensure_periodic_schedule(): void {
		if ( function_exists( 'wp_next_scheduled' ) && function_exists( 'wp_schedule_event' ) ) {
			if ( ! wp_next_scheduled( self::PERIODIC_CRON_HOOK ) ) {
				wp_schedule_event( time() + 60, 'hourly', self::PERIODIC_CRON_HOOK );
			}
		}
	}

	/**
	 * Consulta proveedores FX, persiste el estado actualizado (preservando última tasa válida si fallan)
	 * y resincroniza cachés de matriz, guía y llms.txt cuando cambia la huella FX.
	 */
	public static function refresh( ?array $previous = null, ?array $cfg = null ): array {
		if ( $cfg === null ) {
			$cfg = self::get_config();
		}
		if ( $previous === null ) {
			$previous = self::read_stored_state();
		}

		$prev_fingerprint = $previous ? (string) ( self::normalize_state( $previous, $cfg['margin_mxn'] )['fingerprint'] ?? '' ) : '';
		$now_mysql        = gmdate( 'Y-m-d H:i:s' );
		$live             = self::fetch_live_spot( $cfg );

		if ( is_array( $live ) && isset( $live['spot'] ) ) {
			$spot      = round( (float) $live['spot'], 4 );
			$effective = self::compute_effective_rate( $spot, $cfg['margin_mxn'] );
			$next      = self::normalize_state( [
				'status'          => 'live',
				'available'       => true,
				'effective_rate'  => $effective,
				'spot_rate'       => round( $spot, 2 ),
				'margin_mxn'      => $cfg['margin_mxn'],
				'source'          => (string) ( $live['source'] ?? 'provider' ),
				'fetched_at'      => $now_mysql,
				'last_attempt_at' => $now_mysql,
				'last_error'      => null,
			], $cfg['margin_mxn'] );

			self::save_stored_state( $next );
			self::resync_caches_if_changed( $next, $prev_fingerprint );
			return $next;
		}

		$err_msg = is_wp_error( $live ) ? $live->get_error_message() : 'No se pudo obtener tipo de cambio USD/MXN.';

		// Si falló el proveedor pero existe un tipo de cambio válido previo, conservarlo con su fecha original.
		if ( $previous !== null && self::has_valid_rate( $previous ) ) {
			$preserved = self::normalize_state( [
				'status'          => 'stale_fallback',
				'available'       => true,
				'effective_rate'  => (float) $previous['effective_rate'],
				'spot_rate'       => isset( $previous['spot_rate'] ) && is_numeric( $previous['spot_rate'] ) ? (float) $previous['spot_rate'] : null,
				'margin_mxn'      => isset( $previous['margin_mxn'] ) && is_numeric( $previous['margin_mxn'] ) ? (float) $previous['margin_mxn'] : $cfg['margin_mxn'],
				'source'          => (string) ( $previous['source'] ?? 'cache' ),
				'fetched_at'      => (string) $previous['fetched_at'],
				'last_attempt_at' => $now_mysql,
				'last_error'      => $err_msg,
			], $cfg['margin_mxn'] );

			self::save_stored_state( $preserved );
			self::resync_caches_if_changed( $preserved, $prev_fingerprint );
			return $preserved;
		}

		// No existe ningún tipo de cambio válido previo: mostrar únicamente MXN en todas las superficies.
		$unavailable = self::normalize_state( [
			'status'          => 'unavailable',
			'available'       => false,
			'effective_rate'  => null,
			'spot_rate'       => null,
			'margin_mxn'      => $cfg['margin_mxn'],
			'source'          => null,
			'fetched_at'      => null,
			'last_attempt_at' => $now_mysql,
			'last_error'      => $err_msg,
		], $cfg['margin_mxn'] );

		self::save_stored_state( $unavailable );
		self::resync_caches_if_changed( $unavailable, $prev_fingerprint );
		return $unavailable;
	}

	private static function resync_caches_if_changed( array $next_state, string $prev_fingerprint ): void {
		if ( (string) ( $next_state['fingerprint'] ?? '' ) === $prev_fingerprint ) {
			return;
		}
		if ( class_exists( 'OnRoute_TR_Publisher' ) ) {
			if ( method_exists( 'OnRoute_TR_Publisher', 'resync_active_revision_caches' ) ) {
				OnRoute_TR_Publisher::resync_active_revision_caches( $next_state );
			} else {
				OnRoute_TR_Publisher::purge_external_caches( [] );
			}
		}
	}

	private static function fetch_live_spot( array $cfg ) {
		$errors    = [];
		$providers = [];
		if ( $cfg['primary_url'] !== '' ) {
			$providers[] = [ 'name' => 'er-api', 'url' => $cfg['primary_url'] ];
		}
		if ( $cfg['backup_url'] !== '' ) {
			$providers[] = [ 'name' => 'frankfurter', 'url' => $cfg['backup_url'] ];
		}

		if ( empty( $providers ) ) {
			return new WP_Error( 'fx_no_providers', 'No hay proveedores de tipo de cambio configurados.' );
		}

		$timeout = max( 1, (int) ( $cfg['timeout_seconds'] ?? self::DEFAULT_TIMEOUT_SEC ) );

		foreach ( $providers as $prov ) {
			$res = self::http_get_json( $prov['url'], $timeout );
			if ( is_wp_error( $res ) ) {
				$errors[] = $prov['name'] . ': ' . $res->get_error_message();
				continue;
			}
			$spot = isset( $res['rates']['MXN'] ) && is_numeric( $res['rates']['MXN'] )
				? (float) $res['rates']['MXN']
				: null;
			if ( $spot !== null && is_finite( $spot ) && $spot >= self::MIN_VALID_SPOT && $spot <= self::MAX_VALID_SPOT ) {
				return [
					'spot'   => $spot,
					'source' => $prov['name'],
				];
			}
			$errors[] = $prov['name'] . ': respuesta FX fuera de rango o inválida';
		}

		return new WP_Error( 'fx_provider_failed', implode( ' | ', $errors ) );
	}

	private static function http_get_json( string $url, int $timeout_sec ) {
		if ( function_exists( 'wp_remote_get' ) ) {
			$resp = wp_remote_get( $url, [
				'timeout'            => $timeout_sec,
				'redirection'        => 2,
				'reject_unsafe_urls' => false,
				'headers'            => [ 'Accept' => 'application/json' ],
			] );
			if ( is_wp_error( $resp ) ) {
				return $resp;
			}
			$code = (int) wp_remote_retrieve_response_code( $resp );
			if ( $code < 200 || $code >= 300 ) {
				return new WP_Error( 'fx_http_error', 'HTTP ' . $code );
			}
			$body = (string) wp_remote_retrieve_body( $resp );
			$json = json_decode( $body, true );
			if ( ! is_array( $json ) ) {
				return new WP_Error( 'fx_invalid_json', 'JSON inválido' );
			}
			return $json;
		}

		$ctx  = stream_context_create( [
			'http' => [
				'method'        => 'GET',
				'timeout'       => $timeout_sec,
				'ignore_errors' => true,
				'header'        => "Accept: application/json\r\n",
			],
		] );
		$body = @file_get_contents( $url, false, $ctx );
		if ( ! is_string( $body ) || $body === '' ) {
			return new WP_Error( 'fx_fetch_failed', 'Error de red' );
		}
		$json = json_decode( $body, true );
		return is_array( $json ) ? $json : new WP_Error( 'fx_invalid_json', 'JSON inválido' );
	}

	private static function read_stored_state(): ?array {
		if ( ! function_exists( 'get_option' ) ) {
			return null;
		}
		$val = get_option( self::OPTION_STATE, null );
		return is_array( $val ) ? $val : null;
	}

	private static function save_stored_state( array $state ): void {
		if ( function_exists( 'update_option' ) ) {
			update_option( self::OPTION_STATE, $state, false );
		}
	}

	public static function has_valid_rate( array $state ): bool {
		if ( empty( $state['available'] ) ) {
			return false;
		}
		$rate = $state['effective_rate'] ?? null;
		if ( ! is_numeric( $rate ) || ! is_finite( (float) $rate ) || (float) $rate < self::MIN_EFFECTIVE_RATE ) {
			return false;
		}
		$fetched = (string) ( $state['fetched_at'] ?? '' );
		return $fetched !== '';
	}

	private static function parse_utc_ts( string $mysql_utc ): ?int {
		if ( trim( $mysql_utc ) === '' ) {
			return null;
		}
		try {
			$dt = new DateTimeImmutable( $mysql_utc, new DateTimeZone( 'UTC' ) );
			return $dt->getTimestamp();
		} catch ( \Throwable $e ) {
			return null;
		}
	}

	public static function format_fx_dates( ?string $fetched_at ): array {
		if ( ! is_string( $fetched_at ) || trim( $fetched_at ) === '' ) {
			return [
				'iso'      => null,
				'date_ymd' => null,
				'human_es' => '',
				'human_en' => '',
			];
		}

		try {
			$dt_utc = new DateTimeImmutable( $fetched_at, new DateTimeZone( 'UTC' ) );
		} catch ( \Throwable $e ) {
			return [
				'iso'      => $fetched_at,
				'date_ymd' => substr( $fetched_at, 0, 10 ),
				'human_es' => $fetched_at . ' UTC',
				'human_en' => $fetched_at . ' UTC',
			];
		}

		try {
			$dt_local = $dt_utc->setTimezone( new DateTimeZone( 'America/Cancun' ) );
			$tz_es    = 'hora Cancún (EST)';
			$tz_en    = 'Cancun time (EST)';
		} catch ( \Throwable $e ) {
			$dt_local = $dt_utc;
			$tz_es    = 'UTC';
			$tz_en    = 'UTC';
		}

		$months_es = [
			1 => 'ene', 2 => 'feb', 3 => 'mar', 4 => 'abr', 5 => 'may', 6 => 'jun',
			7 => 'jul', 8 => 'ago', 9 => 'sep', 10 => 'oct', 11 => 'nov', 12 => 'dic',
		];
		$m_es = $months_es[ (int) $dt_local->format( 'n' ) ] ?? $dt_local->format( 'm' );

		return [
			'iso'      => $dt_utc->format( 'Y-m-d\TH:i:s\Z' ),
			'date_ymd' => $dt_utc->format( 'Y-m-d' ),
			'human_es' => sprintf(
				'%s %s %s, %s %s (%s)',
				$dt_local->format( 'd' ),
				$m_es,
				$dt_local->format( 'Y' ),
				$dt_local->format( 'H:i' ),
				$tz_es,
				$dt_utc->format( 'Y-m-d\TH:i:s\Z' )
			),
			'human_en' => sprintf(
				'%s %s (%s)',
				$dt_local->format( 'M d, Y H:i' ),
				$tz_en,
				$dt_utc->format( 'Y-m-d\TH:i:s\Z' )
			),
		];
	}

	public static function normalize_state( array $raw, float $default_margin = self::DEFAULT_MARGIN_MXN ): array {
		$available = self::has_valid_rate( $raw );
		$rate      = $available ? round( (float) $raw['effective_rate'], 2 ) : null;
		$spot      = ( $available && isset( $raw['spot_rate'] ) && is_numeric( $raw['spot_rate'] ) )
			? round( (float) $raw['spot_rate'], 2 )
			: null;
		$margin    = isset( $raw['margin_mxn'] ) && is_numeric( $raw['margin_mxn'] )
			? round( (float) $raw['margin_mxn'], 2 )
			: round( $default_margin, 2 );
		$fetched   = $available ? (string) $raw['fetched_at'] : null;
		$dates     = self::format_fx_dates( $fetched );
		$status    = $available
			? ( ( $raw['status'] ?? '' ) === 'stale_fallback' ? 'stale_fallback' : 'live' )
			: 'unavailable';

		$fp_input    = implode( '|', [
			$available ? '1' : '0',
			$status,
			$rate !== null ? number_format( $rate, 2, '.', '' ) : 'none',
			(string) ( $dates['iso'] ?? '' ),
		] );
		$fingerprint = substr( hash( 'sha256', $fp_input ), 0, 12 );

		return [
			'status'          => $status,
			'available'       => $available,
			'effective_rate'  => $rate,
			'spot_rate'       => $spot,
			'margin_mxn'      => $margin,
			'rounding'        => 'ceil_whole_usd',
			'source'          => $available ? (string) ( $raw['source'] ?? 'provider' ) : null,
			'fetched_at'      => $fetched,
			'fetched_at_iso'  => $dates['iso'],
			'date_ymd'        => $dates['date_ymd'],
			'date_human_es'   => $dates['human_es'],
			'date_human_en'   => $dates['human_en'],
			'last_attempt_at' => isset( $raw['last_attempt_at'] ) ? (string) $raw['last_attempt_at'] : null,
			'last_error'      => isset( $raw['last_error'] ) && $raw['last_error'] !== '' ? (string) $raw['last_error'] : null,
			'fingerprint'     => $fingerprint,
		];
	}

	public static function to_public_array( array $state ): array {
		return [
			'status'         => (string) ( $state['status'] ?? 'unavailable' ),
			'available'      => ! empty( $state['available'] ),
			'effective_rate' => $state['effective_rate'] !== null ? (float) $state['effective_rate'] : null,
			'spot_rate'      => $state['spot_rate'] !== null ? (float) $state['spot_rate'] : null,
			'margin_mxn'     => (float) ( $state['margin_mxn'] ?? self::DEFAULT_MARGIN_MXN ),
			'rounding'       => 'ceil_whole_usd',
			'source'         => $state['source'] ?? null,
			'fetched_at'     => $state['fetched_at'] ?? null,
			'fetched_at_iso' => $state['fetched_at_iso'] ?? null,
			'date_ymd'       => $state['date_ymd'] ?? null,
			'date_human_es'  => (string) ( $state['date_human_es'] ?? '' ),
			'date_human_en'  => (string) ( $state['date_human_en'] ?? '' ),
			'fingerprint'    => (string) ( $state['fingerprint'] ?? '' ),
		];
	}
}
