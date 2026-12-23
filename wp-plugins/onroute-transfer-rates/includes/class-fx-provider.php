<?php
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Fuente única de tipo de cambio USD/MXN para todas las superficies públicas
 * (cotizador, tarjetas de portada + WhatsApp, Guía HTML + JSON-LD y llms.txt).
 *
 * Reglas:
 * - Conserva el margen cambiario ($1.50 MXN) y el redondeo al dólar superior (ceil(mxn / effective_rate)).
 * - Mantiene los precios en MXN del Tabulador como tarifa oficial.
 * - Persiste en BD el último tipo de cambio válido junto con su fecha real de obtención.
 * - Si el proveedor falla y existe una cotización válida previa, usa esa última cotización con su fecha original.
 * - Si el proveedor falla y NO existe ninguna cotización válida previa, reporta available=false (mostrar solo MXN).
 */
class OnRoute_TR_FX {
	const OPTION_STATE        = 'onroute_tr_fx_state';
	const OPTION_CONFIG       = 'onroute_tr_fx_config';
	const DEFAULT_MARGIN_MXN  = 1.50;
	const MIN_VALID_SPOT      = 12.0;
	const MAX_VALID_SPOT      = 40.0;
	const MIN_EFFECTIVE_RATE  = 10.0;
	const CACHE_TTL_SECONDS   = 21600; // 6 horas (igual que el cotizador)
	const FAIL_RETRY_SECONDS  = 300;   // 5 minutos entre reintentos si fallan proveedores
	const DEFAULT_PRIMARY_URL = 'https://open.er-api.com/v6/latest/USD';
	const DEFAULT_BACKUP_URL  = 'https://api.frankfurter.dev/v1/latest?base=USD&symbols=MXN';

	/**
	 * Devuelve configuración activa de proveedores y margen (permite override controlado en pruebas/staging).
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

		return [
			'margin_mxn'         => round( max( 0.0, $margin ), 2 ),
			'primary_url'        => trim( $primary_url ),
			'backup_url'         => trim( $backup_url ),
			'ttl_seconds'        => $ttl,
			'fail_retry_seconds' => $fail_retry,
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
	 * Devuelve el estado vigente de FX, refrescando automáticamente si venció el TTL
	 * o si aún no hay cotización almacenada.
	 */
	public static function get_state( bool $force_refresh = false ): array {
		$cfg    = self::get_config();
		$stored = self::read_stored_state();
		$now    = time();

		if ( ! $force_refresh && $stored !== null ) {
			$has_valid = self::has_valid_rate( $stored );
			if ( $has_valid ) {
				$fetched_ts = self::parse_utc_ts( (string) ( $stored['fetched_at'] ?? '' ) );
				if ( $fetched_ts !== null && ( $now - $fetched_ts ) < $cfg['ttl_seconds'] ) {
					return self::normalize_state( $stored, $cfg['margin_mxn'] );
				}
			} else {
				$attempt_ts = self::parse_utc_ts( (string) ( $stored['last_attempt_at'] ?? '' ) );
				if ( $attempt_ts !== null && ( $now - $attempt_ts ) < $cfg['fail_retry_seconds'] ) {
					return self::normalize_state( $stored, $cfg['margin_mxn'] );
				}
			}

			// Si ya hubo intento fallido reciente sobre un valor válido vencido, respetar ventana de backoff.
			if ( $has_valid && ( $stored['status'] ?? '' ) === 'stale_fallback' ) {
				$attempt_ts = self::parse_utc_ts( (string) ( $stored['last_attempt_at'] ?? '' ) );
				if ( $attempt_ts !== null && ( $now - $attempt_ts ) < $cfg['fail_retry_seconds'] ) {
					return self::normalize_state( $stored, $cfg['margin_mxn'] );
				}
			}
		}

		return self::refresh( $stored, $cfg );
	}

	/**
	 * Fuerza actualización desde los proveedores configurados, preservando el último valor válido si fallan.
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

			if ( $next['fingerprint'] !== $prev_fingerprint && class_exists( 'OnRoute_TR_Publisher' ) ) {
				OnRoute_TR_Publisher::purge_external_caches( [] );
			}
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
			if ( $preserved['fingerprint'] !== $prev_fingerprint && class_exists( 'OnRoute_TR_Publisher' ) ) {
				OnRoute_TR_Publisher::purge_external_caches( [] );
			}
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
		if ( $unavailable['fingerprint'] !== $prev_fingerprint && class_exists( 'OnRoute_TR_Publisher' ) ) {
			OnRoute_TR_Publisher::purge_external_caches( [] );
		}
		return $unavailable;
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

		foreach ( $providers as $prov ) {
			$res = self::http_get_json( $prov['url'], 5 );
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

	/**
	 * Normaliza la estructura pública del tipo de cambio y calcula una huella determinista
	 * para invalidación automática de caché y rotación de ETag cuando cambia el USD/MXN.
	 */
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

	/**
	 * Devuelve el subconjunto público limpio para incluir en /public/matrix y /public/fx.
	 */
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
