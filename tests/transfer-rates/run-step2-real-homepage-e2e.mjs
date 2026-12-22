/**
 * Pruebas de aceptación sobre la PORTADA REAL (index.html + SmartQuoter + V3Dense)
 * servida desde una instalación REAL de WordPress + MySQL 8.4 (InnoDB).
 *
 * Valida:
 *  1) Secuencia exacta del Paso 2 según .cpanel.yml (recursos primero, index.html al final,
 *     sin borrar ni recopiar el plugin activo), consultando portada y endpoint durante el cambio.
 *  2) Portada real: Aeropuerto de Tulum -> Centro Tulum = $900 MXN + enlace «Reservar por WhatsApp»
 *     (inspeccionado sin enviar el mensaje).
 *  3) Carrera con respuesta retrasada: cotizar Centro Tulum, cambiar a Bacalar en espera -> $900
 *     descartado; volver a cotizar -> Bacalar por $3,500 MXN + enlace WhatsApp coherente.
 *  4) Cambio de modalidad (solo ida -> ida y vuelta) después de mostrar precio y durante espera ->
 *     limpia/invalida cotización anterior; recalcular -> $7,000 MXN + enlace WhatsApp «ida y vuelta».
 *     También cambio de pasajeros limpia la cotización.
 *  5) Tras el Paso 2: repetir «Cotizar -> Reservar por WhatsApp» y simular caída del endpoint ->
 *     cotización asistida por WhatsApp sin mostrar tarifa anterior.
 */
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const WP_URL = process.env.WP_URL || 'http://127.0.0.1:18966';
const WP_ROOT = process.env.WP_ROOT || '/tmp/onroute-wp-step2/public_html';
const REPO_ROOT = process.env.REPO_ROOT;
const CHROME_BIN = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const CDP_PORT = Number(process.env.WP_CDP_PORT || 19266);

function assert(cond, msg) {
  if (!cond) {
    console.error('[FAIL]', msg);
    process.exit(1);
  }
  console.log('[PASS]', msg);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForBrowserWs(port) {
  for (let i = 0; i < 50; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (res.ok) {
        const info = await res.json();
        if (info.webSocketDebuggerUrl) return info.webSocketDebuggerUrl;
      }
    } catch (_) {}
    await sleep(150);
  }
  throw new Error('Chrome CDP did not start');
}

class CDPConn {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      }
    });
  }
  async ready() {
    if (this.ws.readyState === WebSocket.OPEN) return;
    await new Promise((res, rej) => {
      this.ws.addEventListener('open', res, { once: true });
      this.ws.addEventListener('error', rej, { once: true });
    });
  }
  send(method, params = {}, sessionId = undefined) {
    const id = ++this.id;
    const payload = sessionId ? { id, method, params, sessionId } : { id, method, params };
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify(payload));
    });
  }
  close() {
    try { this.ws.close(); } catch (_) {}
  }
}

class PageSession {
  constructor(conn, contextId, targetId, sessionId) {
    this.conn = conn;
    this.contextId = contextId;
    this.targetId = targetId;
    this.sessionId = sessionId;
  }
  send(method, params = {}) {
    return this.conn.send(method, params, this.sessionId);
  }
  async goto(url) {
    await this.send('Page.navigate', { url });
    await this.waitFor(`document.readyState === 'complete' || document.readyState === 'interactive'`);
    await sleep(150);
  }
  async waitFor(expr, timeoutMs = 20000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      try {
        const val = await this.eval(expr);
        if (val) return val;
      } catch (_) {}
      await sleep(120);
    }
    throw new Error('Timeout waiting for: ' + expr);
  }
  async eval(expr) {
    const res = await this.send('Runtime.evaluate', {
      expression: `(async () => { return (${expr}); })()`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error('Eval error: ' + JSON.stringify(res.exceptionDetails));
    }
    return res.result?.value;
  }
}

async function createPage(conn, initScript = '') {
  const { browserContextId } = await conn.send('Target.createBrowserContext');
  const { targetId } = await conn.send('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId } = await conn.send('Target.attachToTarget', { targetId, flatten: true });
  const page = new PageSession(conn, browserContextId, targetId, sessionId);
  await page.send('Page.enable');
  await page.send('Runtime.enable');
  await page.send('Emulation.setDeviceMetricsOverride', { width: 1360, height: 960, deviceScaleFactor: 1, mobile: false });
  if (initScript) {
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: initScript });
  }
  return page;
}

