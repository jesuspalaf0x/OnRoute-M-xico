<?php
require_once __DIR__ . '/wp-test-bootstrap.php';

function assert_true( bool $cond, string $msg ): void {
	if ( ! $cond ) {
		fwrite( STDERR, "[FAIL] {$msg}\n" );
		exit( 1 );
	}
	echo "[PASS] {$msg}\n";
}

function assert_eq( $expected, $actual, string $msg ): void {
	if ( $expected !== $actual ) {
		fwrite( STDERR, "[FAIL] {$msg}\n  Expected: " . var_export( $expected, true ) . "\n  Actual:   " . var_export( $actual, true ) . "\n" );
		exit( 1 );
	}
	echo "[PASS] {$msg}\n";
}

echo "=== OnRoute Transfer Rates: Backend & DB Validation Suite ===\n";

// 0. Instalar esquema InnoDB + capacidades y limpiar BD desechable de pruebas
OnRoute_TR_Schema::install();
onroute_tr_test_reset_db();

// 1. Verificar capacidades separadas solo en administrator (Decisión #6)
$admin_role  = get_role( 'administrator' );
$editor_role = get_role( 'editor' );
assert_true( $admin_role->has_cap( ONROUTE_TR_CAP_VIEW ), 'Administrator tiene onroute_rates_view' );
assert_true( $admin_role->has_cap( ONROUTE_TR_CAP_EDIT ), 'Administrator tiene onroute_rates_edit' );
assert_true( $admin_role->has_cap( ONROUTE_TR_CAP_PUBLISH ), 'Administrator tiene onroute_rates_publish' );
assert_true( ! $editor_role->has_cap( ONROUTE_TR_CAP_VIEW ) && ! $editor_role->has_cap( ONROUTE_TR_CAP_EDIT ) && ! $editor_role->has_cap( ONROUTE_TR_CAP_PUBLISH ), 'Editor no tiene capacidades de edición/publicación en v1' );

$rest = new OnRoute_TR_REST_Controller();
wp_test_set_user( 2, 'editor', [ ONROUTE_TR_CAP_VIEW ] );
assert_true( $rest->can_view() && ! $rest->can_edit() && ! $rest->can_publish(), 'Capacidad solo lectura respeta separación' );
wp_test_set_user( 3, 'editor', [ ONROUTE_TR_CAP_VIEW, ONROUTE_TR_CAP_EDIT ] );
assert_true( $rest->can_edit() && ! $rest->can_publish(), 'Capacidad edición sin publicación respeta separación' );
wp_test_set_user( 1, 'administrator' );

// 2. Importación inicial de las 4,900 tarifas (sin modo destructivo force) + conciliación 100% con shared/price-matrix.js
$import = OnRoute_TR_Importer::import( null, null, 1 );
assert_true( ! is_wp_error( $import ), 'Importación inicial ejecutada sin errores' );
assert_eq( 70, $import['zones_count'], '70 zonas importadas desde map.geojson' );
assert_eq( 4900, $import['rates_count'], '4,900 tarifas base importadas desde matriz.json' );
assert_eq( 1, $import['version_number'], 'Revisión inicial v1 creada' );
assert_eq( 4467, $import['quotable_count'], 'v1 tiene exactamente 4,467 rutas cotizables' );
assert_eq( 433, $import['blocked_count'], 'v1 tiene exactamente 433 rutas bloqueadas (< $1,400 fuera de Tulum)' );

// Reimportación debe rechazarse siempre (no existe modo force en producción)
$reimport = OnRoute_TR_Importer::import( null, null, 1 );
assert_true( is_wp_error( $reimport ) && $reimport->get_error_code() === 'already_imported', 'Importación rechaza reimportación cuando ya hay historial' );
$rest_reimport = $rest->post_import( new WP_REST_Request( [], [ 'force' => true ] ) );
assert_true( is_wp_error( $rest_reimport ) && $rest_reimport->get_error_code() === 'already_imported', 'POST /admin/import ignora force=true y protege el historial (409)' );

