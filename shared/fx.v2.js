// ============================================================
// OnRoute México — Tipo de cambio USD/MXN en tiempo real
// Fuente primaria: open.er-api.com · Respaldo: frankfurter.dev
// Aplica colchón de protección cambiaria configurable ($1.50 MXN)
// ============================================================
(function () {
  var CACHE_KEY = 'onroute_fx_usd_mxn_v1';
  var CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 horas
  var DEFAULT_MARGIN_MXN = 1.50;
  var MIN_VALID_SPOT = 12;
  var MAX_VALID_SPOT = 40;

  var marginMxn =
    typeof window.FX_MARGIN_MXN === 'number' && isFinite(window.FX_MARGIN_MXN)
      ? window.FX_MARGIN_MXN
      : DEFAULT_MARGIN_MXN;

  var fallbackRate =
    typeof window.TIPO_CAMBIO_MXN_USD === 'number' && window.TIPO_CAMBIO_MXN_USD >= 10
      ? window.TIPO_CAMBIO_MXN_USD
      : 17.50;

  var listeners = [];

  function round2(n) {
    return Math.round(n * 100) / 100;
  }

  function computeEffectiveRate(spot) {
    return round2(Math.max(10, spot - marginMxn));
  }

  function readCache() {
    try {
      var raw = localStorage.getItem(CACHE_KEY);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (
        !parsed ||
        typeof parsed.spotRate !== 'number' ||
        parsed.spotRate < MIN_VALID_SPOT ||
        parsed.spotRate > MAX_VALID_SPOT ||
        typeof parsed.fetchedAt !== 'number'
      ) {
        return null;
      }
      return parsed;
    } catch (_) {
      return null;
    }
  }

  function writeCache(spotRate, source) {
    try {
      localStorage.setItem(
        CACHE_KEY,
        JSON.stringify({
          spotRate: spotRate,
          source: source,
          fetchedAt: Date.now(),
        })
      );
    } catch (_) {
      // Ignorar si el navegador bloquea localStorage
    }
  }

  var cached = readCache();
  var state = cached
    ? {
        rate: computeEffectiveRate(cached.spotRate),
        spotRate: round2(cached.spotRate),
        margin: marginMxn,
        source: cached.source || 'cache',
        updatedAt: cached.fetchedAt,
        isLive: true,
      }
    : {
        rate: round2(fallbackRate),
        spotRate: null,
        margin: marginMxn,
        source: 'fallback',
        updatedAt: null,
        isLive: false,
      };

  // Mantener sincronizada la variable global heredada
  window.TIPO_CAMBIO_MXN_USD = state.rate;

  function notify() {
    window.TIPO_CAMBIO_MXN_USD = state.rate;
    for (var i = 0; i < listeners.length; i++) {
      try {
        listeners[i](Object.assign({}, state));
      } catch (err) {
        console.error('OnRouteFX listener error:', err);
      }
    }
    try {
      window.dispatchEvent(
        new CustomEvent('onroute-fx-updated', { detail: Object.assign({}, state) })
      );
    } catch (_) {}
  }

  function fetchWithTimeout(url, ms) {
    var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = controller ? setTimeout(function () { controller.abort(); }, ms) : null;
    return fetch(url, controller ? { signal: controller.signal } : undefined).then(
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

  function fetchLiveSpot() {
    return fetchWithTimeout('https://open.er-api.com/v6/latest/USD', 5000)
      .then(function (data) {
        var spot = data && data.rates && Number(data.rates.MXN);
        if (isFinite(spot) && spot >= MIN_VALID_SPOT && spot <= MAX_VALID_SPOT) {
          return { spot: spot, source: 'er-api' };
        }
        throw new Error('Invalid er-api payload');
      })
      .catch(function () {
        return fetchWithTimeout(
          'https://api.frankfurter.dev/v1/latest?base=USD&symbols=MXN',
          5000
        ).then(function (data) {
          var spot = data && data.rates && Number(data.rates.MXN);
          if (isFinite(spot) && spot >= MIN_VALID_SPOT && spot <= MAX_VALID_SPOT) {
            return { spot: spot, source: 'frankfurter' };
          }
          throw new Error('Invalid frankfurter payload');
        });
      });
  }

  function refresh(force) {
    var currentCache = readCache();
    if (!force && currentCache && Date.now() - currentCache.fetchedAt < CACHE_TTL_MS) {
      return Promise.resolve(Object.assign({}, state));
    }
    return fetchLiveSpot()
      .then(function (res) {
        writeCache(res.spot, res.source);
        state = {
          rate: computeEffectiveRate(res.spot),
          spotRate: round2(res.spot),
          margin: marginMxn,
          source: res.source,
          updatedAt: Date.now(),
          isLive: true,
        };
        notify();
        return Object.assign({}, state);
      })
      .catch(function () {
        return Object.assign({}, state);
      });
  }

  function toUSD(mxn) {
    var amount = Number(mxn);
    if (!isFinite(amount) || amount <= 0) return 0;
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
    var prefix = opts && typeof opts.prefix === 'string' ? opts.prefix : '~';
    var sep = opts && typeof opts.sep === 'string' ? opts.sep : ' – ';
    var u1 = toUSD(minMxn);
    if (typeof maxMxn === 'number' && maxMxn > minMxn) {
      var u2 = toUSD(maxMxn);
      if (u2 > u1) {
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

    var u1 = toUSD(minMxn);
    var u2 = typeof maxMxn === 'number' && maxMxn > minMxn ? toUSD(maxMxn) : u1;
    var usdPart =
      u2 > u1
        ? '$' + fmtDec2(u1) + ' – $' + fmtDec2(u2) + ' USD'
        : '$' + fmtDec2(u1) + ' USD';

    return mxnPart + ' (' + usdPart + ')';
  }

  function applyToDOM(root) {
    var scope = root || document;
    var nodes = scope.querySelectorAll('[data-fx-mxn]');
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      var spec = el.getAttribute('data-fx-mxn') || '';
      var parts = spec.split('-').map(function (v) { return Number(v.trim()); });
      var minMxn = parts[0];
      var maxMxn = parts.length > 1 && isFinite(parts[1]) ? parts[1] : undefined;
      if (!isFinite(minMxn) || minMxn <= 0) continue;
      var prefix = el.getAttribute('data-fx-prefix');
      var sep = el.getAttribute('data-fx-sep');
      el.textContent = formatUSD(minMxn, maxMxn, {
        prefix: prefix !== null ? prefix : '',
        sep: sep !== null ? sep : ' – ',
      });
    }
    var rateNodes = scope.querySelectorAll('[data-fx-rate]');
    for (var j = 0; j < rateNodes.length; j++) {
      rateNodes[j].textContent = '$' + state.rate.toFixed(2);
    }
  }

  window.OnRouteFX = {
    getState: function () { return Object.assign({}, state); },
    getRate: function () { return state.rate; },
    toUSD: toUSD,
    formatMXN: formatMXN,
    formatUSD: formatUSD,
    formatWhatsAppPrice: formatWhatsAppPrice,
    applyToDOM: applyToDOM,
    refresh: refresh,
    subscribe: function (fn) {
      if (typeof fn !== 'function') return function () {};
      listeners.push(fn);
      return function () {
        listeners = listeners.filter(function (l) { return l !== fn; });
      };
    },
  };

  // Cargar tipo de cambio actualizado automáticamente en segundo plano
  refresh(false);
})();
