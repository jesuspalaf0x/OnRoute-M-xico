<?php
/**
 * Plugin Name: OnRoute México - Tours y Actividades (Reemplazo seguro de JetEngine)
 * Description: Registra de forma nativa el tipo de contenido Tours y Actividades, sus taxonomías, metaboxes y campo REST mis_datos sin depender de JetEngine.
 * Version: 1.3.0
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
            'supports'           => [ 'title', 'editor', 'excerpt', 'thumbnail', 'revisions', 'custom-fields' ],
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
 * 2. Registrar metadatos para lectura/escritura segura en la REST API y exponer `mis_datos`
 */
function onroute_sanitize_checkbox_map( $value ) {
    if ( ! is_array( $value ) ) {
        $value = is_string( $value ) ? maybe_unserialize( $value ) : [];
    }
    if ( ! is_array( $value ) ) {
        return [];
    }
    $clean = [];
    foreach ( $value as $label => $checked ) {
        $clean_label           = sanitize_text_field( (string) $label );
        $is_true               = ( $checked === true || $checked === 'true' || $checked === 1 || $checked === '1' );
        $clean[ $clean_label ] = $is_true ? 'true' : 'false';
    }
    return $clean;
}

add_action( 'init', function () {
    $auth_cb = function ( $allowed, $meta_key, $post_id ) {
        return $post_id ? current_user_can( 'edit_post', $post_id ) : current_user_can( 'edit_posts' );
    };

    $text_meta_keys = [
        'id-exp',
        'precio',
        'ubicacion',
        'duracion-del-recorrido',
        'hr-de-inicio',
        'tipo-de-actividad',
        'num-personas',
        'edad',
        'imagen',
    ];
    for ( $i = 1; $i <= 9; $i++ ) {
        $text_meta_keys[] = "horario-$i";
    }

    foreach ( $text_meta_keys as $meta_key ) {
        register_post_meta( 'tours-y-actividades', $meta_key, [
            'single'            => true,
            'type'              => 'string',
            'show_in_rest'      => true,
            'sanitize_callback' => 'sanitize_text_field',
            'auth_callback'     => $auth_cb,
        ] );
    }

    for ( $i = 1; $i <= 9; $i++ ) {
        register_post_meta( 'tours-y-actividades', "itinerario-de-horario-$i", [
            'single'            => true,
            'type'              => 'string',
            'show_in_rest'      => true,
            'sanitize_callback' => 'sanitize_textarea_field',
            'auth_callback'     => $auth_cb,
        ] );
    }

    register_post_meta( 'tours-y-actividades', 'pregunta-1', [
        'single'            => true,
        'type'              => 'string',
        'show_in_rest'      => true,
        'sanitize_callback' => 'wp_kses_post',
        'auth_callback'     => $auth_cb,
    ] );

    $checkbox_meta_keys = [
        'incluir-en-la-experiencia',
        'no-incluye',
        'informacion-a-turistas',
    ];
    foreach ( $checkbox_meta_keys as $meta_key ) {
        register_post_meta( 'tours-y-actividades', $meta_key, [
            'single'            => true,
            'type'              => 'object',
            'default'           => [],
            'show_in_rest'      => [
                'schema' => [
                    'type'                 => 'object',
                    'additionalProperties' => [
                        'type' => [ 'string', 'boolean' ],
                    ],
                ],
            ],
            'sanitize_callback' => 'onroute_sanitize_checkbox_map',
            'auth_callback'     => $auth_cb,
        ] );
    }
}, 25 );

add_action( 'rest_api_init', function () {
    register_rest_field( 'tours-y-actividades', 'mis_datos', [
        'get_callback' => function ( $object ) {
            return get_post_meta( $object['id'] );
        },
        'schema' => null,
    ] );
}, 20 );

/**
 * 2b. Endpoint solo para usuarios logueados con permiso de edición (wp_ajax sin nopriv)
 * Permite que la SPA React muestre la vista previa real de cualquier tour en borrador
 * cuando el administrador hace clic en "Previsualizar en nueva pestaña" desde wp-admin.
 */
add_action( 'wp_ajax_onroute_tour_preview', function () {
    $post_id = isset( $_GET['id'] ) ? absint( $_GET['id'] ) : 0;
    if ( ! $post_id || ! current_user_can( 'edit_post', $post_id ) ) {
        wp_send_json_error( [ 'message' => 'No autorizado' ], 403 );
    }

    $post = get_post( $post_id );
    if ( ! $post || $post->post_type !== 'tours-y-actividades' ) {
        wp_send_json_error( [ 'message' => 'Tour no encontrado' ], 404 );
    }

    $thumb_url = get_the_post_thumbnail_url( $post_id, 'full' );

    wp_send_json_success( [
        'id'             => $post->ID,
        'status'         => $post->post_status,
        'slug'           => $post->post_name,
        'title'          => html_entity_decode( get_the_title( $post ), ENT_QUOTES, 'UTF-8' ),
        'content'        => apply_filters( 'the_content', $post->post_content ),
        'featured_image' => $thumb_url ? $thumb_url : '',
        'mis_datos'      => get_post_meta( $post_id ),
    ] );
} );

