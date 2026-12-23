<?php
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Gestiona la publicación en caché sincronizada con la revisión activa en BD
 * y el estado vigente del tipo de cambio único USD/MXN (OnRoute_TR_FX).
 * Cualquier archivo de caché (matriz JSON, Guía HTML y llms.txt) se verifica
 * contra revision_id, version, checksum_sha256, published_at, catalog_hash y fx_fingerprint.
 */
class OnRoute_TR_Publisher {

	public static function get_cache_dir(): string {
		if ( defined( 'ONROUTE_TR_CACHE_DIR' ) && ONROUTE_TR_CACHE_DIR ) {
			return rtrim( ONROUTE_TR_CACHE_DIR, '/' );
		}
		if ( function_exists( 'wp_upload_dir' ) ) {
			$uploads = wp_upload_dir();
			if ( ! empty( $uploads['basedir'] ) ) {
				return rtrim( $uploads['basedir'], '/' ) . '/onroute-rates';
			}
		}
		return rtrim( WP_CONTENT_DIR, '/' ) . '/uploads/onroute-rates';
	}

	public static function get_cache_file_path(): string {
		return self::get_cache_dir() . '/published-matrix.json';
	}

	public static function get_surface_cache_path( string $surface ): string {
		$safe = ( $surface === 'guide' ) ? 'surface-guide.json' : 'surface-llms.json';
		return self::get_cache_dir() . '/' . $safe;
	}

	private static function ensure_writable_cache_dir(): ?string {
		$dir = self::get_cache_dir();
		if ( ! is_dir( $dir ) ) {
			if ( function_exists( 'wp_mkdir_p' ) ) {
				wp_mkdir_p( $dir );
			} else {
				@mkdir( $dir, 0755, true );
			}
		}
		if ( ! is_dir( $dir ) || ! is_writable( $dir ) ) {
			return null;
		}
		return $dir;
	}

	private static function atomic_write( string $target, string $contents ): bool {
		$dir = self::ensure_writable_cache_dir();
		if ( $dir === null ) {
			return false;
		}
		$tmp = $dir . '/' . basename( $target ) . '.' . getmypid() . '.' . bin2hex( random_bytes( 4 ) ) . '.tmp';
		if ( @file_put_contents( $tmp, $contents, LOCK_EX ) === false ) {
			@unlink( $tmp );
			return false;
		}
		if ( ! @rename( $tmp, $target ) ) {
			@unlink( $tmp );
			return false;
		}
		return true;
	}

	private static function current_fx_state(): array {
		if ( class_exists( 'OnRoute_TR_FX' ) ) {
			return OnRoute_TR_FX::get_state();
		}
		return [
			'status'         => 'unavailable',
			'available'      => false,
			'effective_rate' => null,
			'spot_rate'      => null,
			'margin_mxn'     => 1.5,
			'rounding'       => 'ceil_whole_usd',
			'source'         => null,
			'fetched_at'     => null,
			'fetched_at_iso' => null,
			'date_ymd'       => null,
			'date_human_es'  => '',
			'date_human_en'  => '',
			'fingerprint'    => 'unavailable',
		];
	}

	/**
	 * Construye el payload público canónico a partir de una fila de onroute_tr_revisions
	 * y el estado vigente de FX.
	 */
	public static function build_public_payload( array $revision_row, ?array $fx_state = null ): array {
		$effective = json_decode( (string) $revision_row['effective_matrix_json'], true );
		if ( ! is_array( $effective ) ) {
			$effective = [];
		}

		$fx = $fx_state ?? self::current_fx_state();
		$fx_public = class_exists( 'OnRoute_TR_FX' )
			? OnRoute_TR_FX::to_public_array( $fx )
			: $fx;

		$payload = [
			'status'                    => 'active',
			'revision_id'               => (int) $revision_row['id'],
			'version'                   => (int) $revision_row['version_number'],
			'published_at'              => (string) $revision_row['published_at'],
			'checksum'                  => (string) $revision_row['checksum_sha256'],
			'minimum_outside_tulum_mxn' => OnRoute_TR_Pricing_Engine::cents_to_number( (int) $revision_row['min_outside_tulum_cents'] ),
			'tulum_base_zones'          => array_values( $effective['tulum_base_zones'] ?? [] ),
			'quotable_count'            => (int) $revision_row['quotable_count'],
			'blocked_count'             => (int) $revision_row['blocked_count'],
			'matrix'                    => $effective['matrix_public'] ?? [],
			'fx'                        => $fx_public,
			'fx_fingerprint'            => (string) ( $fx_public['fingerprint'] ?? '' ),
		];

		if ( class_exists( 'OnRoute_TR_Public_Surfaces' ) ) {
			$payload['catalog_hash']  = OnRoute_TR_Public_Surfaces::get_catalog_hash();
			$payload['route_catalog'] = OnRoute_TR_Public_Surfaces::get_public_catalog();
		}

		return $payload;
	}

