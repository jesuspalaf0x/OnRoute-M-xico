<?php
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Motor determinista de cálculo en centavos enteros (paridad 1:1 con BigInt de la demo).
 */
class OnRoute_TR_Pricing_Engine {
	const DEFAULT_MIN_OUTSIDE_CENTS = 140000; // $1,400.00 MXN
	const MAX_PRICE_CENTS           = 99999999900; // $999,999,999.00 MXN (sin desbordamiento int64 al multiplicar x 10000)

	/**
	 * Normaliza nombres (minúsculas sin acentos) para comparar duplicados de grupos o búsquedas.
	 */
	public static function normalize_text( string $text ): string {
		$trimmed = trim( $text );
		if ( $trimmed === '' ) {
			return '';
		}
		if ( class_exists( 'Normalizer' ) ) {
			$decomposed = Normalizer::normalize( $trimmed, Normalizer::FORM_D );
			if ( is_string( $decomposed ) ) {
				$trimmed = preg_replace( '/\p{Mn}+/u', '', $decomposed );
			}
		} else {
			$map     = [
				'á' => 'a', 'é' => 'e', 'í' => 'i', 'ó' => 'o', 'ú' => 'u', 'ü' => 'u', 'ñ' => 'n',
				'Á' => 'a', 'É' => 'e', 'Í' => 'i', 'Ó' => 'o', 'Ú' => 'u', 'Ü' => 'u', 'Ñ' => 'n',
			];
			$trimmed = strtr( $trimmed, $map );
		}
		return function_exists( 'mb_strtolower' ) ? mb_strtolower( $trimmed, 'UTF-8' ) : strtolower( $trimmed );
	}

	/**
	 * Parsea una cadena o número decimal MXN (hasta 2 decimales) a centavos enteros.
	 * Devuelve null si el formato no es válido o excede el rango.
	 */
	public static function parse_cents( $raw ): ?int {
		if ( is_int( $raw ) ) {
			$cents = $raw * 100;
			return ( $cents >= 0 && $cents <= self::MAX_PRICE_CENTS ) ? $cents : null;
		}
		if ( is_float( $raw ) ) {
			$raw = number_format( $raw, 2, '.', '' );
		}
		if ( ! is_string( $raw ) ) {
			return null;
		}
		$text = trim( $raw );
		if ( ! preg_match( '/^\d+(?:[.,]\d{1,2})?$/', $text ) ) {
			return null;
		}
		$parts = preg_split( '/[.,]/', $text );
		$whole = $parts[0];
		$dec   = str_pad( $parts[1] ?? '', 2, '0', STR_PAD_RIGHT );
		if ( strlen( ltrim( $whole, '0' ) ) > 11 ) {
			return null;
		}
		$cents = (int) ( $whole . $dec );
		return ( $cents >= 0 && $cents <= self::MAX_PRICE_CENTS ) ? $cents : null;
	}

	/**
	 * Parsea un valor porcentual (hasta 2 decimales, ej. "10.5") a centésimas de punto porcentual (basis points).
	 */
	public static function parse_basis_points( $raw ): ?int {
		return self::parse_cents( $raw );
	}

	/**
	 * Calcula la tarifa ajustada en centavos aplicando redondeo half-up al centavo más cercano.
	 * Puede devolver un entero negativo si un descuento en MXN excede la base (para poder detectarlo y rechazarlo).
	 */
	public static function adjusted_cents( int $base_cents, ?array $group ): int {
		if ( ! $group ) {
			return $base_cents;
		}
		$sign       = ( $group['action'] === 'discount' ) ? -1 : 1;
		$signed_val = $sign * (int) $group['value_int'];

		if ( $group['unit'] === 'amount' ) {
			return $base_cents + $signed_val;
		}

		// Porcentaje en basis points (10000 = 100.00%).
		// Redondeo half-up exacto: (cents * (10000 + signed_bps) + 5000) / 10000 cuando el numerador >= 0.
		$factor = 10000 + $signed_val;
		$num    = $base_cents * $factor;
		if ( $num >= 0 ) {
			return intdiv( $num + 5000, 10000 );
		}
		// Si por error el factor fuera negativo (descuento > 100%), redondeo simétrico negativo para ser rechazado.
		return -intdiv( abs( $num ) + 5000, 10000 );
	}

	/**
	 * Convierte centavos enteros a número JSON limpio (int si es exacto, float con 2 decimales si tiene centavos).
	 */
	public static function cents_to_number( int $cents ) {
		if ( $cents % 100 === 0 ) {
			return intdiv( $cents, 100 );
		}
		return round( $cents / 100, 2 );
	}

