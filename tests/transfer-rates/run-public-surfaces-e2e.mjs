/**
 * Suite de aceptación integral en WordPress de pruebas (MySQL 8.4 + PHP + Chrome headless):
 * Verifica las 3 superficies públicas (Portada, Guía HTML y GEO llms.txt) + Cotizador + Matriz pública:
 *  1) Despliegue .cpanel.yml elimina copias estáticas antiguas y un re-despliegue posterior no las restaura.
 *  2) HTML de respaldo de portada (sin JS) libre de precios fijos obsoletos.
 *  3) Revisión de partida (v1): consistencia total entre matriz, cotizador, portada (8 tarjetas), guía (sin JS) y llms.txt (sin JS).
 *  4) Borrador privado (TQO → Centro Tulum = $1,050): sigue privado en todas las superficies públicas.
 *  5) Publicación (v2: individual TQO→Centro $1,050 + grupo +$100 en Zona Hotelera 1..5):
 *     actualización inmediata sin despliegue en portada, guía (tablas, ES/EN, JSON-LD), llms.txt y cotizador.
 *  6) Ruta bloqueada individual (CUN → Centro Tulum < $1,400 → Cotización asistida) y
 *     grupo parcialmente bloqueado (CUN → Zona Hotelera 1 bloqueada → rango 4 de 5 zonas disponibles) en v3.
 *  7) Reversión a la revisión de partida (crea v4 desde v1): regreso exacto a importes originales en las 3 superficies y cotizador.
 *  8) Verificación con caché deshabilitada Y recarga con caché normal (ETag 200 tras cambio y 304 sin cambio).
 */
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const WP_URL = process.env.WP_URL || 'http://127.0.0.1:18977';
const WP_ROOT = process.env.WP_ROOT || '/tmp/onroute-wp-surfaces-staging/public_html';
const REPO_ROOT = process.env.REPO_ROOT;
const EVIDENCE_DIR = process.env.EVIDENCE_DIR || '/tmp/onroute-wp-surfaces-staging/evidence';
const CHROME_BIN = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const CDP_PORT = Number(process.env.WP_CDP_PORT || 19277);

