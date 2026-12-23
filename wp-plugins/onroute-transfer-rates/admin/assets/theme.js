// ============================================================
// OnRoute México — Motor compartido de tema Claro / Oscuro (v1)
// Horario local del dispositivo:
//   - Claro:  07:30 – 18:59 (inclusive)
//   - Oscuro: 19:00 – 07:29 (inclusive, incluye madrugada)
// Preferencia persistida en localStorage ('onroute-theme'):
//   - Ausente / 'auto' => Automático (por horario)
//   - 'light'          => Claro fijo (prioridad sobre horario)
//   - 'dark'           => Oscuro fijo (prioridad sobre horario)
// Reutilizado en portada, cotizador, páginas interiores, Guía HTML y Tabulador WP.
// ============================================================
(function (global) {
  'use strict';

  if (global.OnRouteTheme && global.OnRouteTheme.__version === '1.0.0') {
    return;
  }

  var STORAGE_KEY = 'onroute-theme';
  var LIGHT_START_MIN = 7 * 60 + 30; // 07:30 -> 450
  var DARK_START_MIN = 19 * 60;      // 19:00 -> 1140
  var MAX_TIMER_MS = 30 * 60 * 1000; // Re-evaluación máxima cada 30 min (DST / suspensión)

  var memoryMode = 'auto';
  var listeners = [];
  var timerId = null;
  var currentState = {
    mode: 'auto',
    theme: 'light',
    scheduledTheme: 'light',
  };

  function getNow() {
    return new Date();
  }

  function resolveScheduledTheme(date) {
    var d = date instanceof Date ? date : getNow();
    var mins = d.getHours() * 60 + d.getMinutes();
    return (mins >= LIGHT_START_MIN && mins < DARK_START_MIN) ? 'light' : 'dark';
  }

  function msUntilNextBoundary(date) {
    var d = date instanceof Date ? date : getNow();
    var mins = d.getHours() * 60 + d.getMinutes();
    var target;
    if (mins < LIGHT_START_MIN) {
      target = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 7, 30, 0, 0);
    } else if (mins < DARK_START_MIN) {
      target = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 19, 0, 0, 0);
    } else {
      target = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 7, 30, 0, 0);
    }
    var diff = target.getTime() - d.getTime();
    return Math.max(250, diff + 60);
  }

  function normalizeMode(raw) {
    if (raw === 'light' || raw === 'dark') return raw;
    return 'auto';
  }

  function readStoredMode() {
    try {
      var val = global.localStorage ? global.localStorage.getItem(STORAGE_KEY) : null;
      if (val === 'light' || val === 'dark') {
        memoryMode = val;
        return val;
      }
      memoryMode = 'auto';
      return 'auto';
    } catch (_) {
      return memoryMode;
    }
  }

  function writeStoredMode(mode) {
    var normalized = normalizeMode(mode);
    memoryMode = normalized;
    try {
      if (global.localStorage) {
        if (normalized === 'auto') {
          global.localStorage.removeItem(STORAGE_KEY);
        } else {
          global.localStorage.setItem(STORAGE_KEY, normalized);
        }
      }
    } catch (_) {
      // Modo privado o almacenamiento bloqueado: conservar preferencia en memoria.
    }
    return normalized;
  }

  function isScopedTabulador() {
    return global.ONROUTE_THEME_SCOPE === 'tabulador';
  }

  function applyToDocument(state) {
    var doc = global.document;
    if (!doc || !doc.documentElement) return;
    var root = doc.documentElement;

    if (isScopedTabulador()) {
      root.dataset.onrouteTrTheme = state.theme;
      root.dataset.onrouteTrMode = state.mode;
      var app = doc.getElementById('onroute-rates-app');
      if (app) {
        app.dataset.theme = state.theme;
        app.dataset.themeMode = state.mode;
        app.style.colorScheme = state.theme;
      }
      return;
    }

    root.dataset.theme = state.theme;
    root.dataset.themeMode = state.mode;
    root.style.colorScheme = state.theme;
    var meta = doc.querySelector('meta[name="color-scheme"]');
    if (meta) {
      meta.setAttribute('content', state.theme);
    }
  }

  function clearScheduledTimer() {
    if (timerId !== null) {
      global.clearTimeout(timerId);
      timerId = null;
    }
  }

  function scheduleNextCheck() {
    clearScheduledTimer();
    if (currentState.mode !== 'auto') return;
    var delay = Math.min(msUntilNextBoundary(getNow()), MAX_TIMER_MS);
    timerId = global.setTimeout(function () {
      timerId = null;
      recalculate();
    }, delay);
  }

  function notify(prev) {
    if (
      prev &&
      prev.mode === currentState.mode &&
      prev.theme === currentState.theme &&
      prev.scheduledTheme === currentState.scheduledTheme
    ) {
      return;
    }
    var snapshot = getState();
    for (var i = 0; i < listeners.length; i++) {
      try {
        listeners[i](snapshot);
      } catch (err) {
        if (global.console && global.console.error) {
          global.console.error('[OnRouteTheme] subscriber error:', err);
        }
      }
    }
  }

  function computeState(mode, date) {
    var scheduled = resolveScheduledTheme(date);
    var resolved = mode === 'auto' ? scheduled : mode;
    return {
      mode: mode,
      theme: resolved,
      scheduledTheme: scheduled,
    };
  }

  function recalculate(forceNotify) {
    var prev = currentState;
    var mode = readStoredMode();
    currentState = computeState(mode, getNow());
    applyToDocument(currentState);
    scheduleNextCheck();
    if (forceNotify) {
      notify(null);
    } else {
      notify(prev);
    }
    return getState();
  }

  function setMode(nextMode) {
    var prev = currentState;
    var normalized = writeStoredMode(nextMode);
    currentState = computeState(normalized, getNow());
    applyToDocument(currentState);
    scheduleNextCheck();
    notify(prev);
    return getState();
  }

  function getState() {
    return {
      mode: currentState.mode,
      theme: currentState.theme,
      scheduledTheme: currentState.scheduledTheme,
    };
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') return function () {};
    listeners.push(fn);
    return function unsubscribe() {
      var idx = listeners.indexOf(fn);
      if (idx !== -1) listeners.splice(idx, 1);
    };
  }

  function getLabels(lang) {
    var isEn = String(lang || 'es').toLowerCase().indexOf('en') === 0;
    if (isEn) {
      return {
        menuLabel: 'Select appearance theme',
        modes: {
          auto: { short: 'Auto', label: 'Automatic', desc: 'Light 07:30 · Dark 19:00' },
          light: { short: 'Light', label: 'Light', desc: 'Always light' },
          dark: { short: 'Dark', label: 'Dark', desc: 'Always dark' },
        },
        resolvedWord: { light: 'light', dark: 'dark' },
        nowLabel: function (resolved) {
          return resolved === 'dark' ? 'Now: Dark' : 'Now: Light';
        },
        triggerAria: function (mode, resolved) {
          if (mode === 'auto') {
            return 'Theme: Automatic (currently ' + (resolved === 'dark' ? 'dark' : 'light') + ')';
          }
          return 'Theme: ' + (mode === 'dark' ? 'Dark' : 'Light');
        },
      };
    }
    return {
      menuLabel: 'Seleccionar tema de apariencia',
      modes: {
        auto: { short: 'Auto', label: 'Automático', desc: 'Claro 07:30 · Oscuro 19:00' },
        light: { short: 'Claro', label: 'Claro', desc: 'Siempre claro' },
        dark: { short: 'Oscuro', label: 'Oscuro', desc: 'Siempre oscuro' },
      },
      resolvedWord: { light: 'claro', dark: 'oscuro' },
      nowLabel: function (resolved) {
        return resolved === 'dark' ? 'Ahora: Oscuro' : 'Ahora: Claro';
      },
      triggerAria: function (mode, resolved) {
        if (mode === 'auto') {
          return 'Tema: Automático (actualmente ' + (resolved === 'dark' ? 'oscuro' : 'claro') + ')';
        }
        return 'Tema: ' + (mode === 'dark' ? 'Oscuro' : 'Claro');
      },
    };
  }

  function iconSvg(kind, size) {
    var s = size || 14;
    if (kind === 'light') {
      return (
        '<svg width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<circle cx="12" cy="12" r="4"/>' +
        '<path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>' +
        '</svg>'
      );
    }
    if (kind === 'dark') {
      return (
        '<svg width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>' +
        '</svg>'
      );
    }
    if (kind === 'check') {
      return (
        '<svg width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<path d="M5 12l5 5L20 7"/>' +
        '</svg>'
      );
    }
    if (kind === 'chevron') {
      return (
        '<svg width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<path d="M6 9l6 6 6-6"/>' +
        '</svg>'
      );
    }
    // auto (clock / half-sun-moon)
    return (
      '<svg width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<circle cx="12" cy="12" r="9"/>' +
      '<path d="M12 3v18"/>' +
      '<path d="M12 7.5a4.5 4.5 0 0 1 0 9z" fill="currentColor" stroke="none"/>' +
      '</svg>'
    );
  }

  var controlCounter = 0;

  /**
   * Monta el control accesible de tema (Automático / Claro / Oscuro) en vistas sin React
   * (Guía de Traslados HTML y Tabulador administrativo de WordPress).
   */
  function mountControl(container, options) {
    if (!container) return null;
    var opts = options || {};
    var lang = opts.lang || 'es';
    var surface = opts.surface || 'topbar';
    var idPrefix = 'onr-theme-menu-' + (++controlCounter);
    var isOpen = false;

    var wrap = global.document.createElement('div');
    wrap.className = 'onr-theme-switcher onr-theme-surface-' + surface;
    wrap.setAttribute('data-theme-switcher', 'true');

    var trigger = global.document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'onr-theme-trigger';
    trigger.setAttribute('aria-haspopup', 'menu');
    trigger.setAttribute('aria-expanded', 'false');
    trigger.setAttribute('aria-controls', idPrefix);
    trigger.setAttribute('data-theme-trigger', 'true');

    var menu = global.document.createElement('div');
    menu.id = idPrefix;
    menu.className = 'onr-theme-menu';
    menu.setAttribute('role', 'menu');
    menu.setAttribute('data-theme-menu', 'true');
    menu.hidden = true;

    var modes = ['auto', 'light', 'dark'];
    var buttons = {};

    modes.forEach(function (modeKey) {
      var item = global.document.createElement('button');
      item.type = 'button';
      item.className = 'onr-theme-option';
      item.setAttribute('role', 'menuitemradio');
      item.setAttribute('data-theme-option', modeKey);
      item.setAttribute('tabindex', '-1');
      item.addEventListener('click', function () {
        setMode(modeKey);
        closeMenu(true);
      });
      buttons[modeKey] = item;
      menu.appendChild(item);
    });

    wrap.appendChild(trigger);
    wrap.appendChild(menu);
    container.replaceChildren(wrap);

    function render(state) {
      var labels = getLabels(lang);
      var activeMeta = labels.modes[state.mode] || labels.modes.auto;
      var iconKind = state.mode === 'auto' ? 'auto' : state.theme;
      trigger.setAttribute('aria-label', labels.triggerAria(state.mode, state.theme));
      trigger.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
      trigger.innerHTML =
        '<span class="onr-theme-trigger-icon" aria-hidden="true">' + iconSvg(iconKind, 13) + '</span>' +
        '<span class="onr-theme-trigger-label">' + activeMeta.short + '</span>' +
        '<span class="onr-theme-trigger-caret" aria-hidden="true">' + iconSvg('chevron', 11) + '</span>';

      menu.setAttribute('aria-label', labels.menuLabel);

      modes.forEach(function (modeKey) {
        var btn = buttons[modeKey];
        var meta = labels.modes[modeKey];
        var checked = state.mode === modeKey;
        btn.setAttribute('aria-checked', checked ? 'true' : 'false');
        btn.classList.toggle('is-active', checked);
        var subText = modeKey === 'auto'
          ? meta.desc + ' · ' + labels.nowLabel(state.scheduledTheme)
          : meta.desc;
        btn.innerHTML =
          '<span class="onr-theme-opt-icon" aria-hidden="true">' + iconSvg(modeKey, 15) + '</span>' +
          '<span class="onr-theme-opt-copy">' +
            '<span class="onr-theme-opt-title">' + meta.label + '</span>' +
            '<span class="onr-theme-opt-desc">' + subText + '</span>' +
          '</span>' +
          '<span class="onr-theme-opt-check" aria-hidden="true">' + (checked ? iconSvg('check', 13) : '') + '</span>';
      });
    }

    function openMenu(focusIndex) {
      isOpen = true;
      menu.hidden = false;
      wrap.classList.add('is-open');
      trigger.setAttribute('aria-expanded', 'true');
      var targetIdx = typeof focusIndex === 'number'
        ? focusIndex
        : Math.max(0, modes.indexOf(currentState.mode));
      var targetBtn = buttons[modes[targetIdx]];
      if (targetBtn) {
        global.requestAnimationFrame(function () { targetBtn.focus(); });
      }
    }

    function closeMenu(returnFocus) {
      if (!isOpen) return;
      isOpen = false;
      menu.hidden = true;
      wrap.classList.remove('is-open');
      trigger.setAttribute('aria-expanded', 'false');
      if (returnFocus) trigger.focus();
    }

    trigger.addEventListener('click', function () {
      if (isOpen) closeMenu(false);
      else openMenu();
    });

    trigger.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openMenu(e.key === 'ArrowDown' ? 0 : undefined);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        openMenu(modes.length - 1);
      }
    });

    menu.addEventListener('keydown', function (e) {
      var activeEl = global.document.activeElement;
      var currentIdx = modes.findIndex(function (k) { return buttons[k] === activeEl; });
      if (e.key === 'Escape') {
        e.preventDefault();
        closeMenu(true);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        var next = (currentIdx + 1) % modes.length;
        buttons[modes[next]].focus();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        var prev = (currentIdx - 1 + modes.length) % modes.length;
        buttons[modes[prev]].focus();
      } else if (e.key === 'Home') {
        e.preventDefault();
        buttons[modes[0]].focus();
      } else if (e.key === 'End') {
        e.preventDefault();
        buttons[modes[modes.length - 1]].focus();
      } else if (e.key === 'Tab') {
        closeMenu(false);
      }
    });

    function onDocPointerDown(e) {
      if (isOpen && !wrap.contains(e.target)) {
        closeMenu(false);
      }
    }
    global.document.addEventListener('pointerdown', onDocPointerDown);

    var unsub = subscribe(render);
    render(getState());

    return {
      setLang: function (nextLang) {
        lang = nextLang || 'es';
        render(getState());
      },
      destroy: function () {
        unsub();
        global.document.removeEventListener('pointerdown', onDocPointerDown);
        wrap.remove();
      },
    };
  }

  // Inicialización inmediata + listeners de ciclo de vida / segundo plano / otras pestañas.
  recalculate(false);

  if (global.document && global.document.addEventListener) {
    global.document.addEventListener('DOMContentLoaded', function () {
      applyToDocument(currentState);
    });
    global.document.addEventListener('visibilitychange', function () {
      if (global.document.visibilityState === 'visible') {
        recalculate(false);
      }
    });
  }

  if (global.addEventListener) {
    global.addEventListener('focus', function () {
      recalculate(false);
    });
    global.addEventListener('pageshow', function () {
      recalculate(false);
    });
    global.addEventListener('storage', function (e) {
      if (!e || !e.key || e.key === STORAGE_KEY) {
        recalculate(false);
      }
    });
  }

  global.OnRouteTheme = {
    __version: '1.0.0',
    STORAGE_KEY: STORAGE_KEY,
    LIGHT_START_MIN: LIGHT_START_MIN,
    DARK_START_MIN: DARK_START_MIN,
    resolveScheduledTheme: resolveScheduledTheme,
    msUntilNextBoundary: msUntilNextBoundary,
    getState: getState,
    setMode: setMode,
    recalculate: recalculate,
    subscribe: subscribe,
    getLabels: getLabels,
    iconSvg: iconSvg,
    mountControl: mountControl,
  };
})(window);
