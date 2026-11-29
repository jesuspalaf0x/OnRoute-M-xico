<?php
/**
 * Plugin Name: OnRoute México - Tours y Actividades (Reemplazo seguro de JetEngine)
 * Description: Registra de forma nativa el tipo de contenido Tours y Actividades, sus taxonomías, metaboxes y campo REST mis_datos sin depender de JetEngine.
 * Version: 1.0.0
 * Author: OnRoute México
 */

if ( ! defined( 'ABSPATH' ) ) {
    exit;
}

/**
 * 1. Registrar Custom Post Type y Taxonomías (prioridad 20 para coexistir limpiamente durante la migración)
 */
add_action( 'init', function () {
    if ( ! post_type_exists( 'tours-y-actividades' ) ) {
        register_post_type( 'tours-y-actividades', [
            'labels' => [
                'name'          => 'Tours y Actividades',
                'singular_name' => 'Tour o Actividad',
                'add_new_item'  => 'Añadir nuevo Tour',
                'edit_item'     => 'Editar Tour',
                'all_items'     => 'Todos los Tours',
            ],
            'public'             => true,
            'show_ui'            => true,
            'show_in_menu'       => true,
            'show_in_rest'       => true,
            'rest_base'          => 'tours-y-actividades',
            'hierarchical'       => true,
            'has_archive'        => true,
            'menu_icon'          => 'dashicons-palmtree',
            'rewrite'            => [ 'slug' => 'tours-y-actividades', 'with_front' => false ],
            'supports'           => [ 'title', 'editor', 'thumbnail', 'revisions', 'custom-fields' ],
        ] );
    }

    $taxonomies = [
        'etiqueta-por-tipo-de-actividad' => 'Etiqueta por tipo de actividad',
        'etiquetas-por-ubicacion'        => 'Etiquetas por ubicación',
        'etiquetas-de-tours'             => 'Etiquetas por inclusión',
        'categorias-de-tours'            => 'Categorías por tipo tours',
    ];

    foreach ( $taxonomies as $slug => $label ) {
        if ( ! taxonomy_exists( $slug ) ) {
            register_taxonomy( $slug, [ 'tours-y-actividades' ], [
                'labels'       => [
                    'name'          => $label,
                    'singular_name' => $label,
                ],
                'public'       => true,
                'hierarchical' => true,
                'show_ui'      => true,
                'show_in_rest' => true,
                'rest_base'    => $slug,
                'rewrite'      => [ 'slug' => $slug ],
            ] );
        }
    }
}, 20 );

/**
 * 2. Exponer `mis_datos` en la REST API exactamente como espera el frontend React
 */
add_action( 'rest_api_init', function () {
    register_rest_field( 'tours-y-actividades', 'mis_datos', [
        'get_callback' => function ( $object ) {
            return get_post_meta( $object['id'] );
        },
        'schema' => null,
    ] );
}, 20 );

/**
 * 3. Metabox nativo y seguro en wp-admin para editar precios, horarios, galería e inclusiones
 */
add_action( 'add_meta_boxes', function () {
    // Evitar duplicar si JetEngine aún está activo durante la transición
    if ( class_exists( 'Jet_Engine' ) ) {
        return;
    }

    add_meta_box(
        'onroute_tour_datos',
        'Datos del Tour (OnRoute)',
        'onroute_render_tour_metabox',
        'tours-y-actividades',
        'normal',
        'high'
    );
} );

function onroute_get_checkbox_options() {
    return [
        'incluir-en-la-experiencia' => [
            'Transporte (Viaje redondo)',
            'Equipo de snorkel',
            'Equipo de seguridad',
            'Alimentos',
            'Bebidas',
            'Tickets',
            'Botiquin',
            'Bebidas alcoholicas',
            'Propinas',
        ],
        'no-incluye' => [
            'Transporte (Viaje redondo)',
            'Equipo de snorkel',
            'Equipo de seguridad',
            'Alimentos',
            'Bebidas',
            'Tickets',
            'Botiquin',
            'Bebidas alcoholicas',
            'Propinas',
        ],
        'informacion-a-turistas' => [
            'Llevar ropa adicional',
            'Bloqueador solar biodegradable',
            'Gorro o sombrero',
            'Dinero en efectivo',
            'Toalla',
            'Tenis comodos',
            'Sandalias de playa o chanclas',
            'Agua para hidratarse',
            'Lunch',
        ],
    ];
}