/**
 * 2c. Sincronización segura de metadatos y taxonomías a través de WordPress.com/Jetpack MCP
 * El puente MCP de Jetpack solo reenvía campos core (como excerpt) y descarta meta/taxonomías
 * personalizadas. Si una actualización REST autenticada trae un payload ONROUTE_SYNC_B64:<base64>
 * en excerpt, se aplican los campos permitidos ya sanitizados y se limpia excerpt de inmediato.
 */
add_action( 'rest_after_insert_tours-y-actividades', function ( $post ) {
    if ( ! ( $post instanceof WP_Post ) || ! current_user_can( 'edit_post', $post->ID ) ) {
        return;
    }

    $raw = trim( wp_strip_all_tags( (string) $post->post_excerpt ) );
    $prefix = 'ONROUTE_SYNC_B64:';
    if ( strpos( $raw, $prefix ) !== 0 ) {
        return;
    }

    $decoded = base64_decode( substr( $raw, strlen( $prefix ) ), true );
    if ( $decoded === false ) {
        return;
    }

    $payload = json_decode( $decoded, true );
    if ( ! is_array( $payload ) ) {
        return;
    }

    $allowed_text_keys = [
        'id-exp', 'precio', 'ubicacion', 'duracion-del-recorrido',
        'hr-de-inicio', 'tipo-de-actividad', 'num-personas', 'edad', 'imagen',
        'horario-1', 'horario-2', 'horario-3', 'horario-4', 'horario-5',
        'horario-6', 'horario-7', 'horario-8', 'horario-9',
    ];
    $allowed_textarea_keys = [
        'itinerario-de-horario-1', 'itinerario-de-horario-2', 'itinerario-de-horario-3',
        'itinerario-de-horario-4', 'itinerario-de-horario-5', 'itinerario-de-horario-6',
        'itinerario-de-horario-7', 'itinerario-de-horario-8', 'itinerario-de-horario-9',
    ];
    $allowed_checkbox_keys = [
        'incluir-en-la-experiencia',
        'no-incluye',
        'informacion-a-turistas',
    ];

    if ( isset( $payload['meta'] ) && is_array( $payload['meta'] ) ) {
        foreach ( $payload['meta'] as $key => $val ) {
            if ( in_array( $key, $allowed_text_keys, true ) ) {
                update_post_meta( $post->ID, $key, sanitize_text_field( (string) $val ) );
            } elseif ( in_array( $key, $allowed_textarea_keys, true ) ) {
                update_post_meta( $post->ID, $key, sanitize_textarea_field( (string) $val ) );
            } elseif ( $key === 'pregunta-1' ) {
                update_post_meta( $post->ID, $key, wp_kses_post( (string) $val ) );
            } elseif ( in_array( $key, $allowed_checkbox_keys, true ) ) {
                update_post_meta( $post->ID, $key, onroute_sanitize_checkbox_map( $val ) );
            }
        }
    }

    $allowed_taxonomies = [
        'categorias-de-tours',
        'etiqueta-por-tipo-de-actividad',
        'etiquetas-por-ubicacion',
        'etiquetas-de-tours',
    ];
    if ( isset( $payload['taxonomies'] ) && is_array( $payload['taxonomies'] ) ) {
        foreach ( $payload['taxonomies'] as $tax => $term_ids ) {
            if ( in_array( $tax, $allowed_taxonomies, true ) && is_array( $term_ids ) ) {
                wp_set_object_terms( $post->ID, array_map( 'intval', $term_ids ), $tax, false );
            }
        }
    }

    global $wpdb;
    $wpdb->update(
        $wpdb->posts,
        [ 'post_excerpt' => '' ],
        [ 'ID' => $post->ID ],
        [ '%s' ],
        [ '%d' ]
    );
    clean_post_cache( $post->ID );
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

    $nota = get_post_meta( $post->ID, 'pregunta-1', true );
    echo '<h4 style="margin:20px 0 8px;">Nota destacada para el viajero (pestaña "Qué llevar" — <code>pregunta-1</code>)</h4>';
    echo '<textarea rows="4" name="onr_meta[pregunta-1]" placeholder="Días de operación, costos adicionales en efectivo, restricciones..." class="widefat">' . esc_textarea( is_string( $nota ) ? $nota : '' ) . '</textarea>';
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
            if ( $clean_key === 'pregunta-1' ) {
                $clean_val = wp_kses_post( wp_unslash( $value ) );
            } elseif ( strpos( $clean_key, 'itinerario-de-horario-' ) === 0 ) {
                $clean_val = sanitize_textarea_field( wp_unslash( $value ) );
            } else {
                $clean_val = sanitize_text_field( wp_unslash( $value ) );
            }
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
