# Despliegue y restauración — Sincronización de Portada, Guía, `llms.txt` y FX unificado (v1.2.0)

## Resumen de arquitectura

Las tres superficies públicas y el cotizador consumen exactamente:
1. La **revisión publicada verificada en WordPress** (`wp_onroute_tr_state.active_revision_id`) — los precios en **MXN** del Tabulador son la tarifa oficial.
2. La **configuración única de rutas y grupos** (`wp-plugins/onroute-transfer-rates/includes/public-routes-config.json`).
3. La **fuente única de tipo de cambio USD/MXN** (`OnRoute_TR_FX` en WordPress, expuesta en `/wp-json/onroute-rates/v1/public/matrix` bajo `fx` y en `/wp-json/onroute-rates/v1/public/fx`).

### Reglas de tipo de cambio unificado (`OnRoute_TR_FX`, no bloqueante)
- **Ejecución no bloqueante:** las lecturas públicas (`/wp-json/onroute-rates/v1/public/matrix`, `/wp-json/onroute-rates/v1/public/fx`, `/guia-traslados-riviera-maya.html` y `/llms.txt`) **nunca** hacen peticiones HTTP síncronas a proveedores FX. Responden de inmediato con los precios oficiales en MXN y disparan la actualización del tipo de cambio en segundo plano mediante un worker interno firmado con candado anti-estampida (`/index.php?onroute_tr_bg_fx=1&token=...`, `blocking=false`) y respaldo duradero en WP-Cron (`onroute_tr_fx_refresh_event` + refresco periódico horario `onroute_tr_fx_periodic_refresh`), de modo que proveedores FX lentos o caídos jamás bloquean el cotizador ni provocan «Cotización asistida».
- **Cálculo:** conserva el margen cambiario de `$1.50 MXN` (`effective_rate = max(10, spot - 1.50)`) y redondeo al dólar superior (`ceil(mxn / effective_rate)`), idéntico en el cotizador (`shared/quoter.v3.jsx`), tarjetas y WhatsApp (`shared/fx.v3.js` + `variations/v3-dense.v3.jsx`), Guía HTML + JSON-LD y `llms.txt`.
- **Fecha visible:** toda superficie que muestre referencia en USD muestra también la fecha real del tipo de cambio (`fetched_at_iso` / hora Cancún).
- **Respaldo mientras actualiza o ante caída de proveedor:**
  - Si existe una cotización válida previa en WordPress (`onroute_tr_fx_state`), todas las superficies usan inmediatamente ese **último tipo de cambio válido con su fecha original** (`status: "stale_fallback"` si venció el TTL o falló el proveedor).
  - Si **no existe ninguna cotización válida previa**, todas las superficies muestran **únicamente MXN** (`available: false`), sin inventar ningún tipo de cambio fijo.
- **Caché y `ETag`:** al completarse la actualización en segundo plano con una nueva tasa válida, `OnRoute_TR_Publisher::resync_active_revision_caches()` regenera atómicamente las cachés de matriz, guía y `llms.txt` y rota sus `ETag` (vinculados a `fx_fingerprint`) aunque la revisión de tarifas en MXN siga siendo la misma.

---

## Protección de `/guia-traslados-riviera-maya.html` y `/llms.txt` durante el despliegue

En `.cpanel.yml`, el paso previo a publicar `index.html` ejecuta:

```bash
/bin/bash scripts/deploy-switch-public-surfaces.sh "$DEPLOYPATH"
```

Secuencia exacta del script:
1. **Registro del estado previo de cada intento (`static` vs `dynamic`):**
   - Justo antes de cada intento, detecta independientemente si `public_html/guia-traslados-riviera-maya.html` y `public_html/llms.txt` existen como archivos estáticos o ya son respuestas dinámicas de WordPress.
2. **Verificación previa por HTTP (antes de tocar archivos en `public_html`):**
   - Consulta `GET <SITE_URL>/wp-json/onroute-rates/v1/public/matrix` (exige HTTP `200`, `status: "active"`, `route_catalog.homepage_cards` y tarifas efectivas).
   - Consulta `GET <SITE_URL>/index.php?onroute_tr_surface=guide` y `GET <SITE_URL>/index.php?onroute_tr_surface=llms` (exige HTTP `200`, `Content-Type` esperado, `X-OnRoute-Rates-Status: active`, misma revisión e importes vigentes).
   - Si el plugin está inactivo (aunque existan los archivos en disco) o sin revisión activa, **aborta con código != 0 sin modificar nada y detiene `.cpanel.yml` antes de copiar `index.html`**.
3. **Respaldo propio del intento + respaldos históricos fuera de `public_html`:**
   - Para cada archivo estático presente antes de este intento, guarda un respaldo fechado propio del intento (`*.<ATTEMPT_ID>.*`) y actualiza el respaldo histórico en `../onroute-backups/public-surfaces/` (siempre fuera de `public_html`). Si las URLs ya eran dinámicas, no crea ni toca archivos estáticos y conserva intactos los respaldos históricos para recuperación manual.