// Stub determinista SOLO para Google Maps Places Autocomplete + captura de window.open (sin enviar WhatsApp).
// Las coordenadas caen dentro de los polígonos reales de uploads/Mapa de precios/map.geojson y pasan por detectZone().
const HOMEPAGE_HARNESS_SCRIPT = `
  window.__CAPTURED_WA_URLS = [];
  window.open = function(url) {
    window.__CAPTURED_WA_URLS.push(String(url));
    return { closed: false };
  };

  // Simular Google Maps Places con las coordenadas reales de map.geojson para poder seleccionar lugares en el formulario real.
  window.__MOCK_PLACES = {
    'Aeropuerto de Tulum': { name: 'Aeropuerto de Tulum', formatted_address: 'Aeropuerto Internacional de Tulum (TQO)', lat: 20.170, lng: -87.660 },
    'Centro Tulum':        { name: 'Centro Tulum',        formatted_address: 'Centro, Tulum, Q.R.',                     lat: 20.208, lng: -87.460 },
    'Bacalar':             { name: 'Bacalar',             formatted_address: 'Bacalar, Q.R.',                           lat: 18.680, lng: -88.395 },
  };
  window.__AC_INSTANCES = [];
  window.google = {
    maps: {
      Circle: function() { return { getBounds: () => ({}) }; },
      places: {
        Autocomplete: function(inputEl) {
          const inst = {
            inputEl,
            listeners: {},
            currentPlace: null,
            addListener(ev, fn) { this.listeners[ev] = fn; },
            getPlace() { return this.currentPlace; },
            setBounds() {},
            setOptions() {},
            __selectPlace(key) {
              const p = window.__MOCK_PLACES[key];
              if (!p) throw new Error('Unknown mock place: ' + key);
              this.inputEl.value = p.name;
              this.currentPlace = {
                name: p.name,
                formatted_address: p.formatted_address,
                geometry: { location: { lat: () => p.lat, lng: () => p.lng } },
              };
              if (this.listeners.place_changed) this.listeners.place_changed();
            },
          };
          window.__AC_INSTANCES.push(inst);
          return inst;
        },
      },
    },
  };
  window.GOOGLE_MAPS_READY = true;
`;

function decodeWaText(url) {
  const u = new URL(url);
  return decodeURIComponent(u.searchParams.get('text') || '');
}

