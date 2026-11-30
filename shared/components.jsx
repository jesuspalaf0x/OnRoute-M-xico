// Componentes compartidos: ImagePlaceholder, Logo, WhatsappFAB, Booker, Icons

const OnrouteLogo = ({ size = 28, color = '#0a0a0a' }) => {
  const isWhite = color === '#fff';
  const src = isWhite 
    ? '/uploads/Marca OnRoute/marca_onroute_en_blanco.png'
    : '/uploads/Marca OnRoute/marca_onroute_a_color.png';
  
  return (
    <div style={{ display: 'flex', alignItems: 'center' }}>
      <img src={src} alt="OnRoute" style={{ height: size * 1.4, objectFit: 'contain' }} />
    </div>
  );
};

// Placeholder de imagen con gradientes tonales o imagen real de WP
const ImagePlaceholder = ({ paletteKey, label, aspect = '4/3', rounded = 8, style = {}, showLabel = true, isURL = false }) => {
  const [a, b, c] = window.paletteFor(paletteKey);
  const id = `g-${paletteKey}-${Math.random().toString(36).slice(2, 7)}`;
  
  const isAbsoluteHTTP = paletteKey?.startsWith('http');
  const isLocalUpload = paletteKey?.includes('uploads/') && !isAbsoluteHTTP;

  if ((isURL && isAbsoluteHTTP) || isLocalUpload) {
    const src = (isLocalUpload && !paletteKey.startsWith('/')) ? '/' + paletteKey : paletteKey;
    return (
      <div style={{ position: 'relative', aspectRatio: aspect, width: '100%', borderRadius: rounded, overflow: 'hidden', ...style }}>
        <img src={encodeURI(src)} alt={label} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
        {showLabel && label && (
          <div style={{ position: 'absolute', bottom: 10, left: 12, fontFamily: 'ui-monospace, monospace', fontSize: 10, color: 'rgba(255,255,255,0.85)', textShadow: '0 1px 2px rgba(0,0,0,0.3)', letterSpacing: 0.4 }}>
            [ {label} ]
          </div>
        )}
      </div>
    );
  }

  return (
    <div style={{ position: 'relative', aspectRatio: aspect, width: '100%', borderRadius: rounded, overflow: 'hidden', ...style }}>
      <svg width="100%" height="100%" preserveAspectRatio="none" viewBox="0 0 400 300" style={{ display: 'block' }}>
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={a} />
            <stop offset="60%" stopColor={b} />
            <stop offset="100%" stopColor={c} />
          </linearGradient>
          <pattern id={id + 'p'} width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(15)">
            <rect width="8" height="8" fill="transparent"/>
            <rect width="1" height="8" fill="rgba(255,255,255,0.08)"/>
          </pattern>
        </defs>
        <rect width="400" height="300" fill={`url(#${id})`}/>
        <rect width="400" height="300" fill={`url(#${id}p)`}/>
        {/* Soft horizon band evoking sea + sky */}
        <rect y="160" width="400" height="2" fill="rgba(255,255,255,0.25)"/>
        <circle cx="320" cy="80" r="28" fill="rgba(255,255,255,0.18)"/>
      </svg>
      {showLabel && label && (
        <div style={{ position: 'absolute', bottom: 10, left: 12, fontFamily: 'ui-monospace, monospace', fontSize: 10, color: 'rgba(255,255,255,0.85)', textShadow: '0 1px 2px rgba(0,0,0,0.3)', letterSpacing: 0.4 }}>
          [ {label} ]
        </div>
      )}
    </div>
  );
};

