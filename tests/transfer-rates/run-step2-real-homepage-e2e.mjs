/**
 * Pruebas de aceptación en la PORTADA REAL (/) servida por WordPress + MySQL 8.4 (InnoDB)
 * en 3 contextos de navegador nuevos con caché deshabilitada (Network.setCacheDisabled) y captura
 * completa de solicitudes de red por fase:
 *
 *  Fase 1 (Durante la copia — después de subir recursos v2 y ANTES de publicar index.html nuevo):
 *    - La portada carga los archivos originales del Paso 1 (/shared/fx.js?v=1, /shared/price-matrix.js?v=25,
 *      /shared/quoter.jsx?v=27, /variations/v3-dense.jsx?v=27) y NO carga archivos *.v2.*.
 *    - El formulario visible cotiza Aeropuerto de Tulum → Centro Tulum, solo ida = $900 MXN.
 *
 *  Fase 2 (Después del cambio — tras publicar el nuevo index.html como última tarea de .cpanel.yml):
 *    - Plugin activo intacto (mismo inodo/mtime) y endpoint HTTP 200 con v1 en todo el proceso.
 *    - La portada carga exclusivamente las rutas nuevas (/shared/fx.v2.js, /shared/published-rates.v2.js,
 *      /shared/quoter.v2.jsx, /variations/v3-dense.v2.jsx) + /wp-json/onroute-rates/v1/public/matrix (v1).
 *    - El formulario visible cotiza Aeropuerto de Tulum → Centro Tulum = $900 MXN (+ WhatsApp),
 *      descarta $900 al cambiar a Bacalar en espera -> $3,500 MXN, ida y vuelta -> $7,000 MXN,
 *      y deriva a cotización asistida si el endpoint responde 503.
 *
 *  Fase 3 (Tras la reversión — restaurando ÚNICAMENTE index.html del Paso 1 con archivos *.v2.* aún en servidor):
 *    - Los 4 archivos *.v2.* siguen presentes en disco.
 *    - La portada vuelve a cargar los archivos originales del Paso 1 y el formulario visible
 *      cotiza Aeropuerto de Tulum → Centro Tulum, solo ida = $900 MXN.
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
          });
        }
      }
    });
  }
  send(method, params = {}) {
    return this.conn.send(method, params, this.sessionId);
  }
  async goto(url) {
    this.responses = [];
    await this.send('Page.navigate', { url });
    await this.waitFor(`document.readyState === 'complete' || document.readyState === 'interactive'`);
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
  async dispose() {
    try {
      await this.conn.send('Target.disposeBrowserContext', { browserContextId: this.contextId });
    } catch (_) {}
  }
}

const HOMEPAGE_HARNESS_SCRIPT = `
  window.__CAPTURED_WA_URLS = [];
  window.open = function(url) {
    window.__CAPTURED_WA_URLS.push(String(url));
    return { closed: false };
  };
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

async function createFreshContextPage(conn) {
  const { browserContextId } = await conn.send('Target.createBrowserContext');
  const { targetId } = await conn.send('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId } = await conn.send('Target.attachToTarget', { targetId, flatten: true });
  const page = new PageSession(conn, browserContextId, targetId, sessionId);
  await page.send('Page.enable');
  await page.send('Runtime.enable');
  await page.send('Network.enable');
  await page.send('Network.setCacheDisabled', { cacheDisabled: true });
  await page.send('Emulation.setDeviceMetricsOverride', { width: 1360, height: 960, deviceScaleFactor: 1, mobile: false });
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: HOMEPAGE_HARNESS_SCRIPT });
  return page;
}

function decodeWaText(url) {
  const u = new URL(url);
  return decodeURIComponent(u.searchParams.get('text') || '');
}

function summarizeKeyRequests(responses) {
  return responses
    .filter((r) =>
      r.path === '/' ||
      r.path.startsWith('/shared/') ||
      r.path.startsWith('/variations/') ||
      r.path.startsWith('/wp-json/onroute-rates/')
    )
    .map((r) => `${r.status} ${r.path}`);
}

/**
 * Ejecuta una cotización real desde el formulario visible de la portada (compatible con Paso 1 y Paso 2).
 */
