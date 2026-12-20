<?php
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class OnRoute_TR_Schema {
	const SCHEMA_VERSION = '1.0.0';

	public static function tables( $wpdb = null ): array {
		if ( ! $wpdb ) {
			global $wpdb;
		}
		$p = $wpdb->prefix . 'onroute_tr_';
		return [
			'zones'       => $p . 'zones',
			'rates'       => $p . 'rates',
			'groups'      => $p . 'groups',
			'group_zones' => $p . 'group_zones',
			'revisions'   => $p . 'revisions',
			'state'       => $p . 'state',
			'audit_log'   => $p . 'audit_log',
		];
	}

	public static function maybe_upgrade(): void {
		$current = get_option( 'onroute_tr_schema_version', '' );
		if ( $current !== self::SCHEMA_VERSION ) {
			self::install();
		}
	}

	public static function install( $wpdb = null ): void {
		if ( ! $wpdb ) {
			global $wpdb;
		}

		$t       = self::tables( $wpdb );
		$charset = method_exists( $wpdb, 'get_charset_collate' )
			? $wpdb->get_charset_collate()
			: 'DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci';

		$queries = [
			"CREATE TABLE IF NOT EXISTS {$t['zones']} (
				id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
				sort_order SMALLINT UNSIGNED NOT NULL,
				geojson_name VARCHAR(191) NOT NULL,
				slug VARCHAR(191) NOT NULL,
				is_tulum_base TINYINT(1) NOT NULL DEFAULT 0,
				ring_json LONGTEXT NOT NULL,
				bbox_json VARCHAR(255) NOT NULL,
				centroid_json VARCHAR(128) NOT NULL,
				active TINYINT(1) NOT NULL DEFAULT 1,
				PRIMARY KEY (id),
				UNIQUE KEY uq_geojson_name (geojson_name),
				UNIQUE KEY uq_slug (slug),
				UNIQUE KEY uq_sort_order (sort_order)
			) ENGINE=InnoDB {$charset};",

			"CREATE TABLE IF NOT EXISTS {$t['rates']} (
				origin_zone_id BIGINT UNSIGNED NOT NULL,
				dest_zone_id BIGINT UNSIGNED NOT NULL,
				base_cents BIGINT UNSIGNED NOT NULL,
				draft_override_cents BIGINT UNSIGNED NULL DEFAULT NULL,
				updated_by BIGINT UNSIGNED NOT NULL DEFAULT 0,
				updated_at DATETIME NOT NULL,
				PRIMARY KEY (origin_zone_id, dest_zone_id),
				KEY idx_dest_zone (dest_zone_id)
			) ENGINE=InnoDB {$charset};",

			"CREATE TABLE IF NOT EXISTS {$t['groups']} (
				id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
				name VARCHAR(64) NOT NULL,
				name_normalized VARCHAR(96) NOT NULL,
				action VARCHAR(16) NOT NULL,
				unit VARCHAR(16) NOT NULL,
				value_int BIGINT UNSIGNED NOT NULL,
				version INT UNSIGNED NOT NULL DEFAULT 1,
				updated_by BIGINT UNSIGNED NOT NULL DEFAULT 0,
				updated_at DATETIME NOT NULL,
				PRIMARY KEY (id),
				UNIQUE KEY uq_name_normalized (name_normalized)
			) ENGINE=InnoDB {$charset};",

			"CREATE TABLE IF NOT EXISTS {$t['group_zones']} (
				zone_id BIGINT UNSIGNED NOT NULL,
				group_id BIGINT UNSIGNED NOT NULL,
				assigned_by BIGINT UNSIGNED NOT NULL DEFAULT 0,
				assigned_at DATETIME NOT NULL,
				PRIMARY KEY (zone_id),
				KEY idx_group_id (group_id),
				CONSTRAINT fk_onroute_tr_gz_group FOREIGN KEY (group_id)
					REFERENCES {$t['groups']}(id) ON DELETE CASCADE,
				CONSTRAINT fk_onroute_tr_gz_zone FOREIGN KEY (zone_id)
					REFERENCES {$t['zones']}(id) ON DELETE CASCADE
			) ENGINE=InnoDB {$charset};",

			"CREATE TABLE IF NOT EXISTS {$t['revisions']} (
				id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
				version_number INT UNSIGNED NOT NULL,
				note VARCHAR(255) NOT NULL DEFAULT '',
				min_outside_tulum_cents BIGINT UNSIGNED NOT NULL DEFAULT 140000,
				rules_snapshot_json LONGTEXT NOT NULL,
				effective_matrix_json LONGTEXT NOT NULL,
				quotable_count INT UNSIGNED NOT NULL DEFAULT 0,
				blocked_count INT UNSIGNED NOT NULL DEFAULT 0,
				checksum_sha256 CHAR(64) NOT NULL,
				reverted_from_revision_id BIGINT UNSIGNED NULL DEFAULT NULL,
				published_by BIGINT UNSIGNED NOT NULL DEFAULT 0,
				published_at DATETIME NOT NULL,
				PRIMARY KEY (id),
				UNIQUE KEY uq_version_number (version_number),
				KEY idx_published_at (published_at)
			) ENGINE=InnoDB {$charset};",

			"CREATE TABLE IF NOT EXISTS {$t['state']} (
				id TINYINT UNSIGNED NOT NULL,
				active_revision_id BIGINT UNSIGNED NULL DEFAULT NULL,
				min_outside_tulum_cents BIGINT UNSIGNED NOT NULL DEFAULT 140000,
				updated_at DATETIME NOT NULL,
				PRIMARY KEY (id)
			) ENGINE=InnoDB {$charset};",

			"CREATE TABLE IF NOT EXISTS {$t['audit_log']} (
				id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
				actor_id BIGINT UNSIGNED NOT NULL DEFAULT 0,
				action VARCHAR(32) NOT NULL,
				summary_json LONGTEXT NOT NULL,
				created_at DATETIME NOT NULL,
				PRIMARY KEY (id),
				KEY idx_action (action),
				KEY idx_created_at (created_at)
			) ENGINE=InnoDB {$charset};",
		];

		foreach ( $queries as $sql ) {
			$wpdb->query( $sql );
		}

		// Inicializa la fila singleton de estado (id = 1) si no existe.
		$now = gmdate( 'Y-m-d H:i:s' );
		$wpdb->query(
			$wpdb->prepare(
				"INSERT IGNORE INTO {$t['state']} (id, active_revision_id, min_outside_tulum_cents, updated_at) VALUES (1, NULL, %d, %s)",
				OnRoute_TR_Pricing_Engine::DEFAULT_MIN_OUTSIDE_CENTS,
				$now
			)
		);

		self::register_capabilities();

		if ( function_exists( 'update_option' ) ) {
			update_option( 'onroute_tr_schema_version', self::SCHEMA_VERSION, false );
		}
	}

	/**
	 * Capacidades separadas (view, edit, publish), asignadas solo a administrator en v1.
	 */
	public static function register_capabilities(): void {
		if ( ! function_exists( 'get_role' ) ) {
			return;
		}
		$admin = get_role( 'administrator' );
		if ( $admin ) {
			$admin->add_cap( ONROUTE_TR_CAP_VIEW );
			$admin->add_cap( ONROUTE_TR_CAP_EDIT );
			$admin->add_cap( ONROUTE_TR_CAP_PUBLISH );
		}
	}
}
