<?php
/**
 * Worker independiente que intenta asignar una misma zona a un grupo en el instante exacto de barrera.
 * Uso: php concurrent-worker.php <group_name> <zone_id> <barrier_timestamp_us>
 */
require_once __DIR__ . '/wp-test-bootstrap.php';

$group_name = $argv[1] ?? 'Grupo Concurrente';
$zone_id    = (int) ( $argv[2] ?? 0 );
$barrier_us = (int) ( $argv[3] ?? 0 );

// Espera sincronizada al microsegundo acordado para disparar ambas transacciones simultáneamente.
while ( (int) ( microtime( true ) * 1_000_000 ) < $barrier_us ) {
	usleep( 500 );
}

$repo   = new OnRoute_TR_Repository();
$result = $repo->save_group( null, [
	'name'      => $group_name,
	'action'    => 'discount',
	'unit'      => 'percent',
	'value_raw' => '10',
	'zone_ids'  => [ $zone_id ],
], 1 );

if ( is_wp_error( $result ) ) {
	echo json_encode( [
		'ok'      => false,
		'group'   => $group_name,
		'code'    => $result->get_error_code(),
		'message' => $result->get_error_message(),
		'data'    => $result->get_error_data(),
	], JSON_UNESCAPED_UNICODE ) . "\n";
	exit( 0 );
}

echo json_encode( [
	'ok'       => true,
	'group'    => $group_name,
	'group_id' => $result['id'],
	'zone_ids' => $result['zone_ids'],
], JSON_UNESCAPED_UNICODE ) . "\n";