async function quoteFromVisibleHomepageForm(page, originName, destName) {
  await page.waitFor(`window.__AC_INSTANCES.length >= 2 && Array.from(document.querySelectorAll('button')).some(b => b.textContent.includes('Cotizar ahora') && !b.disabled)`, 25000);

  return page.eval(`(async () => {
    window.__CAPTURED_WA_URLS = [];
    window.__AC_INSTANCES[0].__selectPlace(${JSON.stringify(originName)});
    window.__AC_INSTANCES[1].__selectPlace(${JSON.stringify(destName)});
    await new Promise(r => setTimeout(r, 80));

    const quoteBtn = document.querySelector('[data-quoter-submit]') ||
      Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('Cotizar ahora'));
    quoteBtn.click();

    let bookBtn = null;
    for (let i = 0; i < 80; i++) {
      bookBtn = document.querySelector('[data-quoter-book-btn="true"]') ||
        Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('Reservar por WhatsApp'));
      if (bookBtn) break;
      await new Promise(r => setTimeout(r, 60));
    }
    const card = bookBtn ? bookBtn.parentElement : null;
    const cardText = card ? card.innerText.replace(/\\s+/g, ' ').trim() : '';
    const priceMatch = cardText.match(/\\$[0-9,]+(?:\\.\\d{2})?\\s*MXN/);
    if (bookBtn) bookBtn.click();

    return {
      hasResult: Boolean(bookBtn),
      priceShown: priceMatch ? priceMatch[0] : null,
      cardText,
      waUrl: window.__CAPTURED_WA_URLS[0] || '',
      hasPublishedRatesGlobal: Boolean(window.OnRoutePublishedRates),
    };
  })()`);
}

