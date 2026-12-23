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
const FX_MOCK_LOG = process.env.FX_MOCK_LOG || path.join(STAGE_DIR, 'fx-mock-requests.jsonl');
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
    const loaded = new Promise((resolve) => {
      const handler = (method) => {
        if (method === 'Page.loadEventFired') resolve();
      };
      this.conn.onSessionEvent(this.sessionId, handler);
    });
    await this.send('Page.navigate', { url });
    await Promise.race([loaded, sleep(10000)]);
    await this.waitFor(`document.readyState === 'complete' || document.readyState === 'interactive'`);
    await sleep(150);
  }
  async reload(ignoreCache = false) {
    this.responses = [];
    try { await this.eval('window.__ONROUTE_PRE_RELOAD = true'); } catch (_) {}
    await this.send('Page.reload', { ignoreCache: Boolean(ignoreCache) });
    await this.waitFor(`window.__ONROUTE_PRE_RELOAD !== true && (document.readyState === 'complete' || document.readyState === 'interactive')`);
    await sleep(150);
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

function setFxMock(mode, spot = null, primaryDelayMs = 0, backupDelayMs = 0) {
  fs.writeFileSync(
    FX_MOCK_STATE,
    JSON.stringify({ mode, spot, primary_delay_ms: primaryDelayMs, backup_delay_ms: backupDelayMs }),
    'utf8'
  );
}

function clearFxMockLog() {
  fs.writeFileSync(FX_MOCK_LOG, '', 'utf8');
}

function readFxMockLog() {
  if (!fs.existsSync(FX_MOCK_LOG)) return [];
  const raw = fs.readFileSync(FX_MOCK_LOG, 'utf8').trim();
  if (!raw) return [];
  return raw.split('\n').filter(Boolean).map((line) => JSON.parse(line));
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
    delete_option(OnRoute_TR_FX::OPTION_LOCK);
    delete_transient('doing_cron');
    wp_clear_scheduled_hook(OnRoute_TR_FX::CRON_HOOK);
  `);
}

function expireFxStateKeepOriginalDate(originalMysqlUtc) {
  wpPhp(`
    $_SERVER['HTTP_HOST'] = '127.0.0.1';
    $_SERVER['REQUEST_URI'] = '/';
    require '${WP_ROOT}/wp-load.php';
    $st = get_option(OnRoute_TR_FX::OPTION_STATE, []);
    if (!is_array($st)) { fwrite(STDERR, "No FX state to expire\\n"); exit(1); }
    $st['fetched_at'] = '${originalMysqlUtc}';
    $st['last_attempt_at'] = null;
    $norm = OnRoute_TR_FX::normalize_state($st);
    update_option(OnRoute_TR_FX::OPTION_STATE, $norm, false);
    delete_option(OnRoute_TR_FX::OPTION_LOCK);
    delete_transient('doing_cron');
    wp_clear_scheduled_hook(OnRoute_TR_FX::CRON_HOOK);
    OnRoute_TR_Publisher::resync_active_revision_caches($norm);
  `);
}

function backdateFxLastAttemptAndClearLocks() {
  wpPhp(`
    $_SERVER['HTTP_HOST'] = '127.0.0.1';
    $_SERVER['REQUEST_URI'] = '/';
    require '${WP_ROOT}/wp-load.php';
    $st = get_option(OnRoute_TR_FX::OPTION_STATE, null);
    if (is_array($st)) {
      $st['last_attempt_at'] = gmdate('Y-m-d H:i:s', time() - 600);
      update_option(OnRoute_TR_FX::OPTION_STATE, $st, false);
    }
    delete_option(OnRoute_TR_FX::OPTION_LOCK);
    delete_transient('doing_cron');
    wp_clear_scheduled_hook(OnRoute_TR_FX::CRON_HOOK);
  `);
}

function getFxBgState() {
  return JSON.parse(wpPhp(`
    $_SERVER['HTTP_HOST'] = '127.0.0.1';
    $_SERVER['REQUEST_URI'] = '/';
    require '${WP_ROOT}/wp-load.php';
    echo json_encode([
      'lock' => get_option(OnRoute_TR_FX::OPTION_LOCK, null) ?: null,
      'doing_cron' => get_transient('doing_cron') ?: null,
      'next_cron' => wp_next_scheduled(OnRoute_TR_FX::CRON_HOOK) ?: null,
      'stored' => get_option(OnRoute_TR_FX::OPTION_STATE, null),
    ]);
  `));
}

function snapshotSurfaceFiles() {
  return {
    publicHtmlGuideExists: fs.existsSync(path.join(WP_ROOT, 'guia-traslados-riviera-maya.html')),
    publicHtmlLlmsExists: fs.existsSync(path.join(WP_ROOT, 'llms.txt')),
    backupDirFiles: fs.existsSync(BACKUP_DIR) ? fs.readdirSync(BACKUP_DIR).sort() : [],
  };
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
  const t0 = performance.now();
  const res = await fetch(WP_URL + urlPath, { headers, cache: 'no-store' });
  const body = await res.text();
  const elapsedMs = Math.round(performance.now() - t0);
  return {
    status: res.status,
    headers: Object.fromEntries(res.headers.entries()),
    body,
    elapsedMs,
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
  const t0 = performance.now();
  const result = await page.eval(`(async () => {
    window.__CAPTURED_WA_URLS = [];
    window.__AC_INSTANCES[0].__selectPlace(${JSON.stringify(originName)});
    window.__AC_INSTANCES[1].__selectPlace(${JSON.stringify(destName)});
    await new Promise((r) => setTimeout(r, 80));
    const clickStart = performance.now();
    document.querySelector('[data-quoter-submit]').click();
    for (let i = 0; i < 160; i++) {
      const okEl = document.querySelector('[data-quote-result="true"]');
      const errEl = document.querySelector('[data-assisted-quote="true"]') ||
        Array.from(document.querySelectorAll('div')).find((d) => d.textContent && d.textContent.includes('Operamos con base en Tulum. Los traslados con origen fuera'));
      if (okEl) {
        const bookBtn = okEl.querySelector('[data-quoter-book-btn="true"]');
        return {
          outcome: 'quoted',
          submitToResultMs: Math.round(performance.now() - clickStart),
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
          submitToResultMs: Math.round(performance.now() - clickStart),
          message: errEl.innerText.replace(/\\s+/g, ' ').trim(),
        };
      }
      await new Promise((r) => setTimeout(r, 50));
    }
    return { outcome: 'timeout', submitToResultMs: Math.round(performance.now() - clickStart) };
  })()`);
  return { ...result, totalElapsedMs: Math.round(performance.now() - t0) };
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

  // Verificar que el navegador conserva el timeout de 8 segundos (no se enmascara ampliando el timeout)
  const publishedRatesSrc = fs.readFileSync(path.join(REPO_ROOT, 'shared/published-rates.v3.js'), 'utf8');
  assert(publishedRatesSrc.includes('var TIMEOUT_MS = 8000;'), 'Precheck: shared/published-rates.v3.js mantiene TIMEOUT_MS = 8000');

  // ════════════════════════════════════════════════════════════════════════
  // BLOQUE 1: PROTECCIÓN DEL DESPLIEGUE DE GUÍA Y llms.txt
  // ════════════════════════════════════════════════════════════════════════
  console.log('=== 1A) DESPLIEGUE CON ARCHIVO DEL PLUGIN PRESENTE PERO PLUGIN INACTIVO ===');
  const pluginSurfaceFile = path.join(WP_ROOT, 'wp-content/plugins/onroute-transfer-rates/includes/class-public-surfaces.php');
  assert(fs.existsSync(pluginSurfaceFile), '1A: class-public-surfaces.php existe en disco aunque el plugin esté inactivo');
  const prevIndexHtml = fs.readFileSync(path.join(WP_ROOT, 'index.html'), 'utf8');
  const prevGuideStatic = fs.readFileSync(path.join(WP_ROOT, 'guia-traslados-riviera-maya.html'), 'utf8');
  const prevLlmsStatic = fs.readFileSync(path.join(WP_ROOT, 'llms.txt'), 'utf8');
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
    files: snapshotSurfaceFiles(),
    stderrSnippet: deployInactive.stderr.split('\n')[0] || '',
  };

  console.log('\n=== 1B) PRIMER DESPLIEGUE CON COPIAS ESTÁTICAS + FALLO DE UNA URL (/llms.txt) ===');
  setFxMock('ok', 19.00, 0, 0); // effective = 17.50 MXN/USD
  const impInfo = JSON.parse(activatePluginAndImportV1());
  assert(impInfo.version_number === 1 && impInfo.quotable_count === 4467, '1B: plugin activado y v1 importada (4,467 cotizables)');

  // Esperar a que el refresco FX en segundo plano inicial complete $17.50 antes del cambio
  let initFxReady = false;
  for (let i = 0; i < 40; i++) {
    const mInit = JSON.parse((await fetchRaw('/wp-json/onroute-rates/v1/public/matrix')).body);
    if (mInit.fx && mInit.fx.available && mInit.fx.effective_rate === 17.5) {
      initFxReady = true;
      break;
    }
    await sleep(150);
  }
  assert(initFxReady, '1B: FX inicial ($17.50 MXN/USD) se pobló en segundo plano vía WP-Cron sin bloquear');

  // Inyectar fallo únicamente en la URL real /llms.txt tras retirar estáticos
  fs.writeFileSync(FAULT_FLAG, '1', 'utf8');
  const deploySingleUrlFail = runCpanelDeploySequence();
  fs.unlinkSync(FAULT_FLAG);

  assert(!deploySingleUrlFail.ok && deploySingleUrlFail.failedCmd.includes('deploy-switch-public-surfaces.sh'), '1B: despliegue abortó al fallar /llms.txt en verificación posterior');
  assert(fs.readFileSync(path.join(WP_ROOT, 'index.html'), 'utf8') === prevIndexHtml, '1B: index.html quedó intacto al fallar el primer despliegue');
  assert(fs.existsSync(path.join(WP_ROOT, 'guia-traslados-riviera-maya.html')) && fs.existsSync(path.join(WP_ROOT, 'llms.txt')), '1B: AMBAS copias estáticas fueron restauradas en public_html');
  assert(fs.readFileSync(path.join(WP_ROOT, 'guia-traslados-riviera-maya.html'), 'utf8') === prevGuideStatic && fs.readFileSync(path.join(WP_ROOT, 'llms.txt'), 'utf8') === prevLlmsStatic, '1B: contenido restaurado coincide byte a byte con las copias previas a ese intento');
  assert(fs.existsSync(path.join(BACKUP_DIR, 'guia-traslados-riviera-maya.html')) && fs.existsSync(path.join(BACKUP_DIR, 'llms.txt')), '1B: respaldos históricos conservados fuera de public_html');
  const g1b = await fetchRaw('/guia-traslados-riviera-maya.html');
  const l1b = await fetchRaw('/llms.txt');
  assert(g1b.status === 200 && l1b.status === 200, '1B: tras el rollback del primer intento, ambas URLs siguen operativas con HTTP 200');

  report.deployCases.case_1b_first_deploy_single_url_failure = {
    deployOk: deploySingleUrlFail.ok,
    bothStaticRestoredByteForByte: true,
    indexHtmlUntouched: true,
    backupDirOutsidePublicHtml: !BACKUP_DIR.startsWith(WP_ROOT),
    filesAfterRollback: snapshotSurfaceFiles(),
    guideStatusAfterRollback: g1b.status,
    llmsStatusAfterRollback: l1b.status,
    deployStderrTail: deploySingleUrlFail.stderr.split('\n').slice(-4),
  };

  console.log('\n=== 1C) PRIMER DESPLIEGUE EXITOSO (.cpanel.yml COMPLETO) ===');
  const deploySuccess = runCpanelDeploySequence();
  assert(deploySuccess.ok, '1C: primer despliegue completo .cpanel.yml exitoso');
  assert(!fs.existsSync(path.join(WP_ROOT, 'guia-traslados-riviera-maya.html')) && !fs.existsSync(path.join(WP_ROOT, 'llms.txt')), '1C: copias estáticas retiradas de public_html');
  assert(fs.existsSync(path.join(BACKUP_DIR, 'guia-traslados-riviera-maya.html')) && fs.existsSync(path.join(BACKUP_DIR, 'llms.txt')), '1C: respaldos históricos preservados fuera de public_html');
  const newIndexHtml = fs.readFileSync(path.join(WP_ROOT, 'index.html'), 'utf8');
  assert(newIndexHtml.includes('/shared/fx.v3.js') && newIndexHtml.includes('/shared/published-rates.v3.js') && newIndexHtml.includes('/shared/quoter.v3.jsx') && newIndexHtml.includes('/variations/v3-dense.v3.jsx'), '1C: nuevo index.html publicado con recursos v3');

  report.deployCases.case_1c_first_deploy_success = {
    deployOk: true,
    backupDir: BACKUP_DIR,
    filesAfterSwitch: snapshotSurfaceFiles(),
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
    // BLOQUE 2: FX NO BLOQUEANTE (> 8s ACUMULADOS) + RECUPERACIÓN EN SEGUNDO PLANO
    // ════════════════════════════════════════════════════════════════════════
    console.log('\n=== 2A) BASELINE FX #1: spot=19.00 -> efectivo $17.50 MXN/USD (revisión v1) ===');
    const mFx1 = await fetchRaw('/wp-json/onroute-rates/v1/public/matrix');
    const mFx1Json = JSON.parse(mFx1.body);
    const gFx1 = await fetchRaw('/guia-traslados-riviera-maya.html');
    const gFx1Parsed = parseGuideHtml(gFx1.body);
    const lFx1 = await fetchRaw('/llms.txt');

    assert(mFx1Json.version === 1 && mFx1Json.fx.available === true && mFx1Json.fx.effective_rate === 17.5 && Boolean(mFx1Json.fx.fetched_at_iso), '2A: matriz pública expone FX $17.50 con fecha real');
    assert(gFx1.status === 200 && gFx1.headers['x-onroute-fx-rate'] === '17.50' && gFx1Parsed.fxAvailable && gFx1Parsed.fxRate === '17.50', '2A: guía sin JS expone FX $17.50');
    assert(gFx1Parsed.rows['tqo-tulum-centro'].mxn === '$900 MXN' && gFx1Parsed.rows['tqo-tulum-centro'].usd === '$52 USD', '2A: guía sin JS TQO→Centro = $900 MXN / $52 USD');
    assert(lFx1.status === 200 && lFx1.headers['x-onroute-fx-rate'] === '17.50' && lFx1.body.includes('- TQO → Tulum Centro: $900 MXN (~$52 USD)'), '2A: llms.txt sin JS coincide a $17.50');
    assert((await fetchRaw('/guia-traslados-riviera-maya.html', { 'If-None-Match': gFx1.headers.etag })).status === 304, '2A: ETag guía devuelve 304 sin cambios');
    assert((await fetchRaw('/llms.txt', { 'If-None-Match': lFx1.headers.etag })).status === 304, '2A: ETag llms.txt devuelve 304 sin cambios');

    await normalCachePage.goto(WP_URL + '/');
    const homeFx1 = await readHomepageCards(normalCachePage);
    const quoteFx1 = await quoteOnHomepage(normalCachePage, 'Aeropuerto de Tulum', 'Centro Tulum');
    await guideCachePage.goto(WP_URL + '/guia-traslados-riviera-maya.html');
    assert(homeFx1.cards['tqo-tulum-centro'].usdText === '~$52 USD' && quoteFx1.outcome === 'quoted' && quoteFx1.display === '$900 MXN' && quoteFx1.priceUsd === '52', '2A: portada y cotizador coinciden a $17.50 ($900 MXN / $52 USD)');

    report.fxCases.fx1_baseline_17_50 = {
      mxnVersion: mFx1Json.version,
      effectiveRate: mFx1Json.fx.effective_rate,
      fxDateIso: mFx1Json.fx.fetched_at_iso,
      matrixMs: mFx1.elapsedMs,
      guideMs: gFx1.elapsedMs,
      llmsMs: lFx1.elapsedMs,
      quoterSubmitMs: quoteFx1.submitToResultMs,
      tqoCentro: { mxn: '$900 MXN', usd: '$52 USD' },
    };

    console.log('\n=== 2B) PROVEEDORES LENTOS (> 8s: 4.6s + 4.6s = 9.2s) CON TIPO DE CAMBIO ANTERIOR VÁLIDO ===');
    const originalExpiredMysql = '2026-01-15 10:00:00';
    const originalExpiredIso = '2026-01-15T10:00:00Z';
    expireFxStateKeepOriginalDate(originalExpiredMysql);
    clearFxMockLog();
    // Configurar ambos proveedores para acumular 9,200 ms (> 8,000 ms que admite el navegador)
    setFxMock('down', null, 4600, 4600);

    const mSlowHist = await fetchRaw('/wp-json/onroute-rates/v1/public/matrix');
    const mSlowHistJson = JSON.parse(mSlowHist.body);
    const gSlowHist = await fetchRaw('/guia-traslados-riviera-maya.html');
    const gSlowHistParsed = parseGuideHtml(gSlowHist.body);
    const lSlowHist = await fetchRaw('/llms.txt');

    assert(mSlowHist.status === 200 && mSlowHist.elapsedMs < 2000, `2B: /public/matrix respondió SIN esperar a proveedores lentos (${mSlowHist.elapsedMs} ms < 2000 ms vs 9200 ms proveedores)`);
    assert(mSlowHistJson.version === 1 && mSlowHistJson.matrix['Aeropuerto de Tulum']['Centro Tulum'] === 900, '2B: matriz devolvió precio oficial MXN ($900) mientras FX se actualiza en segundo plano');
    assert(mSlowHistJson.fx.available === true && mSlowHistJson.fx.status === 'stale_fallback' && mSlowHistJson.fx.effective_rate === 17.5 && mSlowHistJson.fx.fetched_at_iso === originalExpiredIso, '2B: matriz conserva tasa previa válida ($17.50) con su fecha original');
    assert(gSlowHist.status === 200 && gSlowHist.elapsedMs < 2000 && gSlowHistParsed.fxDate === originalExpiredIso && gSlowHistParsed.rows['tqo-tulum-centro'].mxn === '$900 MXN' && gSlowHistParsed.rows['tqo-tulum-centro'].usd === '$52 USD', `2B: guía sin JS respondió rápido (${gSlowHist.elapsedMs} ms) con $900 MXN / $52 USD y fecha original`);
    assert(lSlowHist.status === 200 && lSlowHist.elapsedMs < 2000 && lSlowHist.body.includes(originalExpiredIso) && lSlowHist.body.includes('- TQO → Tulum Centro: $900 MXN (~$52 USD)'), `2B: llms.txt sin JS respondió rápido (${lSlowHist.elapsedMs} ms) con fecha original`);

    const navStart2b = performance.now();
    await noCachePage.goto(WP_URL + '/');
    const homeSlowHist = await readHomepageCards(noCachePage);
    const homeReadyMs2b = Math.round(performance.now() - navStart2b);
    const quoteSlowHist = await quoteOnHomepage(noCachePage, 'Aeropuerto de Tulum', 'Centro Tulum');

    assert(homeReadyMs2b < 4000, `2B: portada cargó y verificó matriz rápido (${homeReadyMs2b} ms < 4000 ms, sin timeout de 8000 ms)`);
    assert(quoteSlowHist.outcome === 'quoted' && quoteSlowHist.submitToResultMs < 2000, `2B: formulario real cotizó TQO→Centro en ${quoteSlowHist.submitToResultMs} ms SIN caer en «Cotización asistida»`);
    assert(quoteSlowHist.display === '$900 MXN' && quoteSlowHist.priceUsd === '52' && quoteSlowHist.fxDate === originalExpiredIso, '2B: cotizador muestra $900 MXN, $52 USD y fecha original del TC previo');
    assert(homeSlowHist.cards['tqo-tulum-centro'].mxnText === '$900 MXN' && homeSlowHist.cards['tqo-tulum-centro'].usdText === '~$52 USD' && homeSlowHist.fxNoteText.includes(originalExpiredIso), '2B: tarjetas de portada conservan $900 MXN / ~$52 USD con fecha original');

    // Esperar a que el refresco lento en segundo plano (9.2s) termine y verificar que SÍ ejecutó ambos proveedores > 8s
    let bgLog2b = [];
    for (let i = 0; i < 60; i++) {
      bgLog2b = readFxMockLog();
      const bg = getFxBgState();
      if (bgLog2b.length >= 2 && !bg.lock) break;
      await sleep(300);
    }
    const bgTotalMs2b = bgLog2b.reduce((sum, r) => sum + (r.actual_elapsed_ms || 0), 0);
    assert(bgLog2b.length === 2 && bgLog2b[0].path === '/primary' && bgLog2b[1].path === '/backup' && bgTotalMs2b >= 9000, `2B: segundo plano ejecutó exactamente 1x /primary + 1x /backup sin duplicados (${bgTotalMs2b} ms > 8000 ms) sin bloquear la cotización`);

    report.fxCases.slow_providers_over_8s_with_prior_fx = {
      configuredProviderDelaysMs: { primary: 4600, backup: 4600, combined: 9200 },
      browserTimeoutMs: 8000,
      backgroundProvidersExecuted: bgLog2b,
      backgroundAccumulatedWaitMs: bgTotalMs2b,
      publicResponseTimingsMs: {
        matrixApi: mSlowHist.elapsedMs,
        guideNoJs: gSlowHist.elapsedMs,
        llmsNoJs: lSlowHist.elapsedMs,
        homepageLoadAndMatrixReady: homeReadyMs2b,
        quoterSubmitToResult: quoteSlowHist.submitToResultMs,
      },
      quoteOutcome: quoteSlowHist.outcome,
      quoteMxn: quoteSlowHist.display,
      quoteUsd: `$${quoteSlowHist.priceUsd} USD`,
      preservedOriginalFxDateIso: quoteSlowHist.fxDate,
      fxStatus: mSlowHistJson.fx.status,
      guideHttpStatus: gSlowHist.status,
      llmsHttpStatus: lSlowHist.status,
    };

    console.log('\n=== 2C) PROVEEDORES LENTOS (> 8s: 4.6s + 4.6s = 9.2s) SIN HISTORIAL DE TIPO DE CAMBIO ===');
    clearFxStoredState();
    clearFxMockLog();
    setFxMock('down', null, 4600, 4600);

    const mSlowNoHist = await fetchRaw('/wp-json/onroute-rates/v1/public/matrix');
    const mSlowNoHistJson = JSON.parse(mSlowNoHist.body);
    const gSlowNoHist = await fetchRaw('/guia-traslados-riviera-maya.html', { 'If-None-Match': gSlowHist.headers.etag });
    const gSlowNoHistParsed = parseGuideHtml(gSlowNoHist.body);
    const lSlowNoHist = await fetchRaw('/llms.txt', { 'If-None-Match': lSlowHist.headers.etag });

    assert(mSlowNoHist.status === 200 && mSlowNoHist.elapsedMs < 2000, `2C: /public/matrix sin historial respondió rápido (${mSlowNoHist.elapsedMs} ms < 2000 ms vs 9200 ms proveedores)`);
    assert(mSlowNoHistJson.version === 1 && mSlowNoHistJson.matrix['Aeropuerto de Tulum']['Centro Tulum'] === 900 && mSlowNoHistJson.fx.available === false && mSlowNoHistJson.fx.status === 'unavailable', '2C: matriz devuelve $900 MXN oficial y fx.available=false');
    assert(gSlowNoHist.status === 200 && gSlowNoHist.elapsedMs < 2000 && gSlowNoHist.headers['x-onroute-fx-rate'] === 'unavailable' && !gSlowNoHistParsed.fxAvailable && !gSlowNoHistParsed.rows['tqo-tulum-centro'].hasUsdCell && gSlowNoHistParsed.rows['tqo-tulum-centro'].mxn === '$900 MXN', `2C: guía sin JS respondió rápido (${gSlowNoHist.elapsedMs} ms) mostrando únicamente MXN`);
    assert(!gSlowNoHistParsed.enItems['tqo-tulum-centro'].text.includes('USD') && !gSlowNoHistParsed.faqPage.mainEntity[0].acceptedAnswer.text.includes('USD'), '2C: resumen EN y JSON-LD muestran solo MXN');
    assert(lSlowNoHist.status === 200 && lSlowNoHist.elapsedMs < 2000 && lSlowNoHist.headers['x-onroute-fx-rate'] === 'unavailable' && !lSlowNoHist.body.includes('~$') && lSlowNoHist.body.includes('- TQO → Tulum Centro: $900 MXN · ~55 min'), `2C: llms.txt sin JS respondió rápido (${lSlowNoHist.elapsedMs} ms) mostrando únicamente MXN`);

    const navStart2c = performance.now();
    await noCachePage.goto(WP_URL + '/');
    const homeSlowNoHist = await readHomepageCards(noCachePage);
    const homeReadyMs2c = Math.round(performance.now() - navStart2c);
    const quoteSlowNoHist = await quoteOnHomepage(noCachePage, 'Aeropuerto de Tulum', 'Centro Tulum');

    assert(homeReadyMs2c < 4000, `2C: portada sin historial FX cargó y verificó matriz rápido (${homeReadyMs2c} ms < 4000 ms)`);
    assert(quoteSlowNoHist.outcome === 'quoted' && quoteSlowNoHist.submitToResultMs < 2000, `2C: formulario real cotizó TQO→Centro en ${quoteSlowNoHist.submitToResultMs} ms SIN esperar a proveedores ni caer en «Cotización asistida»`);
    assert(quoteSlowNoHist.display === '$900 MXN' && quoteSlowNoHist.priceUsd === '' && !quoteSlowNoHist.subDisplay.includes('USD') && !decodeWaText(quoteSlowNoHist.waUrl).includes('USD'), '2C: cotizador y WhatsApp muestran únicamente $900 MXN sin USD');
    assert(homeSlowNoHist.cards['tqo-tulum-centro'].mxnText === '$900 MXN' && homeSlowNoHist.cards['tqo-tulum-centro'].usdText === '' && !decodeWaText(homeSlowNoHist.cards['tqo-tulum-centro'].waHref).includes('USD'), '2C: portada y WhatsApp muestran únicamente MXN sin USD');

    let bgLog2c = [];
    for (let i = 0; i < 60; i++) {
      bgLog2c = readFxMockLog();
      const bg = getFxBgState();
      if (bgLog2c.length >= 2 && !bg.lock) break;
      await sleep(300);
    }
    const bgTotalMs2c = bgLog2c.reduce((sum, r) => sum + (r.actual_elapsed_ms || 0), 0);
    assert(bgLog2c.length === 2 && bgLog2c[0].path === '/primary' && bgLog2c[1].path === '/backup' && bgTotalMs2c >= 9000, `2C: segundo plano ejecutó exactamente 1x /primary + 1x /backup sin duplicados (${bgTotalMs2c} ms > 8000 ms) sin bloquear MXN`);

    fs.writeFileSync(path.join(EVIDENCE_DIR, 'llms-mxn-only.txt'), lSlowNoHist.body, 'utf8');
    report.fxCases.slow_providers_over_8s_without_history = {
      configuredProviderDelaysMs: { primary: 4600, backup: 4600, combined: 9200 },
      browserTimeoutMs: 8000,
      backgroundProvidersExecuted: bgLog2c,
      backgroundAccumulatedWaitMs: bgTotalMs2c,
      publicResponseTimingsMs: {
        matrixApi: mSlowNoHist.elapsedMs,
        guideNoJs: gSlowNoHist.elapsedMs,
        llmsNoJs: lSlowNoHist.elapsedMs,
        homepageLoadAndMatrixReady: homeReadyMs2c,
        quoterSubmitToResult: quoteSlowNoHist.submitToResultMs,
      },
      quoteOutcome: quoteSlowNoHist.outcome,
      quoteMxn: quoteSlowNoHist.display,
      quoteUsd: quoteSlowNoHist.priceUsd,
      fxStatus: mSlowNoHistJson.fx.status,
      etagMatrixMxnOnly: mSlowNoHist.headers.etag,
      etagGuideMxnOnly: gSlowNoHist.headers.etag,
      etagLlmsMxnOnly: lSlowNoHist.headers.etag,
      guideHasUsdCol: gSlowNoHistParsed.rows['tqo-tulum-centro'].hasUsdCell,
      llmsLine: lSlowNoHist.body.match(/^- TQO → Tulum Centro:.*$/m)?.[0],
    };

    console.log('\n=== 2D) RECUPERACIÓN DEL PROVEEDOR EN SEGUNDO PLANO (spot=21.50 -> $20.00 MXN/USD, MISMA REVISIÓN MXN v1) ===');
    clearFxMockLog();
    setFxMock('ok', 21.50, 50, 50); // effective = 20.00 MXN/USD
    // Simular vencimiento de ventana de reintento sin tocar revisión MXN ni llamar endpoint admin
    backdateFxLastAttemptAndClearLocks();
    // Una lectura pública dispara automáticamente la actualización en segundo plano vía WP-Cron
    const mTrigger = await fetchRaw('/wp-json/onroute-rates/v1/public/matrix');
    assert(mTrigger.status === 200 && mTrigger.elapsedMs < 2000, `2D: lectura pública que dispara recuperación respondió de inmediato (${mTrigger.elapsedMs} ms)`);

    let mRecovered = null;
    let mRecoveredJson = null;
    for (let i = 0; i < 40; i++) {
      await sleep(150);
      const r = await fetchRaw('/wp-json/onroute-rates/v1/public/matrix', { 'If-None-Match': mSlowNoHist.headers.etag });
      if (r.status === 200) {
        const j = JSON.parse(r.body);
        if (j.fx && j.fx.available === true && j.fx.effective_rate === 20) {
          mRecovered = r;
          mRecoveredJson = j;
          break;
        }
      }
    }
    assert(Boolean(mRecovered && mRecoveredJson), '2D: proveedor recuperado actualizó FX a $20.00 MXN/USD en segundo plano automáticamente');
    assert(mRecoveredJson.version === 1, '2D: revisión MXN sigue siendo v1 (no cambió al actualizar USD)');

    const gFx2 = await fetchRaw('/guia-traslados-riviera-maya.html', { 'If-None-Match': gSlowNoHist.headers.etag });
    const lFx2 = await fetchRaw('/llms.txt', { 'If-None-Match': lSlowNoHist.headers.etag });
    assert(gFx2.status === 200 && lFx2.status === 200, '2D: If-None-Match previo devuelve 200 al recuperarse el proveedor (caché invalidada sin cambiar MXN)');
    assert(mRecovered.headers.etag !== mSlowNoHist.headers.etag && gFx2.headers.etag !== gSlowNoHist.headers.etag && lFx2.headers.etag !== lSlowNoHist.headers.etag, '2D: ETags rotaron en matriz, guía y llms.txt tras recuperación en segundo plano');
    assert((await fetchRaw('/guia-traslados-riviera-maya.html', { 'If-None-Match': gFx2.headers.etag })).status === 304, '2D: nuevo ETag guía devuelve 304');
    assert((await fetchRaw('/llms.txt', { 'If-None-Match': lFx2.headers.etag })).status === 304, '2D: nuevo ETag llms.txt devuelve 304');

    const gFx2Parsed = parseGuideHtml(gFx2.body);
    const fx2DateIso = mRecoveredJson.fx.fetched_at_iso;
    assert(gFx2Parsed.version === '1' && gFx2Parsed.fxRate === '20.00' && gFx2Parsed.fxDate === fx2DateIso, '2D: guía sin JS sigue en v1 con FX $20.00 y fecha nueva');
    assert(gFx2Parsed.rows['tqo-tulum-centro'].mxn === '$900 MXN' && gFx2Parsed.rows['tqo-tulum-centro'].usd === '$45 USD' && gFx2Parsed.rows['tqo-zona-hotelera'].usd === '$45 – $47 USD', '2D: guía sin JS actualizó USD a $20.00');
    assert(gFx2Parsed.enItems['tqo-tulum-centro'].text.includes('~$45 USD') && gFx2Parsed.faqPage.mainEntity[0].acceptedAnswer.text.includes('$45 USD'), '2D: resumen EN y JSON-LD actualizados a $20.00');
    assert(lFx2.body.includes('$20.00 MXN/USD') && lFx2.body.includes(fx2DateIso) && lFx2.body.includes('- TQO → Tulum Centro: $900 MXN (~$45 USD)'), '2D: llms.txt sin JS actualizado a $20.00');

    await normalCachePage.reload(false);
    const homeFx2 = await readHomepageCards(normalCachePage);
    const quoteFx2 = await quoteOnHomepage(normalCachePage, 'Aeropuerto de Tulum', 'Centro Tulum');
    await guideCachePage.reload(false);
    const guideFx2Resp = guideCachePage.responses.find((r) => r.path === '/guia-traslados-riviera-maya.html');

    assert(homeFx2.version === 1 && homeFx2.cards['tqo-tulum-centro'].usdText === '~$45 USD' && decodeWaText(homeFx2.cards['tqo-tulum-centro'].waHref).includes('$900.00 pesos ($45.00 USD)'), '2D: portada y WhatsApp (caché normal) actualizados a $45 USD');
    assert(quoteFx2.outcome === 'quoted' && quoteFx2.display === '$900 MXN' && quoteFx2.priceUsd === '45' && quoteFx2.fxDate === fx2DateIso, '2D: cotizador actualizado a $45 USD con nueva fecha FX');
    assert(guideFx2Resp?.status === 200 && guideFx2Resp?.fxRate === '20.00', '2D: guía en navegador (caché normal) revalidó con 200 y X-OnRoute-FX-Rate: 20.00');

    report.fxCases.provider_recovery_background_20_00 = {
      mxnVersionUnchanged: mRecoveredJson.version,
      spot: 21.50,
      effectiveRate: mRecoveredJson.fx.effective_rate,
      fxDateIso: fx2DateIso,
      etagRotated: true,
      etagMatrix: mRecovered.headers.etag,
      etagGuide: gFx2.headers.etag,
      etagLlms: lFx2.headers.etag,
      tqoCentro: {
        mxn: '$900 MXN',
        quoterUsd: `$${quoteFx2.priceUsd} USD`,
        cardUsd: homeFx2.cards['tqo-tulum-centro'].usdText,
        waLine: decodeWaText(homeFx2.cards['tqo-tulum-centro'].waHref).split('\n')[2],
        guideUsd: gFx2Parsed.rows['tqo-tulum-centro'].usd,
        llmsLine: lFx2.body.match(/^- TQO → Tulum Centro:.*$/m)?.[0],
      },
      tqoZonaHotelera: {
        mxn: '$890 – $935 MXN',
        cardUsd: homeFx2.cards['tqo-zona-hotelera'].usdText,
        guideUsd: gFx2Parsed.rows['tqo-zona-hotelera'].usd,
        llmsLine: lFx2.body.match(/^- TQO → Zona Hotelera.*$/m)?.[0],
      },
    };

    // ════════════════════════════════════════════════════════════════════════
    // BLOQUE 3: PUBLICACIÓN v2 + CASO 1D (2o DEPLOY DINÁMICO FALLIDO) + v3 BLOQUEADA + v4 REVERSIÓN
    // ════════════════════════════════════════════════════════════════════════
    console.log('\n=== 3A) BORRADOR PRIVADO + PUBLICACIÓN v2 (IMPORTES DISTINTOS AL RESPALDO HISTÓRICO) ===');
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
    assert(pubV2.status === 201 && pubV2.data.published.version_number === 2, '3A: publicada revisión v2 (importes distintos al respaldo histórico)');

    console.log('\n=== 1D) SEGUNDO DESPLIEGUE CON AMBAS URLs YA DINÁMICAS + RESPALDOS HISTÓRICOS + FALLO TEMPORAL EN /llms.txt ===');
    // Colocar marcador verificable en index.html actual para comprobar que NO se sobrescribe al fallar el segundo despliegue
    const indexMarker = '\n<!-- onroute-pre-second-deploy-marker -->\n';
    const indexBeforeSecondFail = fs.readFileSync(path.join(WP_ROOT, 'index.html'), 'utf8') + indexMarker;
    fs.writeFileSync(path.join(WP_ROOT, 'index.html'), indexBeforeSecondFail, 'utf8');

    const filesBefore1d = snapshotSurfaceFiles();
    assert(!filesBefore1d.publicHtmlGuideExists && !filesBefore1d.publicHtmlLlmsExists, '1D: antes del segundo despliegue, ambas URLs son dinámicas (0 archivos estáticos en public_html)');
    assert(filesBefore1d.backupDirFiles.includes('guia-traslados-riviera-maya.html') && filesBefore1d.backupDirFiles.includes('llms.txt'), '1D: existen respaldos históricos en disco fuera de public_html');

    // Forzar fallo temporal únicamente en /llms.txt y ejecutar .cpanel.yml
    fs.writeFileSync(FAULT_FLAG, '1', 'utf8');
    const deploySecondFail = runCpanelDeploySequence();

    const filesDuringFault1d = snapshotSurfaceFiles();
    assert(!deploySecondFail.ok && deploySecondFail.failedCmd.includes('deploy-switch-public-surfaces.sh'), '1D: segundo despliegue se detuvo al fallar /llms.txt');
    assert(fs.readFileSync(path.join(WP_ROOT, 'index.html'), 'utf8').includes('onroute-pre-second-deploy-marker'), '1D: index.html NO se publicó tras fallo del segundo despliegue');
    assert(!filesDuringFault1d.publicHtmlGuideExists && !filesDuringFault1d.publicHtmlLlmsExists, '1D: NO reapareció ningún archivo estático en public_html tras el fallo');
    assert(filesDuringFault1d.backupDirFiles.includes('guia-traslados-riviera-maya.html') && filesDuringFault1d.backupDirFiles.includes('llms.txt'), '1D: respaldos históricos siguen intactos fuera de public_html');

    // Retirar fallo temporal y comprobar que ambas URLs responden desde WordPress con la revisión vigente v2 (NO respaldo viejo)
    fs.unlinkSync(FAULT_FLAG);
    const gAfter1dClear = await fetchRaw('/guia-traslados-riviera-maya.html');
    const lAfter1dClear = await fetchRaw('/llms.txt');
    const gAfter1dParsed = parseGuideHtml(gAfter1dClear.body);
    const filesAfter1dClear = snapshotSurfaceFiles();

    assert(!filesAfter1dClear.publicHtmlGuideExists && !filesAfter1dClear.publicHtmlLlmsExists, '1D: al retirar el fallo sigue sin existir ningún archivo estático en public_html');
    assert(gAfter1dClear.status === 200 && gAfter1dClear.headers['x-onroute-rates-version'] === '2' && gAfter1dParsed.rows['tqo-tulum-centro'].mxn === '$1,050 MXN' && gAfter1dParsed.rows['tqo-tulum-centro'].usd === '$53 USD', '1D: al retirar fallo, guía responde 200 desde WordPress con revisión vigente v2 ($1,050 MXN / $53 USD)');
    assert(lAfter1dClear.status === 200 && lAfter1dClear.headers['x-onroute-rates-version'] === '2' && lAfter1dClear.body.includes('Revisión publicada:** v2') && lAfter1dClear.body.includes('- TQO → Tulum Centro: $1,050 MXN (~$53 USD)'), '1D: al retirar fallo, llms.txt responde 200 desde WordPress con revisión vigente v2 ($1,050 MXN / ~$53 USD)');

    // Segundo despliegue limpio sin fallo -> ahora sí publica index.html y mantiene ambas URLs dinámicas
    const deploySecondClean = runCpanelDeploySequence();
    assert(deploySecondClean.ok, '1D: segundo despliegue limpio (sin fallo) completado');
    assert(!fs.readFileSync(path.join(WP_ROOT, 'index.html'), 'utf8').includes('onroute-pre-second-deploy-marker'), '1D: despliegue limpio sí publicó el index.html actualizado');
    assert(!fs.existsSync(path.join(WP_ROOT, 'guia-traslados-riviera-maya.html')) && !fs.existsSync(path.join(WP_ROOT, 'llms.txt')), '1D: despliegue limpio mantiene 0 archivos estáticos en public_html');

    report.deployCases.case_1d_second_deploy_dynamic_failure = {
      activeVersionDuringAttempt: 2,
      deployFailedOk: deploySecondFail.ok,
      indexHtmlUnchangedDuringFailure: true,
      filesBeforeAttempt: filesBefore1d,
      filesAfterFailedAttempt: filesDuringFault1d,
      deployStderrTail: deploySecondFail.stderr.split('\n').slice(-4),
      afterClearingFault: {
        files: filesAfter1dClear,
        guideStatus: gAfter1dClear.status,
        guideRatesVersionHeader: gAfter1dClear.headers['x-onroute-rates-version'],
        guideTqoCentro: `${gAfter1dParsed.rows['tqo-tulum-centro'].mxn} / ${gAfter1dParsed.rows['tqo-tulum-centro'].usd}`,
        llmsStatus: lAfter1dClear.status,
        llmsRatesVersionHeader: lAfter1dClear.headers['x-onroute-rates-version'],
        llmsTqoCentroLine: lAfter1dClear.body.match(/^- TQO → Tulum Centro:.*$/m)?.[0],
      },
      subsequentCleanDeployOk: deploySecondClean.ok,
    };

    const mV2 = await fetchRaw('/wp-json/onroute-rates/v1/public/matrix');
    const mV2Json = JSON.parse(mV2.body);
    const gV2 = gAfter1dClear;
    const gV2Parsed = gAfter1dParsed;
    const lV2 = lAfter1dClear;

    assert(mV2Json.version === 2 && mV2Json.matrix['Aeropuerto de Tulum']['Centro Tulum'] === 1050, '3A: matriz v2 = 1050');
    assert(gV2Parsed.rows['tqo-zona-hotelera'].mxn === '$990 – $1,035 MXN' && gV2Parsed.rows['tqo-zona-hotelera'].usd === '$50 – $52 USD', '3A: guía v2 (sin JS) TQO→ZH = $990 – $1,035 MXN / $50 – $52 USD');
    assert(gV2Parsed.rows['cun-zona-hotelera'].mxn === '$2,675 – $2,965 MXN' && gV2Parsed.rows['cun-zona-hotelera'].usd === '$134 – $149 USD', '3A: guía v2 (sin JS) CUN→ZH = $2,675 – $2,965 MXN / $134 – $149 USD');
    assert(lV2.body.includes('- TQO → Zona Hotelera de Tulum (Zonas 1 a 5): $990 – $1,035 MXN (~$50–$52 USD)') && lV2.body.includes('- CUN → Zona Hotelera de Tulum (Zonas 1 a 5): $2,675 – $2,965 MXN (~$134–$149 USD)'), '3A: llms.txt v2 (sin JS) coincide exactamente en MXN y USD');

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