// Conciliación celda a celda con shared/price-matrix.js
$pm_raw = trim( (string) file_get_contents( ABSPATH . 'shared/price-matrix.js' ) );
$pm_js  = json_decode( rtrim( preg_replace( '/^window\.PRICE_MATRIX\s*=\s*/', '', $pm_raw ), ';' ), true );
$pub_v1 = OnRoute_TR_Publisher::get_verified_public_payload();
assert_true( ! is_wp_error( $pub_v1 ), 'Payload público v1 verificado contra BD' );
assert_eq( 'hit_verified', $pub_v1['cache_state'], 'Caché inicial recién escrita coincide con v1 en BD' );

$pub_matrix_v1 = $pub_v1['payload']['matrix'];
$mismatches    = 0;
foreach ( $pm_js as $o => $dests ) {
	if ( count( $dests ) !== count( $pub_matrix_v1[ $o ] ?? [] ) ) {
		$mismatches++;
	}
	foreach ( $dests as $d => $val ) {
		if ( ! array_key_exists( $d, $pub_matrix_v1[ $o ] ?? [] ) || $pub_matrix_v1[ $o ][ $d ] !== $val ) {
			$mismatches++;
		}
	}
}
assert_eq( 0, $mismatches, 'Conciliación 1:1 exacta (0 diferencias en 4,900 pares) entre v1 publicada y shared/price-matrix.js' );

// 3. Aritmética exacta en centavos con redondeo half-up (Decisión #2)
assert_eq( 6, OnRoute_TR_Pricing_Engine::adjusted_cents( 5, [ 'action' => 'increase', 'unit' => 'percent', 'value_int' => 1000 ] ), 'Half-cent $0.05 + 10% = $0.06 (medio centavo hacia arriba)' );
assert_eq( 85, OnRoute_TR_Pricing_Engine::adjusted_cents( 100, [ 'action' => 'discount', 'unit' => 'percent', 'value_int' => 1550 ] ), 'Half-cent $1.00 - 15.5% = $0.85 (84.5 -> 85)' );
assert_eq( 5525, OnRoute_TR_Pricing_Engine::adjusted_cents( 6500, [ 'action' => 'discount', 'unit' => 'percent', 'value_int' => 1500 ] ), '$65.00 - 15% = $55.25 exactos' );
assert_eq( 10605, OnRoute_TR_Pricing_Engine::adjusted_cents( 12550, [ 'action' => 'discount', 'unit' => 'percent', 'value_int' => 1550 ] ), '$125.50 - 15.5% = $106.05 exactos' );

$repo       = new OnRoute_TR_Repository();
$zones      = $repo->get_zones_ordered();
$zone_id_by = [];
foreach ( $zones as $z ) {
	$zone_id_by[ $z['geojson_name'] ] = (int) $z['id'];
}

$tqo_id    = $zone_id_by['Aeropuerto de Tulum'];
$centro_id = $zone_id_by['Centro Tulum'];
$pdc_id    = $zone_id_by['Playa del Carmen Centro'];
$cejido_id = $zone_id_by['Cancún Ejido'];

// 4. Decisión #4: ajustes aplican a misma zona (A -> A) y descuentos negativos se rechazan identificando la ruta
$neg_group = $repo->save_group( null, [
	'name'      => 'Descuento excesivo',
	'action'    => 'discount',
	'unit'      => 'amount',
	'value_raw' => '100',
	'zone_ids'  => [ $tqo_id ],
], 1 );
assert_true( is_wp_error( $neg_group ) && $neg_group->get_error_code() === 'negative_rate', 'Descuento -$100 MXN sobre Aeropuerto de Tulum rechazado por tarifa negativa' );
$neg_data = $neg_group->get_error_data();
assert_eq( 'Aeropuerto de Tulum', $neg_data['origin_name'], 'Error identifica origen afectado: Aeropuerto de Tulum' );
assert_eq( 'Aeropuerto de Tulum', $neg_data['dest_name'], 'Error identifica destino afectado (misma zona A -> A): Aeropuerto de Tulum' );
assert_eq( -3500, $neg_data['resulting_cents'], 'Error reporta importe negativo exacto (-$35.00 MXN)' );

