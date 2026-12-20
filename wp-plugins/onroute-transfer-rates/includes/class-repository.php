<?php
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Repositorio transaccional (InnoDB) para tarifas, borradores, grupos exclusivos,
 * publicación, historial, reversión (preservando borrador) y restauración separada de borrador.
 */
class OnRoute_TR_Repository {
	private $wpdb;
	private array $t;

	public function __construct( $wpdb = null ) {
		if ( ! $wpdb ) {
			global $wpdb;
		}
		$this->wpdb = $wpdb;
		$this->t    = OnRoute_TR_Schema::tables( $this->wpdb );
	}

	private function begin(): void {
		$this->wpdb->query( 'START TRANSACTION' );
	}

	/**
	 * Adquiere un bloqueo de fila único sobre state(id=1) para serializar escrituras concurrentes
	 * con orden determinista y evitar deadlocks de gap-lock en InnoDB.
	 */
	private function lock_state(): ?array {
		$row = $this->wpdb->get_row( "SELECT * FROM {$this->t['state']} WHERE id = 1 FOR UPDATE", ARRAY_A );
		return is_array( $row ) ? $row : null;
	}

	private function commit(): void {
		$this->wpdb->query( 'COMMIT' );
	}

	private function rollback(): void {
		$this->wpdb->query( 'ROLLBACK' );
	}

	private function log_audit( int $actor_id, string $action, array $summary ): void {
		$this->wpdb->query(
			$this->wpdb->prepare(
				"INSERT INTO {$this->t['audit_log']} (actor_id, action, summary_json, created_at) VALUES (%d, %s, %s, %s)",
				$actor_id,
				$action,
				wp_json_encode( $summary, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES ),
				gmdate( 'Y-m-d H:i:s' )
			)
		);
	}

	public function get_state_row(): array {
		$row = $this->wpdb->get_row( "SELECT * FROM {$this->t['state']} WHERE id = 1 LIMIT 1", ARRAY_A );
		if ( ! $row ) {
			return [
				'id'                      => 1,
				'active_revision_id'      => null,
				'min_outside_tulum_cents' => OnRoute_TR_Pricing_Engine::DEFAULT_MIN_OUTSIDE_CENTS,
				'updated_at'              => gmdate( 'Y-m-d H:i:s' ),
			];
		}
		return $row;
	}

	public function get_zones_ordered(): array {
		$rows = $this->wpdb->get_results(
			"SELECT id, sort_order, geojson_name, slug, is_tulum_base, ring_json, bbox_json, centroid_json, active
			 FROM {$this->t['zones']}
			 WHERE active = 1
			 ORDER BY sort_order ASC",
			ARRAY_A
		);
		return is_array( $rows ) ? $rows : [];
	}

	public function get_zones_by_id(): array {
		$by_id = [];
		foreach ( $this->get_zones_ordered() as $z ) {
			$by_id[ (int) $z['id'] ] = $z;
		}
		return $by_id;
	}

	public function get_rates_map(): array {
		$rows = $this->wpdb->get_results(
			"SELECT origin_zone_id, dest_zone_id, base_cents, draft_override_cents
			 FROM {$this->t['rates']}",
			ARRAY_A
		);
		$map = [];
		foreach ( (array) $rows as $r ) {
			$oid = (int) $r['origin_zone_id'];
			$did = (int) $r['dest_zone_id'];
			$map[ $oid ][ $did ] = [
				'base_cents'           => (int) $r['base_cents'],
				'draft_override_cents' => $r['draft_override_cents'] !== null ? (int) $r['draft_override_cents'] : null,
			];
		}
		return $map;
	}

	public function get_groups_with_zones(): array {
		$groups = $this->wpdb->get_results(
			"SELECT id, name, name_normalized, action, unit, value_int, version, updated_by, updated_at
			 FROM {$this->t['groups']}
			 ORDER BY id ASC",
			ARRAY_A
		);
		$members = $this->wpdb->get_results(
			"SELECT group_id, zone_id
			 FROM {$this->t['group_zones']}
			 ORDER BY zone_id ASC",
			ARRAY_A
		);
		$by_group = [];
		foreach ( (array) $members as $m ) {
			$by_group[ (int) $m['group_id'] ][] = (int) $m['zone_id'];
		}

		$result = [];
		foreach ( (array) $groups as $g ) {
			$gid      = (int) $g['id'];
			$result[] = [
				'id'         => $gid,
				'name'       => (string) $g['name'],
				'action'     => (string) $g['action'],
				'unit'       => (string) $g['unit'],
				'value_int'  => (int) $g['value_int'],
				'version'    => (int) $g['version'],
				'zone_ids'   => $by_group[ $gid ] ?? [],
				'updated_by' => (int) $g['updated_by'],
				'updated_at' => (string) $g['updated_at'],
			];
		}
		return $result;
	}

	public function get_groups_by_dest_zone_id(): array {
		$by_zone = [];
		foreach ( $this->get_groups_with_zones() as $g ) {
			foreach ( $g['zone_ids'] as $zid ) {
				$by_zone[ (int) $zid ] = $g;
			}
		}
		return $by_zone;
	}

	public function get_active_revision(): ?array {
		$state = $this->get_state_row();
		if ( empty( $state['active_revision_id'] ) ) {
			return null;
		}
		$row = $this->wpdb->get_row(
			$this->wpdb->prepare(
				"SELECT * FROM {$this->t['revisions']} WHERE id = %d LIMIT 1",
				(int) $state['active_revision_id']
			),
			ARRAY_A
		);
		return is_array( $row ) ? $row : null;
	}

