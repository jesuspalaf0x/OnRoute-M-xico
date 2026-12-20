# Procedimiento de despliegue en dos pasos — Tabulador de Traslados (OnRoute México)

Este despliegue está dividido en **dos pasos independientes** (dos commits en la rama `feat/transfer-rates-tabulador`) para activar y verificar el plugin y la revisión inicial `v1` **sin tocar el cotizador público vigente** hasta confirmar que el endpoint responde correctamente.

---

## Paso 1: Instalar y activar el plugin, importar `v1` y validar el endpoint (cotizador actual intacto)

> **Alcance del Commit 1 (`feat: add WordPress transfer rates plugin and two-step deploy config`)**:
> Instala `wp-plugins/onroute-transfer-rates/` (solo `onroute-transfer-rates.php`, `includes/` y `admin/`, excluyendo `tests/`) y actualiza `.cpanel.yml`. **No modifica** `index.html`, `shared/quoter.jsx`, `shared/fx.js` ni `variations/v3-dense.jsx`, por lo que el sitio público sigue operando con `shared/price-matrix.js`.

### Pasos operativos (Paso 1)
1. **Desplegar únicamente el Commit 1** hacia el servidor de WordPress vía Git/cPanel.
2. **Verificar que no existen archivos de prueba en el plugin desplegado**:
   - Confirmar en `public_html/wp-content/plugins/onroute-transfer-rates/` que únicamente existen:
     - `onroute-transfer-rates.php`
     - `includes/`
     - `admin/`
   - Confirmar ausencia de `tests/`.
3. **Activar el plugin en `wp-admin`**:
   - Ir a **Plugins → Plugins instalados** con cuenta de **Administrador**.
   - Activar **OnRoute México - Tabulador de Traslados**.
   - La activación crea las 7 tablas InnoDB (`wp_onroute_tr_*`) y asigna las capacidades separadas (`onroute_rates_view`, `onroute_rates_edit`, `onroute_rates_publish`) únicamente al rol `administrator`.
4. **Ejecutar la importación inicial (`v1`)**:
   - Abrir **Tabulador Traslados** en el menú de `wp-admin` y pulsar **Importar 4,900 tarifas** (o ejecutar `wp onroute-rates import`).
   - Confirmar en el banner superior: `Publicado v1 · 4,467 cotizables`.
   - Confirmar que volver a invocar `POST /wp-json/onroute-rates/v1/admin/import` devuelve `409 already_imported` (sin posibilidad de borrar historial).
5. **Validar el endpoint público mientras el cotizador actual sigue operando**:
   - Consultar `GET https://onroutemx.com/wp-json/onroute-rates/v1/public/matrix` y confirmar:
     - HTTP `200`, `status: "active"`, `version: 1`.
     - `quotable_count: 4467`, `blocked_count: 433`, `minimum_outside_tulum_mxn: 1400`.
     - `matrix["Aeropuerto de Tulum"]["Centro Tulum"] === 900`.
     - Que existe `wp-content/uploads/onroute-rates/published-matrix.json` con el mismo `version` y `checksum`.
   - Verificar en el sitio público que el cotizador actual (`shared/price-matrix.js`) continúa funcionando normalmente sin cambios.

---

## Paso 2: Conectar `index.html`, el cotizador y las tarjetas exactas a WordPress

> **Prerrequisito obligatorio**: Paso 1 verificado con `v1` activa y `GET /wp-json/onroute-rates/v1/public/matrix` respondiendo `200`.
> **Alcance del Commit 2 (`feat: connect public quoter and exact-route cards to verified WP rates`)**:
> Agrega `shared/published-rates.js` y actualiza `index.html`, `shared/quoter.jsx`, `shared/fx.js` y `variations/v3-dense.jsx`.

### Pasos operativos (Paso 2)
1. **Desplegar el Commit 2** hacia `public_html` vía Git/cPanel.
2. **Validar en el sitio público**:
   - Abrir `https://onroutemx.com/` (forzando recarga sin caché) y confirmar en DevTools → Network:
     - Carga `/shared/published-rates.js?v=1` (no `/shared/price-matrix.js`).
     - Solicita `GET /wp-json/onroute-rates/v1/public/matrix` y recibe `200` con `version: 1`.
   - Cotizar **`Aeropuerto de Tulum → Centro Tulum`** (solo ida, 1–4 pax) → debe mostrar **`$900 MXN`**.
   - Comprobar que las 5 tarjetas exactas del carrusel muestran los precios publicados vigentes (`TQO → Tulum Centro: $900`, `CUN → Tulum Centro: $2,500`, `TQO → Bacalar: $3,500`, `TQO → Valladolid: $2,510`, `TQO → Mérida: $3,500`).
   - Probar una ruta con origen externo `< $1,400` (ej. `Playa del Carmen Centro → Centro Tulum`) → debe mostrar la alerta del mínimo de `$1,400 MXN`.

---

## Reversión rápida ante incidentes
- **Cambios de tarifas**: desde `wp-admin → Tabulador Traslados → Historial y reversión`, pulsar **Revertir publicación** en `v1` (restaura el sitio público inmediatamente sin tocar el borrador de trabajo).
- **Contingencia de disponibilidad del endpoint**: si el endpoint no puede verificar una revisión vigente (`503`/error de red), el cotizador **no muestra precios antiguos** y deriva automáticamente a **cotización asistida por WhatsApp**.
- **Rollback de código del Paso 2**: revertir únicamente el Commit 2 restaura `index.html` y `shared/quoter.jsx` al estado del Paso 1 sin perder datos ni revisiones en WordPress.