// 5. Decisión #1: Cruce de mínimo $1,400 MXN en ambas direcciones + previsualización previa a publicar
// 5a) Habilitar ruta externa: Playa del Carmen Centro -> Centro Tulum (base $1,300, bloqueada en v1) sube a $1,430 con grupo +10% en Centro Tulum
$g_centro = $repo->save_group( null, [
	'name'      => 'Incremento Centro +10%',
	'action'    => 'increase',
	'unit'      => 'percent',
	'value_raw' => '10',
	'zone_ids'  => [ $centro_id ],
], 1 );
assert_true( ! is_wp_error( $g_centro ), 'Grupo +10% en Centro Tulum guardado en borrador' );

// 5b) Bloquear ruta externa: Playa del Carmen Centro -> Cancún Ejido (base $1,400, cotizable en v1) baja a $1,386 con grupo -1% en Cancún Ejido
$g_cejido = $repo->save_group( null, [
	'name'      => 'Promo Cancún Ejido -1%',
	'action'    => 'discount',
	'unit'      => 'percent',
	'value_raw' => '1',
	'zone_ids'  => [ $cejido_id ],
], 1 );
assert_true( ! is_wp_error( $g_cejido ), 'Grupo -1% en Cancún Ejido guardado en borrador' );

// 5c) Borrador individual con centavos + grupo en Aeropuerto de Tulum (verifica A -> A = $65 - 10% = $58.50 y Centro -> TQO borrador $1,000.50 - 10% = $900.45)
$g_tqo = $repo->save_group( null, [
	'name'      => 'Promo TQO -10%',
	'action'    => 'discount',
	'unit'      => 'percent',
	'value_raw' => '10',
	'zone_ids'  => [ $tqo_id ],
], 1 );
assert_true( ! is_wp_error( $g_tqo ), 'Grupo -10% en Aeropuerto de Tulum guardado' );

$draft_tqo = $repo->save_draft_rate( $centro_id, $tqo_id, '1000.50', 1 );
assert_true( ! is_wp_error( $draft_tqo ), 'Borrador individual $1,000.50 guardado en Centro Tulum -> Aeropuerto de Tulum' );
assert_eq( 900.45, $draft_tqo['adjusted_mxn'], 'Ajuste de grupo aplica sobre borrador individual ($1,000.50 - 10% = $900.45)' );

// Previsualización previa a publicar debe listar explícitamente ambas transiciones de disponibilidad
$preview = $repo->get_publish_preview();
assert_true( ! is_wp_error( $preview ), 'Previsualización previa a publicar generada' );
$enabled_routes = array_map( fn( $r ) => $r['origin_name'] . ' -> ' . $r['dest_name'], $preview['availability_changes']['newly_enabled'] );
$blocked_routes = array_map( fn( $r ) => $r['origin_name'] . ' -> ' . $r['dest_name'], $preview['availability_changes']['newly_blocked'] );
assert_true( in_array( 'Playa del Carmen Centro -> Centro Tulum', $enabled_routes, true ), 'Preview muestra ruta recién habilitada: Playa del Carmen Centro -> Centro Tulum ($1,300 -> $1,430)' );
assert_true( in_array( 'Playa del Carmen Centro -> Cancún Ejido', $blocked_routes, true ), 'Preview muestra ruta recién bloqueada: Playa del Carmen Centro -> Cancún Ejido ($1,400 -> $1,386)' );

// Antes de publicar, el cotizador público sigue en v1 sin afectarse
$pub_still_v1 = OnRoute_TR_Publisher::get_verified_public_payload();
assert_eq( 1, $pub_still_v1['payload']['version'], 'Cambios en borrador no afectan revisión pública v1 antes de publicar' );
assert_eq( 900, $pub_still_v1['payload']['matrix']['Centro Tulum']['Aeropuerto de Tulum'], 'Cotizador público mantiene $900 en v1 antes de publicar' );

// 5d. Corrección #1: vinculación de publicación a preview_token (409 si otro admin modifica borrador antes de confirmar)
assert_true( is_string( $preview['preview_token'] ) && strlen( $preview['preview_token'] ) === 64, 'Previsualización devuelve preview_token SHA-256 verificable' );
$no_token_pub = $repo->publish_draft( 'Sin token', 1 );
assert_true( is_wp_error( $no_token_pub ) && $no_token_pub->get_error_code() === 'preview_required', 'Publicar sin preview_token es rechazado (422)' );