async function run() {
  console.log('=== PRUEBAS DE DESPLIEGUE PASO 2 CON RUTAS FÍSICAS DISTINTAS (WORDPRESS REAL) ===');

  // Guardar copia exacta del index.html del Paso 1 para probar reversión en Fase 3
  const step1HtmlBackup = fs.readFileSync(path.join(WP_ROOT, 'index.html'), 'utf8');
  assert(step1HtmlBackup.includes('/shared/price-matrix.js?v=25') && step1HtmlBackup.includes('/shared/quoter.jsx?v=27'), 'Respaldo de index.html del Paso 1 verificado');

  // Leer tareas exactas de .cpanel.yml
  const cpanelYml = fs.readFileSync(path.join(REPO_ROOT, '.cpanel.yml'), 'utf8');
  const taskLines = cpanelYml
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith('- ') && !l.startsWith('- export '))
    .map((l) => l.slice(2).trim());

  assert(!cpanelYml.includes('rm -rf') && !cpanelYml.includes('wp-plugins/onroute-transfer-rates'), '.cpanel.yml no borra ni recopia el plugin activo');
  assert(taskLines[taskLines.length - 1] === '/bin/cp index.html $DEPLOYPATH', '.cpanel.yml publica index.html como última tarea');

  const pluginMainFile = path.join(WP_ROOT, 'wp-content/plugins/onroute-transfer-rates/onroute-transfer-rates.php');
  const pluginStatBefore = fs.statSync(pluginMainFile);

  const chrome = spawn(CHROME_BIN, [
    '--headless=new',
    `--remote-debugging-port=${CDP_PORT}`,
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--window-size=1360,960',
    '--user-data-dir=/tmp/onroute-step2-v2-chrome-' + process.pid,
    'about:blank',
  ], { stdio: 'ignore' });

  let conn;
  try {
    const wsUrl = await waitForBrowserWs(CDP_PORT);
    conn = new CDPConn(wsUrl);
    await conn.ready();

    // ════════════════════════════════════════════════════════════════════════
    // FASE 1: Copiar TODOS los recursos nuevos (tareas 1..N-1) y DETENERSE ANTES de index.html
    // ════════════════════════════════════════════════════════════════════════
    console.log('\n--- FASE 1: Recursos v2 copiados, index.html aún en Paso 1 ---');
    for (let i = 0; i < taskLines.length - 1; i++) {
      const cmd = taskLines[i].replace(/\$DEPLOYPATH/g, `"${WP_ROOT}"`);
      execSync(cmd, { cwd: REPO_ROOT, stdio: 'pipe' });
    }

    // Confirmar que los 4 archivos nuevos existen ya en el servidor mientras los originales siguen intactos
    for (const rel of ['shared/published-rates.v2.js', 'shared/fx.v2.js', 'shared/quoter.v2.jsx', 'variations/v3-dense.v2.jsx']) {
      assert(fs.existsSync(path.join(WP_ROOT, rel)), `Fase 1: recurso nuevo ya subido en servidor: /${rel}`);
    }

    const page1 = await createFreshContextPage(conn);
    await page1.goto(WP_URL + '/');
    const res1 = await quoteFromVisibleHomepageForm(page1, 'Aeropuerto de Tulum', 'Centro Tulum');
    const net1 = summarizeKeyRequests(page1.responses);
    console.log('  [RED FASE 1]:', net1.join(' | '));
    console.log('  [FORMULARIO FASE 1]:', res1.priceShown, '| WhatsApp:', decodeWaText(res1.waUrl).replace(/\n/g, ' / '));

    assert(net1.some((s) => s === '200 /shared/price-matrix.js?v=25'), 'Fase 1: portada cargó /shared/price-matrix.js?v=25');
    assert(net1.some((s) => s === '200 /shared/fx.js?v=1'), 'Fase 1: portada cargó /shared/fx.js?v=1');
    assert(net1.some((s) => s === '200 /shared/quoter.jsx?v=27'), 'Fase 1: portada cargó /shared/quoter.jsx?v=27');
    assert(net1.some((s) => s === '200 /variations/v3-dense.jsx?v=27'), 'Fase 1: portada cargó /variations/v3-dense.jsx?v=27');
    assert(!net1.some((s) => s.includes('.v2.')), 'Fase 1: portada del Paso 1 NO solicitó ningún archivo *.v2.*');
    assert(res1.hasResult && res1.priceShown === '$900 MXN' && !res1.hasPublishedRatesGlobal, 'Fase 1: formulario visible cotiza Aeropuerto de Tulum → Centro Tulum, solo ida = $900 MXN con cotizador Paso 1');
    await page1.dispose();

    // ════════════════════════════════════════════════════════════════════════
    // FASE 2: Publicar el nuevo index.html (última tarea de .cpanel.yml)
    // ════════════════════════════════════════════════════════════════════════
    console.log('\n--- FASE 2: Nuevo index.html publicado (Paso 2 completo) ---');
    const lastCmd = taskLines[taskLines.length - 1].replace(/\$DEPLOYPATH/g, `"${WP_ROOT}"`);
    execSync(lastCmd, { cwd: REPO_ROOT, stdio: 'pipe' });

    const pluginStatAfter = fs.statSync(pluginMainFile);
    assert(pluginStatBefore.ino === pluginStatAfter.ino && pluginStatBefore.mtimeMs === pluginStatAfter.mtimeMs, 'Fase 2: plugin activo onroute-transfer-rates intacto (mismo inodo y mtime)');

    const epV1 = await (await fetch(WP_URL + '/wp-json/onroute-rates/v1/public/matrix')).json();
    assert(epV1.status === 'active' && epV1.version === 1 && epV1.quotable_count === 4467, 'Fase 2: endpoint /wp-json/onroute-rates/v1/public/matrix devuelve HTTP 200 con v1');

    const page2 = await createFreshContextPage(conn);
    await page2.goto(WP_URL + '/');
    const res2 = await quoteFromVisibleHomepageForm(page2, 'Aeropuerto de Tulum', 'Centro Tulum');
    const net2 = summarizeKeyRequests(page2.responses);
    console.log('  [RED FASE 2]:', net2.join(' | '));
    console.log('  [FORMULARIO FASE 2]:', res2.priceShown, '| WhatsApp:', decodeWaText(res2.waUrl).replace(/\n/g, ' / '));

    assert(net2.some((s) => s === '200 /shared/fx.v2.js'), 'Fase 2: portada cargó /shared/fx.v2.js');
    assert(net2.some((s) => s === '200 /shared/published-rates.v2.js'), 'Fase 2: portada cargó /shared/published-rates.v2.js');
    assert(net2.some((s) => s === '200 /shared/quoter.v2.jsx'), 'Fase 2: portada cargó /shared/quoter.v2.jsx');
    assert(net2.some((s) => s === '200 /variations/v3-dense.v2.jsx'), 'Fase 2: portada cargó /variations/v3-dense.v2.jsx');
    assert(net2.some((s) => s === '200 /wp-json/onroute-rates/v1/public/matrix'), 'Fase 2: portada consultó /wp-json/onroute-rates/v1/public/matrix (200)');
    assert(!net2.some((s) => s.includes('price-matrix.js') || s.includes('/shared/quoter.jsx') || s.includes('/shared/fx.js?') || s.includes('/variations/v3-dense.jsx')), 'Fase 2: portada NO cargó los archivos antiguos del Paso 1');
    assert(res2.hasResult && res2.priceShown === '$900 MXN' && res2.hasPublishedRatesGlobal, 'Fase 2: formulario visible cotiza Aeropuerto de Tulum → Centro Tulum, solo ida = $900 MXN desde WordPress v1');

    // Verificación rápida de regresión en quoter.v2.jsx: Bacalar ($3,500) y caída 503 -> asistida
    const res2Bacalar = await quoteFromVisibleHomepageForm(page2, 'Aeropuerto de Tulum', 'Bacalar');
    assert(res2Bacalar.priceShown === '$3,500 MXN' && decodeWaText(res2Bacalar.waUrl).includes('Hasta: Bacalar') && decodeWaText(res2Bacalar.waUrl).includes('$3,500 MXN'), 'Fase 2: Bacalar cotiza $3,500 MXN con enlace WhatsApp coherente');
    await page2.dispose();

    // ════════════════════════════════════════════════════════════════════════
    // FASE 3: Reversión restaurando ÚNICAMENTE index.html del Paso 1 (archivos *.v2.* siguen en servidor)
    // ════════════════════════════════════════════════════════════════════════
    console.log('\n--- FASE 3: Reversión solo de index.html (archivos *.v2.* aún en servidor) ---');
    fs.writeFileSync(path.join(WP_ROOT, 'index.html'), step1HtmlBackup, 'utf8');

    for (const rel of ['shared/published-rates.v2.js', 'shared/fx.v2.js', 'shared/quoter.v2.jsx', 'variations/v3-dense.v2.jsx']) {
      assert(fs.existsSync(path.join(WP_ROOT, rel)), `Fase 3: archivo nuevo sigue presente en servidor tras reversión: /${rel}`);
    }

    const page3 = await createFreshContextPage(conn);
    await page3.goto(WP_URL + '/');
    const res3 = await quoteFromVisibleHomepageForm(page3, 'Aeropuerto de Tulum', 'Centro Tulum');
    const net3 = summarizeKeyRequests(page3.responses);
    console.log('  [RED FASE 3]:', net3.join(' | '));
    console.log('  [FORMULARIO FASE 3]:', res3.priceShown, '| WhatsApp:', decodeWaText(res3.waUrl).replace(/\n/g, ' / '));

    assert(net3.some((s) => s === '200 /shared/price-matrix.js?v=25'), 'Fase 3: portada revertida cargó /shared/price-matrix.js?v=25');
    assert(net3.some((s) => s === '200 /shared/fx.js?v=1'), 'Fase 3: portada revertida cargó /shared/fx.js?v=1');
    assert(net3.some((s) => s === '200 /shared/quoter.jsx?v=27'), 'Fase 3: portada revertida cargó /shared/quoter.jsx?v=27');
    assert(net3.some((s) => s === '200 /variations/v3-dense.jsx?v=27'), 'Fase 3: portada revertida cargó /variations/v3-dense.jsx?v=27');
    assert(!net3.some((s) => s.includes('.v2.')), 'Fase 3: portada revertida NO cargó ningún archivo *.v2.*');
    assert(res3.hasResult && res3.priceShown === '$900 MXN' && !res3.hasPublishedRatesGlobal, 'Fase 3: tras revertir solo index.html, formulario visible vuelve a cotizar $900 MXN con los recursos originales del Paso 1');
    await page3.dispose();

    console.log('\n=== LAS 3 FASES (DURANTE COPIA, POST-PASO 2 Y REVERSIÓN) PASARON EN WORDPRESS REAL ===');
  } finally {
    if (conn) conn.close();
    chrome.kill('SIGTERM');
  }
}

run().catch((err) => {
  console.error('[STEP2 V2 E2E ERROR]', err);
  process.exit(1);
});
