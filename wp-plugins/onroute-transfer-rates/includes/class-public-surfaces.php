<?php
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Fuente única de configuración y renderizado dinámico de las superficies públicas
 * (catálogo para portada, Guía HTML en /guia-traslados-riviera-maya.html y GEO /llms.txt)
 * a partir de la revisión publicada verificada en WordPress y el tipo de cambio único (OnRoute_TR_FX).
 */
class OnRoute_TR_Public_Surfaces {
	const TEMPLATE_VERSION = '2026.12.23.2';
	const REWRITE_VERSION  = '1.2.1';
	const QUERY_VAR        = 'onroute_tr_surface';

	private static ?array $config_cache = null;
	private static ?string $hash_cache  = null;

	public static function config_path(): string {
		return ONROUTE_TR_PLUGIN_DIR . 'includes/public-routes-config.json';
	}

	public static function get_config(): array {
		if ( self::$config_cache !== null ) {
			return self::$config_cache;
		}
		$raw = @file_get_contents( self::config_path() );
		$cfg = is_string( $raw ) ? json_decode( $raw, true ) : null;
		if ( ! is_array( $cfg ) || ! isset( $cfg['routes'], $cfg['surfaces'] ) ) {
			self::$config_cache = [
				'schema_version' => 1,
				'routes'         => [],
				'surfaces'       => [],
			];
			return self::$config_cache;
		}
		self::$config_cache = $cfg;
		return self::$config_cache;
	}

	public static function get_catalog_hash(): string {
		if ( self::$hash_cache !== null ) {
			return self::$hash_cache;
		}
		$raw              = @file_get_contents( self::config_path() );
		self::$hash_cache = substr( hash( 'sha256', (string) $raw . '|' . self::TEMPLATE_VERSION ), 0, 16 );
		return self::$hash_cache;
	}

	public static function get_public_catalog(): array {
		$cfg            = self::get_config();
		$routes         = $cfg['routes'] ?? [];
		$homepage_ids   = $cfg['surfaces']['homepage_cards'] ?? [];
		$homepage_cards = [];

		foreach ( $homepage_ids as $id ) {
			if ( ! isset( $routes[ $id ] ) ) {
				continue;
			}
			$r                = $routes[ $id ];
			$homepage_cards[] = [
				'id'           => $id,
				'from'         => (string) ( $r['from_code'] ?? '' ),
				'to'           => (string) ( $r['card_to_es'] ?? '' ),
				'to_en'        => (string) ( $r['card_to_en'] ?? $r['card_to_es'] ?? '' ),
				'dur'          => (string) ( $r['dur'] ?? '' ),
				'origin'       => (string) ( $r['origin'] ?? '' ),
				'destinations' => array_values( array_map( 'strval', $r['destinations'] ?? [] ) ),
			];
		}

		return [
			'schema_version' => (int) ( $cfg['schema_version'] ?? 1 ),
			'catalog_hash'   => self::get_catalog_hash(),
			'homepage_cards' => $homepage_cards,
		];
	}

	public static function resolve_route_by_id( string $route_id, ?array $payload ): array {
		$cfg = self::get_config();
		$def = $cfg['routes'][ $route_id ] ?? null;
		if ( ! is_array( $def ) ) {
			return [
				'id'             => $route_id,
				'status'         => 'assisted',
				'reason'         => 'missing_definition',
				'min_mxn'        => null,
				'max_mxn'        => null,
				'is_range'       => false,
				'is_partial'     => false,
				'total_zones'    => 0,
				'quotable_count' => 0,
				'quotable_zones' => [],
				'blocked_zones'  => [],
				'def'            => [],
			];
		}
		return self::resolve_route_def( $route_id, $def, $payload );
	}

	public static function resolve_route_def( string $route_id, array $def, ?array $payload ): array {
		$origin = (string) ( $def['origin'] ?? '' );
		$dests  = array_values( array_map( 'strval', $def['destinations'] ?? [] ) );
		$total  = count( $dests );

		if ( ! is_array( $payload ) || ( $payload['status'] ?? '' ) !== 'active' || ! is_array( $payload['matrix'] ?? null ) ) {
			return [
				'id'             => $route_id,
				'status'         => 'assisted',
				'reason'         => 'unverified',
				'min_mxn'        => null,
				'max_mxn'        => null,
				'is_range'       => false,
				'is_partial'     => false,
				'total_zones'    => $total,
				'quotable_count' => 0,
				'quotable_zones' => [],
				'blocked_zones'  => $dests,
				'def'            => $def,
			];
		}

		$matrix      = $payload['matrix'];
		$tulum_base  = array_flip( array_map( 'strval', $payload['tulum_base_zones'] ?? [] ) );
		$min_outside = (float) ( $payload['minimum_outside_tulum_mxn'] ?? 1400 );
		$origin_out  = ! isset( $tulum_base[ $origin ] );
		$origin_row  = is_array( $matrix[ $origin ] ?? null ) ? $matrix[ $origin ] : [];
		$prices      = [];
		$quotable    = [];
		$blocked     = [];

		foreach ( $dests as $dest ) {
			$has_val = array_key_exists( $dest, $origin_row ) && is_numeric( $origin_row[ $dest ] );
			$price   = $has_val ? (float) $origin_row[ $dest ] : null;

			if ( $price === null || ! is_finite( $price ) || ( $origin_out && $price < $min_outside ) ) {
				$blocked[] = $dest;
				continue;
			}
			$prices[]   = $price;
			$quotable[] = $dest;
		}

		$q_count = count( $prices );
		if ( $q_count === 0 ) {
			return [
				'id'             => $route_id,
				'status'         => 'assisted',
				'reason'         => 'blocked',
				'min_mxn'        => null,
				'max_mxn'        => null,
				'is_range'       => false,
				'is_partial'     => false,
				'total_zones'    => $total,
				'quotable_count' => 0,
				'quotable_zones' => [],
				'blocked_zones'  => $blocked,
				'def'            => $def,
			];
		}

		$min_mxn    = min( $prices );
		$max_mxn    = max( $prices );
		$is_range   = ( $max_mxn - $min_mxn ) > 1e-9;
		$is_partial = ( $q_count < $total );

		return [
			'id'             => $route_id,
			'status'         => $is_partial ? 'partial' : 'quotable',
			'reason'         => $is_partial ? 'partial_zones' : 'ok',
			'min_mxn'        => self::clean_number( $min_mxn ),
			'max_mxn'        => self::clean_number( $max_mxn ),
			'is_range'       => $is_range,
			'is_partial'     => $is_partial,
			'total_zones'    => $total,
			'quotable_count' => $q_count,
			'quotable_zones' => $quotable,
			'blocked_zones'  => $blocked,
			'def'            => $def,
		];
	}

	private static function clean_number( float $n ) {
		$rounded = round( $n, 2 );
		if ( abs( $rounded - round( $rounded ) ) < 1e-9 ) {
			return (int) round( $rounded );
		}
		return $rounded;
	}

	public static function format_mxn_num( $amount ): string {
		$rounded = round( (float) $amount, 2 );
		$is_int  = abs( $rounded - round( $rounded ) ) < 1e-9;
		return $is_int
			? number_format( (int) round( $rounded ), 0, '.', ',' )
			: number_format( $rounded, 2, '.', ',' );
	}

	public static function format_mxn_display( array $resolved, string $sep = ' – ' ): string {
		if ( $resolved['min_mxn'] === null ) {
			return 'Cotización asistida';
		}
		if ( $resolved['is_range'] ) {
			return '$' . self::format_mxn_num( $resolved['min_mxn'] ) . $sep . '$' . self::format_mxn_num( $resolved['max_mxn'] ) . ' MXN';
		}
		return '$' . self::format_mxn_num( $resolved['min_mxn'] ) . ' MXN';
	}

	public static function extract_fx( ?array $payload ): array {
		if ( is_array( $payload ) && is_array( $payload['fx'] ?? null ) ) {
			return $payload['fx'];
		}
		if ( class_exists( 'OnRoute_TR_FX' ) ) {
			return OnRoute_TR_FX::to_public_array( OnRoute_TR_FX::get_state() );
		}
		return [
			'status'         => 'unavailable',
			'available'      => false,
			'effective_rate' => null,
			'margin_mxn'     => 1.5,
			'fetched_at_iso' => null,
			'date_ymd'       => null,
			'date_human_es'  => '',
			'date_human_en'  => '',
			'fingerprint'    => 'unavailable',
		];
	}

	public static function to_usd( $mxn, ?float $rate ): ?int {
		if ( class_exists( 'OnRoute_TR_FX' ) ) {
			return OnRoute_TR_FX::to_usd( $mxn, $rate );
		}
		if ( $rate === null || ! is_finite( $rate ) || $rate <= 0 ) {
			return null;
		}
		$val = (float) $mxn;
		if ( ! is_finite( $val ) || $val <= 0 ) {
			return null;
		}
		return (int) ceil( $val / $rate );
	}

	public static function format_usd_display( array $resolved, ?float $rate, string $prefix = '', string $sep = ' – ' ): string {
		if ( $resolved['min_mxn'] === null || $rate === null ) {
			return '';
		}
		$u1 = self::to_usd( $resolved['min_mxn'], $rate );
		if ( $u1 === null ) {
			return '';
		}
		if ( $resolved['is_range'] ) {
			$u2 = self::to_usd( $resolved['max_mxn'], $rate );
			if ( $u2 !== null && $u2 > $u1 ) {
				return $prefix . '$' . number_format( $u1, 0, '.', ',' ) . $sep . '$' . number_format( $u2, 0, '.', ',' ) . ' USD';
			}
		}
		return $prefix . '$' . number_format( $u1, 0, '.', ',' ) . ' USD';
	}

