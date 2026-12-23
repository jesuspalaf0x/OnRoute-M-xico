/**
 * Suite de aceptación integral en WordPress de pruebas (MySQL 8.4 + PHP + FX mock + Chrome headless):
 *
 * 1) Protección del despliegue de /guia-traslados-riviera-maya.html y /llms.txt (.cpanel.yml):
 *    1A) Archivo class-public-surfaces.php existe en disco pero plugin INACTIVO -> despliegue aborta antes
 *        de index.html y deja ambas copias estáticas intactas y respondiendo 200.
 *    1B) Plugin activo pero falla UNA sola URL (/llms.txt = 500 tras retirar estáticos) -> restaura AMBAS
 *        copias desde el respaldo fuera de public_html, aborta antes de index.html y ambas URLs siguen 200.
 *    1C) Cambio exitoso -> respaldos conservados fuera de public_html, ambas URLs dinámicas 200 con v1
 *        y nuevo index.html publicado.
 *    1D) Segundo despliegue exitoso tras publicar v2 -> no restaura precios estáticos.
 *
 * 2) Unificación de referencia en dólares (OnRoute_TR_FX):
 *    2A) FX #1 (spot=19.00, margen=1.50 -> $17.50 MXN/USD) en v1: coherencia exacta y fecha visible en
 *        matriz, cotizador, tarjetas + WhatsApp, guía HTML + JSON-LD (sin JS) y llms.txt (sin JS).
 *    2B) FX #2 distinto de 17.50 (spot=21.50 -> $20.00 MXN/USD) manteniendo MXN en v1: USD se actualizan
 *        en todas las superficies aunque la revisión MXN siga siendo v1; cachés y ETags rotan (200 -> 304).
 *    2C) Caída del proveedor CON último TC válido ($20.00 + fecha original): todas las superficies usan
 *        el último TC válido con su fecha original.
 *    2D) Caída del proveedor SIN TC válido previo: todas las superficies muestran ÚNICAMENTE MXN.
 *
 * 3) Ciclo completo de tarifas con FX activo ($20.00 MXN/USD):
 *    - Borrador privado ($1,050 TQO->Centro) sigue privado.
 *    - Publicación v2 (individual $1,050 + grupo +$100 en Zona Hotelera 1..5) + segundo deploy cPanel.
 *    - Ruta bloqueada (CUN->Centro < $1,400) y grupo parcial (CUN->Zona Hotelera 4 de 5) en v3.
 *    - Reversión a v1 (crea v4 activa desde v1) verificada con caché deshabilitada y caché normal.
 */