// Iconos minimalistas en línea (stroke-based, 1.6)
const Icon = ({ name, size = 20, color = 'currentColor', stroke = 1.6 }) => {
  const paths = {
    arrowRight: 'M5 12h14M13 6l6 6-6 6',
    arrowUp: 'M12 5v14M6 11l6-6 6 6',
    plane: 'M2 16L22 7l-3 11-7-3-3 5-2-5-5-1 1-2z',
    car: 'M5 17h14M6 17v-5l2-5h8l2 5v5M8 12h8M7 17a2 2 0 104 0M13 17a2 2 0 104 0',
    calendar: 'M3 8h18M7 3v4M17 3v4M4 8v12h16V8H4',
    users: 'M9 11a4 4 0 100-8 4 4 0 000 8zM2 21v-2a6 6 0 0112 0v2M16 11a4 4 0 100-8M22 21v-2a6 6 0 00-4-5.6',
    pin: 'M12 22s-8-8-8-14a8 8 0 1116 0c0 6-8 14-8 14zM12 10a2 2 0 100-4 2 2 0 000 4z',
    clock: 'M12 6v6l4 2M22 12a10 10 0 11-20 0 10 10 0 0120 0z',
    star: 'M12 2l3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1L12 2z',
    check: 'M5 12l5 5 9-11',
    whatsapp: 'M12 3a9 9 0 00-7.8 13.5L3 21l4.6-1.2A9 9 0 1012 3zm0 16.4a7.4 7.4 0 01-3.8-1.1l-.3-.2-2.7.7.7-2.6-.2-.3a7.4 7.4 0 1110.9 2.6 7.4 7.4 0 01-4.6.9zM16 14c-.2-.1-1.2-.6-1.4-.7-.2-.1-.3-.1-.5.1l-.6.8c-.1.1-.2.2-.4.1-.5-.2-1-.5-1.5-.9-.4-.4-.8-.9-1.1-1.4 0-.2 0-.3.1-.4l.3-.3.2-.3v-.3c-.1-.1-.5-1.1-.7-1.5-.1-.4-.3-.4-.5-.4h-.4a.9.9 0 00-.6.2c-.3.3-.8.7-.8 1.7 0 1 .7 2 .8 2.1.1.2 1.5 2.3 3.6 3.1.5.2.9.3 1.2.4.5.2.9.2 1.3.1.4-.1 1.2-.5 1.3-1 .2-.4.2-.8.1-1l-.3-.2z',
    chevron: 'M9 6l6 6-6 6',
    chevronDown: 'M6 9l6 6 6-6',
    search: 'M11 19a8 8 0 100-16 8 8 0 000 16zM21 21l-4.3-4.3',
    globe: 'M12 22a10 10 0 100-20 10 10 0 000 20zM2 12h20M12 2a15 15 0 010 20M12 2a15 15 0 000 20',
    shield: 'M12 2l9 4v6c0 5-4 9-9 10-5-1-9-5-9-10V6l9-4z',
    leaf: 'M21 3c-7 0-15 3-15 13 0 2 1 5 1 5s3-9 13-13c0 0-5 3-8 8',
    heart: 'M12 21s-7-4.5-9.5-9A5.5 5.5 0 0112 6a5.5 5.5 0 019.5 6C19 16.5 12 21 12 21z',
    menu: 'M3 6h18M3 12h18M3 18h18',
    phone: 'M22 16.9v3a2 2 0 01-2.2 2 20 20 0 01-8.6-3.1 20 20 0 01-6-6A20 20 0 012 4.2 2 2 0 014 2h3a2 2 0 012 1.7c.1.9.3 1.8.6 2.6a2 2 0 01-.5 2.1L7.9 9.6a16 16 0 006 6l1.2-1.2a2 2 0 012.1-.5c.8.3 1.7.5 2.6.6a2 2 0 011.7 2z',
    mail: 'M4 4h16c1 0 2 1 2 2v12c0 1-1 2-2 2H4c-1 0-2-1-2-2V6c0-1 1-2 2-2zM22 6l-10 7L2 6',
    instagram: 'M16 3H8a5 5 0 00-5 5v8a5 5 0 005 5h8a5 5 0 005-5V8a5 5 0 00-5-5zM12 8a4 4 0 110 8 4 4 0 010-8zM17.5 6.5h.01',
    facebook: 'M18 2h-3a5 5 0 00-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 011-1h3V2z',
  };
  if (name === 'whatsapp') {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill={color} stroke="none" aria-hidden="true">
        <path fillRule="evenodd" clipRule="evenodd" d={paths.whatsapp} />
      </svg>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[name]} />
    </svg>
  );
};

// WhatsApp flotante fijo en viewport
const WhatsappFAB = ({ bottom = 24, right = 24, label }) => {
  const [hover, setHover] = React.useState(false);
  const openWhatsApp = (e) => {
    e.preventDefault();
    window.open('https://wa.me/529841068542?text=' + encodeURIComponent('Hola OnRoute! Me gustaría cotizar un traslado o tour.'), '_blank', 'noopener,noreferrer');
  };
  return (
    <div style={{ position: 'fixed', bottom, right, zIndex: 999, display: 'flex', alignItems: 'center', gap: 12 }}>
      {label && (
        <button
          type="button"
          onClick={openWhatsApp}
          onMouseEnter={() => setHover(true)}
          onMouseLeave={() => setHover(false)}
          style={{
            background: '#fff', padding: '8px 14px', borderRadius: 999, fontSize: 12, fontWeight: 600, color: '#0a0a0a',
            border: 'none', cursor: 'pointer',
            boxShadow: '0 4px 20px rgba(0,0,0,0.12)', opacity: hover ? 1 : 0.95, transition: 'all .2s',
            whiteSpace: 'nowrap',
          }}
        >{label}</button>
      )}
      <button
        type="button"
        aria-label={label || 'WhatsApp'}
        onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}
        onClick={openWhatsApp}
        style={{
          width: 56, height: 56, borderRadius: '50%', border: 'none', cursor: 'pointer',
          background: '#25D366', color: '#fff',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          boxShadow: hover ? '0 8px 28px rgba(37,211,102,0.5)' : '0 4px 18px rgba(37,211,102,0.35)',
          transform: hover ? 'scale(1.08)' : 'scale(1)',
          transition: 'all .2s cubic-bezier(.2,.7,.3,1)',
        }}
      >
        <Icon name="whatsapp" size={30} />
      </button>
    </div>
  );
};

