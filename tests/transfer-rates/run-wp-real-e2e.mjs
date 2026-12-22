/**
 * Suite de aceptación E2E contra una instalación REAL de WordPress + MySQL 8.4 InnoDB.
 * Ejecuta las 6 pruebas de aceptación con 3 sesiones aisladas en Google Chrome headless
 * (Admin 1, Admin 2 y Editor 1) directamente sobre /wp-login.php, /wp-admin/plugins.php,
 * /wp-admin/admin.php?page=onroute-transfer-rates, /wp-json/onroute-rates/v1/* y el sitio público.
 */
import { spawn } from 'node:child_process';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const WP_URL = process.env.WP_URL || 'http://127.0.0.1:18955';
const WP_ROOT = process.env.WP_ROOT || '/tmp/onroute-wp-staging/public_html';
const REPO_ROOT = process.env.REPO_ROOT;
const CHROME_BIN = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const CDP_PORT = Number(process.env.WP_CDP_PORT || 19255);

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

class IsolatedPage {
  constructor(browserConn, contextId, targetId, sessionId) {
    this.conn = browserConn;
    this.contextId = contextId;
    this.targetId = targetId;
    this.sessionId = sessionId;
  }
  send(method, params = {}) {
    return this.conn.send(method, params, this.sessionId);
  }
  async goto(url) {
    await this.send('Page.navigate', { url });
    await this.waitForReady();
  }
  async waitForReady(timeoutMs = 15000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      try {
        const rs = await this.eval('document.readyState');
        if (rs === 'complete' || rs === 'interactive') {
          await sleep(150);
          return;
        }
      } catch (_) {}
      await sleep(120);
    }
  }
  async waitFor(expr, timeoutMs = 15000) {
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

async function createIsolatedPage(browserConn) {
  const { browserContextId } = await browserConn.send('Target.createBrowserContext');
  const { targetId } = await browserConn.send('Target.createTarget', {
    url: 'about:blank',
    browserContextId,
  });
  const { sessionId } = await browserConn.send('Target.attachToTarget', {
    targetId,
    flatten: true,
  });
  const page = new IsolatedPage(browserConn, browserContextId, targetId, sessionId);
  await page.send('Page.enable');
  await page.send('Runtime.enable');
  await page.send('Emulation.setDeviceMetricsOverride', { width: 1360, height: 960, deviceScaleFactor: 1, mobile: false });
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.confirm = () => true;' });
  return page;
}

async function wpLogin(page, username, password) {
  await page.goto(WP_URL + '/wp-login.php');
  await page.waitFor(`Boolean(document.getElementById('user_login'))`);
  await page.eval(`(() => {
    document.getElementById('user_login').value = ${JSON.stringify(username)};
    document.getElementById('user_pass').value = ${JSON.stringify(password)};
    document.getElementById('wp-submit').click();
  })()`);
  await page.waitFor(`location.pathname.includes('/wp-admin')`);
}

async function run() {
  console.log('=== PRUEBAS DE ACEPTACIÓN EN WORDPRESS REAL ===');

  // 0. Verificar paquete de producción instalado en wp-content/plugins/onroute-transfer-rates
  const pluginPath = path.join(WP_ROOT, 'wp-content/plugins/onroute-transfer-rates');
  const topEntries = fs.readdirSync(pluginPath).sort();
  assert(
    JSON.stringify(topEntries) === JSON.stringify(['admin', 'includes', 'onroute-transfer-rates.php']),
    'Paquete de producción instalado contiene únicamente admin/, includes/ y onroute-transfer-rates.php (sin tests/): ' + topEntries.join(', ')
  );
  const importerPhp = fs.readFileSync(path.join(pluginPath, 'includes/class-importer.php'), 'utf8');
  assert(!importerPhp.includes('DELETE FROM'), 'Flujo de importación en producción carece de borrado destructivo del historial');

  const chrome = spawn(CHROME_BIN, [
    '--headless=new',
    `--remote-debugging-port=${CDP_PORT}`,
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--window-size=1360,960',
    '--user-data-dir=/tmp/onroute-wp-chrome-' + process.pid,
    'about:blank',
  ], { stdio: 'ignore' });

  let conn;
  try {
    const wsUrl = await waitForBrowserWs(CDP_PORT);
    conn = new CDPConn(wsUrl);
    await conn.ready();

    const admin1 = await createIsolatedPage(conn);
    const admin2 = await createIsolatedPage(conn);
    const editor1 = await createIsolatedPage(conn);
    const publicPage = await createIsolatedPage(conn);

    // ── PRUEBA 1 (Paso 1): Activar plugin desde wp-admin, importar v1, verificar 70/4,900/4,467/433 y paridad exacta ──
    await wpLogin(admin1, 'admin1', 'AdminPass123!');
    await admin1.goto(WP_URL + '/wp-admin/plugins.php');
    await admin1.waitFor(`Boolean(document.querySelector('tr[data-slug="onroute-mexico-tabulador-de-traslados"], tr[data-plugin*="onroute-transfer-rates"]'))`);

    const activateHref = await admin1.eval(`(() => {
      const row = document.querySelector('tr[data-plugin*="onroute-transfer-rates"]');
      const link = row && row.querySelector('.activate a');
      return link ? link.href : null;
    })()`);
    assert(Boolean(activateHref), 'Plugin visible en wp-admin/plugins.php listo para activar');
    await admin1.goto(activateHref);
    await admin1.waitFor(`Boolean(document.querySelector('tr[data-plugin*="onroute-transfer-rates"] .deactivate a'))`);
    assert(true, 'Plugin activado correctamente desde wp-admin/plugins.php');

    // Abrir Tabulador Traslados en wp-admin e importar v1 desde el botón de la UI
    await admin1.goto(WP_URL + '/wp-admin/admin.php?page=onroute-transfer-rates');
    await admin1.waitFor(`!document.getElementById('or-init-banner').hidden`);
    await admin1.eval(`document.getElementById('or-run-import').click()`);
    await admin1.waitFor(`document.getElementById('or-rev-badge').textContent.includes('Publicado v1')`);
    const v1Badge = await admin1.eval(`document.getElementById('or-rev-badge').textContent`);
    assert(v1Badge.includes('Publicado v1') && v1Badge.includes('4,467'), 'Importación v1 completada desde wp-admin (' + v1Badge + ')');

    // Verificar 70 zonas, 4,900 tarifas base, 4,467 cotizables, 433 bloqueadas y paridad 1:1 con price-matrix.js
    const pubV1 = await (await fetch(WP_URL + '/wp-json/onroute-rates/v1/public/matrix')).json();
    assert(pubV1.status === 'active' && pubV1.version === 1, 'Endpoint público /wp-json/onroute-rates/v1/public/matrix devuelve v1 activa');
    assert(pubV1.quotable_count === 4467 && pubV1.blocked_count === 433, `Conteos exactos en endpoint: ${pubV1.quotable_count} cotizables / ${pubV1.blocked_count} bloqueadas`);

    const pmRaw = fs.readFileSync(path.join(REPO_ROOT, 'shared/price-matrix.js'), 'utf8').trim();
    const pmJs = JSON.parse(pmRaw.replace(/^window\.PRICE_MATRIX\s*=\s*/, '').replace(/;$/, ''));
    let diffs = 0;
    for (const [o, dests] of Object.entries(pmJs)) {
      if (Object.keys(dests).length !== Object.keys(pubV1.matrix[o] || {}).length) diffs++;
      for (const [d, val] of Object.entries(dests)) {
        if (pubV1.matrix[o]?.[d] !== val) diffs++;
      }
    }
    assert(diffs === 0, 'Paridad 1:1 exacta (0 diferencias en 4,900 pares) entre endpoint WordPress v1 y cotizador actual');

    // Comprobar que reimportar (incluso enviando force:true) devuelve 409 y no borra historial
    const reimpStatus = await admin1.eval(`(async () => {
      const r = await fetch(window.ONROUTE_TR_CONFIG.restBase + '/admin/import', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-WP-Nonce': window.ONROUTE_TR_CONFIG.nonce },
        body: JSON.stringify({ force: true }),
      });
      return { status: r.status, body: await r.json() };
    })()`);
    assert(reimpStatus.status === 409 && reimpStatus.body.code === 'already_imported', 'Reimportación con force=true rechazada con 409 already_imported en WordPress real');

    // Verificar Paso 1 en sitio público: el cotizador actual (price-matrix.js) sigue intacto mientras v1 ya está lista
    await publicPage.goto(WP_URL + '/step1-check.html');
    const step1Check = await publicPage.eval(`({
      hasStaticMatrix: Boolean(window.PRICE_MATRIX && window.PRICE_MATRIX['Aeropuerto de Tulum']),
      tqoToCentro: window.PRICE_MATRIX?.['Aeropuerto de Tulum']?.['Centro Tulum'],
    })`);
    assert(step1Check.hasStaticMatrix && step1Check.tqoToCentro === 900, 'Paso 1: cotizador actual sigue operando con price-matrix.js ($900) mientras v1 está activa en WordPress');

    // ── PRUEBA 4: Permisos con Editor en WordPress real ──
    await wpLogin(editor1, 'editor1', 'EditorPass123!');
    await editor1.goto(WP_URL + '/wp-admin/admin.php?page=onroute-transfer-rates');
    const editorPageDenied = await editor1.eval(`!document.getElementById('onroute-rates-app')`);
    assert(editorPageDenied, 'Cuenta de Editor bloqueada en wp-admin/admin.php?page=onroute-transfer-rates');

    await editor1.goto(WP_URL + '/wp-admin/index.php');
    const editorRestChecks = await editor1.eval(`(async () => {
      const nonce = window.wpApiSettings?.nonce || '';
      const call = async (method, path, body) => {
        const r = await fetch('/wp-json/onroute-rates/v1' + path, {
          method,
          credentials: 'same-origin',
          headers: Object.assign({ 'X-WP-Nonce': nonce }, body ? { 'Content-Type': 'application/json' } : {}),
          body: body ? JSON.stringify(body) : undefined,
        });
        return r.status;
      };
      return {
        bootstrap: await call('GET', '/admin/bootstrap'),
        draft: await call('PUT', '/admin/rates/1/2', { amount: '500' }),
        group: await call('POST', '/admin/groups', { name: 'Ed', action: 'discount', unit: 'percent', value_raw: '5', zone_ids: [] }),
        publish: await call('POST', '/admin/publish', { preview_token: 'abc' }),
        revert: await call('POST', '/admin/revisions/1/revert', {}),
      };
    })()`);
    assert(
      editorRestChecks.bootstrap === 403 &&
      editorRestChecks.draft === 403 &&
      editorRestChecks.group === 403 &&
      editorRestChecks.publish === 403 &&
      editorRestChecks.revert === 403,
      'Cuenta de Editor recibe HTTP 403 en todos los endpoints admin (bootstrap, editar, grupo, publicar, revertir)'
    );

    // ── PRUEBA 5: En wp-admin real, Aeropuerto de Tulum (tabla + mapa + centrado) y asignación simultánea desde 2 sesiones admin ──
    await wpLogin(admin2, 'admin2', 'AdminPass123!');
    await admin2.goto(WP_URL + '/wp-admin/admin.php?page=onroute-transfer-rates');
    await admin2.waitFor(`document.querySelectorAll('#or-svg polygon[data-zone]').length === 70`);

    // Seleccionar Aeropuerto de Tulum desde la tabla (página 2) y desde el mapa (con filtro activo)
    const tqoWpCheck = await admin1.eval(`(() => {
      // 1) Selección desde la tabla (ir a página 2 y pulsar botón de fila 14)
      document.getElementById('or-overview').click();
      const overviewScale = Number(document.getElementById('or-svg').dataset.cameraScale);
      document.getElementById('or-next').click();
      const rowBtn = document.querySelector('#or-rows tr[data-dest="14"] button.or-rate');
      rowBtn.click();
      const fromTable = {
        active: document.querySelector('#or-rows tr.or-active')?.dataset.dest,
        cameraZone: document.getElementById('or-svg').dataset.cameraZone,
        scale: Number(document.getElementById('or-svg').dataset.cameraScale),
      };

      // 2) Cambiar a otro destino + activar filtro que oculte TQO + clic directo en polígono 14 del mapa
      document.getElementById('or-prev').click();
      document.querySelector('#or-rows tr[data-dest="0"] button.or-rate').click();
      const search = document.getElementById('or-search');
      search.value = 'Bacalar';
      search.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('#or-svg polygon[data-zone="14"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
      const fromMap = {
        searchCleared: search.value === '',
        pageInfo: document.getElementById('or-page-info').textContent,
        active: document.querySelector('#or-rows tr.or-active')?.dataset.dest,
        cameraZone: document.getElementById('or-svg').dataset.cameraZone,
        scale: Number(document.getElementById('or-svg').dataset.cameraScale),
      };
      return { overviewScale, fromTable, fromMap };
    })()`);

    assert(
      tqoWpCheck.fromTable.active === '14' && tqoWpCheck.fromTable.cameraZone === 'Aeropuerto de Tulum' && tqoWpCheck.fromTable.scale > tqoWpCheck.overviewScale * 5,
      `En wp-admin real, elegir Aeropuerto de Tulum en tabla selecciona fila y centra/acerca cámara (scale=${tqoWpCheck.fromTable.scale})`
    );
    assert(
      tqoWpCheck.fromMap.searchCleared && tqoWpCheck.fromMap.active === '14' && tqoWpCheck.fromMap.cameraZone === 'Aeropuerto de Tulum' && tqoWpCheck.fromMap.scale > tqoWpCheck.overviewScale * 5,
      `En wp-admin real, clic en polígono Aeropuerto de Tulum limpia búsqueda, salta a ${tqoWpCheck.fromMap.pageInfo}, marca fila y centra cámara`
    );

    // Asignación simultánea real desde las 2 sesiones de administrador en WordPress
    const tqoZoneId = await admin1.eval(`(async () => {
      const r = await fetch(window.ONROUTE_TR_CONFIG.restBase + '/admin/bootstrap', { credentials: 'same-origin', headers: { 'X-WP-Nonce': window.ONROUTE_TR_CONFIG.nonce } });
      const b = await r.json();
      return b.zone_ids[b.names.indexOf('Aeropuerto de Tulum')];
    })()`);

    const [conc1, conc2] = await Promise.all([
      admin1.eval(`(async () => {
        const r = await fetch(window.ONROUTE_TR_CONFIG.restBase + '/admin/groups', {
          method: 'POST', credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json', 'X-WP-Nonce': window.ONROUTE_TR_CONFIG.nonce },
          body: JSON.stringify({ name: 'WP Grupo Admin 1', action: 'discount', unit: 'percent', value_raw: '5', zone_ids: [${tqoZoneId}] }),
        });
        return { status: r.status, body: await r.json() };
      })()`),
      admin2.eval(`(async () => {
        const r = await fetch(window.ONROUTE_TR_CONFIG.restBase + '/admin/groups', {
          method: 'POST', credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json', 'X-WP-Nonce': window.ONROUTE_TR_CONFIG.nonce },
          body: JSON.stringify({ name: 'WP Grupo Admin 2', action: 'discount', unit: 'percent', value_raw: '5', zone_ids: [${tqoZoneId}] }),
        });
        return { status: r.status, body: await r.json() };
      })()`),
    ]);

    const cStatuses = [conc1.status, conc2.status].sort();
    const cLoser = conc1.status === 409 ? conc1 : conc2;
    const cWinner = conc1.status === 201 ? conc1 : conc2;
    assert(
      cStatuses[0] === 201 && cStatuses[1] === 409 && cLoser.body.code === 'zone_already_assigned' && cLoser.body.message.includes(cWinner.body.group.name),
      `Sesiones simultáneas en WordPress real: 1 guardada (201, ${cWinner.body.group.name}) y 1 rechazada (409, nombra al dueño)`
    );

    // Eliminar grupo ganador para limpiar borrador antes de Prueba 2
    await admin1.eval(`fetch(window.ONROUTE_TR_CONFIG.restBase + '/admin/groups/${cWinner.body.group.id}', { method: 'DELETE', credentials: 'same-origin', headers: { 'X-WP-Nonce': window.ONROUTE_TR_CONFIG.nonce } })`);

    // ── PRUEBA 2: Dos sesiones admin -> previsualización en Admin 1, cambio en Admin 2, confirmar en Admin 1 -> HTTP 409 ──
    await admin1.goto(WP_URL + '/wp-admin/admin.php?page=onroute-transfer-rates');
    await admin1.waitFor(`document.querySelectorAll('#or-svg polygon[data-zone]').length === 70`);

    // Admin 1 cambia borrador Centro Tulum -> Aeropuerto de Tulum a $950 y abre previsualización
    const idsMap = await admin1.eval(`(async () => {
      const r = await fetch(window.ONROUTE_TR_CONFIG.restBase + '/admin/bootstrap', { credentials: 'same-origin', headers: { 'X-WP-Nonce': window.ONROUTE_TR_CONFIG.nonce } });
      const b = await r.json();
      return {
        tqo: b.zone_ids[b.names.indexOf('Aeropuerto de Tulum')],
        centro: b.zone_ids[b.names.indexOf('Centro Tulum')],
      };
    })()`);

    await admin1.eval(`(async () => {
      await fetch(window.ONROUTE_TR_CONFIG.restBase + '/admin/rates/${idsMap.tqo}/${idsMap.centro}', {
        method: 'PUT', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-WP-Nonce': window.ONROUTE_TR_CONFIG.nonce },
        body: JSON.stringify({ amount: '950' }),
      });
      document.getElementById('or-open-publish').click();
    })()`);
    await admin1.waitFor(`!document.getElementById('or-publish-confirm').disabled`);

    // Admin 2 modifica la misma tarifa a $975 mientras el modal de Admin 1 sigue abierto
    await admin2.eval(`fetch(window.ONROUTE_TR_CONFIG.restBase + '/admin/rates/${idsMap.tqo}/${idsMap.centro}', {
      method: 'PUT', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-WP-Nonce': window.ONROUTE_TR_CONFIG.nonce },
      body: JSON.stringify({ amount: '975' }),
    })`);

    // Admin 1 pulsa Publicar ahora -> debe recibir 409 y pedir nueva previsualización
    await admin1.eval(`document.getElementById('or-publish-confirm').click()`);
    await admin1.waitFor(`!document.getElementById('or-publish-error').hidden && !document.getElementById('or-publish-refresh').hidden`);
    const staleMsg = await admin1.eval(`document.getElementById('or-publish-error').textContent`);
    assert(staleMsg.includes('previsualización'), 'Admin 1 recibió 409 al confirmar con borrador modificado por Admin 2: ' + staleMsg);

    const pubStillV1 = await (await fetch(WP_URL + '/wp-json/onroute-rates/v1/public/matrix')).json();
    assert(pubStillV1.version === 1 && pubStillV1.matrix['Aeropuerto de Tulum']['Centro Tulum'] === 900, 'Tras 409, la revisión pública v1 ($900) sigue activa sin cambios');

    // Admin 1 pulsa "Actualizar previsualización" y vuelve a confirmar -> publica v2 con $975
    await admin1.eval(`document.getElementById('or-publish-refresh').click()`);
    await admin1.waitFor(`!document.getElementById('or-publish-confirm').disabled && document.getElementById('or-publish-error').hidden`);
    await admin1.eval(`document.getElementById('or-publish-confirm').click()`);
    await admin1.waitFor(`document.getElementById('or-publish-modal').hidden`);

    const pubAfterFresh = await (await fetch(WP_URL + '/wp-json/onroute-rates/v1/public/matrix')).json();
    assert(pubAfterFresh.version === 2 && pubAfterFresh.matrix['Aeropuerto de Tulum']['Centro Tulum'] === 975, 'Nueva previsualización permitió publicar v2 ($975) correctamente');

    // Revertir a v1 y restaurar borrador a v1 antes de ensayar Paso 2 limpio
    await admin1.eval(`(async () => {
      const revs = await (await fetch(window.ONROUTE_TR_CONFIG.restBase + '/admin/revisions', { credentials: 'same-origin', headers: { 'X-WP-Nonce': window.ONROUTE_TR_CONFIG.nonce } })).json();
      const v1 = revs.revisions.find(r => r.version_number === 1);
      await fetch(window.ONROUTE_TR_CONFIG.restBase + '/admin/revisions/' + v1.id + '/revert', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-WP-Nonce': window.ONROUTE_TR_CONFIG.nonce }, body: '{}' });
      await fetch(window.ONROUTE_TR_CONFIG.restBase + '/admin/revisions/' + v1.id + '/restore-draft', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-WP-Nonce': window.ONROUTE_TR_CONFIG.nonce }, body: '{}' });
    })()`);

    // ── PRUEBA 6 (Paso 2): Desplegar recursos v2 en rutas distintas + index.html al final, verificar $900, cruzar $1,400, publicar y revertir a v1 conservando borrador ──
    for (const rel of ['shared/published-rates.v2.js', 'shared/fx.v2.js', 'shared/quoter.v2.jsx', 'variations/v3-dense.v2.jsx', 'index.html']) {
      fs.copyFileSync(path.join(REPO_ROOT, rel), path.join(WP_ROOT, rel));
    }

    await publicPage.goto(WP_URL + '/step2-check.html');
    const step2V1 = await publicPage.eval(`(async () => {
      const st = await window.OnRoutePublishedRates.load(true);
      return {
        verified: st.verified,
        tqoCentro: window.OnRoutePublishedRates.quoteRoute('Aeropuerto de Tulum', 'Centro Tulum'),
        pdcCentro: window.OnRoutePublishedRates.quoteRoute('Playa del Carmen Centro', 'Centro Tulum'),
      };
    })()`);
    assert(step2V1.verified && step2V1.tqoCentro.quotable && step2V1.tqoCentro.priceMXN === 900, 'Paso 2: cotizador público verificado devuelve Aeropuerto de Tulum → Centro Tulum = $900 MXN');
    assert(step2V1.pdcCentro.quotable === false && step2V1.pdcCentro.reason === 'below_outside_minimum', 'Paso 2: Playa del Carmen Centro → Centro Tulum inicialmente bloqueada (< $1,400)');

    // En wp-admin, crear grupo +10% en Centro Tulum para cruzar $1,400 ($1,300 -> $1,430)
    await admin1.goto(WP_URL + '/wp-admin/admin.php?page=onroute-transfer-rates');
    await admin1.waitFor(`document.querySelectorAll('#or-svg polygon[data-zone]').length === 70`);
    await admin1.eval(`(async () => {
      await fetch(window.ONROUTE_TR_CONFIG.restBase + '/admin/groups', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-WP-Nonce': window.ONROUTE_TR_CONFIG.nonce },
        body: JSON.stringify({ name: 'Cruce 1400 WP', action: 'increase', unit: 'percent', value_raw: '10', zone_ids: [${idsMap.centro}] }),
      });
      document.getElementById('or-open-publish').click();
    })()`);
    await admin1.waitFor(`!document.getElementById('or-publish-confirm').disabled`);
    const availModalText = await admin1.eval(`document.getElementById('or-publish-availability').textContent`);
    assert(availModalText.includes('Playa del Carmen Centro → Centro Tulum'), 'Panel en wp-admin anticipa la habilitación de Playa del Carmen Centro → Centro Tulum al cruzar $1,400');

    await admin1.eval(`document.getElementById('or-publish-confirm').click()`);
    await admin1.waitFor(`document.getElementById('or-publish-modal').hidden`);

    // Cotizador público refleja el cambio tras publicar
    const step2AfterPub = await publicPage.eval(`(async () => {
      await window.OnRoutePublishedRates.load(true);
      return {
        tqoCentro: window.OnRoutePublishedRates.quoteRoute('Aeropuerto de Tulum', 'Centro Tulum'),
        pdcCentro: window.OnRoutePublishedRates.quoteRoute('Playa del Carmen Centro', 'Centro Tulum'),
      };
    })()`);
    assert(step2AfterPub.tqoCentro.priceMXN === 990 && step2AfterPub.pdcCentro.quotable && step2AfterPub.pdcCentro.priceMXN === 1430, 'Tras publicar en WordPress, cotizador refleja TQO→Centro $990 y habilita PDC→Centro $1,430');

    // Volver a v1 desde Historial en wp-admin -> restaura $900 y bloquea PDC→Centro, conservando borrador de trabajo
    await admin1.eval(`document.getElementById('or-history-view').click()`);
    await admin1.waitFor(`document.querySelectorAll('#or-history-rows tr[data-revision-id]').length >= 3`);
    await admin1.eval(`(() => {
      const rows = [...document.querySelectorAll('#or-history-rows tr[data-revision-id]')];
      const v1Row = rows.find(tr => tr.cells[0].textContent.startsWith('v1'));
      v1Row.querySelector('button[data-action="revert"]').click();
    })()`);
    await admin1.waitFor(`document.getElementById('or-global-feedback').textContent.includes('revertido a v1')`);

    const draftPreservedCount = await admin1.eval(`document.getElementById('or-group-pick').options.length - 1`);
    assert(draftPreservedCount === 1, 'Volver a v1 en WordPress conservó el grupo en el borrador de trabajo');

    const step2AfterRevert = await publicPage.eval(`(async () => {
      await window.OnRoutePublishedRates.load(true);
      return {
        tqoCentro: window.OnRoutePublishedRates.quoteRoute('Aeropuerto de Tulum', 'Centro Tulum'),
        pdcCentro: window.OnRoutePublishedRates.quoteRoute('Playa del Carmen Centro', 'Centro Tulum'),
      };
    })()`);
    assert(step2AfterRevert.tqoCentro.priceMXN === 900 && step2AfterRevert.pdcCentro.quotable === false, 'Tras volver a v1, cotizador restaura TQO→Centro $900 y bloquea PDC→Centro');

    // ── PRUEBA 3: Respuestas fuera de orden (v2 $975 vs v1 $900 tardía, error tardío, y fallo vigente -> asistida) ──
    const oooWp = await publicPage.eval(`(async () => {
      const makePayload = (version, price) => ({
        status: 'active', revision_id: version, version, published_at: '2026-12-19 00:00:00',
        checksum: String(version).repeat(64).slice(0, 64), minimum_outside_tulum_mxn: 1400,
        tulum_base_zones: ['Aeropuerto de Tulum', 'Centro Tulum'],
        matrix: { 'Aeropuerto de Tulum': { 'Centro Tulum': price } },
      });
      const def = () => { let res, rej; const p = new Promise((a, b) => { res = a; rej = b; }); return { p, res, rej }; };
      const orig = window.fetch;
      try {
        const d1 = def(), d2 = def(); let n = 0;
        window.fetch = () => (++n === 1 ? d1.p : d2.p);
        const p1 = window.OnRoutePublishedRates.load(true);
        const p2 = window.OnRoutePublishedRates.load(true);
        d2.res({ ok: true, status: 200, json: async () => makePayload(2, 975) });
        await p2;
        d1.res({ ok: true, status: 200, json: async () => makePayload(1, 900) });
        await p1;
        const afterLateV1 = window.OnRoutePublishedRates.quoteRoute('Aeropuerto de Tulum', 'Centro Tulum');

        const d3 = def(), d4 = def(); n = 0;
        window.fetch = () => (++n === 1 ? d3.p : d4.p);
        const p3 = window.OnRoutePublishedRates.load(true);
        const p4 = window.OnRoutePublishedRates.load(true);
        d4.res({ ok: true, status: 200, json: async () => makePayload(2, 975) });
        await p4;
        d3.rej(new Error('Late error'));
        await p3;
        const afterLateErr = window.OnRoutePublishedRates.quoteRoute('Aeropuerto de Tulum', 'Centro Tulum');

        window.fetch = () => Promise.reject(new Error('Current down'));
        const stFail = await window.OnRoutePublishedRates.load(true);
        const afterFail = window.OnRoutePublishedRates.quoteRoute('Aeropuerto de Tulum', 'Centro Tulum');
        return { afterLateV1, afterLateErr, stFailVerified: stFail.verified, afterFail };
      } finally {
        window.fetch = orig;
      }
    })()`);
    assert(oooWp.afterLateV1.version === 2 && oooWp.afterLateV1.priceMXN === 975, 'Fuera de orden en WordPress real: v1 ($900) tardía descartada, conserva v2 ($975)');
    assert(oooWp.afterLateErr.version === 2 && oooWp.afterLateErr.priceMXN === 975, 'Error tardío descartado, conserva v2 ($975)');
    assert(oooWp.stFailVerified === false && oooWp.afterFail.reason === 'unverified', 'Fallo de solicitud vigente deriva a cotización asistida');

    console.log('=== TODAS LAS PRUEBAS DE ACEPTACIÓN EN WORDPRESS REAL PASARON ===');
  } finally {
    if (conn) conn.close();
    chrome.kill('SIGTERM');
  }
}

run().catch((err) => {
  console.error('[WP REAL E2E ERROR]', err);
  process.exit(1);
});
