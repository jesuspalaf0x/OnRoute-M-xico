/**
 * Prueba E2E en Google Chrome real (headless + Chrome DevTools Protocol vía Node 24 WebSocket nativo).
 * Valida:
 *  1) Mapa interactivo (Aeropuerto de Tulum: cursor, hover, clic desde otra página / con filtro activo,
 *     fila marcada en verde, cámara centrada y acercada, arrastre sin clic accidental, zoom, Ver A y B, Ver todas).
 *  2) Grupos (centrado en Aeropuerto de Tulum al añadir, exclusividad visual + servidor, alerta con nombre del grupo dueño).
 *  3) Cruce de $1,400 MXN en modal de previsualización previa a publicar, publicación y sincronización con cotizador público.
 *  4) Reversión pública desde Historial preservando borrador de trabajo + verificación del cotizador público.
 *  5) Fail-safe de cotización asistida cuando el cotizador no puede verificar una revisión vigente.
 */
import { spawn } from 'node:child_process';

const BASE_URL = process.env.ONROUTE_TEST_URL || 'http://127.0.0.1:18923';
const CHROME_BIN = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const CDP_PORT = Number(process.env.ONROUTE_CDP_PORT || 19223);

function assert(cond, msg) {
  if (!cond) {
    console.error('[FAIL]', msg);
    process.exit(1);
  }
  console.log('[PASS]', msg);
}

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForChrome(port) {
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (res.ok) {
        const list = await res.json();
        const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
        if (page) return page.webSocketDebuggerUrl;
      }
    } catch (_) {}
    await sleep(150);
  }
  throw new Error('Chrome DevTools did not start in time');
}

class CDPClient {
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
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expr) {
    const res = await this.send('Runtime.evaluate', {
      expression: `(async () => { return (${expr}); })()`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error('JS eval error: ' + JSON.stringify(res.exceptionDetails));
    }
    return res.result?.value;
  }
  close() {
    try { this.ws.close(); } catch (_) {}
  }
}

