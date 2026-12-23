<?php
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class OnRoute_TR_REST_Controller {
	const NAMESPACE = 'onroute-rates/v1';

	private OnRoute_TR_Repository $repo;

	public function __construct( $wpdb = null ) {
		$this->repo = new OnRoute_TR_Repository( $wpdb );
	}

	public function register_routes(): void {
		// Público (solo lectura): siempre verifica la revisión activa en BD y sincroniza caché.
		register_rest_route( self::NAMESPACE, '/public/matrix', [
			'methods'             => 'GET',
			'callback'            => [ $this, 'get_public_matrix' ],
			'permission_callback' => '__return_true',
		] );

		// Público (solo lectura): fuente única de tipo de cambio USD/MXN.
		register_rest_route( self::NAMESPACE, '/public/fx', [
			'methods'             => 'GET',
			'callback'            => [ $this, 'get_public_fx' ],
			'permission_callback' => '__return_true',
		] );

		// Admin: refrescar manualmente la fuente única de tipo de cambio USD/MXN.
		register_rest_route( self::NAMESPACE, '/admin/fx/refresh', [
			'methods'             => 'POST',
			'callback'            => [ $this, 'post_refresh_fx' ],
			'permission_callback' => [ $this, 'can_publish' ],
		] );

		// Admin: bootstrap del tabulador.
		register_rest_route( self::NAMESPACE, '/admin/bootstrap', [
			'methods'             => 'GET',
			'callback'            => [ $this, 'get_admin_bootstrap' ],
			'permission_callback' => [ $this, 'can_view' ],
		] );

		// Admin: borrador individual de tarifa.
		register_rest_route( self::NAMESPACE, '/admin/rates/(?P<origin_id>\d+)/(?P<dest_id>\d+)', [
			[
				'methods'             => 'PUT',
				'callback'            => [ $this, 'put_draft_rate' ],
				'permission_callback' => [ $this, 'can_edit' ],
			],
			[
				'methods'             => 'DELETE',
				'callback'            => [ $this, 'delete_draft_rate' ],
				'permission_callback' => [ $this, 'can_edit' ],
			],
		] );

		// Admin: grupos de destinos (exclusividad transaccional en servidor).
		register_rest_route( self::NAMESPACE, '/admin/groups', [
			'methods'             => 'POST',
			'callback'            => [ $this, 'create_group' ],
			'permission_callback' => [ $this, 'can_edit' ],
		] );

		register_rest_route( self::NAMESPACE, '/admin/groups/(?P<id>\d+)', [
			[
				'methods'             => 'PUT',
				'callback'            => [ $this, 'update_group' ],
				'permission_callback' => [ $this, 'can_edit' ],
			],
			[
				'methods'             => 'DELETE',
				'callback'            => [ $this, 'delete_group' ],
				'permission_callback' => [ $this, 'can_edit' ],
			],
		] );

		// Admin: preview antes de publicar (incluye lista de rutas que cambian disponibilidad en $1,400).
		register_rest_route( self::NAMESPACE, '/admin/publish-preview', [
			'methods'             => 'GET',
			'callback'            => [ $this, 'get_publish_preview' ],
			'permission_callback' => [ $this, 'can_view' ],
		] );

		// Admin: publicar revisión.
		register_rest_route( self::NAMESPACE, '/admin/publish', [
			'methods'             => 'POST',
			'callback'            => [ $this, 'post_publish' ],
			'permission_callback' => [ $this, 'can_publish' ],
		] );

		// Admin: historial de revisiones, reversión pública (conservando borrador) y restauración separada de borrador.
		register_rest_route( self::NAMESPACE, '/admin/revisions', [
			'methods'             => 'GET',
			'callback'            => [ $this, 'get_revisions' ],
			'permission_callback' => [ $this, 'can_view' ],
		] );

		register_rest_route( self::NAMESPACE, '/admin/revisions/(?P<id>\d+)/revert', [
			'methods'             => 'POST',
			'callback'            => [ $this, 'post_revert_revision' ],
			'permission_callback' => [ $this, 'can_publish' ],
		] );

		register_rest_route( self::NAMESPACE, '/admin/revisions/(?P<id>\d+)/restore-draft', [
			'methods'             => 'POST',
			'callback'            => [ $this, 'post_restore_draft' ],
			'permission_callback' => [ $this, 'can_edit' ],
		] );

		// Admin: importación inicial protegida.
		register_rest_route( self::NAMESPACE, '/admin/import', [
			'methods'             => 'POST',
			'callback'            => [ $this, 'post_import' ],
			'permission_callback' => [ $this, 'can_manage' ],
		] );
	}

	public function can_view(): bool {
		return current_user_can( ONROUTE_TR_CAP_VIEW );
	}

	public function can_edit(): bool {
		return current_user_can( ONROUTE_TR_CAP_EDIT );
	}

	public function can_publish(): bool {
		return current_user_can( ONROUTE_TR_CAP_PUBLISH );
	}

	public function can_manage(): bool {
		return current_user_can( 'manage_options' );
	}

	public function get_public_matrix( WP_REST_Request $request ) {
		$verified = OnRoute_TR_Publisher::get_verified_public_payload();
		if ( is_wp_error( $verified ) ) {
			return $verified;
		}
		$payload = $verified['payload'];
		$etag    = OnRoute_TR_Publisher::build_etag( $payload );

		$if_none_match = $request->get_header( 'if_none_match' );
		if ( is_string( $if_none_match ) && $if_none_match !== '' ) {
			$matched = false;
			foreach ( explode( ',', $if_none_match ) as $candidate ) {
				$c = trim( $candidate );
				if ( $c === '*' || $c === $etag || $c === 'W/' . $etag ) {
					$matched = true;
					break;
				}
			}
			if ( $matched ) {
				$res = new WP_REST_Response( null, 304 );
				$res->header( 'ETag', $etag );
				$res->header( 'Cache-Control', 'no-cache, must-revalidate' );
				return $res;
			}
		}

		$res = new WP_REST_Response( $payload, 200 );
		$res->header( 'ETag', $etag );
		$res->header( 'Cache-Control', 'no-cache, must-revalidate' );
		$res->header( 'X-OnRoute-Rates-Version', (string) $payload['version'] );
		$res->header( 'X-OnRoute-Rates-Revision', (string) ( $payload['revision_id'] ?? '' ) );
		$res->header( 'X-OnRoute-Cache-State', (string) $verified['cache_state'] );
		if ( ! empty( $payload['fx']['available'] ) && isset( $payload['fx']['effective_rate'] ) ) {
			$res->header( 'X-OnRoute-FX-Rate', number_format( (float) $payload['fx']['effective_rate'], 2, '.', '' ) );
			$res->header( 'X-OnRoute-FX-Date', (string) ( $payload['fx']['fetched_at_iso'] ?? '' ) );
		} else {
			$res->header( 'X-OnRoute-FX-Rate', 'unavailable' );
		}
		return $res;
	}

	public function get_public_fx( WP_REST_Request $request ) {
		$fx   = OnRoute_TR_FX::to_public_array( OnRoute_TR_FX::get_state() );
		$etag = '"onroute-fx-' . substr( (string) $fx['fingerprint'], 0, 12 ) . '"';

		$if_none_match = $request->get_header( 'if_none_match' );
		if ( is_string( $if_none_match ) && $if_none_match !== '' ) {
			foreach ( explode( ',', $if_none_match ) as $candidate ) {
				$c = trim( $candidate );
				if ( $c === '*' || $c === $etag || $c === 'W/' . $etag ) {
					$res = new WP_REST_Response( null, 304 );
					$res->header( 'ETag', $etag );
					$res->header( 'Cache-Control', 'no-cache, must-revalidate' );
					return $res;
				}
			}
		}

		$res = new WP_REST_Response( $fx, 200 );
		$res->header( 'ETag', $etag );
		$res->header( 'Cache-Control', 'no-cache, must-revalidate' );
		$res->header( 'X-OnRoute-FX-Rate', $fx['available'] && $fx['effective_rate'] !== null ? number_format( (float) $fx['effective_rate'], 2, '.', '' ) : 'unavailable' );
		if ( ! empty( $fx['fetched_at_iso'] ) ) {
			$res->header( 'X-OnRoute-FX-Date', (string) $fx['fetched_at_iso'] );
		}
		return $res;
	}

	public function post_refresh_fx( WP_REST_Request $request ) {
		$body  = $request->get_json_params() ?: [];
		$async = ! empty( $body['async'] );
		if ( $async ) {
			$scheduled = OnRoute_TR_FX::schedule_background_refresh( null, true );
			$fx        = OnRoute_TR_FX::to_public_array( OnRoute_TR_FX::get_state( false ) );
			return new WP_REST_Response( [ 'scheduled' => $scheduled, 'fx' => $fx ], 202 );
		}
		$fx = OnRoute_TR_FX::to_public_array( OnRoute_TR_FX::get_state( true ) );
		return new WP_REST_Response( [ 'fx' => $fx ], 200 );
	}

	public function get_admin_bootstrap( WP_REST_Request $request ) {
		return new WP_REST_Response( $this->repo->get_admin_bootstrap(), 200 );
	}

	public function put_draft_rate( WP_REST_Request $request ) {
		$origin_id = (int) $request->get_param( 'origin_id' );
		$dest_id   = (int) $request->get_param( 'dest_id' );
		$body      = $request->get_json_params() ?: [];
		$raw       = $body['amount'] ?? $request->get_param( 'amount' );
		$result    = $this->repo->save_draft_rate( $origin_id, $dest_id, $raw, get_current_user_id() );
		if ( is_wp_error( $result ) ) {
			return $result;
		}
		return new WP_REST_Response( [
			'saved'     => $result,
			'bootstrap' => $this->repo->get_admin_bootstrap(),
		], 200 );
	}

	public function delete_draft_rate( WP_REST_Request $request ) {
		$origin_id = (int) $request->get_param( 'origin_id' );
		$dest_id   = (int) $request->get_param( 'dest_id' );
		$result    = $this->repo->discard_draft_rate( $origin_id, $dest_id, get_current_user_id() );
		if ( is_wp_error( $result ) ) {
			return $result;
		}
		return new WP_REST_Response( [
			'discarded' => $result,
			'bootstrap' => $this->repo->get_admin_bootstrap(),
		], 200 );
	}

	public function create_group( WP_REST_Request $request ) {
		$body   = $request->get_json_params() ?: [];
		$result = $this->repo->save_group( null, $body, get_current_user_id() );
		if ( is_wp_error( $result ) ) {
			return $result;
		}
		return new WP_REST_Response( [
			'group'     => $result,
			'bootstrap' => $this->repo->get_admin_bootstrap(),
		], 201 );
	}

	public function update_group( WP_REST_Request $request ) {
		$id     = (int) $request->get_param( 'id' );
		$body   = $request->get_json_params() ?: [];
		$result = $this->repo->save_group( $id, $body, get_current_user_id() );
		if ( is_wp_error( $result ) ) {
			return $result;
		}
		return new WP_REST_Response( [
			'group'     => $result,
			'bootstrap' => $this->repo->get_admin_bootstrap(),
		], 200 );
	}

	public function delete_group( WP_REST_Request $request ) {
		$id     = (int) $request->get_param( 'id' );
		$result = $this->repo->delete_group( $id, get_current_user_id() );
		if ( is_wp_error( $result ) ) {
			return $result;
		}
		return new WP_REST_Response( [
			'deleted'   => $result,
			'bootstrap' => $this->repo->get_admin_bootstrap(),
		], 200 );
	}

	public function get_publish_preview( WP_REST_Request $request ) {
		$preview = $this->repo->get_publish_preview();
		if ( is_wp_error( $preview ) ) {
			return $preview;
		}
		return new WP_REST_Response( $preview, 200 );
	}

	public function post_publish( WP_REST_Request $request ) {
		$body                   = $request->get_json_params() ?: [];
		$note                   = (string) ( $body['note'] ?? '' );
		$preview_token          = isset( $body['preview_token'] ) ? trim( (string) $body['preview_token'] ) : null;
		$expected_active_rev_id = ( array_key_exists( 'expected_active_revision_id', $body ) && $body['expected_active_revision_id'] !== null )
			? (int) $body['expected_active_revision_id']
			: null;

		$result = $this->repo->publish_draft(
			$note,
			get_current_user_id(),
			$preview_token,
			$expected_active_rev_id,
			false
		);
		if ( is_wp_error( $result ) ) {
			return $result;
		}
		return new WP_REST_Response( [
			'published' => $result,
			'bootstrap' => $this->repo->get_admin_bootstrap(),
			'revisions' => $this->repo->list_revisions(),
		], 201 );
	}

	public function get_revisions( WP_REST_Request $request ) {
		return new WP_REST_Response( [
			'revisions' => $this->repo->list_revisions(),
		], 200 );
	}

	public function post_revert_revision( WP_REST_Request $request ) {
		$id     = (int) $request->get_param( 'id' );
		$body   = $request->get_json_params() ?: [];
		$note   = (string) ( $body['note'] ?? '' );
		$result = $this->repo->revert_public_revision( $id, $note, get_current_user_id() );
		if ( is_wp_error( $result ) ) {
			return $result;
		}
		return new WP_REST_Response( [
			'reverted'  => $result,
			'bootstrap' => $this->repo->get_admin_bootstrap(),
			'revisions' => $this->repo->list_revisions(),
		], 200 );
	}

	public function post_restore_draft( WP_REST_Request $request ) {
		$id     = (int) $request->get_param( 'id' );
		$result = $this->repo->restore_draft_from_revision( $id, get_current_user_id() );
		if ( is_wp_error( $result ) ) {
			return $result;
		}
		return new WP_REST_Response( [
			'restored'  => $result,
			'bootstrap' => $this->repo->get_admin_bootstrap(),
		], 200 );
	}

	public function post_import( WP_REST_Request $request ) {
		$result = OnRoute_TR_Importer::import( null, null, get_current_user_id() );
		if ( is_wp_error( $result ) ) {
			return $result;
		}
		return new WP_REST_Response( [
			'imported'  => $result,
			'bootstrap' => $this->repo->get_admin_bootstrap(),
			'revisions' => $this->repo->list_revisions(),
		], 201 );
	}
}