	/**
	 * Devuelve todo el estado necesario para montar el tabulador en wp-admin.
	 */
	public function get_admin_bootstrap(): array {
		$zones       = $this->get_zones_ordered();
		$state       = $this->get_state_row();
		$min_cents   = (int) $state['min_outside_tulum_cents'];
		$rates_map   = $this->get_rates_map();
		$groups      = $this->get_groups_with_zones();
		$active_rev  = $this->get_active_revision();

		$zone_index_by_id = [];
		$names            = [];
		$zone_ids         = [];
		$rings            = [];
		$outside_indices  = [];

		foreach ( $zones as $idx => $z ) {
			$zid                      = (int) $z['id'];
			$zone_index_by_id[ $zid ] = $idx;
			$names[]                  = (string) $z['geojson_name'];
			$zone_ids[]               = $zid;
			$rings[]                  = json_decode( (string) $z['ring_json'], true ) ?: [];
			if ( empty( $z['is_tulum_base'] ) ) {
				$outside_indices[] = $idx;
			}
		}

		$prices_matrix = [];
		$drafts_map    = [];
		$n             = count( $zones );

		for ( $i = 0; $i < $n; $i++ ) {
			$oid = $zone_ids[ $i ];
			$row = [];
			for ( $j = 0; $j < $n; $j++ ) {
				$did  = $zone_ids[ $j ];
				$rate = $rates_map[ $oid ][ $did ] ?? [ 'base_cents' => 0, 'draft_override_cents' => null ];
				$row[] = OnRoute_TR_Pricing_Engine::cents_to_number( (int) $rate['base_cents'] );
				if ( $rate['draft_override_cents'] !== null ) {
					$drafts_map[ (string) ( $i * $n + $j ) ] = OnRoute_TR_Pricing_Engine::cents_to_number( (int) $rate['draft_override_cents'] );
				}
			}
			$prices_matrix[] = $row;
		}

		// Matriz publicada actual (de la revisión activa en BD) para la columna "Cotizador actual".
		$published_matrix = [];
		$published_meta   = null;
		if ( $active_rev ) {
			$effective        = json_decode( (string) $active_rev['effective_matrix_json'], true ) ?: [];
			$published_matrix = $effective['matrix_public'] ?? [];
			$published_meta   = [
				'id'                        => (int) $active_rev['id'],
				'version_number'            => (int) $active_rev['version_number'],
				'note'                      => (string) $active_rev['note'],
				'published_at'              => (string) $active_rev['published_at'],
				'published_by'              => (int) $active_rev['published_by'],
				'published_by_name'         => self::resolve_user_name( (int) $active_rev['published_by'] ),
				'quotable_count'            => (int) $active_rev['quotable_count'],
				'blocked_count'             => (int) $active_rev['blocked_count'],
				'checksum'                  => (string) $active_rev['checksum_sha256'],
				'reverted_from_revision_id' => $active_rev['reverted_from_revision_id'] !== null ? (int) $active_rev['reverted_from_revision_id'] : null,
			];
		}

		// Mapear grupos con índices de zona para la UI del mapa.
		$ui_groups = [];
		foreach ( $groups as $g ) {
			$z_indices = [];
			foreach ( $g['zone_ids'] as $zid ) {
				if ( isset( $zone_index_by_id[ $zid ] ) ) {
					$z_indices[] = $zone_index_by_id[ $zid ];
				}
			}
			sort( $z_indices );
			$ui_groups[] = [
				'id'         => $g['id'],
				'name'       => $g['name'],
				'action'     => $g['action'],
				'unit'       => $g['unit'],
				'value'      => $g['value_int'],
				'version'    => $g['version'],
				'zones'      => $z_indices,
				'zone_ids'   => $g['zone_ids'],
				'updated_at' => $g['updated_at'],
			];
		}

		// Preview compacto de cambios pendientes respecto a la revisión activa.
		$preview = $this->get_publish_preview();
		$pending = is_wp_error( $preview ) ? null : [
			'has_changes'         => $preview['has_changes'],
			'price_changed_count' => $preview['price_changed_count'],
			'enabled_count'       => count( $preview['availability_changes']['newly_enabled'] ),
			'blocked_count'       => count( $preview['availability_changes']['newly_blocked'] ),
			'draft_overrides'     => count( $drafts_map ),
			'groups_count'        => count( $ui_groups ),
		];

		return [
			'initialized'               => ( count( $zones ) > 0 && $active_rev !== null ),
			'zone_ids'                  => $zone_ids,
			'names'                     => $names,
			'rings'                     => $rings,
			'prices'                    => $prices_matrix,
			'drafts'                    => (object) $drafts_map,
			'outside'                   => $outside_indices,
			'minimum'                   => OnRoute_TR_Pricing_Engine::cents_to_number( $min_cents ),
			'groups'                    => $ui_groups,
			'published_revision'        => $published_meta,
			'published_matrix'          => (object) $published_matrix,
			'pending_summary'           => $pending,
		];
	}

	/**
	 * Guarda un borrador individual de tarifa (origin -> dest), validando que con el grupo del destino
	 * no quede negativa ni fuera de rango.
	 */
	public function save_draft_rate( int $origin_zone_id, int $dest_zone_id, $raw_amount, int $actor_id ) {
		$cents = OnRoute_TR_Pricing_Engine::parse_cents( $raw_amount );
		if ( $cents === null ) {
			return new WP_Error(
				'invalid_amount',
				'Escribe un importe en MXN con hasta dos decimales, por ejemplo 125.50.',
				[ 'status' => 422 ]
			);
		}

		$this->begin();
		try {
			$this->lock_state();
			$rate = $this->wpdb->get_row(
				$this->wpdb->prepare(
					"SELECT origin_zone_id, dest_zone_id, base_cents, draft_override_cents
					 FROM {$this->t['rates']}
					 WHERE origin_zone_id = %d AND dest_zone_id = %d
					 FOR UPDATE",
					$origin_zone_id,
					$dest_zone_id
				),
				ARRAY_A
			);

			if ( ! $rate ) {
				$this->rollback();
				return new WP_Error( 'route_not_found', 'La ruta indicada no existe.', [ 'status' => 404 ] );
			}

			$zones_by_id = $this->get_zones_by_id();
			$group       = $this->get_group_for_zone_locked( $dest_zone_id );
			$adjusted    = OnRoute_TR_Pricing_Engine::adjusted_cents( $cents, $group );

			if ( $adjusted < 0 || $adjusted > OnRoute_TR_Pricing_Engine::MAX_PRICE_CENTS ) {
				$this->rollback();
				$oname = $zones_by_id[ $origin_zone_id ]['geojson_name'] ?? ( '#' . $origin_zone_id );
				$dname = $zones_by_id[ $dest_zone_id ]['geojson_name'] ?? ( '#' . $dest_zone_id );
				return new WP_Error(
					'negative_rate',
					sprintf(
						'El borrador dejaría una tarifa fuera de rango en «%s → %s» (%s MXN con el ajuste del grupo «%s»).',
						$oname,
						$dname,
						OnRoute_TR_Pricing_Engine::format_mxn_from_cents( $adjusted ),
						$group ? $group['name'] : ''
					),
					[
						'status'          => 422,
						'origin_zone_id'  => $origin_zone_id,
						'origin_name'     => $oname,
						'dest_zone_id'    => $dest_zone_id,
						'dest_name'       => $dname,
						'resulting_cents' => $adjusted,
					]
				);
			}

			$now = gmdate( 'Y-m-d H:i:s' );
			$this->wpdb->query(
				$this->wpdb->prepare(
					"UPDATE {$this->t['rates']}
					 SET draft_override_cents = %d, updated_by = %d, updated_at = %s
					 WHERE origin_zone_id = %d AND dest_zone_id = %d",
					$cents,
					$actor_id,
					$now,
					$origin_zone_id,
					$dest_zone_id
				)
			);

			$this->log_audit( $actor_id, 'rate_draft', [
				'origin_zone_id' => $origin_zone_id,
				'dest_zone_id'   => $dest_zone_id,
				'draft_cents'    => $cents,
			] );

			$this->commit();

			return [
				'origin_zone_id'  => $origin_zone_id,
				'dest_zone_id'    => $dest_zone_id,
				'base_mxn'        => OnRoute_TR_Pricing_Engine::cents_to_number( (int) $rate['base_cents'] ),
				'draft_mxn'       => OnRoute_TR_Pricing_Engine::cents_to_number( $cents ),
				'adjusted_mxn'    => OnRoute_TR_Pricing_Engine::cents_to_number( $adjusted ),
			];
		} catch ( \Throwable $e ) {
			$this->rollback();
			return new WP_Error( 'db_error', 'No se pudo guardar el borrador: ' . $e->getMessage(), [ 'status' => 500 ] );
		}
	}