	/**
	 * Escribe atómicamente (tmp + rename) los archivos de caché (matriz + Guía HTML + llms.txt)
	 * para la revisión activa y solicita purga de cachés de página si existen plugins de caché.
	 */
	public static function write_cache_for_revision( array $revision_row, ?array $fx_state = null ): bool {
		$fx      = $fx_state ?? self::current_fx_state();
		$payload = self::build_public_payload( $revision_row, $fx );
		$json    = wp_json_encode( $payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES );
		if ( ! is_string( $json ) ) {
			return false;
		}

		$ok = self::atomic_write( self::get_cache_file_path(), $json );

		if ( class_exists( 'OnRoute_TR_Public_Surfaces' ) ) {
			$base_url = OnRoute_TR_Public_Surfaces::get_base_url();
			self::write_surface_cache( 'guide', $payload, $base_url );
			self::write_surface_cache( 'llms', $payload, $base_url );
		}

		self::purge_external_caches( $revision_row );

		return $ok;
	}

	/**
	 * Resincroniza atómicamente los archivos de caché de la revisión activa cuando cambia FX
	 * en segundo plano (sin modificar la revisión publicada en MXN).
	 */
	public static function resync_active_revision_caches( array $fx_state, $wpdb = null ): bool {
		if ( ! $wpdb ) {
			global $wpdb;
		}
		$active_meta = self::get_active_meta( $wpdb );
		if ( ! $active_meta ) {
			self::purge_external_caches( [] );
			return false;
		}
		$t        = OnRoute_TR_Schema::tables( $wpdb );
		$full_rev = $wpdb->get_row(
			$wpdb->prepare(
				"SELECT * FROM {$t['revisions']} WHERE id = %d LIMIT 1",
				(int) $active_meta['id']
			),
			ARRAY_A
		);
		if ( ! $full_rev ) {
			self::purge_external_caches( [] );
			return false;
		}
		return self::write_cache_for_revision( $full_rev, $fx_state );
	}

	private static function write_surface_cache( string $surface, array $payload, string $base_url ): array {
		$body = ( $surface === 'guide' )
			? OnRoute_TR_Public_Surfaces::render_guide_html( $payload, $base_url )
			: OnRoute_TR_Public_Surfaces::render_llms_txt( $payload, $base_url );

		$dates = OnRoute_TR_Public_Surfaces::format_published_dates( (string) ( $payload['published_at'] ?? '' ) );
		$fx    = is_array( $payload['fx'] ?? null ) ? $payload['fx'] : [];
		$entry = [
			'surface'        => $surface,
			'revision_id'    => (int) ( $payload['revision_id'] ?? 0 ),
			'version'        => (int) ( $payload['version'] ?? 0 ),
			'published_at'   => (string) ( $payload['published_at'] ?? '' ),
			'checksum'       => (string) ( $payload['checksum'] ?? '' ),
			'catalog_hash'   => OnRoute_TR_Public_Surfaces::get_catalog_hash(),
			'fx_fingerprint' => (string) ( $payload['fx_fingerprint'] ?? '' ),
			'fx_rate'        => $fx['effective_rate'] ?? null,
			'fx_date_iso'    => $fx['fetched_at_iso'] ?? null,
			'fx_status'      => (string) ( $fx['status'] ?? 'unavailable' ),
			'base_url'       => rtrim( $base_url, '/' ),
			'etag'           => self::build_surface_etag( $surface, $payload, $base_url ),
			'http_date'      => $dates['http_date'],
			'body'           => $body,
		];

		$encoded = wp_json_encode( $entry, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES );
		if ( is_string( $encoded ) ) {
			self::atomic_write( self::get_surface_cache_path( $surface ), $encoded );
		}
		return $entry;
	}

	public static function purge_external_caches( array $revision_row ): void {
		$urls = [
			'/',
			'/guia-traslados-riviera-maya.html',
			'/llms.txt',
			'/wp-json/onroute-rates/v1/public/matrix',
			'/wp-json/onroute-rates/v1/public/fx',
		];

		if ( function_exists( 'do_action' ) ) {
			do_action( 'onroute_tr_revision_changed', $revision_row, $urls );
			foreach ( $urls as $u ) {
				do_action( 'litespeed_purge_url', $u );
			}
		}

		if ( function_exists( 'wp_cache_clear_cache' ) ) {
			@wp_cache_clear_cache();
		}
		if ( function_exists( 'w3tc_flush_all' ) ) {
			@w3tc_flush_all();
		}
		if ( function_exists( 'rocket_clean_files' ) && function_exists( 'home_url' ) ) {
			$full_urls = array_map( fn( $u ) => home_url( $u ), $urls );
			@rocket_clean_files( $full_urls );
		}
	}

