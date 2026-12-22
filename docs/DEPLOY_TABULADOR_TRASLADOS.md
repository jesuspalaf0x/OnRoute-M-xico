# Procedimiento de despliegue en dos pasos — Tabulador de Traslados (OnRoute México)

Este despliegue está dividido en **dos pasos independientes** en la rama `feat/transfer-rates-tabulador` para instalar y verificar el plugin y la revisión inicial `v1` **sin interrumpir el cotizador actual**, y luego conectar la portada publicando primero los recursos y `index.html` al final, **sin borrar ni recopiar el plugin activo**.

---

## Paso 1: Instalar y activar el plugin, importar `v1` y validar el endpoint (cotizador actual intacto)

> **Alcance del Commit 1 (`9a56724`)**:
> Instala `wp-plugins/onroute-transfer-rates/` (únicamente `onroute-transfer-rates.php`, `includes/` y `admin/`, excluyendo `tests/`). **No modifica** `index.html`, `shared/quoter.jsx`, `shared/fx.js` ni `variations/v3-dense.jsx`, por lo que la portada sigue operando con `shared/price-matrix.js`.

### Pasos operativos (Paso 1)
1. **Desplegar únicamente el Commit 1 (`9a56724`)** vía Git/cPanel.
2. **Verificar el paquete instalado** en `public_html/wp-content/plugins/onroute-transfer-rates/`:
   - Únicamente `onroute-transfer-rates.php`, `includes/` y `admin/` (cero archivos de `tests/`).
3. **Activar el plugin en `wp-admin`**:
   - Ir a **Plugins → Plugins instalados** con cuenta de **Administrador** y activar **OnRoute México - Tabulador de Traslados**.
4. **Importar `v1`**:
   - Abrir **Tabulador Traslados** en `wp-admin` y pulsar **Importar 4,900 tarifas** (o ejecutar `wp onroute-rates import`).
   - Confirmar `Publicado v1 · 4,467 cotizables` y que reintentar `/admin/import` devuelve `409 already_imported`.
5. **Validar el endpoint público y la portada actual**:
   - `GET https://onroutemx.com/wp-json/onroute-rates/v1/public/matrix` → HTTP `200`, `status: "active"`, `version: 1`, `quotable_count: 4467`, `blocked_count: 433`, `matrix["Aeropuerto de Tulum"]["Centro Tulum"] === 900`.
   - Confirmar que `public_html/wp-content/uploads/onroute-rates/published-matrix.json` coincide en `version` y `checksum`.
   - Confirmar que la portada actual sigue operando normalmente con `shared/price-matrix.js`.

---

## Paso 2: Subir recursos del cotizador primero y publicar `index.html` al final (sin tocar el plugin activo)

> **Prerrequisito obligatorio**: Paso 1 completado con el plugin activo, `v1` publicada y `GET /wp-json/onroute-rates/v1/public/matrix` respondiendo HTTP `200`.
> **Alcance del Paso 2 (`HEAD` de `feat/transfer-rates-tabulador`)**:
> Conecta `index.html`, `shared/published-rates.js`, `shared/fx.js`, `shared/quoter.jsx` y `variations/v3-dense.jsx` al endpoint de WordPress.

### Orden exacto que ejecuta `.cpanel.yml` en Paso 2
1. **Primero los recursos del sitio y del cotizador** (mientras el `index.html` anterior sigue sirviendo sin errores):
   - `/bin/cp -R assets $DEPLOYPATH`
   - `/bin/cp -R shared $DEPLOYPATH` *(incluye `shared/published-rates.js`, `shared/fx.js`, `shared/quoter.jsx`)*
   - `/bin/cp -R variations $DEPLOYPATH` *(incluye `variations/v3-dense.jsx`)*
   - `/bin/cp -R pages $DEPLOYPATH`
   - `/bin/cp -R uploads $DEPLOYPATH`
   - `/bin/cp guia-traslados-riviera-maya.html $DEPLOYPATH`
   - `/bin/cp llms.txt $DEPLOYPATH`, `favicon.svg`, `favicon.ico`
   - `/bin/cp holybakery_api_confirm.php ...` y `onroute-tours-cpt.php ...`
2. **NO se borra ni se vuelve a copiar `$DEPLOYPATH/wp-content/plugins/onroute-transfer-rates`**:
   - El plugin instalado y activo desde el Paso 1 permanece intacto y respondiendo HTTP `200` sin ventana de caída durante todo el Paso 2.
3. **Al final, se publica `index.html`**:
   - `/bin/cp index.html $DEPLOYPATH`
   - En cuanto el navegador recibe el nuevo `index.html`, todos sus scripts (`/shared/published-rates.js?v=1`, `/shared/fx.js?v=2`, `/shared/quoter.jsx?v=29`, `/variations/v3-dense.jsx?v=28`) ya existen en `$DEPLOYPATH`.

> **Nota para futuras actualizaciones de PHP del plugin**: si en una versión posterior se actualiza el código PHP de `onroute-transfer-rates`, hacerlo con copia/sincronización atómica (staging temporal + reemplazo sin borrar en vivo un plugin activo con `rm -rf`).

### Verificación posterior al Paso 2
1. Abrir `https://onroutemx.com/` (recarga sin caché) y verificar que carga `/shared/published-rates.js?v=1`, `/shared/quoter.jsx?v=29` y consulta `/wp-json/onroute-rates/v1/public/matrix` (`200`, `version: 1`).
2. Cotizar **`Aeropuerto de Tulum → Centro Tulum`** (solo ida) → confirmar **`$900 MXN`** y que el enlace de **«Reservar por WhatsApp»** incluye exactamente `Aeropuerto de Tulum`, `Centro Tulum`, `solo ida` y `$900 MXN`.
3. Cambiar destino a **`Bacalar`** y cotizar → confirmar **`$3,500 MXN`** y enlace de WhatsApp coherente; cambiar a **Ida y vuelta** → confirmar limpieza previa, recálculo **`$7,000 MXN`** y enlace con `ida y vuelta`.

---

## Reversión rápida ante incidentes
- **Tarifas**: desde `wp-admin → Tabulador Traslados → Historial y reversión`, pulsar **Revertir publicación** en `v1` (conserva el borrador de trabajo).
- **Caída del endpoint**: si `/wp-json/onroute-rates/v1/public/matrix` falla o no tiene revisión activa verificable, la portada deriva automáticamente a **cotización asistida por WhatsApp** sin mostrar tarifas antiguas.
- **Rollback de portada (Paso 2)**: restaurar el `index.html` del Paso 1 (sin tocar el plugin ni sus tablas en WordPress).