	/**
	 * Descarta un borrador individual, validando que volver a la tarifa base no produzca tarifa negativa con el grupo actual.
	 */
	public function discard_draft_rate( int $origin_zone_id, int $dest_zone_id, int $actor_id ) {
		$this->begin();
		try {
			$this->lock_state();
			$rate = $this->wpdb->get_row(
				$this->wpdb->prepare(
					"SELECT origin_zone_id, dest_zone_id, base_cents, draft_override_cents
					 FROM {$this->t['rates']}
					 WHERE origin_zone_id = %d AND dest_zone_id = %d
					 FOR UPDATE",
					$origin_zone_id,
					$dest_zone_id
				),
				ARRAY_A
			);

			if ( ! $rate ) {
				$this->rollback();
				return new WP_Error( 'route_not_found', 'La ruta indicada no existe.', [ 'status' => 404 ] );
			}

			$zones_by_id = $this->get_zones_by_id();
			$group       = $this->get_group_for_zone_locked( $dest_zone_id );
			$adjusted    = OnRoute_TR_Pricing_Engine::adjusted_cents( (int) $rate['base_cents'], $group );

			if ( $adjusted < 0 ) {
				$this->rollback();
				$oname = $zones_by_id[ $origin_zone_id ]['geojson_name'] ?? ( '#' . $origin_zone_id );
				$dname = $zones_by_id[ $dest_zone_id ]['geojson_name'] ?? ( '#' . $dest_zone_id );
				return new WP_Error(
					'negative_rate',
					sprintf(
						'No se puede descartar el borrador porque la tarifa base en «%s → %s» quedaría negativa (%s MXN) con el grupo «%s».',
						$oname,
						$dname,
						OnRoute_TR_Pricing_Engine::format_mxn_from_cents( $adjusted ),
						$group ? $group['name'] : ''
					),
					[
						'status'          => 422,
						'origin_zone_id'  => $origin_zone_id,
						'origin_name'     => $oname,
						'dest_zone_id'    => $dest_zone_id,
						'dest_name'       => $dname,
						'resulting_cents' => $adjusted,
					]
				);
			}

			$now = gmdate( 'Y-m-d H:i:s' );
			$this->wpdb->query(
				$this->wpdb->prepare(
					"UPDATE {$this->t['rates']}
					 SET draft_override_cents = NULL, updated_by = %d, updated_at = %s
					 WHERE origin_zone_id = %d AND dest_zone_id = %d",
					$actor_id,
					$now,
					$origin_zone_id,
					$dest_zone_id
				)
			);

			$this->log_audit( $actor_id, 'rate_draft_discard', [
				'origin_zone_id' => $origin_zone_id,
				'dest_zone_id'   => $dest_zone_id,
			] );

			$this->commit();

			return [
				'origin_zone_id' => $origin_zone_id,
				'dest_zone_id'   => $dest_zone_id,
				'discarded'      => true,
			];
		} catch ( \Throwable $e ) {
			$this->rollback();
			return new WP_Error( 'db_error', 'No se pudo descartar el borrador: ' . $e->getMessage(), [ 'status' => 500 ] );
		}
	}

	private function get_group_for_zone_locked( int $zone_id ): ?array {
		$row = $this->wpdb->get_row(
			$this->wpdb->prepare(
				"SELECT g.id, g.name, g.action, g.unit, g.value_int, g.version
				 FROM {$this->t['group_zones']} gz
				 INNER JOIN {$this->t['groups']} g ON g.id = gz.group_id
				 WHERE gz.zone_id = %d
				 LIMIT 1",
				$zone_id
			),
			ARRAY_A
		);
		return is_array( $row ) ? $row : null;
	}