	public static function get_active_meta( $wpdb = null ): ?array {
		if ( ! $wpdb ) {
			global $wpdb;
		}
		$t = OnRoute_TR_Schema::tables( $wpdb );

		$active_meta = $wpdb->get_row(
			"SELECT r.id, r.version_number, r.checksum_sha256, r.published_at, r.min_outside_tulum_cents, r.quotable_count, r.blocked_count
			 FROM {$t['state']} s
			 INNER JOIN {$t['revisions']} r ON r.id = s.active_revision_id
			 WHERE s.id = 1
			 LIMIT 1",
			ARRAY_A
		);

		return is_array( $active_meta ) ? $active_meta : null;
	}

	/**
	 * Lee y verifica el archivo de caché contra la revisión activa en BD y la huella FX actual.
	 * Si cambia la revisión en MXN o cambia el tipo de cambio USD/MXN, regenera automáticamente.
	 */
	public static function get_verified_public_payload( $wpdb = null ) {
		if ( ! $wpdb ) {
			global $wpdb;
		}
		$t           = OnRoute_TR_Schema::tables( $wpdb );
		$active_meta = self::get_active_meta( $wpdb );

		if ( ! $active_meta ) {
			return new WP_Error(
				'no_active_revision',
				'No existe una revisión publicada activa en la base de datos.',
				[ 'status' => 503 ]
			);
		}

		$fx_state              = self::current_fx_state();
		$expected_fx_fp        = (string) ( $fx_state['fingerprint'] ?? '' );
		$expected_catalog_hash = class_exists( 'OnRoute_TR_Public_Surfaces' )
			? OnRoute_TR_Public_Surfaces::get_catalog_hash()
			: '';

		$cache_file = self::get_cache_file_path();
		if ( is_readable( $cache_file ) ) {
			$raw        = @file_get_contents( $cache_file );
			$parsed     = is_string( $raw ) ? json_decode( $raw, true ) : null;
			$catalog_ok = ( $expected_catalog_hash === '' )
				|| ( (string) ( $parsed['catalog_hash'] ?? '' ) === $expected_catalog_hash && is_array( $parsed['route_catalog'] ?? null ) );
			$fx_ok      = ( (string) ( $parsed['fx_fingerprint'] ?? '' ) === $expected_fx_fp ) && is_array( $parsed['fx'] ?? null );

			if (
				is_array( $parsed ) &&
				( $parsed['status'] ?? '' ) === 'active' &&
				(int) ( $parsed['revision_id'] ?? 0 ) === (int) $active_meta['id'] &&
				(int) ( $parsed['version'] ?? 0 ) === (int) $active_meta['version_number'] &&
				(string) ( $parsed['checksum'] ?? '' ) === (string) $active_meta['checksum_sha256'] &&
				(string) ( $parsed['published_at'] ?? '' ) === (string) $active_meta['published_at'] &&
				$catalog_ok &&
				$fx_ok &&
				is_array( $parsed['matrix'] ?? null )
			) {
				return [
					'payload'     => $parsed,
					'cache_state' => 'hit_verified',
				];
			}
		}

		$full_rev = $wpdb->get_row(
			$wpdb->prepare(
				"SELECT * FROM {$t['revisions']} WHERE id = %d LIMIT 1",
				(int) $active_meta['id']
			),
			ARRAY_A
		);

		if ( ! $full_rev ) {
			return new WP_Error(
				'active_revision_missing',
				'La revisión activa referenciada no se encontró.',
				[ 'status' => 503 ]
			);
		}

		self::write_cache_for_revision( $full_rev, $fx_state );

		return [
			'payload'     => self::build_public_payload( $full_rev, $fx_state ),
			'cache_state' => 'regenerated_from_db',
		];
	}

