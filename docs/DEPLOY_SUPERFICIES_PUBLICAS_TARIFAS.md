# Despliegue y reversión — Sincronización de Portada, Guía y `llms.txt` con el Tabulador de Traslados (v1.2.0)

## Resumen de arquitectura

Las tres superficies públicas consumen la misma revisión publicada verificada en WordPress (`wp_onroute_tr_state.active_revision_id`) y la **misma configuración única de rutas y grupos** (`wp-plugins/onroute-transfer-rates/includes/public-routes-config.json`):

1. **Portada (`/`)**:
   - Carga `/shared/published-rates.v3.js`, `/shared/fx.v2.js`, `/shared/quoter.v2.jsx` y `/variations/v3-dense.v3.jsx`.
   - Lee `route_catalog.homepage_cards` y `matrix` desde `GET /wp-json/onroute-rates/v1/public/matrix`.
   - Conecta tanto las tarjetas individuales como las tarjetas de rangos (`Colonia La Veleta / Palmas`, `TQO → Zona Hotelera`, `CUN → Zona Hotelera`), manteniendo coherentes importe MXN, referencia USD y enlace de WhatsApp.
   - Si una ruta está bloqueada o sin precio verificado, muestra **«Cotización asistida»**. Si solo una parte de un grupo es cotizable, calcula el rango de las zonas disponibles e indica explícitamente `Aplica a zonas disponibles (K de N)`.
   - El HTML de respaldo y el JSON-LD de `index.html` ya no contienen precios fijos estáticos.
2. **Guía (`/guia-traslados-riviera-maya.html`)**:
   - Servida dinámicamente por WordPress (`OnRoute_TR_Public_Surfaces`) con los importes en el HTML inicial (sin depender de JavaScript), incluyendo tablas TQO y CUN, textos en español e inglés, datos estructurados JSON-LD (`WebPage.dateModified`, `WebPage.version`, `FAQPage`), revisión activa y fecha real de publicación.
3. **GEO (`/llms.txt`)**:
   - Servido dinámicamente por WordPress como texto Markdown (`Content-Type: text/plain; charset=utf-8`), con enlace a `/guia-traslados-riviera-maya.html` y a la fuente oficial `/wp-json/onroute-rates/v1/public/matrix`, incluyendo revisión activa y fecha real de publicación.

### Caché y sincronización al publicar o revertir

- Al publicar o revertir en `wp-admin → Tabulador Traslados`, `OnRoute_TR_Publisher::write_cache_for_revision()` regenera atómicamente en `wp-content/uploads/onroute-rates/`:
  - `published-matrix.json`
  - `surface-guide.json`
  - `surface-llms.json`
  y solicita la purga en plugins comunes de caché (LiteSpeed Cache, WP Super Cache, W3 Total Cache, WP Rocket) más el hook `onroute_tr_revision_changed`.
- En cada lectura HTTP, `OnRoute_TR_Publisher` verifica `revision_id`, `version_number`, `checksum_sha256`, `published_at` y `catalog_hash` contra la base de datos antes de servir caché.
- Las respuestas de `/wp-json/onroute-rates/v1/public/matrix`, `/guia-traslados-riviera-maya.html` y `/llms.txt` envían `Cache-Control: no-cache, must-revalidate` y `ETag` ligado a `(version, revision_id, checksum, catalog_hash)`. Al publicar o revertir cambia el `ETag` de inmediato, por lo que tanto navegadores con caché normal como sin caché reciben la revisión vigente sin otro despliegue.
- `.cpanel.yml` **no** copia copias estáticas de `guia-traslados-riviera-maya.html` ni `llms.txt` (fueron retiradas del repositorio) y, cuando el plugin `1.2.0` está presente (`includes/class-public-surfaces.php`), elimina cualquier copia estática heredada en `public_html/` para que Apache enrute ambas URLs a WordPress.

---

## Procedimiento de despliegue en producción (requiere aprobación previa)

> **Importante:** Ejecutar primero la actualización del plugin (Paso A) y solo después el despliegue de Git/cPanel (Paso B) para garantizar cero tiempo fuera de servicio.

### Paso A: Actualizar el plugin `onroute-transfer-rates` a `1.2.0`

1. **Respaldar el plugin actual en el servidor:**
   - En cPanel (o terminal), comprimir `public_html/wp-content/plugins/onroute-transfer-rates` fuera de `public_html` (p. ej. `~/backups/onroute-transfer-rates-prev-backup.zip`).
   - Respaldar también los archivos estáticos actuales antes de cambiar: `public_html/index.html`, `public_html/guia-traslados-riviera-maya.html` y `public_html/llms.txt`.
2. **Construir el paquete `.zip` limpio del plugin `1.2.0`:**
   ```bash
   bash tests/transfer-rates/build-plugin-zip.sh /tmp/onroute-transfer-rates-1.2.0.zip
   ```
   Confirmar que contiene únicamente `onroute-transfer-rates.php`, `includes/` (incluyendo `class-public-surfaces.php` y `public-routes-config.json`) y `admin/` (cero archivos `tests/`).
