
// ============================================================
// SmartQuoter — Cotizador inteligente con polígonos de zona
// ============================================================

// Inyectar CSS para corregir el dropdown de Google Places
(function() {
  if (document.getElementById('pac-fix-css')) return;
  const style = document.createElement('style');
  style.id = 'pac-fix-css';
  style.textContent = `
    .pac-container {
      z-index: 9999 !important;
      background: #fff !important;
      border: 1px solid rgba(10,10,10,0.12) !important;
      border-radius: 10px !important;
      box-shadow: 0 8px 24px rgba(0,0,0,0.12) !important;
      font-family: 'Inter', sans-serif !important;
      margin-top: 4px !important;
      overflow: hidden !important;
    }
    .pac-container::after { display: none !important; }
    .pac-item {
      padding: 10px 14px !important;
      font-size: 13px !important;
      line-height: 1.4 !important;
      cursor: pointer !important;
      border-top: 1px solid rgba(10,10,10,0.06) !important;
      color: #0a0a0a !important;
      background: #fff !important;
    }
    .pac-item:first-child { border-top: none !important; }
    .pac-item:hover, .pac-item-selected { background: #f4f5f2 !important; }
    .pac-item-query { font-weight: 600 !important; color: #0a0a0a !important; }
    .pac-icon { display: none !important; }
    .pac-matched { color: #1FA84A !important; font-weight: 700 !important; }
  `;
  document.head.appendChild(style);
})();
// ── Formateo de nombres ────────────────────────────────────────
function formatLocationName(name) {
  if (!name) return '';
  const parts = name.split(',');
  if (parts.length > 2) {
    return parts.slice(0, 2).join(',').trim();
  }
  return name.trim();
}