	/**
	 * Crea o actualiza un grupo con bloqueo transaccional real (InnoDB FOR UPDATE + PK(zone_id)).
	 * Si dos personas asignan la misma zona simultáneamente, la segunda recibe 409 Conflict
	 * identificando el nombre exacto del grupo propietario.
	 */
	public function save_group( ?int $group_id, array $payload, int $actor_id ) {
		$name   = trim( (string) ( $payload['name'] ?? '' ) );
		$action = (string) ( $payload['action'] ?? '' );
		$unit   = (string) ( $payload['unit'] ?? '' );

		if ( $name === '' || mb_strlen( $name, 'UTF-8' ) > 64 ) {
			return new WP_Error( 'invalid_name', 'Escribe un nombre válido para el grupo (máximo 64 caracteres).', [ 'status' => 422 ] );
		}
		if ( ! in_array( $action, [ 'discount', 'increase' ], true ) ) {
			return new WP_Error( 'invalid_action', 'Tipo de ajuste inválido (use discount o increase).', [ 'status' => 422 ] );
		}
		if ( ! in_array( $unit, [ 'percent', 'amount' ], true ) ) {
			return new WP_Error( 'invalid_unit', 'Unidad inválida (use percent o amount).', [ 'status' => 422 ] );
		}

		if ( isset( $payload['value_int'] ) && is_numeric( $payload['value_int'] ) && ! isset( $payload['value_raw'] ) ) {
			$value_int = (int) $payload['value_int'];
		} else {
			$raw_val   = $payload['value_raw'] ?? ( isset( $payload['value'] ) ? (string) $payload['value'] : '' );
			$value_int = ( $unit === 'percent' )
				? OnRoute_TR_Pricing_Engine::parse_basis_points( $raw_val )
				: OnRoute_TR_Pricing_Engine::parse_cents( $raw_val );
		}

		if ( $value_int === null || $value_int < 1 ) {
			return new WP_Error(
				'invalid_value',
				'Escribe un valor mayor a cero. Los descuentos porcentuales admiten hasta 100%.',
				[ 'status' => 422 ]
			);
		}
		if ( $action === 'discount' && $unit === 'percent' && $value_int > 10000 ) {
			return new WP_Error(
				'invalid_percent',
				'Los descuentos porcentuales admiten hasta 100%.',
				[ 'status' => 422 ]
			);
		}
		if ( $value_int > OnRoute_TR_Pricing_Engine::MAX_PRICE_CENTS ) {
			return new WP_Error( 'invalid_value', 'El valor del ajuste excede el límite permitido.', [ 'status' => 422 ] );
		}

		$raw_zone_ids = $payload['zone_ids'] ?? [];
		if ( ! is_array( $raw_zone_ids ) ) {
			return new WP_Error( 'invalid_zones', 'Lista de zonas inválida.', [ 'status' => 422 ] );
		}
		$zone_ids = array_values( array_unique( array_map( 'intval', $raw_zone_ids ) ) );
		sort( $zone_ids );

		$expected_version = isset( $payload['version'] ) ? (int) $payload['version'] : null;
		$name_normalized  = OnRoute_TR_Pricing_Engine::normalize_text( $name );

		$this->begin();
		try {
			$this->lock_state();
			// 1. Verificar existencia y versión optimista del grupo si es actualización.
			$existing_group = null;
			if ( $group_id !== null ) {
				$existing_group = $this->wpdb->get_row(
					$this->wpdb->prepare(
						"SELECT * FROM {$this->t['groups']} WHERE id = %d FOR UPDATE",
						$group_id
					),
					ARRAY_A
				);
				if ( ! $existing_group ) {
					$this->rollback();
					return new WP_Error( 'group_not_found', 'El grupo ya no existe.', [ 'status' => 404 ] );
				}
				if ( $expected_version !== null && (int) $existing_group['version'] !== $expected_version ) {
					$this->rollback();
					return new WP_Error(
						'group_version_conflict',
						'Otro administrador modificó este grupo mientras lo editabas. Recarga para ver la versión más reciente.',
						[
							'status'          => 409,
							'current_version' => (int) $existing_group['version'],
						]
					);
				}
			}

			// 2. Validar nombre único normalizado (bloqueando fila si existe).
			$dup = $this->wpdb->get_row(
				$this->wpdb->prepare(
					"SELECT id, name FROM {$this->t['groups']} WHERE name_normalized = %s FOR UPDATE",
					$name_normalized
				),
				ARRAY_A
			);
			if ( $dup && ( $group_id === null || (int) $dup['id'] !== $group_id ) ) {
				$this->rollback();
				return new WP_Error( 'duplicate_group_name', 'Ya existe un grupo con ese nombre.', [ 'status' => 409 ] );
			}

			// 3. Bloquear en orden determinista (id ASC) las zonas solicitadas para serializar asignaciones concurrentes.
			$zones_by_id = $this->get_zones_by_id();
			if ( ! empty( $zone_ids ) ) {
				foreach ( $zone_ids as $zid ) {
					if ( ! isset( $zones_by_id[ $zid ] ) ) {
						$this->rollback();
						return new WP_Error( 'invalid_zone', 'Una de las zonas seleccionadas no existe.', [ 'status' => 422 ] );
					}
				}
				$in_list = implode( ',', $zone_ids );
				$this->wpdb->get_results( "SELECT id FROM {$this->t['zones']} WHERE id IN ({$in_list}) ORDER BY id ASC FOR UPDATE" );

				// 4. Comprobar exclusividad dentro de la transacción con bloqueo.
				$conflict = $this->wpdb->get_row(
					"SELECT gz.zone_id, gz.group_id, g.name AS owner_group_name, z.geojson_name AS zone_name
					 FROM {$this->t['group_zones']} gz
					 INNER JOIN {$this->t['groups']} g ON g.id = gz.group_id
					 INNER JOIN {$this->t['zones']} z ON z.id = gz.zone_id
					 WHERE gz.zone_id IN ({$in_list})" . ( $group_id !== null ? $this->wpdb->prepare( ' AND gz.group_id != %d', $group_id ) : '' ) . '
					 ORDER BY gz.zone_id ASC
					 LIMIT 1
					 FOR UPDATE',
					ARRAY_A
				);
				if ( $conflict ) {
					$this->rollback();
					return new WP_Error(
						'zone_already_assigned',
						sprintf(
							'%s ya pertenece a «%s». Quítala de ese grupo para añadirla aquí.',
							$conflict['zone_name'],
							$conflict['owner_group_name']
						),
						[
							'status'           => 409,
							'zone_id'          => (int) $conflict['zone_id'],
							'zone_name'        => (string) $conflict['zone_name'],
							'owner_group_id'   => (int) $conflict['group_id'],
							'owner_group_name' => (string) $conflict['owner_group_name'],
						]
					);
				}
			}

			// 5. Validar que ninguna tarifa hacia esas zonas (incluyendo A -> A) quede negativa ni fuera de rango.
			$proposed = [
				'name'      => $name,
				'action'    => $action,
				'unit'      => $unit,
				'value_int' => $value_int,
				'zone_ids'  => $zone_ids,
			];
			$rates_map = $this->get_rates_map();
			$invalid   = OnRoute_TR_Pricing_Engine::find_invalid_route_for_group( $proposed, $zones_by_id, $rates_map );
			if ( $invalid !== null ) {
				$this->rollback();
				return new WP_Error(
					'negative_rate',
					sprintf(
						'El ajuste dejaría una tarifa negativa en «%s → %s» (base %s MXN → %s MXN). Revisa el valor del ajuste.',
						$invalid['origin_name'],
						$invalid['dest_name'],
						OnRoute_TR_Pricing_Engine::format_mxn_from_cents( (int) $invalid['effective_base_cents'] ),
						OnRoute_TR_Pricing_Engine::format_mxn_from_cents( (int) $invalid['resulting_cents'] )
					),
					[
						'status'               => 422,
						'origin_zone_id'       => $invalid['origin_zone_id'],
						'origin_name'          => $invalid['origin_name'],
						'dest_zone_id'         => $invalid['dest_zone_id'],
						'dest_name'            => $invalid['dest_name'],
						'effective_base_cents' => $invalid['effective_base_cents'],
						'resulting_cents'      => $invalid['resulting_cents'],
						'is_same_zone'         => $invalid['is_same_zone'],
					]
				);
			}

			// 6. Persistir grupo y membresías.
			$now = gmdate( 'Y-m-d H:i:s' );
			if ( $group_id === null ) {
				$ok = $this->wpdb->query(
					$this->wpdb->prepare(
						"INSERT INTO {$this->t['groups']} (name, name_normalized, action, unit, value_int, version, updated_by, updated_at)
						 VALUES (%s, %s, %s, %s, %d, 1, %d, %s)",
						$name,
						$name_normalized,
						$action,
						$unit,
						$value_int,
						$actor_id,
						$now
					)
				);
				if ( $ok === false ) {
					$err = $this->wpdb->last_error;
					$this->rollback();
					if ( stripos( $err, 'Duplicate' ) !== false ) {
						return new WP_Error( 'duplicate_group_name', 'Ya existe un grupo con ese nombre.', [ 'status' => 409 ] );
					}
					return new WP_Error( 'db_error', 'Error al crear grupo: ' . $err, [ 'status' => 500 ] );
				}
				$group_id    = (int) $this->wpdb->insert_id;
				$new_version = 1;
			} else {
				$new_version = (int) $existing_group['version'] + 1;
				$ok          = $this->wpdb->query(
					$this->wpdb->prepare(
						"UPDATE {$this->t['groups']}
						 SET name = %s, name_normalized = %s, action = %s, unit = %s, value_int = %d, version = %d, updated_by = %d, updated_at = %s
						 WHERE id = %d",
						$name,
						$name_normalized,
						$action,
						$unit,
						$value_int,
						$new_version,
						$actor_id,
						$now,
						$group_id
					)
				);
				if ( $ok === false ) {
					$err = $this->wpdb->last_error;
					$this->rollback();
					return new WP_Error( 'db_error', 'Error al actualizar grupo: ' . $err, [ 'status' => 500 ] );
				}
				// Reemplazar membresías actuales del grupo.
				$this->wpdb->query(
					$this->wpdb->prepare(
						"DELETE FROM {$this->t['group_zones']} WHERE group_id = %d",
						$group_id
					)
				);
			}

			foreach ( $zone_ids as $zid ) {
				$ins = $this->wpdb->query(
					$this->wpdb->prepare(
						"INSERT INTO {$this->t['group_zones']} (zone_id, group_id, assigned_by, assigned_at)
						 VALUES (%d, %d, %d, %s)",
						$zid,
						$group_id,
						$actor_id,
						$now
					)
				);
				if ( $ins === false ) {
					// Respaldo duro a nivel PK(zone_id) ante cualquier condición de carrera extrema.
					$this->rollback();
					$owner = $this->wpdb->get_row(
						$this->wpdb->prepare(
							"SELECT gz.zone_id, gz.group_id, g.name AS owner_group_name, z.geojson_name AS zone_name
							 FROM {$this->t['group_zones']} gz
							 INNER JOIN {$this->t['groups']} g ON g.id = gz.group_id
							 INNER JOIN {$this->t['zones']} z ON z.id = gz.zone_id
							 WHERE gz.zone_id = %d LIMIT 1",
							$zid
						),
						ARRAY_A
					);
					if ( $owner ) {
						return new WP_Error(
							'zone_already_assigned',
							sprintf(
								'%s ya pertenece a «%s». Quítala de ese grupo para añadirla aquí.',
								$owner['zone_name'],
								$owner['owner_group_name']
							),
							[
								'status'           => 409,
								'zone_id'          => (int) $owner['zone_id'],
								'zone_name'        => (string) $owner['zone_name'],
								'owner_group_id'   => (int) $owner['group_id'],
								'owner_group_name' => (string) $owner['owner_group_name'],
							]
						);
					}
					return new WP_Error( 'db_error', 'Error al asignar zona al grupo.', [ 'status' => 500 ] );
				}
			}

			$this->log_audit( $actor_id, 'group_save', [
				'group_id'  => $group_id,
				'name'      => $name,
				'action'    => $action,
				'unit'      => $unit,
				'value_int' => $value_int,
				'zone_ids'  => $zone_ids,
				'version'   => $new_version,
			] );

			$this->commit();

			return [
				'id'         => $group_id,
				'name'       => $name,
				'action'     => $action,
				'unit'       => $unit,
				'value'      => $value_int,
				'value_int'  => $value_int,
				'version'    => $new_version,
				'zone_ids'   => $zone_ids,
				'updated_at' => $now,
			];
		} catch ( \Throwable $e ) {
			$this->rollback();
			return new WP_Error( 'db_error', 'No se pudo guardar el grupo: ' . $e->getMessage(), [ 'status' => 500 ] );
		}
	}