async function run() {
  console.log('=== PRUEBAS DE ACEPTACIÓN: PORTADA REAL + ORDEN PASO 2 cPanel ===');

  // ── 1. Validar .cpanel.yml y ensayar el orden EXACTO del Paso 2 sobre Paso 1 activo ──
  const cpanelYml = fs.readFileSync(path.join(REPO_ROOT, '.cpanel.yml'), 'utf8');
  const taskLines = cpanelYml
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith('- ') && !l.startsWith('- export '))
    .map((l) => l.slice(2).trim());

  assert(
    !cpanelYml.includes('rm -rf') && !cpanelYml.includes('wp-plugins/onroute-transfer-rates'),
    '.cpanel.yml del Paso 2 no borra ni vuelve a copiar el plugin activo onroute-transfer-rates'
  );
  assert(
    taskLines[taskLines.length - 1] === '/bin/cp index.html $DEPLOYPATH',
    '.cpanel.yml publica index.html al final (última tarea): ' + taskLines[taskLines.length - 1]
  );
  const idxShared = taskLines.findIndex((t) => t.includes('/bin/cp -R shared'));
  const idxVars = taskLines.findIndex((t) => t.includes('/bin/cp -R variations'));
  const idxIndex = taskLines.findIndex((t) => t === '/bin/cp index.html $DEPLOYPATH');
  assert(
    idxShared >= 0 && idxVars >= 0 && idxShared < idxIndex && idxVars < idxIndex,
    `.cpanel.yml copia shared/ (#${idxShared + 1}) y variations/ (#${idxVars + 1}) antes que index.html (#${idxIndex + 1})`
  );

  // Confirmar estado inicial de Paso 1: plugin activo, v1 = HTTP 200, portada aún en Paso 1 (price-matrix.js)
  const pluginMainFile = path.join(WP_ROOT, 'wp-content/plugins/onroute-transfer-rates/onroute-transfer-rates.php');
  const pluginStatBefore = fs.statSync(pluginMainFile);
  const preHomeRes = await fetch(WP_URL + '/');
  const preHomeHtml = await preHomeRes.text();
  assert(preHomeRes.status === 200 && preHomeHtml.includes('/shared/price-matrix.js'), 'Paso 1 verificado: portada aún usa price-matrix.js antes de iniciar Paso 2');

  const preEpRes = await fetch(WP_URL + '/wp-json/onroute-rates/v1/public/matrix');
  const preEpJson = await preEpRes.json();
  assert(preEpRes.status === 200 && preEpJson.version === 1 && preEpJson.quotable_count === 4467, 'Paso 1 verificado: endpoint devuelve HTTP 200 con v1 (4,467 cotizables)');

  // Ejecutar una por una las tareas exactas de .cpanel.yml, sondeando portada + endpoint en CADA paso
  console.log('Ejecutando secuencia exacta de .cpanel.yml (Paso 2):');
  for (let i = 0; i < taskLines.length; i++) {
    const task = taskLines[i];
    const cmd = task.replace(/\$DEPLOYPATH/g, `"${WP_ROOT}"`);
    // Evitar sobrescribir config.js (que no está en tasks) y ejecutar desde REPO_ROOT igual que cPanel
    execSync(cmd, { cwd: REPO_ROOT, stdio: 'pipe' });

    const epProbe = await fetch(WP_URL + '/wp-json/onroute-rates/v1/public/matrix');
    const epData = await epProbe.json();
    const homeProbe = await fetch(WP_URL + '/');
    assert(
      epProbe.status === 200 && epData.version === 1,
      `Paso 2 tarea ${i + 1}/${taskLines.length} (${task}): endpoint sigue en HTTP 200 con v1`
    );
    assert(homeProbe.status === 200, `Paso 2 tarea ${i + 1}/${taskLines.length}: portada responde HTTP 200`);

    // Justo antes de copiar index.html, verificar que todos los recursos del nuevo cotizador ya están publicados
    if (i === idxIndex - 1) {
      for (const assetUrl of ['/shared/published-rates.js', '/shared/fx.js', '/shared/quoter.jsx', '/variations/v3-dense.jsx']) {
        const r = await fetch(WP_URL + assetUrl);
        assert(r.status === 200, `Antes de publicar index.html, recurso ya disponible (HTTP 200): ${assetUrl}`);
      }
    }
  }

  const pluginStatAfter = fs.statSync(pluginMainFile);
  assert(
    pluginStatBefore.ino === pluginStatAfter.ino && pluginStatBefore.mtimeMs === pluginStatAfter.mtimeMs,
    'Plugin activo onroute-transfer-rates permaneció intacto (mismo inodo y mtime) durante todo el Paso 2'
  );

  // Confirmar que tras la última tarea, la portada nueva ya referencia published-rates.js y quoter.jsx?v=29
  const postHomeHtml = await (await fetch(WP_URL + '/')).text();
  assert(
    postHomeHtml.includes('/shared/published-rates.js?v=1') && postHomeHtml.includes('/shared/quoter.jsx?v=29') && !postHomeHtml.includes('/shared/price-matrix.js'),
    'Portada publicada tras Paso 2 carga /shared/published-rates.js?v=1 y /shared/quoter.jsx?v=29 (sin price-matrix.js)'
  );

  // ── 2. Abrir la PORTADA REAL en Chrome headless y ejecutar pruebas del cotizador y WhatsApp ──
  const chrome = spawn(CHROME_BIN, [
    '--headless=new',
    `--remote-debugging-port=${CDP_PORT}`,
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--window-size=1360,960',
    '--user-data-dir=/tmp/onroute-step2-chrome-' + process.pid,
    'about:blank',
  ], { stdio: 'ignore' });

  let conn;
  try {
    const wsUrl = await waitForBrowserWs(CDP_PORT);
    conn = new CDPConn(wsUrl);
    await conn.ready();

    const page = await createPage(conn, HOMEPAGE_HARNESS_SCRIPT);

    // Prueba complementaria: step1-check.html y step2-check.html
    await page.goto(WP_URL + '/step2-check.html');
    const compCheck = await page.eval(`(async () => {
      const st = await window.OnRoutePublishedRates.load(true);
      return { verified: st.verified, v: st.version, tqoCentro: window.OnRoutePublishedRates.quoteRoute('Aeropuerto de Tulum', 'Centro Tulum')?.priceMXN };
    })()`);
    assert(compCheck.verified && compCheck.v === 1 && compCheck.tqoCentro === 900, 'Complementaria step2-check.html: v1 verificada ($900)');

    // Abrir la PORTADA REAL (/) servida por WordPress
    await page.goto(WP_URL + '/');
    // Esperar a que React + Babel monten SmartQuoter con Google Maps listo y map.geojson cargado
    await page.waitFor(`Boolean(document.querySelector('[data-quoter-field="from"]:not([disabled])') && window.__AC_INSTANCES.length >= 2 && window.OnRoutePublishedRates?.getState?.()?.verified === true)`, 25000);
    assert(true, 'Portada real (index.html) montó SmartQuoter, cargó map.geojson y verificó v1 contra WordPress');

    // ── CASO A: Aeropuerto de Tulum -> Centro Tulum = $900 MXN + enlace «Reservar por WhatsApp» ──
    const centroResult = await page.eval(`(async () => {
      window.__CAPTURED_WA_URLS = [];
      window.__AC_INSTANCES[0].__selectPlace('Aeropuerto de Tulum');
      window.__AC_INSTANCES[1].__selectPlace('Centro Tulum');
      await new Promise(r => setTimeout(r, 80));
      document.querySelector('[data-quoter-submit]').click();
      for (let i = 0; i < 60; i++) {
        if (document.querySelector('[data-quote-result="true"]')) break;
        await new Promise(r => setTimeout(r, 50));
      }
      const card = document.querySelector('[data-quote-result="true"]');
      const priceText = document.querySelector('[data-quote-price-display]')?.textContent?.trim();
      const bookBtn = document.querySelector('[data-quoter-book-btn="true"]');
      bookBtn.click();
      return {
        priceAttr: card?.dataset?.quotePriceMxn,
        tripAttr: card?.dataset?.quoteTrip,
        priceText,
        waUrl: window.__CAPTURED_WA_URLS[0] || '',
      };
    })()`);

    const centroMsg = decodeWaText(centroResult.waUrl);
    console.log('  [EVIDENCIA Centro Tulum] Precio mostrado:', centroResult.priceText);
    console.log('  [EVIDENCIA Centro Tulum] Mensaje WhatsApp:\n    ' + centroMsg.replace(/\n/g, '\n    '));
    assert(centroResult.priceAttr === '900' && centroResult.priceText === '$900 MXN', 'Portada real muestra $900 MXN para Aeropuerto de Tulum → Centro Tulum');
    assert(
      centroMsg.includes('Desde: Aeropuerto de Tulum') &&
      centroMsg.includes('Hasta: Centro Tulum') &&
      centroMsg.includes('Pasajeros: 2') &&
      centroMsg.includes('Viaje: solo ida') &&
      centroMsg.includes('Cotización: $900 MXN'),
      'Enlace «Reservar por WhatsApp» de Centro Tulum coincide exactamente en origen, destino, pasajeros, modalidad e importe ($900 MXN)'
    );

    // ── CASO B: Respuesta retrasada para Centro Tulum + cambio a Bacalar durante la espera ──
    const bacalarRace = await page.eval(`(async () => {
      window.__CAPTURED_WA_URLS = [];
      const origFetch = window.fetch;
      let releaseDelayed;
      let delayedPromise = new Promise(resolve => { releaseDelayed = resolve; });
      let interceptNext = true;

      window.fetch = function(url, opts) {
        if (interceptNext && String(url).includes('/wp-json/onroute-rates/v1/public/matrix')) {
          interceptNext = false;
          return delayedPromise.then(() => origFetch(url, opts));
        }
        return origFetch(url, opts);
      };

      try {
        // 1) Iniciar cotización para Centro Tulum (queda en espera)
        document.querySelector('[data-quoter-submit]').click();
        await new Promise(r => setTimeout(r, 60));
        const loadingDuringWait = document.querySelector('[data-quoter-submit]').disabled;

        // 2) Cambiar destino a Bacalar MIENTRAS la respuesta anterior sigue pendiente
        window.__AC_INSTANCES[1].__selectPlace('Bacalar');
        await new Promise(r => setTimeout(r, 60));

        // 3) Liberar la respuesta anterior de Centro Tulum ($900)
        releaseDelayed();
        await new Promise(r => setTimeout(r, 250));
        const cardAfterDelayedRelease = document.querySelector('[data-quote-result="true"]');
        const stalePriceRendered = cardAfterDelayedRelease ? cardAfterDelayedRelease.dataset.quotePriceMxn : null;

        // 4) Volver a cotizar ahora para Bacalar
        document.querySelector('[data-quoter-submit]').click();
        for (let i = 0; i < 60; i++) {
          if (document.querySelector('[data-quote-result="true"]')) break;
          await new Promise(r => setTimeout(r, 50));
        }
        const card = document.querySelector('[data-quote-result="true"]');
        const priceText = document.querySelector('[data-quote-price-display]')?.textContent?.trim();
        document.querySelector('[data-quoter-book-btn="true"]').click();

        return {
          loadingDuringWait,
          stalePriceRendered,
          priceAttr: card?.dataset?.quotePriceMxn,
          tripAttr: card?.dataset?.quoteTrip,
          priceText,
          waUrl: window.__CAPTURED_WA_URLS[0] || '',
        };
      } finally {
        window.fetch = origFetch;
      }
    })()`);

    const bacalarMsg = decodeWaText(bacalarRace.waUrl);
    console.log('  [EVIDENCIA Bacalar solo ida] Precio mostrado:', bacalarRace.priceText);
    console.log('  [EVIDENCIA Bacalar solo ida] Mensaje WhatsApp:\n    ' + bacalarMsg.replace(/\n/g, '\n    '));
    assert(bacalarRace.loadingDuringWait === true, 'Solicitud inicial para Centro Tulum quedó en espera');
    assert(bacalarRace.stalePriceRendered === null, 'Al cambiar a Bacalar durante la espera y liberar la respuesta anterior, el precio de $900 MXN quedó descartado');
    assert(bacalarRace.priceAttr === '3500' && bacalarRace.priceText === '$3,500 MXN', 'Al volver a cotizar Bacalar, la portada muestra $3,500 MXN');
    assert(
      bacalarMsg.includes('Desde: Aeropuerto de Tulum') &&
      bacalarMsg.includes('Hasta: Bacalar') &&
      bacalarMsg.includes('Viaje: solo ida') &&
      bacalarMsg.includes('Cotización: $3,500 MXN'),
      'Enlace «Reservar por WhatsApp» de Bacalar (solo ida) coincide en destino, modalidad e importe ($3,500 MXN)'
    );

    // ── CASO C: Cambio de modalidad (solo ida -> ida y vuelta) tras mostrar precio y también durante espera + cambio de pasajeros ──
    const modalityRace = await page.eval(`(async () => {
      window.__CAPTURED_WA_URLS = [];

      // 1) Con $3,500 ya mostrado, cambiar de solo ida a ida y vuelta -> debe limpiar precio y pedir recalcular
      document.querySelector('[data-quoter-field="roundtrip"]').click();
      await new Promise(r => setTimeout(r, 60));
      const clearedAfterToggle = document.querySelector('[data-quote-result="true"]') === null;
      const recalcShown = Boolean(document.querySelector('[data-quoter-recalc="true"]'));

      // 2) Volver a solo ida, lanzar solicitud retrasada y cambiar a ida y vuelta DURANTE la espera -> descartar solo ida ($3,500)
      document.querySelector('[data-quoter-field="roundtrip"]').click();
      await new Promise(r => setTimeout(r, 40));

      const origFetch = window.fetch;
      let releaseDelayed;
      let delayedPromise = new Promise(resolve => { releaseDelayed = resolve; });
      let interceptNext = true;
      window.fetch = function(url, opts) {
        if (interceptNext && String(url).includes('/wp-json/onroute-rates/v1/public/matrix')) {
          interceptNext = false;
          return delayedPromise.then(() => origFetch(url, opts));
        }
        return origFetch(url, opts);
      };

      try {
        document.querySelector('[data-quoter-submit]').click();
        await new Promise(r => setTimeout(r, 50));
        // Cambiar a Ida y vuelta mientras espera respuesta de solo ida
        document.querySelector('[data-quoter-field="roundtrip"]').click();
        await new Promise(r => setTimeout(r, 50));
        releaseDelayed();
        await new Promise(r => setTimeout(r, 250));
        const staleOneWayAfterToggle = document.querySelector('[data-quote-result="true"]')?.dataset?.quotePriceMxn || null;

        // 3) Recalcular con Ida y vuelta activo -> $7,000 MXN
        document.querySelector('[data-quoter-submit]').click();
        for (let i = 0; i < 60; i++) {
          if (document.querySelector('[data-quote-result="true"]')) break;
          await new Promise(r => setTimeout(r, 50));
        }
        const card = document.querySelector('[data-quote-result="true"]');
        const priceText = document.querySelector('[data-quote-price-display]')?.textContent?.trim();
        document.querySelector('[data-quoter-book-btn="true"]').click();

        // 4) Cambiar número de pasajeros (2 -> 3) tras mostrar tarifa -> debe limpiar cotización y pedir recalcular
        const paxInput = document.querySelector('[data-quoter-field="pax"]');
        const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        nativeSetter.call(paxInput, '3');
        paxInput.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise(r => setTimeout(r, 60));
        const clearedAfterPax = document.querySelector('[data-quote-result="true"]') === null;

        return {
          clearedAfterToggle,
          recalcShown,
          staleOneWayAfterToggle,
          priceAttr: card?.dataset?.quotePriceMxn,
          tripAttr: card?.dataset?.quoteTrip,
          priceText,
          waUrl: window.__CAPTURED_WA_URLS[0] || '',
          clearedAfterPax,
        };
      } finally {
        window.fetch = origFetch;
      }
    })()`);

    const bacalarRtMsg = decodeWaText(modalityRace.waUrl);
    console.log('  [EVIDENCIA Bacalar ida y vuelta] Precio mostrado:', modalityRace.priceText);
    console.log('  [EVIDENCIA Bacalar ida y vuelta] Mensaje WhatsApp:\n    ' + bacalarRtMsg.replace(/\n/g, '\n    '));
    assert(modalityRace.clearedAfterToggle && modalityRace.recalcShown, 'Cambiar de solo ida a ida y vuelta tras mostrar precio limpia la cotización y solicita recalcular');
    assert(modalityRace.staleOneWayAfterToggle === null, 'Cambiar a ida y vuelta durante espera descarta la respuesta pendiente de solo ida');
    assert(modalityRace.priceAttr === '7000' && modalityRace.tripAttr === 'roundtrip' && modalityRace.priceText === '$7,000 MXN', 'Recalcular Bacalar ida y vuelta muestra $7,000 MXN');
    assert(
      bacalarRtMsg.includes('Desde: Aeropuerto de Tulum') &&
      bacalarRtMsg.includes('Hasta: Bacalar') &&
      bacalarRtMsg.includes('Viaje: ida y vuelta') &&
      bacalarRtMsg.includes('Cotización: $7,000 MXN'),
      'Enlace «Reservar por WhatsApp» ida y vuelta coincide exactamente en modalidad e importe ($7,000 MXN)'
    );
    assert(modalityRace.clearedAfterPax === true, 'Cambiar número de pasajeros tras mostrar precio limpia la cotización');

    // ── CASO D: Caída del endpoint en la portada real -> cotización asistida sin mostrar tarifa anterior ──
    const outageRes = await page.eval(`(async () => {
      window.__CAPTURED_WA_URLS = [];
      const origFetch = window.fetch;
      window.fetch = function(url, opts) {
        if (String(url).includes('/wp-json/onroute-rates/v1/public/matrix')) {
          return Promise.resolve(new Response(JSON.stringify({ code: 'service_unavailable' }), { status: 503, headers: { 'Content-Type': 'application/json' } }));
        }
        return origFetch(url, opts);
      };
      try {
        document.querySelector('[data-quoter-submit]').click();
        for (let i = 0; i < 60; i++) {
          if (document.querySelector('[data-assisted-quote="true"]')) break;
          await new Promise(r => setTimeout(r, 50));
        }
        const assistedBox = document.querySelector('[data-assisted-quote="true"]');
        const priceCard = document.querySelector('[data-quote-result="true"]');
        const assistedBtn = document.querySelector('[data-quoter-assisted-btn="true"]');
        if (assistedBtn) assistedBtn.click();
        return {
          hasAssistedBox: Boolean(assistedBox),
          hasPriceCard: Boolean(priceCard),
          assistedText: assistedBox?.textContent || '',
          waUrl: window.__CAPTURED_WA_URLS[0] || '',
        };
      } finally {
        window.fetch = origFetch;
      }
    })()`);

    const assistedMsg = decodeWaText(outageRes.waUrl);
    assert(outageRes.hasAssistedBox && !outageRes.hasPriceCard, 'Cuando falla el endpoint (503), la portada real muestra cotización asistida y NO muestra ninguna tarifa anterior');
    assert(!assistedMsg.includes('$900') && !assistedMsg.includes('$3,500') && !assistedMsg.includes('$7,000') && assistedMsg.includes('cotización asistida'), 'Mensaje de cotización asistida omite cualquier tarifa previa');

    console.log('=== TODAS LAS PRUEBAS DE PORTADA REAL Y PASO 2 PASARON ===');
  } finally {
    if (conn) conn.close();
    chrome.kill('SIGTERM');
  }
}

run().catch((err) => {
  console.error('[STEP2 REAL HOMEPAGE E2E ERROR]', err);
  process.exit(1);
});