	/**
	 * Devuelve el HTML verificado de la guía o el texto Markdown de llms.txt,
	 * validando SIEMPRE contra la revisión activa en BD y el tipo de cambio vigente.
	 */
	public static function get_verified_surface( string $surface, string $base_url, $wpdb = null ): array {
		$base_clean  = rtrim( $base_url, '/' );
		$active_meta = self::get_active_meta( $wpdb );
		$fx_state    = self::current_fx_state();
		$fx_fp       = (string) ( $fx_state['fingerprint'] ?? '' );

		if ( ! $active_meta ) {
			$body = ( $surface === 'guide' )
				? OnRoute_TR_Public_Surfaces::render_guide_html( null, $base_clean )
				: OnRoute_TR_Public_Surfaces::render_llms_txt( null, $base_clean );
			return [
				'verified'    => false,
				'cache_state' => 'unverified_no_active_revision',
				'body'        => $body,
			];
		}

		$expected_hash = OnRoute_TR_Public_Surfaces::get_catalog_hash();
		$cache_path    = self::get_surface_cache_path( $surface );

		if ( is_readable( $cache_path ) ) {
			$raw    = @file_get_contents( $cache_path );
			$parsed = is_string( $raw ) ? json_decode( $raw, true ) : null;
			if (
				is_array( $parsed ) &&
				( $parsed['surface'] ?? '' ) === $surface &&
				(int) ( $parsed['revision_id'] ?? 0 ) === (int) $active_meta['id'] &&
				(int) ( $parsed['version'] ?? 0 ) === (int) $active_meta['version_number'] &&
				(string) ( $parsed['checksum'] ?? '' ) === (string) $active_meta['checksum_sha256'] &&
				(string) ( $parsed['published_at'] ?? '' ) === (string) $active_meta['published_at'] &&
				(string) ( $parsed['catalog_hash'] ?? '' ) === $expected_hash &&
				(string) ( $parsed['fx_fingerprint'] ?? '' ) === $fx_fp &&
				(string) ( $parsed['base_url'] ?? '' ) === $base_clean &&
				is_string( $parsed['body'] ?? null ) &&
				$parsed['body'] !== ''
			) {
				return [
					'verified'       => true,
					'cache_state'    => 'hit_verified',
					'revision_id'    => (int) $parsed['revision_id'],
					'version'        => (int) $parsed['version'],
					'published_at'   => (string) $parsed['published_at'],
					'fx_fingerprint' => (string) $parsed['fx_fingerprint'],
					'fx_rate'        => $parsed['fx_rate'] ?? null,
					'fx_date_iso'    => $parsed['fx_date_iso'] ?? null,
					'fx_status'      => (string) ( $parsed['fx_status'] ?? 'unavailable' ),
					'etag'           => (string) $parsed['etag'],
					'http_date'      => (string) ( $parsed['http_date'] ?? '' ),
					'body'           => $parsed['body'],
				];
			}
		}

		$verified_payload = self::get_verified_public_payload( $wpdb );
		if ( is_wp_error( $verified_payload ) ) {
			$body = ( $surface === 'guide' )
				? OnRoute_TR_Public_Surfaces::render_guide_html( null, $base_clean )
				: OnRoute_TR_Public_Surfaces::render_llms_txt( null, $base_clean );
			return [
				'verified'    => false,
				'cache_state' => 'unverified_error',
				'body'        => $body,
			];
		}

		$entry = self::write_surface_cache( $surface, $verified_payload['payload'], $base_clean );
		return [
			'verified'       => true,
			'cache_state'    => 'regenerated_from_db',
			'revision_id'    => (int) $entry['revision_id'],
			'version'        => (int) $entry['version'],
			'published_at'   => (string) $entry['published_at'],
			'fx_fingerprint' => (string) $entry['fx_fingerprint'],
			'fx_rate'        => $entry['fx_rate'] ?? null,
			'fx_date_iso'    => $entry['fx_date_iso'] ?? null,
			'fx_status'      => (string) ( $entry['fx_status'] ?? 'unavailable' ),
			'etag'           => (string) $entry['etag'],
			'http_date'      => (string) $entry['http_date'],
			'body'           => (string) $entry['body'],
		];
	}

	public static function build_etag( array $payload ): string {
		$ver  = (int) ( $payload['version'] ?? 0 );
		$rid  = (int) ( $payload['revision_id'] ?? 0 );
		$hash = substr( (string) ( $payload['checksum'] ?? '' ), 0, 12 );
		$cat  = substr( (string) ( $payload['catalog_hash'] ?? '' ), 0, 8 );
		$fx   = substr( (string) ( $payload['fx_fingerprint'] ?? '' ), 0, 8 );
		return '"onroute-tr-v' . $ver . '-r' . $rid . '-' . $hash
			. ( $cat !== '' ? '-' . $cat : '' )
			. ( $fx !== '' ? '-fx' . $fx : '' ) . '"';
	}

	public static function build_surface_etag( string $surface, array $payload, string $base_url ): string {
		$ver  = (int) ( $payload['version'] ?? 0 );
		$rid  = (int) ( $payload['revision_id'] ?? 0 );
		$hash = substr( (string) ( $payload['checksum'] ?? '' ), 0, 12 );
		$cat  = substr( OnRoute_TR_Public_Surfaces::get_catalog_hash(), 0, 8 );
		$fx   = substr( (string) ( $payload['fx_fingerprint'] ?? '' ), 0, 8 );
		$host = substr( hash( 'sha256', rtrim( $base_url, '/' ) ), 0, 6 );
		return '"onroute-' . $surface . '-v' . $ver . '-r' . $rid . '-' . $hash . '-' . $cat . '-fx' . $fx . '-' . $host . '"';
	}
}