	/**
	 * Formatea centavos en MXN para mensajes de error/diagnóstico.
	 */
	public static function format_mxn_from_cents( int $cents ): string {
		$neg = $cents < 0 ? '-' : '';
		$abs = abs( $cents );
		if ( $abs % 100 === 0 ) {
			return $neg . '$' . number_format( intdiv( $abs, 100 ), 0, '.', ',' );
		}
		return $neg . '$' . number_format( $abs / 100, 2, '.', ',' );
	}

	/**
	 * Determina si una ruta es cotizable bajo la regla del mínimo para orígenes fuera de la base de Tulum.
	 */
	public static function is_quotable( bool $origin_is_tulum_base, int $final_cents, int $min_outside_cents ): bool {
		if ( $final_cents < 0 ) {
			return false;
		}
		if ( ! $origin_is_tulum_base && $final_cents < $min_outside_cents ) {
			return false;
		}
		return true;
	}

	/**
	 * Valida si un grupo propuesto dejaría alguna tarifa negativa (incluyendo A -> A) o fuera de rango.
	 * Identifica exactamente la ruta afectada (origin -> destination) si hay violación.
	 *
	 * @param array $group       ['name', 'action', 'unit', 'value_int', 'zone_ids' => int[]]
	 * @param array $zones_by_id [zone_id => ['id', 'geojson_name', 'is_tulum_base', ...]]
	 * @param array $rates_map   [origin_id => [dest_id => ['base_cents' => int, 'draft_override_cents' => ?int]]]
	 * @return array|null Null si es válido; de lo contrario detalles de la primera ruta inválida.
	 */
	public static function find_invalid_route_for_group( array $group, array $zones_by_id, array $rates_map ): ?array {
		$zone_ids = $group['zone_ids'] ?? [];
		foreach ( $zone_ids as $dest_id ) {
			$dest_id = (int) $dest_id;
			if ( ! isset( $zones_by_id[ $dest_id ] ) ) {
				continue;
			}
			foreach ( $zones_by_id as $origin_id => $origin_zone ) {
				$origin_id = (int) $origin_id;
				if ( ! isset( $rates_map[ $origin_id ][ $dest_id ] ) ) {
					continue;
				}
				$rate           = $rates_map[ $origin_id ][ $dest_id ];
				$effective_base = ( $rate['draft_override_cents'] !== null )
					? (int) $rate['draft_override_cents']
					: (int) $rate['base_cents'];

				$adjusted = self::adjusted_cents( $effective_base, $group );
				if ( $adjusted < 0 || $adjusted > self::MAX_PRICE_CENTS ) {
					return [
						'origin_zone_id'      => $origin_id,
						'origin_name'         => $origin_zone['geojson_name'],
						'dest_zone_id'        => $dest_id,
						'dest_name'           => $zones_by_id[ $dest_id ]['geojson_name'],
						'effective_base_cents'=> $effective_base,
						'resulting_cents'     => $adjusted,
						'is_same_zone'        => ( $origin_id === $dest_id ),
					];
				}
			}
		}
		return null;
	}

