<?php
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Importador inicial idempotente de las 70 zonas (map.geojson) y las 4,900 tarifas base (matriz.json).
 * Genera la Revisión v1 conciliada con el cotizador actual (4,467 cotizables + 433 bloqueadas < $1,400 fuera de Tulum).
 */
class OnRoute_TR_Importer {

	/**
	 * Las 45 zonas pertenecientes a la base operativa de Tulum (exactas de shared/quoter.jsx).
	 */
	public static function tulum_base_zones(): array {
		return [
			'Colonia La Veleta', 'Centro Tulum', 'Centro 2 Tulum', 'Colonia Ejido',
			'Colonia Tumbenka', 'Riviera Tulum', 'Fraccionamiento Palmas', 'Colonia Yaax Tulum',
			'Colonia Cristal', 'Aldea Tulum', 'Colonia 2 de Mayo', 'Cenote Vesica',
			'Cenote Corazon', 'Holistica', 'Aeropuerto de Tulum', 'Muyil', 'Pino Suarez',
			'Región 15 Zona 1', 'Region 15 Zona 2', 'Región 15 Zona 3', 'Región 15 Zona 4',
			'Aldea Zama', 'Zona Invasión', 'Estación Tren Maya', 'Villas Tulum', 'Kaybe',
			'Museo Maya', 'Chedraui', 'Moon Tulum', 'Parque Jaguar Zona 1', 'Parque Jaguar Zona 2',
			'Zona Hotelera 1', 'Zona Hotelera 2', 'Zona Hotelera 3', 'Zona Hotelera 4', 'Zona Hotelera 5',
			'Sian Kaan 1', 'Sian Kaan 2', 'Sian Kaan 3', 'Sian Kaan 4',
			'Selva Norte', 'Aldea Jabin', 'Carretera Federal 1', 'Carretera Federal 2', 'Carretera Federal 3',
		];
	}

	public static function default_source_paths(): array {
		$base = defined( 'ABSPATH' ) ? rtrim( ABSPATH, '/' ) : '';
		return [
			'geojson' => $base . '/uploads/Mapa de precios/map.geojson',
			'matrix'  => $base . '/uploads/Mapa de precios/matriz.json',
		];
	}

	private static function slugify( string $name ): string {
		$norm = OnRoute_TR_Pricing_Engine::normalize_text( $name );
		$slug = preg_replace( '/[^a-z0-9]+/', '-', $norm );
		return trim( (string) $slug, '-' );
	}

	private static function compute_ring_metrics( array $ring ): array {
		$min_lon = INF;
		$max_lon = -INF;
		$min_lat = INF;
		$max_lat = -INF;
		$sum_lon = 0.0;
		$sum_lat = 0.0;
		$count   = max( 1, count( $ring ) - 1 );

		foreach ( $ring as $idx => $coord ) {
			$lon     = (float) $coord[0];
			$lat     = (float) $coord[1];
			$min_lon = min( $min_lon, $lon );
			$max_lon = max( $max_lon, $lon );
			$min_lat = min( $min_lat, $lat );
			$max_lat = max( $max_lat, $lat );
			if ( $idx < $count ) {
				$sum_lon += $lon;
				$sum_lat += $lat;
			}
		}

		return [
			'bbox'     => [ round( $min_lon, 6 ), round( $min_lat, 6 ), round( $max_lon, 6 ), round( $max_lat, 6 ) ],
			'centroid' => [ round( $sum_lon / $count, 6 ), round( $sum_lat / $count, 6 ) ],
		];
	}