function onroute_render_tour_metabox( $post ) {
    wp_nonce_field( 'onroute_tour_save', 'onroute_tour_nonce' );

    $fields = [
        'id-exp'                 => 'ID de experiencia (ej. EXP-A004)',
        'precio'                 => 'Precio MXN (ej. 995.00)',
        'ubicacion'              => 'Ubicación (ej. Valladolid, Yucatán.)',
        'duracion-del-recorrido' => 'Duración (ej. 07:30)',
        'hr-de-inicio'           => 'Hora de inicio (ej. 8:30 a.m.)',
        'tipo-de-actividad'      => 'Tipo de actividad (ej. Cenotes)',
        'num-personas'           => 'Máximo de personas (ej. 6)',
        'edad'                   => 'Edad mínima (ej. 5)',
        'imagen'                 => 'IDs de galería separados por coma (ej. 2357,2358,2359)',
    ];

    echo '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px;margin-bottom:20px;">';
    foreach ( $fields as $key => $label ) {
        $val = get_post_meta( $post->ID, $key, true );
        echo '<p style="margin:0;"><label for="onr_' . esc_attr( $key ) . '"><strong>' . esc_html( $label ) . '</strong></label><br>';
        echo '<input type="text" id="onr_' . esc_attr( $key ) . '" name="onr_meta[' . esc_attr( $key ) . ']" value="' . esc_attr( is_string( $val ) ? $val : '' ) . '" class="widefat"></p>';
    }
    echo '</div>';

    echo '<h4 style="margin:16px 0 8px;">Itinerario (Horarios 1 a 9)</h4>';
    echo '<div style="display:grid;gap:10px;margin-bottom:20px;">';
    for ( $i = 1; $i <= 9; $i++ ) {
        $h = get_post_meta( $post->ID, "horario-$i", true );
        $d = get_post_meta( $post->ID, "itinerario-de-horario-$i", true );
        echo '<div style="display:grid;grid-template-columns:140px 1fr;gap:8px;align-items:start;">';
        echo '<input type="text" placeholder="Hora ' . $i . ' (08:30 AM)" name="onr_meta[horario-' . $i . ']" value="' . esc_attr( is_string( $h ) ? $h : '' ) . '" class="widefat">';
        echo '<textarea rows="2" placeholder="Descripción de la actividad ' . $i . '" name="onr_meta[itinerario-de-horario-' . $i . ']" class="widefat">' . esc_textarea( is_string( $d ) ? $d : '' ) . '</textarea>';
        echo '</div>';
    }
    echo '</div>';

    $groups = [
        'incluir-en-la-experiencia' => 'Qué incluye la experiencia',
        'no-incluye'                => 'Qué NO incluye',
        'informacion-a-turistas'    => 'Qué llevar / Información a turistas',
    ];
    $options_map = onroute_get_checkbox_options();

    echo '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:16px;">';
    foreach ( $groups as $meta_key => $group_title ) {
        $raw = get_post_meta( $post->ID, $meta_key, true );
        $current = is_array( $raw ) ? $raw : ( is_string( $raw ) ? maybe_unserialize( $raw ) : [] );
        if ( ! is_array( $current ) ) {
            $current = [];
        }
        $opts = array_unique( array_merge( $options_map[ $meta_key ], array_keys( $current ) ) );
        echo '<div style="background:#f9f9f9;padding:12px;border:1px solid #ddd;border-radius:6px;">';
        echo '<strong style="display:block;margin-bottom:8px;">' . esc_html( $group_title ) . '</strong>';
        foreach ( $opts as $opt ) {
            $checked = isset( $current[ $opt ] ) && ( $current[ $opt ] === 'true' || $current[ $opt ] === true );
            echo '<label style="display:block;margin-bottom:4px;"><input type="checkbox" name="onr_checks[' . esc_attr( $meta_key ) . '][]" value="' . esc_attr( $opt ) . '" ' . checked( $checked, true, false ) . '> ' . esc_html( $opt ) . '</label>';
        }
        echo '</div>';
    }
    echo '</div>';
}

add_action( 'save_post_tours-y-actividades', function ( $post_id ) {
    if ( class_exists( 'Jet_Engine' ) ) {
        return;
    }
    if ( ! isset( $_POST['onroute_tour_nonce'] ) || ! wp_verify_nonce( $_POST['onroute_tour_nonce'], 'onroute_tour_save' ) ) {
        return;
    }
    if ( defined( 'DOING_AUTOSAVE' ) && DOING_AUTOSAVE ) {
        return;
    }
    if ( ! current_user_can( 'edit_post', $post_id ) ) {
        return;
    }

    if ( isset( $_POST['onr_meta'] ) && is_array( $_POST['onr_meta'] ) ) {
        foreach ( $_POST['onr_meta'] as $key => $value ) {
            $clean_key = sanitize_key( $key );
            $clean_val = strpos( $clean_key, 'itinerario-de-horario-' ) === 0
                ? sanitize_textarea_field( wp_unslash( $value ) )
                : sanitize_text_field( wp_unslash( $value ) );
            update_post_meta( $post_id, $clean_key, $clean_val );
        }
    }

    $options_map = onroute_get_checkbox_options();
    $posted_checks = isset( $_POST['onr_checks'] ) && is_array( $_POST['onr_checks'] ) ? $_POST['onr_checks'] : [];
    foreach ( $options_map as $meta_key => $default_opts ) {
        $selected = isset( $posted_checks[ $meta_key ] ) && is_array( $posted_checks[ $meta_key ] )
            ? array_map( 'sanitize_text_field', wp_unslash( $posted_checks[ $meta_key ] ) )
            : [];
        $map = [];
        foreach ( $default_opts as $opt ) {
            $map[ $opt ] = in_array( $opt, $selected, true ) ? 'true' : 'false';
        }
        update_post_meta( $post_id, $meta_key, $map );
    }
} );
