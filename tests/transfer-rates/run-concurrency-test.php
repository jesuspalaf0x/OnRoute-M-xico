<?php
/**
 * Orquestador de prueba real de concurrencia (dos procesos PHP simultáneos contra MySQL InnoDB).
 */
require_once __DIR__ . '/wp-test-bootstrap.php';

function assert_c( bool $cond, string $msg ): void {
	if ( ! $cond ) {
		fwrite( STDERR, "[FAIL] {$msg}\n" );
		exit( 1 );
	}
	echo "[PASS] {$msg}\n";
}

echo "=== OnRoute Transfer Rates: Real Concurrent Group Assignment Test ===\n";

// Reiniciar limpiamente a v1 usando helper exclusivo de pruebas.
OnRoute_TR_Schema::install();
onroute_tr_test_reset_db();
$imp = OnRoute_TR_Importer::import( null, null, 1 );
assert_c( ! is_wp_error( $imp ), 'Estado limpio importado (v1)' );

$repo  = new OnRoute_TR_Repository();
$zones = $repo->get_zones_ordered();
$tqo   = null;
foreach ( $zones as $z ) {
	if ( $z['geojson_name'] === 'Aeropuerto de Tulum' ) {
		$tqo = (int) $z['id'];
		break;
	}
}
assert_c( $tqo !== null, "Zona 'Aeropuerto de Tulum' encontrada (id={$tqo})" );

// Lanzar 2 procesos PHP en paralelo apuntando al mismo microsegundo de barrera (+350ms).
$barrier_us = (int) ( ( microtime( true ) + 0.35 ) * 1_000_000 );
$worker     = escapeshellarg( __DIR__ . '/concurrent-worker.php' );
$cmdA       = "php {$worker} " . escapeshellarg( 'Grupo Concurrente A' ) . " {$tqo} {$barrier_us}";
$cmdB       = "php {$worker} " . escapeshellarg( 'Grupo Concurrente B' ) . " {$tqo} {$barrier_us}";

$desc  = [ 1 => [ 'pipe', 'w' ], 2 => [ 'pipe', 'w' ] ];
$procA = proc_open( $cmdA, $desc, $pipesA );
$procB = proc_open( $cmdB, $desc, $pipesB );

$outA = trim( (string) stream_get_contents( $pipesA[1] ) );
$errA = trim( (string) stream_get_contents( $pipesA[2] ) );
$outB = trim( (string) stream_get_contents( $pipesB[1] ) );
$errB = trim( (string) stream_get_contents( $pipesB[2] ) );
fclose( $pipesA[1] ); fclose( $pipesA[2] ); proc_close( $procA );
fclose( $pipesB[1] ); fclose( $pipesB[2] ); proc_close( $procB );

assert_c( $errA === '' && $errB === '', "Workers sin errores stderr (errA='{$errA}', errB='{$errB}')" );
$resA = json_decode( $outA, true );
$resB = json_decode( $outB, true );
echo "  Worker A: {$outA}\n";
echo "  Worker B: {$outB}\n";

$winners = array_values( array_filter( [ $resA, $resB ], fn( $r ) => ! empty( $r['ok'] ) ) );
$losers  = array_values( array_filter( [ $resA, $resB ], fn( $r ) => empty( $r['ok'] ) ) );

assert_c( count( $winners ) === 1 && count( $losers ) === 1, 'Exactamente 1 asignación concurrente ganó y 1 fue rechazada' );

$winner = $winners[0];
$loser  = $losers[0];

assert_c( ( $loser['code'] ?? '' ) === 'zone_already_assigned', 'Perdedor recibió error zone_already_assigned' );
assert_c( (int) ( $loser['data']['status'] ?? 0 ) === 409, 'Perdedor recibió código HTTP 409 Conflict' );
assert_c( ( $loser['data']['owner_group_name'] ?? '' ) === $winner['group'], 'Mensaje de conflicto identifica el nombre exacto del grupo ganador: ' . $winner['group'] );

$t     = OnRoute_TR_Schema::tables();
$count = (int) $GLOBALS['wpdb']->get_var( $GLOBALS['wpdb']->prepare( "SELECT COUNT(*) FROM {$t['group_zones']} WHERE zone_id = %d", $tqo ) );
assert_c( $count === 1, 'En MySQL InnoDB existe exactamente 1 asignación para Aeropuerto de Tulum' );

// Liberar la zona del grupo ganador y reasignarla al perdedor.
$release = $repo->save_group( (int) $winner['group_id'], [
	'name'      => $winner['group'],
	'action'    => 'discount',
	'unit'      => 'percent',
	'value_raw' => '10',
	'zone_ids'  => [],
	'version'   => 1,
], 1 );
assert_c( ! is_wp_error( $release ), 'Zona liberada del grupo ganador' );

$reassign = $repo->save_group( null, [
	'name'      => $loser['group'],
	'action'    => 'discount',
	'unit'      => 'percent',
	'value_raw' => '10',
	'zone_ids'  => [ $tqo ],
], 1 );
assert_c( ! is_wp_error( $reassign ), 'Tras liberar, el segundo grupo pudo asignar Aeropuerto de Tulum correctamente' );

echo "=== CONCURRENCY TEST PASSED ===\n";
