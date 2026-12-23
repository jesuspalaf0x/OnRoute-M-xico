<?php
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}
?>
<div class="wrap onroute-tr-wrap">
  <section id="onroute-rates-app" aria-labelledby="or-title">
    <header class="or-header">
      <div class="or-brand">
        <svg width="37" height="37" viewBox="0 0 40 40" aria-hidden="true">
          <rect width="40" height="40" rx="11" fill="currentColor"/>
          <path d="M11 28V18a6 6 0 0 1 6-6h11m-6-5 6 5-6 5" fill="none" stroke="var(--or-logo-ink)" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/>
          <circle cx="11" cy="28" r="3" fill="var(--or-logo-ink)"/>
        </svg>
        <div><strong>OnRoute México</strong><span>Administración · WordPress</span></div>
      </div>
      <div class="or-header-status">
        <span id="or-rev-badge" class="or-badge">Cargando revisión…</span>
        <span id="or-pending-badge" class="or-badge or-badge-pending" hidden></span>
        <button id="or-open-publish" type="button" class="or-primary" hidden>Revisar y publicar</button>
        <div id="or-theme-control" class="or-theme-slot"></div>
      </div>
    </header>

    <div id="or-init-banner" class="or-banner" hidden>
      <div>
        <strong>Tabulador sin inicializar</strong>
        <p>Importa las 70 zonas desde <code>map.geojson</code> y las 4,900 tarifas base desde <code>matriz.json</code> para crear la revisión inicial v1.</p>
      </div>
      <button id="or-run-import" type="button" class="or-primary">Importar 4,900 tarifas</button>
    </div>

    <div id="or-global-feedback" class="or-feedback" role="status" aria-live="polite" hidden></div>

    <div class="or-title">
      <h2 id="or-title">Tabulador de traslados</h2>
      <p id="or-subtitle">70 zonas · 4,900 tarifas base en MXN · Solo ida</p>
    </div>

    <nav class="or-nav" aria-label="Tabulador">
      <button id="or-rates-view" type="button" aria-pressed="true" aria-controls="or-rates-panel">Tarifas por ruta</button>
      <button id="or-groups-view" type="button" aria-pressed="false" aria-controls="or-groups-panel">Grupos de destinos</button>
      <button id="or-history-view" type="button" aria-pressed="false" aria-controls="or-history-panel">Historial y reversión</button>
    </nav>

    <div id="or-workspace" class="or-workspace">
      <section id="or-rates-panel" class="or-card or-table-card" aria-labelledby="or-table-title">
        <div class="or-panel-head">
          <h3 id="or-table-title">Tarifas por destino</h3>
          <div class="or-fields">
            <label for="or-origin">Zona de origen <select id="or-origin"></select></label>
            <label for="or-search">Buscar destino <input id="or-search" type="search" placeholder="Nombre de zona"></label>
          </div>
        </div>
        <table class="or-table">
          <thead><tr><th scope="col">Zona de destino</th><th scope="col">Tarifa (MXN)</th></tr></thead>
          <tbody id="or-rows"></tbody>
        </table>
        <div class="or-pagination">
          <span id="or-page-info" aria-live="polite"></span>
          <button id="or-prev" type="button" aria-label="Página anterior">‹</button>
          <button id="or-next" type="button" aria-label="Página siguiente">›</button>
        </div>
      </section>

      <section id="or-groups-panel" class="or-card or-pool-panel" aria-labelledby="or-groups-title" hidden>
        <div class="or-panel-head">
          <h3 id="or-groups-title">Grupos de destinos</h3>
          <p class="or-group-scope">El ajuste se aplica al destino desde cualquier origen (incluyendo viajes dentro de la misma zona).</p>
          <div class="or-fields">
            <label for="or-group-pick">Grupo <select id="or-group-pick"><option value="">Nuevo grupo</option></select></label>
            <label for="or-group-name">Nombre del grupo <input id="or-group-name" maxlength="64" placeholder="Ej. Zona hotelera" autocomplete="off"></label>
          </div>
          <div class="or-rule-fields">
            <label for="or-group-action">Ajuste
              <select id="or-group-action"><option value="discount">Descuento</option><option value="increase">Incremento</option></select>
            </label>
            <label for="or-group-unit">Unidad
              <select id="or-group-unit"><option value="percent">Porcentaje</option><option value="amount">Pesos (MXN)</option></select>
            </label>
            <label for="or-group-value"><span id="or-group-unit-label">Valor (%)</span> <input id="or-group-value" inputmode="decimal" placeholder="10" autocomplete="off"></label>
          </div>
        </div>
        <div class="or-members-head">
          <label for="or-group-search">Buscar zonas <input id="or-group-search" type="search" placeholder="Nombre de zona"></label>
          <label class="or-check or-only" for="or-group-only"><input id="or-group-only" type="checkbox"> Solo seleccionadas</label>
        </div>
        <div id="or-group-list" class="or-members" role="group" aria-label="Zonas del grupo"></div>
        <div class="or-pagination">
          <span id="or-group-pages"></span>
          <button id="or-group-prev" type="button" aria-label="Página anterior de zonas">‹</button>
          <button id="or-group-next" type="button" aria-label="Página siguiente de zonas">›</button>
        </div>
        <div class="or-group-footer">
          <div><strong id="or-group-count"></strong><small id="or-group-status" role="status"></small></div>
          <div class="or-group-btns">
            <button id="or-group-delete" type="button" class="or-danger-outline" hidden>Eliminar grupo</button>
            <button id="or-group-save" type="button" class="or-primary">Guardar grupo</button>
          </div>
          <p id="or-group-error" class="or-error" role="alert" hidden></p>
        </div>
      </section>

      <section id="or-map-card" class="or-card or-map-card" aria-labelledby="or-map-title">
        <div class="or-map-head">
          <div>
            <h3 id="or-map-title">Mapa de zonas</h3>
            <small id="or-map-hint">Elige el destino B · Arrastra para mover el mapa</small>
          </div>
          <div class="or-map-actions">
            <button id="or-map-labels" type="button" aria-pressed="true" hidden>Etiquetas</button>
            <button id="or-fit" type="button">Ver A y B</button>
            <button id="or-overview" type="button">Ver todas las zonas</button>
          </div>
        </div>
        <div id="or-map-notice" class="or-map-notice" role="status" aria-live="polite" hidden></div>
        <div id="or-map" class="or-map" data-map-engine="svg">
          <div id="or-gmap" class="or-gmap" aria-label="Mapa satelital de zonas de OnRoute" hidden></div>
          <svg id="or-svg" role="img" aria-labelledby="or-map-name" aria-describedby="or-map-hint">
            <title id="or-map-name">Mapa de polígonos de OnRoute</title>
          </svg>
          <span id="or-preview" class="or-preview" hidden>Vista previa</span>
          <div id="or-map-zoom" class="or-map-zoom" role="group" aria-label="Controles del mapa" aria-describedby="or-pan-help">
            <button id="or-zoom-in" type="button" aria-label="Acercar mapa">+</button>
            <button id="or-zoom-out" type="button" aria-label="Alejar mapa">−</button>
            <span id="or-pan-help" class="or-sr">Con un botón de zoom enfocado, usa las flechas para mover el mapa.</span>
          </div>
        </div>
        <div id="or-route-key" class="or-map-key">
          <div><span class="or-zone-dot or-zone-a" aria-hidden="true">A</span><div><small>Origen</small><strong id="or-map-origin"></strong></div></div>
          <div><span class="or-zone-dot or-zone-b" aria-hidden="true">B</span><div><small>Destino</small><strong id="or-map-destination"></strong></div></div>
        </div>
        <div id="or-group-key" class="or-map-key or-group-key" hidden>
          <div><span class="or-zone-dot or-zone-a" aria-hidden="true">✓</span><div><small>Seleccionadas</small><strong id="or-map-group-count"></strong></div></div>
          <div><span class="or-zone-dot or-zone-b" aria-hidden="true">–</span><div><small>Asignadas</small><strong>En otro grupo</strong></div></div>
        </div>
        <p id="or-map-credit" class="or-map-credit">Límites de map.geojson · Conexión visual entre zonas</p>
      </section>
    </div>

    <section id="or-route-editor" class="or-card or-editor" aria-labelledby="or-edit-title">
      <div class="or-edit-top">
        <div>
          <h3 id="or-edit-title">Tarifa seleccionada</h3>
          <p id="or-selected" class="or-selected" aria-live="polite"></p>
        </div>
        <button id="or-reverse" type="button">Invertir origen y destino</button>
      </div>
      <div class="or-edit-fields">
        <div>
          <small>Base de la tabla</small>
          <strong id="or-base"></strong>
        </div>
        <div>
          <small>Cotizador publicado</small>
          <strong id="or-public"></strong>
        </div>
        <div class="or-draft-field">
          <label for="or-price">Nuevo precio borrador (MXN)</label>
          <input id="or-price" type="text" inputmode="decimal" autocomplete="off" aria-describedby="or-error">
        </div>
        <button class="or-primary" id="or-save" type="button">Guardar borrador</button>
      </div>
      <p id="or-rule" class="or-rule" hidden></p>
      <div id="or-group-quote" class="or-draft-bar or-group-quote" hidden>
        <div><small>Ajuste de grupo</small><strong id="or-group-quote-name"></strong></div>
        <div><small>Tarifa ajustada</small><strong id="or-group-quote-total"></strong></div>
        <div><small>Cotizador simulado</small><strong id="or-group-quote-public"></strong></div>
      </div>
      <div id="or-draft-bar" class="or-draft-bar" hidden>
        <p id="or-draft-message"></p>
        <button id="or-discard" type="button">Descartar borrador</button>
      </div>
      <p id="or-notice" class="or-sr" aria-live="polite"></p>
      <p id="or-error" class="or-error" role="alert" hidden></p>
    </section>

    <section id="or-history-panel" class="or-card or-history" aria-labelledby="or-history-title" hidden>
      <div class="or-panel-head or-history-head">
        <div>
          <h3 id="or-history-title">Historial de publicaciones</h3>
          <p class="or-group-scope">Revertir una revisión cambia únicamente lo publicado en el sitio y conserva tu borrador de trabajo actual. Cargar una revisión al borrador es una acción separada.</p>
        </div>
        <button id="or-refresh-history" type="button">Actualizar</button>
      </div>
      <div class="or-history-table-wrap">
        <table class="or-table or-history-table">
          <thead>
            <tr>
              <th>Versión</th>
              <th>Fecha (UTC)</th>
              <th>Nota y resumen</th>
              <th>Disponibilidad</th>
              <th>Acciones</th>
            </tr>
          </thead>
          <tbody id="or-history-rows"></tbody>
        </table>
      </div>
    </section>

    <div id="or-publish-modal" class="or-modal-backdrop" hidden>
      <div class="or-modal" role="dialog" aria-modal="true" aria-labelledby="or-publish-modal-title">
        <div class="or-modal-head">
          <h3 id="or-publish-modal-title">Revisar cambios antes de publicar</h3>
          <button id="or-publish-close" type="button" aria-label="Cerrar">×</button>
        </div>
        <div id="or-publish-body" class="or-modal-body">
          <p id="or-publish-summary"></p>
          <div id="or-publish-availability" class="or-avail-grid"></div>
          <label for="or-publish-note" class="or-note-field">
            Nota de publicación (opcional)
            <input id="or-publish-note" type="text" maxlength="255" placeholder="Ej. Ajuste temporada alta y promoción aeropuerto">
          </label>
          <p id="or-publish-error" class="or-error" role="alert" hidden></p>
        </div>
        <div class="or-modal-foot">
          <button id="or-publish-cancel" type="button">Cancelar</button>
          <button id="or-publish-refresh" type="button" hidden>Actualizar previsualización</button>
          <button id="or-publish-confirm" type="button" class="or-primary">Publicar ahora</button>
        </div>
      </div>
    </div>
  </section>
</div>
