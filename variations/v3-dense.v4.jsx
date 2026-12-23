// Variación 3: RICA EN INFO (v4 — tarifas conectadas al Tabulador + tema Claro/Oscuro)
// Conserva intactas las tarjetas de rutas, cotizador, FX unificado y enlaces de WhatsApp.

const FALLBACK_POPULAR_CARD_SHELLS = [
  { id: 'tqo-tulum-centro',  from: 'TQO', to: 'Tulum Centro',               to_en: 'Tulum Centro',      dur: '50 – 55 min' },
  { id: 'tqo-veleta-palmas', from: 'TQO', to: 'Colonia La Veleta / Palmas', to_en: 'Colonia La Veleta / Palmas', dur: '45 – 50 min' },
  { id: 'tqo-zona-hotelera', from: 'TQO', to: 'Zona Hotelera de Tulum',     to_en: 'Tulum Hotel Zone',  dur: '1h 10m – 1h 25m' },
  { id: 'tqo-bacalar',       from: 'TQO', to: 'Laguna de Bacalar',          to_en: 'Bacalar Lagoon',    dur: '2h 40m' },
  { id: 'tqo-valladolid',    from: 'TQO', to: 'Valladolid, Yucatán',        to_en: 'Valladolid, Yucatán', dur: '1h 55m' },
  { id: 'tqo-merida',        from: 'TQO', to: 'Mérida, Yucatán',            to_en: 'Mérida, Yucatán',   dur: '3h 40m' },
  { id: 'cun-tulum-centro',  from: 'CUN', to: 'Tulum Centro',               to_en: 'Tulum Centro',      dur: '1h 45m' },
  { id: 'cun-zona-hotelera', from: 'CUN', to: 'Zona Hotelera de Tulum',     to_en: 'Tulum Hotel Zone',  dur: '1h 55m – 2h 15m' },
];