	public function delete_group( int $group_id, int $actor_id ) {
		$this->begin();
		try {
			$this->lock_state();
			$existing = $this->wpdb->get_row(
				$this->wpdb->prepare(
					"SELECT id, name FROM {$this->t['groups']} WHERE id = %d FOR UPDATE",
					$group_id
				),
				ARRAY_A
			);
			if ( ! $existing ) {
				$this->rollback();
				return new WP_Error( 'group_not_found', 'El grupo no existe.', [ 'status' => 404 ] );
			}

			$this->wpdb->query( $this->wpdb->prepare( "DELETE FROM {$this->t['group_zones']} WHERE group_id = %d", $group_id ) );
			$this->wpdb->query( $this->wpdb->prepare( "DELETE FROM {$this->t['groups']} WHERE id = %d", $group_id ) );

			$this->log_audit( $actor_id, 'group_delete', [
				'group_id' => $group_id,
				'name'     => $existing['name'],
			] );

			$this->commit();
			return [ 'deleted' => true, 'id' => $group_id ];
		} catch ( \Throwable $e ) {
			$this->rollback();
			return new WP_Error( 'db_error', 'No se pudo eliminar el grupo: ' . $e->getMessage(), [ 'status' => 500 ] );
		}
	}

	/**
	 * Calcula una huella determinista del borrador actual + la revisión pública de referencia
	 * para vincular la confirmación de publicación exactamente a lo que revisó el administrador.
	 */
	public function compute_preview_token( ?int $active_revision_id, int $min_cents, array $rates_map, array $groups ): string {
		$overrides = [];
		foreach ( $rates_map as $oid => $dests ) {
			foreach ( $dests as $did => $r ) {
				if ( $r['draft_override_cents'] !== null ) {
					$overrides[ $oid . ':' . $did ] = (int) $r['draft_override_cents'];
				}
			}
		}
		ksort( $overrides, SORT_STRING );

		$norm_groups = [];
		foreach ( $groups as $g ) {
			$zids = array_map( 'intval', $g['zone_ids'] ?? [] );
			sort( $zids );
			$norm_groups[] = [
				'id'        => (int) $g['id'],
				'version'   => (int) ( $g['version'] ?? 1 ),
				'name'      => (string) $g['name'],
				'action'    => (string) $g['action'],
				'unit'      => (string) $g['unit'],
				'value_int' => (int) $g['value_int'],
				'zone_ids'  => $zids,
			];
		}
		usort( $norm_groups, fn( $a, $b ) => $a['id'] <=> $b['id'] );

		$canonical = wp_json_encode( [
			'active_revision_id'      => $active_revision_id,
			'min_outside_tulum_cents' => $min_cents,
			'draft_overrides'         => $overrides,
			'groups'                  => $norm_groups,
		], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES );

		return hash( 'sha256', (string) $canonical );
	}

	/**
	 * Previsualización previa a publicar: lista exacta de rutas que se habilitarían o bloquearían
	 * al cruzar el mínimo de $1,400 MXN para orígenes fuera de Tulum, más conteo de cambios de precio
	 * y un token verificable de la versión revisada (borrador + revisión pública de referencia).
	 */
	public function get_publish_preview() {
		$zones     = $this->get_zones_ordered();
		$state     = $this->get_state_row();
		$min_cents = (int) $state['min_outside_tulum_cents'];
		$rates_map = $this->get_rates_map();
		$groups    = $this->get_groups_with_zones();
		$groups_dz = [];
		foreach ( $groups as $g ) {
			foreach ( $g['zone_ids'] as $zid ) {
				$groups_dz[ (int) $zid ] = $g;
			}
		}

		$draft_eval = OnRoute_TR_Pricing_Engine::build_effective_snapshot( $zones, $rates_map, $groups_dz, $min_cents );
		if ( isset( $draft_eval['error'] ) ) {
			$err = $draft_eval['error'];
			return new WP_Error(
				'negative_rate',
				sprintf(
					'Existe una tarifa fuera de rango en «%s → %s» (%s MXN). Corrige el borrador antes de publicar.',
					$err['origin_name'],
					$err['dest_name'],
					OnRoute_TR_Pricing_Engine::format_mxn_from_cents( (int) $err['resulting_cents'] )
				),
				[ 'status' => 422, 'route' => $err ]
			);
		}

		$active_rev    = $this->get_active_revision();
		$active_rev_id = $active_rev ? (int) $active_rev['id'] : null;
		$pub_routes    = [];
		if ( $active_rev ) {
			$pub_routes = $this->rebuild_routes_status_from_revision( $active_rev, $zones, $rates_map );
		}

		$diff          = OnRoute_TR_Pricing_Engine::diff_snapshots( $pub_routes, $draft_eval['routes_status'] );
		$preview_token = $this->compute_preview_token( $active_rev_id, $min_cents, $rates_map, $groups );

		return [
			'preview_token'        => $preview_token,
			'active_revision_id'   => $active_rev_id,
			'active_version'       => $active_rev ? (int) $active_rev['version_number'] : 0,
			'next_quotable_count'  => $draft_eval['quotable_count'],
			'next_blocked_count'   => $draft_eval['blocked_count'],
			'minimum_outside_mxn'  => $draft_eval['minimum_outside_tulum_mxn'],
			'has_changes'          => $diff['has_changes'],
			'price_changed_count'  => $diff['price_changed_count'],
			'price_changed_sample' => $diff['price_changed_sample'],
			'availability_changes' => [
				'newly_enabled' => $diff['newly_enabled'],
				'newly_blocked' => $diff['newly_blocked'],
			],
		];
	}