3. **Instalar el reemplazo en `wp-admin`:**
   - Ir a **Plugins → Añadir nuevo → Subir plugin**, seleccionar `onroute-transfer-rates-1.2.0.zip` y pulsar **Reemplazar actual con el subido**.
   - Confirmar en **Plugins** que figura **OnRoute México - Tabulador de Traslados** activo en versión **1.2.0**.
   - Las tablas InnoDB (`wp_onroute_tr_*`), tarifas base, grupos e historial permanecen intactos.
4. **Verificar el endpoint antes del Paso B:**
   ```bash
   curl -sI https://onroutemx.com/wp-json/onroute-rates/v1/public/matrix
   curl -s https://onroutemx.com/wp-json/onroute-rates/v1/public/matrix | head -c 400
   ```
   Confirmar HTTP `200`, `status: "active"`, `route_catalog.homepage_cards` presente y revisión activa intacta.

### Paso B: Desplegar los archivos del sitio vía Git/cPanel (`.cpanel.yml`)

1. Fusionar la rama aprobada a `main` y ejecutar el despliegue en **cPanel → Git Version Control → Update from Remote → Deploy HEAD Commit**.
2. `.cpanel.yml` ejecutará en este orden:
   - Copia `/shared/published-rates.v3.js` y `/variations/v3-dense.v3.jsx` (conservando intactos `*.v2.*` para reversión inmediata).
   - Copia `assets`, `pages`, `uploads`, favicons y plugins auxiliares.
   - Verifica la presencia de `wp-content/plugins/onroute-transfer-rates/includes/class-public-surfaces.php` y elimina las copias estáticas antiguas `$DEPLOYPATH/guia-traslados-riviera-maya.html` y `$DEPLOYPATH/llms.txt`.
   - Publica `index.html` como última tarea.
3. Si el servidor usa LiteSpeed Cache u otro caché de página en cPanel, confirmar que `/guia-traslados-riviera-maya.html` y `/llms.txt` respetan `Cache-Control: no-cache, must-revalidate` (o añadir ambas rutas a la lista de no-cache/purga automática del plugin de caché si estuviera configurado para ignorar cabeceras de origen).

### Verificación posterior al despliegue en producción

1. **Sin JavaScript (curl):**
   ```bash
   curl -i https://onroutemx.com/guia-traslados-riviera-maya.html | head -n 30
   curl -i https://onroutemx.com/llms.txt | head -n 45
   ```
   Confirmar HTTP `200`, `X-OnRoute-Rates-Version`, `ETag`, revisión y fecha real de publicación visibles, y tarifas coincidentes con `/wp-json/onroute-rates/v1/public/matrix`.
2. **Portada en navegador (sin caché y con caché normal):**
   - Abrir `https://onroutemx.com/` y confirmar en Red que cargan `/shared/published-rates.v3.js`, `/variations/v3-dense.v3.jsx` y `200 /wp-json/onroute-rates/v1/public/matrix`.
   - Confirmar que las 8 tarjetas de «Tarifas fijas desde aeropuertos» (incluyendo rangos `La Veleta / Palmas`, `TQO → Zona Hotelera` y `CUN → Zona Hotelera`) coinciden con la matriz, la guía, `llms.txt` y sus enlaces de WhatsApp.

---

## Procedimiento de reversión

### A. Reversión de tarifas publicadas (sin despliegue)
- En `wp-admin → Tabulador Traslados → Historial y reversión`, pulsar **Revertir publicación** sobre la revisión objetivo.
- WordPress crea una nueva revisión activa con los importes originales, actualiza la caché y rota el `ETag`. Las tres superficies (portada, guía y `llms.txt`) y el cotizador reflejan los importes originales de inmediato sin volver a desplegar.

### B. Reversión del cambio de código (volver al estado previo `2ce03e9`)
1. **Restaurar el sitio anterior en `public_html/`:**
   - Restaurar `index.html`, `guia-traslados-riviera-maya.html` y `llms.txt` desde el respaldo previo o desde el commit `2ce03e9`:
     ```bash
     git show 2ce03e9:index.html > public_html/index.html
     git show 2ce03e9:guia-traslados-riviera-maya.html > public_html/guia-traslados-riviera-maya.html
     git show 2ce03e9:llms.txt > public_html/llms.txt
     ```
   - Como los archivos `shared/published-rates.v2.js` y `variations/v3-dense.v2.jsx` permanecen intactos en el servidor, la portada regresa inmediatamente a la versión anterior.
2. **Opcional — restaurar el plugin a la versión previa (`1.1.0` o `1.0.0`):**
   - Subir `onroute-transfer-rates-prev-backup.zip` en **Plugins → Añadir nuevo → Subir plugin → Reemplazar actual con el subido**.
   - Las tarifas base, grupos e historial en MySQL no se ven afectados.
3. Si se revierte vía Git/cPanel, ejecutar `git revert` del commit del cambio en `main` y desplegar en cPanel.