const V3Dense = ({ lang, setLang, onNavigate }) => {
  const t = window.COPY[lang];
  const accent = 'var(--onr-accent)';
  const accentTx = 'var(--onr-accent-text)';
  const accentCta = 'var(--onr-accent-cta)';
  const scrollRef = React.useRef(null);
  const [menuOpen, setMenuOpen] = React.useState(false);
  const marqueeRef = React.useRef(null);
  const marqueeState = React.useRef({
    pos: 0,
    isHovered: false,
    isFocused: false,
    isTouching: false,
    isDragging: false,
    dragMoved: false,
    startX: 0,
    startScrollLeft: 0,
    resumeAt: 0,
    initialized: false,
  });

  const [fxState, setFxState] = React.useState(() =>
    window.OnRouteFX
      ? window.OnRouteFX.getState()
      : { status: 'unavailable', available: false, rate: null, dateHumanEs: '', dateHumanEn: '' }
  );

  React.useEffect(() => {
    if (!window.OnRouteFX || !window.OnRouteFX.subscribe) return;
    setFxState(window.OnRouteFX.getState());
    return window.OnRouteFX.subscribe(setFxState);
  }, []);

  const [ratesState, setRatesState] = React.useState(() =>
    window.OnRoutePublishedRates
      ? window.OnRoutePublishedRates.getState()
      : { status: 'unverified', verified: false }
  );

  React.useEffect(() => {
    if (!window.OnRoutePublishedRates) return;
    const unsub = window.OnRoutePublishedRates.subscribe(setRatesState);
    window.OnRoutePublishedRates.load();
    return unsub;
  }, []);

  const cardDefs = (
    ratesState.verified &&
    ratesState.routeCatalog &&
    Array.isArray(ratesState.routeCatalog.homepage_cards) &&
    ratesState.routeCatalog.homepage_cards.length > 0
  )
    ? ratesState.routeCatalog.homepage_cards
    : FALLBACK_POPULAR_CARD_SHELLS;

  const popularRoutes = cardDefs.map((r) => {
    const destLabel = (lang === 'en' && r.to_en) ? r.to_en : r.to;
    if (ratesState.status === 'idle' || ratesState.status === 'loading') {
      return Object.assign({}, r, {
        displayTo: destLabel,
        liveStatus: 'loading',
        minMxn: null,
        maxMxn: null,
        isPartial: false,
        quotableCount: 0,
        totalZones: Array.isArray(r.destinations) ? r.destinations.length : 0,
        quotableZones: [],
      });
    }
    if (
      !ratesState.verified ||
      !window.OnRoutePublishedRates ||
      typeof window.OnRoutePublishedRates.quoteGroup !== 'function' ||
      !r.origin ||
      !Array.isArray(r.destinations) ||
      r.destinations.length === 0
    ) {
      return Object.assign({}, r, {
        displayTo: destLabel,
        liveStatus: 'assisted',
        minMxn: null,
        maxMxn: null,
        isPartial: false,
        quotableCount: 0,
        totalZones: Array.isArray(r.destinations) ? r.destinations.length : 0,
        quotableZones: [],
      });
    }

    const q = window.OnRoutePublishedRates.quoteGroup(r.origin, r.destinations);
    if (q.status === 'assisted' || q.minMxn === null) {
      return Object.assign({}, r, {
        displayTo: destLabel,
        liveStatus: 'assisted',
        minMxn: null,
        maxMxn: null,
        isPartial: false,
        quotableCount: 0,
        totalZones: q.totalZones,
        quotableZones: [],
      });
    }

    return Object.assign({}, r, {
      displayTo: destLabel,
      liveStatus: q.isPartial ? 'partial' : 'live',
      minMxn: q.minMxn,
      maxMxn: q.maxMxn,
      isPartial: q.isPartial,
      quotableCount: q.quotableCount,
      totalZones: q.totalZones,
      quotableZones: q.quotableZones,
    });
  });

  const formatRouteMXN = (r) => {
    if (r.liveStatus === 'loading') return lang === 'es' ? 'Verificando…' : 'Checking…';
    if (r.liveStatus === 'assisted' || r.minMxn === null) return lang === 'es' ? 'Cotización asistida' : 'Assisted quote';
    return window.OnRouteFX
      ? window.OnRouteFX.formatMXN(r.minMxn, r.maxMxn)
      : (r.maxMxn ? `$${r.minMxn.toLocaleString('en-US')} – $${r.maxMxn.toLocaleString('en-US')}` : `$${r.minMxn.toLocaleString('en-US')}`);
  };

  const formatRouteUSD = (r) => {
    if (r.liveStatus === 'loading') return lang === 'es' ? 'Tarifa vigente' : 'Live fare';
    if (r.liveStatus === 'assisted' || r.minMxn === null) return lang === 'es' ? 'Confirmar por WhatsApp' : 'Confirm on WhatsApp';
    if (!fxState || !fxState.available) return '';
    if (window.OnRouteFX) return window.OnRouteFX.formatUSD(r.minMxn, r.maxMxn);
    return '';
  };

  const buildRouteWhatsAppUrl = (r) => {
    const hasPrice = typeof r.minMxn === 'number' && isFinite(r.minMxn);
    let priceLine = hasPrice
      ? (window.OnRouteFX
          ? window.OnRouteFX.formatWhatsAppPrice(r.minMxn, r.maxMxn, lang)
          : `${formatRouteMXN(r)} MXN`)
      : (lang === 'es' ? 'Cotización asistida' : 'Assisted quote');
    if (hasPrice && r.isPartial) {
      priceLine += lang === 'es'
        ? ` (aplica a zonas disponibles: ${r.quotableCount} de ${r.totalZones})`
        : ` (applies to available zones: ${r.quotableCount} of ${r.totalZones})`;
    }
    const routeName = r.displayTo || r.to;
    const msg = lang === 'es'
      ? `Hola, me interesa reservar este viaje\n${r.from} -> ${routeName}\n${priceLine}\nNúmero de personas:\nFecha:\nHora:`
      : `Hi, I'm interested in booking this trip\n${r.from} -> ${routeName}\n${priceLine}\nNumber of passengers:\nDate:\nTime:`;
    return `https://wa.me/529841068542?text=${encodeURIComponent(msg)}`;
  };

  React.useEffect(() => {
    const el = marqueeRef.current;
    if (!el) return;
    const s = marqueeState.current;
    const mq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    let prefersReduced = mq ? mq.matches : false;
    const onMqChange = (e) => { prefersReduced = e.matches; };
    if (mq && mq.addEventListener) mq.addEventListener('change', onMqChange);

    let rafId = 0;
    let lastTime = performance.now();

    const tick = (now) => {
      const half = el.scrollWidth / 2;
      if (half > 0) {
        if (!s.initialized) {
          el.scrollLeft = half;
          s.pos = half;
          s.initialized = true;
        }
        const paused = prefersReduced || s.isHovered || s.isFocused || s.isTouching || s.isDragging || now < s.resumeAt;
        if (!paused) {
          const dt = Math.min((now - lastTime) / 1000, 0.08);
          s.pos -= 52 * dt;
          if (s.pos <= 2) {
            s.pos += half;
          } else if (s.pos >= el.scrollWidth - el.clientWidth - 2) {
            s.pos -= half;
          }
          el.scrollLeft = s.pos;
        } else {
          s.pos = el.scrollLeft;
        }
      }
      lastTime = now;
      rafId = requestAnimationFrame(tick);
    };

    const onMouseMove = (e) => {
      if (!s.isDragging) return;
      const dx = e.pageX - s.startX;
      if (Math.abs(dx) > 6) {
        if (!s.dragMoved) {
          s.dragMoved = true;
          el.classList.add('is-dragging');
        }
        let target = s.startScrollLeft - dx;
        const half = el.scrollWidth / 2;
        const maxScroll = el.scrollWidth - el.clientWidth;
        if (half > 0) {
          if (target <= 4) {
            target += half;
            s.startScrollLeft += half;
          } else if (target >= maxScroll - 4) {
            target -= half;
            s.startScrollLeft -= half;
          }
        }
        el.scrollLeft = target;
        s.pos = el.scrollLeft;
      }
    };

    const onMouseUp = () => {
      if (!s.isDragging) return;
      s.isDragging = false;
      el.classList.remove('is-dragging');
      s.resumeAt = performance.now() + 1200;
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      if (mq && mq.removeEventListener) mq.removeEventListener('change', onMqChange);
    };
  }, []);

  const { tours: wpTours, loading: toursLoading } = window.useWPTours ? window.useWPTours() : { tours: [], loading: false };
  const toursList = wpTours.length > 0 ? wpTours : t.tours.list;

  const { posts: wpPosts, loading: postsLoading } = window.useWPPosts ? window.useWPPosts(3) : { posts: [], loading: false };

  const navigate = onNavigate || (() => {});

  const scrollTo = (id) => {
    const el = scrollRef.current?.querySelector(`[data-sec="${id}"]`);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const navItems = [
    { label: lang === 'es' ? 'Inicio' : 'Home',               href: '/',        action: () => scrollTo('cotizar') },
    { label: lang === 'es' ? 'Tours y Actividades' : 'Tours', href: '/tours',   action: () => navigate('tours') },
    { label: lang === 'es' ? 'Nosotros' : 'About',            href: '/about',   action: () => navigate('about') },
    { label: 'Blog',                                          href: '/blog',    action: () => navigate('blog') },
    { label: lang === 'es' ? 'Contacto' : 'Contact',          href: '/contact', action: () => navigate('contact') },
  ];

  return (
    <div ref={scrollRef} style={{
      width: '100%', minHeight: '100vh', position: 'relative',
      background: 'var(--onr-bg)', color: 'var(--onr-text)', fontFamily: 'Inter, sans-serif',
    }}>
      {/* Top bar escritorio */}
      <div className="resp-header-top" style={{ background: 'var(--onr-topbar-bg)', color: '#fff', padding: '7px 32px', fontSize: 11, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div style={{ display: 'flex', gap: 20 }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}><window.Icon name="phone" size={11} stroke={2}/> +52 (984) 106 8542</span>
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}><window.Icon name="mail" size={11} stroke={2}/> hola@onroutemx.com</span>
          <span style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#6ee799' }}><window.Icon name="check" size={11} stroke={3}/> {lang === 'es' ? 'Cancelación gratis 24h antes' : 'Free cancellation 24h before'}</span>
        </div>
        <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
          <div className="onr-topbar-lang-theme">
            <window.LangToggle lang={lang} onChange={setLang} dark />
            <window.ThemeSwitcher lang={lang} surface="topbar" />
          </div>
          <span style={{ display: 'flex', gap: 10 }}>
            <a href="https://www.instagram.com/onroute.tulum?igsh=a2N3ZDdrYmI5bWN5&utm_source=qr" target="_blank" rel="noreferrer" aria-label="Instagram" style={{ color: 'inherit', display: 'inline-flex' }}>
              <window.Icon name="instagram" size={13} stroke={1.8}/>
            </a>
            <a href="https://www.facebook.com/share/16oa6iX9CD/?mibextid=wwXIfr" target="_blank" rel="noreferrer" aria-label="Facebook" style={{ color: 'inherit', display: 'inline-flex' }}>
              <window.Icon name="facebook" size={13} stroke={1.8}/>
            </a>
          </span>
        </div>
      </div>

      {/* Barra superior de utilidades sólo para móviles (idioma + tema + redes) */}
      <div className="show-on-mobile-flex" style={{ padding: '6px 16px', background: 'var(--onr-topbar-bg)', color: '#fff', justifyContent: 'flex-end', alignItems: 'center', gap: 12 }}>
        <div className="onr-topbar-lang-theme">
          <window.LangToggle lang={lang} onChange={setLang} dark />
          <window.ThemeSwitcher lang={lang} surface="topbar" />
        </div>
        <span style={{ display: 'flex', gap: 12 }}>
          <a href="https://www.instagram.com/onroute.tulum?igsh=a2N3ZDdrYmI5bWN5&utm_source=qr" target="_blank" rel="noreferrer" aria-label="Instagram" style={{ color: 'inherit', display: 'inline-flex' }}>
            <window.Icon name="instagram" size={14} stroke={1.8}/>
          </a>
          <a href="https://www.facebook.com/share/16oa6iX9CD/?mibextid=wwXIfr" target="_blank" rel="noreferrer" aria-label="Facebook" style={{ color: 'inherit', display: 'inline-flex' }}>
            <window.Icon name="facebook" size={14} stroke={1.8}/>
          </a>
        </span>
      </div>

      {/* Nav */}
      <nav className="resp-nav" style={{
        position: 'sticky', top: 0, zIndex: 20, padding: '14px 40px',
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        background: 'var(--onr-nav-bg)', backdropFilter: 'blur(16px)',
        borderBottom: '1px solid var(--onr-border)',
      }}>
        <a href="/" onClick={(e) => { e.preventDefault(); scrollTo('cotizar'); }} aria-label="OnRoute México" style={{ display: 'inline-flex' }}>
          <window.OnrouteLogo size={28} />
        </a>
        <div className="hide-on-mobile" style={{ display: 'flex', gap: 22, fontSize: 13, fontWeight: 500 }}>
          {navItems.map((item, i) => (
            <a key={i} href={item.href} onClick={(e) => { e.preventDefault(); item.action(); }} style={{ ...navLink3, cursor: 'pointer' }}>{item.label}</a>
          ))}
        </div>
        <div className="hide-on-mobile" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button type="button" onClick={() => navigate('contact')} style={{ padding: '8px 14px', borderRadius: 8, border: 'none', background: accentCta, color: '#fff', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>
            {t.hero.cta}
          </button>
        </div>
        <button type="button" className="show-on-mobile" aria-label={lang === 'es' ? 'Abrir menú' : 'Open menu'} onClick={() => setMenuOpen(!menuOpen)} style={{ background: 'transparent', color: 'var(--onr-text)', border: 'none', padding: 8, cursor: 'pointer' }}>
          <window.Icon name="menu" size={24} />
        </button>
      </nav>

      {menuOpen && (
        <div className="mobile-menu-overlay show-on-mobile-flex">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <window.OnrouteLogo size={28} />
            <button type="button" aria-label={lang === 'es' ? 'Cerrar menú' : 'Close menu'} onClick={() => setMenuOpen(false)} style={{ background: 'transparent', color: 'var(--onr-text)', border: 'none', padding: 8, cursor: 'pointer' }}><window.Icon name="menu" size={24} /></button>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 20, fontSize: 22, fontWeight: 700, marginTop: 20 }}>
            {navItems.map((item, i) => (
              <a key={i} href={item.href} onClick={(e) => { e.preventDefault(); item.action(); setMenuOpen(false); }} style={{ color: 'var(--onr-text)', cursor: 'pointer' }}>{item.label}</a>
            ))}
          </div>
        </div>
      )}

      {/* HERO — split, cotizador tabbed + datos flanqueando */}
      <section data-sec="cotizar" className="section-pad" style={{ padding: '32px 40px 40px' }}>
        <div className="resp-split" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) clamp(380px, 36%, 500px)', gap: 28, alignItems: 'stretch' }}>
          {/* Lado izquierdo: imagen con datos overlay */}
          <div className="hero-img" style={{ position: 'relative', borderRadius: 16, overflow: 'hidden', minHeight: 520, minWidth: 0, background: '#0a1f12' }}>
            <window.ImagePlaceholder paletteKey="/uploads/Imagenes para sitio/tour-bicicleta-tulum-riviera-maya-zona-hotelera.jpg" label="" aspect="4/3" rounded={16} showLabel={false} style={{ height: '100%', aspectRatio: 'auto' }}/>
            <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(160deg, rgba(10,31,18,0.58) 0%, rgba(10,31,18,0.28) 50%, rgba(10,31,18,0.78) 100%)' }}/>
            <div style={{ position: 'absolute', inset: 0, padding: 32, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', color: '#fff' }}>
              <div>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, background: 'rgba(255,255,255,0.15)', backdropFilter: 'blur(8px)', padding: '5px 12px', borderRadius: 999, fontSize: 10, fontWeight: 700, letterSpacing: 0.8, border: '1px solid rgba(255,255,255,0.2)' }}>
                  <span style={{ width: 5, height: 5, borderRadius: '50%', background: '#4ade80' }}/>
                  {t.hero.kicker}
                </div>
                <h1 className="title-h1" style={{ fontSize: 58, lineHeight: 1, letterSpacing: -1.8, margin: '18px 0 0 0', fontFamily: 'Archivo, sans-serif', fontWeight: 800, textWrap: 'balance' }}>
                  {t.hero.title1} {t.hero.title2} <span style={{ color: '#7dd87e' }}>{t.hero.title3}</span>.
                </h1>
                <p style={{ fontSize: 14, lineHeight: 1.55, color: 'rgba(255,255,255,0.88)', maxWidth: 420, marginTop: 16 }}>
                  {t.hero.sub}
                </p>
              </div>
              <div className="resp-grid-2" style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
                {[
                  { n: '12K+', l: lang === 'es' ? 'Traslados' : 'Transfers' },
                  { n: '48', l: lang === 'es' ? 'Destinos' : 'Destinations' },
                  { n: '4.9', l: lang === 'es' ? 'Rating' : 'Rating' },
                  { n: '24/7', l: lang === 'es' ? 'Soporte' : 'Support' },
                ].map((s, i) => (
                  <div key={i} style={{ background: 'rgba(255,255,255,0.12)', backdropFilter: 'blur(8px)', borderRadius: 8, padding: '10px 12px', border: '1px solid rgba(255,255,255,0.18)' }}>
                    <div style={{ fontSize: 22, fontWeight: 800, fontFamily: 'Archivo, sans-serif', letterSpacing: -0.6 }}>{s.n}</div>
                    <div style={{ fontSize: 10, opacity: 0.85, marginTop: 2 }}>{s.l}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Lado derecho: SmartQuoter inteligente */}
          <div style={{ display: 'flex', alignItems: 'stretch', minWidth: 0 }}>
            <window.SmartQuoter lang={lang} />
          </div>
        </div>
      </section>

      {/* RUTAS POPULARES con tarifas */}
      <section className="section-pad" data-popular-routes-section="true" data-rates-version={ratesState.version || ''} style={{ padding: '20px 40px 40px' }}>
        <div style={{ background: 'var(--onr-surface)', borderRadius: 16, padding: '26px 26px 22px', border: '1px solid var(--onr-border-subtle)', boxShadow: 'var(--onr-shadow-md)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20, flexWrap: 'wrap', gap: 14 }}>
            <div>
              <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: 1.5, color: accentTx, textTransform: 'uppercase' }}>{lang === 'es' ? 'Rutas populares' : 'Popular routes'}</div>
              <h2 style={{ fontSize: 24, fontWeight: 800, margin: '4px 0 0 0', letterSpacing: -0.5, fontFamily: 'Archivo, sans-serif', color: 'var(--onr-text)' }}>{lang === 'es' ? 'Tarifas fijas desde aeropuertos' : 'Flat rates from airports'}</h2>
            </div>
            <a href="/guia-traslados-riviera-maya.html" className="routes-cta-green">
              {lang === 'es' ? 'Ver todas las rutas' : 'See all routes'} <window.Icon name="arrowRight" size={15} stroke={2.4}/>
            </a>
          </div>

          <div
            ref={marqueeRef}
            className="routes-marquee"
            onMouseEnter={() => { marqueeState.current.isHovered = true; }}
            onMouseLeave={() => { marqueeState.current.isHovered = false; }}
            onFocus={() => { marqueeState.current.isFocused = true; }}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget)) {
                marqueeState.current.isFocused = false;
              }
            }}
            onTouchStart={() => {
              marqueeState.current.isTouching = true;
              marqueeState.current.dragMoved = false;
            }}
            onTouchEnd={() => {
              marqueeState.current.isTouching = false;
              marqueeState.current.resumeAt = performance.now() + 1600;
            }}
            onTouchCancel={() => {
              marqueeState.current.isTouching = false;
              marqueeState.current.resumeAt = performance.now() + 1600;
            }}
            onMouseDown={(e) => {
              if (e.button !== 0) return;
              const el = marqueeRef.current;
              if (!el) return;
              marqueeState.current.isDragging = true;
              marqueeState.current.dragMoved = false;
              marqueeState.current.startX = e.pageX;
              marqueeState.current.startScrollLeft = el.scrollLeft;
            }}
            onClickCapture={(e) => {
              if (marqueeState.current.dragMoved) {
                e.preventDefault();
                e.stopPropagation();
                marqueeState.current.dragMoved = false;
              }
            }}
            onWheel={(e) => {
              if (Math.abs(e.deltaX) > 2) {
                marqueeState.current.resumeAt = performance.now() + 1500;
              }
            }}
            onScroll={(e) => {
              const el = e.currentTarget;
              const s = marqueeState.current;
              if (!s.initialized || s.isDragging) return;
              const half = el.scrollWidth / 2;
              const maxScroll = el.scrollWidth - el.clientWidth;
              if (half > 0) {
                if (el.scrollLeft <= 2) {
                  el.scrollLeft += half;
                } else if (el.scrollLeft >= maxScroll - 2) {
                  el.scrollLeft -= half;
                }
              }
              s.pos = el.scrollLeft;
            }}
          >
            <div className="routes-marquee-track">
              {[...popularRoutes, ...popularRoutes].map((r, i) => {
                const isDup = i >= popularRoutes.length;
                const isTQO = r.from === 'TQO';
                const waHref = buildRouteWhatsAppUrl(r);
                const partialLabel = r.isPartial
                  ? (lang === 'es'
                      ? `Aplica a zonas disponibles (${r.quotableCount} de ${r.totalZones})`
                      : `Applies to available zones (${r.quotableCount} of ${r.totalZones})`)
                  : null;
                return (
                  <article
                    key={i}
                    aria-hidden={isDup ? 'true' : undefined}
                    data-route-card={isDup ? 'dup' : 'primary'}
                    data-route-id={r.id}
                    data-route-status={r.liveStatus}
                    data-route-min-mxn={r.minMxn !== null ? String(r.minMxn) : ''}
                    data-route-max-mxn={r.maxMxn !== null ? String(r.maxMxn) : ''}
                    data-route-partial={r.isPartial ? 'true' : 'false'}
                    className="routes-marquee-card"
                  >
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
                        <span style={{
                          display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                          padding: '3px 8px', borderRadius: 6, fontSize: 11, fontWeight: 800,
                          letterSpacing: 0.4, fontFamily: 'Archivo, sans-serif', flexShrink: 0,
                          background: isTQO ? '#0a1f12' : '#0F6B2E', color: '#fff',
                          border: '1px solid rgba(110,231,153,0.22)',
                        }}>{r.from}</span>
                        <window.Icon name="arrowRight" size={13} stroke={2.4} color={accent}/>
                        <span style={{ fontSize: 15, fontWeight: 800, fontFamily: 'Archivo, sans-serif', letterSpacing: -0.3, color: 'var(--onr-text)', lineHeight: 1.2 }}>{r.displayTo || r.to}</span>
                      </div>

                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 14 }}>
                        <span style={{
                          display: 'inline-flex', alignItems: 'center', gap: 5,
                          padding: '4px 10px', borderRadius: 999,
                          background: 'var(--onr-accent-soft)', color: 'var(--onr-text-strong)',
                          fontSize: 12, fontWeight: 600,
                        }}>
                          <window.Icon name="clock" size={12} stroke={2.2} color={accentTx}/>
                          {r.dur}
                        </span>
                        <span style={{
                          display: 'inline-flex', alignItems: 'center', gap: 5,
                          padding: '4px 10px', borderRadius: 999,
                          background: 'var(--onr-tab-track)', color: 'var(--onr-text-strong)',
                          fontSize: 12, fontWeight: 600,
                        }}>
                          <window.Icon name="users" size={12} stroke={2.2} color={accentTx}/>
                          {lang === 'es' ? 'Privado · 1-4 pax' : 'Private · 1-4 pax'}
                        </span>
                      </div>
                    </div>

                    <div>
                      <div style={{ paddingTop: 12, borderTop: '1px dashed var(--onr-border-dashed)', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 10 }}>
                        <span style={{ fontSize: 10, color: 'var(--onr-text-muted)', fontWeight: 700, letterSpacing: 0.8, textTransform: 'uppercase', paddingBottom: 4 }}>
                          {t.booker.price}
                        </span>
                        <div style={{ textAlign: 'right' }}>
                          <div data-route-mxn="true" style={{ fontSize: r.minMxn === null ? 16 : 22, fontWeight: 800, fontFamily: 'Archivo, sans-serif', letterSpacing: -0.5, color: 'var(--onr-text-strong)', lineHeight: 1.1 }}>
                            {formatRouteMXN(r)}
                            {r.minMxn !== null && <>{' '}<span style={{ fontSize: 12, fontWeight: 800, color: accentTx }}>MXN</span></>}
                          </div>
                          {formatRouteUSD(r) && (
                            <div data-route-usd="true" style={{ fontSize: 13, fontWeight: 600, color: 'var(--onr-text-secondary)', marginTop: 3 }}>
                              {formatRouteUSD(r)}
                            </div>
                          )}
                          {partialLabel && (
                            <div data-route-partial-note="true" style={{ fontSize: 11, fontWeight: 600, color: 'var(--onr-partial-text)', marginTop: 4 }}>
                              {partialLabel}
                            </div>
                          )}
                        </div>
                      </div>

                      <a
                        href={waHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        draggable={false}
                        tabIndex={isDup ? -1 : undefined}
                        className="routes-reserve-btn"
                      >
                        {lang === 'es' ? 'Reservar este viaje' : 'Book this trip'} <window.Icon name="arrowRight" size={14} stroke={2.3}/>
                      </a>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
          <div data-popular-fx-note="true" data-fx-available={fxState && fxState.available ? 'true' : 'false'} data-fx-date={fxState?.fetchedAtIso || ''} style={{ marginTop: 10, fontSize: 11, color: 'var(--onr-text-muted)', textAlign: 'right' }}>
            {(() => {
              const fxNote = window.OnRouteFX && typeof window.OnRouteFX.formatReferenceNote === 'function'
                ? window.OnRouteFX.formatReferenceNote(lang)
                : (lang === 'es' ? 'Tarifa oficial en MXN' : 'Official fares in MXN');
              const revSuffix = ratesState.verified && ratesState.version
                ? (lang === 'es' ? ` · Revisión v${ratesState.version}` : ` · Revision v${ratesState.version}`)
                : '';
              return lang === 'es'
                ? `* ${fxNote} · Tarifa oficial en MXN por vehículo privado solo ida${revSuffix} · Desliza para explorar más rutas.`
                : `* ${fxNote} · Official MXN one-way private vehicle rate${revSuffix} · Swipe to explore more routes.`;
            })()}
          </div>
        </div>
      </section>

      {/* SERVICIOS */}
      <section data-sec="servicios" className="section-pad" style={{ padding: '40px 40px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: 32 }}>
          <div>
            <div style={kicker3(accentTx)}>{t.services.kicker}</div>
            <h2 style={sectionTitle3}>{t.services.title}</h2>
            <p style={{ fontSize: 13, color: 'var(--onr-text-secondary)', marginTop: 10, maxWidth: 540 }}>{t.services.sub}</p>
          </div>
        </div>
        <div className="resp-scroll-cards" style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 12 }}>
          {t.services.list.map((s, i) => {
            const icons = ['plane', 'car', 'leaf', 'users'];
            const features = [
              [lang === 'es' ? 'Vuelo monitoreado' : 'Flight tracking', lang === 'es' ? 'Sillas para bebé' : 'Baby seats', lang === 'es' ? 'Parada en OXXO' : 'OXXO stop'],
              [lang === 'es' ? 'Por horas o día completo' : 'Hourly or full-day', lang === 'es' ? 'Conductor local' : 'Local driver', lang === 'es' ? 'A tu ritmo' : 'At your pace'],
              [lang === 'es' ? 'Transporte' : 'Transport', lang === 'es' ? 'Tickets' : 'Tickets', lang === 'es' ? 'Botiquín' : 'First aid kit'],
              [lang === 'es' ? 'Van o Sprinter' : 'Van or Sprinter', lang === 'es' ? 'Hasta 16 pax' : 'Up to 16 pax', lang === 'es' ? 'Confort en cada viaje' : 'Comfort on every trip'],
            ];
            return (
              <div key={i} style={{ background: 'var(--onr-surface)', borderRadius: 12, padding: 18, border: '1px solid var(--onr-border-subtle)', position: 'relative' }}>
                {s.tag && <div style={{ position: 'absolute', top: -8, right: 12, fontSize: 9, fontWeight: 800, letterSpacing: 0.8, textTransform: 'uppercase', color: '#fff', background: accentCta, padding: '3px 8px', borderRadius: 999 }}>{s.tag}</div>}
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
                  <div style={{ width: 36, height: 36, borderRadius: 10, background: 'var(--onr-accent-soft)', color: accentTx, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <window.Icon name={icons[i]} size={18} stroke={2}/>
                  </div>
                  <h3 style={{ fontSize: 15, fontWeight: 700, margin: 0, letterSpacing: -0.3, fontFamily: 'Archivo, sans-serif', color: 'var(--onr-text)' }}>{s.t}</h3>
                </div>
                <p style={{ fontSize: 12, lineHeight: 1.5, color: 'var(--onr-text-secondary)', margin: '0 0 12px 0', textWrap: 'pretty' }}>{s.d}</p>
                <ul style={{ listStyle: 'none', padding: 0, margin: 0, borderTop: '1px solid var(--onr-border-subtle)', paddingTop: 10 }}>
                  {features[i].map((f, j) => (
                    <li key={j} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: 'var(--onr-text-body)', padding: '3px 0' }}>
                      <window.Icon name="check" size={11} color={accent} stroke={3}/> {f}
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      </section>

      {/* DESTINOS */}
      <section data-sec="destinos" className="section-pad" style={{ padding: '40px 40px' }}>
        <div style={kicker3(accentTx)}>{t.destinos.kicker}</div>
        <h2 style={sectionTitle3}>{t.destinos.title}</h2>
        <div className="resp-scroll-cards" style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10, marginTop: 24 }}>
          {t.destinos.list.map((d, i) => (
            <div key={i} style={{ background: 'var(--onr-surface)', borderRadius: 10, overflow: 'hidden', border: '1px solid var(--onr-border-subtle)', cursor: 'pointer' }}>
              <window.ImagePlaceholder paletteKey={d.img} label="" aspect="4/2.5" rounded={0} showLabel={false}/>
              <div style={{ padding: '10px 12px' }}>
                <div style={{ fontSize: 14, fontWeight: 700, fontFamily: 'Archivo, sans-serif', letterSpacing: -0.3, color: 'var(--onr-text)' }}>{d.n}</div>
                <div style={{ fontSize: 10, color: 'var(--onr-text-muted)', marginTop: 2, display: 'flex', alignItems: 'center', gap: 4 }}>
                  <window.Icon name="clock" size={9} stroke={2}/> {d.m}
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* TOURS grid denso */}
      <section data-sec="tours" className="section-pad" style={{ padding: '40px 40px' }}>
        <div className="hide-on-mobile" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: 24 }}>
          <div>
            <div style={kicker3(accentTx)}>{t.tours.kicker}</div>
            <h2 style={sectionTitle3}>{t.tours.title}</h2>
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            {[lang === 'es' ? 'Todos' : 'All', lang === 'es' ? 'Cenotes' : 'Cenotes', lang === 'es' ? 'Ruinas' : 'Ruins', lang === 'es' ? 'Islas' : 'Islands', lang === 'es' ? 'Gastro' : 'Food'].map((f, i) => (
              <button key={i} type="button" style={{
                padding: '6px 12px', borderRadius: 999,
                border: '1px solid ' + (i === 0 ? 'var(--onr-chip-active-bg)' : 'var(--onr-border-strong)'),
                background: i === 0 ? 'var(--onr-chip-active-bg)' : 'var(--onr-chip-bg)',
                color: i === 0 ? 'var(--onr-chip-active-text)' : 'var(--onr-chip-text)',
                fontSize: 11, fontWeight: 600, cursor: 'pointer', fontFamily: 'Inter, sans-serif',
              }}>{f}</button>
            ))}
          </div>
        </div>
        {toursLoading && (
          <div style={{ textAlign: 'center', padding: '40px 0', color: 'var(--onr-text-muted)', fontSize: 13, fontWeight: 600 }}>
            <div style={{ width: 28, height: 28, border: '3px solid var(--onr-accent)', borderTopColor: 'transparent', borderRadius: '50%', animation: 'spin 0.8s linear infinite', margin: '0 auto 12px' }} />
            {lang === 'es' ? 'Cargando experiencias...' : 'Loading experiences...'}
            <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
          </div>
        )}
        <div className="resp-scroll-cards" style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 12 }}>
          {!toursLoading && toursList.map((tour, i) => (
            <div key={tour.id || i} onClick={() => { window._selectedTour = tour; navigate('tour-detail'); }} style={{ background: 'var(--onr-surface)', borderRadius: 12, overflow: 'hidden', border: '1px solid var(--onr-border-subtle)', cursor: 'pointer', display: 'flex', flexDirection: 'column' }}>
              <div style={{ position: 'relative' }}>
                <window.ImagePlaceholder paletteKey={tour.img} isURL={!!tour.isURL} label="" aspect="4/3" rounded={0} showLabel={false}/>
                <div style={{ position: 'absolute', top: 8, left: 8, background: 'var(--onr-rating-pill-bg)', color: 'var(--onr-rating-pill-text)', padding: '3px 8px', borderRadius: 4, fontSize: 9, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 3 }}>
                  <window.Icon name="star" size={9} color="#F5B700" stroke={0}/> {tour.rating} <span style={{ opacity: 0.7 }}>({tour.rev})</span>
                </div>
                <div style={{ position: 'absolute', top: 8, right: 8, background: 'rgba(10,10,10,0.68)', backdropFilter: 'blur(8px)', color: '#fff', padding: '3px 8px', borderRadius: 4, fontSize: 9, fontWeight: 600 }}>
                  {tour.dur}
                </div>
              </div>
              <div style={{ padding: 12, display: 'flex', flexDirection: 'column', flex: 1 }}>
                <div style={{ fontSize: 9, color: 'var(--onr-text-muted)', letterSpacing: 0.4, marginBottom: 4, textTransform: 'uppercase', fontWeight: 700 }}>{tour.loc}</div>
                <h3 style={{ fontSize: 13, fontWeight: 700, margin: '0 0 8px 0', letterSpacing: -0.2, lineHeight: 1.25, fontFamily: 'Archivo, sans-serif', color: 'var(--onr-text)' }} dangerouslySetInnerHTML={{ __html: tour.t }} />
                <div style={{ display: 'flex', gap: 4, marginBottom: 10, flexWrap: 'wrap' }}>
                  {(Array.isArray(tour.tags) ? tour.tags : []).map((tag, j) => <span key={j} style={{ fontSize: 9, background: 'var(--onr-accent-soft-bg)', padding: '2px 6px', borderRadius: 3, color: accentTx, fontWeight: 600 }}>{tag}</span>)}
                </div>
                <div style={{ marginTop: 'auto', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', paddingTop: 8, borderTop: '1px solid var(--onr-border-subtle)' }}>
                  <div>
                    <div style={{ fontSize: 9, color: 'var(--onr-text-muted)' }}>{t.booker.price}</div>
                    <div style={{ fontSize: 15, fontWeight: 800, fontFamily: 'Archivo, sans-serif', letterSpacing: -0.3, color: 'var(--onr-text)' }}>{tour.price}</div>
                  </div>
                  <button type="button" style={{ padding: '5px 10px', borderRadius: 6, border: 'none', background: accentCta, color: '#fff', fontSize: 10, fontWeight: 700, cursor: 'pointer' }}>{lang === 'es' ? 'Reservar' : 'Book'}</button>
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* WHY + TESTIMONIOS en doble columna */}
      <section data-sec="why" className="section-pad" style={{ padding: '40px 40px' }}>
        <div className="resp-split" style={{ display: 'grid', gridTemplateColumns: '1.1fr 0.9fr', gap: 20 }}>
          <div style={{ background: 'var(--onr-surface)', borderRadius: 14, padding: 28, border: '1px solid var(--onr-border-subtle)' }}>
            <div style={kicker3(accentTx)}>{t.why.kicker}</div>
            <h2 style={{ ...sectionTitle3, fontSize: 30 }}>{t.why.title}</h2>
            <div className="resp-grid-2" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, marginTop: 24 }}>
              {t.why.list.map((w, i) => (
                <div key={i} style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
                  <div style={{ width: 32, height: 32, flexShrink: 0, borderRadius: 8, background: 'var(--onr-accent-soft)', color: accentTx, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <window.Icon name={['plane','users','shield','phone'][i]} size={16} stroke={2}/>
                  </div>
                  <div>
                    <h4 style={{ fontSize: 13, fontWeight: 700, margin: '0 0 4px 0', letterSpacing: -0.2, fontFamily: 'Archivo, sans-serif', color: 'var(--onr-text)' }}>{w.t}</h4>
                    <p style={{ fontSize: 11, color: 'var(--onr-text-secondary)', margin: 0, lineHeight: 1.5, textWrap: 'pretty' }}>{w.d}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div style={{ background: 'var(--onr-dark-card-bg)', color: '#fff', borderRadius: 14, padding: 28, border: '1px solid var(--onr-border-subtle)' }}>
            <div style={{ ...kicker3('#7dd87e') }}>{lang === 'es' ? 'Reseñas verificadas' : 'Verified reviews'}</div>
            <h2 style={{ ...sectionTitle3, color: '#fff', fontSize: 26 }}>{lang === 'es' ? '4.9 de 2,340 viajeros' : '4.9 from 2,340 travelers'}</h2>
            <div style={{ marginTop: 20, display: 'flex', flexDirection: 'column', gap: 14 }}>
              {[
                { n: 'Sarah K.', c: '🇺🇸', text: lang === 'es' ? 'Nuestro conductor Luis nos esperó incluso cuando el vuelo llegó 2 horas tarde. Zero drama, auto impecable.' : 'Our driver Luis waited even when our flight was 2h late. Zero drama, spotless car.', r: 5, trip: 'CUN → Tulum' },
                { n: 'Thomas B.', c: '🇩🇪', text: lang === 'es' ? 'Mejor que Uber. Precio claro desde antes, whatsapp constante con el conductor. Recomendado.' : 'Better than Uber. Clear price upfront, constant WhatsApp with driver. Recommended.', r: 5, trip: 'CUN → PDC' },
              ].map((r, i) => (
                <div key={i} style={{ background: 'rgba(255,255,255,0.06)', borderRadius: 10, padding: 14, border: '1px solid rgba(255,255,255,0.1)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                    <div style={{ fontSize: 12, fontWeight: 700 }}>{r.c} {r.n}</div>
                    <div style={{ display: 'flex', gap: 1 }}>{Array.from({ length: r.r }).map((_, j) => <window.Icon key={j} name="star" size={10} color="#F5B700" stroke={0}/>)}</div>
                  </div>
                  <p style={{ fontSize: 12, lineHeight: 1.5, margin: '0 0 8px 0', color: 'rgba(255,255,255,0.88)', textWrap: 'pretty' }}>"{r.text}"</p>
                  <div style={{ fontSize: 10, color: 'rgba(255,255,255,0.62)', fontFamily: 'ui-monospace, monospace' }}>{r.trip}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* BLOG + FAQ */}
      <section data-sec="blog" className="section-pad" style={{ padding: '40px 40px' }}>
        <div className="resp-split" style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr', gap: 20 }}>
          <div style={{ minWidth: 0 }}>
            <div style={kicker3(accentTx)}>{lang === 'es' ? 'Del blog' : 'From the blog'}</div>
            <h2 style={sectionTitle3}>{lang === 'es' ? 'Guías para viajar mejor' : 'Guides to travel better'}</h2>
            <div className="resp-scroll-cards" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10, marginTop: 20 }}>
              {postsLoading && (
                <div style={{ gridColumn: '1/-1', textAlign: 'center', padding: '24px 0', color: 'var(--onr-text-muted)', fontSize: 12 }}>
                  <div style={{ width: 20, height: 20, border: '2px solid var(--onr-accent)', borderTopColor: 'transparent', borderRadius: '50%', animation: 'spin 0.8s linear infinite', margin: '0 auto 8px' }} />
                  {lang === 'es' ? 'Cargando artículos...' : 'Loading articles...'}
                </div>
              )}
              {!postsLoading && wpPosts.map((p, i) => (
                <div key={p.id || i} onClick={() => { window._selectedPost = p; navigate('blog-post'); }} className="blog-card" style={{ background: 'var(--onr-surface)', borderRadius: 12, overflow: 'hidden', border: '1px solid var(--onr-border-subtle)', cursor: 'pointer', height: '100%', display: 'flex', flexDirection: 'column' }}>
                  {p.isURL && p.img ? (
                    <div style={{ aspectRatio: '16/10', overflow: 'hidden' }}>
                      <img src={p.img} alt={p.t} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                    </div>
                  ) : (
                    <window.ImagePlaceholder paletteKey="tulum" label="" aspect="16/10" rounded={0} showLabel={false}/>
                  )}
                  <div style={{ padding: '18px 20px 22px', flex: 1, display: 'flex', flexDirection: 'column' }}>
                    <div style={{ fontSize: 10, color: accentTx, fontWeight: 800, letterSpacing: 0.8, textTransform: 'uppercase', marginBottom: 8 }}>{p.cat} · {p.readMin}</div>
                    <h4 style={{ fontSize: 16, fontWeight: 800, margin: '0 0 10px', letterSpacing: -0.4, lineHeight: 1.35, fontFamily: 'Archivo, sans-serif', color: 'var(--onr-text)', textWrap: 'balance' }}>{p.t}</h4>
                    <p style={{ fontSize: 13, color: 'var(--onr-text-secondary)', margin: 0, lineHeight: 1.55, flex: 1, display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{p.excerpt}</p>
                    <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--onr-text-muted)', marginTop: 14 }}>{p.date}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div>
            <div style={kicker3(accentTx)}>FAQ</div>
            <h2 style={sectionTitle3}>{lang === 'es' ? 'Preguntas frecuentes' : 'Frequently asked'}</h2>
            <div style={{ marginTop: 20, display: 'flex', flexDirection: 'column', gap: 8 }}>
              {[
                { q: lang === 'es' ? '¿Qué pasa si mi vuelo se retrasa?' : 'What if my flight is delayed?', a: lang === 'es' ? 'Monitoreamos tu vuelo en tiempo real. Sin cargos extra.' : 'We track your flight in real time. No extra charges.' },
                { q: lang === 'es' ? '¿Puedo cancelar mi reserva?' : 'Can I cancel my booking?', a: lang === 'es' ? 'Sí, gratis hasta 24h antes del servicio.' : 'Yes, free up to 24h before service.' },
                { q: lang === 'es' ? '¿Aceptan tarjeta de crédito?' : 'Do you accept credit cards?', a: lang === 'es' ? 'Sí, Visa, Mastercard, Amex y PayPal.' : 'Yes, Visa, Mastercard, Amex and PayPal.' },
                { q: lang === 'es' ? '¿El conductor habla inglés?' : 'Does the driver speak English?', a: lang === 'es' ? 'Todos nuestros conductores son bilingües ES/EN.' : 'All our drivers are bilingual ES/EN.' },
              ].map((f, i) => <FAQItem key={i} q={f.q} a={f.a} accent={accent}/>)}
            </div>
          </div>
        </div>
      </section>

      {/* CTA Contacto */}
      <section data-sec="contacto" className="section-pad" style={{ padding: '60px 40px', background: 'var(--onr-dark-section-bg)', color: '#fff' }}>
        <div className="contact-footer-split" style={{ display: 'grid', gridTemplateColumns: '1.3fr 1fr', gap: 60, alignItems: 'center' }}>
          <div>
            <h2 style={{ fontSize: 52, fontWeight: 800, margin: 0, letterSpacing: -1.6, fontFamily: 'Archivo, sans-serif', lineHeight: 1, textWrap: 'balance' }}>
              {lang === 'es' ? <>¿Listo para <span style={{ color: '#4ade80' }}>rodar</span>?</> : <>Ready to <span style={{ color: '#4ade80' }}>roll</span>?</>}
            </h2>
            <p style={{ fontSize: 15, color: 'rgba(255,255,255,0.74)', marginTop: 16, maxWidth: 500 }}>
              {lang === 'es' ? 'Cotiza en 30 segundos, escríbenos por WhatsApp o llámanos. Como prefieras.' : 'Quote in 30 sec, WhatsApp us or call. Whichever works.'}
            </p>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {[
              { icon: 'whatsapp', t: 'WhatsApp', s: '+52 984 106 8542', extra: null, bg: '#25D366', href: 'https://wa.me/529841068542' },
              { icon: 'phone', t: lang === 'es' ? 'Teléfono' : 'Phone', s: '+52 (984) 115 6844', extra: lang === 'es' ? 'Exclusivamente para llamadas' : 'Calls only', bg: 'rgba(255,255,255,0.08)', href: 'tel:+529841156844' },
              { icon: 'mail', t: 'Email', s: 'hola@onroutemx.com', extra: null, bg: 'rgba(255,255,255,0.08)', href: 'mailto:hola@onroutemx.com' },
            ].map((c, i) => (
              <a key={i} href={c.href} target="_blank" rel="noreferrer" style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '14px 18px', borderRadius: 10, background: c.bg, border: c.bg.includes('rgba') ? '1px solid rgba(255,255,255,0.12)' : 'none', cursor: 'pointer', textDecoration: 'none', color: '#fff' }}>
                <div style={{ width: 34, height: 34, borderRadius: 8, background: 'rgba(255,255,255,0.15)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <window.Icon name={c.icon} size={16} stroke={2}/>
                </div>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 11, opacity: 0.78, fontWeight: 600 }}>{c.t}</div>
                  <div style={{ fontSize: 14, fontWeight: 700, fontFamily: 'Archivo, sans-serif' }}>{c.s}</div>
                  {c.extra && <div style={{ fontSize: 11, opacity: 0.72, marginTop: 2 }}>{c.extra}</div>}
                </div>
                <window.Icon name="arrowRight" size={14} stroke={2.2}/>
              </a>
            ))}
          </div>
        </div>
      </section>

      {/* Footer denso */}
      <footer className="section-pad" style={{ padding: '36px 40px 20px', background: 'var(--onr-footer-bg)', color: 'var(--onr-footer-text)', fontSize: 11, borderTop: '1px solid rgba(255,255,255,0.08)' }}>
        <div className="footer-grid" style={{ display: 'grid', gridTemplateColumns: '1.5fr 1fr 1fr 1fr 1fr', gap: 32, marginBottom: 28 }}>
          <div>
            <window.OnrouteLogo size={24} color="#fff"/>
            <p style={{ marginTop: 12, lineHeight: 1.6, maxWidth: 240, fontSize: 11 }}>{lang === 'es' ? 'Traslados privados y tours en la Riviera Maya y Yucatán.' : 'Private transfers and tours in the Riviera Maya and Yucatán.'}</p>
          </div>
          {[
            { t: t.nav.servicios, l: t.services.list.map(s => ({ label: s.t, page: 'home' })) },
            { t: t.nav.destinos, l: t.destinos.list.slice(0, 4).map(d => ({ label: d.n, page: 'tours' })) },
            { t: t.nav.tours, l: t.tours.list.slice(0, 4).map(x => ({ label: x.loc, page: 'tours' })) },
            { t: lang === 'es' ? 'Empresa' : 'Company', l: [{ label: t.nav.nosotros, page: 'about' }, { label: t.nav.blog, page: 'blog' }, { label: t.nav.contacto, page: 'contact' }, { label: 'FAQ', page: 'faq' }] },
          ].map((col, i) => (
            <div key={i}>
              <div style={{ color: '#fff', fontWeight: 700, marginBottom: 12, fontSize: 11, letterSpacing: 0.5, textTransform: 'uppercase' }}>{col.t}</div>
              {col.l.map((x, j) => <a key={j} href={`/${x.page === 'home' ? '' : x.page}`} onClick={(e) => { e.preventDefault(); navigate(x.page); }} style={{ display: 'block', color: 'inherit', padding: '3px 0', cursor: 'pointer' }}>{x.label}</a>)}
            </div>
          ))}
        </div>
        <div className="resp-stack-col" style={{ borderTop: '1px solid rgba(255,255,255,0.1)', paddingTop: 16, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>{t.footer.rights}</div>
          <div style={{ display: 'flex', gap: 16 }}>
            <a href="/guia-traslados-riviera-maya.html" style={{ color: 'inherit', cursor: 'pointer' }}>{lang === 'es' ? 'Guía de Tarifas' : 'Rates Guide'}</a>
            {t.footer.links.map((l, i) => <a key={i} href={`/${l.page}`} onClick={(e) => { e.preventDefault(); navigate(l.page); }} style={{ color: 'inherit', cursor: 'pointer' }}>{l.label}</a>)}
          </div>
        </div>
      </footer>

      <window.WhatsappFAB label={lang === 'es' ? 'Cotiza ahora' : 'Quote now'} />
    </div>
  );
};

const FAQItem = ({ q, a, accent }) => {
  const [open, setOpen] = React.useState(false);
  return (
    <div style={{ background: 'var(--onr-surface)', borderRadius: 8, border: '1px solid var(--onr-border-subtle)', overflow: 'hidden' }}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} style={{ width: '100%', padding: '12px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'transparent', border: 'none', cursor: 'pointer', textAlign: 'left', fontFamily: 'Inter, sans-serif' }}>
        <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--onr-text)', letterSpacing: -0.1 }}>{q}</span>
        <span style={{ color: accent, transform: open ? 'rotate(180deg)' : 'none', transition: 'transform .2s', display: 'inline-flex' }}><window.Icon name="chevronDown" size={14} stroke={2.2}/></span>
      </button>
      {open && <div style={{ padding: '0 14px 12px 14px', fontSize: 11, color: 'var(--onr-text-secondary)', lineHeight: 1.55 }}>{a}</div>}
    </div>
  );
};

const navLink3 = { color: 'var(--onr-text-nav)', cursor: 'pointer' };
const kicker3 = (accent) => ({ fontSize: 10, fontWeight: 700, letterSpacing: 1.5, color: accent, textTransform: 'uppercase', marginBottom: 8, fontFamily: 'Inter, sans-serif' });
const sectionTitle3 = { fontSize: 32, fontWeight: 800, margin: 0, letterSpacing: -1, lineHeight: 1.05, fontFamily: 'Archivo, sans-serif', textWrap: 'balance', maxWidth: 680, color: 'var(--onr-text)' };

window.V3Dense = V3Dense;