	/**
	 * Reconstruye el mapa de rutas/precios finales de una revisión guardada para comparar diffs exactos.
	 */
	private function rebuild_routes_status_from_revision( array $revision_row, array $zones, array $current_rates_map ): array {
		$rules     = json_decode( (string) $revision_row['rules_snapshot_json'], true ) ?: [];
		$min_cents = (int) $revision_row['min_outside_tulum_cents'];

		// Reconstruir mapa de tarifas usando los overrides guardados en esa revisión.
		$overrides = $rules['draft_overrides'] ?? [];
		$rates     = [];
		foreach ( $current_rates_map as $oid => $dests ) {
			foreach ( $dests as $did => $r ) {
				$k                 = $oid . ':' . $did;
				$rates[ $oid ][ $did ] = [
					'base_cents'           => isset( $rules['base_rates'][ $k ] ) ? (int) $rules['base_rates'][ $k ] : (int) $r['base_cents'],
					'draft_override_cents' => array_key_exists( $k, $overrides ) ? (int) $overrides[ $k ] : null,
				];
			}
		}

		$groups_by_dest = [];
		foreach ( ( $rules['groups'] ?? [] ) as $g ) {
			foreach ( ( $g['zone_ids'] ?? [] ) as $zid ) {
				$groups_by_dest[ (int) $zid ] = $g;
			}
		}

		$eval = OnRoute_TR_Pricing_Engine::build_effective_snapshot( $zones, $rates, $groups_by_dest, $min_cents );
		return $eval['routes_status'] ?? [];
	}

	/**
	 * Publica el borrador actual como nueva revisión inmutable vN+1 y actualiza caché sincronizada.
	 * Verifica atómicamente dentro de la misma transacción InnoDB que el borrador y la revisión pública
	 * de referencia coincidan con la previsualización revisada (preview_token). Si cambiaron, responde 409.
	 */
	public function publish_draft(
		string $note,
		int $actor_id,
		?string $expected_preview_token = null,
		?int $expected_active_revision_id = null,
		bool $is_initial_import = false
	) {
		$note = mb_substr( trim( $note ), 0, 255, 'UTF-8' );

		if ( ! $is_initial_import && ( ! is_string( $expected_preview_token ) || trim( $expected_preview_token ) === '' ) ) {
			return new WP_Error(
				'preview_required',
				'Debes generar una previsualización antes de confirmar la publicación.',
				[ 'status' => 422 ]
			);
		}

		$this->begin();
		try {
			$state = $this->wpdb->get_row( "SELECT * FROM {$this->t['state']} WHERE id = 1 FOR UPDATE", ARRAY_A );
			if ( ! $state ) {
				$this->rollback();
				return new WP_Error( 'not_initialized', 'El tabulador no está inicializado.', [ 'status' => 409 ] );
			}
			$current_active_rev_id = $state['active_revision_id'] !== null ? (int) $state['active_revision_id'] : null;
			$min_cents             = (int) $state['min_outside_tulum_cents'];

			// Bloquear tablas editables dentro de la misma transacción para garantizar consistencia de la verificación.
			$zones = $this->get_zones_ordered();
			$rate_rows = $this->wpdb->get_results(
				"SELECT origin_zone_id, dest_zone_id, base_cents, draft_override_cents FROM {$this->t['rates']} FOR UPDATE",
				ARRAY_A
			);
			$rates_map = [];
			foreach ( (array) $rate_rows as $r ) {
				$rates_map[ (int) $r['origin_zone_id'] ][ (int) $r['dest_zone_id'] ] = [
					'base_cents'           => (int) $r['base_cents'],
					'draft_override_cents' => $r['draft_override_cents'] !== null ? (int) $r['draft_override_cents'] : null,
				];
			}

			$group_rows = $this->wpdb->get_results(
				"SELECT id, name, name_normalized, action, unit, value_int, version, updated_by, updated_at
				 FROM {$this->t['groups']}
				 ORDER BY id ASC
				 FOR UPDATE",
				ARRAY_A
			);
			$member_rows = $this->wpdb->get_results(
				"SELECT group_id, zone_id FROM {$this->t['group_zones']} ORDER BY zone_id ASC FOR UPDATE",
				ARRAY_A
			);
			$by_group = [];
			foreach ( (array) $member_rows as $m ) {
				$by_group[ (int) $m['group_id'] ][] = (int) $m['zone_id'];
			}
			$groups    = [];
			$groups_dz = [];
			foreach ( (array) $group_rows as $g ) {
				$gid  = (int) $g['id'];
				$item = [
					'id'         => $gid,
					'name'       => (string) $g['name'],
					'action'     => (string) $g['action'],
					'unit'       => (string) $g['unit'],
					'value_int'  => (int) $g['value_int'],
					'version'    => (int) $g['version'],
					'zone_ids'   => $by_group[ $gid ] ?? [],
					'updated_by' => (int) $g['updated_by'],
					'updated_at' => (string) $g['updated_at'],
				];
				$groups[] = $item;
				foreach ( $item['zone_ids'] as $zid ) {
					$groups_dz[ (int) $zid ] = $item;
				}
			}

			if ( ! $is_initial_import ) {
				$current_token = $this->compute_preview_token( $current_active_rev_id, $min_cents, $rates_map, $groups );
				$rev_mismatch  = ( $expected_active_revision_id !== null && $current_active_rev_id !== $expected_active_revision_id );
				if ( $rev_mismatch || ! hash_equals( $current_token, trim( (string) $expected_preview_token ) ) ) {
					$this->rollback();
					return new WP_Error(
						'publish_preview_stale',
						'El borrador o la revisión pública activa cambiaron desde que abriste la previsualización. Genera una nueva previsualización para revisar los cambios vigentes antes de publicar.',
						[
							'status'                     => 409,
							'expected_preview_token'     => $expected_preview_token,
							'current_preview_token'      => $current_token,
							'expected_active_revision_id'=> $expected_active_revision_id,
							'current_active_revision_id' => $current_active_rev_id,
						]
					);
				}
			}

			$eval = OnRoute_TR_Pricing_Engine::build_effective_snapshot( $zones, $rates_map, $groups_dz, $min_cents );
			if ( isset( $eval['error'] ) ) {
				$this->rollback();
				$err = $eval['error'];
				return new WP_Error(
					'negative_rate',
					sprintf(
						'No se puede publicar: tarifa fuera de rango en «%s → %s» (%s MXN).',
						$err['origin_name'],
						$err['dest_name'],
						OnRoute_TR_Pricing_Engine::format_mxn_from_cents( (int) $err['resulting_cents'] )
					),
					[ 'status' => 422, 'route' => $err ]
				);
			}

			$draft_overrides = [];
			foreach ( $rates_map as $oid => $dests ) {
				foreach ( $dests as $did => $r ) {
					if ( $r['draft_override_cents'] !== null ) {
						$draft_overrides[ $oid . ':' . $did ] = (int) $r['draft_override_cents'];
					}
				}
			}

			$rules_snapshot = [
				'min_outside_tulum_cents' => $min_cents,
				'draft_overrides'         => $draft_overrides,
				'groups'                  => array_map( function ( $g ) {
					return [
						'name'      => $g['name'],
						'action'    => $g['action'],
						'unit'      => $g['unit'],
						'value_int' => $g['value_int'],
						'zone_ids'  => $g['zone_ids'],
					];
				}, $groups ),
			];

			$effective_payload = [
				'matrix_public'             => $eval['matrix_public'],
				'tulum_base_zones'          => $eval['tulum_base_zones'],
				'minimum_outside_tulum_mxn' => $eval['minimum_outside_tulum_mxn'],
			];

			$effective_json = wp_json_encode( $effective_payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES );
			$rules_json     = wp_json_encode( $rules_snapshot, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES );
			$checksum       = hash( 'sha256', $effective_json );

			$max_ver     = (int) $this->wpdb->get_var( "SELECT COALESCE(MAX(version_number), 0) FROM {$this->t['revisions']} FOR UPDATE" );
			$next_ver    = $max_ver + 1;
			$now         = gmdate( 'Y-m-d H:i:s' );

			$this->wpdb->query(
				$this->wpdb->prepare(
					"INSERT INTO {$this->t['revisions']}
					 (version_number, note, min_outside_tulum_cents, rules_snapshot_json, effective_matrix_json, quotable_count, blocked_count, checksum_sha256, reverted_from_revision_id, published_by, published_at)
					 VALUES (%d, %s, %d, %s, %s, %d, %d, %s, NULL, %d, %s)",
					$next_ver,
					$note,
					$min_cents,
					$rules_json,
					$effective_json,
					$eval['quotable_count'],
					$eval['blocked_count'],
					$checksum,
					$actor_id,
					$now
				)
			);
			$rev_id = (int) $this->wpdb->insert_id;

			$this->wpdb->query(
				$this->wpdb->prepare(
					"UPDATE {$this->t['state']} SET active_revision_id = %d, updated_at = %s WHERE id = 1",
					$rev_id,
					$now
				)
			);

			$this->log_audit( $actor_id, 'publish', [
				'revision_id'    => $rev_id,
				'version_number' => $next_ver,
				'quotable_count' => $eval['quotable_count'],
				'blocked_count'  => $eval['blocked_count'],
				'checksum'       => $checksum,
				'note'           => $note,
			] );

			$this->commit();

			$rev_row = $this->wpdb->get_row(
				$this->wpdb->prepare( "SELECT * FROM {$this->t['revisions']} WHERE id = %d LIMIT 1", $rev_id ),
				ARRAY_A
			);
			$cache_written = $rev_row ? OnRoute_TR_Publisher::write_cache_for_revision( $rev_row ) : false;

			return [
				'revision_id'    => $rev_id,
				'version_number' => $next_ver,
				'note'           => $note,
				'published_at'   => $now,
				'quotable_count' => $eval['quotable_count'],
				'blocked_count'  => $eval['blocked_count'],
				'checksum'       => $checksum,
				'cache_written'  => $cache_written,
			];
		} catch ( \Throwable $e ) {
			$this->rollback();
			return new WP_Error( 'db_error', 'No se pudo publicar: ' . $e->getMessage(), [ 'status' => 500 ] );
		}
	}