function assert(cond, msg) {
  if (!cond) {
    console.error('[FAIL]', msg);
    process.exit(1);
  }
  console.log('[PASS]', msg);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForBrowserWs(port) {
  for (let i = 0; i < 60; i++) {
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
    this.eventHandlers = new Map();
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      } else if (msg.method && msg.sessionId) {
        const handlers = this.eventHandlers.get(msg.sessionId);
        if (handlers) handlers.forEach((fn) => fn(msg.method, msg.params));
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
  onSessionEvent(sessionId, fn) {
    if (!this.eventHandlers.has(sessionId)) this.eventHandlers.set(sessionId, []);
    this.eventHandlers.get(sessionId).push(fn);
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
    this.responses = [];
    this.conn.onSessionEvent(sessionId, (method, params) => {
      if (method === 'Network.responseReceived') {
        const url = params.response?.url || '';
        if (url.startsWith(WP_URL)) {
          this.responses.push({
            path: url.slice(WP_URL.length),
            status: params.response.status,
            fromDiskCache: Boolean(params.response.fromDiskCache),
            etag: params.response.headers?.etag || params.response.headers?.ETag || '',
            ratesVersion: params.response.headers?.['x-onroute-rates-version'] || params.response.headers?.['X-OnRoute-Rates-Version'] || '',
          });
        }
      }
    });
  }
  send(method, params = {}) {
    return this.conn.send(method, params, this.sessionId);
  }
  async setCacheDisabled(disabled) {
    await this.send('Network.setCacheDisabled', { cacheDisabled: Boolean(disabled) });
  }
  async goto(url) {
    this.responses = [];
    await this.send('Page.navigate', { url });
    await this.waitFor(`document.readyState === 'complete' || document.readyState === 'interactive'`);
    await sleep(200);
  }
  async reload(ignoreCache = false) {
    this.responses = [];
    await this.send('Page.reload', { ignoreCache: Boolean(ignoreCache) });
    await this.waitFor(`document.readyState === 'complete' || document.readyState === 'interactive'`);
    await sleep(200);
  }
  async waitFor(expr, timeoutMs = 25000) {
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
  async screenshot(filePath) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(filePath, Buffer.from(data, 'base64'));
  }
  async dispose() {
    try {
      await this.conn.send('Target.disposeBrowserContext', { browserContextId: this.contextId });
    } catch (_) {}
  }
}

// Intercepta FX externo para mantener determinismo exacto en 17.50 MXN/USD en pruebas
const HOMEPAGE_HARNESS_SCRIPT = `
  window.__CAPTURED_WA_URLS = [];
  window.open = function(url) {
    window.__CAPTURED_WA_URLS.push(String(url));
    return { closed: false };
  };
  try { localStorage.removeItem('onroute_fx_usd_mxn_v1'); } catch (_) {}
  const __origFetch = window.fetch.bind(window);
  window.fetch = function(input, init) {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    if (url.includes('open.er-api.com') || url.includes('frankfurter.dev')) {
      return Promise.reject(new Error('offline fx mocked for deterministic 17.50 test'));
    }
    return __origFetch(input, init);
  };
  window.__MOCK_PLACES = {
    'Aeropuerto de Tulum': { name: 'Aeropuerto de Tulum', formatted_address: 'Aeropuerto Internacional de Tulum (TQO)', lat: 20.170, lng: -87.660 },
    'Centro Tulum':        { name: 'Centro Tulum',        formatted_address: 'Centro, Tulum, Q.R.',                     lat: 20.208, lng: -87.460 },
    'Aeropuerto Cancún':   { name: 'Aeropuerto Cancún',   formatted_address: 'Aeropuerto Internacional de Cancún (CUN)', lat: 21.040, lng: -86.874 },
    'Zona Hotelera 1':     { name: 'Zona Hotelera 1',     formatted_address: 'Zona Hotelera Norte, Tulum, Q.R.',        lat: 20.193, lng: -87.434 },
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

async function createContextPage(conn, { withHarness = true, cacheDisabled = true } = {}) {
  const { browserContextId } = await conn.send('Target.createBrowserContext');
  const { targetId } = await conn.send('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId } = await conn.send('Target.attachToTarget', { targetId, flatten: true });
  const page = new PageSession(conn, browserContextId, targetId, sessionId);
  await page.send('Page.enable');
  await page.send('Runtime.enable');
  await page.send('Network.enable');
  await page.setCacheDisabled(cacheDisabled);
  await page.send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 980, deviceScaleFactor: 1, mobile: false });
  if (withHarness) {
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: HOMEPAGE_HARNESS_SCRIPT });
  }
  return page;
}

function decodeWaText(url) {
  const u = new URL(url);
  return decodeURIComponent(u.searchParams.get('text') || '');
}

function runCpanelDeploy() {
  const cpanelYml = fs.readFileSync(path.join(REPO_ROOT, '.cpanel.yml'), 'utf8');
  const taskLines = cpanelYml
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith('- ') && !l.startsWith('- export '))
    .map((l) => l.slice(2).trim());
  assert(!cpanelYml.includes('/bin/cp guia-traslados-riviera-maya.html'), '.cpanel.yml no copia copia estática de guia-traslados-riviera-maya.html');
  assert(!cpanelYml.includes('/bin/cp llms.txt'), '.cpanel.yml no copia copia estática de llms.txt');
  assert(taskLines[taskLines.length - 1] === '/bin/cp index.html $DEPLOYPATH', '.cpanel.yml publica index.html como última tarea');

  for (const line of taskLines) {
    const cmd = line.replace(/\$DEPLOYPATH/g, `"${WP_ROOT}"`);
    execSync(cmd, { cwd: REPO_ROOT, stdio: 'pipe' });
  }
}

async function loginWpAdmin(page) {
  await page.goto(WP_URL + '/wp-login.php');
  await page.waitFor(`Boolean(document.getElementById('user_login'))`);
  await page.eval(`(() => {
    document.getElementById('user_login').value = 'admin1';
    document.getElementById('user_pass').value = 'AdminPass123!';
    document.getElementById('wp-submit').click();
    return true;
  })()`);
  await page.waitFor(`window.location.pathname.includes('/wp-admin/')`);
  await page.goto(WP_URL + '/wp-admin/admin.php?page=onroute-transfer-rates');
  await page.waitFor(`Boolean(window.ONROUTE_TR_CONFIG && window.ONROUTE_TR_CONFIG.nonce)`);
}

async function adminApi(adminPage, method, endpoint, body = null) {
  return adminPage.eval(`(async () => {
    const res = await fetch(window.ONROUTE_TR_CONFIG.restBase + ${JSON.stringify(endpoint)}, {
      method: ${JSON.stringify(method)},
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        'X-WP-Nonce': window.ONROUTE_TR_CONFIG.nonce,
      },
      body: ${body === null ? 'undefined' : JSON.stringify(JSON.stringify(body))},
    });
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch (_) { data = text; }
    return { status: res.status, ok: res.ok, data };
  })()`);
}

async function fetchRaw(urlPath, headers = {}) {
  const res = await fetch(WP_URL + urlPath, { headers, cache: 'no-store' });
  const body = await res.text();
  return {
    status: res.status,
    headers: Object.fromEntries(res.headers.entries()),
    body,
  };
}

function parseGuideHtml(html) {
  const htmlTag = html.match(/<html[^>]*>/i)?.[0] || '';
  const version = htmlTag.match(/data-rates-version="([^"]*)"/)?.[1] || '';
  const revisionId = htmlTag.match(/data-rates-revision-id="([^"]*)"/)?.[1] || '';
  const publishedAt = htmlTag.match(/data-rates-published-at="([^"]*)"/)?.[1] || '';

  const rows = {};
  const trRegex = /<tr data-route-id="([^"]+)" data-route-status="([^"]+)"><td>([\s\S]*?)<\/td><td>([\s\S]*?)<\/td><td[^>]*>([\s\S]*?)<\/td><td[^>]*>([\s\S]*?)<\/td><\/tr>/g;
  let m;
  while ((m = trRegex.exec(html)) !== null) {
    const clean = (s) => s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    rows[m[1]] = {
      status: m[2],
      label: clean(m[3]),
      dur: clean(m[4]),
      mxn: clean(m[5]),
      usd: clean(m[6]),
      rawUsdCell: m[6],
    };
  }

  const enItems = {};
  const liRegex = /<li data-route-id="([^"]+)" data-route-status="([^"]+)">([\s\S]*?)<\/li>/g;
  while ((m = liRegex.exec(html)) !== null) {
    enItems[m[1]] = {
      status: m[2],
      text: m[3].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim(),
    };
  }

  const ldMatch = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  const jsonLd = ldMatch ? JSON.parse(ldMatch[1].replace(/<\\\//g, '</')) : null;
  const webPage = jsonLd?.['@graph']?.find((n) => n['@type'] === 'WebPage') || null;
  const faqPage = jsonLd?.['@graph']?.find((n) => n['@type'] === 'FAQPage') || null;

  return { version, revisionId, publishedAt, rows, enItems, webPage, faqPage };
}

async function readHomepageCards(page) {
  await page.waitFor(`
    Boolean(window.OnRoutePublishedRates) &&
    window.OnRoutePublishedRates.getState().status === 'verified' &&
    document.querySelectorAll('[data-route-card="primary"]').length === 8
  `, 25000);
  await sleep(150);

  return page.eval(`(() => {
    const st = window.OnRoutePublishedRates.getState();
    const cards = {};
    document.querySelectorAll('[data-route-card="primary"]').forEach((el) => {
      const id = el.getAttribute('data-route-id');
      const mxnEl = el.querySelector('[data-route-mxn="true"]');
      const usdEl = el.querySelector('[data-route-usd="true"]');
      const partialEl = el.querySelector('[data-route-partial-note="true"]');
      const waEl = el.querySelector('a.routes-reserve-btn');
      cards[id] = {
        status: el.getAttribute('data-route-status'),
        minMxn: el.getAttribute('data-route-min-mxn'),
        maxMxn: el.getAttribute('data-route-max-mxn'),
        partial: el.getAttribute('data-route-partial') === 'true',
        mxnText: mxnEl ? mxnEl.innerText.replace(/\\s+/g, ' ').trim() : '',
        usdText: usdEl ? usdEl.innerText.replace(/\\s+/g, ' ').trim() : '',
        partialNote: partialEl ? partialEl.innerText.replace(/\\s+/g, ' ').trim() : '',
        waHref: waEl ? waEl.getAttribute('href') : '',
      };
    });
    return {
      version: st.version,
      revisionId: st.revisionId,
      publishedAt: st.publishedAt,
      cards,
    };
  })()`);
}

async function quoteOnHomepage(page, originName, destName) {
  await page.waitFor(`window.__AC_INSTANCES.length >= 2 && Boolean(document.querySelector('[data-quoter-submit]'))`, 25000);
  return page.eval(`(async () => {
    window.__CAPTURED_WA_URLS = [];
    window.__AC_INSTANCES[0].__selectPlace(${JSON.stringify(originName)});
    window.__AC_INSTANCES[1].__selectPlace(${JSON.stringify(destName)});
    await new Promise((r) => setTimeout(r, 100));
    document.querySelector('[data-quoter-submit]').click();
    for (let i = 0; i < 80; i++) {
      const okEl = document.querySelector('[data-quote-result="true"]');
      const errEl = document.querySelector('[data-assisted-quote="true"]') ||
        Array.from(document.querySelectorAll('div')).find((d) => d.textContent && d.textContent.includes('Operamos con base en Tulum. Los traslados con origen fuera'));
      if (okEl) {
        const bookBtn = okEl.querySelector('[data-quoter-book-btn="true"]');
        return {
          outcome: 'quoted',
          priceMxn: okEl.getAttribute('data-quote-price-mxn'),
          display: okEl.querySelector('[data-quote-price-display="true"]')?.innerText.trim() || '',
          waUrl: bookBtn ? bookBtn.getAttribute('data-whatsapp-url') : '',
        };
      }
      if (errEl) {
        return {
          outcome: 'blocked_or_assisted',
          message: errEl.innerText.replace(/\\s+/g, ' ').trim(),
        };
      }
      await new Promise((r) => setTimeout(r, 60));
    }
    return { outcome: 'timeout' };
  })()`);
}

function getZoneIdByName(bootstrap, name) {
  const idx = bootstrap.names.indexOf(name);
  assert(idx !== -1, `Zona encontrada en bootstrap: ${name}`);
  return bootstrap.zone_ids[idx];
}

async function run() {
  const report = {
    envUrl: WP_URL,
    phases: {},
  };

  console.log('=== 1) DESPLIEGUE .cpanel.yml Y LIMPIEZA DE COPIAS ESTÁTICAS ===');
  assert(fs.existsSync(path.join(WP_ROOT, 'guia-traslados-riviera-maya.html')), 'Pre-deploy: existe copia estática antigua guia-traslados-riviera-maya.html');
  assert(fs.existsSync(path.join(WP_ROOT, 'llms.txt')), 'Pre-deploy: existe copia estática antigua llms.txt');

  runCpanelDeploy();

  assert(!fs.existsSync(path.join(WP_ROOT, 'guia-traslados-riviera-maya.html')), 'Post-deploy: copia estática guia-traslados-riviera-maya.html eliminada');
  assert(!fs.existsSync(path.join(WP_ROOT, 'llms.txt')), 'Post-deploy: copia estática llms.txt eliminada');
  assert(fs.existsSync(path.join(WP_ROOT, 'shared/published-rates.v3.js')), 'Post-deploy: shared/published-rates.v3.js presente');
  assert(fs.existsSync(path.join(WP_ROOT, 'variations/v3-dense.v3.jsx')), 'Post-deploy: variations/v3-dense.v3.jsx presente');

  // Revisar HTML de respaldo de portada (sin ejecutar JS)
  const rawHome = await fetchRaw('/');
  assert(rawHome.status === 200, 'GET / responde HTTP 200');
  for (const stale of ['$900', '$1,100', '$1,330', '$2,250', '$2,575', '$2,865', '"price": "900"', '"price": "2500"', '"price": "2510"', '"price": "2575"']) {
    assert(!rawHome.body.includes(stale), `HTML de respaldo de index.html NO contiene precio fijo obsoleto: ${stale}`);
  }

  const chrome = spawn(CHROME_BIN, [
    '--headless=new',
    `--remote-debugging-port=${CDP_PORT}`,
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--window-size=1400,980',
    '--user-data-dir=/tmp/onroute-surfaces-chrome-' + process.pid,
    'about:blank',
  ], { stdio: 'ignore' });

  let conn;
  try {
    const wsUrl = await waitForBrowserWs(CDP_PORT);
    conn = new CDPConn(wsUrl);
    await conn.ready();

    // Contexto admin + contexto visitante (caché normal persistente) + contexto visitante sin caché
    const adminPage = await createContextPage(conn, { withHarness: false, cacheDisabled: true });
    await loginWpAdmin(adminPage);

    const normalCachePage = await createContextPage(conn, { withHarness: true, cacheDisabled: false });
    const noCachePage = await createContextPage(conn, { withHarness: true, cacheDisabled: true });

    const boot0 = (await adminApi(adminPage, 'GET', '/admin/bootstrap')).data;
    const idTQO = getZoneIdByName(boot0, 'Aeropuerto de Tulum');
    const idCentro = getZoneIdByName(boot0, 'Centro Tulum');
    const idCUN = getZoneIdByName(boot0, 'Aeropuerto Cancún');
    const idZH = [1, 2, 3, 4, 5].map((n) => getZoneIdByName(boot0, `Zona Hotelera ${n}`));
    const baselineRevId = boot0.published_revision.id;
    const baselineVersion = boot0.published_revision.version_number;

    // ════════════════════════════════════════════════════════════════════════
    // FASE A: ANTES DE PUBLICAR (Revisión de partida v1)
    // ════════════════════════════════════════════════════════════════════════
    console.log('\n=== 2) FASE A — REVISIÓN DE PARTIDA (v1) ===');
    const mV1 = await fetchRaw('/wp-json/onroute-rates/v1/public/matrix');
    const mV1Json = JSON.parse(mV1.body);
    const gV1 = await fetchRaw('/guia-traslados-riviera-maya.html');
    const gV1Parsed = parseGuideHtml(gV1.body);
    const lV1 = await fetchRaw('/llms.txt');

    assert(mV1.status === 200 && mV1Json.version === 1 && mV1Json.matrix['Aeropuerto de Tulum']['Centro Tulum'] === 900, 'Matriz pública v1 activa: TQO → Centro Tulum = 900');
    assert(Array.isArray(mV1Json.route_catalog?.homepage_cards) && mV1Json.route_catalog.homepage_cards.length === 8, 'Matriz pública expone route_catalog.homepage_cards (8 tarjetas)');
    assert(gV1.status === 200 && gV1.headers['x-onroute-rates-version'] === '1', 'Guía HTML (sin JS) responde 200 con X-OnRoute-Rates-Version: 1');
    assert(gV1Parsed.rows['tqo-tulum-centro'].mxn === '$900 MXN', 'Guía v1 (sin JS): TQO → Tulum Centro = $900 MXN');
    assert(gV1Parsed.rows['tqo-zona-hotelera'].mxn === '$890 – $935 MXN', 'Guía v1 (sin JS): TQO → Zona Hotelera = $890 – $935 MXN');
    assert(gV1Parsed.rows['cun-tulum-centro'].mxn === '$2,500 MXN', 'Guía v1 (sin JS): CUN → Tulum Centro = $2,500 MXN');
    assert(gV1Parsed.rows['cun-zona-hotelera'].mxn === '$2,575 – $2,865 MXN', 'Guía v1 (sin JS): CUN → Zona Hotelera = $2,575 – $2,865 MXN');
    assert(gV1Parsed.enItems['tqo-tulum-centro'].text.includes('$900 MXN'), 'Guía v1 EN (sin JS): TQO → Tulum Downtown = $900 MXN');
    assert(gV1Parsed.enItems['tqo-zona-hotelera'].text.includes('$890–$935 MXN'), 'Guía v1 EN (sin JS): TQO → Tulum Hotel Zone = $890–$935 MXN');
    assert(gV1Parsed.webPage?.version === 'v1' && Boolean(gV1Parsed.webPage?.dateModified), 'Guía v1 JSON-LD incluye version=v1 y dateModified real');
    assert(gV1Parsed.faqPage.mainEntity[0].acceptedAnswer.text.includes('$900 MXN'), 'Guía v1 JSON-LD FAQ ES refleja $900 MXN');
    assert(gV1Parsed.faqPage.mainEntity[4].acceptedAnswer.text.includes('$890–$935 MXN'), 'Guía v1 JSON-LD FAQ EN refleja $890–$935 MXN');

    assert(lV1.status === 200 && lV1.headers['content-type'].includes('text/plain') && lV1.headers['x-onroute-rates-version'] === '1', 'llms.txt (sin JS) responde 200 Markdown con X-OnRoute-Rates-Version: 1');
    assert(lV1.body.includes('Revisión publicada:** v1'), 'llms.txt v1 incluye revisión publicada v1');
    assert(lV1.body.includes('/guia-traslados-riviera-maya.html') && lV1.body.includes('/wp-json/onroute-rates/v1/public/matrix'), 'llms.txt enlaza a la guía y a la fuente oficial');
    assert(lV1.body.includes('- TQO → Tulum Centro: $900 MXN (~$52 USD) · ~55 min'), 'llms.txt v1: TQO → Tulum Centro = $900 MXN');
    assert(lV1.body.includes('- TQO → Zona Hotelera de Tulum (Zonas 1 a 5): $890 – $935 MXN (~$51–$54 USD) · ~1h 15m'), 'llms.txt v1: TQO → Zona Hotelera = $890 – $935 MXN');
    assert(lV1.body.includes('- TQO → Bacalar / Mérida: $3,500 MXN (~$200 USD)'), 'llms.txt v1: grupo con precios iguales muestra un solo importe ($3,500 MXN)');

    // Validar 304 Not Modified con ETag actual sin cambios
    const gV1_304 = await fetchRaw('/guia-traslados-riviera-maya.html', { 'If-None-Match': gV1.headers.etag });
    const lV1_304 = await fetchRaw('/llms.txt', { 'If-None-Match': lV1.headers.etag });
    assert(gV1_304.status === 304 && lV1_304.status === 304, 'ETag v1 devuelve 304 Not Modified cuando no hay cambios');

    // Portada con caché normal (queda poblada con v1) y sin caché
    await normalCachePage.goto(WP_URL + '/');
    const homeV1Normal = await readHomepageCards(normalCachePage);
    const quoteV1 = await quoteOnHomepage(normalCachePage, 'Aeropuerto de Tulum', 'Centro Tulum');
    await noCachePage.goto(WP_URL + '/');
    const homeV1NoCache = await readHomepageCards(noCachePage);

    assert(homeV1Normal.version === 1 && homeV1NoCache.version === 1, 'Portada v1 verificada con caché normal y sin caché');
    assert(homeV1Normal.cards['tqo-tulum-centro'].mxnText === '$900 MXN' && homeV1Normal.cards['tqo-tulum-centro'].usdText === '~$52 USD', 'Portada v1 tarjeta TQO → Tulum Centro: $900 MXN / ~$52 USD');
    assert(decodeWaText(homeV1Normal.cards['tqo-tulum-centro'].waHref).includes('$900.00 pesos ($52.00 USD)'), 'Portada v1 WhatsApp TQO → Tulum Centro coherente');
    assert(homeV1Normal.cards['tqo-veleta-palmas'].mxnText === '$860 – $865 MXN', 'Portada v1 tarjeta rango TQO → Veleta/Palmas: $860 – $865 MXN');
    assert(homeV1Normal.cards['tqo-zona-hotelera'].mxnText === '$890 – $935 MXN' && homeV1Normal.cards['tqo-zona-hotelera'].usdText === '~$51 – $54 USD', 'Portada v1 tarjeta rango TQO → Zona Hotelera: $890 – $935 MXN');
    assert(decodeWaText(homeV1Normal.cards['tqo-zona-hotelera'].waHref).includes('$890.00 – $935.00 pesos ($51.00 – $54.00 USD)'), 'Portada v1 WhatsApp rango TQO → Zona Hotelera coherente');
    assert(homeV1Normal.cards['cun-zona-hotelera'].mxnText === '$2,575 – $2,865 MXN', 'Portada v1 tarjeta rango CUN → Zona Hotelera: $2,575 – $2,865 MXN');
    assert(quoteV1.outcome === 'quoted' && quoteV1.display === '$900 MXN', 'Cotizador v1: Aeropuerto de Tulum → Centro Tulum = $900 MXN');

    // Navegar guía en normalCachePage para que también quede cacheada en el navegador con v1
    const guideCachePage = await createContextPage(conn, { withHarness: true, cacheDisabled: false });
    await guideCachePage.goto(WP_URL + '/guia-traslados-riviera-maya.html');
    const guideV1DomVer = await guideCachePage.eval(`document.documentElement.getAttribute('data-rates-version')`);
    assert(guideV1DomVer === '1', 'Guía en navegador con caché normal muestra v1');
    await guideCachePage.screenshot(path.join(EVIDENCE_DIR, 'guide-v1.png'));
    await normalCachePage.eval(`document.querySelector('[data-popular-routes-section="true"]').scrollIntoView({ behavior: 'instant', block: 'center' })`);
    await sleep(250);
    await normalCachePage.screenshot(path.join(EVIDENCE_DIR, 'homepage-cards-v1.png'));

    report.phases.v1_baseline = {
      version: mV1Json.version,
      revisionId: mV1Json.revision_id,
      publishedAt: mV1Json.published_at,
      etagMatrix: mV1.headers.etag,
      etagGuide: gV1.headers.etag,
      etagLlms: lV1.headers.etag,
      quoterTqoCentro: quoteV1.display,
      tqoCentro: {
        matrix: mV1Json.matrix['Aeropuerto de Tulum']['Centro Tulum'],
        home: homeV1Normal.cards['tqo-tulum-centro'].mxnText,
        guide: gV1Parsed.rows['tqo-tulum-centro'].mxn,
        llms: lV1.body.match(/^- TQO → Tulum Centro:.*$/m)?.[0] || '',
      },
      tqoZonaHotelera: {
        home: homeV1Normal.cards['tqo-zona-hotelera'].mxnText,
        guide: gV1Parsed.rows['tqo-zona-hotelera'].mxn,
        llms: lV1.body.match(/^- TQO → Zona Hotelera.*$/m)?.[0] || '',
      },
      cunZonaHotelera: {
        home: homeV1Normal.cards['cun-zona-hotelera'].mxnText,
        guide: gV1Parsed.rows['cun-zona-hotelera'].mxn,
        llms: lV1.body.match(/^- CUN → Zona Hotelera.*$/m)?.[0] || '',
      },
      cunCentro: {
        matrix: mV1Json.matrix['Aeropuerto Cancún']['Centro Tulum'],
        home: homeV1Normal.cards['cun-tulum-centro'].mxnText,
        guide: gV1Parsed.rows['cun-tulum-centro'].mxn,
        llms: lV1.body.match(/^- CUN → Tulum Centro:.*$/m)?.[0] || '',
      },
    };

    // ════════════════════════════════════════════════════════════════════════
    // FASE B: BORRADOR PRIVADO (TQO → Centro Tulum = $1,050 sin publicar)
    // ════════════════════════════════════════════════════════════════════════
    console.log('\n=== 3) FASE B — BORRADOR INDIVIDUAL SIN PUBLICAR (PRIVACIDAD) ===');
    const draftRes = await adminApi(adminPage, 'PUT', `/admin/rates/${idTQO}/${idCentro}`, { amount: '1050' });
    assert(draftRes.ok && draftRes.data.saved.draft_mxn === 1050, 'Borrador guardado en WP: Aeropuerto de Tulum → Centro Tulum = 1050');

    const mDraft = JSON.parse((await fetchRaw('/wp-json/onroute-rates/v1/public/matrix')).body);
    const gDraft = parseGuideHtml((await fetchRaw('/guia-traslados-riviera-maya.html')).body);
    const lDraft = (await fetchRaw('/llms.txt')).body;
    await noCachePage.reload(true);
    const homeDraft = await readHomepageCards(noCachePage);
    const quoteDraft = await quoteOnHomepage(noCachePage, 'Aeropuerto de Tulum', 'Centro Tulum');

    assert(mDraft.version === 1 && mDraft.matrix['Aeropuerto de Tulum']['Centro Tulum'] === 900, 'Borrador privado: matriz pública sigue en v1 con $900');
    assert(homeDraft.cards['tqo-tulum-centro'].mxnText === '$900 MXN', 'Borrador privado: portada sigue mostrando $900 MXN');
    assert(quoteDraft.display === '$900 MXN', 'Borrador privado: cotizador sigue mostrando $900 MXN');
    assert(gDraft.version === '1' && gDraft.rows['tqo-tulum-centro'].mxn === '$900 MXN', 'Borrador privado: guía HTML sigue en v1 con $900 MXN');
    assert(lDraft.includes('Revisión publicada:** v1') && lDraft.includes('- TQO → Tulum Centro: $900 MXN'), 'Borrador privado: llms.txt sigue en v1 con $900 MXN');

    report.phases.draft_private = {
      draftSavedMxn: 1050,
      publicVersion: mDraft.version,
      matrixTqoCentro: mDraft.matrix['Aeropuerto de Tulum']['Centro Tulum'],
      homeTqoCentro: homeDraft.cards['tqo-tulum-centro'].mxnText,
      quoterTqoCentro: quoteDraft.display,
      guideTqoCentro: gDraft.rows['tqo-tulum-centro'].mxn,
      llmsTqoCentro: lDraft.match(/^- TQO → Tulum Centro:.*$/m)?.[0] || '',
    };

    // ════════════════════════════════════════════════════════════════════════
    // FASE C: PUBLICAR v2 (cambio individual + ajuste por grupo en rango)
    // ════════════════════════════════════════════════════════════════════════
    console.log('\n=== 4) FASE C — PUBLICAR v2 (INDIVIDUAL $1,050 + GRUPO +$100 EN ZONA HOTELERA) ===');
    const grpRes = await adminApi(adminPage, 'POST', '/admin/groups', {
      name: 'Ajuste Temporada Zona Hotelera',
      action: 'increase',
      unit: 'amount',
      value_raw: '100',
      zone_ids: idZH,
    });
    assert(grpRes.status === 201, 'Grupo creado en borrador: +$100 MXN en Zona Hotelera 1..5');

    const prevV2 = (await adminApi(adminPage, 'GET', '/admin/publish-preview')).data;
    const pubV2 = await adminApi(adminPage, 'POST', '/admin/publish', {
      note: 'Prueba v2: TQO->Centro $1,050 + Grupo Zona Hotelera +$100',
      preview_token: prevV2.preview_token,
      expected_active_revision_id: prevV2.active_revision_id,
    });
    assert(pubV2.status === 201 && pubV2.data.published.version_number === 2, 'Publicada revisión v2 correctamente');

    // Simular un despliegue posterior de cPanel para confirmar que NO restaura copias estáticas antiguas
    runCpanelDeploy();
    assert(!fs.existsSync(path.join(WP_ROOT, 'guia-traslados-riviera-maya.html')) && !fs.existsSync(path.join(WP_ROOT, 'llms.txt')), 'Re-despliegue de cPanel tras publicar v2 NO restaura copias estáticas');

    const mV2 = await fetchRaw('/wp-json/onroute-rates/v1/public/matrix');
    const mV2Json = JSON.parse(mV2.body);
    const gV2 = await fetchRaw('/guia-traslados-riviera-maya.html');
    const gV2Parsed = parseGuideHtml(gV2.body);
    const lV2 = await fetchRaw('/llms.txt');

    assert(mV2.headers.etag !== mV1.headers.etag && gV2.headers.etag !== gV1.headers.etag && lV2.headers.etag !== lV1.headers.etag, 'ETags rotaron al publicar v2');
    assert(mV2Json.version === 2 && mV2Json.matrix['Aeropuerto de Tulum']['Centro Tulum'] === 1050, 'Matriz pública v2: TQO → Centro Tulum = 1050');
    assert(mV2Json.matrix['Aeropuerto de Tulum']['Zona Hotelera 1'] === 1035 && mV2Json.matrix['Aeropuerto de Tulum']['Zona Hotelera 5'] === 990, 'Matriz pública v2: TQO → Zona Hotelera = 990..1035');
    assert(mV2Json.matrix['Aeropuerto Cancún']['Zona Hotelera 1'] === 2675 && mV2Json.matrix['Aeropuerto Cancún']['Zona Hotelera 5'] === 2965, 'Matriz pública v2: CUN → Zona Hotelera = 2675..2965');

    // Guía sin JS en v2
    assert(gV2.status === 200 && gV2.headers['x-onroute-rates-version'] === '2', 'Guía HTML v2 (sin JS) responde 200 con X-OnRoute-Rates-Version: 2');
    assert(gV2Parsed.rows['tqo-tulum-centro'].mxn === '$1,050 MXN', 'Guía v2 (sin JS): TQO → Tulum Centro = $1,050 MXN');
    assert(gV2Parsed.rows['tqo-zona-hotelera'].mxn === '$990 – $1,035 MXN', 'Guía v2 (sin JS): TQO → Zona Hotelera = $990 – $1,035 MXN');
    assert(gV2Parsed.rows['cun-zona-hotelera'].mxn === '$2,675 – $2,965 MXN', 'Guía v2 (sin JS): CUN → Zona Hotelera = $2,675 – $2,965 MXN');
    assert(gV2Parsed.enItems['tqo-tulum-centro'].text.includes('$1,050 MXN') && gV2Parsed.enItems['tqo-zona-hotelera'].text.includes('$990–$1,035 MXN') && gV2Parsed.enItems['cun-zona-hotelera'].text.includes('$2,675–$2,965 MXN'), 'Guía v2 EN (sin JS) actualizada con v2');
    assert(gV2Parsed.webPage?.version === 'v2' && gV2Parsed.faqPage.mainEntity[0].acceptedAnswer.text.includes('$1,050 MXN') && gV2Parsed.faqPage.mainEntity[4].acceptedAnswer.text.includes('$990–$1,035 MXN'), 'Guía v2 JSON-LD actualizado con v2');

    // llms.txt sin JS en v2
    assert(lV2.status === 200 && lV2.headers['x-onroute-rates-version'] === '2', 'llms.txt v2 (sin JS) responde 200 con X-OnRoute-Rates-Version: 2');
    assert(lV2.body.includes('Revisión publicada:** v2'), 'llms.txt v2 incluye revisión publicada v2');
    assert(lV2.body.includes('- TQO → Tulum Centro: $1,050 MXN (~$60 USD) · ~55 min'), 'llms.txt v2: TQO → Tulum Centro = $1,050 MXN');
    assert(lV2.body.includes('- TQO → Zona Hotelera de Tulum (Zonas 1 a 5): $990 – $1,035 MXN (~$57–$60 USD) · ~1h 15m'), 'llms.txt v2: TQO → Zona Hotelera = $990 – $1,035 MXN');
    assert(lV2.body.includes('- CUN → Zona Hotelera de Tulum (Zonas 1 a 5): $2,675 – $2,965 MXN (~$153–$170 USD)'), 'llms.txt v2: CUN → Zona Hotelera = $2,675 – $2,965 MXN');

    // Recarga con caché normal (sobre pestañas que ya tenían v1) + sin caché
    await normalCachePage.reload(false);
    const homeV2Normal = await readHomepageCards(normalCachePage);
    const quoteV2Normal = await quoteOnHomepage(normalCachePage, 'Aeropuerto de Tulum', 'Centro Tulum');

    await noCachePage.reload(true);
    const homeV2NoCache = await readHomepageCards(noCachePage);

    await guideCachePage.reload(false);
    const guideV2NormalResp = guideCachePage.responses.find((r) => r.path === '/guia-traslados-riviera-maya.html');
    const guideV2Dom = await guideCachePage.eval(`({
      version: document.documentElement.getAttribute('data-rates-version'),
      tqoCentro: document.querySelector('tr[data-route-id="tqo-tulum-centro"] .price')?.innerText.trim(),
      tqoZH: document.querySelector('tr[data-route-id="tqo-zona-hotelera"] .price')?.innerText.trim(),
    })`);

    assert(homeV2Normal.version === 2 && homeV2NoCache.version === 2, 'Portada v2 actualizada tanto con caché normal como sin caché');
    assert(homeV2Normal.cards['tqo-tulum-centro'].mxnText === '$1,050 MXN' && homeV2Normal.cards['tqo-tulum-centro'].usdText === '~$60 USD', 'Portada v2 tarjeta TQO → Centro: $1,050 MXN / ~$60 USD');
    assert(decodeWaText(homeV2Normal.cards['tqo-tulum-centro'].waHref).includes('$1,050.00 pesos ($60.00 USD)'), 'Portada v2 WhatsApp TQO → Centro coherente');
    assert(homeV2Normal.cards['tqo-zona-hotelera'].mxnText === '$990 – $1,035 MXN' && homeV2Normal.cards['tqo-zona-hotelera'].usdText === '~$57 – $60 USD', 'Portada v2 tarjeta rango TQO → Zona Hotelera: $990 – $1,035 MXN');
    assert(decodeWaText(homeV2Normal.cards['tqo-zona-hotelera'].waHref).includes('$990.00 – $1,035.00 pesos ($57.00 – $60.00 USD)'), 'Portada v2 WhatsApp rango TQO → Zona Hotelera coherente');
    assert(homeV2Normal.cards['cun-zona-hotelera'].mxnText === '$2,675 – $2,965 MXN' && homeV2Normal.cards['cun-zona-hotelera'].usdText === '~$153 – $170 USD', 'Portada v2 tarjeta rango CUN → Zona Hotelera: $2,675 – $2,965 MXN');
    assert(quoteV2Normal.outcome === 'quoted' && quoteV2Normal.display === '$1,050 MXN', 'Cotizador v2: Aeropuerto de Tulum → Centro Tulum = $1,050 MXN');
    assert(guideV2NormalResp?.status === 200 && guideV2Dom.version === '2' && guideV2Dom.tqoCentro === '$1,050 MXN' && guideV2Dom.tqoZH === '$990 – $1,035 MXN', 'Guía recargada con caché normal recibió 200 (nuevo ETag) y muestra v2 sin caché obsoleta');

    // Guardar evidencia visual de v2
    await guideCachePage.screenshot(path.join(EVIDENCE_DIR, 'guide-v2.png'));
    await normalCachePage.eval(`document.querySelector('[data-popular-routes-section="true"]').scrollIntoView({ behavior: 'instant', block: 'center' })`);
    await sleep(250);
    await normalCachePage.screenshot(path.join(EVIDENCE_DIR, 'homepage-cards-v2.png'));
    fs.writeFileSync(path.join(EVIDENCE_DIR, 'llms-v2.txt'), lV2.body, 'utf8');

    report.phases.v2_published = {
      version: mV2Json.version,
      revisionId: mV2Json.revision_id,
      publishedAt: mV2Json.published_at,
      etagMatrix: mV2.headers.etag,
      etagGuide: gV2.headers.etag,
      etagLlms: lV2.headers.etag,
      quoterTqoCentro: quoteV2Normal.display,
      tqoCentro: {
        matrix: mV2Json.matrix['Aeropuerto de Tulum']['Centro Tulum'],
        home: homeV2Normal.cards['tqo-tulum-centro'].mxnText,
        homeUsd: homeV2Normal.cards['tqo-tulum-centro'].usdText,
        guide: gV2Parsed.rows['tqo-tulum-centro'].mxn,
        llms: lV2.body.match(/^- TQO → Tulum Centro:.*$/m)?.[0] || '',
      },
      tqoZonaHotelera: {
        home: homeV2Normal.cards['tqo-zona-hotelera'].mxnText,
        homeUsd: homeV2Normal.cards['tqo-zona-hotelera'].usdText,
        guide: gV2Parsed.rows['tqo-zona-hotelera'].mxn,
        llms: lV2.body.match(/^- TQO → Zona Hotelera.*$/m)?.[0] || '',
      },
      cunZonaHotelera: {
        home: homeV2Normal.cards['cun-zona-hotelera'].mxnText,
        homeUsd: homeV2Normal.cards['cun-zona-hotelera'].usdText,
        guide: gV2Parsed.rows['cun-zona-hotelera'].mxn,
        llms: lV2.body.match(/^- CUN → Zona Hotelera.*$/m)?.[0] || '',
      },
      cunCentro: {
        matrix: mV2Json.matrix['Aeropuerto Cancún']['Centro Tulum'],
        home: homeV2Normal.cards['cun-tulum-centro'].mxnText,
        guide: gV2Parsed.rows['cun-tulum-centro'].mxn,
        llms: lV2.body.match(/^- CUN → Tulum Centro:.*$/m)?.[0] || '',
      },
    };

    // ════════════════════════════════════════════════════════════════════════
    // FASE D: RUTA BLOQUEADA INDIVIDUAL + GRUPO PARCIALMENTE BLOQUEADO (v3)
    // ════════════════════════════════════════════════════════════════════════
    console.log('\n=== 5) FASE D — RUTA BLOQUEADA (CUN → Centro Tulum) Y GRUPO PARCIAL (CUN → Zona Hotelera 4/5) (v3) ===');
    // CUN está fuera de base Tulum (mínimo $1,400): poner CUN→Centro=$1,200 y CUN→Zona Hotelera 1=$1,100 (+$100 grupo = $1,200 < $1,400)
    const blk1 = await adminApi(adminPage, 'PUT', `/admin/rates/${idCUN}/${idCentro}`, { amount: '1200' });
    const blk2 = await adminApi(adminPage, 'PUT', `/admin/rates/${idCUN}/${idZH[0]}`, { amount: '1100' });
    assert(blk1.ok && blk2.ok, 'Borradores para ruta bloqueada y grupo parcial guardados');

    const prevV3 = (await adminApi(adminPage, 'GET', '/admin/publish-preview')).data;
    assert(prevV3.availability_changes.newly_blocked.length >= 2, 'Preview detectó rutas recién bloqueadas bajo $1,400');

    const pubV3 = await adminApi(adminPage, 'POST', '/admin/publish', {
      note: 'Prueba v3: ruta bloqueada CUN->Centro y grupo parcial CUN->Zona Hotelera (4 de 5)',
      preview_token: prevV3.preview_token,
      expected_active_revision_id: prevV3.active_revision_id,
    });
    assert(pubV3.status === 201 && pubV3.data.published.version_number === 3, 'Publicada revisión v3 correctamente');

    const mV3 = JSON.parse((await fetchRaw('/wp-json/onroute-rates/v1/public/matrix')).body);
    const gV3 = await fetchRaw('/guia-traslados-riviera-maya.html');
    const gV3Parsed = parseGuideHtml(gV3.body);
    const lV3 = await fetchRaw('/llms.txt');

    assert(mV3.matrix['Aeropuerto Cancún']['Centro Tulum'] === undefined, 'Matriz v3 omite ruta bloqueada CUN → Centro Tulum');
    assert(mV3.matrix['Aeropuerto Cancún']['Zona Hotelera 1'] === undefined, 'Matriz v3 omite zona bloqueada CUN → Zona Hotelera 1');

    // Guía sin JS en v3
    assert(gV3Parsed.rows['cun-tulum-centro'].status === 'assisted' && gV3Parsed.rows['cun-tulum-centro'].mxn === 'Cotización asistida' && !gV3Parsed.rows['cun-tulum-centro'].rawUsdCell.includes('data-fx-mxn'), 'Guía v3 (sin JS): ruta bloqueada muestra Cotización asistida sin data-fx-mxn');
    assert(gV3Parsed.rows['cun-zona-hotelera'].status === 'partial' && gV3Parsed.rows['cun-zona-hotelera'].mxn.includes('$2,760 – $2,965 MXN') && gV3Parsed.rows['cun-zona-hotelera'].mxn.includes('Aplica a zonas disponibles (4 de 5'), 'Guía v3 (sin JS): grupo parcial muestra rango disponible ($2,760 – $2,965 MXN) y nota 4 de 5');
    assert(gV3Parsed.enItems['cun-tulum-centro'].text.includes('Assisted quote') && gV3Parsed.enItems['cun-zona-hotelera'].text.includes('applies to available zones (4 of 5'), 'Guía v3 EN (sin JS): refleja Assisted quote y available zones (4 of 5)');
    assert(gV3Parsed.faqPage.mainEntity[1].acceptedAnswer.text.includes('cotización asistida'), 'Guía v3 JSON-LD FAQ ES refleja cotización asistida para ruta bloqueada');

    // llms.txt sin JS en v3
    assert(lV3.body.includes('- CUN → Tulum Centro: Cotización asistida · ~1h 45m'), 'llms.txt v3: ruta bloqueada muestra Cotización asistida');
    assert(lV3.body.includes('- CUN → Zona Hotelera de Tulum (Zonas 1 a 5): $2,760 – $2,965 MXN (~$158–$170 USD) · Aplica a zonas disponibles (4 de 5:'), 'llms.txt v3: grupo parcial muestra rango disponible y aclaración 4 de 5');

    // Portada y Cotizador en v3
    await normalCachePage.reload(false);
    const homeV3 = await readHomepageCards(normalCachePage);
    const quoteV3Blocked = await quoteOnHomepage(normalCachePage, 'Aeropuerto Cancún', 'Centro Tulum');

    assert(homeV3.version === 3, 'Portada v3 cargada tras recarga con caché normal');
    assert(homeV3.cards['cun-tulum-centro'].status === 'assisted' && homeV3.cards['cun-tulum-centro'].mxnText === 'Cotización asistida' && decodeWaText(homeV3.cards['cun-tulum-centro'].waHref).includes('Cotización asistida'), 'Portada v3 tarjeta bloqueada CUN → Centro muestra Cotización asistida y WhatsApp coherente');
    assert(homeV3.cards['cun-zona-hotelera'].status === 'partial' && homeV3.cards['cun-zona-hotelera'].mxnText === '$2,760 – $2,965 MXN' && homeV3.cards['cun-zona-hotelera'].partialNote.includes('Aplica a zonas disponibles (4 de 5)'), 'Portada v3 grupo parcial CUN → Zona Hotelera muestra rango $2,760 – $2,965 MXN y aviso 4 de 5');
    assert(decodeWaText(homeV3.cards['cun-zona-hotelera'].waHref).includes('(aplica a zonas disponibles: 4 de 5)'), 'Portada v3 WhatsApp grupo parcial incluye aclaración 4 de 5');
    assert(quoteV3Blocked.outcome === 'blocked_or_assisted', 'Cotizador v3 bloquea ruta CUN → Centro Tulum (< $1,400)');

    await normalCachePage.eval(`document.querySelector('[data-popular-routes-section="true"]').scrollIntoView({ behavior: 'instant', block: 'center' })`);
    await sleep(250);
    await normalCachePage.screenshot(path.join(EVIDENCE_DIR, 'homepage-cards-v3-blocked.png'));
    fs.writeFileSync(path.join(EVIDENCE_DIR, 'llms-v3-blocked.txt'), lV3.body, 'utf8');

    report.phases.v3_blocked_and_partial = {
      version: mV3.version,
      revisionId: mV3.revision_id,
      publishedAt: mV3.published_at,
      cunCentroBlocked: {
        matrixPresent: Object.prototype.hasOwnProperty.call(mV3.matrix['Aeropuerto Cancún'], 'Centro Tulum'),
        quoter: quoteV3Blocked.outcome,
        home: homeV3.cards['cun-tulum-centro'].mxnText,
        guide: gV3Parsed.rows['cun-tulum-centro'].mxn,
        llms: lV3.body.match(/^- CUN → Tulum Centro:.*$/m)?.[0] || '',
      },
      cunZonaHoteleraPartial: {
        home: homeV3.cards['cun-zona-hotelera'].mxnText,
        homeNote: homeV3.cards['cun-zona-hotelera'].partialNote,
        guide: gV3Parsed.rows['cun-zona-hotelera'].mxn,
        llms: lV3.body.match(/^- CUN → Zona Hotelera.*$/m)?.[0] || '',
      },
    };

    // ════════════════════════════════════════════════════════════════════════
    // FASE E: REVERTIR A LA REVISIÓN DE PARTIDA (v1 -> crea v4 activa)
    // ════════════════════════════════════════════════════════════════════════
    console.log('\n=== 6) FASE E — REVERSIÓN A REVISIÓN DE PARTIDA (v1 → v4) ===');
    const revRes = await adminApi(adminPage, 'POST', `/admin/revisions/${baselineRevId}/revert`, {
      note: 'Reversión de prueba a revisión de partida v1',
    });
    assert(revRes.ok && revRes.data.reverted.version_number === 4 && revRes.data.reverted.reverted_from_version === baselineVersion, 'Reversión pública completada: activa v4 (revertida desde v1)');

    const mV4 = await fetchRaw('/wp-json/onroute-rates/v1/public/matrix');
    const mV4Json = JSON.parse(mV4.body);
    const gV4 = await fetchRaw('/guia-traslados-riviera-maya.html');
    const gV4Parsed = parseGuideHtml(gV4.body);
    const lV4 = await fetchRaw('/llms.txt');

    assert(mV4Json.version === 4 && mV4Json.checksum === mV1Json.checksum, 'Matriz v4 activa con exactamente el mismo checksum que v1');
    assert(mV4Json.matrix['Aeropuerto de Tulum']['Centro Tulum'] === 900 && mV4Json.matrix['Aeropuerto Cancún']['Centro Tulum'] === 2500, 'Matriz v4 restauró importes originales');
    assert(gV4.headers.etag !== gV2.headers.etag && gV4.headers.etag !== gV1.headers.etag, 'ETag de guía rotó nuevamente en v4');
    assert(gV4Parsed.version === '4' && gV4Parsed.rows['tqo-tulum-centro'].mxn === '$900 MXN' && gV4Parsed.rows['tqo-zona-hotelera'].mxn === '$890 – $935 MXN' && gV4Parsed.rows['cun-tulum-centro'].mxn === '$2,500 MXN' && gV4Parsed.rows['cun-zona-hotelera'].mxn === '$2,575 – $2,865 MXN', 'Guía v4 (sin JS) restauró todos los importes originales con revisión v4');
    assert(lV4.body.includes('Revisión publicada:** v4') && lV4.body.includes('- TQO → Tulum Centro: $900 MXN') && lV4.body.includes('- TQO → Zona Hotelera de Tulum (Zonas 1 a 5): $890 – $935 MXN') && lV4.body.includes('- CUN → Tulum Centro: $2,500 MXN') && lV4.body.includes('- CUN → Zona Hotelera de Tulum (Zonas 1 a 5): $2,575 – $2,865 MXN'), 'llms.txt v4 (sin JS) restauró todos los importes originales con revisión v4');

    // Verificar caché deshabilitada + recarga con caché normal tras revertir
    await noCachePage.reload(true);
    const homeV4NoCache = await readHomepageCards(noCachePage);
    const quoteV4NoCache = await quoteOnHomepage(noCachePage, 'Aeropuerto de Tulum', 'Centro Tulum');

    await normalCachePage.reload(false);
    const homeV4Normal = await readHomepageCards(normalCachePage);
    const quoteV4Normal = await quoteOnHomepage(normalCachePage, 'Aeropuerto Cancún', 'Centro Tulum');

    await guideCachePage.reload(false);
    const guideV4Resp = guideCachePage.responses.find((r) => r.path === '/guia-traslados-riviera-maya.html');
    const guideV4DomVer = await guideCachePage.eval(`document.documentElement.getAttribute('data-rates-version')`);

    // Segunda recarga normal sobre v4 para confirmar revalidación 304
    const gV4_304 = await fetchRaw('/guia-traslados-riviera-maya.html', { 'If-None-Match': gV4.headers.etag });
    const lV4_304 = await fetchRaw('/llms.txt', { 'If-None-Match': lV4.headers.etag });
    const mV4_304 = await fetchRaw('/wp-json/onroute-rates/v1/public/matrix', { 'If-None-Match': mV4.headers.etag });

    assert(homeV4NoCache.version === 4 && homeV4Normal.version === 4, 'Portada tras revertir muestra v4 tanto sin caché como con caché normal');
    assert(homeV4Normal.cards['tqo-tulum-centro'].mxnText === '$900 MXN' && homeV4Normal.cards['tqo-zona-hotelera'].mxnText === '$890 – $935 MXN' && homeV4Normal.cards['cun-tulum-centro'].mxnText === '$2,500 MXN' && homeV4Normal.cards['cun-zona-hotelera'].mxnText === '$2,575 – $2,865 MXN' && !homeV4Normal.cards['cun-zona-hotelera'].partial, 'Portada v4 restauró exactamente los importes originales y quitó avisos parciales/bloqueados');
    assert(quoteV4NoCache.display === '$900 MXN' && quoteV4Normal.display === '$2,500 MXN', 'Cotizador v4 restauró $900 MXN (TQO→Centro) y $2,500 MXN (CUN→Centro)');
    assert(guideV4Resp?.status === 200 && guideV4DomVer === '4', 'Guía con caché normal recibió 200 en v4 (sin caché vieja)');
    assert(gV4_304.status === 304 && lV4_304.status === 304 && mV4_304.status === 304, 'Revalidación ETag en v4 devuelve 304 Not Modified en las 3 rutas');

    await guideCachePage.screenshot(path.join(EVIDENCE_DIR, 'guide-v4-reverted.png'));
    await normalCachePage.eval(`document.querySelector('[data-popular-routes-section="true"]').scrollIntoView({ behavior: 'instant', block: 'center' })`);
    await sleep(250);
    await normalCachePage.screenshot(path.join(EVIDENCE_DIR, 'homepage-cards-v4-reverted.png'));
    fs.writeFileSync(path.join(EVIDENCE_DIR, 'llms-v4-reverted.txt'), lV4.body, 'utf8');

    report.phases.v4_reverted = {
      version: mV4Json.version,
      revisionId: mV4Json.revision_id,
      revertedFromVersion: revRes.data.reverted.reverted_from_version,
      revertedFromRevisionId: revRes.data.reverted.reverted_from_revision_id,
      publishedAt: mV4Json.published_at,
      checksumMatchesV1: mV4Json.checksum === mV1Json.checksum,
      etagMatrix: mV4.headers.etag,
      etagGuide: gV4.headers.etag,
      etagLlms: lV4.headers.etag,
      quoterTqoCentro: quoteV4NoCache.display,
      quoterCunCentro: quoteV4Normal.display,
      tqoCentro: {
        matrix: mV4Json.matrix['Aeropuerto de Tulum']['Centro Tulum'],
        home: homeV4Normal.cards['tqo-tulum-centro'].mxnText,
        guide: gV4Parsed.rows['tqo-tulum-centro'].mxn,
        llms: lV4.body.match(/^- TQO → Tulum Centro:.*$/m)?.[0] || '',
      },
      tqoZonaHotelera: {
        home: homeV4Normal.cards['tqo-zona-hotelera'].mxnText,
        guide: gV4Parsed.rows['tqo-zona-hotelera'].mxn,
        llms: lV4.body.match(/^- TQO → Zona Hotelera.*$/m)?.[0] || '',
      },
      cunZonaHotelera: {
        home: homeV4Normal.cards['cun-zona-hotelera'].mxnText,
        guide: gV4Parsed.rows['cun-zona-hotelera'].mxn,
        llms: lV4.body.match(/^- CUN → Zona Hotelera.*$/m)?.[0] || '',
      },
      cunCentro: {
        matrix: mV4Json.matrix['Aeropuerto Cancún']['Centro Tulum'],
        home: homeV4Normal.cards['cun-tulum-centro'].mxnText,
        guide: gV4Parsed.rows['cun-tulum-centro'].mxn,
        llms: lV4.body.match(/^- CUN → Tulum Centro:.*$/m)?.[0] || '',
      },
    };

    fs.writeFileSync(path.join(EVIDENCE_DIR, 'acceptance-report.json'), JSON.stringify(report, null, 2), 'utf8');
    console.log('\n=== REPORTE DE ACEPTACIÓN GUARDADO EN', path.join(EVIDENCE_DIR, 'acceptance-report.json'), '===');
    console.log('=== TODAS LAS VERIFICACIONES DE PORTADA, GUÍA, llms.txt, COTIZADOR Y CACHÉ PASARON ===');

    await adminPage.dispose();
    await normalCachePage.dispose();
    await noCachePage.dispose();
    await guideCachePage.dispose();
  } finally {
    if (conn) conn.close();
    chrome.kill('SIGTERM');
  }
}

run().catch((err) => {
  console.error('[PUBLIC SURFACES E2E ERROR]', err);
  process.exit(1);
});