// Selector de idioma compacto
const LangToggle = ({ lang, onChange, dark = false }) => {
  const base = dark ? 'rgba(255,255,255,0.7)' : 'rgba(10,10,10,0.55)';
  const active = dark ? '#fff' : '#0a0a0a';
  return (
    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 2, fontSize: 12, fontWeight: 600, letterSpacing: 0.4, fontFamily: 'Inter, sans-serif' }}>
      <button onClick={() => onChange('es')} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '4px 6px', color: lang === 'es' ? active : base, fontWeight: lang === 'es' ? 700 : 500 }}>ES</button>
      <span style={{ color: base }}>/</span>
      <button onClick={() => onChange('en')} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '4px 6px', color: lang === 'en' ? active : base, fontWeight: lang === 'en' ? 700 : 500 }}>EN</button>
    </div>
  );
};

// Cotizador funcional (validación real, estados de loading)
const Booker = ({ t, variant = 'card', accent = '#1FA84A' }) => {
  const [from, setFrom] = React.useState('');
  const [to, setTo] = React.useState('');
  const [date, setDate] = React.useState('');
  const [pax, setPax] = React.useState(2);
  const [round, setRound] = React.useState(false);
  const [state, setState] = React.useState('idle'); // idle | loading | quoted
  const [price, setPrice] = React.useState(null);
  const [errors, setErrors] = React.useState({});

  const isValid = from.trim() && to.trim() && date;

  const submit = (e) => {
    e.preventDefault();
    const errs = {};
    if (!from.trim()) errs.from = true;
    if (!to.trim()) errs.to = true;
    if (!date) errs.date = true;
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setState('loading');
    setTimeout(() => {
      // Simula precio en base a pasajeros y si es round trip
      const base = 89 + pax * 8;
      setPrice((round ? base * 1.8 : base).toFixed(0));
      setState('quoted');
    }, 900);
  };

  const reset = () => { setState('idle'); setPrice(null); };

  const isInline = variant === 'inline';
  const isDark = variant === 'dark';

  const fieldBg = isDark ? 'rgba(255,255,255,0.08)' : '#fff';
  const fieldBorder = isDark ? 'rgba(255,255,255,0.15)' : 'rgba(10,10,10,0.08)';
  const fieldText = isDark ? '#fff' : '#0a0a0a';
  const labelColor = isDark ? 'rgba(255,255,255,0.7)' : 'rgba(10,10,10,0.55)';

  const Field = ({ label, icon, children, err }) => (
    <div style={{ flex: 1, minWidth: 0 }}>
      <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: 1, color: err ? '#dc2626' : labelColor, textTransform: 'uppercase', marginBottom: 6, fontFamily: 'Inter, sans-serif' }}>{label}</div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, background: fieldBg, border: `1px solid ${err ? '#dc2626' : fieldBorder}`, borderRadius: 10, padding: '10px 12px', transition: 'all .15s' }}>
        <div style={{ color: err ? '#dc2626' : accent, display: 'flex' }}><Icon name={icon} size={16} stroke={1.8} /></div>
        {children}
      </div>
    </div>
  );

  if (state === 'quoted') {
    return (
      <div style={{
        background: isDark ? 'rgba(255,255,255,0.06)' : '#fff',
        border: `1px solid ${fieldBorder}`,
        borderRadius: 16, padding: 24,
        boxShadow: isInline ? 'none' : '0 12px 40px rgba(0,0,0,0.12)',
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 18 }}>
          <div>
            <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: 1.5, color: labelColor, textTransform: 'uppercase', marginBottom: 4 }}>{t.price}</div>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
              <span style={{ fontSize: 44, fontWeight: 800, color: fieldText, letterSpacing: -1.5, fontFamily: 'Archivo, sans-serif', lineHeight: 1 }}>${price}</span>
              <span style={{ fontSize: 14, color: labelColor, fontWeight: 600 }}>USD</span>
            </div>
          </div>
          <button onClick={reset} style={{ background: 'none', border: 'none', cursor: 'pointer', color: labelColor, fontSize: 12, fontWeight: 600, textDecoration: 'underline' }}>Editar</button>
        </div>
        <div style={{ fontSize: 13, color: labelColor, marginBottom: 16, lineHeight: 1.5 }}>
          <div>{from} → {to}</div>
          <div>{date} · {pax} pax {round && '· ida y vuelta'}</div>
        </div>
        <button style={{
          width: '100%', padding: '14px 18px', borderRadius: 10, border: 'none', cursor: 'pointer',
          background: accent, color: '#fff', fontSize: 14, fontWeight: 700, letterSpacing: 0.3,
          display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
          fontFamily: 'Inter, sans-serif',
        }}>
          Reservar ahora <Icon name="arrowRight" size={16} stroke={2.2} />
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={submit} style={{
      background: isInline ? 'transparent' : (isDark ? 'rgba(255,255,255,0.06)' : '#fff'),
      border: isInline ? 'none' : `1px solid ${fieldBorder}`,
      borderRadius: 16, padding: isInline ? 0 : 20,
      boxShadow: isInline ? 'none' : (isDark ? '0 12px 40px rgba(0,0,0,0.3)' : '0 12px 40px rgba(0,0,0,0.08)'),
      backdropFilter: isDark ? 'blur(12px)' : 'none',
    }}>
      {!isInline && (
        <div style={{ fontSize: 14, fontWeight: 700, color: fieldText, marginBottom: 14, letterSpacing: -0.2, fontFamily: 'Inter, sans-serif' }}>
          {t.title}
        </div>
      )}
      <div className="resp-split" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 10 }}>
        <Field label={t.from} icon="plane" err={errors.from}>
          <input value={from} onChange={(e) => { setFrom(e.target.value); setErrors({ ...errors, from: false }); }}
            placeholder={t.fromPH}
            style={{ flex: 1, border: 'none', background: 'transparent', outline: 'none', fontSize: 13, color: fieldText, fontWeight: 500, fontFamily: 'Inter, sans-serif', minWidth: 0 }}/>
        </Field>
        <Field label={t.to} icon="pin" err={errors.to}>
          <input value={to} onChange={(e) => { setTo(e.target.value); setErrors({ ...errors, to: false }); }}
            placeholder={t.toPH}
            style={{ flex: 1, border: 'none', background: 'transparent', outline: 'none', fontSize: 13, color: fieldText, fontWeight: 500, fontFamily: 'Inter, sans-serif', minWidth: 0 }}/>
        </Field>
      </div>
      <div className="resp-split" style={{ display: 'grid', gridTemplateColumns: '1.2fr 0.8fr', gap: 10, marginBottom: 12 }}>
        <Field label={t.date} icon="calendar" err={errors.date}>
          <input type="date" value={date} onChange={(e) => { setDate(e.target.value); setErrors({ ...errors, date: false }); }}
            style={{ flex: 1, border: 'none', background: 'transparent', outline: 'none', fontSize: 13, color: fieldText, fontWeight: 500, fontFamily: 'Inter, sans-serif', minWidth: 0 }}/>
        </Field>
        <Field label={t.pax} icon="users">
          <select value={pax} onChange={(e) => setPax(+e.target.value)}
            style={{ flex: 1, border: 'none', background: 'transparent', outline: 'none', fontSize: 13, color: fieldText, fontWeight: 500, fontFamily: 'Inter, sans-serif', minWidth: 0, appearance: 'none' }}>
            {[1,2,3,4,5,6,8,10,12,16].map(n => <option key={n} value={n} style={{ color: '#0a0a0a' }}>{n}</option>)}
          </select>
        </Field>
      </div>
      <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: labelColor, fontWeight: 600, marginBottom: 14, cursor: 'pointer', userSelect: 'none' }}>
        <input type="checkbox" checked={round} onChange={(e) => setRound(e.target.checked)} style={{ accentColor: accent, width: 14, height: 14 }}/>
        {t.round}
      </label>
      <button type="submit" disabled={state === 'loading'} style={{
        width: '100%', padding: '14px 18px', borderRadius: 10, border: 'none', cursor: state === 'loading' ? 'wait' : 'pointer',
        background: isValid ? accent : (isDark ? 'rgba(255,255,255,0.2)' : 'rgba(10,10,10,0.88)'),
        color: '#fff', fontSize: 13, fontWeight: 700, letterSpacing: 0.5,
        display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
        transition: 'all .15s', fontFamily: 'Inter, sans-serif',
        opacity: state === 'loading' ? 0.7 : 1,
      }}>
        {state === 'loading' ? (
          <>
            <span style={{ width: 14, height: 14, border: '2px solid rgba(255,255,255,0.4)', borderTopColor: '#fff', borderRadius: '50%', animation: 'spin 0.8s linear infinite' }}/>
            Calculando...
          </>
        ) : (
          <>{t.submit} <Icon name="arrowRight" size={16} stroke={2.2} /></>
        )}
      </button>
      <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
    </form>
  );
};