	/**
	 * Lista el historial de revisiones publicadas (más reciente primero).
	 */
	public function list_revisions(): array {
		$state      = $this->get_state_row();
		$active_id  = $state['active_revision_id'] !== null ? (int) $state['active_revision_id'] : 0;

		$rows = $this->wpdb->get_results(
			"SELECT r.id, r.version_number, r.note, r.min_outside_tulum_cents, r.quotable_count, r.blocked_count,
			        r.checksum_sha256, r.reverted_from_revision_id, r.published_by, r.published_at,
			        src.version_number AS reverted_from_version, r.rules_snapshot_json
			 FROM {$this->t['revisions']} r
			 LEFT JOIN {$this->t['revisions']} src ON src.id = r.reverted_from_revision_id
			 ORDER BY r.version_number DESC",
			ARRAY_A
		);

		$out = [];
		foreach ( (array) $rows as $r ) {
			$rules = json_decode( (string) $r['rules_snapshot_json'], true ) ?: [];
			$out[] = [
				'id'                        => (int) $r['id'],
				'version_number'            => (int) $r['version_number'],
				'is_active'                 => ( (int) $r['id'] === $active_id ),
				'note'                      => (string) $r['note'],
				'minimum_outside_mxn'       => OnRoute_TR_Pricing_Engine::cents_to_number( (int) $r['min_outside_tulum_cents'] ),
				'quotable_count'            => (int) $r['quotable_count'],
				'blocked_count'             => (int) $r['blocked_count'],
				'draft_overrides_count'     => count( $rules['draft_overrides'] ?? [] ),
				'groups_count'              => count( $rules['groups'] ?? [] ),
				'checksum'                  => (string) $r['checksum_sha256'],
				'reverted_from_revision_id' => $r['reverted_from_revision_id'] !== null ? (int) $r['reverted_from_revision_id'] : null,
				'reverted_from_version'     => $r['reverted_from_version'] !== null ? (int) $r['reverted_from_version'] : null,
				'published_by'              => (int) $r['published_by'],
				'published_by_name'         => self::resolve_user_name( (int) $r['published_by'] ),
				'published_at'              => (string) $r['published_at'],
			];
		}
		return $out;
	}

