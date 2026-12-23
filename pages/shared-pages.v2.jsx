// Subpáginas comunes (v2 — Tema Claro/Oscuro): Header, Footer, PageHero, TourCard, ToursPage, TourDetailPage

const Header = ({ lang, setLang, page, setPage }) => {
  const [menuOpen, setMenuOpen] = React.useState(false);
  const t = window.COPY[lang];
  const accent = 'var(--onr-accent-text)';
  const accentCta = 'var(--onr-accent-cta)';
  const links = [
    { id: 'home',    href: '/',        label: lang === 'es' ? 'Inicio' : 'Home' },
    { id: 'tours',   href: '/tours',   label: lang === 'es' ? 'Tours y Actividades' : 'Tours' },
    { id: 'about',   href: '/about',   label: lang === 'es' ? 'Nosotros' : 'About' },
    { id: 'blog',    href: '/blog',    label: 'Blog' },
    { id: 'contact', href: '/contact', label: lang === 'es' ? 'Contacto' : 'Contact' },
  ];
  return (
    <>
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

      <nav className="resp-nav" style={{
        position: 'sticky', top: 0, zIndex: 20, padding: '14px 40px',
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        background: 'var(--onr-nav-bg)', backdropFilter: 'blur(16px)',
        borderBottom: '1px solid var(--onr-border)',
      }}>
        <a href="/" onClick={(e) => { e.preventDefault(); setPage('home'); }} aria-label="OnRoute México" style={{ cursor: 'pointer', display: 'inline-flex' }}><window.OnrouteLogo size={28} /></a>
        <div className="hide-on-mobile" style={{ display: 'flex', gap: 22, fontSize: 13, fontWeight: 500 }}>
          {links.map(l => (
            <a key={l.id} href={l.href} onClick={(e) => { e.preventDefault(); setPage(l.id); setMenuOpen(false); }} style={{ color: page === l.id ? accent : 'var(--onr-text-nav)', cursor: 'pointer', fontWeight: page === l.id ? 700 : 500 }}>{l.label}</a>
          ))}
        </div>
        <div className="hide-on-mobile" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button type="button" onClick={() => setPage('contact')} style={{ padding: '8px 14px', borderRadius: 8, border: 'none', background: accentCta, color: '#fff', fontSize: 12, fontWeight: 700, cursor: 'pointer', fontFamily: 'Inter, sans-serif' }}>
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
            <div style={{ cursor: 'pointer' }} onClick={() => { setPage('home'); setMenuOpen(false); }}><window.OnrouteLogo size={28} /></div>
            <button type="button" aria-label={lang === 'es' ? 'Cerrar menú' : 'Close menu'} onClick={() => setMenuOpen(false)} style={{ background: 'transparent', color: 'var(--onr-text)', border: 'none', padding: 8, cursor: 'pointer' }}><window.Icon name="menu" size={24} /></button>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 20, fontSize: 22, fontWeight: 700, marginTop: 20 }}>
            {links.map(l => (
              <a key={l.id} href={l.href} onClick={(e) => { e.preventDefault(); setPage(l.id); setMenuOpen(false); }} style={{ color: page === l.id ? accent : 'var(--onr-text)', cursor: 'pointer', fontWeight: 700 }}>{l.label}</a>
            ))}
          </div>
        </div>
      )}
    </>
  );
};

