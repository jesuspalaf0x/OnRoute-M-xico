# Actualización y reversión del plugin — Mapa satelital (v1.1.0)

## Contexto y alcance

- **Plugin:** `OnRoute México - Tabulador de Traslados` (`onroute-transfer-rates`)
- **Versión:** `1.0.0` → `1.1.0`
- **Alcance del cambio:** únicamente el mapa administrativo en `wp-admin` (`admin.php?page=onroute-transfer-rates`). No modifica el cotizador público, el esquema de base de datos ni los endpoints REST.
- **Motivo del procedimiento dedicado:** el archivo `.cpanel.yml` activo del Paso 2 omite a propósito la carpeta `wp-plugins/onroute-transfer-rates/` para no tocar el plugin activo durante despliegues del sitio web. Por eso, la actualización del plugin se instala mediante paquete `.zip` limpio y validado.

---

## Prerrequisito verificado

1. En **Google Cloud Console → APIs y servicios → Credenciales**, la clave configurada en `/config.js` mantiene sus restricciones de sitio web y de API, con `https://onroutemx.com/*` autorizado (verificado sin `RefererNotAllowedMapError` en subrutas de `onroutemx.com`).
2. El archivo `/config.js` existente en la raíz del sitio (`public_html/config.js`) define `window.GOOGLE_MAPS_API_KEY`. El plugin **no** contiene ni versiona ninguna clave y carga `/config.js` + Google Maps **únicamente** en la pantalla del tabulador (`$current_hook === $hook`).

---

## Construcción del paquete de producción (sin archivos de prueba)

Ejecutar desde la raíz del repositorio:

```bash
bash tests/transfer-rates/build-plugin-zip.sh /ruta/salida/onroute-transfer-rates-1.1.0.zip
```

El archivo `.zip` contiene **exclusivamente**:

- `onroute-transfer-rates/onroute-transfer-rates.php`
- `onroute-transfer-rates/includes/*`
- `onroute-transfer-rates/admin/*`

Excluye `tests/`, herramientas auxiliares, `.DS_Store` y `config.js`.

---

## Por qué se conservan tarifas, grupos e historial

- El plugin **no** posee `uninstall.php` ni `register_deactivation_hook` destructivo.
- Todas las zonas, las 4,900 tarifas base, los borradores individuales, los grupos de destinos y el historial de revisiones viven en las tablas InnoDB `wp_onroute_tr_*` de WordPress.
- Al reemplazar los archivos del plugin (vía WordPress o por carpeta), los datos en MySQL y la revisión publicada activa permanecen intactos.

---

## Procedimiento de instalación en producción (tras aprobación)

### Paso previo: respaldo de la versión actual (`1.0.0`)

Antes de subir la actualización:
1. En **cPanel → Administrador de archivos** (o vía terminal), comprime la carpeta actual `public_html/wp-content/plugins/onroute-transfer-rates` como respaldo (por ejemplo, fuera de `public_html`, en `backups/onroute-transfer-rates-1.0.0-backup.zip`).
2. Verifica que el endpoint público responde antes del cambio:
   - `GET https://onroutemx.com/wp-json/onroute-rates/v1/public/matrix` → HTTP `200`, `status: "active"`, `quotable_count: 4467`, `matrix["Aeropuerto de Tulum"]["Centro Tulum"] === 900`.

### Opción recomendada: actualización desde `wp-admin`

1. Entra a **WordPress Admin → Plugins → Añadir nuevo → Subir plugin**.
2. Selecciona `onroute-transfer-rates-1.1.0.zip` y pulsa **Instalar ahora**.
3. WordPress detectará la versión `1.0.0` instalada y mostrará la pantalla de confirmación; pulsa **Reemplazar actual con el subido**.
4. **No** desinstales ni borres el plugin manualmente (solo reemplaza).

### Opción alternativa: reemplazo limpio vía cPanel (sin ventana rota)

1. Sube `onroute-transfer-rates-1.1.0.zip` a un directorio temporal fuera de `wp-content/plugins` y descomprímelo como `onroute-transfer-rates-new`.
2. En `public_html/wp-content/plugins/`, renombra `onroute-transfer-rates` → `onroute-transfer-rates-1.0.0.bak` y enseguida `onroute-transfer-rates-new` → `onroute-transfer-rates`.
3. Mueve `onroute-transfer-rates-1.0.0.bak` fuera de `wp-content/plugins/` (por ejemplo a `~/backups/`) para que WordPress no muestre el plugin duplicado.

---

## Verificación posterior a la actualización

1. En **WordPress Admin → Plugins**, confirma **OnRoute México - Tabulador de Traslados** activo en versión **1.1.0**.
2. Abre **Tabulador Traslados** con caché deshabilitada (`Cmd+Shift+R` / DevTools *Disable cache*):
   - Confirma que la revisión publicada, tarifas base, grupos e historial siguen intactos.
   - Verifica que aparece la capa satelital de Google Maps debajo de los **70 polígonos** y que la consola no muestra `RefererNotAllowedMapError`.
   - Selecciona **Aeropuerto de Tulum** (desde tabla y mapa), haz zoom y arrastra para confirmar alineación.
   - Repite en **Grupos de destinos**.
3. Abre otra pantalla de `wp-admin` (p. ej. **Escritorio**) y confirma en la pestaña **Red** que **no** se cargan `/config.js` ni `maps.googleapis.com`.
4. Comprueba `GET https://onroutemx.com/wp-json/onroute-rates/v1/public/matrix` → HTTP `200`, revisión activa intacta.

---

## Procedimiento de reversión (`1.1.0` → `1.0.0`)

Si se detecta cualquier problema en el mapa administrativo:

1. **Vía `wp-admin`:** sube el respaldo `onroute-transfer-rates-1.0.0-backup.zip` (o un `.zip` generado desde el commit `2ce03e9`) en **Plugins → Añadir nuevo → Subir plugin → Reemplazar actual con el subido**.
2. **O vía cPanel:** intercambia `wp-content/plugins/onroute-transfer-rates` por la copia `onroute-transfer-rates-1.0.0.bak` respaldada antes de actualizar.
3. Limpia caché del navegador y abre **Tabulador Traslados** para confirmar el visor SVG `1.0.0` operativo y que tarifas, grupos e historial siguen intactos.

*(Nota: si únicamente fallara Google Maps por un problema externo, el propio plugin `1.1.0` activa automáticamente el visor de polígonos SVG con un aviso breve sin perder funcionalidad).*
