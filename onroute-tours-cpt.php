<?php
/**
 * Plugin Name: OnRoute México - Tours y Actividades (Reemplazo seguro de JetEngine)
 * Description: Registra de forma nativa el tipo de contenido Tours y Actividades, sus taxonomías, metaboxes, tabulador de tarifas dinámicas (CSV) y campo REST mis_datos sin depender de JetEngine.
 * Version: 1.4.6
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
        $clean_label = sanitize_text_field( (string) $label );
        if ( $clean_label === 'Transporte (Viaje redondo)' ) {
            continue;
        }
        $is_true               = ( $checked === true || $checked === 'true' || $checked === 1 || $checked === '1' );
        $clean[ $clean_label ] = $is_true ? 'true' : 'false';
    }
    return $clean;
}

function onroute_parse_money_number( $raw ) {
    if ( $raw === null || $raw === '' ) {
        return null;
    }
    if ( is_int( $raw ) || is_float( $raw ) ) {
        return $raw > 0 ? round( (float) $raw, 2 ) : null;
    }
    $str = preg_replace( '/[^0-9.,-]/', '', (string) $raw );
    if ( $str === '' ) {
        return null;
    }
    // Si tiene comas y puntos, asumimos coma como separador de miles
    if ( strpos( $str, ',' ) !== false && strpos( $str, '.' ) !== false ) {
        $str = str_replace( ',', '', $str );
    } elseif ( strpos( $str, ',' ) !== false ) {
        // Si solo hay coma y 2 dígitos al final (ej. 3166,67), tratar como decimal; si no, como miles
        if ( preg_match( '/,\d{1,2}$/', $str ) ) {
            $str = str_replace( ',', '.', $str );
        } else {
            $str = str_replace( ',', '', $str );
        }
    }
    if ( ! is_numeric( $str ) ) {
        return null;
    }
    $num = round( (float) $str, 2 );
    return $num > 0 ? $num : null;
}

function onroute_sanitize_tarifas_dinamicas( $value ) {
    if ( is_string( $value ) ) {
        $trimmed = trim( $value );
        if ( $trimmed === '' ) {
            return '';
        }
        $decoded = json_decode( $trimmed, true );
        if ( ! is_array( $decoded ) ) {
            $decoded = json_decode( wp_unslash( $trimmed ), true );
        }
        $rows = is_array( $decoded ) ? $decoded : [];
    } elseif ( is_array( $value ) ) {
        $rows = $value;
    } else {
        return '';
    }

    $by_pax = [];
    foreach ( $rows as $row ) {
        if ( ! is_array( $row ) ) {
            continue;
        }
        $pax = isset( $row['personas'] ) ? absint( $row['personas'] ) : 0;
        if ( $pax < 1 || $pax > 100 ) {
            continue;
        }

        $total_red = onroute_parse_money_number( $row['total_redondo'] ?? null );
        $pp_red    = onroute_parse_money_number( $row['pp_redondo'] ?? null );
        $total_ida = onroute_parse_money_number( $row['total_ida'] ?? null );
        $pp_ida    = onroute_parse_money_number( $row['pp_ida'] ?? null );

        if ( $total_red === null && $pp_red !== null ) {
            $total_red = round( $pp_red * $pax, 2 );
        } elseif ( $pp_red === null && $total_red !== null ) {
            $pp_red = round( $total_red / $pax, 2 );
        }

        if ( $total_ida === null && $pp_ida !== null ) {
            $total_ida = round( $pp_ida * $pax, 2 );
        } elseif ( $pp_ida === null && $total_ida !== null ) {
            $pp_ida = round( $total_ida / $pax, 2 );
        }

        if ( $total_red === null && $total_ida === null ) {
            continue;
        }

        $by_pax[ $pax ] = [
            'personas'      => $pax,
            'total_redondo' => $total_red,
            'pp_redondo'    => $pp_red,
            'total_ida'     => $total_ida,
            'pp_ida'        => $pp_ida,
        ];
    }

    if ( empty( $by_pax ) ) {
        return '';
    }

    ksort( $by_pax, SORT_NUMERIC );
    return wp_json_encode( array_values( $by_pax ) );
}

function onroute_get_lowest_pp_from_tarifas( $json, $allow_one_way = true ) {
    if ( ! is_string( $json ) || trim( $json ) === '' ) {
        return null;
    }
    $rows = json_decode( $json, true );
    if ( ! is_array( $rows ) ) {
        return null;
    }
    $min = null;
    foreach ( $rows as $row ) {
        $candidates = [];
        if ( ! empty( $row['pp_redondo'] ) && is_numeric( $row['pp_redondo'] ) ) {
            $candidates[] = (float) $row['pp_redondo'];
        }
        if ( $allow_one_way && ! empty( $row['pp_ida'] ) && is_numeric( $row['pp_ida'] ) ) {
            $candidates[] = (float) $row['pp_ida'];
        }
        foreach ( $candidates as $c ) {
            if ( $c > 0 && ( $min === null || $c < $min ) ) {
                $min = $c;
            }
        }
    }
    return $min !== null ? number_format( $min, 2, '.', '' ) : null;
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
        'min-personas',
        'permite-solo-ida',
        'redondo-por-defecto',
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

    register_post_meta( 'tours-y-actividades', 'tarifas-dinamicas', [
        'single'            => true,
        'type'              => 'string',
        'default'           => '',
        'show_in_rest'      => true,
        'sanitize_callback' => 'onroute_sanitize_tarifas_dinamicas',
        'auth_callback'     => $auth_cb,
    ] );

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
 * 2b-bis. Endpoint solo para usuarios logueados con permiso de edición (wp_ajax sin nopriv)
 * Permite que la SPA React muestre la vista previa real de cualquier Entrada de blog (borrador
 * o cambios autoguardados sin publicar) al hacer clic en "Previsualizar" desde wp-admin.
 */