	public static function format_published_dates( ?string $published_at ): array {
		if ( ! is_string( $published_at ) || trim( $published_at ) === '' ) {
			return [
				'iso'       => '',
				'date_ymd'  => '',
				'human_es'  => 'Sin revisión verificada',
				'human_en'  => 'No verified revision',
				'http_date' => '',
				'year'      => gmdate( 'Y' ),
			];
		}

		try {
			$dt_utc = new DateTimeImmutable( $published_at, new DateTimeZone( 'UTC' ) );
		} catch ( \Throwable $e ) {
			return [
				'iso'       => $published_at,
				'date_ymd'  => substr( $published_at, 0, 10 ),
				'human_es'  => $published_at . ' UTC',
				'human_en'  => $published_at . ' UTC',
				'http_date' => '',
				'year'      => gmdate( 'Y' ),
			];
		}

		try {
			$dt_local = $dt_utc->setTimezone( new DateTimeZone( 'America/Cancun' ) );
			$tz_label = 'hora Cancún (EST)';
			$tz_en    = 'Cancun time (EST)';
		} catch ( \Throwable $e ) {
			$dt_local = $dt_utc;
			$tz_label = 'UTC';
			$tz_en    = 'UTC';
		}

		$months_es = [
			1 => 'ene', 2 => 'feb', 3 => 'mar', 4 => 'abr', 5 => 'may', 6 => 'jun',
			7 => 'jul', 8 => 'ago', 9 => 'sep', 10 => 'oct', 11 => 'nov', 12 => 'dic',
		];
		$m_es = $months_es[ (int) $dt_local->format( 'n' ) ] ?? $dt_local->format( 'm' );

		return [
			'iso'       => $dt_utc->format( 'Y-m-d\TH:i:s\Z' ),
			'date_ymd'  => $dt_utc->format( 'Y-m-d' ),
			'human_es'  => sprintf(
				'%s %s %s, %s %s (%s)',
				$dt_local->format( 'd' ),
				$m_es,
				$dt_local->format( 'Y' ),
				$dt_local->format( 'H:i' ),
				$tz_label,
				$dt_utc->format( 'Y-m-d\TH:i:s\Z' )
			),
			'human_en'  => sprintf(
				'%s %s (%s)',
				$dt_local->format( 'M d, Y H:i' ),
				$tz_en,
				$dt_utc->format( 'Y-m-d\TH:i:s\Z' )
			),
			'http_date' => $dt_utc->format( 'D, d M Y H:i:s' ) . ' GMT',
			'year'      => $dt_utc->format( 'Y' ),
		];
	}

	public static function get_base_url(): string {
		if ( function_exists( 'home_url' ) ) {
			return rtrim( (string) home_url( '/' ), '/' );
		}
		return 'https://onroutemx.com';
	}