import { spawn, execSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const WP_URL = process.env.WP_URL || 'http://127.0.0.1:18977';
const WP_ROOT = process.env.WP_ROOT || '/tmp/onroute-wp-surfaces-staging/public_html';
const STAGE_DIR = process.env.STAGE_DIR || '/tmp/onroute-wp-surfaces-staging';
const REPO_ROOT = process.env.REPO_ROOT;
const FX_MOCK_STATE = process.env.FX_MOCK_STATE || path.join(STAGE_DIR, 'fx-mock-state.json');
const FAULT_FLAG = process.env.FAULT_FLAG || path.join(STAGE_DIR, 'fail-live-llms.flag');
const EVIDENCE_DIR = process.env.EVIDENCE_DIR || path.join(STAGE_DIR, 'evidence');
const BACKUP_DIR = path.join(STAGE_DIR, 'onroute-backups', 'public-surfaces');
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
            fxRate: params.response.headers?.['x-onroute-fx-rate'] || params.response.headers?.['X-OnRoute-FX-Rate'] || '',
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

// Harness de Autocomplete local para SmartQuoter (NO intercepta FX ni matriz de WordPress)
const HOMEPAGE_HARNESS_SCRIPT = `
  window.__CAPTURED_WA_URLS = [];
  window.open = function(url) {
    window.__CAPTURED_WA_URLS.push(String(url));
    return { closed: false };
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

function setFxMock(mode, spot = null) {
  fs.writeFileSync(FX_MOCK_STATE, JSON.stringify({ mode, spot }), 'utf8');
}

function wpPhp(code) {
  const res = spawnSync('php', ['-r', code], { encoding: 'utf8' });
  if (res.status !== 0) {
    throw new Error(`wpPhp failed (exit ${res.status}): ${res.stderr || res.stdout}`);
  }
  return (res.stdout || '').trim();
}

function activatePluginAndImportV1() {
  return wpPhp(`
    $_SERVER['HTTP_HOST'] = '127.0.0.1';
    $_SERVER['REQUEST_URI'] = '/';
    require '${WP_ROOT}/wp-load.php';
    require_once ABSPATH . 'wp-admin/includes/plugin.php';
    $act = activate_plugin('onroute-transfer-rates/onroute-transfer-rates.php');
    if (is_wp_error($act)) { fwrite(STDERR, $act->get_error_message() . "\\n"); exit(1); }
    $imp = OnRoute_TR_Importer::import(null, null, 1);
    if (is_wp_error($imp)) { fwrite(STDERR, $imp->get_error_message() . "\\n"); exit(1); }
    echo json_encode($imp);
  `);
}

function clearFxStoredState() {
  wpPhp(`
    $_SERVER['HTTP_HOST'] = '127.0.0.1';
    $_SERVER['REQUEST_URI'] = '/';
    require '${WP_ROOT}/wp-load.php';
    delete_option(OnRoute_TR_FX::OPTION_STATE);
  `);
}

/**
 * Ejecuta fielmente las tareas de .cpanel.yml deteniéndose ante el primer fallo (como cPanel Git Deploy).
 */
function runCpanelDeploySequence() {
  const cpanelYml = fs.readFileSync(path.join(REPO_ROOT, '.cpanel.yml'), 'utf8');
  const taskLines = cpanelYml
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith('- ') && !l.startsWith('- export '))
    .map((l) => l.slice(2).trim());

  assert(!cpanelYml.includes('test -f') && cpanelYml.includes('scripts/deploy-switch-public-surfaces.sh'), '.cpanel.yml usa scripts/deploy-switch-public-surfaces.sh en lugar de solo test -f');
  assert(taskLines[taskLines.length - 1] === '/bin/cp index.html $DEPLOYPATH', '.cpanel.yml publica index.html como última tarea');

  const log = [];
  for (const line of taskLines) {
    const cmd = line.replace(/\$DEPLOYPATH/g, `"${WP_ROOT}"`);
    const res = spawnSync('bash', ['-c', cmd], {
      cwd: REPO_ROOT,
      env: {
        ...process.env,
        ONROUTE_DEPLOY_SITE_URL: WP_URL,
        ONROUTE_SURFACES_BACKUP_DIR: BACKUP_DIR,
      },
      encoding: 'utf8',
    });
    log.push({ cmd: line, status: res.status, stdout: res.stdout.trim(), stderr: res.stderr.trim() });
    if (res.status !== 0) {
      return { ok: false, failedCmd: line, status: res.status, stderr: res.stderr.trim(), stdout: res.stdout.trim(), log };
    }
  }
  return { ok: true, log };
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
  const getAttr = (name) => htmlTag.match(new RegExp(`${name}="([^"]*)"`))?.[1] || '';

  const rows = {};
  const trRegex = /<tr data-route-id="([^"]+)" data-route-status="([^"]+)"><td>([\s\S]*?)<\/td><td>([\s\S]*?)<\/td><td[^>]*>([\s\S]*?)<\/td>(?:<td[^>]*>([\s\S]*?)<\/td>)?<\/tr>/g;
  let m;
  while ((m = trRegex.exec(html)) !== null) {
    const clean = (s) => (s || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    rows[m[1]] = {
      status: m[2],
      label: clean(m[3]),
      dur: clean(m[4]),
      mxn: clean(m[5]),
      usd: m[6] !== undefined ? clean(m[6]) : '',
      hasUsdCell: m[6] !== undefined,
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

  return {
    version: getAttr('data-rates-version'),
    revisionId: getAttr('data-rates-revision-id'),
    publishedAt: getAttr('data-rates-published-at'),
    fxAvailable: getAttr('data-fx-available') === 'true',
    fxStatus: getAttr('data-fx-status'),
    fxRate: getAttr('data-fx-rate'),
    fxDate: getAttr('data-fx-date'),
    rows,
    enItems,
    webPage,
    faqPage,
  };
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
    const fx = window.OnRouteFX ? window.OnRouteFX.getState() : null;
    const fxNoteEl = document.querySelector('[data-popular-fx-note="true"]');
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
      fx,
      fxNoteText: fxNoteEl ? fxNoteEl.innerText.trim() : '',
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
          priceUsd: okEl.getAttribute('data-quote-price-usd'),
          fxDate: okEl.getAttribute('data-quote-fx-date'),
          display: okEl.querySelector('[data-quote-price-display="true"]')?.innerText.trim() || '',
          subDisplay: okEl.querySelector('[data-quote-sub-display="true"]')?.innerText.trim() || '',
          fxNote: okEl.querySelector('[data-quote-fx-note="true"]')?.innerText.trim() || '',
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
    deployCases: {},
    fxCases: {},
    ratesCycle: {},
  };

  // ════════════════════════════════════════════════════════════════════════
  // BLOQUE 1: PROTECCIÓN DEL DESPLIEGUE DE GUÍA Y llms.txt
  // ════════════════════════════════════════════════════════════════════════
  console.log('=== 1A) DESPLIEGUE CON ARCHIVO DEL PLUGIN PRESENTE PERO PLUGIN INACTIVO ===');
  const pluginSurfaceFile = path.join(WP_ROOT, 'wp-content/plugins/onroute-transfer-rates/includes/class-public-surfaces.php');
  assert(fs.existsSync(pluginSurfaceFile), '1A: class-public-surfaces.php existe en disco aunque el plugin esté inactivo');
  const prevIndexHtml = fs.readFileSync(path.join(WP_ROOT, 'index.html'), 'utf8');
  assert(prevIndexHtml.includes('/shared/published-rates.v2.js'), '1A: index.html inicial corresponde a la versión previa (2ce03e9)');

  const deployInactive = runCpanelDeploySequence();
  assert(!deployInactive.ok && deployInactive.failedCmd.includes('deploy-switch-public-surfaces.sh'), '1A: despliegue abortó en deploy-switch-public-surfaces.sh con plugin inactivo');
  assert(fs.readFileSync(path.join(WP_ROOT, 'index.html'), 'utf8') === prevIndexHtml, '1A: index.html NO se actualizó al abortar el despliegue');
  assert(fs.existsSync(path.join(WP_ROOT, 'guia-traslados-riviera-maya.html')) && fs.existsSync(path.join(WP_ROOT, 'llms.txt')), '1A: ambas copias públicas permanecen intactas en public_html');
  const g1a = await fetchRaw('/guia-traslados-riviera-maya.html');
  const l1a = await fetchRaw('/llms.txt');
  assert(g1a.status === 200 && l1a.status === 200, '1A: /guia-traslados-riviera-maya.html y /llms.txt siguen respondiendo HTTP 200');

  report.deployCases.case_1a_plugin_inactive = {
    deployOk: deployInactive.ok,
    abortedBeforeIndexHtml: true,
    guideStatus: g1a.status,
    llmsStatus: l1a.status,
    stderrSnippet: deployInactive.stderr.split('\n')[0] || '',
  };

  console.log('\n=== 1B) ACTIVACIÓN DEL PLUGIN + FALLO DE UNA SOLA URL (/llms.txt) DURANTE EL CAMBIO ===');
  setFxMock('ok', 19.00); // effective = 17.50 MXN/USD
  const impInfo = JSON.parse(activatePluginAndImportV1());
  assert(impInfo.version_number === 1 && impInfo.quotable_count === 4467, '1B: plugin activado y v1 importada (4,467 cotizables)');

  // Inyectar fallo únicamente en la URL real /llms.txt tras retirar estáticos
  fs.writeFileSync(FAULT_FLAG, '1', 'utf8');
  const deploySingleUrlFail = runCpanelDeploySequence();
  fs.unlinkSync(FAULT_FLAG);

  assert(!deploySingleUrlFail.ok && deploySingleUrlFail.failedCmd.includes('deploy-switch-public-surfaces.sh'), '1B: despliegue abortó al fallar /llms.txt en verificación posterior');
  assert(fs.readFileSync(path.join(WP_ROOT, 'index.html'), 'utf8') === prevIndexHtml, '1B: index.html NO se publicó tras fallo de una URL');
  assert(fs.existsSync(path.join(WP_ROOT, 'guia-traslados-riviera-maya.html')) && fs.existsSync(path.join(WP_ROOT, 'llms.txt')), '1B: AMBAS copias estáticas fueron restauradas en public_html');
  assert(fs.existsSync(path.join(BACKUP_DIR, 'guia-traslados-riviera-maya.html')) && fs.existsSync(path.join(BACKUP_DIR, 'llms.txt')), '1B: respaldos recuperables conservados fuera de public_html');
  const g1b = await fetchRaw('/guia-traslados-riviera-maya.html');
  const l1b = await fetchRaw('/llms.txt');
  assert(g1b.status === 200 && l1b.status === 200, '1B: tras el rollback automático, ambas URLs siguen operativas con HTTP 200');

  report.deployCases.case_1b_single_url_failure = {
    deployOk: deploySingleUrlFail.ok,
    bothRestored: true,
    abortedBeforeIndexHtml: true,
    backupDirOutsidePublicHtml: !BACKUP_DIR.startsWith(WP_ROOT),
    guideStatusAfterRollback: g1b.status,
    llmsStatusAfterRollback: l1b.status,
  };

  console.log('\n=== 1C) CAMBIO EXITOSO (.cpanel.yml COMPLETO) ===');
  const deploySuccess = runCpanelDeploySequence();
  assert(deploySuccess.ok, '1C: despliegue completo .cpanel.yml exitoso');
  assert(!fs.existsSync(path.join(WP_ROOT, 'guia-traslados-riviera-maya.html')) && !fs.existsSync(path.join(WP_ROOT, 'llms.txt')), '1C: copias estáticas retiradas de public_html');
  assert(fs.existsSync(path.join(BACKUP_DIR, 'guia-traslados-riviera-maya.html')) && fs.existsSync(path.join(BACKUP_DIR, 'llms.txt')), '1C: copias recuperables preservadas fuera de public_html');
  const newIndexHtml = fs.readFileSync(path.join(WP_ROOT, 'index.html'), 'utf8');
  assert(newIndexHtml.includes('/shared/fx.v3.js') && newIndexHtml.includes('/shared/published-rates.v3.js') && newIndexHtml.includes('/shared/quoter.v3.jsx') && newIndexHtml.includes('/variations/v3-dense.v3.jsx'), '1C: nuevo index.html publicado con recursos v3');

  report.deployCases.case_1c_switch_success = {
    deployOk: true,
    backupDir: BACKUP_DIR,
    staticFilesRemovedFromPublicHtml: true,
    newIndexPublished: true,
  };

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

    const adminPage = await createContextPage(conn, { withHarness: false, cacheDisabled: true });
    await loginWpAdmin(adminPage);
    const normalCachePage = await createContextPage(conn, { withHarness: true, cacheDisabled: false });
    const noCachePage = await createContextPage(conn, { withHarness: true, cacheDisabled: true });
    const guideCachePage = await createContextPage(conn, { withHarness: true, cacheDisabled: false });

    const boot0 = (await adminApi(adminPage, 'GET', '/admin/bootstrap')).data;
    const idTQO = getZoneIdByName(boot0, 'Aeropuerto de Tulum');
    const idCentro = getZoneIdByName(boot0, 'Centro Tulum');
    const idCUN = getZoneIdByName(boot0, 'Aeropuerto Cancún');
    const idZH = [1, 2, 3, 4, 5].map((n) => getZoneIdByName(boot0, `Zona Hotelera ${n}`));
    const baselineRevId = boot0.published_revision.id;

    // ════════════════════════════════════════════════════════════════════════
    // BLOQUE 2: UNIFICACIÓN DE REFERENCIA EN DÓLARES (FX #1, FX #2 != 17.50, CAÍDAS)
    // ════════════════════════════════════════════════════════════════════════
    console.log('\n=== 2A) FX #1: spot=19.00, margen=1.50 -> efectivo $17.50 MXN/USD (revisión v1) ===');
    const mFx1 = await fetchRaw('/wp-json/onroute-rates/v1/public/matrix');
    const mFx1Json = JSON.parse(mFx1.body);
    const gFx1 = await fetchRaw('/guia-traslados-riviera-maya.html');
    const gFx1Parsed = parseGuideHtml(gFx1.body);
    const lFx1 = await fetchRaw('/llms.txt');

    assert(mFx1Json.version === 1 && mFx1Json.fx.available === true && mFx1Json.fx.effective_rate === 17.5 && Boolean(mFx1Json.fx.fetched_at_iso), '2A: matriz pública expone FX $17.50 con fecha real');
    assert(gFx1.status === 200 && gFx1.headers['x-onroute-fx-rate'] === '17.50' && gFx1Parsed.fxAvailable && gFx1Parsed.fxRate === '17.50', '2A: guía sin JS expone FX $17.50');
    assert(gFx1Parsed.rows['tqo-tulum-centro'].mxn === '$900 MXN' && gFx1Parsed.rows['tqo-tulum-centro'].usd === '$52 USD', '2A: guía sin JS TQO→Centro = $900 MXN / $52 USD');
    assert(gFx1Parsed.rows['tqo-zona-hotelera'].usd === '$51 – $54 USD' && gFx1Parsed.rows['cun-zona-hotelera'].usd === '$148 – $164 USD', '2A: guía sin JS rangos USD coinciden a $17.50');
    assert(gFx1Parsed.faqPage.mainEntity[0].acceptedAnswer.text.includes('$52 USD') && gFx1Parsed.faqPage.mainEntity[0].acceptedAnswer.text.includes('$17.50 MXN/USD'), '2A: JSON-LD FAQ incluye $52 USD y fecha/tasa $17.50');
    assert(lFx1.status === 200 && lFx1.headers['x-onroute-fx-rate'] === '17.50' && lFx1.body.includes('$17.50 MXN/USD') && lFx1.body.includes('- TQO → Tulum Centro: $900 MXN (~$52 USD)'), '2A: llms.txt sin JS coincide a $17.50 con fecha visible');
    assert(!gFx1.body.includes('/shared/fx.v2.js') && !gFx1.body.includes('/shared/fx.js'), '2A: guía HTML no carga scripts FX externos divergentes');

    // ETag 304 con FX #1 sin cambios
    const gFx1_304 = await fetchRaw('/guia-traslados-riviera-maya.html', { 'If-None-Match': gFx1.headers.etag });
    const lFx1_304 = await fetchRaw('/llms.txt', { 'If-None-Match': lFx1.headers.etag });
    assert(gFx1_304.status === 304 && lFx1_304.status === 304, '2A: ETags devuelven 304 sin cambios');

    await normalCachePage.goto(WP_URL + '/');
    const homeFx1 = await readHomepageCards(normalCachePage);
    const quoteFx1 = await quoteOnHomepage(normalCachePage, 'Aeropuerto de Tulum', 'Centro Tulum');
    await guideCachePage.goto(WP_URL + '/guia-traslados-riviera-maya.html');

    assert(homeFx1.cards['tqo-tulum-centro'].usdText === '~$52 USD' && decodeWaText(homeFx1.cards['tqo-tulum-centro'].waHref).includes('$900.00 pesos ($52.00 USD)'), '2A: portada y WhatsApp coinciden en $52 USD');
    assert(homeFx1.fxNoteText.includes('$17.50 MXN/USD') && homeFx1.fxNoteText.includes(mFx1Json.fx.fetched_at_iso), '2A: pie de tarjetas muestra tasa y fecha del TC');
    assert(quoteFx1.outcome === 'quoted' && quoteFx1.display === '$900 MXN' && quoteFx1.priceUsd === '52' && quoteFx1.fxNote.includes('$17.50 MXN/USD'), '2A: cotizador muestra $900 MXN, ≈ $52 USD y fecha del TC');

    report.fxCases.fx1_17_50 = {
      mxnVersion: mFx1Json.version,
      spot: 19.00,
      effectiveRate: mFx1Json.fx.effective_rate,
      fxDateIso: mFx1Json.fx.fetched_at_iso,
      etagMatrix: mFx1.headers.etag,
      etagGuide: gFx1.headers.etag,
      etagLlms: lFx1.headers.etag,
      tqoCentro: { mxn: '$900 MXN', quoterUsd: `$${quoteFx1.priceUsd} USD`, cardUsd: homeFx1.cards['tqo-tulum-centro'].usdText, waLine: decodeWaText(homeFx1.cards['tqo-tulum-centro'].waHref).split('\n')[2], guideUsd: gFx1Parsed.rows['tqo-tulum-centro'].usd, llmsLine: lFx1.body.match(/^- TQO → Tulum Centro:.*$/m)?.[0] },
      tqoZonaHotelera: { mxn: '$890 – $935 MXN', cardUsd: homeFx1.cards['tqo-zona-hotelera'].usdText, guideUsd: gFx1Parsed.rows['tqo-zona-hotelera'].usd, llmsLine: lFx1.body.match(/^- TQO → Zona Hotelera.*$/m)?.[0] },
    };

    console.log('\n=== 2B) FX #2 DISTINTO DE 17.50: spot=21.50 -> efectivo $20.00 MXN/USD (MISMA revisión MXN v1) ===');
    await sleep(1100); // asegurar timestamp distinto para fecha del TC
    setFxMock('ok', 21.50); // effective = 20.00 MXN/USD
    const refFx2 = await adminApi(adminPage, 'POST', '/admin/fx/refresh');
    assert(refFx2.ok && refFx2.data.fx.effective_rate === 20 && refFx2.data.fx.fetched_at_iso !== mFx1Json.fx.fetched_at_iso, '2B: FX refrescado a $20.00 MXN/USD con nueva fecha');

    // Pedir con ETag anterior de FX #1 -> DEBE devolver 200 (NO 304) aunque revisión MXN siga siendo v1
    const mFx2 = await fetchRaw('/wp-json/onroute-rates/v1/public/matrix', { 'If-None-Match': mFx1.headers.etag });
    const gFx2 = await fetchRaw('/guia-traslados-riviera-maya.html', { 'If-None-Match': gFx1.headers.etag });
    const lFx2 = await fetchRaw('/llms.txt', { 'If-None-Match': lFx1.headers.etag });
    assert(mFx2.status === 200 && gFx2.status === 200 && lFx2.status === 200, '2B: al cambiar solo el FX (v1 intacta), If-None-Match antiguo devuelve 200 en matriz, guía y llms.txt');
    assert(mFx2.headers.etag !== mFx1.headers.etag && gFx2.headers.etag !== gFx1.headers.etag && lFx2.headers.etag !== lFx1.headers.etag, '2B: ETags rotaron al cambiar FX sin cambiar revisión MXN');

    const mFx2Json = JSON.parse(mFx2.body);
    const gFx2Parsed = parseGuideHtml(gFx2.body);
    const fx2DateIso = mFx2Json.fx.fetched_at_iso;

    assert(mFx2Json.version === 1 && mFx2Json.fx.effective_rate === 20, '2B: matriz sigue en v1 pero ahora con FX $20.00');
    assert(gFx2Parsed.version === '1' && gFx2Parsed.fxRate === '20.00' && gFx2Parsed.fxDate === fx2DateIso, '2B: guía sin JS sigue en v1 con FX $20.00 y nueva fecha');
    assert(gFx2Parsed.rows['tqo-tulum-centro'].mxn === '$900 MXN' && gFx2Parsed.rows['tqo-tulum-centro'].usd === '$45 USD', '2B: guía sin JS TQO→Centro actualizado a $45 USD');
    assert(gFx2Parsed.rows['tqo-zona-hotelera'].usd === '$45 – $47 USD' && gFx2Parsed.rows['cun-tulum-centro'].usd === '$125 USD' && gFx2Parsed.rows['cun-zona-hotelera'].usd === '$129 – $144 USD', '2B: guía sin JS rangos actualizados a $20.00');
    assert(gFx2Parsed.enItems['tqo-tulum-centro'].text.includes('~$45 USD') && gFx2Parsed.faqPage.mainEntity[0].acceptedAnswer.text.includes('$45 USD') && gFx2Parsed.faqPage.mainEntity[4].acceptedAnswer.text.includes('~$45–$47 USD'), '2B: resumen EN y JSON-LD FAQ actualizados a $20.00');
    assert(lFx2.body.includes('$20.00 MXN/USD') && lFx2.body.includes(fx2DateIso) && lFx2.body.includes('- TQO → Tulum Centro: $900 MXN (~$45 USD)') && lFx2.body.includes('- TQO → Zona Hotelera de Tulum (Zonas 1 a 5): $890 – $935 MXN (~$45–$47 USD)'), '2B: llms.txt sin JS actualizado a $20.00 con nueva fecha');

    // ETag nuevo devuelve 304
    const gFx2_304 = await fetchRaw('/guia-traslados-riviera-maya.html', { 'If-None-Match': gFx2.headers.etag });
    const lFx2_304 = await fetchRaw('/llms.txt', { 'If-None-Match': lFx2.headers.etag });
    assert(gFx2_304.status === 304 && lFx2_304.status === 304, '2B: nuevo ETag de FX #2 devuelve 304 al revalidar');

    // Recarga con caché normal en portada y guía
    await normalCachePage.reload(false);
    const homeFx2 = await readHomepageCards(normalCachePage);
    const quoteFx2 = await quoteOnHomepage(normalCachePage, 'Aeropuerto de Tulum', 'Centro Tulum');
    await guideCachePage.reload(false);
    const guideFx2Resp = guideCachePage.responses.find((r) => r.path === '/guia-traslados-riviera-maya.html');

    assert(homeFx2.cards['tqo-tulum-centro'].usdText === '~$45 USD' && decodeWaText(homeFx2.cards['tqo-tulum-centro'].waHref).includes('$900.00 pesos ($45.00 USD)'), '2B: portada y WhatsApp actualizados a $45 USD con caché normal');
    assert(homeFx2.cards['tqo-zona-hotelera'].usdText === '~$45 – $47 USD' && decodeWaText(homeFx2.cards['tqo-zona-hotelera'].waHref).includes('$890.00 – $935.00 pesos ($45.00 – $47.00 USD)'), '2B: tarjeta rango y WhatsApp actualizados a $45 – $47 USD');
    assert(quoteFx2.priceUsd === '45' && quoteFx2.fxDate === fx2DateIso, '2B: cotizador actualizado a $45 USD con fecha de FX #2');
    assert(guideFx2Resp?.status === 200 && guideFx2Resp?.fxRate === '20.00', '2B: guía en navegador con caché normal recibió 200 con X-OnRoute-FX-Rate: 20.00');

    report.fxCases.fx2_20_00 = {
      mxnVersion: mFx2Json.version,
      spot: 21.50,
      effectiveRate: mFx2Json.fx.effective_rate,
      fxDateIso: fx2DateIso,
      etagRotated: true,
      etagMatrix: mFx2.headers.etag,
      etagGuide: gFx2.headers.etag,
      etagLlms: lFx2.headers.etag,
      tqoCentro: { mxn: '$900 MXN', quoterUsd: `$${quoteFx2.priceUsd} USD`, cardUsd: homeFx2.cards['tqo-tulum-centro'].usdText, waLine: decodeWaText(homeFx2.cards['tqo-tulum-centro'].waHref).split('\n')[2], guideUsd: gFx2Parsed.rows['tqo-tulum-centro'].usd, llmsLine: lFx2.body.match(/^- TQO → Tulum Centro:.*$/m)?.[0] },
      tqoZonaHotelera: { mxn: '$890 – $935 MXN', cardUsd: homeFx2.cards['tqo-zona-hotelera'].usdText, guideUsd: gFx2Parsed.rows['tqo-zona-hotelera'].usd, llmsLine: lFx2.body.match(/^- TQO → Zona Hotelera.*$/m)?.[0] },
      cunCentro: { mxn: '$2,500 MXN', cardUsd: homeFx2.cards['cun-tulum-centro'].usdText, guideUsd: gFx2Parsed.rows['cun-tulum-centro'].usd, llmsLine: lFx2.body.match(/^- CUN → Tulum Centro:.*$/m)?.[0] },
      cunZonaHotelera: { mxn: '$2,575 – $2,865 MXN', cardUsd: homeFx2.cards['cun-zona-hotelera'].usdText, guideUsd: gFx2Parsed.rows['cun-zona-hotelera'].usd, llmsLine: lFx2.body.match(/^- CUN → Zona Hotelera.*$/m)?.[0] },
    };

    console.log('\n=== 2C) CAÍDA DEL PROVEEDOR CON ÚLTIMO TC VÁLIDO ($20.00 + fecha original) ===');
    setFxMock('down', null);
    const refStale = await adminApi(adminPage, 'POST', '/admin/fx/refresh');
    assert(refStale.ok && refStale.data.fx.status === 'stale_fallback' && refStale.data.fx.available === true && refStale.data.fx.effective_rate === 20 && refStale.data.fx.fetched_at_iso === fx2DateIso, '2C: ante caída, conserva último TC válido ($20.00) con su fecha original');

    const gStale = await fetchRaw('/guia-traslados-riviera-maya.html');
    const gStaleParsed = parseGuideHtml(gStale.body);
    const lStale = await fetchRaw('/llms.txt');
    await noCachePage.goto(WP_URL + '/');
    const homeStale = await readHomepageCards(noCachePage);
    const quoteStale = await quoteOnHomepage(noCachePage, 'Aeropuerto de Tulum', 'Centro Tulum');

    assert(gStaleParsed.fxStatus === 'stale_fallback' && gStaleParsed.fxRate === '20.00' && gStaleParsed.fxDate === fx2DateIso && gStaleParsed.rows['tqo-tulum-centro'].usd === '$45 USD', '2C: guía sin JS conserva $45 USD con fecha original y estado stale_fallback');
    assert(lStale.body.includes('$20.00 MXN/USD') && lStale.body.includes(fx2DateIso) && lStale.body.includes('último tipo de cambio válido'), '2C: llms.txt sin JS conserva $20.00 y fecha original');
    assert(homeStale.cards['tqo-tulum-centro'].usdText === '~$45 USD' && homeStale.fxNoteText.includes(fx2DateIso) && quoteStale.priceUsd === '45', '2C: portada, WhatsApp y cotizador conservan $45 USD con fecha original');

    report.fxCases.provider_down_with_last_valid = {
      status: refStale.data.fx.status,
      effectiveRate: refStale.data.fx.effective_rate,
      preservedDateIso: refStale.data.fx.fetched_at_iso,
      quoterUsd: `$${quoteStale.priceUsd} USD`,
      cardUsd: homeStale.cards['tqo-tulum-centro'].usdText,
      guideUsd: gStaleParsed.rows['tqo-tulum-centro'].usd,
      llmsLine: lStale.body.match(/^- TQO → Tulum Centro:.*$/m)?.[0],
    };

    console.log('\n=== 2D) CAÍDA DEL PROVEEDOR SIN TC VÁLIDO PREVIO (SOLO MXN EN TODAS LAS SUPERFICIES) ===');
    clearFxStoredState();
    const refUnavail = await adminApi(adminPage, 'POST', '/admin/fx/refresh');
    assert(refUnavail.ok && refUnavail.data.fx.status === 'unavailable' && refUnavail.data.fx.available === false && refUnavail.data.fx.effective_rate === null, '2D: sin TC previo y proveedor caído -> available=false');

    const gMxnOnly = await fetchRaw('/guia-traslados-riviera-maya.html', { 'If-None-Match': gStale.headers.etag });
    const lMxnOnly = await fetchRaw('/llms.txt', { 'If-None-Match': lStale.headers.etag });
    assert(gMxnOnly.status === 200 && lMxnOnly.status === 200 && gMxnOnly.headers['x-onroute-fx-rate'] === 'unavailable' && lMxnOnly.headers['x-onroute-fx-rate'] === 'unavailable', '2D: guía y llms.txt rotan ETag y responden 200 con X-OnRoute-FX-Rate: unavailable');

    const gMxnParsed = parseGuideHtml(gMxnOnly.body);
    assert(!gMxnParsed.fxAvailable && !gMxnParsed.rows['tqo-tulum-centro'].hasUsdCell && gMxnParsed.rows['tqo-tulum-centro'].mxn === '$900 MXN', '2D: guía sin JS omite columna USD y muestra únicamente MXN');
    assert(!gMxnParsed.enItems['tqo-tulum-centro'].text.includes('USD') && !gMxnParsed.faqPage.mainEntity[0].acceptedAnswer.text.includes('USD') && !gMxnParsed.faqPage.mainEntity[4].acceptedAnswer.text.includes('USD'), '2D: resumen EN y JSON-LD FAQ muestran solo MXN (cero montos USD)');
    assert(!lMxnOnly.body.includes('~$') && lMxnOnly.body.includes('- TQO → Tulum Centro: $900 MXN · ~55 min') && lMxnOnly.body.includes('- TQO → Zona Hotelera de Tulum (Zonas 1 a 5): $890 – $935 MXN · ~1h 15m'), '2D: llms.txt sin JS muestra únicamente MXN');

    await normalCachePage.reload(false);
    const homeMxnOnly = await readHomepageCards(normalCachePage);
    const quoteMxnOnly = await quoteOnHomepage(normalCachePage, 'Aeropuerto de Tulum', 'Centro Tulum');

    assert(homeMxnOnly.cards['tqo-tulum-centro'].mxnText === '$900 MXN' && homeMxnOnly.cards['tqo-tulum-centro'].usdText === '' && !decodeWaText(homeMxnOnly.cards['tqo-tulum-centro'].waHref).includes('USD'), '2D: portada y WhatsApp muestran únicamente MXN sin USD');
    assert(quoteMxnOnly.display === '$900 MXN' && quoteMxnOnly.priceUsd === '' && !quoteMxnOnly.subDisplay.includes('USD') && !decodeWaText(quoteMxnOnly.waUrl).includes('USD'), '2D: cotizador y WhatsApp muestran únicamente MXN sin USD');

    fs.writeFileSync(path.join(EVIDENCE_DIR, 'llms-mxn-only.txt'), lMxnOnly.body, 'utf8');
    report.fxCases.provider_down_no_prior_fx = {
      status: refUnavail.data.fx.status,
      available: false,
      etagGuide: gMxnOnly.headers.etag,
      etagLlms: lMxnOnly.headers.etag,
      quoterDisplay: quoteMxnOnly.display,
      quoterSub: quoteMxnOnly.subDisplay,
      cardMxn: homeMxnOnly.cards['tqo-tulum-centro'].mxnText,
      cardUsd: homeMxnOnly.cards['tqo-tulum-centro'].usdText,
      waLine: decodeWaText(homeMxnOnly.cards['tqo-tulum-centro'].waHref).split('\n')[2],
      guideHasUsdCol: gMxnParsed.rows['tqo-tulum-centro'].hasUsdCell,
      llmsLine: lMxnOnly.body.match(/^- TQO → Tulum Centro:.*$/m)?.[0],
    };

    // ════════════════════════════════════════════════════════════════════════
    // BLOQUE 3: REPETIR PUBLICACIÓN (v2 + 2o deploy cPanel), BLOQUEADA (v3) Y REVERSIÓN (v4)
    //           CON FX ACTIVO A $20.00 MXN/USD (spot=21.50)
    // ════════════════════════════════════════════════════════════════════════
    console.log('\n=== 3A) RESTAURAR FX $20.00 + BORRADOR PRIVADO + PUBLICACIÓN v2 + SEGUNDO DEPLOY CPANEL ===');
    setFxMock('ok', 21.50);
    const refBack = await adminApi(adminPage, 'POST', '/admin/fx/refresh');
    assert(refBack.ok && refBack.data.fx.effective_rate === 20, '3A: FX restaurado a $20.00 MXN/USD');

    // Borrador privado TQO -> Centro Tulum = 1050
    const draftRes = await adminApi(adminPage, 'PUT', `/admin/rates/${idTQO}/${idCentro}`, { amount: '1050' });
    assert(draftRes.ok && draftRes.data.saved.draft_mxn === 1050, '3A: borrador individual TQO→Centro = $1,050 guardado');
    const mDraft = JSON.parse((await fetchRaw('/wp-json/onroute-rates/v1/public/matrix')).body);
    const gDraft = parseGuideHtml((await fetchRaw('/guia-traslados-riviera-maya.html')).body);
    const lDraft = (await fetchRaw('/llms.txt')).body;
    assert(mDraft.version === 1 && mDraft.matrix['Aeropuerto de Tulum']['Centro Tulum'] === 900 && gDraft.rows['tqo-tulum-centro'].mxn === '$900 MXN' && lDraft.includes('- TQO → Tulum Centro: $900 MXN (~$45 USD)'), '3A: borrador permanece privado en todas las superficies');

    // Grupo +$100 en Zona Hotelera 1..5 y publicar v2
    const grpRes = await adminApi(adminPage, 'POST', '/admin/groups', {
      name: 'Ajuste Temporada Zona Hotelera',
      action: 'increase',
      unit: 'amount',
      value_raw: '100',
      zone_ids: idZH,
    });
    assert(grpRes.status === 201, '3A: grupo +$100 en Zona Hotelera 1..5 creado');

    const prevV2 = (await adminApi(adminPage, 'GET', '/admin/publish-preview')).data;
    const pubV2 = await adminApi(adminPage, 'POST', '/admin/publish', {
      note: 'Prueba v2 con FX $20.00: TQO->Centro $1,050 + Grupo ZH +$100',
      preview_token: prevV2.preview_token,
      expected_active_revision_id: prevV2.active_revision_id,
    });
    assert(pubV2.status === 201 && pubV2.data.published.version_number === 2, '3A: publicada revisión v2');

    // SEGUNDO DESPLIEGUE EXITOSO DE cPanel: no debe restaurar precios estáticos
    const deploySecond = runCpanelDeploySequence();
    assert(deploySecond.ok, '3A: segundo despliegue exitoso de .cpanel.yml');
    assert(!fs.existsSync(path.join(WP_ROOT, 'guia-traslados-riviera-maya.html')) && !fs.existsSync(path.join(WP_ROOT, 'llms.txt')), '3A: segundo despliegue NO restauró copias estáticas en public_html');
    assert(fs.existsSync(path.join(BACKUP_DIR, 'guia-traslados-riviera-maya.html')) && fs.existsSync(path.join(BACKUP_DIR, 'llms.txt')), '3A: respaldos fuera de public_html siguen intactos');

    const mV2 = await fetchRaw('/wp-json/onroute-rates/v1/public/matrix');
    const mV2Json = JSON.parse(mV2.body);
    const gV2 = await fetchRaw('/guia-traslados-riviera-maya.html');
    const gV2Parsed = parseGuideHtml(gV2.body);
    const lV2 = await fetchRaw('/llms.txt');

    assert(mV2Json.version === 2 && mV2Json.matrix['Aeropuerto de Tulum']['Centro Tulum'] === 1050, '3A: matriz v2 = 1050');
    assert(gV2Parsed.version === '2' && gV2Parsed.rows['tqo-tulum-centro'].mxn === '$1,050 MXN' && gV2Parsed.rows['tqo-tulum-centro'].usd === '$53 USD', '3A: guía v2 (sin JS) TQO→Centro = $1,050 MXN / $53 USD');
    assert(gV2Parsed.rows['tqo-zona-hotelera'].mxn === '$990 – $1,035 MXN' && gV2Parsed.rows['tqo-zona-hotelera'].usd === '$50 – $52 USD', '3A: guía v2 (sin JS) TQO→ZH = $990 – $1,035 MXN / $50 – $52 USD');
    assert(gV2Parsed.rows['cun-zona-hotelera'].mxn === '$2,675 – $2,965 MXN' && gV2Parsed.rows['cun-zona-hotelera'].usd === '$134 – $149 USD', '3A: guía v2 (sin JS) CUN→ZH = $2,675 – $2,965 MXN / $134 – $149 USD');
    assert(lV2.body.includes('Revisión publicada:** v2') && lV2.body.includes('- TQO → Tulum Centro: $1,050 MXN (~$53 USD)') && lV2.body.includes('- TQO → Zona Hotelera de Tulum (Zonas 1 a 5): $990 – $1,035 MXN (~$50–$52 USD)') && lV2.body.includes('- CUN → Zona Hotelera de Tulum (Zonas 1 a 5): $2,675 – $2,965 MXN (~$134–$149 USD)'), '3A: llms.txt v2 (sin JS) coincide exactamente en MXN y USD');

    await normalCachePage.reload(false);
    const homeV2 = await readHomepageCards(normalCachePage);
    const quoteV2 = await quoteOnHomepage(normalCachePage, 'Aeropuerto de Tulum', 'Centro Tulum');
    assert(homeV2.version === 2 && homeV2.cards['tqo-tulum-centro'].mxnText === '$1,050 MXN' && homeV2.cards['tqo-tulum-centro'].usdText === '~$53 USD' && decodeWaText(homeV2.cards['tqo-tulum-centro'].waHref).includes('$1,050.00 pesos ($53.00 USD)'), '3A: portada y WhatsApp v2 coinciden ($1,050 MXN / $53 USD)');
    assert(homeV2.cards['tqo-zona-hotelera'].mxnText === '$990 – $1,035 MXN' && homeV2.cards['tqo-zona-hotelera'].usdText === '~$50 – $52 USD' && quoteV2.display === '$1,050 MXN' && quoteV2.priceUsd === '53', '3A: tarjeta rango y cotizador v2 coinciden');

    fs.writeFileSync(path.join(EVIDENCE_DIR, 'guide-v2-fx20.html'), gV2.body, 'utf8');
    fs.writeFileSync(path.join(EVIDENCE_DIR, 'llms-v2-fx20.txt'), lV2.body, 'utf8');

    console.log('\n=== 3B) RUTA BLOQUEADA Y GRUPO PARCIAL (v3) + REVERSIÓN A v1 (v4) ===');
    await adminApi(adminPage, 'PUT', `/admin/rates/${idCUN}/${idCentro}`, { amount: '1200' });
    await adminApi(adminPage, 'PUT', `/admin/rates/${idCUN}/${idZH[0]}`, { amount: '1100' });
    const prevV3 = (await adminApi(adminPage, 'GET', '/admin/publish-preview')).data;
    const pubV3 = await adminApi(adminPage, 'POST', '/admin/publish', {
      note: 'Prueba v3: ruta bloqueada y grupo parcial con FX $20.00',
      preview_token: prevV3.preview_token,
      expected_active_revision_id: prevV3.active_revision_id,
    });
    assert(pubV3.status === 201 && pubV3.data.published.version_number === 3, '3B: publicada revisión v3');

    const gV3Parsed = parseGuideHtml((await fetchRaw('/guia-traslados-riviera-maya.html')).body);
    const lV3 = (await fetchRaw('/llms.txt')).body;
    await normalCachePage.reload(false);
    const homeV3 = await readHomepageCards(normalCachePage);
    const quoteV3 = await quoteOnHomepage(normalCachePage, 'Aeropuerto Cancún', 'Centro Tulum');

    assert(gV3Parsed.rows['cun-tulum-centro'].mxn === 'Cotización asistida' && gV3Parsed.rows['cun-zona-hotelera'].mxn.includes('$2,760 – $2,965 MXN') && gV3Parsed.rows['cun-zona-hotelera'].usd.includes('$138 – $149 USD'), '3B: guía v3 refleja bloqueada y parcial 4/5 ($138 – $149 USD)');
    assert(lV3.includes('- CUN → Tulum Centro: Cotización asistida') && lV3.includes('$2,760 – $2,965 MXN (~$138–$149 USD) · Aplica a zonas disponibles (4 de 5'), '3B: llms.txt v3 refleja bloqueada y parcial 4/5');
    assert(homeV3.cards['cun-tulum-centro'].mxnText === 'Cotización asistida' && homeV3.cards['cun-zona-hotelera'].usdText === '~$138 – $149 USD' && quoteV3.outcome === 'blocked_or_assisted', '3B: portada y cotizador v3 reflejan bloqueada y parcial');

    // Revertir a v1 -> crea v4 activa
    const revRes = await adminApi(adminPage, 'POST', `/admin/revisions/${baselineRevId}/revert`, {
      note: 'Reversión final a v1',
    });
    assert(revRes.ok && revRes.data.reverted.version_number === 4 && revRes.data.reverted.reverted_from_version === 1, '3B: reversión a v1 completada (activa v4)');

    const mV4 = await fetchRaw('/wp-json/onroute-rates/v1/public/matrix', { 'If-None-Match': mV2.headers.etag });
    const gV4 = await fetchRaw('/guia-traslados-riviera-maya.html', { 'If-None-Match': gV2.headers.etag });
    const lV4 = await fetchRaw('/llms.txt', { 'If-None-Match': lV2.headers.etag });
    const mV4Json = JSON.parse(mV4.body);
    const gV4Parsed = parseGuideHtml(gV4.body);

    await noCachePage.reload(true);
    const homeV4NoCache = await readHomepageCards(noCachePage);
    await normalCachePage.reload(false);
    const homeV4Normal = await readHomepageCards(normalCachePage);
    const quoteV4Tqo = await quoteOnHomepage(normalCachePage, 'Aeropuerto de Tulum', 'Centro Tulum');

    assert(mV4.status === 200 && gV4.status === 200 && lV4.status === 200 && mV4Json.version === 4, '3B: v4 activa y ETags rotados en las 3 rutas');
    assert(gV4Parsed.rows['tqo-tulum-centro'].mxn === '$900 MXN' && gV4Parsed.rows['tqo-tulum-centro'].usd === '$45 USD' && gV4Parsed.rows['tqo-zona-hotelera'].mxn === '$890 – $935 MXN' && gV4Parsed.rows['tqo-zona-hotelera'].usd === '$45 – $47 USD' && gV4Parsed.rows['cun-tulum-centro'].mxn === '$2,500 MXN' && gV4Parsed.rows['cun-tulum-centro'].usd === '$125 USD', '3B: guía v4 restauró importes originales MXN y USD a $20.00');
    assert(lV4.body.includes('Revisión publicada:** v4') && lV4.body.includes('- TQO → Tulum Centro: $900 MXN (~$45 USD)') && lV4.body.includes('- CUN → Zona Hotelera de Tulum (Zonas 1 a 5): $2,575 – $2,865 MXN (~$129–$144 USD)'), '3B: llms.txt v4 restauró importes originales');
    assert(homeV4NoCache.version === 4 && homeV4Normal.version === 4 && homeV4Normal.cards['tqo-tulum-centro'].mxnText === '$900 MXN' && homeV4Normal.cards['tqo-tulum-centro'].usdText === '~$45 USD' && quoteV4Tqo.display === '$900 MXN' && quoteV4Tqo.priceUsd === '45', '3B: portada (normal y sin caché) y cotizador restauraron v4 ($900 MXN / $45 USD)');

    fs.writeFileSync(path.join(EVIDENCE_DIR, 'llms-v4-fx20.txt'), lV4.body, 'utf8');

    report.deployCases.case_1d_second_deploy = {
      deployOk: deploySecond.ok,
      staticFilesRestored: false,
      activeVersionAfterSecondDeploy: mV2Json.version,
    };
    report.ratesCycle = {
      v2_published_fx20: {
        version: 2,
        publishedAt: mV2Json.published_at,
        fxRate: mV2Json.fx.effective_rate,
        fxDateIso: mV2Json.fx.fetched_at_iso,
        etagGuide: gV2.headers.etag,
        etagLlms: lV2.headers.etag,
        tqoCentro: { mxn: '$1,050 MXN', usd: '$53 USD', quoter: `${quoteV2.display} / $${quoteV2.priceUsd} USD`, home: `${homeV2.cards['tqo-tulum-centro'].mxnText} / ${homeV2.cards['tqo-tulum-centro'].usdText}`, guide: `${gV2Parsed.rows['tqo-tulum-centro'].mxn} / ${gV2Parsed.rows['tqo-tulum-centro'].usd}`, llms: lV2.body.match(/^- TQO → Tulum Centro:.*$/m)?.[0] },
        tqoZonaHotelera: { mxn: '$990 – $1,035 MXN', usd: '$50 – $52 USD', home: `${homeV2.cards['tqo-zona-hotelera'].mxnText} / ${homeV2.cards['tqo-zona-hotelera'].usdText}`, guide: `${gV2Parsed.rows['tqo-zona-hotelera'].mxn} / ${gV2Parsed.rows['tqo-zona-hotelera'].usd}`, llms: lV2.body.match(/^- TQO → Zona Hotelera.*$/m)?.[0] },
        cunZonaHotelera: { mxn: '$2,675 – $2,965 MXN', usd: '$134 – $149 USD', home: `${homeV2.cards['cun-zona-hotelera'].mxnText} / ${homeV2.cards['cun-zona-hotelera'].usdText}`, guide: `${gV2Parsed.rows['cun-zona-hotelera'].mxn} / ${gV2Parsed.rows['cun-zona-hotelera'].usd}`, llms: lV2.body.match(/^- CUN → Zona Hotelera.*$/m)?.[0] },
      },
      v3_blocked_partial_fx20: {
        version: 3,
        cunCentro: { home: homeV3.cards['cun-tulum-centro'].mxnText, guide: gV3Parsed.rows['cun-tulum-centro'].mxn, llms: lV3.match(/^- CUN → Tulum Centro:.*$/m)?.[0] },
        cunZonaHotelera: { home: `${homeV3.cards['cun-zona-hotelera'].mxnText} / ${homeV3.cards['cun-zona-hotelera'].usdText} (${homeV3.cards['cun-zona-hotelera'].partialNote})`, guide: `${gV3Parsed.rows['cun-zona-hotelera'].mxn} | ${gV3Parsed.rows['cun-zona-hotelera'].usd}`, llms: lV3.match(/^- CUN → Zona Hotelera.*$/m)?.[0] },
      },
      v4_reverted_fx20: {
        version: 4,
        revertedFromVersion: 1,
        publishedAt: mV4Json.published_at,
        fxRate: mV4Json.fx.effective_rate,
        etagGuide: gV4.headers.etag,
        etagLlms: lV4.headers.etag,
        tqoCentro: { mxn: '$900 MXN', usd: '$45 USD', quoter: `${quoteV4Tqo.display} / $${quoteV4Tqo.priceUsd} USD`, home: `${homeV4Normal.cards['tqo-tulum-centro'].mxnText} / ${homeV4Normal.cards['tqo-tulum-centro'].usdText}`, guide: `${gV4Parsed.rows['tqo-tulum-centro'].mxn} / ${gV4Parsed.rows['tqo-tulum-centro'].usd}`, llms: lV4.body.match(/^- TQO → Tulum Centro:.*$/m)?.[0] },
        tqoZonaHotelera: { mxn: '$890 – $935 MXN', usd: '$45 – $47 USD', home: `${homeV4Normal.cards['tqo-zona-hotelera'].mxnText} / ${homeV4Normal.cards['tqo-zona-hotelera'].usdText}`, guide: `${gV4Parsed.rows['tqo-zona-hotelera'].mxn} / ${gV4Parsed.rows['tqo-zona-hotelera'].usd}`, llms: lV4.body.match(/^- TQO → Zona Hotelera.*$/m)?.[0] },
      },
    };

    fs.writeFileSync(path.join(EVIDENCE_DIR, 'acceptance-report.json'), JSON.stringify(report, null, 2), 'utf8');
    console.log('\n=== REPORTE COMPLETO GUARDADO EN', path.join(EVIDENCE_DIR, 'acceptance-report.json'), '===');
    console.log('=== TODOS LOS ESCENARIOS DE DESPLIEGUE SEGURO, FX UNIFICADO Y PUBLICACIÓN/REVERSIÓN PASARON ===');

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
