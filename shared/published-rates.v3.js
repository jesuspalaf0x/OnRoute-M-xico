// ============================================================
// OnRoute México — Cliente verificado de tarifas publicadas (v3)
// Lee la revisión activa decidida por la BD vía WordPress REST API.
// Soporta rutas individuales (quoteRoute) y grupos de zonas (quoteGroup)
// usando el catálogo único expuesto por el plugin de WordPress.
// Si falla la solicitud vigente, NO usa precios antiguos y deriva a cotización asistida.
// ============================================================
(function () {
  var ENDPOINT = window.ONROUTE_RATES_ENDPOINT || '/wp-json/onroute-rates/v1/public/matrix';
  var TIMEOUT_MS = 8000;

  var state = {
    status: 'idle', // 'idle' | 'loading' | 'verified' | 'unverified'
    verified: false,
    revisionId: null,
    version: null,
    checksum: null,
    publishedAt: null,
    catalogHash: null,
    routeCatalog: null,
    fx: null,
    minimumOutsideMxn: 1400,
    tulumBaseZones: [],
    tulumBaseSet: new Set(),
    matrix: null,
    error: null,
  };

  var listeners = [];
  var inflight = null;
  var latestRequestSeq = 0;

  function notify() {
    var snapshot = getState();
    for (var i = 0; i < listeners.length; i++) {
      try {
        listeners[i](snapshot);
      } catch (err) {
        console.error('[OnRoutePublishedRates] listener error:', err);
      }
    }
  }

  function getState() {
    return Object.assign({}, state);
  }

  function formatMXN(amount) {
    var num = Number(amount);
    if (!isFinite(num)) return '';
    var rounded = Math.round(num * 100) / 100;
    var isInt = Math.abs(rounded - Math.round(rounded)) < 1e-9;
    return '$' + rounded.toLocaleString('es-MX', {
      minimumFractionDigits: isInt ? 0 : 2,
      maximumFractionDigits: 2,
    });
  }

  function roundTripAmount(oneWayAmount) {
    var cents = Math.round(Number(oneWayAmount) * 100);
    return (cents * 2) / 100;
  }

  function validatePayload(data) {
    if (!data || typeof data !== 'object') return false;
    if (data.status !== 'active') return false;
    if (!Number.isInteger(data.version) || data.version < 1) return false;
    if (typeof data.checksum !== 'string' || !/^[a-f0-9]{64}$/i.test(data.checksum)) return false;
    if (typeof data.minimum_outside_tulum_mxn !== 'number' || !isFinite(data.minimum_outside_tulum_mxn) || data.minimum_outside_tulum_mxn < 0) return false;
    if (!Array.isArray(data.tulum_base_zones) || data.tulum_base_zones.length === 0) return false;
    if (!data.matrix || typeof data.matrix !== 'object' || Array.isArray(data.matrix)) return false;
    if (data.route_catalog !== undefined && data.route_catalog !== null) {
      if (typeof data.route_catalog !== 'object' || !Array.isArray(data.route_catalog.homepage_cards)) {
        return false;
      }
    }
    return true;
  }

  function fetchWithTimeout(url, ms) {
    var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = controller ? setTimeout(function () { controller.abort(); }, ms) : null;
    return fetch(url, {
      method: 'GET',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      signal: controller ? controller.signal : undefined,
    }).then(
      function (res) {
        if (timer) clearTimeout(timer);
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      },
      function (err) {
        if (timer) clearTimeout(timer);
        throw err;
      }
    );
  }

  function load(force) {
    if (!force && state.status === 'verified') {
      return Promise.resolve(getState());
    }
    if (!force && inflight) {
      return inflight;
    }

    var seq = ++latestRequestSeq;
    state = Object.assign({}, state, { status: 'loading', error: null });
    notify();

    var url = window.ONROUTE_RATES_ENDPOINT || ENDPOINT;
    var requestPromise = fetchWithTimeout(url, TIMEOUT_MS)
      .then(function (data) {
        if (seq !== latestRequestSeq) {
          return getState();
        }
        if (!validatePayload(data)) {
          throw new Error('La respuesta del tabulador no contiene una revisión activa válida.');
        }
        state = {
          status: 'verified',
          verified: true,
          revisionId: data.revision_id || null,
          version: data.version,
          checksum: data.checksum,
          publishedAt: data.published_at || null,
          catalogHash: data.catalog_hash || null,
          routeCatalog: data.route_catalog || null,
          fx: data.fx || null,
          minimumOutsideMxn: data.minimum_outside_tulum_mxn,
          tulumBaseZones: data.tulum_base_zones.slice(),
          tulumBaseSet: new Set(data.tulum_base_zones),
          matrix: data.matrix,
          error: null,
        };
        if (window.OnRouteFX && typeof window.OnRouteFX.syncFromServer === 'function') {
          window.OnRouteFX.syncFromServer(data.fx || { available: false, status: 'unavailable' });
        }
        window.ONROUTE_RATES_VERSION = state.version;
        window.PRICE_MATRIX = state.matrix;
        inflight = null;
        notify();
        return getState();
      })
      .catch(function (err) {
        if (seq !== latestRequestSeq) {
          return getState();
        }
        state = {
          status: 'unverified',
          verified: false,
          revisionId: null,
          version: null,
          checksum: null,
          publishedAt: null,
          catalogHash: null,
          routeCatalog: null,
          fx: null,
          minimumOutsideMxn: 1400,
          tulumBaseZones: [],
          tulumBaseSet: new Set(),
          matrix: null,
          error: err ? String(err.message || err) : 'Error de verificación',
        };
        window.ONROUTE_RATES_VERSION = null;
        window.PRICE_MATRIX = null;
        inflight = null;
        notify();
        return getState();
      });

    inflight = requestPromise;
    return requestPromise;
  }

  function quoteRoute(originZone, destZone) {
    if (!state.verified || !state.matrix) {
      return { verified: false, quotable: false, reason: 'unverified' };
    }
    var originOutside = !state.tulumBaseSet.has(originZone);
    var row = state.matrix[originZone];
    var raw = row && Object.prototype.hasOwnProperty.call(row, destZone) ? row[destZone] : null;
    var price = (typeof raw === 'number' && isFinite(raw)) ? raw : null;

    if (originOutside && (price === null || price < state.minimumOutsideMxn)) {
      return {
        verified: true,
        quotable: false,
        reason: 'below_outside_minimum',
        minimumOutsideMxn: state.minimumOutsideMxn,
        version: state.version,
      };
    }
    if (price === null) {
      return {
        verified: true,
        quotable: false,
        reason: 'unavailable',
        version: state.version,
      };
    }
    return {
      verified: true,
      quotable: true,
      priceMXN: price,
      version: state.version,
      checksum: state.checksum,
    };
  }

  function quoteGroup(originZone, destinationZones) {
    var dests = Array.isArray(destinationZones) ? destinationZones : [];
    var totalZones = dests.length;

    if (!state.verified || !state.matrix) {
      return {
        verified: false,
        status: 'assisted',
        reason: 'unverified',
        minMxn: null,
        maxMxn: null,
        isRange: false,
        isPartial: false,
        totalZones: totalZones,
        quotableCount: 0,
        quotableZones: [],
        blockedZones: dests.slice(),
      };
    }

    var prices = [];
    var quotableZones = [];
    var blockedZones = [];

    for (var i = 0; i < dests.length; i++) {
      var dest = dests[i];
      var q = quoteRoute(originZone, dest);
      if (q.quotable && typeof q.priceMXN === 'number' && isFinite(q.priceMXN)) {
        prices.push(q.priceMXN);
        quotableZones.push(dest);
      } else {
        blockedZones.push(dest);
      }
    }

    if (prices.length === 0) {
      return {
        verified: true,
        status: 'assisted',
        reason: 'blocked',
        minMxn: null,
        maxMxn: null,
        isRange: false,
        isPartial: false,
        totalZones: totalZones,
        quotableCount: 0,
        quotableZones: [],
        blockedZones: blockedZones,
        version: state.version,
        checksum: state.checksum,
      };
    }

    var minMxn = Math.min.apply(null, prices);
    var maxMxn = Math.max.apply(null, prices);
    var isRange = (maxMxn - minMxn) > 1e-9;
    var isPartial = quotableZones.length < totalZones;

    return {
      verified: true,
      status: isPartial ? 'partial' : 'quotable',
      reason: isPartial ? 'partial_zones' : 'ok',
      minMxn: minMxn,
      maxMxn: isRange ? maxMxn : null,
      maxMxnValue: maxMxn,
      isRange: isRange,
      isPartial: isPartial,
      totalZones: totalZones,
      quotableCount: quotableZones.length,
      quotableZones: quotableZones,
      blockedZones: blockedZones,
      version: state.version,
      checksum: state.checksum,
    };
  }

  window.OnRoutePublishedRates = {
    load: load,
    getState: getState,
    quoteRoute: quoteRoute,
    quoteGroup: quoteGroup,
    formatMXN: formatMXN,
    roundTripAmount: roundTripAmount,
    subscribe: function (fn) {
      if (typeof fn !== 'function') return function () {};
      listeners.push(fn);
      return function () {
        listeners = listeners.filter(function (l) { return l !== fn; });
      };
    },
  };
})();
