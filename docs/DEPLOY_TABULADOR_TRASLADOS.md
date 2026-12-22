# Procedimiento de despliegue en dos pasos — Tabulador de Traslados (OnRoute México)

Este despliegue está dividido en **dos pasos independientes** en la rama `feat/transfer-rates-tabulador` y utiliza **rutas físicas distintas** para los recursos nuevos del cotizador del Paso 2, de modo que:
- Mientras se suben los recursos del Paso 2 (antes de publicar el nuevo `index.html`), la portada del Paso 1 sigue cargando y ejecutando intactos sus archivos originales.
- El plugin activo `onroute-transfer-rates` nunca se borra ni se recopia durante el Paso 2.
- Una reversión restaurando **únicamente el `index.html` del Paso 1** reactiva de inmediato el cotizador anterior con sus archivos originales, incluso si los archivos nuevos siguen presentes en el servidor.

---

## Mapa de recursos por versión (rutas físicas separadas)

| Componente | Paso 1 (portada anterior — conservados intactos) | Paso 2 (portada nueva — rutas físicas distintas) |
|---|---|---|
| Fuente de tarifas | `/shared/price-matrix.js?v=25` (`shared/price-matrix.js`) | `/shared/published-rates.v2.js` (`shared/published-rates.v2.js`) + `/wp-json/onroute-rates/v1/public/matrix` |
| Formato FX / MXN | `/shared/fx.js?v=1` (`shared/fx.js`) | `/shared/fx.v2.js` (`shared/fx.v2.js`) |
| Cotizador (`SmartQuoter`) | `/shared/quoter.jsx?v=27` (`shared/quoter.jsx`) | `/shared/quoter.v2.jsx` (`shared/quoter.v2.jsx`) |
| Portada (`V3Dense`) | `/variations/v3-dense.jsx?v=27` (`variations/v3-dense.jsx`) | `/variations/v3-dense.v2.jsx` (`variations/v3-dense.v2.jsx`) |

*(Sin cambios entre Paso 1 y Paso 2: `/shared/data.jsx?v=24`, `/shared/components.jsx?v=27`, `/pages/shared-pages.jsx?v=30`, `/pages/other-pages.jsx?v=30`.)*

---

## Paso 1: Instalar y activar el plugin, importar `v1` y validar el endpoint (portada actual intacta)

> **Alcance del Commit 1 (`9a56724`)**:
> Instala `wp-plugins/onroute-transfer-rates/` (únicamente `onroute-transfer-rates.php`, `includes/` y `admin/`, excluyendo `tests/`). Conserva intactos `index.html`, `shared/fx.js`, `shared/price-matrix.js`, `shared/quoter.jsx` y `variations/v3-dense.jsx`.

### Pasos operativos (Paso 1)
1. **Desplegar únicamente el Commit 1 (`9a56724`)** vía Git/cPanel.
2. **Verificar el paquete instalado** en `public_html/wp-content/plugins/onroute-transfer-rates/`: solo `onroute-transfer-rates.php`, `includes/` y `admin/` (cero archivos `tests/`).
3. **Activar el plugin en `wp-admin`**: **Plugins → Plugins instalados → OnRoute México - Tabulador de Traslados**.
4. **Importar `v1`**: abrir **Tabulador Traslados** en `wp-admin` y pulsar **Importar 4,900 tarifas** (o `wp onroute-rates import`). Confirmar `Publicado v1 · 4,467 cotizables` y que reintentar `/admin/import` devuelve `409 already_imported`.
5. **Validar endpoint y portada actual**:
   - `GET https://onroutemx.com/wp-json/onroute-rates/v1/public/matrix` → HTTP `200`, `status: "active"`, `version: 1`, `quotable_count: 4467`, `blocked_count: 433`, `matrix["Aeropuerto de Tulum"]["Centro Tulum"] === 900`.
   - Confirmar en portada (`/`) que el cotizador actual sigue operando con `/shared/price-matrix.js?v=25` y `/shared/quoter.jsx?v=27`.

---

## Paso 2: Copiar primero los recursos nuevos (`*.v2.*`) y publicar `index.html` al final

> **Prerrequisito obligatorio**: Paso 1 completado con el plugin activo, `v1` publicada y `GET /wp-json/onroute-rates/v1/public/matrix` respondiendo HTTP `200`.

### Orden exacto que ejecuta `.cpanel.yml` en Paso 2
1. **Primero copia los 4 recursos nuevos en rutas físicas distintas** (sin tocar `shared/fx.js`, `shared/price-matrix.js`, `shared/quoter.jsx` ni `variations/v3-dense.jsx`):
   - `/bin/cp shared/published-rates.v2.js $DEPLOYPATH/shared/published-rates.v2.js`
   - `/bin/cp shared/fx.v2.js $DEPLOYPATH/shared/fx.v2.js`
   - `/bin/cp shared/quoter.v2.jsx $DEPLOYPATH/shared/quoter.v2.jsx`
   - `/bin/cp variations/v3-dense.v2.jsx $DEPLOYPATH/variations/v3-dense.v2.jsx`
2. **Copia el resto de carpetas/archivos estáticos** (`assets`, `pages`, `uploads`, `guia-traslados-riviera-maya.html`, `llms.txt`, `favicon.*`, `holybakery_api_confirm.php`, `onroute-tours-cpt.php`).
3. **No borra ni vuelve a copiar `$DEPLOYPATH/wp-content/plugins/onroute-transfer-rates`**: el plugin permanece activo y respondiendo HTTP `200` durante toda la secuencia.
4. **Al final, publica el nuevo `index.html`**:
   - `/bin/cp index.html $DEPLOYPATH`

### Verificación posterior al Paso 2
1. Abrir `https://onroutemx.com/` en una pestaña limpia sin caché y confirmar en Red (DevTools) que carga `/shared/fx.v2.js`, `/shared/published-rates.v2.js`, `/shared/quoter.v2.jsx`, `/variations/v3-dense.v2.jsx` y `GET /wp-json/onroute-rates/v1/public/matrix` (`200`, `version: 1`).
2. Cotizar **`Aeropuerto de Tulum → Centro Tulum`**, solo ida → confirmar **`$900 MXN`** y enlace de **«Reservar por WhatsApp»** coherente.

---

## Procedimiento de reversión

### A. Reversión de portada al cotizador del Paso 1 (sin borrar archivos nuevos ni tocar el plugin)
1. Restaurar **únicamente el `index.html` del Paso 1 (`9a56724`)** en `public_html/index.html` (por ejemplo: `git show 9a56724:index.html > ../../public_html/index.html` o revirtiendo `index.html` en Git).
2. Los recursos originales del Paso 1 (`/shared/fx.js`, `/shared/price-matrix.js`, `/shared/quoter.jsx`, `/variations/v3-dense.jsx`) nunca fueron sobrescritos, por lo que al recargar `/` la portada vuelve a cargarlos de inmediato y el cotizador anterior vuelve a mostrar `$900 MXN` en `Aeropuerto de Tulum → Centro Tulum`, aun con los archivos `*.v2.*` presentes en el servidor y el plugin de WordPress activo.

### B. Reversión de tarifas publicadas en WordPress
- Desde `wp-admin → Tabulador Traslados → Historial y reversión`, pulsar **Revertir publicación** sobre `v1` (restaura el sitio público sin perder el borrador de trabajo).

### C. Contingencia ante indisponibilidad del endpoint
- Si `/wp-json/onroute-rates/v1/public/matrix` falla o no existe revisión activa verificable, la portada del Paso 2 deriva a **cotización asistida por WhatsApp** sin mostrar tarifas antiguas.
