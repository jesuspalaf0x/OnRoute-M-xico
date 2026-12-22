/**
 * Validación E2E en WordPress real del Mapa de zonas con capa satelital de Google Maps.
 * - Redacta automáticamente la clave de Google Maps en cualquier registro de salida.
 * - Deshabilita caché del navegador antes de abrir el Tabulador.
 * Verifica:
 * 1. Carga condicional (solo en la pantalla del Tabulador) + capa satelital real HTTP 200 sin RefererNotAllowedMapError.
 * 2. Selección de «Aeropuerto de Tulum» desde la tabla y desde clic real en el mapa (fila verde + centrado automático).
 * 3. Zoom (+ y −), arrastre en dos direcciones y reselección de «Aeropuerto de Tulum» manteniendo alineación exacta.
 * 4. Selección y exclusividad en «Grupos de destinos».
 * 5. Fallback al visor SVG con aviso breve cuando Google Maps no carga.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const WP_URL = process.env.WP_URL || 'http://localhost:18989';
const CDP_PORT = Number(process.env.WP_CDP_PORT || 19289);
const SHOT_DIR = process.env.SHOT_DIR || '/tmp/onroute-wp-gmaps-test/screenshots';
const CHROME_BIN = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

// Leer clave solo para redactarla de cualquier mensaje de consola/red.
let secretKey = '';
try {
  const cfgPath = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../config.js');
  const raw = fs.readFileSync(cfgPath, 'utf8');
  const m = raw.match(/GOOGLE_MAPS_API_KEY\s*=\s*['"]([^'"]+)['"]/);
  if (m) secretKey = m[1];
} catch (_) {}

function redact(text) {
  let out = String(text ?? '');
  if (secretKey) out = out.split(secretKey).join('[REDACTED_GMAPS_KEY]');
  return out.replace(/key=[^&\s"']+/gi, 'key=[REDACTED_GMAPS_KEY]');
}

function assert(cond, msg) {
  if (!cond) {
    console.error('[FAIL]', redact(msg));
    process.exit(1);
  }
  console.log('[PASS]', redact(msg));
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
  throw new Error('Chrome CDP no inició');
}

class CDPConn {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.listeners = new Map();
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      } else if (msg.method) {
        const key = `${msg.sessionId || ''}:${msg.method}`;
        const list = this.listeners.get(key) || [];
        for (const fn of list) fn(msg.params);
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
  on(sessionId, method, fn) {
    const key = `${sessionId || ''}:${method}`;
    if (!this.listeners.has(key)) this.listeners.set(key, []);
    this.listeners.get(key).push(fn);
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

class Page {
  constructor(conn, contextId, targetId, sessionId) {
    this.conn = conn;
    this.contextId = contextId;
    this.targetId = targetId;
    this.sessionId = sessionId;
    this.consoleEvents = [];
    this.responses = [];
  }
  send(method, params = {}) {
    return this.conn.send(method, params, this.sessionId);
  }
  on(method, fn) {
    this.conn.on(this.sessionId, method, fn);
  }
  async goto(url) {
    await this.send('Page.navigate', { url });
    await this.waitForReady();
  }
  async waitForReady(timeoutMs = 20000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      try {
        const rs = await this.eval('document.readyState');
        if (rs === 'complete') {
          await sleep(250);
          return;
        }
      } catch (_) {}
      await sleep(150);
    }
  }
  async waitFor(expr, timeoutMs = 20000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      try {
        const val = await this.eval(expr);
        if (val) return val;
      } catch (_) {}
      await sleep(150);
    }
    throw new Error('Timeout esperando: ' + expr);
  }
  async eval(expr) {
    const res = await this.send('Runtime.evaluate', {
      expression: `(async () => { return (${expr}); })()`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error('Eval error: ' + redact(JSON.stringify(res.exceptionDetails)));
    }
    return res.result?.value;
  }
  async screenshot(filename) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
    const outPath = path.join(SHOT_DIR, filename);
    fs.writeFileSync(outPath, Buffer.from(data, 'base64'));
    return outPath;
  }
  async mouseClick(x, y) {
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await sleep(60);
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await sleep(50);
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  }
  async mouseDrag(x1, y1, x2, y2, steps = 12) {
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x1, y: y1 });
    await sleep(50);
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: x1, y: y1, button: 'left', clickCount: 1 });
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      await this.send('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: x1 + (x2 - x1) * t,
        y: y1 + (y2 - y1) * t,
        buttons: 1,
      });
      await sleep(25);
    }
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x2, y: y2, button: 'left', clickCount: 1 });
  }
}

async function createPage(conn) {
  const { browserContextId } = await conn.send('Target.createBrowserContext');
  const { targetId } = await conn.send('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId } = await conn.send('Target.attachToTarget', { targetId, flatten: true });
  const page = new Page(conn, browserContextId, targetId, sessionId);
  await page.send('Page.enable');
  await page.send('Runtime.enable');
  await page.send('Network.enable');
  await page.send('Network.setCacheDisabled', { cacheDisabled: true });
  await page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 960, deviceScaleFactor: 2, mobile: false });
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.confirm = () => true;' });
  page.on('Network.responseReceived', (p) => {
    page.responses.push({ url: redact(p.response.url), status: p.response.status, mime: p.response.mimeType });
  });
  page.on('Runtime.consoleAPICalled', (p) => {
    if (p.type === 'error' || p.type === 'warning') {
      const text = redact((p.args || []).map((a) => a.value ?? a.description ?? '').join(' '));
      page.consoleEvents.push({ type: p.type, text });
    }
  });
  return page;
}

async function wpLogin(page) {
  await page.goto(WP_URL + '/wp-login.php');
  await page.waitFor(`Boolean(document.getElementById('user_login'))`);
  await page.eval(`(() => {
    document.getElementById('user_login').value = 'admin1';
    document.getElementById('user_pass').value = 'AdminPass123!';
    document.getElementById('wp-submit').click();
  })()`);
  await page.waitFor(`location.pathname.includes('/wp-admin')`);
}

async function run() {
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  const testUrl = WP_URL + '/wp-admin/admin.php?page=onroute-transfer-rates';
  console.log('URL de prueba:', testUrl);

  const chrome = spawn(CHROME_BIN, [
    '--headless=new',
    `--remote-debugging-port=${CDP_PORT}`,
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--window-size=1440,960',
    '--user-data-dir=/tmp/onroute-gmaps-chrome-' + process.pid,
    'about:blank',
  ], { stdio: 'ignore' });

  let conn;
  try {
    const wsUrl = await waitForBrowserWs(CDP_PORT);
    conn = new CDPConn(wsUrl);
    await conn.ready();

    // ── PRUEBA 1: Carga sin caché, capa satelital real debajo de 70 polígonos, 0 RefererNotAllowedMapError ──
    const page = await createPage(conn);
    await wpLogin(page);

    page.responses = [];
    await page.goto(WP_URL + '/wp-admin/index.php');
    await sleep(500);
    const otherAdminMaps = page.responses.filter((r) => r.url.includes('maps.googleapis.com') || r.url.includes('/config.js'));
    assert(otherAdminMaps.length === 0, 'Google Maps y config.js NO se cargan fuera de la pantalla del tabulador');

    page.responses = [];
    page.consoleEvents = [];
    await page.goto(testUrl);
    try {
      await page.waitFor(`document.getElementById('onroute-rates-app')?.onrouteMapDebug?.getEngine() === 'google'`, 15000);
      await page.waitFor(`document.getElementById('onroute-rates-app')?.onrouteMapDebug?.getPolygonsCount() === 70`, 15000);
      await page.waitFor(`document.getElementById('onroute-rates-app')?.onrouteMapDebug?.isTilesLoaded() === true`, 20000);
    } catch (err) {
      const diag = await page.eval(`({
        url: location.href,
        engine: document.getElementById('onroute-rates-app')?.onrouteMapDebug?.getEngine(),
        notice: document.getElementById('or-map-notice')?.textContent,
      })`);
      console.error('[DIAG ON FAIL]', redact(JSON.stringify(diag)), 'CONSOLE:', redact(JSON.stringify(page.consoleEvents)));
      throw err;
    }
    await sleep(1200);

    const satTiles = page.responses.filter((r) =>
      r.status === 200 &&
      /^image\//.test(r.mime || '') &&
      /(?:khms\d*\.googleapis\.com|maps\.googleapis\.com\/maps\/vt|mt\d*\.googleapis\.com)/i.test(r.url)
    );
    const gmapsJs = page.responses.filter((r) => r.url.includes('maps.googleapis.com/maps/api/js') && r.status === 200);
    const cfgJs = page.responses.filter((r) => r.url.includes('/config.js') && r.status === 200);
    const consoleErrors = page.consoleEvents.filter((e) => e.type === 'error');
    const authErrors = page.consoleEvents.filter((e) =>
      /RefererNotAllowed|InvalidKey|ApiNotActivated|BillingNotEnabled|Google Maps JavaScript API error/i.test(e.text)
    );
    console.log('Errores de consola:', JSON.stringify(consoleErrors));
    console.log(`Tiles satelitales HTTP 200 recibidos (carga inicial): ${satTiles.length}`);

    assert(cfgJs.length >= 1, 'config.js existente cargado únicamente en la pantalla del tabulador');
    assert(gmapsJs.length >= 1, 'Google Maps JavaScript API cargado con HTTP 200 (caché deshabilitada)');
    assert(authErrors.length === 0 && consoleErrors.length === 0, 'Consola sin RefererNotAllowedMapError ni errores de Google Maps');
    assert(satTiles.length > 0, `Imágenes satelitales reales de Google Maps cargadas (${satTiles.length} tiles de imagen HTTP 200)`);

    const initState = await page.eval(`(() => {
      const dbg = document.getElementById('onroute-rates-app').onrouteMapDebug;
      return {
        engine: dbg.getEngine(),
        polygons: dbg.getPolygonsCount(),
        noticeHidden: document.getElementById('or-map-notice').hidden,
        svgHidden: getComputedStyle(document.getElementById('or-svg')).display === 'none',
        gmapHidden: getComputedStyle(document.getElementById('or-gmap')).display === 'none',
        cam: dbg.getCamera(),
      };
    })()`);
    assert(
      initState.engine === 'google' && initState.polygons === 70 && initState.noticeHidden && initState.svgHidden && !initState.gmapHidden,
      `Motor activo: Google Maps (${initState.cam.mapType}) con ${initState.polygons} polígonos y visor SVG de respaldo oculto`
    );

    // ── PRUEBA 2: Seleccionar «Aeropuerto de Tulum» desde tabla y después directamente desde el mapa ──
    await page.eval(`document.getElementById('or-overview').click()`);
    await sleep(900);
    const overviewCam = await page.eval(`document.getElementById('onroute-rates-app').onrouteMapDebug.getCamera()`);

    // 2a. Selección desde la tabla (página 2, fila 14)
    await page.eval(`(() => {
      document.getElementById('or-next').click();
      document.querySelector('#or-rows tr[data-dest="14"] button.or-rate').click();
    })()`);
    await sleep(2200);

    const tqoTable = await page.eval(`(() => {
      const dbg = document.getElementById('onroute-rates-app').onrouteMapDebug;
      const cam = dbg.getCamera();
      const tqoGeo = dbg.getZoneGeo(14);
      const activeRow = document.querySelector('#or-rows tr.or-active');
      return {
        activeDest: activeRow ? Number(activeRow.dataset.dest) : -1,
        activeName: activeRow ? activeRow.cells[0].textContent : '',
        cam,
        tqoGeo,
      };
    })()`);

    const dLatTable = Math.abs(tqoTable.cam.lat - tqoTable.tqoGeo.center.lat);
    const dLngTable = Math.abs(tqoTable.cam.lng - tqoTable.tqoGeo.center.lng);
    assert(
      tqoTable.activeDest === 14 &&
      tqoTable.activeName === 'Aeropuerto de Tulum' &&
      tqoTable.cam.zone === 'Aeropuerto de Tulum' &&
      tqoTable.cam.zoom > overviewCam.zoom &&
      dLatTable < 0.03 && dLngTable < 0.03,
      `Tabla → «Aeropuerto de Tulum»: fila verde marcada, cámara centrada (lat=${tqoTable.cam.lat.toFixed(4)}, lng=${tqoTable.cam.lng.toFixed(4)}, zoom=${tqoTable.cam.zoom} vs overview=${overviewCam.zoom})`
    );

    // Captura 1: Encuadre inicial de Aeropuerto de Tulum
    const shotInitial = await page.screenshot('01-aeropuerto-tulum-inicial.png');
    console.log('[EVIDENCE] Captura 1 (encuadre inicial):', shotInitial);

    // 2b. Selección directa desde el mapa (filtrando la tabla primero para ocultar TQO)
    await page.eval(`(() => {
      document.getElementById('or-prev').click();
      document.querySelector('#or-rows tr[data-dest="0"] button.or-rate').click();
      const s = document.getElementById('or-search');
      s.value = 'Bacalar';
      s.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('or-overview').click();
    })()`);
    await sleep(1100);

    const tqoClickPx = await page.eval(`document.getElementById('onroute-rates-app').onrouteMapDebug.getZoneScreenPoint(14)`);
    assert(Boolean(tqoClickPx), 'Coordenada de pantalla proyectada para clic en polígono Aeropuerto de Tulum');
    await page.mouseClick(tqoClickPx.x, tqoClickPx.y);
    await sleep(1800);

    const tqoFromMap = await page.eval(`(() => {
      const dbg = document.getElementById('onroute-rates-app').onrouteMapDebug;
      const activeRow = document.querySelector('#or-rows tr.or-active');
      return {
        searchCleared: document.getElementById('or-search').value === '',
        pageInfo: document.getElementById('or-page-info').textContent,
        activeDest: activeRow ? Number(activeRow.dataset.dest) : -1,
        cam: dbg.getCamera(),
      };
    })()`);
    assert(
      tqoFromMap.searchCleared &&
      tqoFromMap.activeDest === 14 &&
      tqoFromMap.cam.zone === 'Aeropuerto de Tulum' &&
      tqoFromMap.cam.zoom > overviewCam.zoom,
      `Mapa → clic real en polígono «Aeropuerto de Tulum»: limpia búsqueda, salta a ${tqoFromMap.pageInfo}, marca fila verde y centra cámara (zoom ${tqoFromMap.cam.zoom})`
    );

    // ── PRUEBA 3: Acercar y alejar, arrastrar en dos direcciones y volver a seleccionar «Aeropuerto de Tulum» ──
    const baseState = await page.eval(`(() => {
      const dbg = document.getElementById('onroute-rates-app').onrouteMapDebug;
      const rect = document.getElementById('or-gmap').getBoundingClientRect();
      return {
        cam: dbg.getCamera(),
        v0: dbg.getPolygonVertexScreenPoint(14, 0),
        vMid: dbg.getPolygonVertexScreenPoint(14, 5),
        mapCenterPx: { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 },
      };
    })()`);

    // 3a. Acercar (+) y tomar captura tras zoom
    await page.eval(`document.getElementById('or-zoom-in').click()`);
    await sleep(1600);
    const afterZoomIn = await page.eval(`(() => {
      const dbg = document.getElementById('onroute-rates-app').onrouteMapDebug;
      return { cam: dbg.getCamera(), v0: dbg.getPolygonVertexScreenPoint(14, 0), vMid: dbg.getPolygonVertexScreenPoint(14, 5) };
    })()`);
    assert(
      afterZoomIn.cam.zoom === baseState.cam.zoom + 1 &&
      Math.abs(afterZoomIn.v0.lat - baseState.v0.lat) < 1e-9 &&
      Math.abs(afterZoomIn.v0.lng - baseState.v0.lng) < 1e-9,
      `Zoom acercar (+): zoom ${baseState.cam.zoom}→${afterZoomIn.cam.zoom} conservando coordenadas exactas del polígono`
    );

    const shotZoom = await page.screenshot('02-aeropuerto-tulum-zoom.png');
    console.log('[EVIDENCE] Captura 2 (después del zoom):', shotZoom);

    // 3b. Alejar (−) dos veces y volver a acercar una vez para comprobar alejamiento
    await page.eval(`document.getElementById('or-zoom-out').click()`);
    await sleep(800);
    await page.eval(`document.getElementById('or-zoom-out').click()`);
    await sleep(900);
    const afterZoomOut = await page.eval(`document.getElementById('onroute-rates-app').onrouteMapDebug.getCamera()`);
    assert(afterZoomOut.zoom === afterZoomIn.cam.zoom - 2, `Zoom alejar (−): zoom ${afterZoomIn.cam.zoom}→${afterZoomOut.zoom}`);

    // Regresar al nivel de zoom inicial del aeropuerto antes de arrastrar para mantener pista y polígono bien visibles
    await page.eval(`document.getElementById('or-zoom-in').click()`);
    await sleep(1000);
    const preDragCam = await page.eval(`document.getElementById('onroute-rates-app').onrouteMapDebug.getCamera()`);

    // 3c. Arrastrar en 2 direcciones distintas: (1) hacia sureste, (2) hacia noreste
    const cx = baseState.mapCenterPx.x;
    const cy = baseState.mapCenterPx.y;
    await page.mouseDrag(cx, cy, cx + 115, cy + 65);
    await sleep(900);
    const afterDrag1 = await page.eval(`document.getElementById('onroute-rates-app').onrouteMapDebug.getCamera()`);
    assert(
      Math.abs(afterDrag1.lng - preDragCam.lng) > 0.002 && Math.abs(afterDrag1.lat - preDragCam.lat) > 0.001,
      `Arrastre dirección 1 desplazó el mapa (${preDragCam.lat.toFixed(4)},${preDragCam.lng.toFixed(4)} → ${afterDrag1.lat.toFixed(4)},${afterDrag1.lng.toFixed(4)})`
    );

    await page.mouseDrag(cx, cy, cx - 75, cy - 110);
    await sleep(1400);
    const afterDrag2 = await page.eval(`(() => {
      const dbg = document.getElementById('onroute-rates-app').onrouteMapDebug;
      return { cam: dbg.getCamera(), v0: dbg.getPolygonVertexScreenPoint(14, 0), vMid: dbg.getPolygonVertexScreenPoint(14, 5) };
    })()`);
    assert(
      Math.abs(afterDrag2.cam.lng - afterDrag1.lng) > 0.001 &&
      Math.abs(afterDrag2.cam.lat - afterDrag1.lat) > 0.001 &&
      Math.abs(afterDrag2.v0.lat - baseState.v0.lat) < 1e-9 &&
      Math.abs(afterDrag2.v0.lng - baseState.v0.lng) < 1e-9,
      `Arrastre dirección 2 desplazó el mapa (${afterDrag1.lat.toFixed(4)},${afterDrag1.lng.toFixed(4)} → ${afterDrag2.cam.lat.toFixed(4)},${afterDrag2.cam.lng.toFixed(4)}) manteniendo alineación exacta del polígono`
    );

    const shotDrag = await page.screenshot('03-aeropuerto-tulum-arrastre.png');
    console.log('[EVIDENCE] Captura 3 (después de arrastrar en dos direcciones):', shotDrag);

    // 3d. Volver a seleccionar «Aeropuerto de Tulum» -> cámara vuelve a encuadrarlo automáticamente
    await page.eval(`document.querySelector('#or-rows tr[data-dest="14"] button.or-rate').click()`);
    await sleep(1600);
    const afterReselect = await page.eval(`(() => {
      const dbg = document.getElementById('onroute-rates-app').onrouteMapDebug;
      return { cam: dbg.getCamera(), tqoGeo: dbg.getZoneGeo(14) };
    })()`);
    const reLat = Math.abs(afterReselect.cam.lat - afterReselect.tqoGeo.center.lat);
    const reLng = Math.abs(afterReselect.cam.lng - afterReselect.tqoGeo.center.lng);
    assert(
      reLat < 0.03 && reLng < 0.03 &&
      (Math.abs(afterReselect.cam.lat - afterDrag2.cam.lat) > 0.001 || Math.abs(afterReselect.cam.lng - afterDrag2.cam.lng) > 0.001),
      `Al volver a seleccionar «Aeropuerto de Tulum», la cámara reencuadra el polígono (lat=${afterReselect.cam.lat.toFixed(4)}, lng=${afterReselect.cam.lng.toFixed(4)}, zoom=${afterReselect.cam.zoom})`
    );

    // Verificar «Ver A y B» y «Ver todas las zonas»
    await page.eval(`document.getElementById('or-fit').click()`);
    await sleep(900);
    const fitCam = await page.eval(`document.getElementById('onroute-rates-app').onrouteMapDebug.getCamera()`);
    await page.eval(`document.getElementById('or-overview').click()`);
    await sleep(900);
    const allCam = await page.eval(`document.getElementById('onroute-rates-app').onrouteMapDebug.getCamera()`);
    assert(fitCam.zoom >= allCam.zoom, `Ver A y B (zoom ${fitCam.zoom}) y Ver todas las zonas (zoom ${allCam.zoom}) operativos`);

    // ── PRUEBA 4: Repetir selección y exclusividad en «Grupos de destinos» ──
    await page.eval(`document.getElementById('or-groups-view').click()`);
    await sleep(900);
    await page.eval(`(() => {
      const ms = document.getElementById('or-group-search');
      ms.value = 'Aeropuerto de Tulum';
      ms.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await sleep(300);
    await page.eval(`document.querySelector('#or-group-list label[data-zone-idx="14"] input').click()`);
    await sleep(1800);

    const groupCheck = await page.eval(`(() => {
      const dbg = document.getElementById('onroute-rates-app').onrouteMapDebug;
      return {
        checked: document.querySelector('#or-group-list label[data-zone-idx="14"] input')?.checked,
        countText: document.getElementById('or-group-count').textContent,
        cam: dbg.getCamera(),
      };
    })()`);
    assert(
      groupCheck.checked && groupCheck.countText.includes('1 zona') && groupCheck.cam.zone === 'Aeropuerto de Tulum',
      `Grupos de destinos: «Aeropuerto de Tulum» seleccionado y centrado (zoom ${groupCheck.cam.zoom})`
    );

    const shotGroups = await page.screenshot('04-aeropuerto-tulum-grupos.png');
    console.log('[EVIDENCE] Captura 4 (Grupos de destinos):', shotGroups);

    // Guardar grupo y validar exclusividad desde clic en el mapa en un segundo grupo
    await page.eval(`(() => {
      document.getElementById('or-group-name').value = 'Grupo Aeropuerto Satelite';
      document.getElementById('or-group-value').value = '5';
      document.getElementById('or-group-save').click();
    })()`);
    await page.waitFor(`document.getElementById('or-group-status').textContent.includes('Guardado')`, 10000);

    await page.eval(`(() => {
      const pick = document.getElementById('or-group-pick');
      pick.value = '';
      pick.dispatchEvent(new Event('change', { bubbles: true }));
      document.getElementById('or-overview').click();
    })()`);
    await sleep(1000);
    const tqoGroupPx = await page.eval(`document.getElementById('onroute-rates-app').onrouteMapDebug.getZoneScreenPoint(14)`);
    await page.mouseClick(tqoGroupPx.x, tqoGroupPx.y);
    await sleep(500);
    const conflict = await page.eval(`({
      errHidden: document.getElementById('or-group-error').hidden,
      errText: document.getElementById('or-group-error').textContent,
    })`);
    assert(!conflict.errHidden && conflict.errText.includes('Grupo Aeropuerto Satelite'),
      `Grupos (mapa): exclusividad impide reasignar Aeropuerto de Tulum y muestra dueño: ${conflict.errText}`);

    const totalSatTiles = page.responses.filter((r) =>
      r.status === 200 &&
      /^image\//.test(r.mime || '') &&
      /(?:khms\d*\.googleapis\.com|maps\.googleapis\.com\/maps\/vt|mt\d*\.googleapis\.com)/i.test(r.url)
    ).length;
    const finalErrors = page.consoleEvents.filter((e) => e.type === 'error');
    console.log(`Total tiles satelitales HTTP 200 durante la sesión: ${totalSatTiles}`);
    assert(finalErrors.length === 0, 'Cero errores de consola/Google Maps durante todo el flujo');

    // ── PRUEBA 5: Fallback a SVG si Google Maps está bloqueado ──
    const fallbackPage = await createPage(conn);
    await wpLogin(fallbackPage);
    await fallbackPage.send('Network.setBlockedURLs', { urls: ['*maps.googleapis.com*'] });
    await fallbackPage.goto(testUrl);
    await fallbackPage.waitFor(`!document.getElementById('or-map-notice').hidden`, 15000);
    await fallbackPage.waitFor(`document.querySelectorAll('#or-svg polygon[data-zone]').length === 70`, 10000);

    const fbCheck = await fallbackPage.eval(`(() => {
      document.querySelector('#or-svg polygon[data-zone="14"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
      return {
        engine: document.getElementById('or-map').dataset.mapEngine,
        notice: document.getElementById('or-map-notice').textContent,
        svgPolygons: document.querySelectorAll('#or-svg polygon[data-zone]').length,
        activeDest: document.querySelector('#or-rows tr.or-active')?.dataset.dest,
        cameraZone: document.getElementById('or-svg').dataset.cameraZone,
      };
    })()`);
    assert(
      fbCheck.engine === 'svg' &&
      fbCheck.notice.length > 10 &&
      fbCheck.svgPolygons === 70 &&
      fbCheck.activeDest === '14' &&
      fbCheck.cameraZone === 'Aeropuerto de Tulum',
      `Fallback sin Google Maps: muestra aviso («${fbCheck.notice}»), conserva 70 polígonos SVG y selecciona Aeropuerto de Tulum`
    );

    console.log('=== TODAS LAS PRUEBAS DEL MAPA SATELITAL EN WORDPRESS REAL PASARON ===');
  } finally {
    if (conn) conn.close();
    chrome.kill('SIGTERM');
  }
}

run().catch((err) => {
  console.error('[WP GMAPS E2E ERROR]', redact(err?.stack || err));
  process.exit(1);
});