	/**
	 * Revierte ÚNICAMENTE la revisión pública creando una nueva revisión vN+1 a partir de $target_revision_id.
	 * Conserva intacto el borrador de trabajo actual (Decisión #3).
	 */
	public function revert_public_revision( int $target_revision_id, string $note, int $actor_id ) {
		$this->begin();
		try {
			$state = $this->wpdb->get_row( "SELECT * FROM {$this->t['state']} WHERE id = 1 FOR UPDATE", ARRAY_A );
			if ( ! $state ) {
				$this->rollback();
				return new WP_Error( 'not_initialized', 'El tabulador no está inicializado.', [ 'status' => 409 ] );
			}

			$target = $this->wpdb->get_row(
				$this->wpdb->prepare( "SELECT * FROM {$this->t['revisions']} WHERE id = %d LIMIT 1", $target_revision_id ),
				ARRAY_A
			);
			if ( ! $target ) {
				$this->rollback();
				return new WP_Error( 'revision_not_found', 'La revisión destino no existe.', [ 'status' => 404 ] );
			}

			$max_ver     = (int) $this->wpdb->get_var( "SELECT COALESCE(MAX(version_number), 0) FROM {$this->t['revisions']} FOR UPDATE" );
			$next_ver    = $max_ver + 1;
			$now         = gmdate( 'Y-m-d H:i:s' );
			$final_note  = trim( $note ) !== ''
				? mb_substr( trim( $note ), 0, 255, 'UTF-8' )
				: sprintf( 'Reversión pública a v%d', (int) $target['version_number'] );

			$this->wpdb->query(
				$this->wpdb->prepare(
					"INSERT INTO {$this->t['revisions']}
					 (version_number, note, min_outside_tulum_cents, rules_snapshot_json, effective_matrix_json, quotable_count, blocked_count, checksum_sha256, reverted_from_revision_id, published_by, published_at)
					 VALUES (%d, %s, %d, %s, %s, %d, %d, %s, %d, %d, %s)",
					$next_ver,
					$final_note,
					(int) $target['min_outside_tulum_cents'],
					$target['rules_snapshot_json'],
					$target['effective_matrix_json'],
					(int) $target['quotable_count'],
					(int) $target['blocked_count'],
					$target['checksum_sha256'],
					(int) $target['id'],
					$actor_id,
					$now
				)
			);
			$new_rev_id = (int) $this->wpdb->insert_id;

			$this->wpdb->query(
				$this->wpdb->prepare(
					"UPDATE {$this->t['state']} SET active_revision_id = %d, updated_at = %s WHERE id = 1",
					$new_rev_id,
					$now
				)
			);

			$this->log_audit( $actor_id, 'revert', [
				'new_revision_id'    => $new_rev_id,
				'new_version_number' => $next_ver,
				'target_revision_id' => (int) $target['id'],
				'target_version'     => (int) $target['version_number'],
				'draft_preserved'    => true,
			] );

			$this->commit();

			$new_rev_row   = $this->wpdb->get_row( $this->wpdb->prepare( "SELECT * FROM {$this->t['revisions']} WHERE id = %d LIMIT 1", $new_rev_id ), ARRAY_A );
			$cache_written = $new_rev_row ? OnRoute_TR_Publisher::write_cache_for_revision( $new_rev_row ) : false;

			return [
				'revision_id'               => $new_rev_id,
				'version_number'            => $next_ver,
				'reverted_from_revision_id' => (int) $target['id'],
				'reverted_from_version'     => (int) $target['version_number'],
				'checksum'                  => (string) $target['checksum_sha256'],
				'quotable_count'            => (int) $target['quotable_count'],
				'blocked_count'             => (int) $target['blocked_count'],
				'draft_preserved'           => true,
				'cache_written'             => $cache_written,
			];
		} catch ( \Throwable $e ) {
			$this->rollback();
			return new WP_Error( 'db_error', 'No se pudo revertir la revisión: ' . $e->getMessage(), [ 'status' => 500 ] );
		}
	}

	/**
	 * Acción SEPARADA (Decisión #3): carga las reglas/overrides de una revisión al borrador de trabajo
	 * sin publicar todavía ni cambiar la revisión pública activa.
	 */
	public function restore_draft_from_revision( int $target_revision_id, int $actor_id ) {
		$this->begin();
		try {
			$this->lock_state();
			$target = $this->wpdb->get_row(
				$this->wpdb->prepare( "SELECT * FROM {$this->t['revisions']} WHERE id = %d LIMIT 1", $target_revision_id ),
				ARRAY_A
			);
			if ( ! $target ) {
				$this->rollback();
				return new WP_Error( 'revision_not_found', 'La revisión destino no existe.', [ 'status' => 404 ] );
			}

			$rules = json_decode( (string) $target['rules_snapshot_json'], true ) ?: [];
			$now   = gmdate( 'Y-m-d H:i:s' );

			// 1. Limpiar borradores individuales actuales y aplicar los de la revisión.
			$this->wpdb->query( "UPDATE {$this->t['rates']} SET draft_override_cents = NULL" );
			foreach ( ( $rules['draft_overrides'] ?? [] ) as $pair_key => $cents ) {
				$parts = explode( ':', (string) $pair_key );
				if ( count( $parts ) !== 2 ) {
					continue;
				}
				$this->wpdb->query(
					$this->wpdb->prepare(
						"UPDATE {$this->t['rates']}
						 SET draft_override_cents = %d, updated_by = %d, updated_at = %s
						 WHERE origin_zone_id = %d AND dest_zone_id = %d",
						(int) $cents,
						$actor_id,
						$now,
						(int) $parts[0],
						(int) $parts[1]
					)
				);
			}

			// 2. Reemplazar grupos de borrador con los del snapshot.
			$this->wpdb->query( "DELETE FROM {$this->t['group_zones']}" );
			$this->wpdb->query( "DELETE FROM {$this->t['groups']}" );

			foreach ( ( $rules['groups'] ?? [] ) as $g ) {
				$gname = trim( (string) ( $g['name'] ?? '' ) );
				if ( $gname === '' ) {
					continue;
				}
				$this->wpdb->query(
					$this->wpdb->prepare(
						"INSERT INTO {$this->t['groups']} (name, name_normalized, action, unit, value_int, version, updated_by, updated_at)
						 VALUES (%s, %s, %s, %s, %d, 1, %d, %s)",
						$gname,
						OnRoute_TR_Pricing_Engine::normalize_text( $gname ),
						(string) $g['action'],
						(string) $g['unit'],
						(int) $g['value_int'],
						$actor_id,
						$now
					)
				);
				$gid = (int) $this->wpdb->insert_id;
				foreach ( ( $g['zone_ids'] ?? [] ) as $zid ) {
					$this->wpdb->query(
						$this->wpdb->prepare(
							"INSERT INTO {$this->t['group_zones']} (zone_id, group_id, assigned_by, assigned_at)
							 VALUES (%d, %d, %d, %s)",
							(int) $zid,
							$gid,
							$actor_id,
							$now
						)
					);
				}
			}

			$this->log_audit( $actor_id, 'restore_draft', [
				'source_revision_id' => (int) $target['id'],
				'source_version'     => (int) $target['version_number'],
			] );

			$this->commit();

			return [
				'restored'               => true,
				'source_revision_id'     => (int) $target['id'],
				'source_version_number'  => (int) $target['version_number'],
				'draft_overrides_count'  => count( $rules['draft_overrides'] ?? [] ),
				'groups_count'           => count( $rules['groups'] ?? [] ),
			];
		} catch ( \Throwable $e ) {
			$this->rollback();
			return new WP_Error( 'db_error', 'No se pudo cargar el borrador: ' . $e->getMessage(), [ 'status' => 500 ] );
		}
	}

	private static function resolve_user_name( int $user_id ): string {
		if ( $user_id <= 0 ) {
			return 'Sistema';
		}
		if ( function_exists( 'get_userdata' ) ) {
			$user = get_userdata( $user_id );
			if ( $user && ! empty( $user->display_name ) ) {
				return (string) $user->display_name;
			}
		}
		return 'Admin #' . $user_id;
	}
}
