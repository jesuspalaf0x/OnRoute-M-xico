(() => {
  const root = document.getElementById('onroute-rates-app');
  if (!root) return;

  const cfg = window.ONROUTE_TR_CONFIG || {
    restBase: '/wp-json/onroute-rates/v1',
    nonce: '',
    caps: { view: true, edit: true, publish: true, import: true },
  };
  const restBase = String(cfg.restBase || '').replace(/\/$/, '');
  const get = (id) => root.querySelector('#or-' + id);

  const rows = get('rows');
  const originField = get('origin');
  const search = get('search');
  const mapContainer = get('map');
  const gmapEl = get('gmap');
  const mapNoticeEl = get('map-notice');
  const mapLabelsBtn = get('map-labels');
  const svg = get('svg');
  const input = get('price');
  const memberSearch = get('group-search');
  const groupPicker = get('group-pick');

  const pageSize = 8;
  const membersPageSize = 6;
  const maxCents = BigInt(Number.MAX_SAFE_INTEGER);
  const pageAt = (index) => Math.floor(Math.max(index, 0) / pageSize);
  const clamp = (value, low, high) => Math.max(low, Math.min(value, high));
  const normalize = (term) => term.normalize('NFD').replace(/\p{Mark}/gu, '').toLocaleLowerCase('es-MX');
  const money = new Intl.NumberFormat('es-MX', {
    style: 'currency',
    currency: 'MXN',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    trailingZeroDisplay: 'stripIfInteger',
  });
  const point = (lon, lat) => [lon, Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)) * 180 / Math.PI];

  // Estado sincronizado desde WordPress REST API.
  let zoneIds = [];
  let names = [];
  let matchingNames = [];
  let rings = [];
  let projected = [];
  let bounds = [];
  let allBounds = { minX: 0, maxX: 1, minY: 0, maxY: 1 };
  let centers = [];
  let order = [];
  let prices = [];
  let publishedMatrix = {};
  let publishedRevision = null;
  let pendingSummary = null;
  let minimum = 1400;
  let external = new Set();
  const drafts = new Map();
  let groups = [];
  const owners = new Map();

  let activeView = 'rates'; // 'rates' | 'groups' | 'history'
  let editingGroupIdx = null;
  let members = new Set();
  let membersPage = 0;
  let origin = 0;
  let destination = 0;
  let page = 0;
  let filtered = [];
  let tablePointer = null;
  let tableFocus = null;
  let mapPointer = null;
  let overview = false;
  let cameraZone = null;
  let manualCamera = null;
  let drag = null;
  let suppressMapClick = false;
  let panFrame = 0;
  let mapView = null;
  let renderedPair = '';
  let currentWidth = 0;
  let currentHeight = 0;
  let hasInitialSelection = false;
  let currentPreviewToken = null;
  let currentPreviewActiveRevId = null;

  // Estado de Google Maps (capa satelital + polígonos interactivos) con fallback a SVG.
  let gmapStatus = 'idle'; // 'idle' | 'loading' | 'ready' | 'fallback'
  let gmap = null;
  let gmapPolygons = [];
  let gmapZoneBounds = [];
  let gmapZoneCenters = [];
  let gmapAllBounds = null;
  let gmapMarkerA = null;
  let gmapMarkerB = null;
  let gmapRouteHalo = null;
  let gmapRouteLine = null;
  let gmapProjectionOverlay = null;
  let gmapShowLabels = true;
  let gmapLastCameraKey = '';
  let gmapProgrammaticMove = false;
  let gmapManualCamera = false;
  let gmapFitTo = null;
  let gmapLoadTimer = 0;
  let gmapTilesLoaded = false;
  let gmapBuiltCount = 0;

  const GMAP_STYLE_DEFAULT = {
    fillColor: '#d9f9e6',
    fillOpacity: 0.14,
    strokeColor: '#e8fff1',
    strokeOpacity: 0.85,
    strokeWeight: 1.35,
    zIndex: 10,
  };
  const GMAP_STYLE_HOVER = {
    fillColor: '#ffffff',
    fillOpacity: 0.24,
    strokeColor: '#ffffff',
    strokeOpacity: 1,
    strokeWeight: 2.2,
    zIndex: 25,
  };
  const GMAP_STYLE_ORIGIN = {
    fillColor: '#16a34a',
    fillOpacity: 0.34,
    strokeColor: '#4ade80',
    strokeOpacity: 1,
    strokeWeight: 2.8,
    zIndex: 30,
  };
  const GMAP_STYLE_DEST = {
    fillColor: '#f59e0b',
    fillOpacity: 0.34,
    strokeColor: '#fde047',
    strokeOpacity: 1,
    strokeWeight: 3.0,
    zIndex: 40,
  };
  const GMAP_STYLE_DEST_PREVIEW = {
    fillColor: '#f59e0b',
    fillOpacity: 0.24,
    strokeColor: '#fef08a',
    strokeOpacity: 1,
    strokeWeight: 2.4,
    zIndex: 35,
  };
  const GMAP_STYLE_SAME = {
    fillColor: '#16a34a',
    fillOpacity: 0.34,
    strokeColor: '#fde047',
    strokeOpacity: 1,
    strokeWeight: 3.0,
    zIndex: 40,
  };
  const GMAP_STYLE_GROUP_MEMBER = {
    fillColor: '#16a34a',
    fillOpacity: 0.36,
    strokeColor: '#4ade80',
    strokeOpacity: 1,
    strokeWeight: 2.8,
    zIndex: 32,
  };
  const GMAP_STYLE_GROUP_OTHER = {
    fillColor: '#d97706',
    fillOpacity: 0.30,
    strokeColor: '#fbbf24',
    strokeOpacity: 0.95,
    strokeWeight: 2.0,
    zIndex: 22,
  };

  const key = (a, b) => a * names.length + b;

  async function api(path, options = {}) {
    const headers = Object.assign(
      { 'Accept': 'application/json' },
      cfg.nonce ? { 'X-WP-Nonce': cfg.nonce } : {},
      options.body ? { 'Content-Type': 'application/json' } : {},
      options.headers || {}
    );
    const res = await fetch(restBase + path, Object.assign({}, options, { headers, credentials: 'same-origin' }));
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (_) { data = { message: text }; }
    if (!res.ok) {
      const err = new Error(data?.message || ('Error HTTP ' + res.status));
      err.status = res.status;
      err.code = data?.code || 'http_error';
      err.data = data?.data || data;
      throw err;
    }
    return data;
  }

  function showGlobalFeedback(msg, isError = false) {
    const el = get('global-feedback');
    if (!msg) {
      el.hidden = true;
      return;
    }
    el.textContent = msg;
    el.classList.toggle('or-feedback-err', isError);
    el.hidden = false;
  }

  function parseCents(value) {
    const text = String(value ?? '').trim();
    if (!/^\d+(?:[.,]\d{1,2})?$/.test(text)) return null;
    const [whole, decimals = ''] = text.split(/[.,]/);
    const cents = BigInt(whole + decimals.padEnd(2, '0'));
    return cents <= maxCents ? Number(cents) : null;
  }

  function adjustedCents(base, group) {
    const cents = BigInt(Math.round(Number(base) * 100));
    if (!group) return cents;
    const value = BigInt(group.value) * (group.action === 'discount' ? -1n : 1n);
    if (group.unit === 'amount') return cents + value;
    const factor = 10000n + value;
    const num = cents * factor;
    if (num >= 0n) return (num + 5000n) / 10000n;
    return -((-num + 5000n) / 10000n);
  }

  function ruleLabel(group) {
    const sign = group.action === 'discount' ? '−' : '+';
    return sign + (group.unit === 'percent'
      ? (group.value / 100).toLocaleString('es-MX') + '%'
      : money.format(group.value / 100) + ' MXN');
  }

  function simulatedQuote(amount) {
    return external.has(origin) && amount < minimum ? 'No cotizable' : money.format(amount) + ' MXN';
  }

  function publishedQuoteFor(oIdx, dIdx) {
    const oname = names[oIdx];
    const dname = names[dIdx];
    const row = publishedMatrix?.[oname];
    if (!row || row[dname] === undefined || row[dname] === null) return null;
    return Number(row[dname]);
  }

  function updateOwners() {
    owners.clear();
    groups.forEach((group, index) => group.zones.forEach((zone) => owners.set(zone, index)));
  }

  function otherOwner(zone) {
    const owner = owners.get(zone);
    return owner === editingGroupIdx ? undefined : groups[owner];
  }

  function applyBootstrap(data) {
    const prevOriginName = names[origin];
    const prevDestName = names[destination];
    const prevEditingId = editingGroupIdx !== null ? groups[editingGroupIdx]?.id : null;

    zoneIds = data.zone_ids || [];
    names = data.names || [];
    matchingNames = names.map(normalize);
    rings = data.rings || [];
    prices = data.prices || [];
    minimum = Number(data.minimum ?? 1400);
    external = new Set(data.outside || []);
    publishedMatrix = data.published_matrix || {};
    publishedRevision = data.published_revision || null;
    pendingSummary = data.pending_summary || null;
    order = names.map((_, index) => index);

    drafts.clear();
    Object.entries(data.drafts || {}).forEach(([k, val]) => {
      drafts.set(Number(k), Number(val));
    });

    groups = (data.groups || []).map((g) => ({
      id: g.id,
      name: g.name,
      action: g.action,
      unit: g.unit,
      value: Number(g.value),
      version: Number(g.version || 1),
      zones: [...(g.zones || [])].sort((a, b) => a - b),
    }));
    updateOwners();

    // Proyección geométrica Web Mercator exacta de map.geojson.
    projected = rings.map((ring) => ring.map(([lon, lat]) => point(lon, lat)));
    bounds = projected.map((ring) => {
      const xs = ring.map(([x]) => x);
      const ys = ring.map(([, y]) => y);
      return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
    });
    if (bounds.length) {
      allBounds = {
        minX: Math.min(...bounds.map((b) => b.minX)),
        maxX: Math.max(...bounds.map((b) => b.maxX)),
        minY: Math.min(...bounds.map((b) => b.minY)),
        maxY: Math.max(...bounds.map((b) => b.maxY)),
      };
    }
    centers = projected.map((ring) => {
      const centroid = ring.slice(0, -1).reduce(([area, sumX, sumY], [x, y], index) => {
        const [localX, localY] = [x - ring[0][0], y - ring[0][1]];
        const [nextX, nextY] = [ring[index + 1][0] - ring[0][0], ring[index + 1][1] - ring[0][1]];
        const cross = localX * nextY - nextX * localY;
        return [area + cross, sumX + (localX + nextX) * cross, sumY + (localY + nextY) * cross];
      }, [0, 0, 0]);
      if (!centroid[0]) return ring[0] || [0, 0];
      return [ring[0][0] + centroid[1] / (3 * centroid[0]), ring[0][1] + centroid[2] / (3 * centroid[0])];
    });

    // Poblar selector de origen.
    originField.replaceChildren();
    names.forEach((name, index) => originField.add(new Option(name, index)));

    if (!hasInitialSelection && names.length) {
      origin = names.includes('Centro Tulum') ? names.indexOf('Centro Tulum') : 0;
      destination = names.includes('Colonia La Veleta') ? names.indexOf('Colonia La Veleta') : 0;
      hasInitialSelection = true;
    } else if (names.length) {
      origin = prevOriginName && names.includes(prevOriginName) ? names.indexOf(prevOriginName) : 0;
      destination = prevDestName && names.includes(prevDestName) ? names.indexOf(prevDestName) : 0;
    }
    originField.value = String(origin);

    const term = normalize(search.value.trim());
    filtered = term ? order.filter((idx) => matchingNames[idx].includes(term)) : order;
    page = pageAt(filtered.indexOf(destination));

    // Reenlazar grupo en edición si existía.
    if (prevEditingId !== null) {
      const nextIdx = groups.findIndex((g) => g.id === prevEditingId);
      editingGroupIdx = nextIdx >= 0 ? nextIdx : null;
      if (editingGroupIdx !== null) {
        members = new Set(groups[editingGroupIdx].zones);
      } else {
        members = new Set();
      }
    }

    // Banner de inicialización y badges de encabezado.
    get('init-banner').hidden = Boolean(data.initialized);
    get('run-import').hidden = !cfg.caps?.import;

    if (publishedRevision) {
      get('rev-badge').textContent = `Publicado v${publishedRevision.version_number} · ${publishedRevision.quotable_count.toLocaleString('es-MX')} cotizables`;
      get('subtitle').textContent = `${names.length} zonas · ${(names.length * names.length).toLocaleString('es-MX')} tarifas base en MXN · Solo ida · Mínimo fuera de Tulum: ${money.format(minimum)}`;
    } else {
      get('rev-badge').textContent = 'Sin revisión publicada';
    }

    const pendingBadge = get('pending-badge');
    const publishBtn = get('open-publish');
    if (pendingSummary && pendingSummary.has_changes) {
      const availDelta = pendingSummary.enabled_count + pendingSummary.blocked_count;
      pendingBadge.textContent = `Cambios sin publicar: ${pendingSummary.price_changed_count} tarifas` + (availDelta ? ` · ${availDelta} cambios de disponibilidad` : '');
      pendingBadge.hidden = false;
      publishBtn.hidden = !cfg.caps?.publish;
    } else {
      pendingBadge.hidden = true;
      publishBtn.hidden = !cfg.caps?.publish || !data.initialized;
    }

    // Deshabilitar controles de edición si el usuario solo tiene permiso de lectura.
    const canEdit = Boolean(cfg.caps?.edit);
    get('save').disabled = !canEdit;
    get('discard').disabled = !canEdit;
    get('group-save').disabled = !canEdit;
    get('group-delete').disabled = !canEdit;

    mapView = null;
    renderedPair = '';
    if (gmapStatus === 'ready' && gmap && rings.length && gmapBuiltCount !== rings.length) {
      rebuildGooglePolygons();
    }
    renderGroupPicker();
    if (activeView === 'groups') {
      renderGroupZones();
      preview();
    } else if (activeView === 'rates') {
      renderRows();
      renderEditor();
    }
  }

  // ── Capa satelital de Google Maps + polígonos interactivos ───
  function updateMapCredit() {
    const isGroups = activeView === 'groups';
    if (gmapStatus === 'ready' && gmap) {
      get('map-credit').textContent = isGroups
        ? 'Vista satelital de Google Maps · Límites de map.geojson'
        : 'Vista satelital de Google Maps · Límites de map.geojson · Conexión visual entre zonas';
    } else {
      get('map-credit').textContent = isGroups
        ? 'Límites de map.geojson'
        : 'Límites de map.geojson · Conexión visual entre zonas';
    }
  }

  function makeBadgeIcon(label, bgColor) {
    const isWide = label.length > 1;
    const width = isWide ? 38 : 26;
    const height = 26;
    const rx = isWide ? 11 : 13;
    const svgMarkup =
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
      `<rect x="1.5" y="1.5" width="${width - 3}" height="${height - 3}" rx="${rx}" fill="${bgColor}" stroke="#fcfdfb" stroke-width="2.5"/>` +
      `<text x="${width / 2}" y="17" text-anchor="middle" font-family="Avenir Next,Segoe UI,system-ui,sans-serif" font-size="11.5" font-weight="800" fill="#fcfdfb">${label}</text>` +
      `</svg>`;
    return {
      url: 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(svgMarkup),
      scaledSize: new google.maps.Size(width, height),
      anchor: new google.maps.Point(width / 2, height / 2),
    };
  }

  function updateGoogleCameraDataset() {
    if (!gmap || gmapStatus !== 'ready') return;
    const center = gmap.getCenter();
    const zoom = gmap.getZoom();
    mapContainer.dataset.mapEngine = 'google';
    mapContainer.dataset.mapType = gmapShowLabels ? 'hybrid' : 'satellite';
    mapContainer.dataset.cameraZone = cameraZone === null ? '' : (names[cameraZone] || '');
    mapContainer.dataset.cameraZoom = zoom !== undefined && zoom !== null ? String(zoom) : '';
    mapContainer.dataset.cameraLat = center ? center.lat().toFixed(6) : '';
    mapContainer.dataset.cameraLng = center ? center.lng().toFixed(6) : '';
    mapContainer.dataset.polygonsCount = String(gmapPolygons.length);
    mapContainer.dataset.tilesLoaded = gmapTilesLoaded ? 'true' : 'false';
  }

  function clearGoogleOverlays() {
    gmapPolygons.forEach((poly) => poly.setMap(null));
    gmapPolygons = [];
    gmapZoneBounds = [];
    gmapZoneCenters = [];
    gmapAllBounds = null;
    gmapBuiltCount = 0;
    [gmapMarkerA, gmapMarkerB, gmapRouteHalo, gmapRouteLine].forEach((item) => {
      if (item) item.setMap(null);
    });
    gmapMarkerA = gmapMarkerB = gmapRouteHalo = gmapRouteLine = null;
  }

  function activateSvgFallback(message) {
    if (gmapLoadTimer) {
      clearTimeout(gmapLoadTimer);
      gmapLoadTimer = 0;
    }
    gmapStatus = 'fallback';
    clearGoogleOverlays();
    if (gmapProjectionOverlay) {
      try { gmapProjectionOverlay.setMap(null); } catch (_) {}
      gmapProjectionOverlay = null;
    }
    gmap = null;
    gmapEl.hidden = true;
    svg.removeAttribute('hidden');
    svg.style.display = '';
    mapLabelsBtn.hidden = true;
    mapContainer.dataset.mapEngine = 'svg';
    mapContainer.dataset.polygonsCount = String(rings.length);
    if (message) {
      mapNoticeEl.textContent = message;
      mapNoticeEl.hidden = false;
    }
    updateMapCredit();
    mapView = null;
    renderedPair = '';
    preview();
  }

  function rebuildGooglePolygons() {
    if (!gmap || gmapStatus !== 'ready' || !rings.length) return;
    clearGoogleOverlays();
    gmapAllBounds = new google.maps.LatLngBounds();

    rings.forEach((ring, index) => {
      const path = ring.map(([lon, lat]) => ({ lat: Number(lat), lng: Number(lon) }));
      const zb = new google.maps.LatLngBounds();
      path.forEach((pt) => {
        zb.extend(pt);
        gmapAllBounds.extend(pt);
      });
      gmapZoneBounds[index] = zb;
      const [cx, cy] = centers[index] || [path[0]?.lng || -87.46, 0];
      const centerLat = Math.atan(Math.sinh(cy * Math.PI / 180)) * 180 / Math.PI;
      gmapZoneCenters[index] = Number.isFinite(centerLat) && Number.isFinite(cx)
        ? { lat: centerLat, lng: cx }
        : zb.getCenter().toJSON();

      const poly = new google.maps.Polygon({
        map: gmap,
        paths: path,
        clickable: true,
        draggable: false,
        editable: false,
        geodesic: false,
        ...GMAP_STYLE_DEFAULT,
      });

      poly.addListener('mouseover', () => {
        if (mapPointer === index) return;
        mapPointer = index;
        preview();
      });
      poly.addListener('mouseout', () => {
        if (mapPointer !== index) return;
        mapPointer = null;
        preview();
      });
      poly.addListener('click', () => {
        if (activeView === 'groups') {
          toggleGroupZone(index);
          return;
        }
        tableFocus = null;
        chooseDestination(index);
      });

      gmapPolygons[index] = poly;
    });

    gmapRouteHalo = new google.maps.Polyline({
      map: null,
      clickable: false,
      geodesic: false,
      strokeColor: '#09150f',
      strokeOpacity: 0.65,
      strokeWeight: 4.5,
      zIndex: 55,
    });
    gmapRouteLine = new google.maps.Polyline({
      map: null,
      clickable: false,
      geodesic: false,
      strokeOpacity: 0,
      icons: [
        {
          icon: { path: 'M 0,-1 0,1', strokeColor: '#ffffff', strokeOpacity: 0.95, strokeWeight: 2, scale: 3 },
          offset: '0',
          repeat: '12px',
        },
        {
          icon: {
            path: google.maps.SymbolPath.FORWARD_CLOSED_ARROW,
            scale: 3.2,
            fillColor: '#fde047',
            fillOpacity: 1,
            strokeColor: '#142820',
            strokeWeight: 1.2,
          },
          offset: '100%',
        },
      ],
      zIndex: 56,
    });
    gmapMarkerA = new google.maps.Marker({
      map: null,
      clickable: false,
      zIndex: 60,
    });
    gmapMarkerB = new google.maps.Marker({
      map: null,
      clickable: false,
      zIndex: 61,
    });

    gmapBuiltCount = gmapPolygons.length;
    gmapLastCameraKey = '';
    updateGoogleCameraDataset();
  }

  function syncGoogleCamera(fitTo) {
    if (!gmap || gmapStatus !== 'ready' || !gmapAllBounds || gmapManualCamera) return;
    let targetZones = null;
    let cameraKey = '';
    if (overview) {
      cameraKey = 'overview';
    } else if (cameraZone !== null && (activeView === 'groups' || fitTo === destination)) {
      targetZones = [cameraZone];
      cameraKey = 'zone:' + cameraZone;
    } else if (activeView === 'groups' && members.size) {
      targetZones = [...members].sort((a, b) => a - b);
      cameraKey = 'group:' + targetZones.join(',');
    } else {
      targetZones = origin === fitTo ? [origin] : [origin, fitTo];
      cameraKey = 'pair:' + targetZones.join(',');
    }

    if (cameraKey === gmapLastCameraKey) return;
    gmapLastCameraKey = cameraKey;

    const targetBounds = new google.maps.LatLngBounds();
    if (targetZones && targetZones.length) {
      targetZones.forEach((idx) => {
        const zb = gmapZoneBounds[idx];
        if (zb) targetBounds.union(zb);
      });
    } else {
      targetBounds.union(gmapAllBounds);
    }
    if (targetBounds.isEmpty()) return;

    gmapProgrammaticMove = true;
    gmap.fitBounds(targetBounds, { top: 40, right: 48, bottom: 44, left: 36 });
    google.maps.event.addListenerOnce(gmap, 'idle', () => {
      if (gmap && gmap.getZoom() > 18) {
        gmapProgrammaticMove = true;
        gmap.setZoom(18);
      }
      gmapProgrammaticMove = false;
      updateGoogleCameraDataset();
    });
    updateGoogleCameraDataset();
  }

  function drawGoogleRatesMap(to, fitTo) {
    if (!gmap || gmapStatus !== 'ready') return;
    if (rings.length && gmapBuiltCount !== rings.length) rebuildGooglePolygons();
    if (!gmapPolygons.length) return;
    gmapFitTo = fitTo;

    get('map-name').textContent = 'Polígonos de ' + names[origin] + ' y ' + names[to] + ' sobre vista satelital.';

    gmapPolygons.forEach((poly, index) => {
      if (index === origin && index === to) {
        poly.setOptions(GMAP_STYLE_SAME);
      } else if (index === to) {
        poly.setOptions(to === destination ? GMAP_STYLE_DEST : GMAP_STYLE_DEST_PREVIEW);
      } else if (index === origin) {
        poly.setOptions(GMAP_STYLE_ORIGIN);
      } else if (index === mapPointer) {
        poly.setOptions(GMAP_STYLE_HOVER);
      } else {
        poly.setOptions(GMAP_STYLE_DEFAULT);
      }
    });

    const centerA = gmapZoneCenters[origin];
    const centerB = gmapZoneCenters[to];
    if (origin === to) {
      gmapRouteHalo.setMap(null);
      gmapRouteLine.setMap(null);
      gmapMarkerB.setMap(null);
      gmapMarkerA.setOptions({
        map: gmap,
        position: centerA,
        icon: makeBadgeIcon('A/B', '#117347'),
      });
    } else {
      gmapRouteHalo.setOptions({ map: gmap, path: [centerA, centerB] });
      gmapRouteLine.setOptions({ map: gmap, path: [centerA, centerB] });
      gmapMarkerA.setOptions({
        map: gmap,
        position: centerA,
        icon: makeBadgeIcon('A', '#117347'),
      });
      gmapMarkerB.setOptions({
        map: gmap,
        position: centerB,
        icon: makeBadgeIcon('B', '#b45309'),
      });
    }

    syncGoogleCamera(fitTo);
    updateGoogleCameraDataset();
  }

  function renderGoogleGroupMap() {
    if (!gmap || gmapStatus !== 'ready') return;
    if (rings.length && gmapBuiltCount !== rings.length) rebuildGooglePolygons();
    if (!gmapPolygons.length) return;

    gmapRouteHalo.setMap(null);
    gmapRouteLine.setMap(null);
    gmapMarkerA.setMap(null);
    gmapMarkerB.setMap(null);

    const blockedZone = mapPointer === null ? undefined : otherOwner(mapPointer);
    gmapPolygons.forEach((poly, index) => {
      const owner = owners.get(index);
      const isMember = members.has(index);
      const isOther = owner !== undefined && owner !== editingGroupIdx;
      const isHovered = mapPointer === index;

      if (isMember) {
        poly.setOptions(isHovered
          ? { ...GMAP_STYLE_GROUP_MEMBER, strokeColor: '#ffffff', strokeWeight: 3.4, zIndex: 45 }
          : GMAP_STYLE_GROUP_MEMBER);
      } else if (isOther) {
        poly.setOptions(isHovered
          ? { ...GMAP_STYLE_GROUP_OTHER, strokeColor: '#fde047', strokeWeight: 3.2, zIndex: 42 }
          : GMAP_STYLE_GROUP_OTHER);
      } else if (isHovered) {
        poly.setOptions(GMAP_STYLE_HOVER);
      } else {
        poly.setOptions(GMAP_STYLE_DEFAULT);
      }
    });

    const cameraLabel = cameraZone === null || gmapManualCamera ? '' : names[cameraZone];
    get('map-name').textContent = 'Mapa satelital de grupos de destinos. Zonas seleccionadas: ' + members.size + '.'
      + (cameraLabel ? ' Centrado en ' + cameraLabel + '.' : '');
    get('map-group-count').textContent = members.size + (members.size === 1 ? ' zona' : ' zonas');
    get('preview').hidden = mapPointer === null && !cameraLabel;
    if (mapPointer !== null) {
      const state = blockedZone ? ' · En ' + blockedZone.name : (members.has(mapPointer) ? ' · Quitar' : ' · Añadir');
      get('preview').textContent = names[mapPointer] + state;
    } else {
      get('preview').textContent = cameraLabel;
    }

    syncGoogleCamera(destination);
    updateGoogleCameraDataset();
  }

  function initGoogleMap() {
    if (gmapStatus === 'fallback' || gmapStatus === 'ready') return;
    if (!window.google?.maps?.Map) {
      activateSvgFallback('No se pudo inicializar Google Maps. Mostrando el visor de polígonos.');
      return;
    }
    if (gmapLoadTimer) {
      clearTimeout(gmapLoadTimer);
      gmapLoadTimer = 0;
    }

    try {
      gmapStatus = 'ready';
      gmapEl.hidden = false;
      svg.setAttribute('hidden', '');
      svg.style.display = 'none';
      mapNoticeEl.hidden = true;
      mapLabelsBtn.hidden = false;
      mapLabelsBtn.setAttribute('aria-pressed', String(gmapShowLabels));

      gmap = new google.maps.Map(gmapEl, {
        center: { lat: 20.2114, lng: -87.4654 },
        zoom: 11,
        mapTypeId: gmapShowLabels ? 'hybrid' : 'satellite',
        tilt: 0,
        disableDefaultUI: true,
        zoomControl: false,
        mapTypeControl: false,
        streetViewControl: false,
        fullscreenControl: false,
        rotateControl: false,
        scaleControl: true,
        gestureHandling: 'greedy',
        clickableIcons: false,
        keyboardShortcuts: false,
      });

      gmapProjectionOverlay = new google.maps.OverlayView();
      gmapProjectionOverlay.onAdd = () => {};
      gmapProjectionOverlay.draw = () => {};
      gmapProjectionOverlay.onRemove = () => {};
      gmapProjectionOverlay.setMap(gmap);

      gmap.addListener('dragstart', () => {
        gmapManualCamera = true;
        mapPointer = null;
      });
      gmap.addListener('zoom_changed', () => {
        if (!gmapProgrammaticMove) gmapManualCamera = true;
        updateGoogleCameraDataset();
      });
      gmap.addListener('center_changed', () => {
        updateGoogleCameraDataset();
      });
      gmap.addListener('idle', () => {
        gmapProgrammaticMove = false;
        updateGoogleCameraDataset();
      });
      gmap.addListener('tilesloaded', () => {
        gmapTilesLoaded = true;
        updateGoogleCameraDataset();
      });

      updateMapCredit();
      if (rings.length) rebuildGooglePolygons();
      preview();
    } catch (_) {
      activateSvgFallback('No se pudo inicializar la capa satelital de Google Maps. Mostrando el visor de polígonos.');
    }
  }

  function loadGoogleMapsLayer() {
    if (cfg.googleMaps?.enabled === false) {
      activateSvgFallback();
      return;
    }
    const apiKey = String(window.GOOGLE_MAPS_API_KEY || '').trim();
    if (!apiKey || apiKey.includes('TU_API_KEY')) {
      activateSvgFallback('Capa satelital no disponible (falta GOOGLE_MAPS_API_KEY en config.js). Mostrando el visor de polígonos.');
      return;
    }

    const prevAuthFailure = window.gm_authFailure;
    window.gm_authFailure = () => {
      if (typeof prevAuthFailure === 'function') {
        try { prevAuthFailure(); } catch (_) {}
      }
      activateSvgFallback('Google Maps rechazó la clave o el dominio actual. Mostrando el visor de polígonos.');
    };

    if (window.google?.maps?.Map) {
      initGoogleMap();
      return;
    }

    gmapStatus = 'loading';
    const cbName = '__onrouteTrInitGmaps';
    window[cbName] = () => {
      delete window[cbName];
      initGoogleMap();
    };

    gmapLoadTimer = window.setTimeout(() => {
      if (gmapStatus !== 'ready') {
        activateSvgFallback('La capa satelital de Google Maps tardó demasiado en responder. Mostrando el visor de polígonos.');
      }
    }, 8000);

    const script = document.createElement('script');
    const lang = encodeURIComponent(cfg.googleMaps?.language || 'es');
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}&language=${lang}&v=weekly&loading=async&callback=${cbName}`;
    script.async = true;
    script.defer = true;
    script.onerror = () => {
      activateSvgFallback('No se pudo cargar la capa satelital de Google Maps. Mostrando el visor de polígonos.');
    };
    document.head.appendChild(script);
  }

  // Utilidades de solo lectura para inspección y pruebas automatizadas del mapa.
  root.onrouteMapDebug = {
    getEngine: () => (gmapStatus === 'ready' && gmap ? 'google' : 'svg'),
    getPolygonsCount: () => (gmapStatus === 'ready' && gmap ? gmapPolygons.length : svg.querySelectorAll('polygon[data-zone]').length),
    isTilesLoaded: () => gmapTilesLoaded,
    getCamera: () => {
      if (gmapStatus === 'ready' && gmap) {
        const c = gmap.getCenter();
        const b = gmap.getBounds();
        return {
          engine: 'google',
          lat: c ? c.lat() : null,
          lng: c ? c.lng() : null,
          zoom: gmap.getZoom(),
          zone: cameraZone === null ? '' : (names[cameraZone] || ''),
          bounds: b ? b.toJSON() : null,
          mapType: gmap.getMapTypeId(),
        };
      }
      return {
        engine: 'svg',
        cameraX: Number(svg.dataset.cameraX || 0),
        cameraY: Number(svg.dataset.cameraY || 0),
        cameraScale: Number(svg.dataset.cameraScale || 0),
        zone: svg.dataset.cameraZone || '',
      };
    },
    getZoneGeo: (index) => {
      const zb = gmapZoneBounds[index];
      return {
        name: names[index] || '',
        center: gmapZoneCenters[index] || null,
        bounds: zb ? zb.toJSON() : null,
      };
    },
    getZoneScreenPoint: (index) => {
      if (gmapStatus === 'ready' && gmap && gmapProjectionOverlay && gmapZoneCenters[index]) {
        const proj = gmapProjectionOverlay.getProjection();
        if (!proj) return null;
        const pt = proj.fromLatLngToContainerPixel(new google.maps.LatLng(gmapZoneCenters[index]));
        if (!pt) return null;
        const rect = gmapEl.getBoundingClientRect();
        return { x: rect.left + pt.x, y: rect.top + pt.y, localX: pt.x, localY: pt.y };
      }
      return null;
    },
    getPolygonVertexScreenPoint: (index, vertexIdx = 0) => {
      if (gmapStatus === 'ready' && gmap && gmapProjectionOverlay && gmapPolygons[index]) {
        const proj = gmapProjectionOverlay.getProjection();
        const path = gmapPolygons[index].getPath();
        if (!proj || !path || !path.getLength()) return null;
        const ll = path.getAt(vertexIdx % path.getLength());
        const pt = proj.fromLatLngToContainerPixel(ll);
        if (!pt) return null;
        return { lat: ll.lat(), lng: ll.lng(), localX: pt.x, localY: pt.y };
      }
      return null;
    },
  };

  // ── Dibujo SVG y Cámara (port fiel de la demo) ──────────────
  function put(parent, name, attrs, value) {
    const element = document.createElementNS('http://www.w3.org/2000/svg', name);
    Object.entries(attrs).forEach(([attr, attrValue]) => element.setAttribute(attr, attrValue));
    if (value !== undefined) element.textContent = value;
    parent.append(element);
    return element;
  }

  function fitMap(zones, width, height) {
    const areas = zones?.map((zone) => bounds[zone]).filter(Boolean);
    const minX = areas?.length ? Math.min(...areas.map((b) => b.minX)) : allBounds.minX;
    const maxX = areas?.length ? Math.max(...areas.map((b) => b.maxX)) : allBounds.maxX;
    const minY = areas?.length ? Math.min(...areas.map((b) => b.minY)) : allBounds.minY;
    const maxY = areas?.length ? Math.max(...areas.map((b) => b.maxY)) : allBounds.maxY;
    return {
      x: (minX + maxX) / 2,
      y: (minY + maxY) / 2,
      scale: Math.min((width - 66) / Math.max(maxX - minX, .006), (height - 70) / Math.max(maxY - minY, .006)),
    };
  }

  function automaticCamera(fitTo, width, height) {
    if (overview) return fitMap(null, width, height);
    if (cameraZone !== null && (activeView === 'groups' || fitTo === destination)) return fitMap([cameraZone], width, height);
    if (activeView === 'groups' && members.size) return fitMap([...members], width, height);
    return fitMap([origin, fitTo], width, height);
  }

  function drawScale(scale, middleY, height) {
    const lat = Math.atan(Math.sinh(middleY * Math.PI / 180)) * 180 / Math.PI;
    const pxPerKm = scale / (111.32 * Math.cos(lat * Math.PI / 180));
    const candidates = [.1, .2, .5, 1, 2, 5, 10, 20, 50, 100, 200];
    let distanceLabel;
    for (let i = candidates.length - 1; i >= 0; i--) {
      if (candidates[i] * pxPerKm <= 73) { distanceLabel = candidates[i]; break; }
    }
    const compass = put(svg, 'g', { fill: 'var(--or-soft)', 'aria-hidden': true, 'pointer-events': 'none', 'font-size': 10, 'font-weight': 700 });
    put(compass, 'text', { x: 15, y: 15, 'text-anchor': 'middle' }, 'N');
    put(compass, 'path', { d: 'M15 20l-4 10 4-2 4 2z' });
    if (distanceLabel) {
      const size = distanceLabel * pxPerKm;
      put(compass, 'path', { d: 'M12 ' + (height - 13) + 'h' + size, stroke: 'var(--or-soft)', 'stroke-width': 2 });
      put(compass, 'text', { x: 12, y: height - 19 }, distanceLabel < 1 ? distanceLabel * 1000 + ' m' : distanceLabel + ' km');
    }
  }

  function layoutMap(camera, width, height) {
    svg.replaceChildren(get('map-name'));
    svg.setAttribute('viewBox', '0 0 ' + width + ' ' + height);
    const { x: middleX, y: middleY, scale } = camera;
    const pixel = ([x, y]) => [width / 2 + (x - middleX) * scale, height / 2 - (y - middleY) * scale];
    const gridStep = [0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5].find((step) => step * scale >= 38) ?? 5;
    const grid = put(svg, 'g', { stroke: 'var(--or-grid)', 'stroke-width': 1, 'aria-hidden': true });
    for (let x = Math.ceil((middleX - width / (2 * scale)) / gridStep) * gridStep; x < middleX + width / (2 * scale); x += gridStep) {
      const [left] = pixel([x, 0]);
      put(grid, 'line', { x1: left, x2: left, y1: 0, y2: height });
    }
    for (let y = Math.ceil((middleY - height / (2 * scale)) / gridStep) * gridStep; y < middleY + height / (2 * scale); y += gridStep) {
      const [, top] = pixel([0, y]);
      put(grid, 'line', { x1: 0, x2: width, y1: top, y2: top });
    }

    const shapePoints = projected.map((ring) =>
      ring.map((p) => pixel(p).map((value) => value.toFixed(2)).join(',')).join(' ')
    );
    const polygons = put(svg, 'g', { 'aria-hidden': true });
    order.forEach((index) => put(polygons, 'polygon', {
      points: shapePoints[index],
      fill: 'var(--or-map-polygon)',
      stroke: 'var(--or-map-outline)',
      'stroke-width': .9,
      'stroke-linejoin': 'round',
      'data-zone': index,
      class: 'cursor-interaction',
    }));
    const overlay = put(svg, 'g', { 'aria-hidden': true, 'pointer-events': 'none' });
    drawScale(scale, middleY, height);
    return { shapePoints, positions: centers.map(pixel), overlay };
  }

  function mapFrame(fitTo) {
    if (!names.length) return null;
    const width = svg.clientWidth;
    const height = svg.clientHeight;
    if (width <= 66 || height <= 70) return null;
    const camera = manualCamera ?? automaticCamera(fitTo, width, height);
    const frame = [camera.x, camera.y, camera.scale, width, height].join(':');
    if (mapView?.frame !== frame) mapView = { frame, camera, ...layoutMap(camera, width, height) };
    mapView.fitTo = fitTo;
    // Exponer cámara actual para diagnóstico y pruebas automatizadas.
    svg.dataset.cameraX = String(camera.x.toFixed(6));
    svg.dataset.cameraY = String(camera.y.toFixed(6));
    svg.dataset.cameraScale = String(camera.scale.toFixed(2));
    svg.dataset.cameraZone = cameraZone === null ? '' : names[cameraZone];
    return mapView;
  }

  function drawMap(to, fitTo) {
    const view = mapFrame(fitTo);
    if (!view) return;
    const pair = [view.frame, origin, to, destination].join(':');
    if (pair === renderedPair) return;
    renderedPair = pair;
    get('map-name').textContent = 'Polígonos de ' + names[origin] + ' y ' + names[to] + '.';
    const { shapePoints, positions, overlay: annotation } = view;
    annotation.replaceChildren();
    const highlight = (index, fill, stroke, extra = {}) => put(annotation, 'polygon', {
      points: shapePoints[index], fill, stroke, 'stroke-width': 1.8, 'stroke-linejoin': 'round', ...extra,
    });
    highlight(origin, 'var(--or-a-wash)', 'var(--or-a)');
    if (origin === to) {
      highlight(to, 'transparent', 'var(--or-b)', { 'stroke-dasharray': '4 4' });
    } else {
      highlight(to, 'var(--or-b-wash)', 'var(--or-b)', to === destination ? {} : { 'stroke-dasharray': '4 3' });
    }

    const [ax, ay] = positions[origin];
    const [bx, by] = positions[to];
    const marker = (x, y, label, tone) => {
      put(annotation, 'rect', { x: x - (label.length > 1 ? 17 : 10), y: y - 10, width: label.length > 1 ? 34 : 20, height: 20, rx: 8, fill: tone, stroke: 'var(--or-paper)', 'stroke-width': 2 });
      put(annotation, 'text', { x, y: y + 3.7, fill: 'var(--or-marker-ink)', 'text-anchor': 'middle', 'font-size': 11, 'font-weight': 800 }, label);
    };
    if (origin === to) {
      marker(ax, ay, 'A/B', 'var(--or-a)');
    } else {
      const distance = Math.hypot(bx - ax, by - ay);
      const ux = distance ? (bx - ax) / distance : 1;
      const uy = distance ? (by - ay) / distance : 0;
      const spread = Math.max(0, (53 - distance) / 2);
      const xa = ax - ux * spread, ya = ay - uy * spread;
      const xb = bx + ux * spread, yb = by + uy * spread;
      const tipX = xb - ux * 14, tipY = yb - uy * 14;
      put(annotation, 'line', { x1: xa + ux * 12, y1: ya + uy * 12, x2: tipX, y2: tipY, stroke: 'var(--or-ink)', 'stroke-width': 1.5, 'stroke-dasharray': '3 3' });
      const baseX = tipX - ux * 7, baseY = tipY - uy * 7;
      put(annotation, 'polygon', { points: [[tipX, tipY], [baseX - uy * 3, baseY + ux * 3], [baseX + uy * 3, baseY - ux * 3]].map((p) => p.join(',')).join(' '), fill: 'var(--or-ink)' });
      if (spread > 0) {
        put(annotation, 'circle', { cx: ax, cy: ay, r: 2.2, fill: 'var(--or-a)' });
        put(annotation, 'circle', { cx: bx, cy: by, r: 2.2, fill: 'var(--or-b)' });
      }
      marker(xa, ya, 'A', 'var(--or-a)');
      marker(xb, yb, 'B', 'var(--or-b)');
    }
  }

  function renderGroupMap() {
    const view = mapFrame(destination);
    if (!view) return;
    renderedPair = '';
    const { shapePoints, overlay } = view;
    overlay.replaceChildren();
    const polygon = (index, fill, stroke, width, dash) => put(overlay, 'polygon', {
      points: shapePoints[index], fill, stroke, 'stroke-width': width, 'stroke-linejoin': 'round', 'stroke-dasharray': dash,
    });
    const blockedZone = mapPointer === null ? undefined : otherOwner(mapPointer);
    owners.forEach((owner, zone) => {
      if (owner !== editingGroupIdx) polygon(zone, 'var(--or-b-wash)', 'var(--or-b)', 1.4, '3 2');
    });
    members.forEach((zone) => polygon(zone, 'var(--or-a-wash)', 'var(--or-a)', 1.8, 'none'));
    if (mapPointer !== null) {
      polygon(mapPointer, 'transparent', blockedZone ? 'var(--or-b)' : 'var(--or-a)', 2.4, '3 2');
    }
    const cameraLabel = cameraZone === null || manualCamera ? '' : names[cameraZone];
    get('map-name').textContent = 'Mapa de grupos de destinos. Zonas seleccionadas: ' + members.size + '.'
      + (cameraLabel ? ' Centrado en ' + cameraLabel + '.' : '');
    get('map-group-count').textContent = members.size + (members.size === 1 ? ' zona' : ' zonas');
    get('preview').hidden = mapPointer === null && !cameraLabel;
    if (mapPointer !== null) {
      const state = blockedZone ? ' · En ' + blockedZone.name : (members.has(mapPointer) ? ' · Quitar' : ' · Añadir');
      get('preview').textContent = names[mapPointer] + state;
    } else {
      get('preview').textContent = cameraLabel;
    }
  }

  function preview() {
    if (!names.length || activeView === 'history') return;
    const useGoogle = gmapStatus === 'ready' && Boolean(gmap);
    if (activeView === 'groups') {
      if (useGoogle) renderGoogleGroupMap();
      else renderGroupMap();
      return;
    }
    const tablePreview = tablePointer ?? tableFocus ?? destination;
    const to = mapPointer ?? tablePreview;
    rows.querySelectorAll('tr[data-dest]').forEach((row) => {
      const index = Number(row.dataset.dest);
      row.classList.toggle('or-hovered', index === to && index !== destination);
      row.classList.toggle('or-active', index === destination);
      row.querySelector('button').setAttribute('aria-pressed', String(index === destination));
    });
    get('map-origin').textContent = names[origin];
    get('map-destination').textContent = names[to];
    get('preview').textContent = mapPointer !== null ? names[to] : 'Vista previa';
    get('preview').hidden = (to === destination && mapPointer === null);
    if (useGoogle) {
      drawGoogleRatesMap(to, mapPointer === null ? tablePreview : (gmapFitTo ?? destination));
    } else {
      drawMap(to, mapPointer === null ? tablePreview : (mapView?.fitTo ?? destination));
    }
  }

  function frameSelection(zone = null, all = false) {
    overview = all;
    cameraZone = zone;
    manualCamera = null;
    gmapManualCamera = false;
    gmapLastCameraKey = '';
    tablePointer = tableFocus = mapPointer = null;
  }

  function renderRows() {
    tablePointer = tableFocus = null;
    rows.replaceChildren();
    if (!names.length) return;
    for (const index of filtered.slice(page * pageSize, (page + 1) * pageSize)) {
      const row = rows.insertRow();
      row.dataset.dest = index;
      row.insertCell().textContent = names[index];
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'or-rate';
      const route = key(origin, index);
      const draft = drafts.get(route);
      const group = groups[owners.get(index)];
      const shown = Number(adjustedCents(draft ?? prices[origin][index], group)) / 100;
      const label = group
        ? group.name + ' · ' + ruleLabel(group) + (draft !== undefined ? ' · Borrador' : '')
        : (draft === undefined ? '' : 'Borrador');
      button.textContent = money.format(shown);
      button.setAttribute('aria-label', names[index] + ', ' + money.format(shown) + ' MXN' + (label ? ', ' + label : ''));
      if (label) {
        const tag = document.createElement('span');
        tag.className = 'or-draft-tag';
        tag.textContent = label;
        button.append(tag);
      }
      row.insertCell().append(button);
      row.addEventListener('pointerenter', (event) => {
        if (event.pointerType === 'touch') return;
        tablePointer = index;
        preview();
      });
      row.addEventListener('pointerleave', () => {
        tablePointer = null;
        preview();
      });
      button.addEventListener('focus', () => { tableFocus = index; preview(); });
      button.addEventListener('blur', () => { tableFocus = null; preview(); });
      button.addEventListener('click', () => chooseDestination(index));
    }
    if (!filtered.length) {
      const cell = rows.insertRow().insertCell();
      cell.colSpan = 2;
      cell.textContent = 'No hay destinos que coincidan con la búsqueda.';
    }
    get('page-info').textContent = filtered.length
      ? (page * pageSize + 1) + '–' + Math.min((page + 1) * pageSize, filtered.length) + ' de ' + filtered.length + ' destinos'
      : '0 destinos';
    get('prev').disabled = page === 0;
    get('next').disabled = (page + 1) * pageSize >= filtered.length;
    preview();
  }

  function renderEditor() {
    if (!names.length) return;
    const route = key(origin, destination);
    const base = prices[origin][destination];
    const draft = drafts.get(route);
    const publishedVal = publishedQuoteFor(origin, destination);

    get('selected').textContent = names[origin] + ' → ' + names[destination];
    get('base').textContent = money.format(base);
    get('public').textContent = publishedVal === null ? 'No cotizable' : money.format(publishedVal);
    get('public').classList.toggle('or-warning', publishedVal === null);
    get('rule').hidden = !external.has(origin);
    get('rule').textContent = 'Salidas fuera de la base de Tulum · Mínimo de ' + money.format(minimum) + ' MXN sobre tarifa final de solo ida.';
    input.value = String(draft ?? base);
    input.removeAttribute('aria-invalid');
    get('error').hidden = true;

    const group = groups[owners.get(destination)];
    get('group-quote').hidden = !group;
    if (group) {
      const total = Number(adjustedCents(draft ?? base, group)) / 100;
      get('group-quote-name').textContent = group.name + ' · ' + ruleLabel(group);
      get('group-quote-total').textContent = money.format(total) + ' MXN';
      get('group-quote-public').textContent = simulatedQuote(total);
    }

    get('draft-bar').hidden = draft === undefined;
    if (draft !== undefined) {
      get('draft-message').textContent = group
        ? 'Borrador individual guardado · Base en borrador: ' + money.format(draft) + ' MXN'
        : 'Borrador individual guardado · Simulación del cotizador: ' + simulatedQuote(draft);
    }
  }

  function chooseDestination(index) {
    const changed = destination !== index;
    destination = index;
    frameSelection(index);
    const position = filtered.indexOf(index);
    if (position === -1) {
      search.value = '';
      filtered = order;
    }
    const nextPage = pageAt(position === -1 ? index : position);
    if (position === -1 || page !== nextPage) {
      page = nextPage;
      renderRows();
    } else {
      preview();
    }
    if (changed) renderEditor();
  }

  function selectOrigin(nextOrigin, nextDestination, focusZone) {
    frameSelection(focusZone);
    origin = nextOrigin;
    destination = nextDestination;
    originField.value = String(origin);
    search.value = '';
    filtered = order;
    page = pageAt(destination);
    renderRows();
    renderEditor();
  }

  // ── Vista y lógica de Grupos ─────────────────────────────────
  function renderGroupPicker() {
    groupPicker.replaceChildren(new Option('Nuevo grupo', ''));
    groups.forEach((group, index) => groupPicker.add(new Option(group.name, index)));
    groupPicker.value = editingGroupIdx === null ? '' : String(editingGroupIdx);
    get('group-delete').hidden = editingGroupIdx === null || !cfg.caps?.edit;
  }

  function updateGroupUnit() {
    const percent = get('group-unit').value === 'percent';
    get('group-unit-label').textContent = percent ? 'Valor (%)' : 'Monto (MXN)';
    get('group-value').placeholder = percent ? '10' : '55';
  }

  function openGroup(index) {
    editingGroupIdx = index;
    const group = index !== null ? groups[index] : null;
    members = new Set(group?.zones || []);
    get('group-name').value = group?.name ?? '';
    get('group-action').value = group?.action ?? 'discount';
    get('group-unit').value = group?.unit ?? 'percent';
    get('group-value').value = group ? String(group.value / 100) : '';
    get('group-status').textContent = '';
    get('group-error').hidden = true;
    get('group-only').checked = false;
    get('group-delete').hidden = !group || !cfg.caps?.edit;
    memberSearch.value = '';
    membersPage = 0;
    if (activeView === 'groups') frameSelection();
    updateGroupUnit();
    renderGroupZones();
    if (activeView === 'groups') preview();
  }

  function groupError(message) {
    const status = get('group-error');
    status.textContent = message;
    status.hidden = false;
  }

  function renderGroupZones(focusZone) {
    const list = get('group-list');
    const term = normalize(memberSearch.value.trim());
    const only = get('group-only').checked;
    const matches = order.filter((zone) => matchingNames[zone].includes(term) && (!only || members.has(zone)));
    membersPage = Math.min(membersPage, Math.max(0, Math.ceil(matches.length / membersPageSize) - 1));
    list.replaceChildren();
    let nextFocus;
    const start = membersPage * membersPageSize;
    for (const zone of matches.slice(start, start + membersPageSize)) {
      const owner = otherOwner(zone);
      const row = document.createElement('label');
      row.className = 'or-check or-member';
      row.classList.toggle('or-member-picked', members.has(zone));
      row.classList.toggle('or-member-owned', Boolean(owner));
      row.dataset.zoneIdx = String(zone);
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = members.has(zone);
      checkbox.disabled = Boolean(owner) || !cfg.caps?.edit;
      checkbox.addEventListener('change', () => toggleGroupZone(zone, zone));
      const text = document.createElement('span');
      text.textContent = names[zone];
      if (owner) {
        const note = document.createElement('small');
        note.textContent = 'En ' + owner.name;
        text.append(note);
      }
      row.append(checkbox, text);
      list.append(row);
      if (focusZone === zone) nextFocus = checkbox;
    }
    if (!matches.length) {
      const empty = document.createElement('p');
      empty.className = 'or-member';
      empty.textContent = 'No hay zonas que mostrar.';
      list.append(empty);
    }
    get('group-pages').textContent = matches.length
      ? (start + 1) + '–' + Math.min(start + membersPageSize, matches.length) + ' de ' + matches.length + ' zonas'
      : '0 zonas';
    get('group-prev').disabled = membersPage === 0;
    get('group-next').disabled = start + membersPageSize >= matches.length;
    get('group-count').textContent = members.size === 1 ? '1 zona seleccionada' : members.size + ' zonas seleccionadas';
    if (focusZone !== undefined) (nextFocus ?? get('group-only')).focus();
  }

  function toggleGroupZone(zone, focusZone) {
    const owner = otherOwner(zone);
    if (owner) {
      groupError(names[zone] + ' ya pertenece a «' + owner.name + '». Quítala de ese grupo para añadirla aquí.');
      return;
    }
    if (members.has(zone)) {
      members.delete(zone);
    } else {
      members.add(zone);
      frameSelection(zone);
    }
    get('group-status').textContent = '';
    get('group-error').hidden = true;
    renderGroupZones(focusZone);
    preview();
  }

  async function saveGroup() {
    const name = get('group-name').value.trim();
    const action = get('group-action').value;
    const unit = get('group-unit').value;
    const rawValue = get('group-value').value.trim();
    const value = parseCents(rawValue);
    if (!name) {
      groupError('Escribe un nombre para el grupo.');
      get('group-name').focus();
      return;
    }
    if (!value || (action === 'discount' && unit === 'percent' && value > 10000)) {
      groupError('Escribe un valor mayor a cero. Los descuentos porcentuales admiten hasta 100%.');
      get('group-value').focus();
      return;
    }

    const editing = editingGroupIdx !== null ? groups[editingGroupIdx] : null;
    const selectedZoneIds = [...members].sort((a, b) => a - b).map((idx) => zoneIds[idx]);
    const payload = {
      name,
      action,
      unit,
      value_raw: rawValue,
      zone_ids: selectedZoneIds,
      ...(editing ? { version: editing.version } : {}),
    };

    get('group-save').disabled = true;
    get('group-error').hidden = true;
    try {
      const res = editing
        ? await api('/admin/groups/' + editing.id, { method: 'PUT', body: JSON.stringify(payload) })
        : await api('/admin/groups', { method: 'POST', body: JSON.stringify(payload) });

      applyBootstrap(res.bootstrap);
      const savedIdx = groups.findIndex((g) => g.id === res.group.id);
      if (savedIdx >= 0) {
        editingGroupIdx = savedIdx;
        members = new Set(groups[savedIdx].zones);
        renderGroupPicker();
        renderGroupZones();
        preview();
        get('group-status').textContent = 'Guardado · ' + ruleLabel(groups[savedIdx]);
      }
      showGlobalFeedback('Grupo guardado en borrador. Publica cuando estés listo para aplicarlo al sitio.');
    } catch (err) {
      groupError(err.message);
      if (err.status === 409) {
        // Refrescar estado del servidor para mostrar el grupo ganador actualizado.
        try {
          const fresh = await api('/admin/bootstrap');
          applyBootstrap(fresh);
          renderGroupZones();
          preview();
        } catch (_) {}
      }
    } finally {
      get('group-save').disabled = !cfg.caps?.edit;
    }
  }

  async function deleteGroup() {
    const editing = editingGroupIdx !== null ? groups[editingGroupIdx] : null;
    if (!editing) return;
    if (!window.confirm(`¿Eliminar el grupo «${editing.name}» del borrador? Sus zonas quedarán libres.`)) return;
    get('group-delete').disabled = true;
    try {
      const res = await api('/admin/groups/' + editing.id, { method: 'DELETE' });
      editingGroupIdx = null;
      members = new Set();
      applyBootstrap(res.bootstrap);
      openGroup(null);
      showGlobalFeedback(`Grupo «${editing.name}» eliminado del borrador.`);
    } catch (err) {
      groupError(err.message);
    } finally {
      get('group-delete').disabled = !cfg.caps?.edit;
    }
  }

  // ── Borradores individuales ──────────────────────────────────
  async function saveDraft() {
    const raw = input.value.trim();
    const cents = parseCents(raw);
    if (cents === null) {
      input.setAttribute('aria-invalid', 'true');
      get('error').textContent = 'Escribe un importe en MXN con hasta dos decimales, por ejemplo 125.50.';
      get('error').hidden = false;
      input.focus();
      return;
    }
    get('save').disabled = true;
    get('error').hidden = true;
    try {
      const res = await api(`/admin/rates/${zoneIds[origin]}/${zoneIds[destination]}`, {
        method: 'PUT',
        body: JSON.stringify({ amount: raw }),
      });
      applyBootstrap(res.bootstrap);
      get('notice').textContent = get('draft-message').textContent;
      showGlobalFeedback(`Borrador guardado para ${names[origin]} → ${names[destination]}.`);
    } catch (err) {
      input.setAttribute('aria-invalid', 'true');
      get('error').textContent = err.message;
      get('error').hidden = false;
      input.focus();
    } finally {
      get('save').disabled = !cfg.caps?.edit;
    }
  }

  async function discardDraft() {
    get('discard').disabled = true;
    get('error').hidden = true;
    try {
      const res = await api(`/admin/rates/${zoneIds[origin]}/${zoneIds[destination]}`, {
        method: 'DELETE',
      });
      applyBootstrap(res.bootstrap);
      get('notice').textContent = 'Borrador descartado.';
      showGlobalFeedback(`Borrador descartado para ${names[origin]} → ${names[destination]}.`);
      input.focus();
    } catch (err) {
      get('error').textContent = err.message;
      get('error').hidden = false;
    } finally {
      get('discard').disabled = !cfg.caps?.edit;
    }
  }

  // ── Previsualización de publicación, Publicación, Historial y Reversión ──
  async function openPublishModal() {
    const modal = get('publish-modal');
    const summaryEl = get('publish-summary');
    const availEl = get('publish-availability');
    const errEl = get('publish-error');
    const confirmBtn = get('publish-confirm');
    const refreshBtn = get('publish-refresh');

    currentPreviewToken = null;
    currentPreviewActiveRevId = null;
    errEl.hidden = true;
    refreshBtn.hidden = true;
    summaryEl.textContent = 'Analizando cambios respecto a la revisión activa…';
    availEl.replaceChildren();
    confirmBtn.disabled = true;
    modal.hidden = false;

    try {
      const previewData = await api('/admin/publish-preview');
      currentPreviewToken = previewData.preview_token || null;
      currentPreviewActiveRevId = previewData.active_revision_id ?? null;
      const enabled = previewData.availability_changes?.newly_enabled || [];
      const blocked = previewData.availability_changes?.newly_blocked || [];

      summaryEl.textContent =
        `Revisión actual: v${previewData.active_version} · Cambios de importe: ${previewData.price_changed_count} · ` +
        `Se habilitarán: ${enabled.length} · Se bloquearán: ${blocked.length} · ` +
        `Total tras publicar: ${previewData.next_quotable_count.toLocaleString('es-MX')} cotizables / ${previewData.next_blocked_count.toLocaleString('es-MX')} bloqueadas.`;

      const buildBox = (title, items, emptyText) => {
        const box = document.createElement('div');
        box.className = 'or-avail-box';
        const h4 = document.createElement('h4');
        h4.textContent = `${title} (${items.length})`;
        box.append(h4);
        if (!items.length) {
          const p = document.createElement('p');
          p.textContent = emptyText;
          p.style.fontSize = '11px';
          p.style.color = 'var(--or-soft)';
          box.append(p);
        } else {
          const ul = document.createElement('ul');
          ul.className = 'or-avail-list';
          items.forEach((item) => {
            const li = document.createElement('li');
            li.textContent = `${item.origin_name} → ${item.dest_name}: ${money.format(item.previous_mxn)} → ${money.format(item.new_mxn)}` +
              (item.group_name ? ` (${item.group_name})` : '');
            ul.append(li);
          });
          box.append(ul);
        }
        return box;
      };

      availEl.append(
        buildBox('Rutas que se habilitarán (≥ $1,400 MXN)', enabled, 'Ninguna ruta nueva se habilitará.'),
        buildBox('Rutas que se bloquearán (< $1,400 MXN)', blocked, 'Ninguna ruta cotizable se bloqueará.')
      );
      confirmBtn.disabled = !cfg.caps?.publish || !currentPreviewToken;
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
      refreshBtn.hidden = false;
    }
  }

  async function confirmPublish() {
    const confirmBtn = get('publish-confirm');
    const refreshBtn = get('publish-refresh');
    const errEl = get('publish-error');
    if (!currentPreviewToken) {
      errEl.textContent = 'Genera una nueva previsualización antes de publicar.';
      errEl.hidden = false;
      refreshBtn.hidden = false;
      return;
    }
    confirmBtn.disabled = true;
    errEl.hidden = true;
    try {
      const note = get('publish-note').value.trim();
      const res = await api('/admin/publish', {
        method: 'POST',
        body: JSON.stringify({
          note,
          preview_token: currentPreviewToken,
          expected_active_revision_id: currentPreviewActiveRevId,
        }),
      });
      currentPreviewToken = null;
      currentPreviewActiveRevId = null;
      get('publish-note').value = '';
      get('publish-modal').hidden = true;
      applyBootstrap(res.bootstrap);
      renderHistoryRows(res.revisions || []);
      showGlobalFeedback(`Revisión v${res.published.version_number} publicada correctamente (${res.published.quotable_count.toLocaleString('es-MX')} cotizables).`);
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
      if (err.status === 409 && err.code === 'publish_preview_stale') {
        currentPreviewToken = null;
        confirmBtn.disabled = true;
        refreshBtn.hidden = false;
        try {
          const fresh = await api('/admin/bootstrap');
          applyBootstrap(fresh);
        } catch (_) {}
      } else {
        confirmBtn.disabled = !cfg.caps?.publish;
      }
    }
  }

  async function loadHistory() {
    const tbody = get('history-rows');
    tbody.replaceChildren();
    const tr = tbody.insertRow();
    const td = tr.insertCell();
    td.colSpan = 5;
    td.textContent = 'Cargando historial…';
    try {
      const res = await api('/admin/revisions');
      renderHistoryRows(res.revisions || []);
    } catch (err) {
      td.textContent = 'Error al cargar historial: ' + err.message;
    }
  }

  function renderHistoryRows(revisions) {
    const tbody = get('history-rows');
    tbody.replaceChildren();
    if (!revisions.length) {
      const td = tbody.insertRow().insertCell();
      td.colSpan = 5;
      td.textContent = 'Aún no hay revisiones publicadas.';
      return;
    }
    revisions.forEach((rev) => {
      const tr = tbody.insertRow();
      tr.dataset.revisionId = String(rev.id);

      const tdVer = tr.insertCell();
      const strong = document.createElement('strong');
      strong.textContent = 'v' + rev.version_number;
      tdVer.append(strong);
      if (rev.is_active) {
        const pill = document.createElement('span');
        pill.className = 'or-pill-active';
        pill.textContent = 'Activa';
        tdVer.append(pill);
      }
      if (rev.reverted_from_version) {
        const pill = document.createElement('span');
        pill.className = 'or-pill-revert';
        pill.textContent = 'Revertida de v' + rev.reverted_from_version;
        tdVer.append(pill);
      }

      const tdDate = tr.insertCell();
      tdDate.textContent = rev.published_at + ' · ' + rev.published_by_name;

      const tdNote = tr.insertCell();
      tdNote.textContent = (rev.note || 'Sin nota') + ` (${rev.draft_overrides_count} tarifas editadas, ${rev.groups_count} grupos)`;

      const tdAvail = tr.insertCell();
      tdAvail.textContent = `${rev.quotable_count.toLocaleString('es-MX')} cotizables · ${rev.blocked_count.toLocaleString('es-MX')} bloqueadas`;

      const tdActions = tr.insertCell();
      const wrap = document.createElement('div');
      wrap.className = 'or-rev-actions';

      const revertBtn = document.createElement('button');
      revertBtn.type = 'button';
      revertBtn.textContent = 'Revertir publicación';
      revertBtn.disabled = rev.is_active || !cfg.caps?.publish;
      revertBtn.dataset.action = 'revert';
      revertBtn.addEventListener('click', () => handleRevert(rev));

      const restoreDraftBtn = document.createElement('button');
      restoreDraftBtn.type = 'button';
      restoreDraftBtn.textContent = 'Cargar al borrador';
      restoreDraftBtn.disabled = !cfg.caps?.edit;
      restoreDraftBtn.dataset.action = 'restore-draft';
      restoreDraftBtn.addEventListener('click', () => handleRestoreDraft(rev));

      wrap.append(revertBtn, restoreDraftBtn);
      tdActions.append(wrap);
    });
  }

  async function handleRevert(rev) {
    if (!window.confirm(`¿Revertir el sitio público a la revisión v${rev.version_number}? Se creará una nueva revisión pública y tu borrador de trabajo actual se conservará intacto.`)) {
      return;
    }
    try {
      const res = await api(`/admin/revisions/${rev.id}/revert`, { method: 'POST', body: JSON.stringify({}) });
      applyBootstrap(res.bootstrap);
      renderHistoryRows(res.revisions || []);
      showGlobalFeedback(`Sitio público revertido a v${rev.version_number} (nueva revisión activa v${res.reverted.version_number}). Tu borrador de trabajo se conservó sin cambios.`);
    } catch (err) {
      showGlobalFeedback(err.message, true);
    }
  }

  async function handleRestoreDraft(rev) {
    if (!window.confirm(`¿Cargar las tarifas y grupos de v${rev.version_number} en tu borrador de trabajo? Esto reemplazará tus borradores actuales pero NO publicará cambios todavía.`)) {
      return;
    }
    try {
      const res = await api(`/admin/revisions/${rev.id}/restore-draft`, { method: 'POST', body: JSON.stringify({}) });
      applyBootstrap(res.bootstrap);
      showGlobalFeedback(`Borrador de trabajo cargado desde v${rev.version_number}. Puedes revisarlo y publicar cuando gustes.`);
    } catch (err) {
      showGlobalFeedback(err.message, true);
    }
  }

  // ── Navegación entre vistas ──────────────────────────────────
  function setView(nextView) {
    activeView = nextView;
    const isRates = nextView === 'rates';
    const isGroups = nextView === 'groups';
    const isHistory = nextView === 'history';

    frameSelection();
    get('rates-view').setAttribute('aria-pressed', String(isRates));
    get('groups-view').setAttribute('aria-pressed', String(isGroups));
    get('history-view').setAttribute('aria-pressed', String(isHistory));

    get('workspace').hidden = isHistory;
    get('rates-panel').hidden = !isRates;
    get('route-editor').hidden = !isRates;
    get('route-key').hidden = !isRates;
    get('groups-panel').hidden = !isGroups;
    get('group-key').hidden = !isGroups;
    get('history-panel').hidden = !isHistory;
    get('workspace').classList.toggle('or-group-mode', isGroups);

    get('map-hint').textContent = isGroups ? 'Elige zonas del grupo · Arrastra para mover el mapa' : 'Elige el destino B · Arrastra para mover el mapa';
    updateMapCredit();
    get('fit').textContent = isGroups ? 'Ver grupo' : 'Ver A y B';

    if (isGroups) {
      renderGroupZones();
      preview();
    } else if (isRates) {
      renderRows();
      renderEditor();
    } else if (isHistory) {
      loadHistory();
    }

    if (!isHistory && gmapStatus === 'ready' && gmap) {
      requestAnimationFrame(() => {
        if (!gmap) return;
        google.maps.event.trigger(gmap, 'resize');
        gmapLastCameraKey = '';
        preview();
      });
    }
  }

  // ── Eventos de mapa (hover, clic, arrastre, zoom, teclado) ───
  const mapZone = (target) => {
    const index = target?.getAttribute?.('data-zone');
    return index === null || index === undefined ? null : Number(index);
  };
  function previewMapZone(event) {
    if (drag || event.pointerType === 'touch') return;
    const next = mapZone(event.target);
    if (next === mapPointer) return;
    mapPointer = next;
    preview();
  }
  svg.addEventListener('pointerover', previewMapZone);
  svg.addEventListener('pointermove', previewMapZone);
  svg.addEventListener('pointerleave', () => {
    if (drag && !drag.moved) drag = null;
    if (mapPointer === null) return;
    mapPointer = null;
    preview();
  });
  svg.addEventListener('click', (event) => {
    if (suppressMapClick) {
      suppressMapClick = false;
      return;
    }
    const index = mapZone(event.target);
    if (index === null) return;
    if (activeView === 'groups') {
      toggleGroupZone(index);
      return;
    }
    tableFocus = null;
    chooseDestination(index);
  });

  function setManualCamera(camera) {
    manualCamera = {
      ...camera,
      x: clamp(camera.x, allBounds.minX, allBounds.maxX),
      y: clamp(camera.y, allBounds.minY, allBounds.maxY),
    };
    mapPointer = null;
    if (panFrame) return;
    panFrame = requestAnimationFrame(() => {
      panFrame = 0;
      preview();
    });
  }

  svg.addEventListener('pointerdown', (event) => {
    if (drag || event.button !== 0 || !mapView) return;
    suppressMapClick = false;
    const rect = svg.getBoundingClientRect();
    drag = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      camera: mapView.camera,
      widthRatio: svg.clientWidth / rect.width,
      heightRatio: svg.clientHeight / rect.height,
      moved: false,
    };
  });
  svg.addEventListener('pointermove', (event) => {
    if (drag?.id !== event.pointerId) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (!drag.moved) {
      if (Math.hypot(dx, dy) < 5) return;
      drag.moved = true;
      suppressMapClick = true;
      if (svg.setPointerCapture) svg.setPointerCapture(event.pointerId);
      svg.classList.add('or-dragging');
    }
    const camera = drag.camera;
    setManualCamera({
      ...camera,
      x: camera.x - dx * drag.widthRatio / camera.scale,
      y: camera.y + dy * drag.heightRatio / camera.scale,
    });
  });
  function endMapDrag(event) {
    if (drag?.id !== event.pointerId) return;
    drag = null;
    svg.classList.remove('or-dragging');
  }
  svg.addEventListener('pointerup', endMapDrag);
  svg.addEventListener('pointercancel', endMapDrag);
  svg.addEventListener('lostpointercapture', endMapDrag);

  function zoomMap(factor) {
    if (gmapStatus === 'ready' && gmap) {
      gmapManualCamera = true;
      const currentZoom = gmap.getZoom() ?? 11;
      const delta = factor > 1 ? 1 : -1;
      gmap.setZoom(clamp(currentZoom + delta, 5, 20));
      return;
    }
    const camera = manualCamera ?? mapView?.camera;
    if (!camera) return;
    const overviewScale = fitMap(null, svg.clientWidth, svg.clientHeight).scale;
    const maxScale = Math.min(svg.clientWidth, svg.clientHeight) / .001;
    setManualCamera({ ...camera, scale: clamp(camera.scale * factor, overviewScale * .7, maxScale) });
  }
  get('zoom-in').addEventListener('click', () => zoomMap(1.4));
  get('zoom-out').addEventListener('click', () => zoomMap(1 / 1.4));
  const panKeys = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
  get('map-zoom').addEventListener('keydown', (event) => {
    const offset = panKeys[event.key];
    if (!offset) return;
    if (gmapStatus === 'ready' && gmap) {
      event.preventDefault();
      gmapManualCamera = true;
      gmap.panBy(offset[0] * 70, -offset[1] * 70);
      return;
    }
    const camera = manualCamera ?? mapView?.camera;
    if (!camera) return;
    event.preventDefault();
    const distance = 55 / camera.scale;
    setManualCamera({ ...camera, x: camera.x + offset[0] * distance, y: camera.y + offset[1] * distance });
  });
  mapLabelsBtn.addEventListener('click', () => {
    if (gmapStatus !== 'ready' || !gmap) return;
    gmapShowLabels = !gmapShowLabels;
    mapLabelsBtn.setAttribute('aria-pressed', String(gmapShowLabels));
    gmap.setMapTypeId(gmapShowLabels ? 'hybrid' : 'satellite');
    updateGoogleCameraDataset();
  });

  // ── Listeners principales ────────────────────────────────────
  get('rates-view').addEventListener('click', () => setView('rates'));
  get('groups-view').addEventListener('click', () => setView('groups'));
  get('history-view').addEventListener('click', () => setView('history'));
  get('refresh-history').addEventListener('click', loadHistory);

  groupPicker.addEventListener('change', () => openGroup(groupPicker.value === '' ? null : Number(groupPicker.value)));
  get('group-unit').addEventListener('change', updateGroupUnit);
  const filterMembers = () => { membersPage = 0; renderGroupZones(); };
  memberSearch.addEventListener('input', filterMembers);
  get('group-only').addEventListener('change', filterMembers);
  get('group-prev').addEventListener('click', () => { membersPage--; renderGroupZones(); });
  get('group-next').addEventListener('click', () => { membersPage++; renderGroupZones(); });
  get('group-save').addEventListener('click', saveGroup);
  get('group-delete').addEventListener('click', deleteGroup);

  originField.addEventListener('change', () => {
    const next = Number(originField.value);
    selectOrigin(next, destination, next);
  });
  get('reverse').addEventListener('click', () => selectOrigin(destination, origin, origin));
  search.addEventListener('input', () => {
    const term = normalize(search.value.trim());
    filtered = order.filter((index) => matchingNames[index].includes(term));
    page = pageAt(filtered.indexOf(destination));
    renderRows();
  });
  get('prev').addEventListener('click', () => { page--; renderRows(); });
  get('next').addEventListener('click', () => { page++; renderRows(); });
  get('overview').addEventListener('click', () => { frameSelection(null, true); preview(); });
  get('fit').addEventListener('click', () => { frameSelection(); preview(); });

  get('save').addEventListener('click', saveDraft);
  input.addEventListener('keydown', (event) => { if (event.key === 'Enter') saveDraft(); });
  get('discard').addEventListener('click', discardDraft);

  get('open-publish').addEventListener('click', openPublishModal);
  get('publish-close').addEventListener('click', () => { get('publish-modal').hidden = true; });
  get('publish-cancel').addEventListener('click', () => { get('publish-modal').hidden = true; });
  get('publish-refresh').addEventListener('click', openPublishModal);
  get('publish-confirm').addEventListener('click', confirmPublish);

  get('run-import').addEventListener('click', async () => {
    get('run-import').disabled = true;
    try {
      const res = await api('/admin/import', { method: 'POST', body: JSON.stringify({}) });
      applyBootstrap(res.bootstrap);
      showGlobalFeedback(`Importación inicial completada: ${res.imported.zones_count} zonas y ${res.imported.rates_count} tarifas (v${res.imported.version_number}).`);
    } catch (err) {
      showGlobalFeedback(err.message, true);
      get('run-import').disabled = false;
    }
  });

  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width === currentWidth && height === currentHeight) return;
      currentWidth = width;
      currentHeight = height;
      if (gmapStatus === 'ready' && gmap) {
        google.maps.event.trigger(gmap, 'resize');
      }
      preview();
    }).observe(get('map'));
  }

  // Montar control de tema (Automático / Claro / Oscuro) en el encabezado del Tabulador.
  const themeSlot = get('theme-control');
  if (themeSlot && window.OnRouteTheme && typeof window.OnRouteTheme.mountControl === 'function') {
    window.OnRouteTheme.recalculate();
    window.OnRouteTheme.mountControl(themeSlot, { lang: 'es', surface: 'tabulador' });
  }

  // Iniciar carga de Google Maps (únicamente en esta pantalla del tabulador) y datos desde WordPress.
  loadGoogleMapsLayer();
  (async function boot() {
    try {
      const data = await api('/admin/bootstrap');
      applyBootstrap(data);
    } catch (err) {
      showGlobalFeedback('No se pudo cargar el tabulador: ' + err.message, true);
    }
  })();
})();