	/**
	 * Evalúa las 4,900 rutas y construye:
	 * - matrix_public: mapa origin_name => [dest_name => precio_mxn] solo con rutas cotizables
	 * - routes_full: detalle por índice para diff previo a publicación
	 * - quotable_count / blocked_count
	 */
	public static function build_effective_snapshot(
		array $zones_ordered,
		array $rates_map,
		array $groups_by_dest_zone_id,
		int $min_outside_cents
	): array {
		$matrix_public  = [];
		$routes_status  = [];
		$tulum_base     = [];
		$quotable_count = 0;
		$blocked_count  = 0;

		foreach ( $zones_ordered as $z ) {
			if ( ! empty( $z['is_tulum_base'] ) ) {
				$tulum_base[] = $z['geojson_name'];
			}
		}

		foreach ( $zones_ordered as $origin ) {
			$oid       = (int) $origin['id'];
			$oname     = $origin['geojson_name'];
			$is_base   = ! empty( $origin['is_tulum_base'] );
			$row_pub   = [];

			foreach ( $zones_ordered as $dest ) {
				$did   = (int) $dest['id'];
				$dname = $dest['geojson_name'];
				$rate  = $rates_map[ $oid ][ $did ] ?? null;
				if ( ! $rate ) {
					continue;
				}
				$base_cents     = (int) $rate['base_cents'];
				$draft_cents    = $rate['draft_override_cents'] !== null ? (int) $rate['draft_override_cents'] : null;
				$effective_base = $draft_cents !== null ? $draft_cents : $base_cents;
				$group          = $groups_by_dest_zone_id[ $did ] ?? null;
				$final_cents    = self::adjusted_cents( $effective_base, $group );

				if ( $final_cents < 0 || $final_cents > self::MAX_PRICE_CENTS ) {
					return [
						'error' => [
							'origin_zone_id'       => $oid,
							'origin_name'          => $oname,
							'dest_zone_id'         => $did,
							'dest_name'            => $dname,
							'effective_base_cents' => $effective_base,
							'resulting_cents'      => $final_cents,
						],
					];
				}

				$quotable = self::is_quotable( $is_base, $final_cents, $min_outside_cents );
				$key      = $oid . ':' . $did;

				$routes_status[ $key ] = [
					'origin_id'   => $oid,
					'origin_name' => $oname,
					'dest_id'     => $did,
					'dest_name'   => $dname,
					'base_cents'  => $base_cents,
					'final_cents' => $final_cents,
					'quotable'    => $quotable,
					'group_name'  => $group ? $group['name'] : null,
				];

				if ( $quotable ) {
					$row_pub[ $dname ] = self::cents_to_number( $final_cents );
					$quotable_count++;
				} else {
					$blocked_count++;
				}
			}

			$matrix_public[ $oname ] = $row_pub;
		}

		return [
			'matrix_public'             => $matrix_public,
			'tulum_base_zones'          => $tulum_base,
			'minimum_outside_tulum_mxn' => self::cents_to_number( $min_outside_cents ),
			'quotable_count'            => $quotable_count,
			'blocked_count'             => $blocked_count,
			'routes_status'             => $routes_status,
		];
	}

	/**
	 * Calcula el diff entre la revisión publicada actual y el borrador propuesto,
	 * destacando explícitamente qué rutas se habilitarían o bloquearían por el umbral de $1,400 MXN.
	 */
	public static function diff_snapshots( array $published_routes, array $draft_routes ): array {
		$newly_enabled = [];
		$newly_blocked = [];
		$price_changed = [];

		foreach ( $draft_routes as $key => $next ) {
			$prev = $published_routes[ $key ] ?? null;
			if ( ! $prev ) {
				continue;
			}
			$prev_q = (bool) $prev['quotable'];
			$next_q = (bool) $next['quotable'];

			if ( ! $prev_q && $next_q ) {
				$newly_enabled[] = [
					'origin_id'      => $next['origin_id'],
					'origin_name'    => $next['origin_name'],
					'dest_id'        => $next['dest_id'],
					'dest_name'      => $next['dest_name'],
					'previous_cents' => (int) $prev['final_cents'],
					'new_cents'      => (int) $next['final_cents'],
					'previous_mxn'   => self::cents_to_number( (int) $prev['final_cents'] ),
					'new_mxn'        => self::cents_to_number( (int) $next['final_cents'] ),
					'group_name'     => $next['group_name'],
				];
			} elseif ( $prev_q && ! $next_q ) {
				$newly_blocked[] = [
					'origin_id'      => $next['origin_id'],
					'origin_name'    => $next['origin_name'],
					'dest_id'        => $next['dest_id'],
					'dest_name'      => $next['dest_name'],
					'previous_cents' => (int) $prev['final_cents'],
					'new_cents'      => (int) $next['final_cents'],
					'previous_mxn'   => self::cents_to_number( (int) $prev['final_cents'] ),
					'new_mxn'        => self::cents_to_number( (int) $next['final_cents'] ),
					'group_name'     => $next['group_name'],
				];
			}

			if ( (int) $prev['final_cents'] !== (int) $next['final_cents'] ) {
				$price_changed[] = [
					'origin_id'      => $next['origin_id'],
					'origin_name'    => $next['origin_name'],
					'dest_id'        => $next['dest_id'],
					'dest_name'      => $next['dest_name'],
					'previous_cents' => (int) $prev['final_cents'],
					'new_cents'      => (int) $next['final_cents'],
					'previous_mxn'   => self::cents_to_number( (int) $prev['final_cents'] ),
					'new_mxn'        => self::cents_to_number( (int) $next['final_cents'] ),
					'prev_quotable'  => $prev_q,
					'next_quotable'  => $next_q,
					'group_name'     => $next['group_name'],
				];
			}
		}

		return [
			'newly_enabled'       => $newly_enabled,
			'newly_blocked'       => $newly_blocked,
			'price_changed_count' => count( $price_changed ),
			'price_changed_sample'=> array_slice( $price_changed, 0, 50 ),
			'has_changes'         => ( count( $newly_enabled ) > 0 || count( $newly_blocked ) > 0 || count( $price_changed ) > 0 ),
		];
	}
}