const Footer = ({ lang, setPage }) => {
  const t = window.COPY[lang];
  return (
    <footer className="section-pad" style={{ padding: '36px 40px 20px', background: 'var(--onr-footer-bg)', color: 'var(--onr-footer-text)', fontSize: 11, borderTop: '1px solid rgba(255,255,255,0.08)' }}>
      <div className="footer-grid" style={{ display: 'grid', gridTemplateColumns: '1.5fr 1fr 1fr 1fr 1fr', gap: 32, marginBottom: 28 }}>
        <div>
          <window.OnrouteLogo size={24} color="#fff"/>
          <p style={{ marginTop: 12, lineHeight: 1.6, maxWidth: 240, fontSize: 11 }}>{lang === 'es' ? 'Traslados privados y tours en la Riviera Maya y Yucatán.' : 'Private transfers and tours in Riviera Maya and Yucatán.'}</p>
        </div>
        {[
          { t: t.nav.servicios, l: t.services.list.map(s => ({ label: s.t, page: 'home' })) },
          { t: t.nav.destinos,  l: t.destinos.list.slice(0, 4).map(d => ({ label: d.n, page: 'tours' })) },
          { t: t.nav.tours,     l: t.tours.list.slice(0, 4).map(x => ({ label: x.loc, page: 'tours' })) },
          { t: lang === 'es' ? 'Empresa' : 'Company', l: [{ label: t.nav.nosotros, page: 'about' }, { label: t.nav.blog, page: 'blog' }, { label: t.nav.contacto, page: 'contact' }, { label: 'FAQ', page: 'faq' }] },
        ].map((col, i) => (
          <div key={i}>
            <div style={{ color: '#fff', fontWeight: 700, marginBottom: 12, fontSize: 11, letterSpacing: 0.5, textTransform: 'uppercase' }}>{col.t}</div>
            {col.l.map((x, j) => <a key={j} href={`/${x.page === 'home' ? '' : x.page}`} onClick={(e) => { e.preventDefault(); setPage && setPage(x.page); }} style={{ display: 'block', color: 'inherit', padding: '3px 0', cursor: 'pointer' }}>{x.label}</a>)}
          </div>
        ))}
      </div>
      <div className="resp-stack-col" style={{ borderTop: '1px solid rgba(255,255,255,0.1)', paddingTop: 16, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>{t.footer.rights}</div>
        <div style={{ display: 'flex', gap: 16 }}>
          <a href="/guia-traslados-riviera-maya.html" style={{ color: 'inherit', cursor: 'pointer' }}>{lang === 'es' ? 'Guía de Tarifas' : 'Rates Guide'}</a>
          {t.footer.links.map((l, i) => <a key={i} href={`/${l.page}`} onClick={(e) => { e.preventDefault(); setPage && setPage(l.page); }} style={{ color: 'inherit', cursor: 'pointer' }}>{l.label}</a>)}
        </div>
      </div>
    </footer>
  );
};

// Breadcrumb hero para subpáginas
const PageHero = ({ kicker, title, sub, crumbs, imgKey, imgURL }) => {
  return (
    <section className="section-pad" style={{ padding: '32px 40px 0' }}>
      <div style={{ maxWidth: 1200, margin: '0 auto', width: '100%' }}>
        <div style={{ position: 'relative', borderRadius: 16, overflow: 'hidden', minHeight: 320, background: '#0a1f12' }}>
          {imgURL ? (
            <img src={imgURL} alt={title} style={{ width: '100%', height: 320, objectFit: 'cover', display: 'block' }} />
          ) : (
            <window.ImagePlaceholder paletteKey={imgKey || 'tulum'} label="" aspect="16/5" rounded={16} showLabel={false} style={{ height: '100%', aspectRatio: 'auto', minHeight: 320 }}/>
          )}
          <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(180deg, rgba(10,31,18,0.45) 0%, rgba(10,31,18,0.78) 100%)' }}/>
          <div style={{ position: 'absolute', inset: 0, padding: '32px 40px', display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', color: '#fff' }}>
            {crumbs && <div style={{ fontSize: 11, marginBottom: 12, opacity: 0.82, display: 'flex', gap: 6 }}>{crumbs.map((c, i) => <React.Fragment key={i}>{i > 0 && <span>/</span>}<span>{c}</span></React.Fragment>)}</div>}
            <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: 1.5, color: '#7dd87e', textTransform: 'uppercase', marginBottom: 8 }}>{kicker}</div>
            <h1 className="title-h1" style={{ fontSize: 48, lineHeight: 1, letterSpacing: -1.4, margin: 0, fontFamily: 'Archivo, sans-serif', fontWeight: 800, textWrap: 'balance', maxWidth: 760 }}>{title}</h1>
            {sub && <p style={{ fontSize: 15, lineHeight: 1.5, color: 'rgba(255,255,255,0.88)', maxWidth: 620, marginTop: 14, marginBottom: 0 }}>{sub}</p>}
          </div>
        </div>
      </div>
    </section>
  );
};

// Card de Tour reutilizable
const TourCard = ({ tour, onClick, accentDark = 'var(--onr-accent-text)', accent = 'var(--onr-accent-cta)', lang = 'es' }) => (
  <div onClick={onClick} style={{ background: 'var(--onr-surface)', color: 'var(--onr-text)', borderRadius: 12, overflow: 'hidden', border: '1px solid var(--onr-border-subtle)', cursor: 'pointer', display: 'flex', flexDirection: 'column', transition: 'transform .2s' }}
    onMouseEnter={e => e.currentTarget.style.transform = 'translateY(-3px)'}
    onMouseLeave={e => e.currentTarget.style.transform = 'translateY(0)'}>
    <div style={{ position: 'relative' }}>
      {tour.isURL && tour.img ? (
        <div style={{ aspectRatio: '4/3', overflow: 'hidden' }}>
          <img src={tour.img} alt={tour.t} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
        </div>
      ) : (
        <window.ImagePlaceholder paletteKey={tour.img || 'tulum-tour'} label="" aspect="4/3" rounded={0} showLabel={false}/>
      )}
      <div style={{ position: 'absolute', top: 8, left: 8, background: 'var(--onr-rating-pill-bg)', color: 'var(--onr-rating-pill-text)', padding: '3px 8px', borderRadius: 4, fontSize: 9, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 3 }}>
        <window.Icon name="star" size={9} color="#F5B700" stroke={0}/> {tour.rating} <span style={{ opacity: 0.7 }}>({tour.rev})</span>
      </div>
      <div style={{ position: 'absolute', top: 8, right: 8, background: 'rgba(10,10,10,0.68)', backdropFilter: 'blur(8px)', color: '#fff', padding: '3px 8px', borderRadius: 4, fontSize: 9, fontWeight: 600 }}>{tour.dur}</div>
    </div>
    <div style={{ padding: 12, display: 'flex', flexDirection: 'column', flex: 1 }}>
      <div style={{ fontSize: 9, color: 'var(--onr-text-muted)', letterSpacing: 0.4, marginBottom: 4, textTransform: 'uppercase', fontWeight: 700 }}>{tour.loc}</div>
      <h3 style={{ fontSize: 13, fontWeight: 700, margin: '0 0 8px 0', letterSpacing: -0.2, lineHeight: 1.25, fontFamily: 'Archivo, sans-serif', color: 'var(--onr-text)' }} dangerouslySetInnerHTML={{ __html: tour.t }} />
      <div style={{ display: 'flex', gap: 4, marginBottom: 10, flexWrap: 'wrap' }}>
        {(Array.isArray(tour.tags) ? tour.tags : []).slice(0, 3).map((tag, j) => <span key={j} style={{ fontSize: 9, background: 'var(--onr-accent-soft-bg)', padding: '2px 6px', borderRadius: 3, color: accentDark, fontWeight: 600 }}>{tag}</span>)}
      </div>
      <div style={{ marginTop: 'auto', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', paddingTop: 8, borderTop: '1px solid var(--onr-border-subtle)' }}>
        <div>
          <div style={{ fontSize: 9, color: 'var(--onr-text-muted)' }}>{lang === 'es' ? 'Desde' : 'From'}</div>
          <div style={{ fontSize: 15, fontWeight: 800, fontFamily: 'Archivo, sans-serif', letterSpacing: -0.3, color: 'var(--onr-text)' }}>{tour.price}</div>
        </div>
        <button type="button" style={{ padding: '5px 10px', borderRadius: 6, border: 'none', background: accent, color: '#fff', fontSize: 10, fontWeight: 700, cursor: 'pointer' }}>{lang === 'es' ? 'Ver más' : 'See more'}</button>
      </div>
    </div>
  </div>
);

// PÁGINA: Tours y Actividades
const ToursPage = ({ lang, setPage, setTourIdx }) => {
  const t = window.COPY[lang];
  const accent = 'var(--onr-accent-cta)';
  const accentDark = 'var(--onr-accent-text)';
  const [filter, setFilter] = React.useState('all');
  const [sort, setSort] = React.useState('featured');

  const { tours: wpTours, loading } = window.useWPTours ? window.useWPTours() : { tours: [], loading: false };
  const fallback = t.tours.list;
  const allTours = wpTours.length > 0 ? wpTours : fallback;

  const filters = [
    { id: 'all',     label: lang === 'es' ? 'Todos' : 'All' },
    { id: 'cenotes', label: 'Cenotes' },
    { id: 'ruins',   label: lang === 'es' ? 'Ruinas' : 'Ruins' },
    { id: 'islands', label: lang === 'es' ? 'Islas' : 'Islands' },
    { id: 'food',    label: lang === 'es' ? 'Gastro' : 'Food' },
  ];

  return (
    <>
      <PageHero
        kicker={lang === 'es' ? 'Tours & Experiencias' : 'Tours & Experiences'}
        title={lang === 'es' ? 'Tours que se quedan en la memoria' : 'Tours that stay with you'}
        sub={lang === 'es' ? 'Explora cenotes, ruinas mayas, islas y experiencias culinarias con guías locales certificados.' : 'Explore cenotes, Mayan ruins, islands and culinary experiences with certified local guides.'}
        crumbs={[lang === 'es' ? 'Inicio' : 'Home', lang === 'es' ? 'Tours y Actividades' : 'Tours']}
        imgKey="/uploads/Imagenes para sitio/flamencos-rosas-las-coloradas-yucatan-tour.jpg"
      />
      <section className="section-pad" style={{ padding: '32px 40px' }}>
        <div style={{ maxWidth: 1200, margin: '0 auto', width: '100%' }}>
          {/* Barra de filtros */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: 16, background: 'var(--onr-surface)', borderRadius: 12, border: '1px solid var(--onr-border-subtle)', marginBottom: 24, flexWrap: 'wrap', gap: 12 }}>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
              <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: 0.5, color: 'var(--onr-text-muted)', textTransform: 'uppercase', marginRight: 8 }}>{lang === 'es' ? 'Filtrar:' : 'Filter:'}</span>
              {filters.map(f => (
                <button key={f.id} type="button" onClick={() => setFilter(f.id)} style={{
                  padding: '6px 12px', borderRadius: 999,
                  border: '1px solid ' + (filter === f.id ? 'var(--onr-chip-active-bg)' : 'var(--onr-border-strong)'),
                  background: filter === f.id ? 'var(--onr-chip-active-bg)' : 'var(--onr-chip-bg)',
                  color: filter === f.id ? 'var(--onr-chip-active-text)' : 'var(--onr-chip-text)',
                  fontSize: 11, fontWeight: 600, cursor: 'pointer', fontFamily: 'Inter, sans-serif',
                }}>{f.label}</button>
              ))}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
              <span style={{ color: 'var(--onr-text-muted)' }}>{allTours.length} {lang === 'es' ? 'tours' : 'tours'}</span>
              <span style={{ color: 'var(--onr-border-strong)' }}>·</span>
              <select aria-label={lang === 'es' ? 'Ordenar tours' : 'Sort tours'} value={sort} onChange={e => setSort(e.target.value)} style={{ padding: '6px 10px', borderRadius: 6, border: '1px solid var(--onr-border-strong)', fontSize: 12, fontFamily: 'Inter, sans-serif', background: 'var(--onr-input-bg)', color: 'var(--onr-text)', fontWeight: 600 }}>
                <option value="featured">{lang === 'es' ? 'Destacados' : 'Featured'}</option>
                <option value="price">{lang === 'es' ? 'Precio: menor a mayor' : 'Price: low to high'}</option>
                <option value="rating">{lang === 'es' ? 'Mejor calificados' : 'Top rated'}</option>
              </select>
            </div>
          </div>

          {loading && (
            <div style={{ textAlign: 'center', padding: '60px 0', color: 'var(--onr-text-muted)', fontSize: 14 }}>
              <div style={{ width: 32, height: 32, border: '3px solid var(--onr-accent)', borderTopColor: 'transparent', borderRadius: '50%', animation: 'spin 0.8s linear infinite', margin: '0 auto 16px' }} />
              {lang === 'es' ? 'Cargando tours...' : 'Loading tours...'}
              <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
            </div>
          )}

          <div className="resp-grid-3" style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 14 }}>
            {!loading && allTours.map((tour, i) => (
              <TourCard
                key={tour.id || i}
                tour={tour}
                lang={lang}
                accent={accent}
                accentDark={accentDark}
                onClick={() => {
                  if (setTourIdx) setTourIdx(i);
                  window._selectedTour = tour;
                  setPage('tour-detail');
                }}
              />
            ))}
          </div>
        </div>
      </section>
    </>
  );
};