// Helpers compartidos: fechas sin desfase horario + motor de tarifas dinámicas de tours
const ES_MONTHS = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
];
const EN_MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const formatMXN = (val) => {
  const num = Number(val);
  if (!Number.isFinite(num)) return '$0.00';
  return '$' + num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};

const getTodayLocalISO = () => {
  if (typeof globalThis.Temporal !== 'undefined' && globalThis.Temporal?.Now?.plainDateISO) {
    try {
      return globalThis.Temporal.Now.plainDateISO().toString();
    } catch (e) {}
  }
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const parsePlainCalendarDate = (isoDate) => {
  if (!isoDate || typeof isoDate !== 'string') return null;
  const trimmed = isoDate.trim();
  if (typeof globalThis.Temporal !== 'undefined' && globalThis.Temporal?.PlainDate?.from) {
    try {
      const pd = globalThis.Temporal.PlainDate.from(trimmed);
      return { year: pd.year, month: pd.month, day: pd.day };
    } catch (e) {}
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) return null;
  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  const day = parseInt(match[3], 10);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { year, month, day };
};

const formatBookingDate = (isoDate, lang = 'es') => {
  const parts = parsePlainCalendarDate(isoDate);
  if (!parts) return '';
  if (lang === 'en') {
    return `${EN_MONTHS[parts.month - 1]} ${parts.day}`;
  }
  return `${parts.day} de ${ES_MONTHS[parts.month - 1]}`;
};

const parseTourPricing = (meta = {}, fallbackPriceStr = '') => {
  const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
  const toPosNum = (v) => {
    if (v === null || v === undefined || v === '') return null;
    const n = typeof v === 'number' ? v : parseFloat(String(v).replace(/[$,\s]/g, ''));
    return Number.isFinite(n) && n > 0 ? round2(n) : null;
  };

  let tiers = [];
  const rawTarifas = Array.isArray(meta['tarifas-dinamicas']) ? meta['tarifas-dinamicas'][0] : meta['tarifas-dinamicas'];
  if (rawTarifas) {
    try {
      const parsed = typeof rawTarifas === 'string' ? JSON.parse(rawTarifas) : rawTarifas;
      if (Array.isArray(parsed)) {
        tiers = parsed
          .map(r => {
            const personas = parseInt(r.personas, 10) || 0;
            let total_redondo = toPosNum(r.total_redondo);
            let pp_redondo = toPosNum(r.pp_redondo);
            let total_ida = toPosNum(r.total_ida);
            let pp_ida = toPosNum(r.pp_ida);
            if (personas >= 1) {
              if (total_redondo === null && pp_redondo !== null) total_redondo = round2(pp_redondo * personas);
              if (pp_redondo === null && total_redondo !== null) pp_redondo = round2(total_redondo / personas);
              if (total_ida === null && pp_ida !== null) total_ida = round2(pp_ida * personas);
              if (pp_ida === null && total_ida !== null) pp_ida = round2(total_ida / personas);
            }
            return { personas, total_redondo, pp_redondo, total_ida, pp_ida };
          })
          .filter(r => r.personas >= 1 && (r.total_redondo !== null || r.total_ida !== null))
          .sort((a, b) => a.personas - b.personas);
      }
    } catch (e) {
      tiers = [];
    }
  }

  const rawMin = Array.isArray(meta['min-personas']) ? meta['min-personas'][0] : meta['min-personas'];
  const rawMax = Array.isArray(meta['num-personas']) ? meta['num-personas'][0] : meta['num-personas'];
  const rawAllowOneWay = Array.isArray(meta['permite-solo-ida']) ? meta['permite-solo-ida'][0] : meta['permite-solo-ida'];
  const rawDefaultRound = Array.isArray(meta['redondo-por-defecto']) ? meta['redondo-por-defecto'][0] : meta['redondo-por-defecto'];
  const rawBasePrice = Array.isArray(meta.precio) ? meta.precio[0] : meta.precio;

  const hasDynamicTiers = tiers.length > 0;
  const hasOneWayRates = tiers.some(r => r.total_ida !== null || r.pp_ida !== null);
  const allowOneWay = rawAllowOneWay !== 'false' && (hasOneWayRates || !hasDynamicTiers);
  const defaultRoundTrip = rawDefaultRound !== 'false';

  const parsedMin = parseInt(rawMin, 10);
  const tierMinPax = hasDynamicTiers ? tiers[0].personas : 2;
  const minPax = Math.max(2, Number.isFinite(parsedMin) ? parsedMin : tierMinPax);

  const parsedMax = parseInt(rawMax, 10);
  const maxPax = hasDynamicTiers
    ? Math.max(minPax, tiers[tiers.length - 1].personas)
    : Math.max(minPax, Number.isFinite(parsedMax) && parsedMax > 0 ? parsedMax : 12);

  const basePrice = toPosNum(rawBasePrice) || toPosNum(fallbackPriceStr) || 0;

  let lowestPerPerson = null;
  if (hasDynamicTiers) {
    tiers.forEach(r => {
      if (r.pp_redondo && (lowestPerPerson === null || r.pp_redondo < lowestPerPerson)) {
        lowestPerPerson = r.pp_redondo;
      }
      if (allowOneWay && r.pp_ida && (lowestPerPerson === null || r.pp_ida < lowestPerPerson)) {
        lowestPerPerson = r.pp_ida;
      }
    });
  } else if (basePrice > 0) {
    lowestPerPerson = basePrice;
  }

  return {
    tiers,
    hasDynamicTiers,
    hasOneWayRates,
    allowOneWay,
    defaultRoundTrip,
    minPax,
    maxPax,
    basePrice,
    lowestPerPerson,
    displayFromPrice: lowestPerPerson ? formatMXN(lowestPerPerson) : 'Por cotizar',
  };
};

const computeTourPrice = (pricing, pax, roundTrip) => {
  const safePax = Math.max(pricing.minPax || 2, Number(pax) || 2);
  if (pricing.hasDynamicTiers && pricing.tiers.length > 0) {
    let tier = pricing.tiers.find(r => r.personas === safePax);
    if (!tier) {
      const lower = pricing.tiers.filter(r => r.personas <= safePax);
      tier = lower.length ? lower[lower.length - 1] : pricing.tiers[0];
    }

    const useOneWay = !roundTrip && pricing.allowOneWay && (tier.total_ida !== null || tier.pp_ida !== null);
    const total = useOneWay
      ? (tier.total_ida !== null ? tier.total_ida : Math.round(tier.pp_ida * safePax * 100) / 100)
      : (tier.total_redondo !== null ? tier.total_redondo : Math.round((tier.pp_redondo || 0) * safePax * 100) / 100);
    const unitPrice = useOneWay
      ? (tier.pp_ida !== null ? tier.pp_ida : Math.round((total / safePax) * 100) / 100)
      : (tier.pp_redondo !== null ? tier.pp_redondo : Math.round((total / safePax) * 100) / 100);

    const minTier = pricing.tiers.find(r => r.personas === pricing.minPax) || pricing.tiers[0];
    const baseModePP = useOneWay ? (minTier.pp_ida || 0) : (minTier.pp_redondo || 0);
    const savingsPerPerson = baseModePP > unitPrice ? Math.round((baseModePP - unitPrice) * 100) / 100 : 0;

    return {
      unitPrice,
      total,
      tier,
      isOneWayRate: useOneWay,
      needsOneWayQuote: !roundTrip && !useOneWay,
      savingsPerPerson,
    };
  }

  const unitPrice = pricing.basePrice || 0;
  const total = Math.round(unitPrice * safePax * 100) / 100;
  return {
    unitPrice,
    total,
    tier: null,
    isOneWayRate: false,
    needsOneWayQuote: !roundTrip,
    savingsPerPerson: 0,
  };
};

// Construcción de grilla de calendario (42 celdas, lunes a domingo) sin desfase horario
const ES_WEEKDAYS = ['LU', 'MA', 'MI', 'JU', 'VI', 'SÁ', 'DO'];
const EN_WEEKDAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];