	private static function esc_html( string $text ): string {
		return htmlspecialchars( $text, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8' );
	}

	private static function esc_attr( string $text ): string {
		return htmlspecialchars( $text, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8' );
	}

	/**
	 * Renderiza el HTML inicial completo de /guia-traslados-riviera-maya.html
	 * con la misma revisión en MXN y la misma referencia en USD (con fecha) que el cotizador y llms.txt.
	 * Si no existe un tipo de cambio válido, muestra únicamente MXN en tablas, textos y datos estructurados.
	 */
	public static function render_guide_html( ?array $payload, ?string $base_url = null ): string {
		$cfg          = self::get_config();
		$fx           = self::extract_fx( $payload );
		$fx_available = ! empty( $fx['available'] ) && isset( $fx['effective_rate'] ) && is_numeric( $fx['effective_rate'] ) && (float) $fx['effective_rate'] >= 10.0;
		$fx_rate      = $fx_available ? (float) $fx['effective_rate'] : null;
		$fx_status    = (string) ( $fx['status'] ?? ( $fx_available ? 'live' : 'unavailable' ) );
		$fx_iso       = $fx_available ? (string) ( $fx['fetched_at_iso'] ?? '' ) : '';
		$fx_es        = $fx_available ? (string) ( $fx['date_human_es'] ?? '' ) : '';
		$fx_en        = $fx_available ? (string) ( $fx['date_human_en'] ?? '' ) : '';
		$fx_rate_str  = $fx_available ? number_format( $fx_rate, 2, '.', '' ) : '';

		$base     = rtrim( $base_url ?: self::get_base_url(), '/' );
		$verified = is_array( $payload ) && ( $payload['status'] ?? '' ) === 'active';
		$version  = $verified ? (int) ( $payload['version'] ?? 0 ) : 0;
		$rev_id   = $verified ? (int) ( $payload['revision_id'] ?? 0 ) : 0;
		$pub_at   = $verified ? (string) ( $payload['published_at'] ?? '' ) : '';
		$dates    = self::format_published_dates( $pub_at );

		$guide_url  = $base . '/guia-traslados-riviera-maya.html';
		$llms_url   = $base . '/llms.txt';
		$matrix_url = $base . '/wp-json/onroute-rates/v1/public/matrix';

		$tqo_rows = [];
		foreach ( ( $cfg['surfaces']['guide_tqo'] ?? [] ) as $rid ) {
			$tqo_rows[] = self::resolve_route_by_id( $rid, $payload );
		}
		$cun_rows = [];
		foreach ( ( $cfg['surfaces']['guide_cun'] ?? [] ) as $rid ) {
			$cun_rows[] = self::resolve_route_by_id( $rid, $payload );
		}
		$en_highlights = [];
		foreach ( ( $cfg['surfaces']['guide_en_highlights'] ?? [] ) as $rid ) {
			$en_highlights[] = self::resolve_route_by_id( $rid, $payload );
		}

		$r_tqo_centro = self::resolve_route_by_id( 'tqo-tulum-centro', $payload );
		$r_tqo_zh     = self::resolve_route_by_id( 'tqo-zona-hotelera', $payload );
		$r_cun_centro = self::resolve_route_by_id( 'cun-tulum-centro', $payload );

		$faq_tqo_centro_es = self::build_faq_single_es(
			$r_tqo_centro,
			$fx_rate,
			$fx_rate_str,
			$fx_es,
			'Con OnRoute México, un traslado privado solo ida para 1 a 4 pasajeros desde el Aeropuerto Internacional de Tulum (TQO) a Tulum Centro',
			'con duración estimada de 50 a 55 minutos.'
		);
		$faq_cun_centro_es = self::build_faq_single_es(
			$r_cun_centro,
			$fx_rate,
			$fx_rate_str,
			$fx_es,
			'Un traslado privado solo ida para 1 a 4 pasajeros desde el Aeropuerto Internacional de Cancún (CUN) hasta Tulum Centro',
			'con un tiempo estimado de 1 hora y 45 minutos.'
		);
		$faq_en_answer     = self::build_faq_summary_en( $r_tqo_centro, $r_tqo_zh, $r_cun_centro, $fx_rate, $fx_rate_str, $fx_en );

		$webpage_node = [
			'@type'       => 'WebPage',
			'@id'         => $guide_url . '#webpage',
			'url'         => $guide_url,
			'name'        => 'Guía de Tarifas y Traslados Privados en Tulum y la Riviera Maya (TQO y CUN)',
			'description' => 'Tarifas fijas de traslados privados desde el Aeropuerto Internacional de Tulum (TQO) y el Aeropuerto Internacional de Cancún (CUN), políticas de servicio y tours en Quintana Roo y Yucatán.',
			'inLanguage'  => 'es-MX',
			'isPartOf'    => [ '@id' => $base . '/#website' ],
			'about'       => [ '@id' => $base . '/#organization' ],
		];
		if ( $verified && $dates['iso'] !== '' ) {
			$webpage_node['dateModified'] = $dates['iso'];
			$webpage_node['version']      = 'v' . $version;
		}

		$json_ld = [
			'@context' => 'https://schema.org',
			'@graph'   => [
				$webpage_node,
				[
					'@type'           => 'BreadcrumbList',
					'itemListElement' => [
						[ '@type' => 'ListItem', 'position' => 1, 'name' => 'Inicio', 'item' => $base . '/' ],
						[ '@type' => 'ListItem', 'position' => 2, 'name' => 'Guía de Tarifas y Traslados', 'item' => $guide_url ],
					],
				],
				[
					'@type'        => [ 'TravelAgency', 'LocalBusiness' ],
					'@id'          => $base . '/#organization',
					'name'         => 'OnRoute México',
					'url'          => $base . '/',
					'telephone'    => '+52-984-106-8542',
					'email'        => 'hola@onroutemx.com',
					'foundingDate' => '2018',
					'priceRange'   => '$$',
					'address'      => [
						'@type'           => 'PostalAddress',
						'streetAddress'   => 'Av. Satélite entre Calles Okoot y Tun-kul 63, 21',
						'addressLocality' => 'Tulum',
						'addressRegion'   => 'Quintana Roo',
						'addressCountry'  => 'MX',
					],
					'areaServed'   => [ 'Tulum', 'Cancún', 'Playa del Carmen', 'Puerto Morelos', 'Bacalar', 'Holbox', 'Valladolid', 'Mérida', 'Riviera Maya', 'Yucatán' ],
				],
				[
					'@type'      => 'FAQPage',
					'mainEntity' => [
						[
							'@type'          => 'Question',
							'name'           => '¿Cuánto cuesta un traslado privado del Aeropuerto de Tulum (TQO) a Tulum Centro?',
							'acceptedAnswer' => [
								'@type' => 'Answer',
								'text'  => $faq_tqo_centro_es,
							],
						],
						[
							'@type'          => 'Question',
							'name'           => '¿Cuánto cuesta un traslado privado del Aeropuerto de Cancún (CUN) a Tulum Centro?',
							'acceptedAnswer' => [
								'@type' => 'Answer',
								'text'  => $faq_cun_centro_es,
							],
						],
						[
							'@type'          => 'Question',
							'name'           => '¿Qué incluye un traslado privado con OnRoute México?',
							'acceptedAnswer' => [
								'@type' => 'Answer',
								'text'  => 'Incluye vehículo privado exclusivo para tu grupo, conductor local bilingüe (español e inglés), monitoreo de vuelo en tiempo real sin cargos por retraso, tarifa fija sin cargos ocultos, opción de silla para bebé bajo solicitud, parada rápida en OXXO o supermercado y cancelación gratuita hasta 24 horas antes.',
							],
						],
						[
							'@type'          => 'Question',
							'name'           => '¿Ofrecen transporte para grupos grandes o bodas en Tulum y Riviera Maya?',
							'acceptedAnswer' => [
								'@type' => 'Answer',
								'text'  => 'Sí. Para grupos de 5 a 16 pasajeros contamos con vans privadas y camionetas Sprinter. Las cotizaciones para grupos grandes y eventos se atienden directamente por WhatsApp al +52 984 106 8542.',
							],
						],
						[
							'@type'          => 'Question',
							'name'           => 'How much is a private transfer from Tulum Airport (TQO) or Cancun Airport (CUN) to Tulum?',
							'acceptedAnswer' => [
								'@type' => 'Answer',
								'text'  => $faq_en_answer,
							],
						],
					],
				],
			],
		];

		$json_ld_str = str_replace( '</', '<\/', (string) wp_json_encode( $json_ld, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT ) );

		$tqo_tbody = self::render_guide_table_rows( $tqo_rows, $fx_rate );
		$cun_tbody = self::render_guide_table_rows( $cun_rows, $fx_rate );
		$en_list   = self::render_guide_en_items( $en_highlights, $fx_rate );
		$usd_th    = $fx_available ? "\n              <th>Aprox. USD*</th>" : '';

		$revision_badge_es = $verified
			? sprintf( 'Revisión publicada: v%d · Publicado el %s', $version, $dates['human_es'] )
			: 'Tarifas en verificación · Cotización asistida por WhatsApp';

		$revision_badge_en = $verified
			? sprintf( 'Published rates revision v%d · Updated %s', $version, $dates['human_en'] )
			: 'Live rates unavailable right now · Assisted quote via WhatsApp';

		if ( $fx_available ) {
			$stale_es = ( $fx_status === 'stale_fallback' ) ? ' (último tipo de cambio válido disponible)' : '';
			$stale_en = ( $fx_status === 'stale_fallback' ) ? ' (last valid rate on record)' : '';
			$fx_note_es = sprintf(
				'*Referencia en USD calculada con tipo de cambio unificado: <strong>$%s MXN/USD</strong> · Fecha del tipo de cambio: <strong>%s</strong>%s (redondeo al dólar superior, igual que el cotizador). La tarifa oficial es en MXN. Para 5 a 16 pasajeros (Van o Sprinter) o rutas con <strong>Cotización asistida</strong>, solicita tu cotización directa por WhatsApp.',
				self::esc_html( $fx_rate_str ),
				self::esc_html( $fx_es ),
				self::esc_html( $stale_es )
			);
			$fx_note_en = sprintf(
				'USD reference calculated at <strong>$%s MXN/USD</strong> as of <strong>%s</strong>%s (rounded up to the next dollar, same as the live quoter). Official rates are in MXN.',
				self::esc_html( $fx_rate_str ),
				self::esc_html( $fx_en ),
				self::esc_html( $stale_en )
			);
			$fx_meta_es = sprintf(
				'Tipo de cambio referencial: $%s MXN/USD · Fecha TC: %s%s',
				$fx_rate_str,
				$fx_es,
				$stale_es
			);
		} else {
			$fx_note_es = 'Tarifa oficial en <strong>MXN</strong>. La referencia en USD no está disponible temporalmente, por lo que se muestran únicamente los importes oficiales en MXN. Para 5 a 16 pasajeros (Van o Sprinter) o rutas con <strong>Cotización asistida</strong>, solicita tu cotización directa por WhatsApp.';
			$fx_note_en = 'Official rates are in <strong>MXN</strong> (USD reference is temporarily unavailable; MXN-only fares are shown).';
			$fx_meta_es = 'Referencia en USD no disponible temporalmente · Tarifa oficial en MXN';
		}

		$status_banner = '';
		if ( ! $verified ) {
			$status_banner = '<div class="alert-assisted" role="status"><strong>Verificación temporalmente no disponible:</strong> No pudimos verificar la revisión publicada vigente en este momento. Todas las rutas se muestran como <strong>Cotización asistida</strong> por WhatsApp para garantizar precios actualizados.</div>';
		}

		$html_attrs = sprintf(
			'data-rates-status="%s" data-rates-version="%s" data-rates-revision-id="%s" data-rates-published-at="%s" data-fx-available="%s" data-fx-status="%s" data-fx-rate="%s" data-fx-date="%s"',
			$verified ? 'active' : 'unverified',
			$verified ? (string) $version : '',
			$verified ? (string) $rev_id : '',
			self::esc_attr( $dates['iso'] ),
			$fx_available ? 'true' : 'false',
			self::esc_attr( $fx_status ),
			self::esc_attr( $fx_rate_str ),
			self::esc_attr( $fx_iso )
		);

		$e_base       = self::esc_attr( $base );
		$e_guide_url  = self::esc_attr( $guide_url );
		$e_matrix_url = self::esc_attr( $matrix_url );
		$e_llms_url   = self::esc_attr( $llms_url );
		$e_rev_es     = self::esc_html( $revision_badge_es );
		$e_rev_en     = self::esc_html( $revision_badge_en );
		$e_fx_meta_es = self::esc_html( $fx_meta_es );
		$e_year       = self::esc_html( $dates['year'] );
		$e_ver_short  = $verified ? 'v' . $version : 'sin verificar';
		$theme_ver    = defined( 'ONROUTE_TR_VERSION' ) ? ONROUTE_TR_VERSION : '1.2.2';
		$theme_js_url = defined( 'ONROUTE_TR_PLUGIN_URL' )
			? rtrim( ONROUTE_TR_PLUGIN_URL, '/' ) . '/admin/assets/theme.js?ver=' . rawurlencode( $theme_ver )
			: '/shared/theme.v1.js';
		$e_theme_js   = self::esc_attr( $theme_js_url );

		return <<<HTML
<!doctype html>
<html lang="es" {$html_attrs}>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <script>
    (function(){try{var k='onroute-theme',s=null;try{s=localStorage.getItem(k)}catch(e){}var m=(s==='light'||s==='dark')?s:'auto';var d=new Date(),n=d.getHours()*60+d.getMinutes();var t=m==='auto'?((n>=450&&n<1140)?'light':'dark'):m;var r=document.documentElement;r.dataset.theme=t;r.dataset.themeMode=m;r.style.colorScheme=t;var meta=document.querySelector('meta[name="color-scheme"]');if(meta)meta.setAttribute('content',t);}catch(e){}})();
  </script>
  <title>Guía de Tarifas y Traslados Privados en Tulum y la Riviera Maya (TQO y CUN) · OnRoute México</title>
  <meta name="description" content="Tarifas fijas actualizadas de traslados privados desde el Aeropuerto de Tulum (TQO) y el Aeropuerto de Cancún (CUN) a Tulum, Playa del Carmen, Bacalar, Holbox, Valladolid y Mérida con OnRoute México.">
  <meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1">
  <link rel="canonical" href="{$e_guide_url}">
  <link rel="icon" href="/favicon.ico?v=2" sizes="any">
  <link rel="icon" type="image/svg+xml" href="/favicon.svg?v=2">
  <link rel="icon" type="image/png" sizes="32x32" href="/assets/favicon-32.png?v=2">
  <link rel="icon" type="image/png" sizes="192x192" href="/assets/favicon-192.png?v=2">
  <link rel="apple-touch-icon" sizes="180x180" href="/assets/apple-touch-icon.png?v=2">
  <meta property="og:type" content="article">
  <meta property="og:locale" content="es_MX">
  <meta property="og:locale:alternate" content="en_US">
  <meta property="og:site_name" content="OnRoute México">
  <meta property="og:title" content="Guía de Tarifas y Traslados Privados en Tulum y la Riviera Maya (TQO y CUN)">
  <meta property="og:description" content="Consulta precios oficiales por zona en MXN, tiempos de trayecto, políticas de vuelo monitoreado y tours privados con OnRoute México.">
  <meta property="og:url" content="{$e_guide_url}">
  <meta property="og:image" content="{$e_base}/uploads/Imagenes%20para%20sitio/tour-bicicleta-tulum-riviera-maya-zona-hotelera.jpg">
  <meta name="twitter:card" content="summary_large_image">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Archivo:wght@600;700;800&family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet">
  <script type="application/ld+json">
{$json_ld_str}
  </script>
  <style>
    :root {
      color-scheme: light dark;
      --bg: #f4f5f2;
      --surface: #ffffff;
      --surface-elevated: #ffffff;
      --surface-subtle: #f8faf8;
      --surface-hover: #f4faf6;
      --topbar-bg: #0a1f12;
      --nav-bg: rgba(255, 255, 255, 0.96);
      --dark: #0a1f12;
      --ink: #0a0a0a;
      --ink-body: rgba(10, 10, 10, 0.80);
      --muted: rgba(10, 10, 10, 0.65);
      --border: rgba(10, 10, 10, 0.08);
      --border-strong: rgba(10, 10, 10, 0.16);
      --accent: #1FA84A;
      --accent-dark: #0F6B2E;
      --accent-soft: rgba(31, 168, 74, 0.10);
      --accent-soft-bg: #f0f7f2;
      --accent-soft-border: rgba(31, 168, 74, 0.24);
      --partial-note: #7a5200;
      --alert-bg: #fff8e6;
      --alert-border: #f0d58c;
      --alert-text: #6b4e00;
      --focus: #0F6B2E;
      --shadow-popover: 0 18px 44px rgba(10, 31, 18, 0.15), 0 2px 8px rgba(0, 0, 0, 0.05);
      --footer-bg: #0a0a0a;
      --footer-text: rgba(255, 255, 255, 0.72);
    }
    @media (prefers-color-scheme: dark) {
      :root:not([data-theme]) {
        --bg: #0b120e;
        --surface: #121c16;
        --surface-elevated: #18261e;
        --surface-subtle: #16221b;
        --surface-hover: #1d2e24;
        --topbar-bg: #06110a;
        --nav-bg: rgba(14, 23, 18, 0.95);
        --dark: #0e2317;
        --ink: #edf3ee;
        --ink-body: #d5e2d9;
        --muted: #9eb3a5;
        --border: rgba(226, 240, 231, 0.13);
        --border-strong: rgba(226, 240, 231, 0.24);
        --accent: #178a3d;
        --accent-dark: #5ee087;
        --accent-soft: rgba(74, 222, 128, 0.14);
        --accent-soft-bg: #12261a;
        --accent-soft-border: rgba(74, 222, 128, 0.30);
        --partial-note: #fbbf24;
        --alert-bg: #2e230c;
        --alert-border: #ca8a04;
        --alert-text: #fde68a;
        --focus: #6ee799;
        --shadow-popover: 0 20px 48px rgba(0, 0, 0, 0.68), 0 0 0 1px rgba(226, 240, 231, 0.14);
        --footer-bg: #060b08;
        --footer-text: rgba(237, 243, 238, 0.72);
      }
    }
    :root[data-theme="light"] {
      color-scheme: light;
    }
    :root[data-theme="dark"] {
      color-scheme: dark;
      --bg: #0b120e;
      --surface: #121c16;
      --surface-elevated: #18261e;
      --surface-subtle: #16221b;
      --surface-hover: #1d2e24;
      --topbar-bg: #06110a;
      --nav-bg: rgba(14, 23, 18, 0.95);
      --dark: #0e2317;
      --ink: #edf3ee;
      --ink-body: #d5e2d9;
      --muted: #9eb3a5;
      --border: rgba(226, 240, 231, 0.13);
      --border-strong: rgba(226, 240, 231, 0.24);
      --accent: #178a3d;
      --accent-dark: #5ee087;
      --accent-soft: rgba(74, 222, 128, 0.14);
      --accent-soft-bg: #12261a;
      --accent-soft-border: rgba(74, 222, 128, 0.30);
      --partial-note: #fbbf24;
      --alert-bg: #2e230c;
      --alert-border: #ca8a04;
      --alert-text: #fde68a;
      --focus: #6ee799;
      --shadow-popover: 0 20px 48px rgba(0, 0, 0, 0.68), 0 0 0 1px rgba(226, 240, 231, 0.14);
      --footer-bg: #060b08;
      --footer-text: rgba(237, 243, 238, 0.72);
    }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      background: var(--bg);
      color: var(--ink);
      font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif;
      line-height: 1.6;
    }
    a { color: var(--accent-dark); text-decoration: none; }
    a:hover { text-decoration: underline; }
    a:focus-visible, button:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .topbar {
      background: var(--topbar-bg);
      color: #fff;
      font-size: 12px;
      padding: 8px 32px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 10px 16px;
    }
    .topbar a { color: #fff; }
    .topbar-right {
      display: flex;
      align-items: center;
      gap: 14px;
      flex-wrap: wrap;
      margin-left: auto;
    }
    .topbar-note { opacity: 0.88; }
    .onr-theme-switcher { position: relative; display: inline-flex; align-items: center; z-index: 40; }
    .onr-theme-trigger {
      display: inline-flex; align-items: center; gap: 5px; min-height: 26px;
      padding: 3px 9px; border-radius: 999px;
      border: 1px solid rgba(255, 255, 255, 0.24);
      background: rgba(255, 255, 255, 0.08);
      color: #fff; font: 600 11px/1.2 'Inter', sans-serif; cursor: pointer; white-space: nowrap;
      transition: background-color 0.15s ease, border-color 0.15s ease;
    }
    .onr-theme-trigger:hover { background: rgba(255, 255, 255, 0.16); border-color: rgba(255, 255, 255, 0.38); }
    .onr-theme-trigger:focus-visible { outline: 2px solid #7dd87e; outline-offset: 2px; }
    .onr-theme-trigger-icon, .onr-theme-trigger-caret { display: inline-flex; align-items: center; }
    .onr-theme-switcher.is-open .onr-theme-trigger-caret { transform: rotate(180deg); }
    .onr-theme-menu {
      position: absolute; top: calc(100% + 6px); right: 0;
      min-width: 224px; max-width: min(260px, calc(100vw - 24px));
      padding: 6px; border-radius: 12px;
      background: var(--surface-elevated); border: 1px solid var(--border-strong);
      box-shadow: var(--shadow-popover); color: var(--ink); z-index: 1200;
      display: flex; flex-direction: column; gap: 2px;
    }
    .onr-theme-menu[hidden] { display: none !important; }
    .onr-theme-option {
      width: 100%; display: flex; align-items: center; gap: 10px; padding: 8px 10px;
      border: 1px solid transparent; border-radius: 9px; background: transparent; color: var(--ink);
      font-family: 'Inter', sans-serif; text-align: left; cursor: pointer;
    }
    .onr-theme-option:hover, .onr-theme-option:focus-visible { background: var(--surface-hover); }
    .onr-theme-option.is-active { background: var(--accent-soft-bg); border-color: var(--accent-soft-border); }
    .onr-theme-opt-icon {
      width: 26px; height: 26px; border-radius: 8px;
      background: var(--accent-soft); color: var(--accent-dark);
      display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0;
    }
    .onr-theme-opt-copy { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
    .onr-theme-opt-title { font-size: 12.5px; font-weight: 700; color: var(--ink); line-height: 1.25; }
    .onr-theme-opt-desc { font-size: 10.5px; font-weight: 500; color: var(--muted); line-height: 1.3; }
    .onr-theme-opt-check { width: 16px; height: 16px; display: inline-flex; align-items: center; justify-content: center; color: var(--accent-dark); flex-shrink: 0; }
    .navbar {
      background: var(--nav-bg);
      backdrop-filter: blur(14px);
      border-bottom: 1px solid var(--border);
      padding: 14px 32px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 16px;
      position: sticky;
      top: 0;
      z-index: 20;
    }
    .navbar img { height: 38px; display: block; }
    .onr-logo-adaptive { display: inline-flex; align-items: center; }
    .onr-logo-adaptive .onr-logo-dark { display: none; }
    :root[data-theme="dark"] .onr-logo-adaptive .onr-logo-light { display: none; }
    :root[data-theme="dark"] .onr-logo-adaptive .onr-logo-dark { display: block; }
    @media (prefers-color-scheme: dark) {
      :root:not([data-theme]) .onr-logo-adaptive .onr-logo-light { display: none; }
      :root:not([data-theme]) .onr-logo-adaptive .onr-logo-dark { display: block; }
    }
    .nav-links { display: flex; gap: 20px; align-items: center; flex-wrap: wrap; font-size: 14px; font-weight: 500; }
    .nav-links a { color: var(--ink-body); }
    .btn {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 10px 18px;
      border-radius: 10px;
      font-weight: 700;
      font-size: 13px;
      text-decoration: none !important;
      transition: opacity 0.15s;
    }
    .btn:hover { opacity: 0.92; }
    .btn-primary { background: var(--accent); color: #fff; }
    .btn-dark { background: var(--dark); color: #fff; }
    .btn-wa { background: #25D366; color: #fff; }
    .container {
      max-width: 1120px;
      margin: 0 auto;
      padding: 36px 24px 72px;
    }
    .breadcrumb {
      font-size: 12px;
      color: var(--muted);
      margin-bottom: 16px;
    }
    .hero-card {
      background: var(--dark);
      color: #fff;
      border-radius: 20px;
      border: 1px solid var(--border);
      padding: 40px;
      margin-bottom: 28px;
    }
    .kicker {
      display: inline-block;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 1.4px;
      text-transform: uppercase;
      color: #7dd87e;
      margin-bottom: 10px;
    }
    .revision-meta {
      margin-top: 18px;
      padding-top: 14px;
      border-top: 1px solid rgba(255, 255, 255, 0.14);
      font-size: 12.5px;
      color: rgba(255, 255, 255, 0.86);
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .revision-meta a { color: #7dd87e; font-weight: 600; }
    .alert-assisted {
      background: var(--alert-bg);
      border: 1px solid var(--alert-border);
      color: var(--alert-text);
      border-radius: 14px;
      padding: 16px 20px;
      margin-bottom: 24px;
      font-size: 14px;
    }
    h1, h2, h3 {
      font-family: 'Archivo', sans-serif;
      letter-spacing: -0.025em;
      margin-top: 0;
    }
    h1 { font-size: clamp(2rem, 3.6vw, 3rem); line-height: 1.08; margin-bottom: 16px; }
    h2 { font-size: clamp(1.35rem, 2.2vw, 1.75rem); line-height: 1.2; margin-bottom: 12px; color: var(--ink); }
    h3 { font-size: 1.05rem; margin-bottom: 6px; color: var(--ink); }
    .hero-card p { color: rgba(255, 255, 255, 0.88); max-width: 760px; font-size: 16px; margin: 0 0 22px; }
    .cta-row { display: flex; gap: 12px; flex-wrap: wrap; }
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 16px;
      padding: 28px;
      margin-bottom: 24px;
    }
    .facts-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
      gap: 14px;
      margin-top: 18px;
    }
    .fact {
      background: var(--bg);
      border-radius: 12px;
      padding: 16px;
      border: 1px solid var(--border);
    }
    .fact strong { display: block; font-size: 14px; margin-bottom: 4px; color: var(--ink); }
    .fact span { font-size: 13px; color: var(--muted); }
    .table-wrap {
      overflow-x: auto;
      margin-top: 16px;
      border: 1px solid var(--border);
      border-radius: 12px;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 14px;
      background: var(--surface);
      color: var(--ink);
    }
    th, td {
      padding: 12px 16px;
      text-align: left;
      border-bottom: 1px solid var(--border);
      vertical-align: top;
    }
    th {
      background: var(--surface-subtle);
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: var(--muted);
      font-weight: 700;
    }
    tr:last-child td { border-bottom: none; }
    .price { font-family: 'Archivo', sans-serif; font-weight: 800; color: var(--ink); white-space: nowrap; }
    .price-assisted { color: var(--accent-dark); font-weight: 700; }
    .partial-note {
      display: block;
      margin-top: 4px;
      font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif;
      font-size: 11.5px;
      font-weight: 500;
      color: var(--partial-note);
      white-space: normal;
      line-height: 1.35;
    }
    .note { font-size: 13px; color: var(--muted); margin-top: 12px; }
    .faq-list { display: grid; gap: 14px; margin-top: 16px; }
    .faq-item {
      background: var(--bg);
      border-radius: 12px;
      padding: 18px 20px;
      border: 1px solid var(--border);
    }
    .faq-item p { margin: 0; font-size: 14px; color: var(--ink-body); }
    .en-box {
      background: var(--accent-soft-bg);
      border: 1px solid var(--accent-soft-border);
      border-radius: 14px;
      padding: 22px 24px;
    }
    footer {
      background: var(--footer-bg);
      color: var(--footer-text);
      padding: 32px 24px;
      font-size: 13px;
      border-top: 1px solid rgba(255, 255, 255, 0.08);
    }
    .footer-inner {
      max-width: 1120px;
      margin: 0 auto;
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 16px;
    }
    footer a { color: #7dd87e; }
    @media (max-width: 700px) {
      .topbar, .navbar { padding: 12px 16px; }
      .topbar-note { display: none; }
      .hero-card, .card { padding: 22px 18px; }
    }
  </style>
  <script src="{$e_theme_js}" defer></script>
</head>
<body>
  <div class="topbar">
    <div>WhatsApp 24/7: <a href="https://wa.me/529841068542">+52 (984) 106 8542</a> · Email: <a href="mailto:hola@onroutemx.com">hola@onroutemx.com</a></div>
    <div class="topbar-right">
      <span class="topbar-note">Cancelación gratis hasta 24h antes · Conductores bilingües ES/EN</span>
      <div id="onroute-guide-theme-control" class="topbar-theme"></div>
    </div>
  </div>

  <header class="navbar">
    <a href="/" class="onr-logo-adaptive" aria-label="OnRoute México Inicio">
      <img class="onr-logo-light" src="/uploads/Marca%20OnRoute/marca_onroute_a_color.png" alt="OnRoute México">
      <img class="onr-logo-dark" src="/uploads/Marca%20OnRoute/marca_onroute_en_blanco.png" alt="OnRoute México">
    </a>
    <nav class="nav-links" aria-label="Navegación principal">
      <a href="/">Inicio</a>
      <a href="/tours">Tours y Actividades</a>
      <a href="/about">Nosotros</a>
      <a href="/blog">Blog</a>
      <a href="/contact">Contacto</a>
      <a href="/" class="btn btn-primary">Cotizar traslado</a>
    </nav>
  </header>

  <main class="container">
    <nav class="breadcrumb" aria-label="Ruta de navegación">
      <a href="/">Inicio</a> / Guía de Tarifas y Traslados Privados (TQO y CUN)
    </nav>

    <section class="hero-card">
      <span class="kicker">Guía oficial de tarifas y servicios · Revisión {$e_ver_short}</span>
      <h1>Traslados Privados y Tarifas Fijas en Tulum y la Riviera Maya</h1>
      <p><strong>OnRoute México</strong> es una empresa familiar local con sede en Tulum operando desde 2018. Ofrecemos traslados privados puerta a puerta desde el <strong>Aeropuerto Internacional de Tulum (TQO)</strong> y el <strong>Aeropuerto Internacional de Cancún (CUN)</strong>, taxi turístico por horas y tours privados en Quintana Roo y Yucatán.</p>
      <div class="cta-row">
        <a href="/" class="btn btn-primary">Abrir cotizador interactivo</a>
        <a href="https://wa.me/529841068542?text=Hola%20OnRoute%2C%20quisiera%20cotizar%20un%20traslado%20privado." target="_blank" rel="noopener noreferrer" class="btn btn-wa">Cotizar directo por WhatsApp</a>
      </div>
      <div class="revision-meta" data-guide-revision-meta="true">
        <div>{$e_rev_es}</div>
        <div data-guide-fx-meta="true">{$e_fx_meta_es}</div>
        <div>Fuente oficial: <a href="{$e_matrix_url}">Matriz pública verificada (JSON)</a> · <a href="{$e_llms_url}">Resumen GEO (llms.txt)</a></div>
      </div>
    </section>

    {$status_banner}

    <section class="card" aria-labelledby="resumen-onroute">
      <h2 id="resumen-onroute">¿Qué incluye un traslado privado con OnRoute México?</h2>
      <p>Todos los servicios son <strong>100% privados (nunca compartidos)</strong> con tarifa fija confirmada antes del viaje. Operamos sedanes privados para 1 a 4 pasajeros y camionetas Van o Sprinter para grupos, familias y bodas de hasta 16 personas.</p>
      <div class="facts-grid">
        <div class="fact">
          <strong>Vuelo monitoreado en tiempo real</strong>
          <span>Si tu vuelo en TQO o CUN se retrasa, tu conductor ajusta la espera sin cargos extra.</span>
        </div>
        <div class="fact">
          <strong>Tarifa fija transparente</strong>
          <span>El precio cotizado es por vehículo completo, sin cargos ocultos ni sorpresas al llegar.</span>
        </div>
        <div class="fact">
          <strong>Cancelación gratuita 24h</strong>
          <span>Puedes cancelar sin penalización hasta 24 horas antes de la hora programada.</span>
        </div>
        <div class="fact">
          <strong>Atención humana 24/7</strong>
          <span>Conductores locales bilingües (español/inglés) y atención por WhatsApp.</span>
        </div>
      </div>
    </section>

    <section class="card" aria-labelledby="tarifas-tqo">
      <h2 id="tarifas-tqo">Tarifas fijas desde el Aeropuerto Internacional de Tulum (TQO)</h2>
      <p>Precios efectivos publicados de nuestra matriz oficial ({$e_rev_es}) para <strong>traslado privado solo ida (1 a 4 pasajeros)</strong> desde el Aeropuerto Internacional Felipe Carrillo Puerto de Tulum (TQO). El viaje redondo equivale al doble de la tarifa solo ida.</p>
      <div class="table-wrap">
        <table data-rates-table="tqo">
          <thead>
            <tr>
              <th>Ruta desde Aeropuerto de Tulum (TQO)</th>
              <th>Tiempo aprox.</th>
              <th>Tarifa MXN (1–4 pax)</th>{$usd_th}
            </tr>
          </thead>
          <tbody>
{$tqo_tbody}
          </tbody>
        </table>
      </div>
      <p class="note" data-guide-fx-note="true">{$fx_note_es}</p>
    </section>

    <section class="card" aria-labelledby="tarifas-cun">
      <h2 id="tarifas-cun">Tarifas fijas desde el Aeropuerto Internacional de Cancún (CUN) hacia Tulum y Yucatán</h2>
      <p>Operamos con <strong>base en Tulum</strong>, por lo que nuestros traslados privados desde el Aeropuerto Internacional de Cancún (CUN) están enfocados en rutas con destino hacia la zona de <strong>Tulum, sur de la Riviera Maya y Yucatán</strong>. Precios efectivos publicados para <strong>traslado privado solo ida (1 a 4 pasajeros)</strong> desde cualquier terminal de CUN.</p>
      <div class="table-wrap">
        <table data-rates-table="cun">
          <thead>
            <tr>
              <th>Ruta desde Aeropuerto de Cancún (CUN)</th>
              <th>Tiempo aprox.</th>
              <th>Tarifa MXN (1–4 pax)</th>{$usd_th}
            </tr>
          </thead>
          <tbody>
{$cun_tbody}
          </tbody>
        </table>
      </div>
    </section>

    <section class="card" aria-labelledby="tours-servicios">
      <h2 id="tours-servicios">Tours privados y taxi turístico en la Riviera Maya</h2>
      <p>Además de traslados de aeropuerto, OnRoute México ofrece <strong>taxi turístico por horas o día completo</strong> y <strong>tours personalizados</strong> con transporte privado, tickets y recomendaciones locales:</p>
      <ul>
        <li><strong>Tour Zona Arqueológica de Tulum, Cobá, Aldea Maya y Cenote:</strong> recorrido cultural y natural guiado por especialistas locales.</li>
        <li><strong>Cenotes Sagrados de Yucatán:</strong> ruta privada por cenotes tradicionales fuera de las multitudes.</li>
        <li><strong>Tour Cenotes &amp; Cultura Maya Viva:</strong> experiencia inmersiva en comunidades mayas y cenotes de la región.</li>
        <li><strong>Daypass Spa en Hotel de Lujo en Tulum:</strong> transporte redondo y acceso de día para descanso frente al Caribe.</li>
        <li><strong>Experiencias a la medida:</strong> Chichén Itzá + Cenote Ik Kil, Laguna de Bacalar, Isla Holbox, Ruta de los Cenotes y traslados a bodas o grupos.</li>
      </ul>
      <p><a href="/tours">Explorar todos los Tours y Actividades →</a></p>
    </section>

    <section class="card" aria-labelledby="faq">
      <h2 id="faq">Preguntas frecuentes sobre traslados en Tulum y Riviera Maya</h2>
      <div class="faq-list">
        <article class="faq-item">
          <h3>¿Cómo encuentro a mi conductor en el Aeropuerto de Tulum (TQO) o Cancún (CUN)?</h3>
          <p>Al confirmar tu reserva te enviamos por WhatsApp el nombre de tu conductor, el vehículo asignado y el punto exacto de encuentro en la salida de tu terminal. Además monitoreamos tu número de vuelo en tiempo real.</p>
        </article>
        <article class="faq-item">
          <h3>¿Qué pasa si mi vuelo se retrasa o migración tarda más de lo normal?</h3>
          <p>Seguimos el estatus oficial de tu vuelo en tiempo real y mantenemos comunicación directa por WhatsApp para esperarte sin cargos adicionales por retraso aéreo.</p>
        </article>
        <article class="faq-item">
          <h3>¿Se puede solicitar silla para bebé o hacer una parada rápida en OXXO/supermercado?</h3>
          <p>Sí. Ofrecemos silla para bebé bajo solicitud previa y podemos realizar una parada rápida en OXXO o supermercado en camino a tu hotel o Airbnb.</p>
        </article>
        <article class="faq-item">
          <h3>¿Qué métodos de pago aceptan?</h3>
          <p>Aceptamos tarjetas de crédito y débito (Visa, Mastercard y American Express mediante Clip), PayPal, transferencia y opciones de pago acordadas al reservar.</p>
        </article>
        <article class="faq-item">
          <h3>¿Cuál es la política de cancelación?</h3>
          <p>Puedes cancelar tu traslado o tour de forma gratuita hasta 24 horas antes del horario programado del servicio.</p>
        </article>
      </div>
    </section>

    <section class="card en-box" lang="en" aria-labelledby="english-summary">
      <h2 id="english-summary">English Summary · OnRoute México Private Transfers &amp; Tours</h2>
      <p><strong>OnRoute México</strong> is a local family-owned transportation and tour company <strong>based in Tulum, Quintana Roo</strong> (operating since 2018). From our Tulum base, we provide door-to-door private transfers from <strong>Tulum International Airport (TQO)</strong> across the entire Riviera Maya &amp; Yucatán, as well as private transfers from <strong>Cancun International Airport (CUN)</strong> to Tulum Downtown, Aldea Zama, La Veleta, Tulum Hotel Zone, TQO, Bacalar, Valladolid, and Mérida.</p>
      <p class="note" style="margin-top:0;margin-bottom:12px;">{$e_rev_en}. {$fx_note_en}</p>
      <ul data-guide-en-rates="true">
{$en_list}
        <li><strong>Groups (5–16 passengers):</strong> Private Vans &amp; Sprinters available via WhatsApp.</li>
        <li><strong>Included:</strong> Real-time flight monitoring, bilingual local drivers (EN/ES), fixed upfront rates, free cancellation up to 24 hours prior, and 24/7 direct human WhatsApp support at <strong>+52 984 106 8542</strong>.</li>
      </ul>
    </section>

    <section class="card" aria-labelledby="contacto-oficial">
      <h2 id="contacto-oficial">Datos oficiales de contacto · OnRoute México</h2>
      <ul>
        <li><strong>Sitio web y cotizador en vivo:</strong> <a href="{$e_base}/">{$e_base}/</a></li>
        <li><strong>Fuente oficial de tarifas (JSON):</strong> <a href="{$e_matrix_url}">{$e_matrix_url}</a></li>
        <li><strong>WhatsApp 24/7 (cotizaciones y reservas):</strong> <a href="https://wa.me/529841068542">+52 984 106 8542</a></li>
        <li><strong>Teléfono (exclusivo llamadas):</strong> <a href="tel:+529841156844">+52 (984) 115 6844</a></li>
        <li><strong>Correo electrónico:</strong> <a href="mailto:hola@onroutemx.com">hola@onroutemx.com</a></li>
        <li><strong>Oficina en Tulum:</strong> Av. Satélite entre Calles Okoot y Tun-kul 63, 21, Tulum, Quintana Roo, México.</li>
        <li><strong>Redes oficiales:</strong> <a href="https://www.instagram.com/onroute.tulum" target="_blank" rel="noopener noreferrer">Instagram @onroute.tulum</a> · <a href="https://www.facebook.com/share/16oa6iX9CD/" target="_blank" rel="noopener noreferrer">Facebook OnRoute México</a></li>
      </ul>
    </section>
  </main>

  <footer>
    <div class="footer-inner">
      <div>© {$e_year} OnRoute México · Travel &amp; Experiences · Tulum, Quintana Roo.</div>
      <div>
        <a href="/">Inicio</a> ·
        <a href="/tours">Tours</a> ·
        <a href="/blog">Blog</a> ·
        <a href="/about">Nosotros</a> ·
        <a href="/contact">Contacto</a> ·
        <a href="/llms.txt">llms.txt</a>
      </div>
    </div>
  </footer>
  <script>
    (function () {
      function mount() {
        var slot = document.getElementById('onroute-guide-theme-control');
        if (slot && window.OnRouteTheme && typeof window.OnRouteTheme.mountControl === 'function') {
          window.OnRouteTheme.mountControl(slot, { lang: 'es', surface: 'topbar' });
        }
      }
      if (document.readyState === 'loading') {
        window.addEventListener('DOMContentLoaded', mount);
      } else {
        mount();
      }
    })();
  </script>
</body>
</html>
HTML;
	}

	private static function render_guide_table_rows( array $rows, ?float $fx_rate ): string {
		$out     = [];
		$has_usd = ( $fx_rate !== null );

		foreach ( $rows as $r ) {
			$def   = $r['def'];
			$label = self::esc_html( (string) ( $def['guide_label'] ?? $r['id'] ) );
			$dur   = self::esc_html( (string) ( $def['dur'] ?? '' ) );
			$rid   = self::esc_attr( (string) $r['id'] );
			$st    = self::esc_attr( (string) $r['status'] );

			if ( $r['min_mxn'] === null ) {
				$mxn_cell = '<td class="price price-assisted">Cotización asistida</td>';
				$usd_cell = $has_usd ? '<td>Consultar por WhatsApp</td>' : '';
			} else {
				$mxn_text = self::esc_html( self::format_mxn_display( $r ) );
				$usd_text = $has_usd ? self::esc_html( self::format_usd_display( $r, $fx_rate, '', ' – ' ) ) : '';

				if ( $r['is_partial'] ) {
					$avail_list   = self::esc_html( implode( ', ', $r['quotable_zones'] ) );
					$partial_note = sprintf(
						'<small class="partial-note">Aplica a zonas disponibles (%d de %d: %s; el resto requiere cotización asistida).</small>',
						(int) $r['quotable_count'],
						(int) $r['total_zones'],
						$avail_list
					);
					$mxn_cell = '<td class="price">' . $mxn_text . $partial_note . '</td>';
					$usd_cell = $has_usd ? '<td><span>' . $usd_text . '</span><small class="partial-note">Solo zonas disponibles</small></td>' : '';
				} else {
					$mxn_cell = '<td class="price">' . $mxn_text . '</td>';
					$usd_cell = $has_usd ? '<td><span>' . $usd_text . '</span></td>' : '';
				}
			}

			$out[] = sprintf(
				'            <tr data-route-id="%s" data-route-status="%s"><td>%s</td><td>%s</td>%s%s</tr>',
				$rid,
				$st,
				$label,
				$dur,
				$mxn_cell,
				$usd_cell
			);
		}
		return implode( "\n", $out );
	}

	private static function render_guide_en_items( array $rows, ?float $fx_rate ): string {
		$out     = [];
		$has_usd = ( $fx_rate !== null );

		foreach ( $rows as $r ) {
			$def   = $r['def'];
			$label = self::esc_html( (string) ( $def['en_label'] ?? $def['guide_label'] ?? $r['id'] ) );
			$dur   = self::esc_html( (string) ( $def['en_dur'] ?? $def['dur'] ?? '' ) );
			$rid   = self::esc_attr( (string) $r['id'] );
			$st    = self::esc_attr( (string) $r['status'] );

			if ( $r['min_mxn'] === null ) {
				$out[] = sprintf(
					'        <li data-route-id="%s" data-route-status="%s"><strong>%s:</strong> Assisted quote (confirm via WhatsApp)%s</li>',
					$rid,
					$st,
					$label,
					$dur !== '' ? ' · ' . $dur : ''
				);
			} else {
				$mxn_text = self::esc_html( self::format_mxn_display( $r, '–' ) );
				$usd_part = '';
				if ( $has_usd ) {
					$usd_text = self::esc_html( self::format_usd_display( $r, $fx_rate, '~', '–' ) );
					$usd_part = ' (' . $usd_text . ')';
				}
				$partial = $r['is_partial']
					? sprintf( ' — applies to available zones (%d of %d; other zones via assisted quote)', (int) $r['quotable_count'], (int) $r['total_zones'] )
					: '';
				$out[] = sprintf(
					'        <li data-route-id="%s" data-route-status="%s"><strong>%s:</strong> %s%s%s%s</li>',
					$rid,
					$st,
					$label,
					$mxn_text,
					$usd_part,
					self::esc_html( $partial ),
					$dur !== '' ? ' · ' . $dur : ''
				);
			}
		}
		return implode( "\n", $out );
	}

	private static function build_faq_single_es( array $resolved, ?float $fx_rate, string $fx_rate_str, string $fx_date_es, string $prefix, string $suffix ): string {
		if ( $resolved['min_mxn'] === null ) {
			return sprintf(
				'%s requiere cotización asistida directa por WhatsApp al +52 984 106 8542, %s',
				$prefix,
				$suffix
			);
		}
		$mxn = self::format_mxn_display( $resolved );
		if ( $fx_rate !== null ) {
			$usd = self::format_usd_display( $resolved, $fx_rate, '', ' – ' );
			return sprintf(
				'%s cuesta %s (aproximadamente %s al tipo de cambio $%s MXN/USD del %s), %s',
				$prefix,
				$mxn,
				$usd,
				$fx_rate_str,
				$fx_date_es,
				$suffix
			);
		}
		return sprintf(
			'%s cuesta %s (tarifa oficial en MXN), %s',
			$prefix,
			$mxn,
			$suffix
		);
	}

	private static function build_faq_summary_en( array $tqo_centro, array $tqo_zh, array $cun_centro, ?float $fx_rate, string $fx_rate_str, string $fx_date_en ): string {
		$fmt = function ( array $r, string $desc ) use ( $fx_rate ): string {
			if ( $r['min_mxn'] === null ) {
				return 'assisted quote via WhatsApp ' . $desc;
			}
			$mxn   = self::format_mxn_display( $r, '–' );
			$usd   = ( $fx_rate !== null ) ? ' (' . self::format_usd_display( $r, $fx_rate, '~', '–' ) . ')' : '';
			$extra = $r['is_partial']
				? sprintf( ' (available zones: %d of %d)', (int) $r['quotable_count'], (int) $r['total_zones'] )
				: '';
			return sprintf( '%s%s%s %s', $mxn, $usd, $extra, $desc );
		};

		$base = 'With OnRoute México, published one-way private transfer rates for 1 to 4 passengers are: '
			. $fmt( $tqo_centro, 'from Tulum Airport (TQO) to Downtown Tulum' ) . '; '
			. $fmt( $tqo_zh, 'from TQO to Tulum Hotel Zone' ) . '; and '
			. $fmt( $cun_centro, 'from Cancun Airport (CUN) to Downtown Tulum' ) . '.';

		if ( $fx_rate !== null ) {
			return $base . sprintf( ' USD reference uses $%s MXN/USD as of %s (official fares are in MXN).', $fx_rate_str, $fx_date_en );
		}
		return $base . ' Official fares are in MXN.';
	}

	/**
	 * Renderiza el archivo Markdown /llms.txt sincronizado con la revisión publicada activa
	 * y el tipo de cambio único (o solo MXN si no existe cotización válida).
	 */
	public static function render_llms_txt( ?array $payload, ?string $base_url = null ): string {
		$cfg          = self::get_config();
		$fx           = self::extract_fx( $payload );
		$fx_available = ! empty( $fx['available'] ) && isset( $fx['effective_rate'] ) && is_numeric( $fx['effective_rate'] ) && (float) $fx['effective_rate'] >= 10.0;
		$fx_rate      = $fx_available ? (float) $fx['effective_rate'] : null;
		$fx_status    = (string) ( $fx['status'] ?? ( $fx_available ? 'live' : 'unavailable' ) );
		$fx_rate_str  = $fx_available ? number_format( $fx_rate, 2, '.', '' ) : '';
		$fx_es        = $fx_available ? (string) ( $fx['date_human_es'] ?? '' ) : '';

		$base     = rtrim( $base_url ?: self::get_base_url(), '/' );
		$verified = is_array( $payload ) && ( $payload['status'] ?? '' ) === 'active';
		$version  = $verified ? (int) ( $payload['version'] ?? 0 ) : 0;
		$pub_at   = $verified ? (string) ( $payload['published_at'] ?? '' ) : '';
		$dates    = self::format_published_dates( $pub_at );

		$guide_url  = $base . '/guia-traslados-riviera-maya.html';
		$matrix_url = $base . '/wp-json/onroute-rates/v1/public/matrix';

		$tqo_lines = [];
		foreach ( ( $cfg['surfaces']['llms_tqo'] ?? [] ) as $rid ) {
			$tqo_lines[] = self::format_llms_route_line( self::resolve_route_by_id( $rid, $payload ), $fx_rate );
		}

		$cun_lines = [];
		foreach ( ( $cfg['surfaces']['llms_cun'] ?? [] ) as $rid ) {
			$cun_lines[] = self::format_llms_route_line( self::resolve_route_by_id( $rid, $payload ), $fx_rate );
		}

		$rev_line  = $verified ? 'v' . $version : 'Sin revisión verificada (cotización asistida)';
		$date_line = $verified ? $dates['human_es'] : 'No disponible en este momento';

		if ( $fx_available ) {
			$stale_suffix = ( $fx_status === 'stale_fallback' ) ? ' (último tipo de cambio válido disponible)' : '';
			$fx_meta_line = '- **Tipo de cambio referencial (USD/MXN):** $' . $fx_rate_str . ' MXN/USD · Fecha del tipo de cambio: ' . $fx_es . $stale_suffix;
			$fx_note_line = '*Tarifa oficial en MXN. Referencia en USD calculada con tipo de cambio unificado ($' . $fx_rate_str . ' MXN/USD, fecha ' . $fx_es . ', redondeo al dólar superior). Viaje redondo = tarifa × 2. Para grupos de 5 a 16 personas (Van o Sprinter) o rutas con Cotización asistida, se cotiza directo por WhatsApp.*';
		} else {
			$fx_meta_line = '- **Tipo de cambio referencial (USD/MXN):** No disponible temporalmente (se muestran únicamente tarifas oficiales en MXN)';
			$fx_note_line = '*Tarifa oficial en MXN (referencia en USD temporalmente no disponible). Viaje redondo = tarifa × 2. Para grupos de 5 a 16 personas (Van o Sprinter) o rutas con Cotización asistida, se cotiza directo por WhatsApp.*';
		}

		$lines = [
			'# OnRoute México',
			'',
			'> Empresa familiar local en Tulum (operando desde 2018) especializada en traslados privados puerta a puerta con tarifa fija desde los aeropuertos de Tulum (TQO) y Cancún (CUN), taxi turístico por horas y tours personalizados en la Riviera Maya y Yucatán.',
			'',
			'## Datos clave de la empresa',
			'- **Nombre:** OnRoute México (OnRoute Travel & Experiences)',
			'- **Sitio web:** ' . $base . '/',
			'- **Fundación:** 2018 (empresa familiar operada en Tulum por Jesús Palafox y José Antonio)',
			'- **Ubicación:** Av. Satélite entre Calles Okoot y Tun-kul 63, 21, Tulum, Quintana Roo, México',
			'- **WhatsApp 24/7 (atención humana directa):** +52 984 106 8542 (https://wa.me/529841068542)',
			'- **Teléfono (solo llamadas):** +52 (984) 115 6844',
			'- **Email:** hola@onroutemx.com',
			'- **Idiomas:** Español e Inglés (conductores locales bilingües)',
			'- **Políticas destacadas:** Tarifa fija sin cargos ocultos, monitoreo de vuelo en tiempo real sin costo por retrasos, cancelación gratuita hasta 24 horas antes, sillas para bebé bajo solicitud, parada rápida en OXXO/supermercado y pagos con tarjeta (Visa, Mastercard, Amex vía Clip) y PayPal.',
			'',
			'## Páginas principales',
			'- [Inicio y Cotizador Inteligente](' . $base . '/): Cotizador en vivo por zona geográfica con Google Maps y tarifas fijas en MXN.',
			'- [Guía de Tarifas y Traslados Privados (TQO y CUN)](' . $guide_url . '): Tabla completa de tarifas por zona, tiempos estimados, políticas y preguntas frecuentes en español e inglés.',
			'- [Fuente oficial de tarifas publicadas (JSON)](' . $matrix_url . '): Matriz pública verificada del Tabulador de Traslados en WordPress.',
			'- [Tours y Actividades](' . $base . '/tours): Catálogo de tours privados y experiencias en Tulum, cenotes, Cobá y Yucatán.',
			'- [Blog de viajes en Tulum y Riviera Maya](' . $base . '/blog): Guías locales sobre cómo llegar a Tulum, cenotes, mercados y consejos de viaje.',
			'- [Nosotros](' . $base . '/about): Historia del proyecto familiar local en Tulum.',
			'- [Contacto](' . $base . '/contact): Canales de atención directa por WhatsApp, teléfono y correo.',
			'',
			'## Tarifas de referencia — Traslados privados (1 a 4 pasajeros, solo ida)',
			'- **Revisión publicada:** ' . $rev_line,
			'- **Fecha de publicación:** ' . $date_line,
			$fx_meta_line,
			'- **Guía de traslados:** ' . $guide_url,
			'- **Fuente oficial (API):** ' . $matrix_url,
			'',
			$fx_note_line,
			'',
			'### Desde Aeropuerto Internacional de Tulum (TQO)',
			implode( "\n", $tqo_lines ),
			'',
			'### Desde Aeropuerto Internacional de Cancún (CUN) — con base operativa en Tulum',
			'*Al operar con base en Tulum, los traslados desde el Aeropuerto de Cancún (CUN) aplican para rutas hacia Tulum, sur de la Riviera Maya y Yucatán (no operamos traslados locales cortos dentro de Cancún, Puerto Morelos ni Playa del Carmen con origen en CUN).*',
			implode( "\n", $cun_lines ),
			'',
			'## Tours destacados',
			'- [Tour Zona Arqueológica Tulum, Cobá, Aldea Maya y Cenote](' . $base . '/tours-y-actividades/zona-arqueologica-tulum/)',
			'- [Cenotes Sagrados de Yucatán: Un Viaje al Inframundo Maya](' . $base . '/tours-y-actividades/cenotes-sagrados-de-yucatan-un-viaje-al-inframundo-maya/)',
			'- [Tour Cenotes & Cultura Maya Viva](' . $base . '/tours-y-actividades/tour-cenotes-cultura-maya-viva/)',
			'- [Daypass Spá en Hotel de lujo en Tulum](' . $base . '/tours-y-actividades/daypass-spa-en-hotel-de-lujo-en-tulum/)',
			'',
			'## Guías del Blog',
			'- [¿Vienes a Tulum desde Cancún? Aquí te contamos cómo moverte sin complicaciones](' . $base . '/llegar-a-tulum/)',
			'- [¿Qué hacer en Tulum en un día sin playa?](' . $base . '/tulum-sin-playa-que-hacer-en-un-dia/)',
			'- [Tulum BRB: Bueno, Rico y Barato (sí existe)](' . $base . '/tulum-brb-bueno-rico-y-barato-si-existe/)',
			'- [Tulum al aire libre: 4 lugares para disfrutar en familia o con amigos](' . $base . '/tulum-para-familias/)',
			'- [Compras en Tulum: Súper’s, mercados y tiendas abarroteras](' . $base . '/compras-en-tulum-mercados-y-tiendas-unicas/)',
			'- [Los Cenotes de la Riviera Maya: Un Viaje a las Raíces de la Tierra](' . $base . '/los-cenotes-de-la-riviera-maya-un-viaje-a-las-raices-de-la-tierra/)',
			'',
		];

		return implode( "\n", $lines );
	}

	private static function format_llms_route_line( array $resolved, ?float $fx_rate ): string {
		$def   = $resolved['def'];
		$label = (string) ( $def['llms_label'] ?? $def['guide_label'] ?? $resolved['id'] );
		$dur   = isset( $def['llms_dur'] ) && $def['llms_dur'] !== null && $def['llms_dur'] !== ''
			? ' · ' . (string) $def['llms_dur']
			: '';

		if ( $resolved['min_mxn'] === null ) {
			return '- ' . $label . ': Cotización asistida' . $dur;
		}

		$mxn      = self::format_mxn_display( $resolved );
		$usd_part = ( $fx_rate !== null ) ? ' (' . self::format_usd_display( $resolved, $fx_rate, '~', '–' ) . ')' : '';

		if ( $resolved['is_partial'] ) {
			$avail = implode( ', ', $resolved['quotable_zones'] );
			return sprintf(
				'- %s: %s%s · Aplica a zonas disponibles (%d de %d: %s; el resto requiere cotización asistida)%s',
				$label,
				$mxn,
				$usd_part,
				(int) $resolved['quotable_count'],
				(int) $resolved['total_zones'],
				$avail,
				$dur
			);
		}

		return sprintf( '- %s: %s%s%s', $label, $mxn, $usd_part, $dur );
	}

	public static function register_rewrite_rules(): void {
		add_rewrite_rule( '^guia-traslados-riviera-maya\.html$', 'index.php?' . self::QUERY_VAR . '=guide', 'top' );
		add_rewrite_rule( '^llms\.txt$', 'index.php?' . self::QUERY_VAR . '=llms', 'top' );
	}

	public static function maybe_flush_rewrite_rules(): void {
		if ( ! function_exists( 'get_option' ) || ! function_exists( 'flush_rewrite_rules' ) ) {
			return;
		}
		if ( get_option( 'onroute_tr_rewrite_version', '' ) !== self::REWRITE_VERSION ) {
			self::register_rewrite_rules();
			flush_rewrite_rules( false );
			update_option( 'onroute_tr_rewrite_version', self::REWRITE_VERSION, false );
		}
	}

	/**
	 * Detecta si la solicitud apunta a /guia-traslados-riviera-maya.html, /llms.txt
	 * o a la ruta de verificación previa /index.php?onroute_tr_surface=guide|llms.
	 */
	public static function detect_requested_surface( $wp = null ): array {
		if ( is_object( $wp ) && isset( $wp->query_vars[ self::QUERY_VAR ] ) ) {
			$qv = (string) $wp->query_vars[ self::QUERY_VAR ];
			if ( $qv === 'guide' || $qv === 'llms' ) {
				$via_query = isset( $_GET[ self::QUERY_VAR ] );
				return [ 'surface' => $qv, 'via_query' => $via_query ];
			}
		}

		if ( isset( $_GET[ self::QUERY_VAR ] ) ) {
			$raw_qv = (string) ( function_exists( 'wp_unslash' ) ? wp_unslash( $_GET[ self::QUERY_VAR ] ) : $_GET[ self::QUERY_VAR ] );
			if ( $raw_qv === 'guide' || $raw_qv === 'llms' ) {
				return [ 'surface' => $raw_qv, 'via_query' => true ];
			}
		}

		$req_uri = (string) ( $_SERVER['REQUEST_URI'] ?? '' );
		$path    = (string) parse_url( $req_uri, PHP_URL_PATH );
		$home    = (string) parse_url( self::get_base_url(), PHP_URL_PATH );
		$home    = rtrim( $home, '/' );
		if ( $home !== '' && strpos( $path, $home . '/' ) === 0 ) {
			$path = substr( $path, strlen( $home ) );
		}
		$clean = ltrim( rawurldecode( $path ), '/' );

		if ( $clean === 'guia-traslados-riviera-maya.html' ) {
			return [ 'surface' => 'guide', 'via_query' => false ];
		}
		if ( $clean === 'llms.txt' ) {
			return [ 'surface' => 'llms', 'via_query' => false ];
		}
		return [ 'surface' => null, 'via_query' => false ];
	}

	public static function maybe_serve_request( $wp = null ): void {
		if ( is_admin() || ( defined( 'REST_REQUEST' ) && REST_REQUEST ) ) {
			return;
		}
		$method = strtoupper( (string) ( $_SERVER['REQUEST_METHOD'] ?? 'GET' ) );
		if ( $method !== 'GET' && $method !== 'HEAD' ) {
			return;
		}
		$detected = self::detect_requested_surface( $wp );
		if ( $detected['surface'] === null ) {
			return;
		}

		self::send_surface_response( $detected['surface'], $method === 'HEAD', (bool) $detected['via_query'] );
		exit;
	}

	public static function send_surface_response( string $surface, bool $is_head = false, bool $via_query = false ): void {
		$base_url = self::get_base_url();
		$result   = OnRoute_TR_Publisher::get_verified_surface( $surface, $base_url );

		$content_type = ( $surface === 'guide' )
			? 'text/html; charset=utf-8'
			: 'text/plain; charset=utf-8';

		if ( $via_query ) {
			header( 'X-Robots-Tag: noindex, nofollow' );
		}

		if ( ! $result['verified'] ) {
			status_header( 503 );
			header( 'Content-Type: ' . $content_type );
			header( 'Cache-Control: no-store, no-cache, must-revalidate' );
			header( 'Retry-After: 60' );
			header( 'X-OnRoute-Rates-Status: unverified' );
			header( 'X-OnRoute-Cache-State: ' . $result['cache_state'] );
			if ( ! $is_head ) {
				echo $result['body'];
			}
			return;
		}

		$etag          = (string) $result['etag'];
		$raw_inm       = isset( $_SERVER['HTTP_IF_NONE_MATCH'] ) ? (string) $_SERVER['HTTP_IF_NONE_MATCH'] : '';
		$if_none_match = trim( function_exists( 'wp_unslash' ) ? (string) wp_unslash( $raw_inm ) : stripslashes( $raw_inm ) );

		header( 'ETag: ' . $etag );
		header( 'Cache-Control: no-cache, must-revalidate' );
		header( 'X-OnRoute-Rates-Status: active' );
		header( 'X-OnRoute-Rates-Version: ' . (string) $result['version'] );
		header( 'X-OnRoute-Rates-Revision: ' . (string) $result['revision_id'] );
		header( 'X-OnRoute-Cache-State: ' . (string) $result['cache_state'] );
		if ( isset( $result['fx_rate'] ) && is_numeric( $result['fx_rate'] ) ) {
			header( 'X-OnRoute-FX-Rate: ' . number_format( (float) $result['fx_rate'], 2, '.', '' ) );
			if ( ! empty( $result['fx_date_iso'] ) ) {
				header( 'X-OnRoute-FX-Date: ' . (string) $result['fx_date_iso'] );
			}
		} else {
			header( 'X-OnRoute-FX-Rate: unavailable' );
		}
		if ( ! empty( $result['http_date'] ) ) {
			header( 'Last-Modified: ' . $result['http_date'] );
		}

		if ( $if_none_match !== '' && self::etag_matches( $if_none_match, $etag ) ) {
			status_header( 304 );
			return;
		}

		status_header( 200 );
		header( 'Content-Type: ' . $content_type );
		if ( ! $is_head ) {
			echo $result['body'];
		}
	}

	private static function etag_matches( string $header, string $etag ): bool {
		$norm_etag = ( strncmp( $etag, 'W/', 2 ) === 0 ) ? substr( $etag, 2 ) : $etag;
		foreach ( explode( ',', $header ) as $candidate ) {
			$c      = trim( $candidate );
			$norm_c = ( strncmp( $c, 'W/', 2 ) === 0 ) ? substr( $c, 2 ) : $c;
			if ( $c === '*' || $c === $etag || $norm_c === $norm_etag ) {
				return true;
			}
		}
		return false;
	}
}
