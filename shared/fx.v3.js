// ============================================================
// OnRoute México — Cliente unificado de tipo de cambio USD/MXN (v3)
// Consume EXCLUSIVAMENTE la fuente única de WordPress (/wp-json/onroute-rates/v1/public/matrix
// y /wp-json/onroute-rates/v1/public/fx). NO llama a APIs externas desde el navegador
// y NO inventa un tipo de cambio fijo de respaldo: si no hay cotización válida,
// expone available=false para mostrar únicamente MXN.
// ============================================================
(function () {
  var FX_ENDPOINT = window.ONROUTE_FX_ENDPOINT || '/wp-json/onroute-rates/v1/public/fx';
  var TIMEOUT_MS = 6000;

  var state = {
    status: 'loading', // 'loading' | 'live' | 'stale_fallback' | 'unavailable'
    available: false,
    rate: null,
    spotRate: null,
    margin: 1.50,
    source: null,
    fetchedAt: null,
    fetchedAtIso: null,
    dateYmd: null,
    dateHumanEs: '',
    dateHumanEn: '',
    fingerprint: null,
    isLive: false,
  };

  var listeners = [];

  function notify() {
    window.TIPO_CAMBIO_MXN_USD = state.available ? state.rate : null;
    var snap = getState();
    for (var i = 0; i < listeners.length; i++) {
      try {
        listeners[i](snap);
      } catch (err) {
        console.error('[OnRouteFX] listener error:', err);
      }
    }
    try {
      window.dispatchEvent(new CustomEvent('onroute-fx-updated', { detail: snap }));
    } catch (_) {}
  }

  function getState() {
    return Object.assign({}, state);
  }

  function syncFromServer(fxData) {
    if (
      fxData &&
      typeof fxData === 'object' &&
      fxData.available === true &&
      typeof fxData.effective_rate === 'number' &&
      isFinite(fxData.effective_rate) &&
      fxData.effective_rate >= 10
    ) {
      state = {
        status: fxData.status === 'stale_fallback' ? 'stale_fallback' : 'live',
        available: true,
        rate: Math.round(fxData.effective_rate * 100) / 100,
        spotRate: typeof fxData.spot_rate === 'number' && isFinite(fxData.spot_rate) ? fxData.spot_rate : null,
        margin: typeof fxData.margin_mxn === 'number' && isFinite(fxData.margin_mxn) ? fxData.margin_mxn : 1.50,
        source: fxData.source || 'wordpress',
        fetchedAt: fxData.fetched_at || null,
        fetchedAtIso: fxData.fetched_at_iso || null,
        dateYmd: fxData.date_ymd || null,
        dateHumanEs: fxData.date_human_es || fxData.fetched_at_iso || '',
        dateHumanEn: fxData.date_human_en || fxData.fetched_at_iso || '',
        fingerprint: fxData.fingerprint || null,
        isLive: fxData.status === 'live',
      };
    } else {
      state = {
        status: 'unavailable',
        available: false,
        rate: null,
        spotRate: null,
        margin: (fxData && typeof fxData.margin_mxn === 'number' && isFinite(fxData.margin_mxn)) ? fxData.margin_mxn : 1.50,
        source: null,
        fetchedAt: null,
        fetchedAtIso: null,
        dateYmd: null,
        dateHumanEs: '',
        dateHumanEn: '',
        fingerprint: (fxData && fxData.fingerprint) || 'unavailable',
        isLive: false,
      };
    }
    notify();
    return getState();
  }

  function refresh() {
    var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = controller ? setTimeout(function () { controller.abort(); }, TIMEOUT_MS) : null;
    return fetch(window.ONROUTE_FX_ENDPOINT || FX_ENDPOINT, {
      method: 'GET',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      signal: controller ? controller.signal : undefined,
    })
      .then(function (res) {
        if (timer) clearTimeout(timer);
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (data) {
        return syncFromServer(data);
      })
      .catch(function () {
        if (timer) clearTimeout(timer);
        if (!state.available) {
          syncFromServer({ available: false, status: 'unavailable' });
        }
        return getState();
      });
  }

  function toUSD(mxn) {
    if (!state.available || typeof state.rate !== 'number' || !isFinite(state.rate) || state.rate <= 0) {
      return null;
    }
    var amount = Number(mxn);
    if (!isFinite(amount) || amount <= 0) return null;
    return Math.ceil(amount / state.rate);
  }

  function fmtInt(n) {
    return Math.round(n).toLocaleString('en-US');
  }

  function fmtDec2(n) {
    return Number(n).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  }

  function fmtMxnNum(n) {
    var rounded = Math.round(Number(n) * 100) / 100;
    var isInt = Math.abs(rounded - Math.round(rounded)) < 1e-9;
    return rounded.toLocaleString('en-US', {
      minimumFractionDigits: isInt ? 0 : 2,
      maximumFractionDigits: 2,
    });
  }

  function formatMXN(minMxn, maxMxn) {
    if (typeof maxMxn === 'number' && maxMxn > minMxn) {
      return '$' + fmtMxnNum(minMxn) + ' – $' + fmtMxnNum(maxMxn);
    }
    return '$' + fmtMxnNum(minMxn);
  }

  function formatUSD(minMxn, maxMxn, opts) {
    if (!state.available) return '';
    var prefix = opts && typeof opts.prefix === 'string' ? opts.prefix : '~';
    var sep = opts && typeof opts.sep === 'string' ? opts.sep : ' – ';
    var u1 = toUSD(minMxn);
    if (u1 === null) return '';
    if (typeof maxMxn === 'number' && maxMxn > minMxn) {
      var u2 = toUSD(maxMxn);
      if (u2 !== null && u2 > u1) {
        return prefix + '$' + fmtInt(u1) + sep + '$' + fmtInt(u2) + ' USD';
      }
    }
    return prefix + '$' + fmtInt(u1) + ' USD';
  }

  function formatWhatsAppPrice(minMxn, maxMxn, lang) {
    var mxnLabel = lang === 'en' ? 'MXN' : 'pesos';
    var mxnPart =
      typeof maxMxn === 'number' && maxMxn > minMxn
        ? '$' + fmtDec2(minMxn) + ' – $' + fmtDec2(maxMxn) + ' ' + mxnLabel
        : '$' + fmtDec2(minMxn) + ' ' + mxnLabel;

    if (!state.available) {
      return mxnPart;
    }

    var u1 = toUSD(minMxn);
    if (u1 === null) {
      return mxnPart;
    }
    var u2 = typeof maxMxn === 'number' && maxMxn > minMxn ? toUSD(maxMxn) : u1;
    var usdPart =
      u2 !== null && u2 > u1
        ? '$' + fmtDec2(u1) + ' – $' + fmtDec2(u2) + ' USD'
        : '$' + fmtDec2(u1) + ' USD';

    return mxnPart + ' (' + usdPart + ')';
  }

  function formatReferenceNote(lang) {
    if (!state.available || state.rate === null) {
      return lang === 'en'
        ? 'Official fares in MXN (USD reference temporarily unavailable)'
        : 'Tarifa oficial en MXN (referencia en USD temporalmente no disponible)';
    }
    var rateTxt = '$' + state.rate.toFixed(2) + ' MXN/USD';
    if (lang === 'en') {
      var staleEn = state.status === 'stale_fallback' ? ' · last valid rate' : '';
      return 'USD reference at ' + rateTxt + ' (' + state.dateHumanEn + staleEn + ')';
    }
    var staleEs = state.status === 'stale_fallback' ? ' · último tipo de cambio válido' : '';
    return 'Referencia en USD al tipo de cambio ' + rateTxt + ' (' + state.dateHumanEs + staleEs + ')';
  }

  window.OnRouteFX = {
    getState: getState,
    getRate: function () { return state.available ? state.rate : null; },
    isAvailable: function () { return state.available; },
    syncFromServer: syncFromServer,
    toUSD: toUSD,
    formatMXN: formatMXN,
    formatUSD: formatUSD,
    formatWhatsAppPrice: formatWhatsAppPrice,
    formatReferenceNote: formatReferenceNote,
    refresh: refresh,
    subscribe: function (fn) {
      if (typeof fn !== 'function') return function () {};
      listeners.push(fn);
      return function () {
        listeners = listeners.filter(function (l) { return l !== fn; });
      };
    },
  };
})();