const toISODate = (year, month, day) =>
  `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

const buildCalendarGrid = (year, month) => {
  // month: 1..12. getUTCDay(): 0=Dom..6=Sab -> lunes-primero: 0=Lun..6=Dom
  const firstDow = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const prevMonthDate = new Date(Date.UTC(year, month - 1, 0));
  const prevYear = prevMonthDate.getUTCFullYear();
  const prevMonth = prevMonthDate.getUTCMonth() + 1;
  const daysInPrev = prevMonthDate.getUTCDate();
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;

  const cells = [];
  for (let i = firstDow - 1; i >= 0; i--) {
    const d = daysInPrev - i;
    cells.push({ year: prevYear, month: prevMonth, day: d, iso: toISODate(prevYear, prevMonth, d), outside: true });
  }
  for (let d = 1; d <= daysInMonth; d++) {
    cells.push({ year, month, day: d, iso: toISODate(year, month, d), outside: false });
  }
  let nextDay = 1;
  while (cells.length < 42) {
    cells.push({ year: nextYear, month: nextMonth, day: nextDay, iso: toISODate(nextYear, nextMonth, nextDay), outside: true });
    nextDay++;
  }
  return cells;
};

// Campo de fecha con calendario desplegable personalizado (formato "2 de noviembre", sin selector nativo del navegador)
const TourDateField = ({
  id,
  value,
  onChange,
  lang = 'es',
  invalid = false,
  describedBy,
  accent = '#1FA84A',
  compact = false,
  placeholderText,
}) => {
  const wrapRef = React.useRef(null);
  const triggerRef = React.useRef(null);
  const todayISO = React.useMemo(() => getTodayLocalISO(), []);
  const todayParts = React.useMemo(() => parsePlainCalendarDate(todayISO) || { year: 2026, month: 11, day: 1 }, [todayISO]);

  const initialView = parsePlainCalendarDate(value) || todayParts;
  const [open, setOpen] = React.useState(false);
  const [viewYear, setViewYear] = React.useState(initialView.year);
  const [viewMonth, setViewMonth] = React.useState(initialView.month);

  React.useEffect(() => {
    const parsed = parsePlainCalendarDate(value);
    if (parsed) {
      setViewYear(parsed.year);
      setViewMonth(parsed.month);
    }
  }, [value]);

  React.useEffect(() => {
    const btn = triggerRef.current;
    if (!btn) return;
    const onForceOpen = () => setOpen(true);
    btn.addEventListener('onr-open-date-picker', onForceOpen);
    return () => btn.removeEventListener('onr-open-date-picker', onForceOpen);
  }, []);

  React.useEffect(() => {
    if (!open) return;
    const onDocPointer = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        setOpen(false);
        if (triggerRef.current) triggerRef.current.focus();
      }
    };
    document.addEventListener('pointerdown', onDocPointer);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onDocPointer);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const formatted = formatBookingDate(value, lang);
  const placeholder = placeholderText || (
    compact
      ? (lang === 'es' ? 'Selecciona fecha' : 'Select date')
      : (lang === 'es' ? 'Selecciona una fecha de reserva' : 'Select a booking date')
  );
  const panelId = id ? `${id}-calendar` : 'onr-calendar-panel';

  const canGoPrev = viewYear > todayParts.year || (viewYear === todayParts.year && viewMonth > todayParts.month);
  const goPrevMonth = () => {
    if (!canGoPrev) return;
    if (viewMonth === 1) {
      setViewYear(viewYear - 1);
      setViewMonth(12);
    } else {
      setViewMonth(viewMonth - 1);
    }
  };
  const goNextMonth = () => {
    if (viewMonth === 12) {
      setViewYear(viewYear + 1);
      setViewMonth(1);
    } else {
      setViewMonth(viewMonth + 1);
    }
  };

  const monthRaw = lang === 'en' ? EN_MONTHS[viewMonth - 1] : ES_MONTHS[viewMonth - 1];
  const monthTitle = monthRaw.charAt(0).toUpperCase() + monthRaw.slice(1) + ' ' + viewYear;
  const weekdays = lang === 'en' ? EN_WEEKDAYS : ES_WEEKDAYS;
  const cells = React.useMemo(() => buildCalendarGrid(viewYear, viewMonth), [viewYear, viewMonth]);

  const selectDate = (iso) => {
    if (iso < todayISO) return;
    onChange(iso);
    setOpen(false);
    if (triggerRef.current) triggerRef.current.focus();
  };

  return (
    <div ref={wrapRef} className="onr-date-wrap">
      <input type="hidden" name="booking_date" value={value || ''} />
      <button
        ref={triggerRef}
        id={id}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={panelId}
        aria-invalid={invalid ? 'true' : undefined}
        aria-describedby={describedBy}
        onClick={() => setOpen(o => !o)}
        className={`onr-date-field${compact ? ' is-compact' : ''}${open ? ' is-open' : ''}${invalid ? ' is-invalid' : ''}`}
      >
        <span style={{ color: invalid ? '#dc2626' : accent, display: 'inline-flex', flexShrink: 0 }} aria-hidden="true">
          <Icon name="calendar" size={compact ? 14 : 16} stroke={2} />
        </span>
        <span style={{
          flex: 1,
          fontSize: compact ? 13 : 13.5,
          fontWeight: formatted ? 600 : 500,
          color: formatted ? '#0a0a0a' : 'rgba(10,10,10,0.55)',
          lineHeight: 1.3,
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
        }}>
          {formatted || placeholder}
        </span>
        <span
          aria-hidden="true"
          style={{
            color: 'rgba(10,10,10,0.42)',
            display: 'inline-flex',
            flexShrink: 0,
            transform: open ? 'rotate(180deg)' : 'rotate(0deg)',
            transition: 'transform 0.16s ease',
          }}
        >
          <Icon name="chevronDown" size={14} stroke={2} />
        </span>
      </button>

      {open && (
        <div
          id={panelId}
          role="dialog"
          aria-modal="false"
          aria-label={lang === 'es' ? `Calendario, ${monthTitle}` : `Calendar, ${monthTitle}`}
          className="onr-cal-popover"
        >
          <div className="onr-cal-header">
            <button
              type="button"
              className="onr-cal-nav"
              disabled={!canGoPrev}
              onClick={goPrevMonth}
              aria-label={lang === 'es' ? 'Mes anterior' : 'Previous month'}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M15 18l-6-6 6-6" />
              </svg>
            </button>
            <div className="onr-cal-title">{monthTitle}</div>
            <button
              type="button"
              className="onr-cal-nav"
              onClick={goNextMonth}
              aria-label={lang === 'es' ? 'Mes siguiente' : 'Next month'}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M9 18l6-6-6-6" />
              </svg>
            </button>
          </div>

          <div className="onr-cal-weekdays" aria-hidden="true">
            {weekdays.map(w => (
              <div key={w} className="onr-cal-weekday">{w}</div>
            ))}
          </div>

          <div className="onr-cal-grid" role="grid" aria-label={monthTitle}>
            {cells.map(cell => {
              const isPast = cell.iso < todayISO;
              const isSelected = value === cell.iso;
              const isToday = cell.iso === todayISO;
              const classes = [
                'onr-cal-day',
                cell.outside ? 'is-outside' : '',
                isPast ? 'is-past' : '',
                isToday ? 'is-today' : '',
                isSelected ? 'is-selected' : '',
              ].filter(Boolean).join(' ');
              const dayLabel = formatBookingDate(cell.iso, lang);

              return (
                <button
                  key={cell.iso}
                  type="button"
                  disabled={isPast}
                  onClick={() => selectDate(cell.iso)}
                  aria-label={`${dayLabel}, ${cell.year}`}
                  aria-pressed={isSelected}
                  aria-current={isToday ? 'date' : undefined}
                  className={classes}
                >
                  {cell.day}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

// Hook dinámico para cargar tours desde WordPress REST API
const useWPTours = () => {
  const [tours, setTours] = React.useState([]);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    // wp/v2/tours-y-actividades con _embed para traer la imagen destacada
    fetch('https://onroutemx.com/wp-json/wp/v2/tours-y-actividades?_embed=true&per_page=100')
      .then(res => res.json())
      .then(data => {
        const mapped = data.map(post => {
          const meta = post.mis_datos || {};
          const pricing = parseTourPricing(meta);
          let imgKey = post._embedded && post._embedded['wp:featuredmedia'] ? post._embedded['wp:featuredmedia'][0].source_url : 'tulum-tour';
          
          return {
            id: post.id,
            t: post.title.rendered,
            slug: post.slug,
            loc: meta.ubicacion ? meta.ubicacion[0] : 'Riviera Maya',
            price: pricing.displayFromPrice,
            pricing,
            dur: meta['duracion-del-recorrido'] ? meta['duracion-del-recorrido'][0] : 'Varía',
            rating: 5.0, // Hardcoded rating temporal
            rev: Math.floor(Math.random() * 200) + 50, // Temporal random reviews count
            tags: meta['tipo-de-actividad'] || [],
            img: imgKey,
            isURL: imgKey.startsWith('http'),
            meta: meta,
            content: post.content ? post.content.rendered : ''
          };
        });
        setTours(mapped);
        setLoading(false);
      })
      .catch(err => {
        console.error("Error cargando tours:", err);
        setLoading(false);
      });
  }, []);

  return { tours, loading };
};

// Hook dinámico para cargar entradas de Blog desde WordPress REST API
const useWPPosts = (count = 3) => {
  const [posts, setPosts] = React.useState([]);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    fetch(`https://onroutemx.com/wp-json/wp/v2/posts?_embed=true&per_page=${count}&status=publish`)
      .then(res => res.json())
      .then(data => {
        const mapped = data.map(post => {
          // Imagen destacada
          const img = post._embedded && post._embedded['wp:featuredmedia'] && post._embedded['wp:featuredmedia'][0]
            ? post._embedded['wp:featuredmedia'][0].source_url
            : null;
          // Categoría
          const cats = post._embedded && post._embedded['wp:term'] ? post._embedded['wp:term'][0] : [];
          const cat = cats.length > 0 ? cats[0].name : 'OnRoute';
          // Extracto limpio (quitar tags HTML)
          const excerpt = post.excerpt.rendered.replace(/<[^>]+>/g, '').replace(/&#8230;/g, '…').trim();
          // Tiempo estimado de lectura (aprox. 200 palabras/min)
          const wordCount = post.content.rendered.replace(/<[^>]+>/g, '').split(' ').length;
          const readMin = Math.max(1, Math.ceil(wordCount / 200));
          
          // Autor
          const authorData = post._embedded && post._embedded.author ? post._embedded.author[0] : null;
          const author = {
            name: authorData ? authorData.name : 'Equipo OnRoute',
            avatar: authorData && authorData.avatar_urls ? authorData.avatar_urls['96'] : null,
            role: authorData && authorData.description ? authorData.description : 'Redactor de viajes',
          };
          
          // Etiquetas
          const terms = post._embedded && post._embedded['wp:term'] ? post._embedded['wp:term'] : [];
          const tags = terms.length > 1 ? terms[1].map(t => t.name) : [];

          return {
            id: post.id,
            slug: post.slug,
            t: post.title.rendered,
            excerpt,
            content: post.content.rendered,
            cat,
            readMin,
            wordCount,
            author,
            tags,
            img,
            isURL: !!img,
            link: post.link,
            date: new Date(post.date).toLocaleDateString('es-MX', { month: 'short', day: 'numeric', year: 'numeric' }),
          };
        });
        setPosts(mapped);
        setLoading(false);
      })
      .catch(err => {
        console.error('Error cargando blog:', err);
        setLoading(false);
      });
  }, [count]);

  return { posts, loading };
};

Object.assign(window, {
  OnrouteLogo,
  ImagePlaceholder,
  Icon,
  WhatsappFAB,
  LangToggle,
  Booker,
  TourDateField,
  formatMXN,
  getTodayLocalISO,
  formatBookingDate,
  parseTourPricing,
  computeTourPrice,
  useWPTours,
  useWPPosts,
});