4. **Cambio y verificación posterior sobre las URLs reales:**
   - Retira únicamente los archivos estáticos que existían antes de este intento y registra explícitamente cuáles retiró (`REMOVED_GUIDE`, `REMOVED_LLMS`).
   - Verifica por HTTP `GET <SITE_URL>/guia-traslados-riviera-maya.html` (`200`, `text/html`, revisión activa e importes vigentes) y `GET <SITE_URL>/llms.txt` (`200`, `text/plain`, revisión activa e importes vigentes).
   - **Si falla cualquiera de las dos URLs:** restaura **únicamente los archivos que este intento retiró** usando sus propios respaldos (si ambas URLs ya eran dinámicas antes del intento, **no** reescribe ningún archivo estático en `public_html`) y aborta con código `!= 0` antes de copiar el nuevo `index.html`.
5. **Despliegues posteriores:**
   - Como el repositorio ya no versiona copias estáticas de la guía ni de `llms.txt`, un segundo despliegue (exitoso o fallido por un fallo temporal) nunca restaura archivos estáticos antiguos en `public_html`, conserva los respaldos históricos fuera de `public_html` y garantiza que `index.html` solo se publique si ambas URLs fueron verificadas.

---

## Procedimiento de despliegue en producción (requiere aprobación previa)

### Paso A: Actualizar el plugin `onroute-transfer-rates` a `1.2.0`
1. **Respaldar antes de tocar nada:**
   - Comprimir `public_html/wp-content/plugins/onroute-transfer-rates` en `~/backups/onroute-transfer-rates-prev-backup.zip`.
   - Respaldar `public_html/index.html`, `public_html/guia-traslados-riviera-maya.html` y `public_html/llms.txt` en `~/onroute-backups/public-surfaces/`.
2. **Construir el `.zip` limpio de producción:**
   ```bash
   bash tests/transfer-rates/build-plugin-zip.sh /tmp/onroute-transfer-rates-1.2.0.zip
   ```
3. **Instalar el reemplazo en `wp-admin`:**
   - **Plugins → Añadir nuevo → Subir plugin** → seleccionar `onroute-transfer-rates-1.2.0.zip` → **Reemplazar actual con el subido**.
   - Confirmar versión **1.2.0** activa (las tablas InnoDB `wp_onroute_tr_*`, grupos e historial permanecen intactos).
4. **Validar por HTTP antes de ejecutar cPanel:**
   ```bash
   curl -sI https://onroutemx.com/wp-json/onroute-rates/v1/public/matrix
   curl -sI "https://onroutemx.com/index.php?onroute_tr_surface=guide"
   curl -sI "https://onroutemx.com/index.php?onroute_tr_surface=llms"
   ```
   Confirmar HTTP `200`, `X-OnRoute-Rates-Status: active`, `X-OnRoute-Rates-Version` y `X-OnRoute-FX-Rate`.

### Paso B: Desplegar el sitio vía Git/cPanel (`.cpanel.yml`)
1. Fusionar la rama aprobada en `main` y ejecutar **cPanel → Git Version Control → Update from Remote → Deploy HEAD Commit**.
2. `.cpanel.yml` copiará `*.v3.*` (conservando `*.v2.*`), ejecutará `scripts/deploy-switch-public-surfaces.sh "$DEPLOYPATH"` y, solo si pasan todas las verificaciones HTTP, publicará `index.html` como última tarea.
3. Si en el servidor existe caché de página (p. ej. LiteSpeed Cache), verificar que `/guia-traslados-riviera-maya.html` y `/llms.txt` respetan `Cache-Control: no-cache, must-revalidate` y `ETag`.

---

## Procedimiento de restauración / reversión

### A. Reversión de tarifas publicadas (sin despliegue)
- En `wp-admin → Tabulador Traslados → Historial y reversión`, pulsar **Revertir publicación** sobre la revisión deseada.
- Las tres superficies y el cotizador reflejan los importes originales de inmediato (nuevo número de revisión y rotación de `ETag`).

### B. Restauración manual de copias estáticas y portada previa (`2ce03e9`)
1. **Desde el respaldo fuera de `public_html`** (creado automáticamente por `scripts/deploy-switch-public-surfaces.sh`):
   ```bash
   cp -p ~/onroute-backups/public-surfaces/guia-traslados-riviera-maya.html public_html/guia-traslados-riviera-maya.html
   cp -p ~/onroute-backups/public-surfaces/llms.txt public_html/llms.txt
   ```
   *(O desde Git: `git show 2ce03e9:guia-traslados-riviera-maya.html > public_html/guia-traslados-riviera-maya.html` y `git show 2ce03e9:llms.txt > public_html/llms.txt`.)*
2. **Restaurar `index.html` previo (`2ce03e9`):**
   ```bash
   git show 2ce03e9:index.html > public_html/index.html
   ```
   Como `shared/fx.v2.js`, `shared/published-rates.v2.js`, `shared/quoter.v2.jsx` y `variations/v3-dense.v2.jsx` nunca se sobrescriben, la portada vuelve de inmediato a la versión anterior.
3. **Opcional — restaurar el plugin anterior:**
   - Subir `~/backups/onroute-transfer-rates-prev-backup.zip` en **Plugins → Añadir nuevo → Subir plugin → Reemplazar actual con el subido**.
4. Si se revierte por Git/cPanel, ejecutar `git revert` de los commits de la rama en `main` y desplegar.