add_action( 'wp_ajax_onroute_post_preview', function () {
    $post_id = isset( $_GET['id'] ) ? absint( $_GET['id'] ) : 0;
    $slug    = isset( $_GET['slug'] ) ? sanitize_title( wp_unslash( $_GET['slug'] ) ) : '';

    $post = null;
    if ( $post_id ) {
        $post = get_post( $post_id );
    } elseif ( $slug !== '' ) {
        $matches = get_posts( [
            'name'        => $slug,
            'post_type'   => 'post',
            'post_status' => [ 'publish', 'draft', 'pending', 'future', 'private' ],
            'numberposts' => 1,
        ] );
        if ( ! empty( $matches ) ) {
            $post = $matches[0];
        }
    }

    if ( ! $post || $post->post_type !== 'post' ) {
        wp_send_json_error( [ 'message' => 'Entrada no encontrada' ], 404 );
    }

    if ( ! current_user_can( 'edit_post', $post->ID ) ) {
        wp_send_json_error( [ 'message' => 'No autorizado' ], 403 );
    }

    // Si existe un autoguardado más reciente (cambios sin guardar en el editor), mostrarlo
    $source   = $post;
    $autosave = wp_get_post_autosave( $post->ID );
    if ( $autosave && strtotime( $autosave->post_modified_gmt ) >= strtotime( $post->post_modified_gmt ) ) {
        $source = $autosave;
    }

    $thumb_url = get_the_post_thumbnail_url( $post->ID, 'full' );
    $cats      = get_the_category( $post->ID );
    $cat_name  = ! empty( $cats ) ? $cats[0]->name : 'OnRoute';
    $tags_raw  = get_the_tags( $post->ID );
    $tags      = [];
    if ( is_array( $tags_raw ) ) {
        foreach ( $tags_raw as $tg ) {
            $tags[] = $tg->name;
        }
    }

    $author_id = (int) $post->post_author;
    $raw_excerpt = trim( wp_strip_all_tags( $source->post_excerpt ) );
    if ( $raw_excerpt === '' ) {
        $raw_excerpt = wp_trim_words( wp_strip_all_tags( $source->post_content ), 28, '…' );
    }

    wp_send_json_success( [
        'id'             => $post->ID,
        'status'         => $post->post_status,
        'slug'           => $post->post_name,
        'title'          => html_entity_decode( get_the_title( $source ), ENT_QUOTES, 'UTF-8' ),
        'excerpt'        => html_entity_decode( $raw_excerpt, ENT_QUOTES, 'UTF-8' ),
        'content'        => apply_filters( 'the_content', $source->post_content ),
        'featured_image' => $thumb_url ? $thumb_url : '',
        'category'       => $cat_name,
        'tags'           => $tags,
        'date'           => $post->post_date,
        'link'           => get_permalink( $post->ID ),
        'author'         => [
            'name'   => get_the_author_meta( 'display_name', $author_id ) ?: 'Equipo OnRoute',
            'avatar' => get_avatar_url( $author_id, [ 'size' => 96 ] ) ?: '',
            'role'   => get_the_author_meta( 'description', $author_id ) ?: 'Redactor de viajes',
        ],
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
        'hr-de-inicio', 'tipo-de-actividad', 'num-personas', 'min-personas',
        'permite-solo-ida', 'redondo-por-defecto', 'edad', 'imagen',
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
            if ( $key === 'tarifas-dinamicas' ) {
                $sanitized_tarifas = onroute_sanitize_tarifas_dinamicas( $val );
                update_post_meta( $post->ID, 'tarifas-dinamicas', $sanitized_tarifas );
                if ( $sanitized_tarifas !== '' && ! isset( $payload['meta']['precio'] ) ) {
                    $allow_ow = ( $payload['meta']['permite-solo-ida'] ?? get_post_meta( $post->ID, 'permite-solo-ida', true ) ) !== 'false';
                    $lowest   = onroute_get_lowest_pp_from_tarifas( $sanitized_tarifas, $allow_ow );
                    if ( $lowest !== null ) {
                        update_post_meta( $post->ID, 'precio', $lowest );
                    }
                }
            } elseif ( in_array( $key, $allowed_text_keys, true ) ) {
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
    // Tabulador dinámico siempre disponible en "Tours y Actividades"
    add_meta_box(
        'onroute_tour_tarifas',
        'Tabulador de Tarifas Dinámicas y Carga CSV (OnRoute)',
        'onroute_render_tarifas_metabox',
        'tours-y-actividades',
        'normal',
        'high'
    );

    // Evitar duplicar datos generales si JetEngine aún está activo durante la transición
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

function onroute_render_tarifas_metabox( $post ) {
    wp_nonce_field( 'onroute_tarifas_save', 'onroute_tarifas_nonce' );

    $min_personas_raw = get_post_meta( $post->ID, 'min-personas', true );
    $min_personas     = ( is_numeric( $min_personas_raw ) && (int) $min_personas_raw >= 2 ) ? (int) $min_personas_raw : 2;

    $permite_solo_ida_raw = get_post_meta( $post->ID, 'permite-solo-ida', true );
    $permite_solo_ida     = ( $permite_solo_ida_raw === '' ) ? true : ( $permite_solo_ida_raw === 'true' || $permite_solo_ida_raw === '1' );

    $redondo_defecto_raw = get_post_meta( $post->ID, 'redondo-por-defecto', true );
    $redondo_defecto     = ( $redondo_defecto_raw === '' ) ? true : ( $redondo_defecto_raw === 'true' || $redondo_defecto_raw === '1' );

    $tarifas_raw  = get_post_meta( $post->ID, 'tarifas-dinamicas', true );
    $tarifas_json = onroute_sanitize_tarifas_dinamicas( is_string( $tarifas_raw ) ? $tarifas_raw : '' );
    if ( $tarifas_json === '' ) {
        $tarifas_json = '[]';
    }
    ?>
    <style>
      .onr-tarifas-wrap { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
      .onr-tarifas-policy { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; background: #f6faf7; border: 1px solid #cce5d3; border-radius: 8px; padding: 12px 14px; margin-bottom: 14px; align-items: center; }
      .onr-tarifas-toolbar { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; justify-content: space-between; margin-bottom: 12px; }
      .onr-tarifas-actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
      .onr-tarifas-table { width: 100%; border-collapse: collapse; background: #fff; border: 1px solid #dcdcde; border-radius: 6px; overflow: hidden; }
      .onr-tarifas-table th { background: #f0f0f1; text-align: left; padding: 8px 10px; font-size: 12px; font-weight: 600; color: #1d2327; border-bottom: 1px solid #dcdcde; }
      .onr-tarifas-table td { padding: 6px 8px; border-bottom: 1px solid #f0f0f1; vertical-align: middle; }
      .onr-tarifas-table input[type="number"] { width: 100%; min-width: 82px; padding: 5px 7px; }
      .onr-tarifas-summary { margin-top: 10px; padding: 9px 12px; background: #f0f7f2; border-left: 4px solid #1FA84A; border-radius: 4px; font-size: 12px; color: #0F6B2E; font-weight: 600; }
      .onr-tarifas-msg { margin-top: 8px; font-size: 12px; }
      .onr-tarifas-msg.ok { color: #0F6B2E; }
      .onr-tarifas-msg.err { color: #b32d2e; }
    </style>

    <div class="onr-tarifas-wrap" id="onroute-tarifas-app">
      <div class="onr-tarifas-policy">
        <div>
          <label for="onr_min_personas"><strong>Mínimo de personas por reserva</strong></label><br>
          <input type="number" id="onr_min_personas" name="onr_tarifas_policy[min-personas]" min="2" max="50" value="<?php echo esc_attr( $min_personas ); ?>" style="width:90px;margin-top:4px;">
          <span class="description" style="display:block;margin-top:3px;">Política OnRoute: mínimo 2 personas por tour.</span>
        </div>
        <div>
          <label style="display:flex;align-items:flex-start;gap:8px;cursor:pointer;">
            <input type="checkbox" id="onr_permite_solo_ida" name="onr_tarifas_policy[permite-solo-ida]" value="true" <?php checked( $permite_solo_ida, true ); ?> style="margin-top:2px;">
            <span><strong>Ofrecer opción "Solo servicio de ida"</strong><br><span class="description">Permite al usuario desmarcar viaje redondo y ver tarifa solo ida.</span></span>
          </label>
        </div>
        <div>
          <label style="display:flex;align-items:flex-start;gap:8px;cursor:pointer;">
            <input type="checkbox" id="onr_redondo_defecto" name="onr_tarifas_policy[redondo-por-defecto]" value="true" <?php checked( $redondo_defecto, true ); ?> style="margin-top:2px;">
            <span><strong>Preseleccionar "Viaje redondo"</strong><br><span class="description">Marca por defecto el check de tour completo ida y vuelta.</span></span>
          </label>
        </div>
      </div>

      <div class="onr-tarifas-toolbar">
        <div class="onr-tarifas-actions">
          <label class="button button-primary" style="cursor:pointer;">
            Subir archivo CSV
            <input type="file" id="onr_csv_upload" accept=".csv,text/csv" style="display:none;">
          </label>
          <button type="button" class="button" id="onr_download_template">Descargar plantilla CSV</button>
          <button type="button" class="button" id="onr_add_tier">+ Agregar fila</button>
          <button type="button" class="button" id="onr_clear_tiers" style="color:#b32d2e;">Limpiar tabla</button>
        </div>
        <span class="description">Compatible con CSV de Holbox o plantilla estándar OnRoute (MXN).</span>
      </div>

      <table class="onr-tarifas-table">
        <thead>
          <tr>
            <th style="width:90px;">Personas</th>
            <th>Total Viaje Redondo (MXN)</th>
            <th>Por Persona Redondo (MXN)</th>
            <th>Total Solo Ida (MXN)</th>
            <th>Por Persona Solo Ida (MXN)</th>
            <th style="width:48px;text-align:center;">Quitar</th>
          </tr>
        </thead>
        <tbody id="onr_tarifas_tbody"></tbody>
      </table>

      <div id="onr_tarifas_summary" class="onr-tarifas-summary"></div>
      <div id="onr_tarifas_msg" class="onr-tarifas-msg" aria-live="polite"></div>

      <textarea id="onr_tarifas_json" name="onr_tarifas_json" style="display:none;"><?php echo esc_textarea( $tarifas_json ); ?></textarea>
    </div>

    <script>
    (function() {
      const jsonInput = document.getElementById('onr_tarifas_json');
      const tbody = document.getElementById('onr_tarifas_tbody');
      const summaryEl = document.getElementById('onr_tarifas_summary');
      const msgEl = document.getElementById('onr_tarifas_msg');
      const csvInput = document.getElementById('onr_csv_upload');
      const addBtn = document.getElementById('onr_add_tier');
      const clearBtn = document.getElementById('onr_clear_tiers');
      const tplBtn = document.getElementById('onr_download_template');
      const allowOneWayEl = document.getElementById('onr_permite_solo_ida');

      if (!jsonInput || !tbody) return;

      let rows = [];
      try {
        const parsed = JSON.parse(jsonInput.value || '[]');
        if (Array.isArray(parsed)) rows = parsed;
      } catch (e) {
        rows = [];
      }

      function round2(n) {
        return Math.round((n + Number.EPSILON) * 100) / 100;
      }

      function parseNum(raw) {
        if (raw === null || raw === undefined || raw === '') return null;
        let s = String(raw).trim().replace(/[^0-9.,-]/g, '');
        if (!s) return null;
        if (s.includes(',') && s.includes('.')) {
          s = s.replace(/,/g, '');
        } else if (s.includes(',')) {
          s = /,\d{1,2}$/.test(s) ? s.replace(',', '.') : s.replace(/,/g, '');
        }
        const n = parseFloat(s);
        return Number.isFinite(n) && n > 0 ? round2(n) : null;
      }

      function formatMXN(n) {
        return '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      }

      function syncJSON() {
        const clean = rows
          .map(r => ({
            personas: parseInt(r.personas, 10) || 0,
            total_redondo: parseNum(r.total_redondo),
            pp_redondo: parseNum(r.pp_redondo),
            total_ida: parseNum(r.total_ida),
            pp_ida: parseNum(r.pp_ida),
          }))
          .filter(r => r.personas >= 1 && (r.total_redondo !== null || r.pp_redondo !== null || r.total_ida !== null || r.pp_ida !== null))
          .map(r => {
            if (r.total_redondo === null && r.pp_redondo !== null) r.total_redondo = round2(r.pp_redondo * r.personas);
            if (r.pp_redondo === null && r.total_redondo !== null) r.pp_redondo = round2(r.total_redondo / r.personas);
            if (r.total_ida === null && r.pp_ida !== null) r.total_ida = round2(r.pp_ida * r.personas);
            if (r.pp_ida === null && r.total_ida !== null) r.pp_ida = round2(r.total_ida / r.personas);
            return r;
          })
          .sort((a, b) => a.personas - b.personas);

        jsonInput.value = clean.length ? JSON.stringify(clean) : '';
        updateSummary(clean);
      }

      function updateSummary(clean) {
        if (!clean.length) {
          summaryEl.textContent = 'Sin tabulador dinámico cargado. El tour usará el "Precio base MXN" de Datos del Tour.';
          return;
        }
        const minPax = clean[0].personas;
        const maxPax = clean[clean.length - 1].personas;
        const allowOW = allowOneWayEl ? allowOneWayEl.checked : true;
        let lowest = null;
        clean.forEach(r => {
          if (r.pp_redondo && (lowest === null || r.pp_redondo < lowest)) lowest = r.pp_redondo;
          if (allowOW && r.pp_ida && (lowest === null || r.pp_ida < lowest)) lowest = r.pp_ida;
        });
        summaryEl.textContent =
          'Tabulador activo: ' + clean.length + ' niveles (' + minPax + ' a ' + maxPax + ' personas)' +
          (lowest ? ' · Tarifa mínima visible ("Desde"): ' + formatMXN(lowest) + ' MXN / persona.' : '.');
      }

      function setMsg(text, ok) {
        msgEl.textContent = text;
        msgEl.className = 'onr-tarifas-msg ' + (ok ? 'ok' : 'err');
      }

      function render() {
        tbody.innerHTML = '';
        if (!rows.length) {
          const tr = document.createElement('tr');
          tr.innerHTML = '<td colspan="6" style="text-align:center;color:#646970;padding:16px;">Aún no hay filas. Sube un archivo <strong>.csv</strong> o haz clic en <strong>+ Agregar fila</strong>.</td>';
          tbody.appendChild(tr);
          syncJSON();
          return;
        }

        rows.forEach((row, idx) => {
          const tr = document.createElement('tr');

          const fields = [
            { key: 'personas', step: '1', min: '1', placeholder: '2' },
            { key: 'total_redondo', step: '0.01', min: '0', placeholder: '9500.00' },
            { key: 'pp_redondo', step: '0.01', min: '0', placeholder: '4750.00' },
            { key: 'total_ida', step: '0.01', min: '0', placeholder: '6900.00' },
            { key: 'pp_ida', step: '0.01', min: '0', placeholder: '3450.00' },
          ];

          const inputs = {};
          fields.forEach(f => {
            const td = document.createElement('td');
            const inp = document.createElement('input');
            inp.type = 'number';
            inp.step = f.step;
            inp.min = f.min;
            inp.placeholder = f.placeholder;
            inp.value = row[f.key] !== null && row[f.key] !== undefined ? row[f.key] : '';
            inp.addEventListener('input', function() {
              const val = inp.value;
              if (f.key === 'personas') {
                const p = parseInt(val, 10) || 0;
                row.personas = p;
                if (p > 0) {
                  if (parseNum(row.total_redondo)) {
                    row.pp_redondo = round2(parseNum(row.total_redondo) / p);
                    inputs.pp_redondo.value = row.pp_redondo;
                  }
                  if (parseNum(row.total_ida)) {
                    row.pp_ida = round2(parseNum(row.total_ida) / p);
                    inputs.pp_ida.value = row.pp_ida;
                  }
                }
              } else if (f.key === 'total_redondo') {
                row.total_redondo = val === '' ? null : parseFloat(val);
                const p = parseInt(row.personas, 10) || 0;
                if (p > 0 && parseNum(row.total_redondo)) {
                  row.pp_redondo = round2(parseNum(row.total_redondo) / p);
                  inputs.pp_redondo.value = row.pp_redondo;
                }
              } else if (f.key === 'pp_redondo') {
                row.pp_redondo = val === '' ? null : parseFloat(val);
                const p = parseInt(row.personas, 10) || 0;
                if (p > 0 && parseNum(row.pp_redondo)) {
                  row.total_redondo = round2(parseNum(row.pp_redondo) * p);
                  inputs.total_redondo.value = row.total_redondo;
                }
              } else if (f.key === 'total_ida') {
                row.total_ida = val === '' ? null : parseFloat(val);
                const p = parseInt(row.personas, 10) || 0;
                if (p > 0 && parseNum(row.total_ida)) {
                  row.pp_ida = round2(parseNum(row.total_ida) / p);
                  inputs.pp_ida.value = row.pp_ida;
                }
              } else if (f.key === 'pp_ida') {
                row.pp_ida = val === '' ? null : parseFloat(val);
                const p = parseInt(row.personas, 10) || 0;
                if (p > 0 && parseNum(row.pp_ida)) {
                  row.total_ida = round2(parseNum(row.pp_ida) * p);
                  inputs.total_ida.value = row.total_ida;
                }
              }
              syncJSON();
            });
            inputs[f.key] = inp;
            td.appendChild(inp);
            tr.appendChild(td);
          });

          const tdDel = document.createElement('td');
          tdDel.style.textAlign = 'center';
          const btnDel = document.createElement('button');
          btnDel.type = 'button';
          btnDel.className = 'button button-small';
          btnDel.textContent = '×';
          btnDel.title = 'Eliminar fila';
          btnDel.addEventListener('click', function() {
            rows.splice(idx, 1);
            render();
          });
          tdDel.appendChild(btnDel);
          tr.appendChild(tdDel);
          tbody.appendChild(tr);
        });

        syncJSON();
      }

      // Parser CSV robusto (soporta comillas, UTF-8 BOM, coma o punto y coma)
      function parseCSVLines(text) {
        const cleanText = text.replace(/^\uFEFF/, '');
        const firstLine = cleanText.split(/\r?\n/)[0] || '';
        const sep = (firstLine.split(';').length > firstLine.split(',').length) ? ';' : ',';
        const lines = [];
        let cur = [];
        let field = '';
        let inQuotes = false;

        for (let i = 0; i < cleanText.length; i++) {
          const ch = cleanText[i];
          const next = cleanText[i + 1];
          if (inQuotes) {
            if (ch === '"' && next === '"') {
              field += '"';
              i++;
            } else if (ch === '"') {
              inQuotes = false;
            } else {
              field += ch;
            }
          } else {
            if (ch === '"') {
              inQuotes = true;
            } else if (ch === sep) {
              cur.push(field.trim());
              field = '';
            } else if (ch === '\n' || ch === '\r') {
              if (ch === '\r' && next === '\n') i++;
              cur.push(field.trim());
              if (cur.some(c => c !== '')) lines.push(cur);
              cur = [];
              field = '';
            } else {
              field += ch;
            }
          }
        }
        cur.push(field.trim());
        if (cur.some(c => c !== '')) lines.push(cur);
        return lines;
      }

      function normalizeHeader(h) {
        return String(h || '')
          .toLowerCase()
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/\s+/g, ' ')
          .trim();
      }

      function importCSVText(text) {
        const matrix = parseCSVLines(text);
        if (matrix.length < 2) {
          setMsg('El archivo CSV está vacío o solo contiene encabezados.', false);
          return;
        }
        const headers = matrix[0].map(normalizeHeader);

        const idxPax = headers.findIndex(h => h === 'personas' || h.includes('persona') && !h.includes('por persona') || h === 'pax' || h.includes('pasajeros'));
        const idxTotalRed = headers.findIndex(h =>
          (h.includes('total') && (h.includes('con regreso') || h.includes('redondo') || h.includes('ida y vuelta') || h.includes('round'))) ||
          h === 'total_redondo'
        );
        const idxPpRed = headers.findIndex(h =>
          ((h.includes('por persona') || h.includes('pp') || h.includes('unitario')) && (h.includes('con regreso') || h.includes('redondo') || h.includes('ida y vuelta') || h.includes('round'))) ||
          h === 'pp_redondo' || h === 'por_persona_redondo'
        );
        const idxTotalIda = headers.findIndex(h =>
          (h.includes('total') && (h.includes('sin regreso') || h.includes('solo ida') || h.includes('_ida') || h.includes('one way') || (h.includes('ida') && !h.includes('vuelta')))) ||
          h === 'total_ida'
        );
        const idxPpIda = headers.findIndex(h =>
          ((h.includes('por persona') || h.includes('pp') || h.includes('unitario')) && (h.includes('sin regreso') || h.includes('solo ida') || h.includes('_ida') || h.includes('one way') || (h.includes('ida') && !h.includes('vuelta')))) ||
          h === 'pp_ida' || h === 'por_persona_ida'
        );

        const colPax = idxPax !== -1 ? idxPax : 0;
        const imported = [];

        for (let r = 1; r < matrix.length; r++) {
          const line = matrix[r];
          const pax = parseInt(String(line[colPax] || '').replace(/[^0-9]/g, ''), 10);
          if (!pax || pax < 1) continue;

          let totalRed = idxTotalRed !== -1 ? parseNum(line[idxTotalRed]) : null;
          let ppRed = idxPpRed !== -1 ? parseNum(line[idxPpRed]) : null;
          let totalIda = idxTotalIda !== -1 ? parseNum(line[idxTotalIda]) : null;
          let ppIda = idxPpIda !== -1 ? parseNum(line[idxPpIda]) : null;

          // Fallback para CSV simple de 2 o 3 columnas: Personas, Redondo, Solo Ida
          if (idxTotalRed === -1 && idxPpRed === -1 && line.length >= 2) {
            ppRed = parseNum(line[1]);
          }
          if (idxTotalIda === -1 && idxPpIda === -1 && line.length >= 3) {
            ppIda = parseNum(line[2]);
          }

          if (totalRed === null && ppRed !== null) totalRed = round2(ppRed * pax);
          if (ppRed === null && totalRed !== null) ppRed = round2(totalRed / pax);
          if (totalIda === null && ppIda !== null) totalIda = round2(ppIda * pax);
          if (ppIda === null && totalIda !== null) ppIda = round2(totalIda / pax);

          if (totalRed === null && totalIda === null) continue;

          imported.push({
            personas: pax,
            total_redondo: totalRed,
            pp_redondo: ppRed,
            total_ida: totalIda,
            pp_ida: ppIda,
          });
        }

        if (!imported.length) {
          setMsg('No se encontraron filas válidas en el CSV. Descarga la plantilla CSV para ver el formato esperado.', false);
          return;
        }

        rows = imported.sort((a, b) => a.personas - b.personas);
        render();

        // Sincronizar también máximo de personas y mínimo si aplica
        const maxInput = document.getElementById('onr_num-personas');
        if (maxInput && rows.length) {
          maxInput.value = String(rows[rows.length - 1].personas);
        }
        const hasOneWay = rows.some(r => r.total_ida !== null || r.pp_ida !== null);
        if (allowOneWayEl) {
          allowOneWayEl.checked = hasOneWay;
        }
        setMsg('CSV importado correctamente: ' + rows.length + ' niveles de tarifa cargados. Guarda o actualiza el tour para publicar los cambios.', true);
      }

      if (csvInput) {
        csvInput.addEventListener('change', function(e) {
          const file = e.target.files && e.target.files[0];
          if (!file) return;
          const reader = new FileReader();
          reader.onload = function(ev) {
            importCSVText(String(ev.target.result || ''));
            csvInput.value = '';
          };
          reader.readAsText(file, 'UTF-8');
        });
      }

      if (addBtn) {
        addBtn.addEventListener('click', function() {
          const nextPax = rows.length ? (Math.max(...rows.map(r => parseInt(r.personas, 10) || 0)) + 1) : 2;
          rows.push({ personas: nextPax, total_redondo: null, pp_redondo: null, total_ida: null, pp_ida: null });
          render();
        });
      }

      if (clearBtn) {
        clearBtn.addEventListener('click', function() {
          if (!rows.length || window.confirm('¿Limpiar todas las filas del tabulador?')) {
            rows = [];
            render();
            setMsg('Tabulador limpiado. Guarda el tour para aplicar.', true);
          }
        });
      }

      if (tplBtn) {
        tplBtn.addEventListener('click', function() {
          const csvContent = [
            'Personas,Total viaje redondo (MXN),Por persona viaje redondo (MXN),Total solo ida (MXN),Por persona solo ida (MXN)',
            '2,9500.00,4750.00,6900.00,3450.00',
            '3,9500.00,3166.67,6900.00,2300.00',
            '4,9500.00,2375.00,6900.00,1725.00',
            '5,10000.00,2000.00,7400.00,1480.00',
            '6,10000.00,1666.67,7400.00,1233.33',
          ].join('\n');
          const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = 'plantilla-tarifas-onroute.csv';
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          URL.revokeObjectURL(url);
        });
      }

      if (allowOneWayEl) {
        allowOneWayEl.addEventListener('change', syncJSON);
      }

      render();
    })();
    </script>
    <?php
}

add_action( 'save_post_tours-y-actividades', function ( $post_id ) {
    if ( ! isset( $_POST['onroute_tarifas_nonce'] ) || ! wp_verify_nonce( $_POST['onroute_tarifas_nonce'], 'onroute_tarifas_save' ) ) {
        return;
    }
    if ( defined( 'DOING_AUTOSAVE' ) && DOING_AUTOSAVE ) {
        return;
    }
    if ( ! current_user_can( 'edit_post', $post_id ) ) {
        return;
    }

    $policy = isset( $_POST['onr_tarifas_policy'] ) && is_array( $_POST['onr_tarifas_policy'] ) ? $_POST['onr_tarifas_policy'] : [];

    $min_pax = isset( $policy['min-personas'] ) ? absint( $policy['min-personas'] ) : 2;
    if ( $min_pax < 2 ) {
        $min_pax = 2;
    }
    update_post_meta( $post_id, 'min-personas', (string) $min_pax );

    $allow_one_way = ! empty( $policy['permite-solo-ida'] );
    update_post_meta( $post_id, 'permite-solo-ida', $allow_one_way ? 'true' : 'false' );

    $default_round = ! empty( $policy['redondo-por-defecto'] );
    update_post_meta( $post_id, 'redondo-por-defecto', $default_round ? 'true' : 'false' );

    $raw_json  = isset( $_POST['onr_tarifas_json'] ) ? wp_unslash( $_POST['onr_tarifas_json'] ) : '';
    $sanitized = onroute_sanitize_tarifas_dinamicas( $raw_json );
    update_post_meta( $post_id, 'tarifas-dinamicas', $sanitized );

    // Mantener `precio` sincronizado con la tarifa "Desde" cuando existe tabulador dinámico
    if ( $sanitized !== '' ) {
        $lowest = onroute_get_lowest_pp_from_tarifas( $sanitized, $allow_one_way );
        if ( $lowest !== null ) {
            update_post_meta( $post_id, 'precio', $lowest );
        }
        $decoded_rows = json_decode( $sanitized, true );
        if ( is_array( $decoded_rows ) && ! empty( $decoded_rows ) ) {
            $max_row = end( $decoded_rows );
            if ( ! empty( $max_row['personas'] ) ) {
                $existing_max = get_post_meta( $post_id, 'num-personas', true );
                if ( $existing_max === '' ) {
                    update_post_meta( $post_id, 'num-personas', (string) absint( $max_row['personas'] ) );
                }
            }
        }
    }
}, 20 );

function onroute_get_checkbox_options() {
    return [
        'incluir-en-la-experiencia' => [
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
        'precio'                 => 'Precio base MXN (respaldo si no hay tabulador)',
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
        $opts = array_values( array_filter(
            array_unique( array_merge( $options_map[ $meta_key ], array_keys( $current ) ) ),
            function ( $opt ) {
                return $opt !== 'Transporte (Viaje redondo)';
            }
        ) );
        echo '<div style="background:#f9f9f9;padding:12px;border:1px solid #ddd;border-radius:6px;">';
        echo '<strong style="display:block;margin-bottom:8px;">' . esc_html( $group_title ) . '</strong>';
        foreach ( $opts as $opt ) {
            $checked = isset( $current[ $opt ] ) && ( $current[ $opt ] === 'true' || $current[ $opt ] === true );
            echo '<label style="display:block;margin-bottom:4px;"><input type="checkbox" name="onr_checks[' . esc_attr( $meta_key ) . '][]" value="' . esc_attr( $opt ) . '" ' . checked( $checked, true, false ) . '> ' . esc_html( $opt ) . '</label>';
        }
        if ( $meta_key === 'incluir-en-la-experiencia' ) {
            echo '<p class="description" style="margin:8px 0 0;font-size:11px;">La modalidad de transporte (viaje redondo o solo ida) la elige el usuario en el panel de reserva.</p>';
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

/**
 * 4. Evitar que la columna "Título" en Entradas/Páginas/Tours se aplaste o desborde
 *    bajo la barra lateral morada: fija anchos compactos a las columnas secundarias
 *    para que todo quepa al 100% del contenedor sin desbordamiento de página.
 */
add_action( 'admin_head-edit.php', function () {
    echo '<style>
        @media screen and (min-width: 783px) {
            #posts-filter {
                clear: both !important;
                width: 100% !important;
                max-width: 100% !important;
                overflow-x: auto !important;
                box-sizing: border-box !important;
            }
            .wp-list-table.fixed {
                table-layout: fixed !important;
                width: 100% !important;
                min-width: 840px;
            }
            .wp-list-table th,
            .wp-list-table td {
                padding-left: 6px !important;
                padding-right: 6px !important;
                box-sizing: border-box !important;
            }
            .wp-list-table .check-column {
                width: 30px !important;
            }
            .wp-list-table th.column-title,
            .wp-list-table td.column-title {
                width: auto !important;
                min-width: 190px !important;
                white-space: normal !important;
                word-break: normal !important;
                overflow-wrap: break-word !important;
            }
            .wp-list-table td.column-title .row-actions {
                white-space: normal !important;
            }
            .wp-list-table th.column-author,
            .wp-list-table td.column-author {
                width: 92px !important;
                overflow-wrap: anywhere;
            }
            .wp-list-table th.column-categories,
            .wp-list-table td.column-categories {
                width: 118px !important;
            }
            .wp-list-table th.column-tags,
            .wp-list-table td.column-tags {
                width: 86px !important;
            }
            .wp-list-table th.column-stats,
            .wp-list-table td.column-stats {
                width: 68px !important;
                white-space: normal !important;
            }
            .wp-list-table th.column-date,
            .wp-list-table td.column-date {
                width: 104px !important;
            }
            .wp-list-table th.column-wpseo-score,
            .wp-list-table td.column-wpseo-score,
            .wp-list-table th.column-wpseo-score-readability,
            .wp-list-table td.column-wpseo-score-readability,
            .wp-list-table th.column-wpseo-links,
            .wp-list-table td.column-wpseo-links,
            .wp-list-table th.column-wpseo-linked,
            .wp-list-table td.column-wpseo-linked,
            .wp-list-table th.column-comments,
            .wp-list-table td.column-comments {
                width: 34px !important;
                min-width: 34px !important;
                padding-left: 2px !important;
                padding-right: 2px !important;
                text-align: center !important;
            }
        }
    </style>';
} );

/**
 * 5. Foto de perfil personalizada para usuarios (sin depender de Gravatar)
 *    Agrega selector de Biblioteca de Medios en Usuarios -> Editar y reemplaza el avatar
 *    en wp-admin, REST API y vista previa del blog.
 */
add_action( 'admin_enqueue_scripts', function ( $hook ) {
    if ( $hook === 'profile.php' || $hook === 'user-edit.php' ) {
        wp_enqueue_media();
    }
} );

function onroute_render_custom_avatar_field( $user ) {
    $att_id  = (int) get_user_meta( $user->ID, 'onroute_custom_avatar_id', true );
    $img_url = $att_id ? wp_get_attachment_image_url( $att_id, 'thumbnail' ) : '';
    wp_nonce_field( 'onroute_save_custom_avatar', 'onroute_avatar_nonce' );
    ?>
    <h2>Foto de perfil personalizada (OnRoute)</h2>
    <table class="form-table" role="presentation">
        <tr>
            <th><label for="onroute_custom_avatar_id">Avatar del autor</label></th>
            <td>
                <div style="display:flex;align-items:center;gap:16px;flex-wrap:wrap;">
                    <img
                        id="onroute-avatar-preview"
                        src="<?php echo esc_url( $img_url ?: get_avatar_url( $user->ID, [ 'size' => 96 ] ) ); ?>"
                        alt=""
                        style="width:72px;height:72px;border-radius:50%;object-fit:cover;border:1px solid #dcdcde;background:#f0f0f1;"
                    />
                    <div>
                        <input type="hidden" name="onroute_custom_avatar_id" id="onroute_custom_avatar_id" value="<?php echo esc_attr( $att_id ); ?>" />
                        <button type="button" class="button button-secondary" id="onroute-avatar-upload">Elegir imagen de perfil</button>
                        <button type="button" class="button" id="onroute-avatar-remove" style="margin-left:6px;<?php echo $att_id ? '' : 'display:none;'; ?>">Quitar</button>
                        <p class="description" style="margin-top:8px;">Sube o elige una imagen desde la Biblioteca de Medios. Reemplaza la silueta gris de Gravatar en el blog y en WordPress.</p>
                    </div>
                </div>
            </td>
        </tr>
    </table>
    <script>
    (function(){
        var btn = document.getElementById('onroute-avatar-upload');
        var rem = document.getElementById('onroute-avatar-remove');
        var inp = document.getElementById('onroute_custom_avatar_id');
        var img = document.getElementById('onroute-avatar-preview');
        var frame;
        if (btn) {
            btn.addEventListener('click', function(e){
                e.preventDefault();
                if (frame) { frame.open(); return; }
                frame = wp.media({
                    title: 'Seleccionar foto de perfil',
                    button: { text: 'Usar esta imagen' },
                    multiple: false,
                    library: { type: 'image' }
                });
                frame.on('select', function(){
                    var att = frame.state().get('selection').first().toJSON();
                    var url = (att.sizes && att.sizes.thumbnail) ? att.sizes.thumbnail.url : att.url;
                    inp.value = att.id;
                    img.src = url;
                    rem.style.display = 'inline-block';
                });
                frame.open();
            });
        }
        if (rem) {
            rem.addEventListener('click', function(e){
                e.preventDefault();
                inp.value = '';
                rem.style.display = 'none';
            });
        }
    })();
    </script>
    <?php
}
add_action( 'show_user_profile', 'onroute_render_custom_avatar_field' );
add_action( 'edit_user_profile', 'onroute_render_custom_avatar_field' );

function onroute_save_custom_avatar_field( $user_id ) {
    if ( ! current_user_can( 'edit_user', $user_id ) ) {
        return;
    }
    if ( ! isset( $_POST['onroute_avatar_nonce'] ) || ! wp_verify_nonce( $_POST['onroute_avatar_nonce'], 'onroute_save_custom_avatar' ) ) {
        return;
    }
    $att_id = isset( $_POST['onroute_custom_avatar_id'] ) ? absint( $_POST['onroute_custom_avatar_id'] ) : 0;
    if ( $att_id > 0 ) {
        update_user_meta( $user_id, 'onroute_custom_avatar_id', $att_id );
    } else {
        delete_user_meta( $user_id, 'onroute_custom_avatar_id' );
    }
}
add_action( 'personal_options_update', 'onroute_save_custom_avatar_field' );
add_action( 'edit_user_profile_update', 'onroute_save_custom_avatar_field' );

add_filter( 'pre_get_avatar_data', function ( $args, $id_or_email ) {
    $user_id = 0;
    if ( is_numeric( $id_or_email ) ) {
        $user_id = (int) $id_or_email;
    } elseif ( $id_or_email instanceof WP_User ) {
        $user_id = (int) $id_or_email->ID;
    } elseif ( $id_or_email instanceof WP_Post ) {
        $user_id = (int) $id_or_email->post_author;
    } elseif ( $id_or_email instanceof WP_Comment && ! empty( $id_or_email->user_id ) ) {
        $user_id = (int) $id_or_email->user_id;
    } elseif ( is_string( $id_or_email ) && is_email( $id_or_email ) ) {
        $u = get_user_by( 'email', $id_or_email );
        if ( $u ) {
            $user_id = (int) $u->ID;
        }
    }

    if ( $user_id > 0 ) {
        $att_id = (int) get_user_meta( $user_id, 'onroute_custom_avatar_id', true );
        if ( $att_id > 0 ) {
            $url = wp_get_attachment_image_url( $att_id, 'thumbnail' );
            if ( ! $url ) {
                $url = wp_get_attachment_image_url( $att_id, 'full' );
            }
            if ( $url ) {
                $args['url']          = $url;
                $args['found_avatar'] = true;
            }
        }
    }
    return $args;
}, 10, 2 );