// Sesión Admin #2 modifica una tarifa después de que Admin #1 generó su previsualización
$stale_token  = $preview['preview_token'];
$stale_rev_id = $preview['active_revision_id'];
$admin2_edit  = $repo->save_draft_rate( $centro_id, $tqo_id, '1010.00', 2 );
assert_true( ! is_wp_error( $admin2_edit ), 'Admin #2 modifica borrador tras generarse la previsualización de Admin #1' );

$stale_pub = $repo->publish_draft( 'Intento con preview desactualizada', 1, $stale_token, $stale_rev_id );
assert_true( is_wp_error( $stale_pub ) && $stale_pub->get_error_code() === 'publish_preview_stale', 'Confirmar con preview desactualizada devuelve publish_preview_stale' );
assert_eq( 409, (int) ( $stale_pub->get_error_data()['status'] ?? 0 ), 'Confirmar con preview desactualizada responde HTTP 409 Conflict' );

// Confirmar que v1 sigue activa y no se publicó nada
$still_v1_after_409 = OnRoute_TR_Publisher::get_verified_public_payload();
assert_eq( 1, $still_v1_after_409['payload']['version'], 'Tras 409 por preview vencida, la revisión pública v1 sigue activa intacta' );

// Restaurar el borrador esperado ($1,000.50), generar nueva previsualización y publicar con el token fresco
$repo->save_draft_rate( $centro_id, $tqo_id, '1000.50', 1 );
$fresh_preview = $repo->get_publish_preview();
assert_true( ! is_wp_error( $fresh_preview ) && is_string( $fresh_preview['preview_token'] ), 'Nueva previsualización generada tras 409' );

// 6. Publicación v2 con token vigente + verificación de BD y caché
$pub_v2 = $repo->publish_draft( 'Ajustes de prueba v2', 1, $fresh_preview['preview_token'], $fresh_preview['active_revision_id'] );
assert_true( ! is_wp_error( $pub_v2 ), 'Publicación v2 completada' );
assert_eq( 2, $pub_v2['version_number'], 'Nueva versión activa es v2' );

$public_v2 = OnRoute_TR_Publisher::get_verified_public_payload();
assert_eq( 2, $public_v2['payload']['version'], 'Endpoint público sirve v2' );
assert_eq( 900.45, $public_v2['payload']['matrix']['Centro Tulum']['Aeropuerto de Tulum'], 'v2 expone $900.45 (centavos exactos) en Centro Tulum -> Aeropuerto de Tulum' );
assert_eq( 58.5, $public_v2['payload']['matrix']['Aeropuerto de Tulum']['Aeropuerto de Tulum'], 'v2 aplica ajuste de grupo a misma zona Aeropuerto de Tulum -> Aeropuerto de Tulum ($65 -> $58.50)' );
assert_eq( 1430, $public_v2['payload']['matrix']['Playa del Carmen Centro']['Centro Tulum'], 'v2 habilita Playa del Carmen Centro -> Centro Tulum al cruzar >= $1,400 ($1,430)' );
assert_true( ! array_key_exists( 'Cancún Ejido', $public_v2['payload']['matrix']['Playa del Carmen Centro'] ), 'v2 bloquea Playa del Carmen Centro -> Cancún Ejido al bajar de $1,400 ($1,386)' );

// 6b. Consistencia BD vs caché: adulterar caché con v1 vieja debe ser detectado y regenerado a v2
$cache_path = OnRoute_TR_Publisher::get_cache_file_path();
file_put_contents( $cache_path, wp_json_encode( $pub_v1['payload'] ) );
$self_healed = OnRoute_TR_Publisher::get_verified_public_payload();
assert_eq( 'regenerated_from_db', $self_healed['cache_state'], 'Caché desfasada detectada contra BD y regenerada automáticamente' );
assert_eq( 2, $self_healed['payload']['version'], 'Tras detectar caché vieja, sirve v2 decidida por BD' );
$cache_after = json_decode( (string) file_get_contents( $cache_path ), true );
assert_eq( 2, $cache_after['version'], 'Archivo de caché regenerado corresponde a v2' );

// 7. Decisión #3: Reversión restaura revisión pública Y conserva borrador de trabajo; restaurar borrador es acción separada
$extra_draft = $repo->save_draft_rate( $centro_id, $tqo_id, '1234.56', 1 );
assert_true( ! is_wp_error( $extra_draft ), 'Nuevo borrador de trabajo ($1,234.56) guardado sin publicar' );