// PÁGINA: Tour detail
const TourDetailPage = ({ lang, setPage, routeSlug, isPreview, previewId }) => {
  const t = window.COPY[lang];
  const accent = 'var(--onr-accent)';
  const accentCta = 'var(--onr-accent-cta)';
  const accentDark = 'var(--onr-accent-text)';

  const { tours, loading } = window.useWPTours();
  const [previewTour, setPreviewTour] = React.useState(null);
  const [previewLoading, setPreviewLoading] = React.useState(!!(isPreview && previewId));
  const [previewError, setPreviewError] = React.useState(null);

  React.useEffect(() => {
    if (!isPreview || !previewId) {
      setPreviewTour(null);
      setPreviewLoading(false);
      setPreviewError(null);
      return;
    }

    let cancelled = false;
    setPreviewLoading(true);
    setPreviewError(null);

    fetch(`https://onroutemx.com/wp-admin/admin-ajax.php?action=onroute_tour_preview&id=${encodeURIComponent(previewId)}`, {
      credentials: 'same-origin',
    })
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(res.status === 401 || res.status === 403 ? 'unauthorized' : `HTTP ${res.status}`);
        }
        const json = await res.json();
        if (!json || !json.success || !json.data) {
          throw new Error('unauthorized');
        }
        return json.data;
      })
      .then((post) => {
        if (cancelled) return;
        const meta = post.mis_datos || {};
        const pricing = window.parseTourPricing ? window.parseTourPricing(meta) : { displayFromPrice: meta.precio?.[0] ? `$${meta.precio[0]}` : 'Por cotizar' };
        const imgKey = post.featured_image || 'tulum-tour';

        setPreviewTour({
          id: post.id,
          status: post.status,
          t: post.title || 'Sin título',
          slug: post.slug,
          loc: (meta.ubicacion && meta.ubicacion[0]) ? meta.ubicacion[0] : 'Riviera Maya',
          price: pricing.displayFromPrice,
          pricing,
          dur: (meta['duracion-del-recorrido'] && meta['duracion-del-recorrido'][0]) ? meta['duracion-del-recorrido'][0] : 'Varía',
          rating: 5.0,
          rev: 120,
          tags: (meta['tipo-de-actividad'] || []).filter(Boolean),
          img: imgKey,
          isURL: imgKey.startsWith('http'),
          meta: meta,
          content: post.content || ''
        });
        setPreviewLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setPreviewError(err.message);
        setPreviewLoading(false);
      });

    return () => { cancelled = true; };
  }, [isPreview, previewId]);

  let tour = isPreview ? previewTour : window._selectedTour;
  if (!isPreview && routeSlug && (!tour || tour.slug !== routeSlug)) {
    const found = tours.find(x => x.slug === routeSlug || x.id == routeSlug);
    if (found) tour = found;
  }

  const [pax, setPax] = React.useState(2);
  const [roundTrip, setRoundTrip] = React.useState(true);
  const [date, setDate] = React.useState('');
  const [dateError, setDateError] = React.useState(false);
  const [minPaxNotice, setMinPaxNotice] = React.useState(false);
  const [tab, setTab] = React.useState('description');
  const [galleryImages, setGalleryImages] = React.useState([]);
  const [isLightboxOpen, setIsLightboxOpen] = React.useState(false);
  const [lightboxIndex, setLightboxIndex] = React.useState(0);

  React.useEffect(() => {
    if (!tour) return;
    const tourPricing = tour.pricing || (window.parseTourPricing ? window.parseTourPricing(tour.meta || {}, tour.price || '') : null);
    if (tourPricing) {
      setPax(tourPricing.minPax || 2);
      setRoundTrip(tourPricing.allowOneWay ? tourPricing.defaultRoundTrip : true);
    } else {
      setPax(2);
      setRoundTrip(true);
    }
    setDateError(false);
    setMinPaxNotice(false);
  }, [tour?.id, tour?.slug]);

  React.useEffect(() => {
    if (!tour) return;
    const imgIds = tour.meta?.imagen?.[0];
    if (imgIds) {
      fetch(`https://onroutemx.com/wp-json/wp/v2/media?include=${imgIds}&per_page=20`)
        .then(res => res.json())
        .then(data => {
            const idArray = imgIds.split(',');
            const sortedUrls = [];
            idArray.forEach(id => {
                const found = data.find(m => m.id == id);
                if (found) sortedUrls.push(found.source_url);
            });
            const finalGallery = [tour.img, ...sortedUrls.filter(u => u !== tour.img)];
            setGalleryImages(finalGallery);
        })
        .catch(e => console.error(e));
    } else {
        setGalleryImages([tour.img]);
    }
  }, [tour]);

  if ((isPreview && previewLoading) || (!isPreview && loading && !tour)) {
     return <div style={{textAlign: 'center', padding: '100px 0', color: 'var(--onr-text-secondary)'}}>Cargando {isPreview ? 'vista previa del borrador' : 'tour'}...</div>;
  }

  if (isPreview && (previewError || !tour)) {
     return (
       <section className="section-pad" style={{ padding: '64px 40px', maxWidth: 720, margin: '0 auto', textAlign: 'center' }}>
         <div style={{ background: 'var(--onr-surface)', borderRadius: 16, padding: 32, border: '1px solid var(--onr-border)' }}>
           <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', color: 'var(--onr-warn-text)', marginBottom: 8 }}>Vista previa de borrador · ID #{previewId}</div>
           <h2 style={{ fontSize: 24, fontWeight: 800, margin: '0 0 12px', fontFamily: 'Archivo, sans-serif', color: 'var(--onr-text)' }}>No se pudo cargar este borrador</h2>
           <p style={{ fontSize: 14, color: 'var(--onr-text-secondary)', lineHeight: 1.6, margin: '0 0 22px' }}>
             Para ver un tour en borrador por seguridad debes abrirlo directamente desde el botón <strong>«Previsualizar en nueva pestaña»</strong> dentro del editor de WordPress (con tu sesión de administrador activa).
           </p>
           <a href={`https://onroutemx.com/wp-admin/post.php?post=${encodeURIComponent(previewId)}&action=edit`} style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '12px 20px', borderRadius: 10, background: accentCta, color: '#fff', fontSize: 13, fontWeight: 700, textDecoration: 'none' }}>
             Abrir editor en WordPress →
           </a>
         </div>
       </section>
     );
  }

  if (!tour) {
     tour = t.tours.list[0];
  }

  const meta = tour.meta || {};

  const itinerary = [];
  for (let i = 1; i <= 9; i++) {
    const time = meta[`horario-${i}`]?.[0];
    const desc = meta[`itinerario-de-horario-${i}`]?.[0];
    if (time && desc) {
      itinerary.push({ time, t: lang === 'es' ? 'Actividad' : 'Activity', d: desc });
    }
  }
  if (itinerary.length === 0) {
    itinerary.push(
      { time: '09:00', t: lang === 'es' ? 'Pick-up en tu hotel' : 'Pick-up at your hotel', d: lang === 'es' ? 'Recogida puntual en la recepción de tu hotel o Airbnb.' : 'On-time pick-up at your hotel or Airbnb reception.' },
      { time: '10:30', t: lang === 'es' ? 'Llegada a la zona arqueológica' : 'Arrival at the archaeological site', d: lang === 'es' ? 'Guía certificado te acompaña durante el recorrido.' : 'Certified guide joins you for the tour.' },
      { time: '13:00', t: lang === 'es' ? 'Comida tradicional' : 'Traditional lunch', d: lang === 'es' ? 'Buffet de comida yucateca en restaurante local.' : 'Yucatecan buffet at a local restaurant.' },
      { time: '15:00', t: lang === 'es' ? 'Baño en cenote' : 'Swim at cenote', d: lang === 'es' ? 'Nada en aguas cristalinas con equipo incluido.' : 'Swim in crystal waters, gear included.' },
      { time: '18:00', t: lang === 'es' ? 'Regreso' : 'Return', d: lang === 'es' ? 'Te dejamos de vuelta en tu hotel.' : 'Drop-off back at your hotel.' }
    );
  }

  const parsePHPSerializedBooleans = (str) => {
    if (!str) return [];
    const results = [];
    const regex = /s:\d+:"([^"]+)";s:(4|5):"(true|false)"/g;
    let match;
    while ((match = regex.exec(str)) !== null) {
      if (match[3] === 'true') {
        results.push(match[1]);
      }
    }
    return results;
  };

  const includedItems = parsePHPSerializedBooleans(meta['incluir-en-la-experiencia']?.[0])
    .filter(item => item !== 'Transporte (Viaje redondo)');
  const notIncludedItems = parsePHPSerializedBooleans(meta['no-incluye']?.[0])
    .filter(item => item !== 'Transporte (Viaje redondo)');
  const bringItems = parsePHPSerializedBooleans(meta['informacion-a-turistas']?.[0]);

  const pricing = tour.pricing || (window.parseTourPricing ? window.parseTourPricing(meta, tour.price) : {
    tiers: [], hasDynamicTiers: false, hasOneWayRates: false, allowOneWay: true, defaultRoundTrip: true,
    minPax: 2, maxPax: parseInt(meta['num-personas']?.[0], 10) || 12,
    basePrice: parseFloat(String(tour.price).replace(/[$,]/g, '')) || 0,
    lowestPerPerson: parseFloat(String(tour.price).replace(/[$,]/g, '')) || 0,
    displayFromPrice: tour.price,
  });
  const effectivePax = Math.min(pricing.maxPax, Math.max(pricing.minPax, pax));
  const effectiveRoundTrip = pricing.allowOneWay ? roundTrip : true;
  const dynamicTransportLabel = effectiveRoundTrip
    ? (lang === 'es' ? 'Transporte (Viaje redondo: ida y vuelta)' : 'Transport (Round trip)')
    : (lang === 'es' ? 'Transporte (Solo servicio de ida)' : 'Transport (One-way service)');
  const finalIncluded = [
    dynamicTransportLabel,
    ...(includedItems.length > 0 ? includedItems : [lang==='es'?'Guía certificado bilingüe':'Certified bilingual guide', lang==='es'?'Entradas incluidas':'Entry fees included', lang==='es'?'Seguro de viaje':'Travel insurance']),
  ];
  const finalNotIncluded = notIncludedItems.length > 0 ? notIncludedItems : [lang==='es'?'Propinas (opcionales)':'Tips (optional)', lang==='es'?'Bebidas alcohólicas':'Alcoholic drinks', lang==='es'?'Gastos personales':'Personal expenses'];
  const calc = window.computeTourPrice
    ? window.computeTourPrice(pricing, effectivePax, effectiveRoundTrip)
    : { unitPrice: pricing.basePrice, total: pricing.basePrice * effectivePax, isOneWayRate: false, needsOneWayQuote: !effectiveRoundTrip, savingsPerPerson: 0 };
  const formatMoney = window.formatMXN || ((n) => '$' + Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  const formatTourDurationSentence = (rawDur, currentLang) => {
    const str = String(rawDur || '').trim();
    const hmColon = /^(\d{1,2})\s*:\s*(\d{1,2})/.exec(str);
    const hmWords = /(\d{1,2})\s*(?:h|hr|hrs|hora|horas)\b(?:\s*(?:y|con)?\s*(\d{1,2})\s*(?:m|min|mins|minuto|minutos)?)?/i.exec(str);
    let hours = null;
    let mins = 0;
    if (hmColon) {
      hours = parseInt(hmColon[1], 10);
      mins = parseInt(hmColon[2], 10);
    } else if (hmWords) {
      hours = parseInt(hmWords[1], 10);
      mins = hmWords[2] ? parseInt(hmWords[2], 10) : 0;
    }
    if (hours !== null && hours > 0) {
      if (currentLang === 'en') {
        const hPart = `${hours} ${hours === 1 ? 'hour' : 'hours'}`;
        const mPart = mins > 0 ? ` and ${mins} ${mins === 1 ? 'minute' : 'minutes'}` : '';
        return `This tour lasts approximately ${hPart}${mPart}`;
      }
      const hPart = `${hours} ${hours === 1 ? 'hora' : 'horas'}`;
      const mPart = mins > 0 ? ` con ${mins} ${mins === 1 ? 'minuto' : 'minutos'}` : '';
      return `Este tour dura ${hPart}${mPart} aproximadamente`;
    }
    if (str && str.toLowerCase() !== 'varía') {
      return currentLang === 'en' ? `Estimated duration: ${str}` : `Este tour dura ${str} aproximadamente`;
    }
    return currentLang === 'en' ? 'Duration varies according to itinerary' : 'Duración aproximada según itinerario';
  };
  const durationSentence = formatTourDurationSentence(tour.dur, lang);
  const SHOW_TOUR_REVIEWS = false;

  const handleDecrementPax = () => {
    if (effectivePax <= pricing.minPax) {
      setMinPaxNotice(true);
      return;
    }
    setMinPaxNotice(false);
    setPax(effectivePax - 1);
  };

  const handleIncrementPax = () => {
    setMinPaxNotice(false);
    if (effectivePax < pricing.maxPax) {
      setPax(effectivePax + 1);
    }
  };

  const handleReserveSubmit = (e) => {
    e.preventDefault();
    if (!date) {
      setDateError(true);
      const dateEl = document.getElementById('tour-booking-date');
      if (dateEl) {
        dateEl.focus();
        dateEl.dispatchEvent(new Event('onr-open-date-picker'));
      }
      return;
    }
    setDateError(false);
    const formattedDate = window.formatBookingDate ? window.formatBookingDate(date, lang) : date;
    window._selectedTour = tour;
    window._bookingParams = {
      tour,
      pax: effectivePax,
      date,
      formattedDate,
      roundTrip: effectiveRoundTrip,
      tripTypeLabel: effectiveRoundTrip
        ? (lang === 'es' ? 'Tour completo (ida y vuelta)' : 'Full tour (round trip)')
        : (lang === 'es' ? 'Servicio solo de ida' : 'One-way service only'),
      unitPrice: calc.unitPrice,
      total: calc.total,
    };
    setPage('checkout');
  };

  return (
    <>
      {isPreview && (
        <div style={{ background: 'var(--onr-warn-bg)', borderBottom: '1px solid var(--onr-warn-border)', padding: '10px 24px', fontSize: 13, color: 'var(--onr-warn-text)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
          <span><strong>Vista previa de borrador</strong> (ID #{tour.id} · estado: {tour.status || 'draft'} · aún no publicado)</span>
          <a href={`https://onroutemx.com/wp-admin/post.php?post=${encodeURIComponent(tour.id)}&action=edit`} style={{ padding: '6px 12px', borderRadius: 8, background: '#78350f', color: '#fff', fontSize: 12, fontWeight: 700, textDecoration: 'none' }}>
            ← Volver a editar en WordPress
          </a>
        </div>
      )}
      <section className="section-pad" style={{ padding: '24px 40px 0' }}>
        <div style={{ maxWidth: 1200, margin: '0 auto', width: '100%' }}>
          <a href="/tours" onClick={(e) => { e.preventDefault(); setPage('tours'); }} style={{ fontSize: 12, color: 'var(--onr-text-secondary)', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M19 12H5M11 18l-6-6 6-6"/></svg>
            {lang === 'es' ? 'Volver a tours' : 'Back to tours'}
          </a>
        </div>
      </section>

      <section className="section-pad" style={{ padding: '16px 40px' }}>
        <div style={{ maxWidth: 1200, margin: '0 auto', width: '100%' }}>
          {/* Image hero gallery DESKTOP */}
          <div className="hide-on-mobile" style={{ display: 'grid', gridTemplateColumns: galleryImages.length >= 5 ? '2fr 1fr 1fr' : (galleryImages.length > 1 ? '2fr 1fr' : '1fr'), gap: 12, borderRadius: 16, overflow: 'hidden', height: 440, marginBottom: 24, cursor: 'pointer' }} onClick={() => { setLightboxIndex(0); setIsLightboxOpen(true); }}>
            <div style={{ width: '100%', height: '100%', position: 'relative' }}>
              <img src={galleryImages[0] || tour.img || ''} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
            </div>
            {galleryImages.length >= 5 ? (
              <>
                <div style={{ display: 'grid', gridTemplateRows: '1fr 1fr', gap: 12, height: '100%' }}>
                  <img src={galleryImages[1]} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block', borderRadius: 8 }} />
                  <img src={galleryImages[2]} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block', borderRadius: 8 }} />
                </div>
                <div style={{ display: 'grid', gridTemplateRows: '1fr 1fr', gap: 12, height: '100%' }}>
                  <img src={galleryImages[3]} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block', borderRadius: 8 }} />
                  <div style={{ position: 'relative', height: '100%' }}>
                    <img src={galleryImages[4]} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block', borderRadius: 8 }} />
                    {galleryImages.length > 5 && (
                      <div style={{ position: 'absolute', inset: 0, borderRadius: 8, background: 'rgba(10,10,10,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', fontSize: 16, fontWeight: 700 }}>
                        +{galleryImages.length - 5} {lang === 'es' ? 'fotos' : 'photos'}
                      </div>
                    )}
                  </div>
                </div>
              </>
            ) : galleryImages.length > 1 ? (
              <div style={{ display: 'grid', gridTemplateRows: '1fr 1fr', gap: 12, height: '100%' }}>
                <img src={galleryImages[1]} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block', borderRadius: 8 }} />
                {galleryImages[2] && (
                  <div style={{ position: 'relative', height: '100%' }}>
                    <img src={galleryImages[2]} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block', borderRadius: 8 }} />
                    {galleryImages.length > 3 && (
                      <div style={{ position: 'absolute', inset: 0, borderRadius: 8, background: 'rgba(10,10,10,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', fontSize: 16, fontWeight: 700 }}>
                        +{galleryImages.length - 3} {lang === 'es' ? 'fotos' : 'photos'}
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : <div/>}
          </div>

          {/* Image hero gallery MOBILE */}
          <div className="show-on-mobile" style={{ marginBottom: 24, cursor: 'pointer' }} onClick={() => { setLightboxIndex(0); setIsLightboxOpen(true); }}>
            <div style={{ height: 260, borderRadius: 16, overflow: 'hidden', marginBottom: 8, position: 'relative' }}>
               <img src={galleryImages[0] || tour.img || ''} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
            </div>
            {galleryImages.length > 1 && (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
                {galleryImages.slice(1, 5).map((img, idx) => (
                  <div key={idx} style={{ height: 68, borderRadius: 8, overflow: 'hidden', position: 'relative' }}>
                    <img src={img} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                    {idx === 3 && galleryImages.length > 5 && (
                      <div style={{ position: 'absolute', inset: 0, background: 'rgba(10,10,10,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', fontSize: 13, fontWeight: 700 }}>
                        +{galleryImages.length - 5}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="resp-split" style={{ display: 'grid', gridTemplateColumns: '1.6fr 1fr', gap: 40 }}>
            {/* Left: content */}
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 10 }}>
                <div style={{ fontSize: 11, color: accentDark, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase' }}>{tour.loc}</div>
                {Array.isArray(tour.tags) && tour.tags.length > 0 && (
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                    {tour.tags.map((tag, j) => (
                      <span key={j} style={{ fontSize: 11.5, background: 'var(--onr-accent-soft-bg)', border: '1px solid var(--onr-accent-soft-border)', padding: '5px 11px', borderRadius: 999, color: accentDark, fontWeight: 700 }}>
                        {tag}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <h1 style={{ fontSize: 40, fontWeight: 800, margin: 0, letterSpacing: -1.2, fontFamily: 'Archivo, sans-serif', lineHeight: 1.05, textWrap: 'balance', color: 'var(--onr-text)' }} dangerouslySetInnerHTML={{ __html: tour.t }}></h1>

              {/* Bloque destacado de detalles de la reserva */}
              <div style={{
                marginTop: 18,
                padding: '14px 16px',
                borderRadius: 12,
                background: 'var(--onr-surface)',
                border: '1px solid var(--onr-border)',
                boxShadow: 'var(--onr-shadow-sm)',
              }}>
                <div style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  fontSize: 15.5,
                  fontWeight: 700,
                  color: 'var(--onr-text-strong)',
                  lineHeight: 1.35,
                  fontFamily: 'Archivo, Inter, sans-serif',
                }}>
                  <span style={{
                    width: 30, height: 30, borderRadius: 8,
                    background: 'var(--onr-accent-soft)', color: accentDark,
                    display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
                  }} aria-hidden="true">
                    <window.Icon name="clock" size={16} stroke={2.2}/>
                  </span>
                  <span>{durationSentence}</span>
                </div>

                <div style={{
                  display: 'flex',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: '8px 12px',
                  marginTop: 12,
                  paddingTop: 12,
                  borderTop: '1px solid var(--onr-border-subtle)',
                  fontSize: 14,
                  fontWeight: 600,
                  color: 'var(--onr-text-body)',
                }}>
                  {SHOW_TOUR_REVIEWS && (
                    <>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <window.Icon name="star" size={14} color="#F5B700" stroke={0}/> <strong>{tour.rating}</strong> ({tour.rev})
                      </span>
                      <span style={{ color: 'var(--onr-border-strong)', fontWeight: 400 }} aria-hidden="true">|</span>
                    </>
                  )}
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <window.Icon name="users" size={15} color={accent} stroke={2.1}/>
                    {lang === 'es' ? `Mín. ${pricing.minPax} – Máx. ${pricing.maxPax} personas` : `Min ${pricing.minPax} – Max ${pricing.maxPax} guests`}
                  </span>
                  <span style={{ color: 'var(--onr-border-strong)', fontWeight: 400 }} aria-hidden="true">|</span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    {lang === 'es' ? 'Edad mín.' : 'Min age'} {meta['edad']?.[0] || '6'}+
                  </span>
                  <span style={{ color: 'var(--onr-border-strong)', fontWeight: 400 }} aria-hidden="true">|</span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <window.Icon name="globe" size={15} color={accent} stroke={2.1}/> ES / EN
                  </span>
                  <span style={{ color: 'var(--onr-border-strong)', fontWeight: 400 }} aria-hidden="true">|</span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--onr-text-muted)', fontWeight: 500 }}>
                    ID: {meta['id-exp']?.[0] || 'N/A'}
                  </span>
                </div>
              </div>

              {/* Tabs */}
              <div style={{ marginTop: 32, borderBottom: '1px solid var(--onr-border)', display: 'flex', gap: 24, overflowX: 'auto', whiteSpace: 'nowrap', scrollbarWidth: 'none' }}>
                {[
                  { id: 'description', label: lang === 'es' ? 'Descripción' : 'Description' },
                  { id: 'itinerary', label: lang === 'es' ? 'Itinerario' : 'Itinerary' },
                  { id: 'includes',  label: lang === 'es' ? 'Incluye' : 'Includes' },
                  { id: 'bring',     label: lang === 'es' ? 'Qué llevar' : 'What to bring' },
                  ...(SHOW_TOUR_REVIEWS ? [{ id: 'reviews', label: lang === 'es' ? 'Reseñas' : 'Reviews' }] : []),
                ].map(x => (
                  <button key={x.id} type="button" onClick={() => setTab(x.id)} style={{ padding: '10px 0', border: 'none', background: 'transparent', fontSize: 13, fontWeight: 700, cursor: 'pointer', color: tab === x.id ? 'var(--onr-text)' : 'var(--onr-text-muted)', borderBottom: '2px solid ' + (tab === x.id ? accent : 'transparent'), marginBottom: -1, fontFamily: 'Inter, sans-serif' }}>{x.label}</button>
                ))}
              </div>

              <div style={{ paddingTop: 24, paddingBottom: 40 }}>
                {tab === 'description' && (
                  <div className="tour-description" style={{ fontSize: 14, color: 'var(--onr-text-body)', lineHeight: 1.6 }} dangerouslySetInnerHTML={{ __html: tour.content || (lang === 'es' ? '<p>No hay descripción disponible para este tour.</p>' : '<p>No description available for this tour.</p>') }} />
                )}
                {tab === 'itinerary' && (
                  <div>
                    {itinerary.map((it, i) => (
                      <div key={i} style={{ display: 'grid', gridTemplateColumns: '120px 16px 1fr', gap: 16, paddingBottom: 20, position: 'relative' }}>
                        <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--onr-text)', fontFamily: 'Inter, sans-serif' }}>{it.time}</div>
                        <div style={{ position: 'relative' }}>
                          <div style={{ width: 12, height: 12, borderRadius: '50%', background: accent, border: '3px solid var(--onr-bg)', boxShadow: '0 0 0 1.5px var(--onr-accent)', marginTop: 2 }}/>
                          {i < itinerary.length - 1 && <div style={{ position: 'absolute', left: 6, top: 16, bottom: -20, width: 1, background: 'var(--onr-border-strong)' }}/>}
                        </div>
                        <div>
                          <div style={{ fontSize: 14, fontWeight: 700, letterSpacing: -0.2, fontFamily: 'Archivo, sans-serif', color: 'var(--onr-text)' }}>{it.t}</div>
                          <div style={{ fontSize: 13, color: 'var(--onr-text-secondary)', marginTop: 4, lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>{it.d}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                {tab === 'includes' && (
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20 }}>
                    <div>
                      <h4 style={{ fontSize: 13, fontWeight: 700, margin: '0 0 10px 0', fontFamily: 'Archivo, sans-serif', color: accentDark }}>✓ {lang === 'es' ? 'Incluido' : 'Included'}</h4>
                      {finalIncluded.map((x, i) => (
                        <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 0', fontSize: 13, color: 'var(--onr-text-body)' }}>
                          <window.Icon name="check" size={14} color={accent} stroke={3}/> {x}
                        </div>
                      ))}
                    </div>
                    <div>
                      <h4 style={{ fontSize: 13, fontWeight: 700, margin: '0 0 10px 0', fontFamily: 'Archivo, sans-serif', color: 'var(--onr-text-muted)' }}>× {lang === 'es' ? 'No incluido' : 'Not included'}</h4>
                      {finalNotIncluded.map((x, i) => (
                        <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 0', fontSize: 13, color: 'var(--onr-text-secondary)' }}>
                          <span style={{ color: 'var(--onr-text-muted)', fontWeight: 700 }}>×</span> {x}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {tab === 'bring' && (
                  <div>
                    <h4 style={{ fontSize: 14, fontWeight: 700, margin: '0 0 12px 0', fontFamily: 'Archivo, sans-serif', color: 'var(--onr-text)' }}>{lang === 'es' ? 'Recomendaciones' : 'Recommendations'}</h4>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                      {bringItems.length > 0 ? bringItems.map((x, i) => (
                        <span key={i} style={{ fontSize: 12, background: 'var(--onr-tab-track)', padding: '6px 12px', borderRadius: 8, color: 'var(--onr-text)', fontWeight: 500, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                           <span style={{ width: 4, height: 4, borderRadius: '50%', background: accent }}></span> {x}
                        </span>
                      )) : (
                        <p style={{ fontSize: 13, color: 'var(--onr-text-secondary)', margin: 0 }}>{lang === 'es' ? 'Ropa cómoda y protector solar.' : 'Comfortable clothes and sunscreen.'}</p>
                      )}
                    </div>
                    {meta['pregunta-1'] && meta['pregunta-1'][0] && (
                      <div style={{ marginTop: 20, padding: 16, background: 'var(--onr-accent-soft-bg)', borderRadius: 12, fontSize: 13, color: accentDark, lineHeight: 1.5 }} dangerouslySetInnerHTML={{ __html: meta['pregunta-1'][0] }} />
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Right: sticky booker */}
            <div style={{ position: 'relative' }}>
              <form
                onSubmit={handleReserveSubmit}
                noValidate
                aria-labelledby="tour-booking-heading"
                style={{ position: 'sticky', top: 80, background: 'var(--onr-surface)', borderRadius: 14, padding: 22, border: '1px solid var(--onr-border)', boxShadow: 'var(--onr-shadow-md)' }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                  <div id="tour-booking-heading" style={{ fontSize: 11, color: 'var(--onr-text-muted)', fontWeight: 600 }}>
                    {pricing.hasDynamicTiers
                      ? (lang === 'es'
                        ? `Tarifa para ${effectivePax} personas`
                        : `Rate for ${effectivePax} guests`)
                      : (lang === 'es' ? 'Desde' : 'From')}
                  </div>
                  <span style={{
                    fontSize: 10, fontWeight: 700, padding: '3px 8px', borderRadius: 999,
                    background: effectiveRoundTrip ? 'var(--onr-accent-soft)' : 'var(--onr-tab-track)',
                    color: effectiveRoundTrip ? accentDark : 'var(--onr-text-body)',
                    letterSpacing: 0.2,
                  }}>
                    {effectiveRoundTrip
                      ? (lang === 'es' ? 'Viaje redondo' : 'Round trip')
                      : (lang === 'es' ? 'Solo ida' : 'One-way')}
                  </span>
                </div>

                <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, marginBottom: calc.savingsPerPerson > 0 ? 8 : 14 }}>
                  <span style={{ fontSize: 32, fontWeight: 800, fontFamily: 'Archivo, sans-serif', letterSpacing: -1, color: 'var(--onr-text)' }}>
                    {calc.unitPrice > 0 ? formatMoney(calc.unitPrice) : (lang === 'es' ? 'Por cotizar' : 'Quote')}
                  </span>
                  {calc.unitPrice > 0 && (
                    <span style={{ fontSize: 12, color: 'var(--onr-text-muted)', fontWeight: 600 }}>MXN / {lang === 'es' ? 'persona' : 'pp'}</span>
                  )}
                </div>

                {calc.savingsPerPerson > 0 && (
                  <div style={{ marginBottom: 14, display: 'inline-flex', alignItems: 'center', gap: 6, background: 'var(--onr-accent-pill-bg)', color: accentDark, border: '1px solid var(--onr-accent-pill-border)', borderRadius: 8, padding: '5px 10px', fontSize: 11, fontWeight: 700 }}>
                    <window.Icon name="check" size={12} color={accent} stroke={3} />
                    {lang === 'es'
                      ? `Ahorras ${formatMoney(calc.savingsPerPerson)} MXN por persona en grupo de ${effectivePax}`
                      : `You save ${formatMoney(calc.savingsPerPerson)} MXN per person for ${effectivePax} guests`}
                  </div>
                )}

                <div style={{
                  display: 'flex', alignItems: 'flex-start', gap: 8,
                  padding: '9px 11px', borderRadius: 10,
                  background: 'var(--onr-accent-info-bg)', border: '1px solid var(--onr-accent-soft-border)',
                  marginBottom: 14, fontSize: 11.5, color: 'var(--onr-accent-info-text)', lineHeight: 1.45,
                }}>
                  <span style={{ color: accent, display: 'inline-flex', marginTop: 1, flexShrink: 0 }} aria-hidden="true">
                    <window.Icon name="users" size={14} stroke={2.1} />
                  </span>
                  <span>
                    <strong>{lang === 'es' ? `Mínimo de reserva: ${pricing.minPax} personas.` : `Minimum booking: ${pricing.minPax} guests.`}</strong>{' '}
                    {pricing.hasDynamicTiers
                      ? (lang === 'es' ? 'La tarifa por persona mejora conforme aumenta tu grupo.' : 'Per-person rate improves as your group grows.')
                      : (lang === 'es' ? 'Aplica para todos nuestros tours y experiencias.' : 'Applies to all tours and experiences.')}
                  </span>
                </div>

                <div style={{ marginBottom: 14 }}>
                  <label htmlFor="tour-booking-date" style={{ display: 'block', fontSize: 10, fontWeight: 700, letterSpacing: 1, color: 'var(--onr-text-muted)', textTransform: 'uppercase', marginBottom: 6 }}>
                    {lang === 'es' ? 'Fecha de reserva' : 'Booking date'} <span aria-hidden="true" style={{ color: 'var(--onr-err-accent)' }}>*</span>
                  </label>
                  <window.TourDateField
                    id="tour-booking-date"
                    value={date}
                    lang={lang}
                    invalid={dateError}
                    describedBy={dateError ? 'tour-booking-date-err' : undefined}
                    accent={accent}
                    onChange={val => {
                      setDate(val);
                      if (val) setDateError(false);
                    }}
                  />
                  {dateError && (
                    <div id="tour-booking-date-err" role="alert" style={{ marginTop: 6, fontSize: 11.5, fontWeight: 600, color: 'var(--onr-err-accent)' }}>
                      {lang === 'es' ? 'Selecciona una fecha de reserva para continuar.' : 'Please select a booking date to continue.'}
                    </div>
                  )}
                </div>

                <div style={{ marginBottom: 14 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                    <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: 1, color: 'var(--onr-text-muted)', textTransform: 'uppercase' }}>{t.booker.pax}</span>
                    <span style={{ fontSize: 11, color: 'var(--onr-text-muted)', fontWeight: 600 }}>
                      {lang === 'es' ? `Mín. ${pricing.minPax} · Máx. ${pricing.maxPax}` : `Min ${pricing.minPax} · Max ${pricing.maxPax}`}
                    </span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '7px 10px', border: '1.5px solid var(--onr-border-strong)', background: 'var(--onr-input-bg)', borderRadius: 10, minHeight: 48 }}>
                    <button
                      type="button"
                      onClick={handleDecrementPax}
                      aria-label={lang === 'es' ? 'Disminuir personas' : 'Decrease guests'}
                      style={{
                        width: 34, height: 34, borderRadius: 8,
                        border: '1px solid var(--onr-border-strong)',
                        background: effectivePax <= pricing.minPax ? 'var(--onr-surface-muted)' : 'var(--onr-surface)',
                        color: effectivePax <= pricing.minPax ? 'var(--onr-text-muted)' : 'var(--onr-text)',
                        cursor: 'pointer', fontSize: 16, fontWeight: 700,
                      }}
                    >−</button>
                    <span style={{ flex: 1, textAlign: 'center', fontSize: 15, fontWeight: 800, fontFamily: 'Archivo, sans-serif', color: 'var(--onr-text)' }}>
                      {effectivePax} {lang === 'es' ? (effectivePax === 1 ? 'persona' : 'personas') : (effectivePax === 1 ? 'guest' : 'guests')}
                    </span>
                    <button
                      type="button"
                      onClick={handleIncrementPax}
                      disabled={effectivePax >= pricing.maxPax}
                      aria-label={lang === 'es' ? 'Aumentar personas' : 'Increase guests'}
                      style={{
                        width: 34, height: 34, borderRadius: 8,
                        border: '1px solid var(--onr-border-strong)',
                        background: effectivePax >= pricing.maxPax ? 'var(--onr-surface-muted)' : 'var(--onr-surface)',
                        color: effectivePax >= pricing.maxPax ? 'var(--onr-text-muted)' : 'var(--onr-text)',
                        cursor: effectivePax >= pricing.maxPax ? 'not-allowed' : 'pointer',
                        fontSize: 16, fontWeight: 700,
                      }}
                    >+</button>
                  </div>
                  {minPaxNotice && (
                    <div role="status" aria-live="polite" style={{ marginTop: 6, fontSize: 11.5, color: 'var(--onr-notice-orange-text)', background: 'var(--onr-notice-orange-bg)', border: '1px solid var(--onr-notice-orange-border)', borderRadius: 8, padding: '6px 10px', fontWeight: 600 }}>
                      {lang === 'es'
                        ? `El mínimo de reserva permitido por política es de ${pricing.minPax} personas.`
                        : `Our policy requires a minimum of ${pricing.minPax} guests per tour.`}
                    </div>
                  )}
                  {effectivePax >= pricing.maxPax && (
                    <div style={{ marginTop: 6, fontSize: 11, color: 'var(--onr-text-secondary)' }}>
                      {lang === 'es' ? `¿Grupo mayor a ${pricing.maxPax} personas? ` : `Group larger than ${pricing.maxPax}? `}
                      <a
                        href={`https://wa.me/529841068542?text=${encodeURIComponent(`Hola OnRoute! Quiero cotizar el tour "${tour.t.replace(/<[^>]+>/g, '')}" para más de ${pricing.maxPax} personas.`)}`}
                        target="_blank"
                        rel="noreferrer"
                        style={{ color: accentDark, fontWeight: 700, textDecoration: 'underline' }}
                      >
                        {lang === 'es' ? 'Cotizar por WhatsApp' : 'Quote via WhatsApp'}
                      </a>
                    </div>
                  )}
                </div>

                <div style={{ marginBottom: 14 }}>
                  <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: 1, color: 'var(--onr-text-muted)', textTransform: 'uppercase', marginBottom: 6 }}>
                    {lang === 'es' ? 'Modalidad del servicio' : 'Service option'}
                  </div>
                  <label htmlFor="tour-round-trip" className="onr-check-card">
                    <input
                      id="tour-round-trip"
                      name="round_trip"
                      type="checkbox"
                      className="onr-checkbox"
                      checked={effectiveRoundTrip}
                      disabled={!pricing.allowOneWay}
                      onChange={e => setRoundTrip(e.target.checked)}
                    />
                    <span style={{ flex: 1 }}>
                      <span style={{ display: 'block', fontSize: 13, fontWeight: 700, color: 'var(--onr-text)', lineHeight: 1.3 }}>
                        {lang === 'es' ? 'Tour completo (ida y vuelta)' : 'Full tour (round trip)'}
                      </span>
                      <span style={{ display: 'block', fontSize: 11.5, color: 'var(--onr-text-secondary)', marginTop: 2, lineHeight: 1.35 }}>
                        {!pricing.allowOneWay
                          ? (lang === 'es' ? 'Este tour opera en modalidad viaje redondo.' : 'This tour operates as a round-trip experience.')
                          : effectiveRoundTrip
                            ? (lang === 'es' ? 'Incluye traslado de ida y regreso. Desmarca si solo deseas servicio de ida.' : 'Includes round-trip transport. Uncheck for one-way service only.')
                            : (lang === 'es' ? 'Seleccionado: solo servicio de ida (sin regreso).' : 'Selected: one-way service only (no return transfer).')}
                      </span>
                      {calc.needsOneWayQuote && (
                        <span style={{ display: 'block', fontSize: 11, color: 'var(--onr-notice-orange-text)', fontWeight: 600, marginTop: 4 }}>
                          {lang === 'es' ? 'Tarifa de solo ida sujeta a confirmación al reservar.' : 'One-way rate subject to confirmation upon booking.'}
                        </span>
                      )}
                    </span>
                  </label>
                </div>

                {pricing.hasDynamicTiers && (
                  <details style={{ marginBottom: 14, borderRadius: 10, border: '1px solid var(--onr-border)', background: 'var(--onr-surface-subtle)', padding: '8px 11px' }}>
                    <summary style={{ cursor: 'pointer', fontSize: 11.5, fontWeight: 700, color: accentDark, listStyle: 'none', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span>{lang === 'es' ? 'Ver tarifas por cantidad de personas' : 'View per-person group rates'}</span>
                      <window.Icon name="chevronDown" size={13} stroke={2.2} />
                    </summary>
                    <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 4 }}>
                      {pricing.tiers.map(row => {
                        const rowPP = (!effectiveRoundTrip && pricing.allowOneWay && row.pp_ida) ? row.pp_ida : row.pp_redondo;
                        const rowTotal = (!effectiveRoundTrip && pricing.allowOneWay && row.total_ida) ? row.total_ida : row.total_redondo;
                        if (!rowPP && !rowTotal) return null;
                        const isActive = row.personas === effectivePax;
                        return (
                          <button
                            key={row.personas}
                            type="button"
                            onClick={() => { setPax(row.personas); setMinPaxNotice(false); }}
                            style={{
                              display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                              padding: '6px 8px', borderRadius: 7, border: 'none', cursor: 'pointer',
                              background: isActive ? 'var(--onr-accent-soft)' : 'transparent',
                              color: isActive ? accentDark : 'var(--onr-text-body)',
                              fontSize: 11.5, fontWeight: isActive ? 700 : 500, textAlign: 'left',
                            }}
                          >
                            <span>{row.personas} {lang === 'es' ? 'personas' : 'guests'}</span>
                            <span>{formatMoney(rowPP)} / {lang === 'es' ? 'p.p.' : 'pp'}</span>
                          </button>
                        );
                      })}
                    </div>
                  </details>
                )}

                <div style={{ padding: '12px 0', borderTop: '1px dashed var(--onr-border-dashed)', borderBottom: '1px dashed var(--onr-border-dashed)', marginBottom: 14 }}>
                  {calc.unitPrice > 0 && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, color: 'var(--onr-text-secondary)', marginBottom: 6 }}>
                      <span>
                        {effectivePax} {lang === 'es' ? 'personas' : 'guests'} × {formatMoney(calc.unitPrice)} MXN
                      </span>
                      <span>{effectiveRoundTrip ? (lang === 'es' ? 'Ida y vuelta' : 'Round trip') : (lang === 'es' ? 'Solo ida' : 'One-way')}</span>
                    </div>
                  )}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', fontSize: 15, fontWeight: 800, fontFamily: 'Archivo, sans-serif', color: 'var(--onr-text)' }}>
                    <span>Total</span>
                    <span>{calc.total > 0 ? `${formatMoney(calc.total)} MXN` : (lang === 'es' ? 'Por cotizar' : 'Quote')}</span>
                  </div>
                </div>

                <button type="submit" style={{ width: '100%', padding: '14px', borderRadius: 10, border: 'none', background: accentCta, color: '#fff', fontSize: 13.5, fontWeight: 700, cursor: 'pointer', fontFamily: 'Inter, sans-serif', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
                  {lang === 'es' ? 'Reservar ahora' : 'Book now'} <window.Icon name="arrowRight" size={14} stroke={2.2}/>
                </button>
                <p style={{ textAlign: 'left', fontSize: 11, color: 'var(--onr-text-secondary)', margin: '12px 0 0 0', lineHeight: 1.5 }}>
                  {lang === 'es' ? (
                    <>
                      Al realizar tu reserva recibirás todos los detalles en el correo electrónico. Además, un representante de OnRoute se pondrá en contacto contigo en un plazo de 2 a 3 horas una vez completada la transacción, en todo momento puedes ponerte en contacto desde la{' '}
                      <button
                        type="button"
                        onClick={() => setPage('contact')}
                        style={{ background: 'none', border: 'none', padding: 0, color: accentDark, fontWeight: 700, fontSize: 'inherit', textDecoration: 'underline', cursor: 'pointer', fontFamily: 'inherit' }}
                      >
                        sección contacto
                      </button>.
                    </>
                  ) : (
                    <>
                      Upon completing your booking, you will receive all details via email. In addition, an OnRoute representative will contact you within 2 to 3 hours once the transaction is completed; you can reach us anytime from the{' '}
                      <button
                        type="button"
                        onClick={() => setPage('contact')}
                        style={{ background: 'none', border: 'none', padding: 0, color: accentDark, fontWeight: 700, fontSize: 'inherit', textDecoration: 'underline', cursor: 'pointer', fontFamily: 'inherit' }}
                      >
                        contact section
                      </button>.
                    </>
                  )}
                </p>
              </form>
            </div>
          </div>
        </div>
      </section>

      {isLightboxOpen && galleryImages.length > 0 && (
        <div role="dialog" aria-modal="true" aria-label={lang === 'es' ? 'Galería de fotos' : 'Photo gallery'} style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(6,12,9,0.94)', backdropFilter: 'blur(10px)', display: 'flex', flexDirection: 'column' }}>
          <div style={{ padding: '20px 30px', display: 'flex', justifyContent: 'space-between', color: '#fff' }}>
            <div style={{ fontSize: 14, fontWeight: 600, fontFamily: 'Inter, sans-serif' }}>{lightboxIndex + 1} / {galleryImages.length}</div>
            <button type="button" aria-label={lang === 'es' ? 'Cerrar galería' : 'Close gallery'} onClick={() => setIsLightboxOpen(false)} style={{ background: 'none', border: 'none', color: '#fff', cursor: 'pointer', padding: 4 }}>
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>
            </button>
          </div>
          <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', position: 'relative', overflow: 'hidden' }}>
            <button type="button" aria-label={lang === 'es' ? 'Foto anterior' : 'Previous photo'} onClick={() => setLightboxIndex(i => i > 0 ? i - 1 : galleryImages.length - 1)} style={{ position: 'absolute', left: '2%', background: 'rgba(255,255,255,0.16)', border: 'none', color: '#fff', width: 48, height: 48, borderRadius: '50%', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 2, backdropFilter: 'blur(4px)' }}>
               <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>
            </button>
            <img src={galleryImages[lightboxIndex]} alt="" style={{ maxHeight: '90vh', maxWidth: '90vw', objectFit: 'contain', userSelect: 'none' }} />
            <button type="button" aria-label={lang === 'es' ? 'Foto siguiente' : 'Next photo'} onClick={() => setLightboxIndex(i => i < galleryImages.length - 1 ? i + 1 : 0)} style={{ position: 'absolute', right: '2%', background: 'rgba(255,255,255,0.16)', border: 'none', color: '#fff', width: 48, height: 48, borderRadius: '50%', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 2, backdropFilter: 'blur(4px)' }}>
               <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true"><path d="M9 18l6-6-6-6"/></svg>
            </button>
          </div>
        </div>
      )}
    </>
  );
};

Object.assign(window, { Header, Footer, PageHero, TourCard, ToursPage, TourDetailPage });