// ── Ray-casting: punto dentro de polígono ──────────────────
function pointInPolygon(lat, lng, polygon) {
  let inside = false;
  const coords = polygon[0];
  for (let i = 0, j = coords.length - 1; i < coords.length; j = i++) {
    const xi = coords[i][0], yi = coords[i][1];
    const xj = coords[j][0], yj = coords[j][1];
    if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function detectZone(lat, lng, geojson) {
  for (const feature of geojson.features) {
    const geo = feature.geometry;
    const name = feature.properties.Tulum;
    if (geo.type === 'Polygon') {
      if (pointInPolygon(lat, lng, geo.coordinates)) return name;
    } else if (geo.type === 'MultiPolygon') {
      for (const poly of geo.coordinates) {
        if (pointInPolygon(lat, lng, poly)) return name;
      }
    }
  }
  return null;
}

function toUSD(mxn) {
  if (window.OnRouteFX && typeof window.OnRouteFX.toUSD === 'function') {
    return window.OnRouteFX.toUSD(mxn);
  }
  const rate = window.TIPO_CAMBIO_MXN_USD || 17.5;
  return Math.ceil(mxn / rate);
}

function formatMXNPrice(amount) {
  if (window.OnRoutePublishedRates && typeof window.OnRoutePublishedRates.formatMXN === 'function') {
    return window.OnRoutePublishedRates.formatMXN(amount);
  }
  const rounded = Math.round(Number(amount) * 100) / 100;
  const isInt = Math.abs(rounded - Math.round(rounded)) < 1e-9;
  return '$' + rounded.toLocaleString('es-MX', {
    minimumFractionDigits: isInt ? 0 : 2,
    maximumFractionDigits: 2,
  });
}

function roundTripMXN(oneWayAmount) {
  if (window.OnRoutePublishedRates && typeof window.OnRoutePublishedRates.roundTripAmount === 'function') {
    return window.OnRoutePublishedRates.roundTripAmount(oneWayAmount);
  }
  return (Math.round(Number(oneWayAmount) * 100) * 2) / 100;
}

function makeTripKey(fromZone, toZone, fromVal, toVal, pax, roundTrip) {
  return JSON.stringify([
    fromZone || '',
    toZone || '',
    (fromVal || '').trim(),
    (toVal || '').trim(),
    Number(pax) || 1,
    Boolean(roundTrip),
  ]);
}

// ── Componente SmartQuoter ────────────────────────────────
const SmartQuoter = ({ lang }) => {
  const accent   = '#1FA84A';
  const accentDk = '#0F6B2E';
  const dark     = '#0a1f12';
  const WA       = '529841068542';

  const [tab,        setTab]        = React.useState('traslado');
  const [fromVal,    setFromVal]    = React.useState('');
  const [toVal,      setToVal]      = React.useState('');
  const [fromZone,   setFromZone]   = React.useState(null);
  const [toZone,     setToZone]     = React.useState(null);
  const [fromCoords, setFromCoords] = React.useState(null);
  const [toCoords,   setToCoords]   = React.useState(null);
  const [date,       setDate]       = React.useState('');
  const [pax,        setPax]        = React.useState(2);
  const [roundTrip,  setRoundTrip]  = React.useState(false);
  const [result,     setResult]     = React.useState(null);
  const [needsRecalc, setNeedsRecalc] = React.useState(false);
  const [loading,    setLoading]    = React.useState(false);
  const [geojson,    setGeojson]    = React.useState(null);
  const [mapsReady,  setMapsReady]  = React.useState(false);

  React.useEffect(() => {
    if (!window.OnRouteFX || !window.OnRouteFX.subscribe) return;
    return window.OnRouteFX.subscribe(() => {
      setResult(prev => (prev && prev.priceMXN ? { ...prev, priceUSD: toUSD(prev.priceMXN) } : prev));
    });
  }, []);

  const fromRef = React.useRef(null);
  const toRef   = React.useRef(null);
  const fromAc  = React.useRef(null);
  const toAc    = React.useRef(null);
  const quoteSeqRef = React.useRef(0);
  const hadQuoteRef = React.useRef(false);
  const tripRef = React.useRef({
    fromZone: null,
    toZone: null,
    fromVal: '',
    toVal: '',
    pax: 2,
    roundTrip: false,
    tripKey: makeTripKey(null, null, '', '', 2, false),
  });

  const currentTripKey = makeTripKey(fromZone, toZone, fromVal, toVal, pax, roundTrip);
  tripRef.current = { fromZone, toZone, fromVal, toVal, pax, roundTrip, tripKey: currentTripKey };
  hadQuoteRef.current = Boolean(result && !result.error && !result.assisted);

  // Invalida cualquier consulta pendiente y limpia cualquier cotización visible al cambiar el viaje.
  const invalidateQuote = (patch) => {
    quoteSeqRef.current += 1;
    if (patch) {
      const next = Object.assign({}, tripRef.current, patch);
      next.tripKey = makeTripKey(next.fromZone, next.toZone, next.fromVal, next.toVal, next.pax, next.roundTrip);
      tripRef.current = next;
    }
    setLoading(false);
    if (hadQuoteRef.current) {
      setNeedsRecalc(true);
    }
    hadQuoteRef.current = false;
    setResult(null);
  };

  // Precarga la revisión publicada verificada en paralelo con GeoJSON y Google Maps
  React.useEffect(() => {
    if (window.OnRoutePublishedRates && typeof window.OnRoutePublishedRates.load === 'function') {
      window.OnRoutePublishedRates.load();
    }
  }, []);

  // Carga el GeoJSON
  React.useEffect(() => {
    fetch('/uploads/Mapa de precios/map.geojson')
      .then(r => r.json())
      .then(setGeojson)
      .catch(console.error);
  }, []);

  // Espera a que Google Maps Places esté disponible mediante evento
  React.useEffect(() => {
    const isReady = () => !!(
      window.GOOGLE_MAPS_READY &&
      window.google?.maps?.places &&
      (window.google.maps.places.Autocomplete || window.google.maps.places.AutocompleteService)
    );
    if (isReady()) { setMapsReady(true); return; }
    const onReady = () => { console.log('[OnRoute] Google Maps listo via evento'); setMapsReady(true); };
    window.addEventListener('google-maps-ready', onReady);
    const t = setInterval(() => { if (isReady()) { console.log('[OnRoute] Google Maps listo via polling'); setMapsReady(true); clearInterval(t); } }, 500);
    return () => { window.removeEventListener('google-maps-ready', onReady); clearInterval(t); };
  }, []);

  // Inicializa Autocomplete cuando todo esté listo
  React.useEffect(() => {
    if (!mapsReady || !geojson) return;
    const yucatanBounds = { north: 21.7, south: 18.0, west: -90.6, east: -86.6 };
    const opts = { 
      componentRestrictions: { country: 'mx' }, 
      bounds: yucatanBounds,
      strictBounds: true,
      fields: ['geometry', 'name', 'formatted_address'] 
    };

    if (fromRef.current && !fromAc.current) {
      fromAc.current = new window.google.maps.places.Autocomplete(fromRef.current, opts);
      fromAc.current.addListener('place_changed', () => {
        const p = fromAc.current.getPlace();
        if (!p.geometry) return;
        const lat = p.geometry.location.lat(), lng = p.geometry.location.lng();
        const label = p.name || p.formatted_address;
        const zone = detectZone(lat, lng, geojson);
        invalidateQuote({ fromVal: label, fromZone: zone });
        setFromCoords({ lat, lng });
        setFromVal(label);
        setFromZone(zone);

        // Sesgo contextual: Priorizar lugares a 50km del origen para el destino
        if (toAc.current && window.google?.maps?.Circle) {
          const circle = new window.google.maps.Circle({ center: { lat, lng }, radius: 50000 });
          toAc.current.setBounds(circle.getBounds());
          toAc.current.setOptions({ strictBounds: false });
        }
      });
    }

    if (toRef.current && !toAc.current) {
      toAc.current = new window.google.maps.places.Autocomplete(toRef.current, opts);
      toAc.current.addListener('place_changed', () => {
        const p = toAc.current.getPlace();
        if (!p.geometry) return;
        const lat = p.geometry.location.lat(), lng = p.geometry.location.lng();
        const label = p.name || p.formatted_address;
        const zone = detectZone(lat, lng, geojson);
        invalidateQuote({ toVal: label, toZone: zone });
        setToCoords({ lat, lng });
        setToVal(label);
        setToZone(zone);

        // Sesgo contextual: Priorizar lugares a 50km del destino para el origen
        if (fromAc.current && window.google?.maps?.Circle) {
          const circle = new window.google.maps.Circle({ center: { lat, lng }, radius: 50000 });
          fromAc.current.setBounds(circle.getBounds());
          fromAc.current.setOptions({ strictBounds: false });
        }
      });
    }
  }, [mapsReady, geojson]);

  const buildWAUrl = (msg) => `https://wa.me/${WA}?text=${encodeURIComponent(msg)}`;
  const openWA = (msg) => window.open(buildWAUrl(msg), '_blank');

  const buildAssistedUrl = (snap) => {
    const src = snap || { fromLabel: fromVal, toLabel: toVal, pax, roundTrip, date };
    const trip = src.roundTrip ? (lang === 'es' ? 'ida y vuelta' : 'round trip') : (lang === 'es' ? 'solo ida' : 'one way');
    const tripDate = date || src.date || (lang === 'es' ? '(por definir)' : '(TBD)');
    const msg = lang === 'es'
      ? `Hola OnRoute! Solicito cotización asistida para un traslado:\nDesde: ${src.fromLabel}\nHasta: ${src.toLabel}\nFecha: ${tripDate}\nPasajeros: ${src.pax}\nViaje: ${trip}`
      : `Hi OnRoute! I need an assisted transfer quote:\nFrom: ${src.fromLabel}\nTo: ${src.toLabel}\nDate: ${tripDate}\nPassengers: ${src.pax}\nTrip: ${trip}`;
    return buildWAUrl(msg);
  };

  const openAssistedQuote = () => {
    window.open(buildAssistedUrl(result), '_blank');
  };

  const buildBookUrl = (res) => {
    if (!res || res.assisted || res.error) return '';
    const cur = lang === 'es' ? `${formatMXNPrice(res.priceMXN)} MXN` : `$${res.priceUSD} USD`;
    const trip = res.roundTrip ? (lang === 'es' ? 'ida y vuelta' : 'round trip') : (lang === 'es' ? 'solo ida' : 'one way');
    const tripDate = date || res.date || '(por definir)';
    const msg = `Hola OnRoute! Quiero reservar un traslado:\nDesde: ${res.fromLabel}\nHasta: ${res.toLabel}\nFecha: ${tripDate}\nPasajeros: ${res.pax}\nViaje: ${trip}\nCotización: ${cur}`;
    return buildWAUrl(msg);
  };

  const handleQuote = async () => {
    setNeedsRecalc(false);
    if (pax > 4) {
      openWA(`Hola OnRoute! Necesito cotizar un traslado para ${pax} personas${fromVal ? ' desde ' + fromVal : ''}${toVal ? ' hasta ' + toVal : ''}${date ? ' el ' + date : ''}.`);
      return;
    }
    if (!fromCoords || !toCoords) {
      setResult({ error: lang === 'es' ? 'Selecciona ambos puntos usando las sugerencias del buscador.' : 'Please select both locations from the suggestions.' });
      return;
    }

    const snap = {
      fromVal,
      toVal,
      fromZone,
      toZone,
      pax,
      roundTrip,
      date,
      tripKey: makeTripKey(fromZone, toZone, fromVal, toVal, pax, roundTrip),
    };

    setLoading(true);
    setResult(null);

    if (!snap.fromZone || !snap.toZone) {
      openWA(`Hola OnRoute! Necesito cotizar un traslado desde ${snap.fromVal} hasta ${snap.toVal}${snap.date ? ' el ' + snap.date : ''}. Pasajeros: ${snap.pax}.`);
      setLoading(false);
      return;
    }

    const seq = ++quoteSeqRef.current;
    const ratesApi = window.OnRoutePublishedRates;
    const ratesState = ratesApi ? await ratesApi.load(true) : { verified: false };
    // Descartar respuesta si el usuario cambió origen, destino, pasajeros o modalidad mientras esperaba.
    if (seq !== quoteSeqRef.current || tripRef.current.tripKey !== snap.tripKey) return;

    // Regla crítica: si no se puede verificar una revisión vigente en BD, derivar a cotización asistida
    // y nunca mostrar un precio antiguo en caché/estático.
    if (!ratesState || !ratesState.verified) {
      setResult({
        assisted: true,
        reason: 'unverified',
        fromLabel: snap.fromVal,
        toLabel: snap.toVal,
        pax: snap.pax,
        roundTrip: snap.roundTrip,
        date: snap.date,
        tripKey: snap.tripKey,
        message: lang === 'es'
          ? 'No pudimos verificar las tarifas vigentes en este momento. Para garantizarte el precio actualizado, cotiza directamente con un asesor por WhatsApp.'
          : 'We could not verify live published rates right now. To guarantee an up-to-date fare, please request an assisted quote via WhatsApp.',
      });
      setLoading(false);
      return;
    }

    const quote = ratesApi.quoteRoute(snap.fromZone, snap.toZone);
    if (!quote.quotable) {
      if (quote.reason === 'below_outside_minimum') {
        const minFormatted = formatMXNPrice(quote.minimumOutsideMxn);
        setResult({
          error: lang === 'es'
            ? `Operamos con base en Tulum. Los traslados con origen fuera de la zona de Tulum aplican únicamente para rutas a partir de ${minFormatted} MXN (solo ida).`
            : `We operate from our base in Tulum. Transfers starting outside the Tulum area are only available for routes starting at ${minFormatted} MXN (one-way).`,
        });
      } else {
        setResult({
          assisted: true,
          reason: 'unavailable',
          fromLabel: snap.fromVal,
          toLabel: snap.toVal,
          pax: snap.pax,
          roundTrip: snap.roundTrip,
          date: snap.date,
          tripKey: snap.tripKey,
          message: lang === 'es'
            ? 'Esta ruta requiere cotización asistida. Escríbenos por WhatsApp para confirmarte disponibilidad y tarifa.'
            : 'This route requires an assisted quote. Message us on WhatsApp to confirm availability and fare.',
        });
      }
      setLoading(false);
      return;
    }

    const total = snap.roundTrip ? roundTripMXN(quote.priceMXN) : quote.priceMXN;
    setResult({
      priceMXN: total,
      priceUSD: toUSD(total),
      fromZone: snap.fromZone,
      toZone: snap.toZone,
      fromLabel: snap.fromVal,
      toLabel: snap.toVal,
      roundTrip: snap.roundTrip,
      pax: snap.pax,
      date: snap.date,
      tripKey: snap.tripKey,
      ratesVersion: quote.version,
    });
    setLoading(false);
  };

  const handleBook = () => {
    if (!result || result.assisted || result.error) return;
    // Garantizar que el botón Reservar corresponde exactamente al viaje vigente del formulario.
    if (result.tripKey !== tripRef.current.tripKey) {
      invalidateQuote();
      return;
    }
    const url = buildBookUrl(result);
    if (url) window.open(url, '_blank');
  };

  const L = {
    es: {
      tabs: ['Traslado', 'Tour', 'Paquete'],
      from: 'DESDE', fromPh: 'Hotel, Airbnb, Aeropuerto…',
      to: 'HACIA', toPh: 'Hotel en Tulum, Playa del Carmen…',
      date: 'FECHA', pax: 'PASAJEROS', round: 'Ida y vuelta',
      cta: 'Cotizar ahora', loading: 'Calculando…',
      badge: ['Mejor precio garantizado.', 'Si lo encuentras más barato, te igualamos la tarifa.'],
      fromZoneLabel: 'Zona origen:', toZoneLabel: 'Zona destino:',
      priceLabel: 'Precio estimado', bookBtn: 'Reservar por WhatsApp',
      perVehicle: 'por vehículo · 1–4 pasajeros',
      groupNote: 'Grupo de más de 4 personas — cotiza por WhatsApp',
      waBtn: 'Cotizar por WhatsApp',
      waSub: 'Cotiza tours y paquetes directamente por WhatsApp.',
      mapsLoading: 'Cargando buscador…',
    },
    en: {
      tabs: ['Transfer', 'Tour', 'Package'],
      from: 'FROM', fromPh: 'Hotel, Airbnb, Airport…',
      to: 'TO', toPh: 'Hotel in Tulum, Playa del Carmen…',
      date: 'DATE', pax: 'PASSENGERS', round: 'Round trip',
      cta: 'Get a quote', loading: 'Calculating…',
      badge: ['Best price guaranteed.', "Find it cheaper? We'll match it."],
      fromZoneLabel: 'Origin zone:', toZoneLabel: 'Destination zone:',
      priceLabel: 'Estimated price', bookBtn: 'Book via WhatsApp',
      perVehicle: 'per vehicle · 1–4 passengers',
      groupNote: 'Group of more than 4 — get a quote via WhatsApp',
      waBtn: 'Quote via WhatsApp',
      waSub: 'Get a quote for tours and packages directly on WhatsApp.',
      mapsLoading: 'Loading search…',
    },
  };
  const t = L[lang] || L.es;

  const inputStyle = {
    display: 'block', width: '100%', maxWidth: '100%', minWidth: 0, 
    padding: '11px 14px 11px 40px',
    borderRadius: 10, border: '1.5px solid rgba(10,10,10,0.1)',
    fontSize: 14, fontFamily: 'Inter, sans-serif',
    background: '#fff', outline: 'none', 
    boxSizing: 'border-box', WebkitBoxSizing: 'border-box',
    transition: 'border-color .15s', color: '#0a0a0a',
  };
  const labelStyle = {
    display: 'block', fontSize: 10, fontWeight: 700,
    letterSpacing: 1.2, color: 'rgba(10,10,10,0.45)',
    textTransform: 'uppercase', marginBottom: 6,
  };
  const iconWrap = (color) => ({
    position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)',
    color: color || accent, display: 'flex', alignItems: 'center',
  });

  const tabLabels = t.tabs;

  return (
    <div style={{
      background: '#fff', borderRadius: 20,
      boxShadow: '0 4px 40px rgba(0,0,0,0.10)',
      padding: 28, width: '100%', minWidth: 0,
      fontFamily: 'Inter, sans-serif',
      display: 'flex', flexDirection: 'column',
    }}>
      {/* Tabs */}
      <div style={{
        display: 'grid', gridTemplateColumns: 'repeat(3,1fr)',
        background: 'rgba(10,10,10,0.05)', borderRadius: 12,
        padding: 4, marginBottom: 20, gap: 4,
      }}>
        {['traslado', 'tour', 'paquete'].map((id, i) => (
          <button key={id} onClick={() => setTab(id)} style={{
            border: 'none', borderRadius: 9, padding: '9px 4px',
            fontWeight: 700, fontSize: 13,
            background: tab === id ? '#fff' : 'transparent',
            color: '#0a0a0a', cursor: 'pointer',
            boxShadow: tab === id ? '0 1px 4px rgba(0,0,0,0.12)' : 'none',
            transition: 'all .15s', fontFamily: 'Inter, sans-serif',
            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
          }}>
            <window.Icon name={i === 0 ? 'car' : i === 1 ? 'globe' : 'heart'} size={13} stroke={2} />
            {tabLabels[i]}
          </button>
        ))}
      </div>

      {/* Tour / Paquete → WhatsApp directo */}
      {tab !== 'traslado' && (
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', textAlign: 'center', padding: '24px 12px' }}>
          <p style={{ color: 'rgba(10,10,10,0.6)', fontSize: 14, marginBottom: 18, lineHeight: 1.55, maxWidth: 320 }}>
            {t.waSub}
          </p>
          <a href={`https://wa.me/${WA}`} target="_blank" rel="noreferrer" style={{
            display: 'inline-flex', alignItems: 'center', gap: 8,
            background: '#25D366', color: '#fff', border: 'none',
            borderRadius: 10, padding: '12px 24px', fontWeight: 700,
            fontSize: 14, cursor: 'pointer', textDecoration: 'none',
          }}>
            <window.Icon name="whatsapp" size={16} stroke={2} />
            {t.waBtn}
          </a>
        </div>
      )}

      {tab === 'traslado' && (<>
        {/* DESDE */}
        <div style={{ marginBottom: 14 }}>
          <label style={labelStyle}>{t.from}</label>
          <div style={{ position: 'relative' }}>
            <span style={iconWrap()}><window.Icon name="plane" size={14} stroke={2} /></span>
            <input
              ref={fromRef}
              data-quoter-field="from"
              type="text"
              placeholder={mapsReady ? t.fromPh : t.mapsLoading}
              disabled={!mapsReady}
              style={inputStyle}
              onChange={e => {
                const v = e.target.value;
                invalidateQuote({ fromVal: v, fromZone: null });
                setFromVal(v);
                setFromZone(null);
                setFromCoords(null);
              }}
            />
          </div>
          {fromZone && (
            <div style={{ fontSize: 11, color: accentDk, marginTop: 5, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 5 }}>
              <window.Icon name="pin" size={11} stroke={2.2} />
              {t.fromZoneLabel} {formatLocationName(fromVal)}
            </div>
          )}
        </div>

        {/* HACIA */}
        <div style={{ marginBottom: 14 }}>
          <label style={labelStyle}>{t.to}</label>
          <div style={{ position: 'relative' }}>
            <span style={iconWrap()}><window.Icon name="pin" size={14} stroke={2} /></span>
            <input
              ref={toRef}
              data-quoter-field="to"
              type="text"
              placeholder={mapsReady ? t.toPh : t.mapsLoading}
              disabled={!mapsReady}
              style={inputStyle}
              onChange={e => {
                const v = e.target.value;
                invalidateQuote({ toVal: v, toZone: null });
                setToVal(v);
                setToZone(null);
                setToCoords(null);
              }}
            />
          </div>
          {toZone && (
            <div style={{ fontSize: 11, color: accentDk, marginTop: 5, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 5 }}>
              <window.Icon name="pin" size={11} stroke={2.2} />
              {t.toZoneLabel} {formatLocationName(toVal)}
            </div>
          )}
        </div>

        {/* FECHA + PASAJEROS */}
        <div className="resp-grid-2" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 14 }}>
          <div>
            <label htmlFor="quoter-date" style={labelStyle}>{t.date}</label>
            <window.TourDateField
              id="quoter-date"
              value={date}
              onChange={setDate}
              lang={lang}
              accent={accent}
              compact
            />
          </div>
          <div>
            <label style={labelStyle}>{t.pax}</label>
            <div style={{ 
              display: 'flex', alignItems: 'center', width: '100%', 
              border: '1.5px solid rgba(10,10,10,0.1)', borderRadius: 10, background: '#fff',
              overflow: 'hidden', minHeight: 44
            }}>
              <div style={{ padding: '0 0 0 14px', display: 'flex', alignItems: 'center', color: accent }}>
                <window.Icon name="users" size={14} stroke={2} />
              </div>
              <input data-quoter-field="pax" type="number" min={1} max={20} value={pax}
                onChange={e => {
                  const nextPax = parseInt(e.target.value) || 1;
                  invalidateQuote({ pax: nextPax });
                  setPax(nextPax);
                }}
                style={{ 
                  flex: 1, border: 'none', background: 'transparent', outline: 'none',
                  padding: '11px 14px 11px 10px', fontSize: 14, fontFamily: 'Inter, sans-serif', color: '#0a0a0a',
                  width: '100%', minWidth: 0, WebkitAppearance: 'none'
                }} />
            </div>
          </div>
        </div>

        {/* Ida y vuelta (Custom Checkbox) */}
        <div
          data-quoter-field="roundtrip"
          role="checkbox"
          aria-checked={roundTrip}
          tabIndex={0}
          onClick={() => {
            const nextRT = !roundTrip;
            invalidateQuote({ roundTrip: nextRT });
            setRoundTrip(nextRT);
          }}
          onKeyDown={e => {
            if (e.key === ' ' || e.key === 'Enter') {
              e.preventDefault();
              const nextRT = !roundTrip;
              invalidateQuote({ roundTrip: nextRT });
              setRoundTrip(nextRT);
            }
          }}
          style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer', fontSize: 13, marginBottom: 16, userSelect: 'none' }}
        >
          <div style={{ 
            width: 20, height: 20, borderRadius: 6, 
            border: `2px solid ${roundTrip ? accent : 'rgba(10,10,10,0.25)'}`, 
            background: roundTrip ? accent : '#fff', 
            display: 'flex', alignItems: 'center', justifyContent: 'center', 
            transition: 'all 0.2s',
            boxShadow: roundTrip ? `0 2px 8px ${accent}40` : 'none'
          }}>
            {roundTrip && <window.Icon name="check" size={12} color="#fff" stroke={3} />}
          </div>
          <span style={{ fontWeight: 600, color: '#0a0a0a' }}>{t.round}</span>
        </div>

        {/* Aviso de recálculo cuando cambió el viaje después de mostrar una tarifa */}
        {needsRecalc && !result && !loading && (
          <div data-quoter-recalc="true" style={{ background: 'rgba(10,31,18,0.06)', borderRadius: 10, padding: '9px 12px', fontSize: 12, color: dark, marginBottom: 14, fontWeight: 600 }}>
            {lang === 'es'
              ? 'Cambiaste los datos del viaje. Pulsa «Cotizar ahora» para calcular la nueva tarifa.'
              : 'Trip details changed. Click "Get a quote" to calculate the updated fare.'}
          </div>
        )}

        {/* Alerta error */}
        {result?.error && (
          <div style={{ background: '#fff3cd', borderRadius: 10, padding: '10px 14px', fontSize: 13, color: '#856404', marginBottom: 14, display: 'flex', alignItems: 'center', gap: 8 }}>
            <window.Icon name="shield" size={14} stroke={2} /> {result.error}
          </div>
        )}

        {/* Cotización asistida (sin mostrar tarifas antiguas cuando no hay revisión verificada) */}
        {result?.assisted && (
          <div data-assisted-quote="true" style={{ background: '#f0f7f2', border: '1px solid rgba(31,168,74,0.28)', borderRadius: 14, padding: 16, marginBottom: 16 }}>
            <div style={{ fontSize: 13, fontWeight: 700, color: dark, marginBottom: 6 }}>
              {lang === 'es' ? 'Cotización asistida' : 'Assisted quote'}
            </div>
            <div style={{ fontSize: 12.5, color: 'rgba(10,10,10,0.72)', lineHeight: 1.5, marginBottom: 12 }}>
              {result.message}
            </div>
            <button data-quoter-assisted-btn="true" data-whatsapp-url={buildAssistedUrl(result)} onClick={openAssistedQuote} style={{
              width: '100%', background: '#25D366', color: '#fff', border: 'none', borderRadius: 10,
              padding: '12px 0', fontWeight: 700, fontSize: 13.5, cursor: 'pointer',
              fontFamily: 'Inter, sans-serif', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
            }}>
              <window.Icon name="whatsapp" size={15} stroke={2} />
              {lang === 'es' ? 'Cotizar con un asesor por WhatsApp' : 'Request assisted quote on WhatsApp'}
            </button>
          </div>
        )}

        {/* Resultado */}
        {result && !result.error && !result.assisted && result.tripKey === currentTripKey && (
          <div data-quote-result="true" data-quote-price-mxn={String(result.priceMXN)} data-quote-trip={result.roundTrip ? 'roundtrip' : 'oneway'} style={{
            background: `linear-gradient(135deg, ${dark} 0%, #1a4028 100%)`,
            borderRadius: 14, padding: 20, marginBottom: 16, color: '#fff',
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 12, gap: 8 }}>
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 10, opacity: 0.6, marginBottom: 3, textTransform: 'uppercase', letterSpacing: 0.8 }}>{t.fromZoneLabel}</div>
                <div style={{ fontWeight: 700, fontSize: 12, lineHeight: 1.3 }}>{formatLocationName(result.fromLabel)}</div>
              </div>
              <window.Icon name="arrowRight" size={16} stroke={2} />
              <div style={{ flex: 1, textAlign: 'right' }}>
                <div style={{ fontSize: 10, opacity: 0.6, marginBottom: 3, textTransform: 'uppercase', letterSpacing: 0.8 }}>{t.toZoneLabel}</div>
                <div style={{ fontWeight: 700, fontSize: 12, lineHeight: 1.3 }}>{formatLocationName(result.toLabel)}</div>
              </div>
            </div>
            <div style={{ borderTop: '1px solid rgba(255,255,255,0.12)', paddingTop: 14 }}>
              <div style={{ fontSize: 10, opacity: 0.6, textTransform: 'uppercase', letterSpacing: 0.8, marginBottom: 4 }}>
                {t.priceLabel} {result.roundTrip ? '· Ida y vuelta' : '· Solo ida'}
              </div>
              <div data-quote-price-display="true" style={{ fontSize: 30, fontWeight: 800, fontFamily: 'Archivo, sans-serif', letterSpacing: -1, lineHeight: 1 }}>
                {lang === 'es'
                  ? `${formatMXNPrice(result.priceMXN)} MXN`
                  : `$${result.priceUSD} USD`}
              </div>
              <div style={{ fontSize: 11, opacity: 0.55, marginTop: 4 }}>
                {lang === 'es'
                  ? `≈ $${result.priceUSD} USD`
                  : `≈ ${formatMXNPrice(result.priceMXN)} MXN`}
                {' · '}{t.perVehicle}
              </div>
            </div>
            <button data-quoter-book-btn="true" data-whatsapp-url={buildBookUrl(result)} onClick={handleBook} style={{
              marginTop: 14, width: '100%', background: '#25D366',
              color: '#fff', border: 'none', borderRadius: 10,
              padding: '13px 0', fontWeight: 700, fontSize: 14,
              cursor: 'pointer', fontFamily: 'Inter, sans-serif',
              display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
            }}>
              <window.Icon name="whatsapp" size={16} stroke={2} />
              {t.bookBtn}
            </button>
          </div>
        )}

        {/* Nota 5+ pax */}
        {pax > 4 && (
          <div style={{ background: 'rgba(31,168,74,0.08)', borderRadius: 10, padding: '10px 14px', fontSize: 12, color: accentDk, marginBottom: 14, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8 }}>
            <window.Icon name="users" size={13} stroke={2} /> {t.groupNote}
          </div>
        )}

        {/* CTA + Badge anclados al fondo para equilibrar altura con el hero */}
        <div style={{ marginTop: 'auto', paddingTop: 6 }}>
          <button data-quoter-submit="true" onClick={handleQuote} disabled={loading} style={{
            width: '100%', background: loading ? 'rgba(10,10,10,0.35)' : dark,
            color: '#fff', border: 'none', borderRadius: 12,
            padding: '15px 0', fontWeight: 700, fontSize: 16,
            cursor: loading ? 'not-allowed' : 'pointer',
            fontFamily: 'Archivo, sans-serif', letterSpacing: 0.3,
            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
            transition: 'background .2s',
          }}>
            {loading ? t.loading : <>{t.cta} <window.Icon name="arrowRight" size={16} stroke={2.2} /></>}
          </button>

          {/* Badge */}
          <div style={{
            marginTop: 14, padding: '10px 14px',
            background: 'rgba(31,168,74,0.07)', borderRadius: 10,
            display: 'flex', alignItems: 'center', gap: 10, fontSize: 12,
          }}>
            <window.Icon name="shield" size={16} stroke={2} style={{ color: accent, flexShrink: 0 }} />
            <span>
              <strong style={{ color: accent }}>{t.badge[0]}</strong>{' '}
              <span style={{ color: 'rgba(10,10,10,0.6)' }}>{t.badge[1]}</span>
            </span>
          </div>
        </div>
      </>)}
    </div>
  );
};

Object.assign(window, { SmartQuoter });