	/**
	 * Ejecuta la importación inicial en una instalación vacía.
	 * Rechaza reimportaciones si ya existen zonas, tarifas o revisiones para proteger el historial publicado.
	 */
	public static function import( ?string $geojson_path = null, ?string $matrix_path = null, int $actor_id = 0, $wpdb = null ) {
		if ( ! $wpdb ) {
			global $wpdb;
		}
		$t = OnRoute_TR_Schema::tables( $wpdb );

		$defaults     = self::default_source_paths();
		$geojson_path = $geojson_path ?: $defaults['geojson'];
		$matrix_path  = $matrix_path ?: $defaults['matrix'];

		if ( ! is_readable( $geojson_path ) ) {
			return new WP_Error( 'missing_geojson', 'No se encontró o no se puede leer map.geojson en: ' . $geojson_path, [ 'status' => 404 ] );
		}
		if ( ! is_readable( $matrix_path ) ) {
			return new WP_Error( 'missing_matrix', 'No se encontró o no se puede leer matriz.json en: ' . $matrix_path, [ 'status' => 404 ] );
		}

		$existing_revs  = (int) $wpdb->get_var( "SELECT COUNT(*) FROM {$t['revisions']}" );
		$existing_zones = (int) $wpdb->get_var( "SELECT COUNT(*) FROM {$t['zones']}" );
		$existing_rates = (int) $wpdb->get_var( "SELECT COUNT(*) FROM {$t['rates']}" );
		if ( $existing_revs > 0 || $existing_zones > 0 || $existing_rates > 0 ) {
			return new WP_Error(
				'already_imported',
				'El tabulador ya fue importado previamente. La importación inicial solo puede ejecutarse en una instalación vacía para proteger grupos e historial publicados.',
				[ 'status' => 409 ]
			);
		}

		$geo = json_decode( (string) file_get_contents( $geojson_path ), true );
		if ( ! is_array( $geo ) || empty( $geo['features'] ) || ! is_array( $geo['features'] ) ) {
			return new WP_Error( 'invalid_geojson', 'El archivo map.geojson no contiene features válidos.', [ 'status' => 422 ] );
		}

		$raw_matrix = json_decode( (string) file_get_contents( $matrix_path ), true );
		if ( ! is_array( $raw_matrix ) || empty( $raw_matrix ) ) {
			return new WP_Error( 'invalid_matrix', 'El archivo matriz.json no contiene filas válidas.', [ 'status' => 422 ] );
		}

		// 1. Extraer y validar las 70 zonas desde properties.Tulum.
		$zones       = [];
		$seen_names  = [];
		$base_lookup = array_flip( self::tulum_base_zones() );

		foreach ( $geo['features'] as $idx => $feat ) {
			$name = isset( $feat['properties']['Tulum'] ) ? (string) $feat['properties']['Tulum'] : '';
			$geom = $feat['geometry'] ?? null;
			if ( $name === '' || isset( $seen_names[ $name ] ) ) {
				return new WP_Error( 'invalid_zone_name', 'Nombre de zona vacío o duplicado en map.geojson en índice ' . $idx, [ 'status' => 422 ] );
			}
			if ( ! is_array( $geom ) || ( $geom['type'] ?? '' ) !== 'Polygon' || empty( $geom['coordinates'][0] ) ) {
				return new WP_Error( 'invalid_polygon', 'Geometría inválida para zona: ' . $name, [ 'status' => 422 ] );
			}
			$ring = [];
			foreach ( $geom['coordinates'][0] as $pt ) {
				$ring[] = [ round( (float) $pt[0], 6 ), round( (float) $pt[1], 6 ) ];
			}
			$metrics              = self::compute_ring_metrics( $ring );
			$seen_names[ $name ]  = true;
			$zones[]              = [
				'sort_order'    => $idx,
				'geojson_name'  => $name,
				'slug'          => self::slugify( $name ),
				'is_tulum_base' => isset( $base_lookup[ $name ] ) ? 1 : 0,
				'ring'          => $ring,
				'bbox'          => $metrics['bbox'],
				'centroid'      => $metrics['centroid'],
			];
		}

		// 2. Normalizar matriz.json (formato lista de objetos con clave "Origen \ Destino" o mapa directo).
		$matrix_by_name = [];
		if ( array_is_list( $raw_matrix ) ) {
			foreach ( $raw_matrix as $row ) {
				if ( ! is_array( $row ) ) {
					continue;
				}
				$origin_name = null;
				foreach ( $row as $k => $v ) {
					if ( ! isset( $seen_names[ $k ] ) && is_string( $v ) && isset( $seen_names[ $v ] ) ) {
						$origin_name = $v;
						break;
					}
				}
				if ( $origin_name === null ) {
					return new WP_Error( 'matrix_origin_mismatch', 'No se pudo identificar el nombre de origen en una fila de matriz.json.', [ 'status' => 422 ] );
				}
				$dests = [];
				foreach ( $row as $k => $v ) {
					if ( isset( $seen_names[ $k ] ) ) {
						$dests[ $k ] = $v;
					}
				}
				$matrix_by_name[ $origin_name ] = $dests;
			}
		} else {
			$matrix_by_name = $raw_matrix;
		}

		// 3. Validar cobertura completa N x N (70 x 70 = 4,900 tarifas).
		$parsed_rates = [];
		foreach ( $zones as $oz ) {
			$oname = $oz['geojson_name'];
			if ( ! isset( $matrix_by_name[ $oname ] ) || ! is_array( $matrix_by_name[ $oname ] ) ) {
				return new WP_Error( 'missing_origin_row', 'Falta la fila de origen en matriz.json para: ' . $oname, [ 'status' => 422 ] );
			}
			foreach ( $zones as $dz ) {
				$dname = $dz['geojson_name'];
				if ( ! array_key_exists( $dname, $matrix_by_name[ $oname ] ) ) {
					return new WP_Error( 'missing_rate_cell', "Falta la tarifa en matriz.json para: {$oname} → {$dname}", [ 'status' => 422 ] );
				}
				$cents = OnRoute_TR_Pricing_Engine::parse_cents( $matrix_by_name[ $oname ][ $dname ] );
				if ( $cents === null ) {
					return new WP_Error( 'invalid_rate_cell', "Tarifa inválida en matriz.json para: {$oname} → {$dname}", [ 'status' => 422 ] );
				}
				$parsed_rates[ $oname ][ $dname ] = $cents;
			}
		}

		// 4. Persistir atómicamente en InnoDB y generar Revisión v1 (solo instalación vacía).
		$now = gmdate( 'Y-m-d H:i:s' );
		$wpdb->query( 'START TRANSACTION' );
		try {
			$locked_revs = (int) $wpdb->get_var( "SELECT COUNT(*) FROM {$t['revisions']} FOR UPDATE" );
			if ( $locked_revs > 0 ) {
				$wpdb->query( 'ROLLBACK' );
				return new WP_Error(
					'already_imported',
					'El tabulador ya fue importado previamente.',
					[ 'status' => 409 ]
				);
			}

			$id_by_name = [];
			foreach ( $zones as $z ) {
				$wpdb->query(
					$wpdb->prepare(
						"INSERT INTO {$t['zones']} (sort_order, geojson_name, slug, is_tulum_base, ring_json, bbox_json, centroid_json, active)
						 VALUES (%d, %s, %s, %d, %s, %s, %s, 1)",
						$z['sort_order'],
						$z['geojson_name'],
						$z['slug'],
						$z['is_tulum_base'],
						wp_json_encode( $z['ring'], JSON_UNESCAPED_UNICODE ),
						wp_json_encode( $z['bbox'] ),
						wp_json_encode( $z['centroid'] )
					)
				);
				$id_by_name[ $z['geojson_name'] ] = (int) $wpdb->insert_id;
			}

			$rates_inserted = 0;
			foreach ( $zones as $oz ) {
				$oid   = $id_by_name[ $oz['geojson_name'] ];
				$oname = $oz['geojson_name'];
				$chunks = [];
				foreach ( $zones as $dz ) {
					$did      = $id_by_name[ $dz['geojson_name'] ];
					$cents    = $parsed_rates[ $oname ][ $dz['geojson_name'] ];
					$chunks[] = $wpdb->prepare( '(%d, %d, %d, NULL, %d, %s)', $oid, $did, $cents, $actor_id, $now );
					$rates_inserted++;
				}
				$wpdb->query(
					"INSERT INTO {$t['rates']} (origin_zone_id, dest_zone_id, base_cents, draft_override_cents, updated_by, updated_at)
					 VALUES " . implode( ',', $chunks )
				);
			}

			$wpdb->query(
				$wpdb->prepare(
					"INSERT INTO {$t['state']} (id, active_revision_id, min_outside_tulum_cents, updated_at)
					 VALUES (1, NULL, %d, %s)
					 ON DUPLICATE KEY UPDATE min_outside_tulum_cents = VALUES(min_outside_tulum_cents), updated_at = VALUES(updated_at)",
					OnRoute_TR_Pricing_Engine::DEFAULT_MIN_OUTSIDE_CENTS,
					$now
				)
			);

			$wpdb->query( 'COMMIT' );
		} catch ( \Throwable $e ) {
			$wpdb->query( 'ROLLBACK' );
			return new WP_Error( 'import_db_error', 'Error durante la importación: ' . $e->getMessage(), [ 'status' => 500 ] );
		}

		// Publicar Revisión v1 (conciliada con el cotizador actual).
		$repo    = new OnRoute_TR_Repository( $wpdb );
		$publish = $repo->publish_draft(
			'Importación inicial conciliada (70 zonas · 4,900 tarifas base)',
			$actor_id,
			null,
			null,
			true
		);
		if ( is_wp_error( $publish ) ) {
			return $publish;
		}

		return [
			'zones_count'    => count( $zones ),
			'rates_count'    => $rates_inserted,
			'revision_id'    => $publish['revision_id'],
			'version_number' => $publish['version_number'],
			'quotable_count' => $publish['quotable_count'],
			'blocked_count'  => $publish['blocked_count'],
			'checksum'       => $publish['checksum'],
			'cache_written'  => $publish['cache_written'],
		];
	}
}