$revs = $repo->list_revisions();
$v1_id = null;
foreach ( $revs as $r ) {
	if ( $r['version_number'] === 1 ) { $v1_id = $r['id']; }
}
assert_true( $v1_id !== null, 'Revisión v1 localizada en historial' );

$reverted = $repo->revert_public_revision( $v1_id, 'Revertir a v1 por prueba', 1 );
assert_true( ! is_wp_error( $reverted ), 'Reversión pública a v1 completada' );
assert_eq( 3, $reverted['version_number'], 'Reversión crea revisión auditable v3' );
assert_eq( $pub_v1['payload']['checksum'], $reverted['checksum'], 'v3 tiene exactamente el mismo checksum que v1' );
assert_true( $reverted['draft_preserved'], 'Reversión confirma que el borrador fue preservado' );

$public_v3 = OnRoute_TR_Publisher::get_verified_public_payload();
assert_eq( 3, $public_v3['payload']['version'], 'Sitio público sirve v3 (restaurada de v1)' );
assert_eq( 900, $public_v3['payload']['matrix']['Centro Tulum']['Aeropuerto de Tulum'], 'Sitio público restaurado a $900 en Centro -> TQO' );
assert_true( ! array_key_exists( 'Centro Tulum', $public_v3['payload']['matrix']['Playa del Carmen Centro'] ), 'Sitio público vuelve a bloquear Playa del Carmen Centro -> Centro Tulum' );
assert_eq( 1400, $public_v3['payload']['matrix']['Playa del Carmen Centro']['Cancún Ejido'], 'Sitio público vuelve a habilitar Playa del Carmen Centro -> Cancún Ejido ($1,400)' );

// Verificar que el borrador de trabajo ($1,234.56 y los 3 grupos) sigue intacto tras revertir
$boot_after_revert = $repo->get_admin_bootstrap();
$tqo_idx           = array_search( 'Aeropuerto de Tulum', $boot_after_revert['names'], true );
$centro_idx        = array_search( 'Centro Tulum', $boot_after_revert['names'], true );
$draft_key         = (string) ( $centro_idx * 70 + $tqo_idx );
$drafts_arr        = (array) $boot_after_revert['drafts'];
assert_eq( 1234.56, $drafts_arr[ $draft_key ] ?? null, 'Borrador individual $1,234.56 conservado intacto tras revertir publicación' );
assert_eq( 3, count( $boot_after_revert['groups'] ), 'Los 3 grupos del borrador se conservaron intactos tras revertir publicación' );

// Acción separada: cargar revisión v1 al borrador
$restored_draft = $repo->restore_draft_from_revision( $v1_id, 1 );
assert_true( ! is_wp_error( $restored_draft ), 'Acción separada restore-draft desde v1 completada' );
$boot_after_restore = $repo->get_admin_bootstrap();
assert_eq( 0, count( (array) $boot_after_restore['drafts'] ), 'Tras restore-draft desde v1, borradores individuales vuelven a 0' );
assert_eq( 0, count( $boot_after_restore['groups'] ), 'Tras restore-draft desde v1, grupos vuelven a 0' );
assert_eq( 3, $boot_after_restore['published_revision']['version_number'], 'restore-draft no altera la revisión pública activa (v3)' );

// 8. Fail-safe: sin revisión activa en BD, el endpoint público responde 503 (nunca sirve precios viejos)
$t = OnRoute_TR_Schema::tables();
$GLOBALS['wpdb']->query( "UPDATE {$t['state']} SET active_revision_id = NULL WHERE id = 1" );
$no_active = OnRoute_TR_Publisher::get_verified_public_payload();
assert_true( is_wp_error( $no_active ) && $no_active->get_error_code() === 'no_active_revision', 'Sin revisión activa en BD, el publisher rechaza con 503 no_active_revision (evita precios viejos)' );

// Restaurar puntero v3 para pruebas posteriores
$GLOBALS['wpdb']->query( $GLOBALS['wpdb']->prepare( "UPDATE {$t['state']} SET active_revision_id = %d WHERE id = 1", $reverted['revision_id'] ) );

echo "=== ALL BACKEND TESTS PASSED ===\n";