async function run() {
  console.log('=== OnRoute Transfer Rates: Headless Chrome E2E Suite ===');

  const chrome = spawn(CHROME_BIN, [
    '--headless=new',
    `--remote-debugging-port=${CDP_PORT}`,
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--window-size=1360,960',
    '--user-data-dir=/tmp/onroute-chrome-profile-' + process.pid,
    'about:blank',
  ], { stdio: 'ignore' });

  let cdp;
  try {
    const wsUrl = await waitForChrome(CDP_PORT);
    cdp = new CDPClient(wsUrl);
    await cdp.ready();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1360, height: 960, deviceScaleFactor: 1, mobile: false });

    // Aceptar automáticamente window.confirm() en el panel admin para probar reversión.
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: 'window.confirm = () => true;',
    });

    // 1. Abrir panel admin del tabulador
    await cdp.send('Page.navigate', { url: BASE_URL + '/admin' });
    for (let i = 0; i < 40; i++) {
      const loaded = await cdp.eval(`document.querySelectorAll('#or-svg polygon[data-zone]').length`);
      if (loaded === 70) break;
      await sleep(150);
    }

    const polyCount = await cdp.eval(`document.querySelectorAll('#or-svg polygon[data-zone]').length`);
    assert(polyCount === 70, 'Mapa SVG renderizó los 70 polígonos de map.geojson');

    const polyCursor = await cdp.eval(`getComputedStyle(document.querySelector('#or-svg polygon[data-zone="14"]')).cursor`);
    assert(polyCursor === 'pointer', 'Cursor de mano (pointer) activo sobre polígonos del mapa');

    // Verificar hover sobre fila previsualiza A -> B
    const hoverOk = await cdp.eval(`(() => {
      const row = document.querySelector('#or-rows tr[data-dest="2"]');
      row.dispatchEvent(new PointerEvent('pointerenter', { bubbles: true, pointerType: 'mouse' }));
      const previewVisible = !document.getElementById('or-preview').hidden;
      const destName = document.getElementById('or-map-destination').textContent;
      row.dispatchEvent(new PointerEvent('pointerleave', { bubbles: true, pointerType: 'mouse' }));
      return { previewVisible, destName };
    })()`);
    assert(hoverOk.previewVisible && hoverOk.destName === 'Centro 2 Tulum', 'Hover sobre fila activa vista previa A → B (' + hoverOk.destName + ')');

    // Tomar escala de vista general antes de elegir Aeropuerto de Tulum
    const overviewScale = await cdp.eval(`(() => {
      document.getElementById('or-overview').click();
      return Number(document.getElementById('or-svg').dataset.cameraScale);
    })()`);
    assert(overviewScale > 0, 'Vista general de todas las zonas calculada (scale=' + overviewScale + ')');

    // 2. Caso de prueba: Aeropuerto de Tulum (índice 14, página 2) con búsqueda activa ocultándolo
    const tqoClick = await cdp.eval(`(() => {
      const search = document.getElementById('or-search');
      search.value = 'Bacalar';
      search.dispatchEvent(new Event('input', { bubbles: true }));
      const filteredBefore = document.querySelectorAll('#or-rows tr[data-dest]').length;

      // Clic directo sobre el polígono de Aeropuerto de Tulum (índice 14)
      const poly = document.querySelector('#or-svg polygon[data-zone="14"]');
      poly.dispatchEvent(new MouseEvent('click', { bubbles: true }));

      const activeRow = document.querySelector('#or-rows tr.or-active');
      const svg = document.getElementById('or-svg');
      return {
        filteredBefore,
        searchAfter: search.value,
        pageInfo: document.getElementById('or-page-info').textContent,
        activeDest: activeRow ? Number(activeRow.dataset.dest) : -1,
        activeText: activeRow ? activeRow.cells[0].textContent : '',
        selectedTitle: document.getElementById('or-selected').textContent,
        basePrice: document.getElementById('or-base').textContent,
        pubPrice: document.getElementById('or-public').textContent,
        cameraZone: svg.dataset.cameraZone,
        cameraScale: Number(svg.dataset.cameraScale),
      };
    })()`);

    assert(tqoClick.filteredBefore === 1 && tqoClick.searchAfter === '', 'Clic en polígono Aeropuerto de Tulum limpió el filtro activo');
    assert(tqoClick.pageInfo.startsWith('9–16'), 'Tabla saltó automáticamente a la página 2 (' + tqoClick.pageInfo + ')');
    assert(tqoClick.activeDest === 14 && tqoClick.activeText === 'Aeropuerto de Tulum', 'Fila de Aeropuerto de Tulum marcada en verde (or-active)');
    assert(tqoClick.cameraZone === 'Aeropuerto de Tulum' && tqoClick.cameraScale > overviewScale * 5, `Cámara centrada y acercada en Aeropuerto de Tulum (scale=${tqoClick.cameraScale} vs overview=${overviewScale})`);
    assert(tqoClick.selectedTitle === 'Centro Tulum → Aeropuerto de Tulum' && tqoClick.basePrice.includes('900'), 'Editor muestra Centro Tulum → Aeropuerto de Tulum ($900)');

    // Verificar "Ver A y B", zoom "+" y arrastre sin disparar clic accidental
    const navMap = await cdp.eval(`(async () => {
      const svg = document.getElementById('or-svg');
      document.getElementById('or-fit').click();
      const fitScale = Number(svg.dataset.cameraScale);
      document.getElementById('or-zoom-in').click();
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const zoomedScale = Number(svg.dataset.cameraScale);
      const xBefore = Number(svg.dataset.cameraX);

      // Arrastre > 5px en el mapa
      svg.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, clientX: 500, clientY: 300 }));
      svg.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, button: 0, pointerId: 1, clientX: 560, clientY: 330 }));
      svg.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, pointerId: 1, clientX: 560, clientY: 330 }));
      // Clic sintético inmediato tras arrastre debe ser suprimido
      document.querySelector('#or-svg polygon[data-zone="0"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

      return {
        fitScale,
        zoomedScale,
        xBefore,
        xAfter: Number(svg.dataset.cameraX),
        selectedAfterDrag: document.getElementById('or-selected').textContent,
      };
    })()`);
    assert(navMap.zoomedScale > navMap.fitScale * 1.2, `Zoom + acerca correctamente (${navMap.fitScale} -> ${navMap.zoomedScale})`);
    assert(navMap.xAfter !== navMap.xBefore, `Arrastre desplaza cámara (${navMap.xBefore} -> ${navMap.xAfter})`);
    assert(navMap.selectedAfterDrag === 'Centro Tulum → Aeropuerto de Tulum', 'Arrastre suprime clic accidental en polígono');

    // 3. Vista Grupos: añadir Aeropuerto de Tulum centra la cámara y guarda grupo en servidor
    const groupFlow = await cdp.eval(`(async () => {
      document.getElementById('or-groups-view').click();
      document.getElementById('or-overview').click();
      const scaleOverview = Number(document.getElementById('or-svg').dataset.cameraScale);

      // Clic en polígono Aeropuerto de Tulum dentro de modo Grupos
      document.querySelector('#or-svg polygon[data-zone="14"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
      const cameraZone = document.getElementById('or-svg').dataset.cameraZone;
      const scaleFocused = Number(document.getElementById('or-svg').dataset.cameraScale);

      document.getElementById('or-group-name').value = 'Aeropuerto Promo E2E';
      document.getElementById('or-group-action').value = 'discount';
      document.getElementById('or-group-unit').value = 'percent';
      document.getElementById('or-group-value').value = '10';
      document.getElementById('or-group-save').click();

      for (let i = 0; i < 30; i++) {
        if (document.getElementById('or-group-status').textContent.includes('Guardado')) break;
        await new Promise((r) => setTimeout(r, 100));
      }

      // Intentar crear un segundo grupo y hacer clic en Aeropuerto de Tulum -> debe mostrar dueño
      const pick = document.getElementById('or-group-pick');
      pick.value = '';
      pick.dispatchEvent(new Event('change', { bubbles: true }));
      document.querySelector('#or-svg polygon[data-zone="14"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
      const conflictMsg = document.getElementById('or-group-error').textContent;

      // Crear segundo grupo +10% sobre Centro Tulum (índice 1) para cruzar umbral $1,400 desde Playa del Carmen Centro ($1,300 -> $1,430)
      document.querySelector('#or-svg polygon[data-zone="1"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
      document.getElementById('or-group-name').value = 'Centro +10% E2E';
      document.getElementById('or-group-action').value = 'increase';
      document.getElementById('or-group-unit').value = 'percent';
      document.getElementById('or-group-value').value = '10';
      document.getElementById('or-group-save').click();
      for (let i = 0; i < 30; i++) {
        if (document.getElementById('or-group-status').textContent.includes('Guardado')) break;
        await new Promise((r) => setTimeout(r, 100));
      }

      return { scaleOverview, cameraZone, scaleFocused, conflictMsg };
    })()`);

    assert(groupFlow.cameraZone === 'Aeropuerto de Tulum' && groupFlow.scaleFocused > groupFlow.scaleOverview * 5, 'En Grupos, seleccionar Aeropuerto de Tulum centra y acerca la cámara');
    assert(groupFlow.conflictMsg.includes('Aeropuerto Promo E2E'), 'En segundo grupo, seleccionar Aeropuerto de Tulum muestra el grupo dueño: ' + groupFlow.conflictMsg);

    // 4. Previsualización de publicación (cambios de disponibilidad en $1,400) y publicación desde la UI
    const publishFlow = await cdp.eval(`(async () => {
      document.getElementById('or-open-publish').click();
      for (let i = 0; i < 30; i++) {
        if (!document.getElementById('or-publish-confirm').disabled) break;
        await new Promise((r) => setTimeout(r, 100));
      }
      const availText = document.getElementById('or-publish-availability').textContent;
      document.getElementById('or-publish-note').value = 'Publicación E2E Chrome';
      document.getElementById('or-publish-confirm').click();
      for (let i = 0; i < 30; i++) {
        if (document.getElementById('or-publish-modal').hidden) break;
        await new Promise((r) => setTimeout(r, 100));
      }
      return {
        availText,
        revBadge: document.getElementById('or-rev-badge').textContent,
      };
    })()`);

    assert(publishFlow.availText.includes('Playa del Carmen Centro → Centro Tulum'), 'Modal previo a publicar lista ruta habilitada al cruzar $1,400 (Playa del Carmen Centro → Centro Tulum)');
    assert(publishFlow.revBadge.includes('Publicado v2'), 'Publicación desde UI actualizó revisión activa (' + publishFlow.revBadge + ')');

    // 5. Verificar en /public-test que el cotizador público consume exactamente la nueva revisión v2
    await cdp.send('Page.navigate', { url: BASE_URL + '/public-test' });
    await sleep(300);
    const pubCheckV2 = await cdp.eval(`(async () => {
      const st = await window.OnRoutePublishedRates.load(true);
      return {
        verified: st.verified,
        version: st.version,
        centroToTqo: window.OnRoutePublishedRates.quoteRoute('Centro Tulum', 'Aeropuerto de Tulum'),
        tqoToTqo: window.OnRoutePublishedRates.quoteRoute('Aeropuerto de Tulum', 'Aeropuerto de Tulum'),
        pdcToCentro: window.OnRoutePublishedRates.quoteRoute('Playa del Carmen Centro', 'Centro Tulum'),
        fmtHalf: window.OnRoutePublishedRates.formatMXN(58.5),
        rtHalf: window.OnRoutePublishedRates.roundTripAmount(58.5),
      };
    })()`);

    assert(pubCheckV2.verified && pubCheckV2.version === 2, 'Cotizador público lee revisión verificada v2');
    assert(pubCheckV2.centroToTqo.quotable && pubCheckV2.centroToTqo.priceMXN === 810, 'Cotizador público muestra $810 MXN en Centro Tulum → Aeropuerto de Tulum (-10%)');
    assert(pubCheckV2.tqoToTqo.quotable && pubCheckV2.tqoToTqo.priceMXN === 58.5 && pubCheckV2.fmtHalf === '$58.50', 'Cotizador público conserva centavos exactos ($58.50) en misma zona TQO → TQO');
    assert(pubCheckV2.pdcToCentro.quotable && pubCheckV2.pdcToCentro.priceMXN === 1430, 'Cotizador público habilita Playa del Carmen Centro → Centro Tulum ($1,430 >= $1,400)');

    // 6. Volver a /admin -> Historial -> Revertir publicación a v1 (conservando borrador)
    await cdp.send('Page.navigate', { url: BASE_URL + '/admin' });
    for (let i = 0; i < 40; i++) {
      if (await cdp.eval(`document.querySelectorAll('#or-svg polygon[data-zone]').length`) === 70) break;
      await sleep(150);
    }

    const revertFlow = await cdp.eval(`(async () => {
      document.getElementById('or-history-view').click();
      for (let i = 0; i < 30; i++) {
        if (document.querySelectorAll('#or-history-rows tr[data-revision-id]').length >= 2) break;
        await new Promise((r) => setTimeout(r, 100));
      }
      // La fila de v1 es la última
      const rows = [...document.querySelectorAll('#or-history-rows tr[data-revision-id]')];
      const v1Row = rows.find((tr) => tr.cells[0].textContent.startsWith('v1'));
      v1Row.querySelector('button[data-action="revert"]').click();
      for (let i = 0; i < 30; i++) {
        if (document.getElementById('or-rev-badge').textContent.includes('v3')) break;
        await new Promise((r) => setTimeout(r, 100));
      }
      // Comprobar que el borrador sigue teniendo los 2 grupos intactos
      const groupOptions = document.getElementById('or-group-pick').options.length - 1;
      return {
        revBadge: document.getElementById('or-rev-badge').textContent,
        feedback: document.getElementById('or-global-feedback').textContent,
        groupOptions,
      };
    })()`);

    assert(revertFlow.revBadge.includes('Publicado v3'), 'Reversión desde Historial creó revisión activa v3');
    assert(revertFlow.groupOptions === 2, 'Reversión conservó los 2 grupos del borrador de trabajo intactos');

    // 7. Verificar en /public-test que el cotizador regresó a v3 (= v1) y luego probar fail-safe 503 -> cotización asistida
    await cdp.send('Page.navigate', { url: BASE_URL + '/public-test' });
    await sleep(250);
    const pubAfterRevertAndFailSafe = await cdp.eval(`(async () => {
      const st3 = await window.OnRoutePublishedRates.load(true);
      const q3 = window.OnRoutePublishedRates.quoteRoute('Centro Tulum', 'Aeropuerto de Tulum');
      const pdc3 = window.OnRoutePublishedRates.quoteRoute('Playa del Carmen Centro', 'Centro Tulum');

      // Simular endpoint sin revisión activa (503) -> debe derivar a cotización asistida, sin precio viejo
      window.ONROUTE_RATES_ENDPOINT = '/wp-json/onroute-rates/v1/public/matrix?simulate_down=1';
      const stDown = await window.OnRoutePublishedRates.load(true);
      const qDown = window.OnRoutePublishedRates.quoteRoute('Centro Tulum', 'Aeropuerto de Tulum');
      return { st3: { verified: st3.verified, version: st3.version }, q3, pdc3, stDown: { verified: stDown.verified, status: stDown.status }, qDown, priceMatrixAfterDown: window.PRICE_MATRIX };
    })()`);

    assert(pubAfterRevertAndFailSafe.st3.version === 3 && pubAfterRevertAndFailSafe.q3.priceMXN === 900, 'Tras revertir, cotizador público vuelve a $900 en Centro → Aeropuerto de Tulum');
    assert(pubAfterRevertAndFailSafe.pdc3.quotable === false && pubAfterRevertAndFailSafe.pdc3.reason === 'below_outside_minimum', 'Tras revertir, Playa del Carmen Centro → Centro Tulum vuelve a bloquearse (< $1,400)');
    assert(pubAfterRevertAndFailSafe.stDown.verified === false && pubAfterRevertAndFailSafe.qDown.reason === 'unverified' && pubAfterRevertAndFailSafe.priceMatrixAfterDown === null, 'Sin revisión vigente verificable (503), el cotizador limpia matriz y deriva a cotización asistida (cero precios antiguos)');

    // 8. Respuestas fuera de orden en shared/published-rates.js:
    //    a) v2 ($975) llega primero y luego v1 ($900) tardía -> debe conservar v2 ($975)
    //    b) v2 ($975) llega primero y luego error tardío -> debe conservar v2 ($975)
    //    c) falla la solicitud vigente -> verified=false y deriva a cotización asistida
    const outOfOrder = await cdp.eval(`(async () => {
      const makePayload = (version, price) => ({
        status: 'active',
        revision_id: version,
        version,
        published_at: '2026-12-19 00:00:00',
        checksum: String(version).repeat(64).slice(0, 64),
        minimum_outside_tulum_mxn: 1400,
        tulum_base_zones: ['Aeropuerto de Tulum', 'Centro Tulum'],
        matrix: {
          'Aeropuerto de Tulum': { 'Centro Tulum': price },
          'Centro Tulum': { 'Aeropuerto de Tulum': price },
        },
      });

      const deferred = () => {
        let resolve, reject;
        const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
        return { promise, resolve, reject };
      };

      const origFetch = window.fetch;
      try {
        // Caso A: solicitud 1 (v1 $900) lenta, solicitud 2 (v2 $975) rápida
        const d1 = deferred();
        const d2 = deferred();
        let call = 0;
        window.fetch = () => {
          call++;
          const d = call === 1 ? d1 : d2;
          return d.promise;
        };

        const p1 = window.OnRoutePublishedRates.load(true);
        const p2 = window.OnRoutePublishedRates.load(true);

        // Resuelve primero solicitud 2 (v2, $975)
        d2.resolve({ ok: true, status: 200, json: async () => makePayload(2, 975) });
        await p2;
        const afterV2 = window.OnRoutePublishedRates.quoteRoute('Aeropuerto de Tulum', 'Centro Tulum');

        // Ahora llega tarde solicitud 1 (v1, $900) -> debe descartarse
        d1.resolve({ ok: true, status: 200, json: async () => makePayload(1, 900) });
        await p1;
        const afterLateV1 = window.OnRoutePublishedRates.quoteRoute('Aeropuerto de Tulum', 'Centro Tulum');

        // Caso B: solicitud 3 (lenta -> error tardío), solicitud 4 (v2, $975) rápida
        const d3 = deferred();
        const d4 = deferred();
        call = 0;
        window.fetch = () => {
          call++;
          return (call === 1 ? d3 : d4).promise;
        };
        const p3 = window.OnRoutePublishedRates.load(true);
        const p4 = window.OnRoutePublishedRates.load(true);
        d4.resolve({ ok: true, status: 200, json: async () => makePayload(2, 975) });
        await p4;
        // Llega tarde el error de p3 -> debe descartarse y conservar v2 ($975)
        d3.reject(new Error('Late network failure'));
        await p3;
        const afterLateErr = window.OnRoutePublishedRates.quoteRoute('Aeropuerto de Tulum', 'Centro Tulum');

        // Caso C: falla la solicitud vigente -> debe marcar unverified para cotización asistida
        window.fetch = () => Promise.reject(new Error('Current request failed'));
        const stFail = await window.OnRoutePublishedRates.load(true);
        const afterCurrentFail = window.OnRoutePublishedRates.quoteRoute('Aeropuerto de Tulum', 'Centro Tulum');

        return { afterV2, afterLateV1, afterLateErr, stFail: { verified: stFail.verified, status: stFail.status }, afterCurrentFail, matrixAfterFail: window.PRICE_MATRIX };
      } finally {
        window.fetch = origFetch;
      }
    })()`);

    assert(outOfOrder.afterV2.version === 2 && outOfOrder.afterV2.priceMXN === 975, 'Solicitud vigente recibe v2 ($975 MXN)');
    assert(outOfOrder.afterLateV1.version === 2 && outOfOrder.afterLateV1.priceMXN === 975, 'Respuesta tardía fuera de orden (v1 $900) descartada; conserva v2 ($975 MXN)');
    assert(outOfOrder.afterLateErr.version === 2 && outOfOrder.afterLateErr.priceMXN === 975, 'Error tardío de solicitud superada descartado; conserva v2 ($975 MXN)');
    assert(outOfOrder.stFail.verified === false && outOfOrder.afterCurrentFail.reason === 'unverified' && outOfOrder.matrixAfterFail === null, 'Fallo de la solicitud vigente limpia matriz y deriva a cotización asistida');

    console.log('=== ALL HEADLESS CHROME E2E TESTS PASSED ===');
  } finally {
    if (cdp) cdp.close();
    chrome.kill('SIGTERM');
  }
}

run().catch((err) => {
  console.error('[E2E ERROR]', err);
  process.exit(1);
});
