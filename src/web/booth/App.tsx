import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import type { AppCatalog, CatalogTemplate, PassDesign } from '@shared/schemas/customerApp';
import type { PlacedSticker } from '@shared/schemas/session';
import { MAX_STICKERS, STAMP_ID, STICKERS, stickerDataUrl } from '@shared/stickers';
import { canvasSize, drawLayout, ensureFonts, loadLayoutImages, type Drawable, type RenderValues } from '../../renderer/rendering/renderTemplate';
import { defaultStamp, drawStickers, fitSticker, loadStickerImages, type StampInfo, type StickerImages } from '../../renderer/rendering/stickers';
import { useStickerGestures } from '../../renderer/rendering/useStickerGestures';
import { accessToken, AppError, createPass, forgetPass, getCatalog, getPass, savePass, savedPasses, updatePass, type PassInfo, type SavedPass } from './api';

type Screen =
  | { kind: 'home' }
  | { kind: 'choose' }
  | { kind: 'edit'; template: CatalogTemplate; design: PassDesign; token: string | null }
  | { kind: 'pass'; token: string };

const tokenFromHash = () => /(?:^#|&)p=([A-Za-z0-9_-]{20,64})/.exec(location.hash)?.[1] ?? null;
const standalone = typeof window !== 'undefined' && (window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true);
const fmtDate = (iso: string) => new Intl.DateTimeFormat('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'medium' }).format(new Date(iso));

export function App() {
  const [catalog, setCatalog] = useState<AppCatalog | null | 'error' | 'loading'>('loading');
  const [screen, setScreenState] = useState<Screen>(() => {
    const t = tokenFromHash();
    return t ? { kind: 'pass', token: t } : { kind: 'home' };
  });
  const setScreen = (s: Screen) => {
    setScreenState(s);
    history.replaceState(null, '', s.kind === 'pass' ? `#p=${s.token}` : location.pathname + location.search);
    window.scrollTo(0, 0);
  };

  const loadCatalog = useCallback(() => {
    setCatalog('loading');
    getCatalog()
      .then((c) => setCatalog(c))
      .catch(() => setCatalog('error'));
  }, []);
  useEffect(loadCatalog, [loadCatalog]);
  useEffect(() => {
    const onHash = () => {
      const t = tokenFromHash();
      if (t) setScreenState({ kind: 'pass', token: t });
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  if (catalog === 'loading') return <Shell><p className="muted center">Loading the photo booth…</p></Shell>;
  if (catalog === 'error')
    return (
      <Shell>
        <div className="card">
          <h1>We could not load the photo booth</h1>
          <p className="muted">Please check your internet connection.</p>
          <button className="btn pri" type="button" onClick={loadCatalog}>
            Try again
          </button>
        </div>
      </Shell>
    );
  if (!catalog || catalog.templates.length === 0)
    return (
      <Shell>
        <div className="card">
          <h1>Designs are coming soon</h1>
          <p className="muted">The photo booth has not published any designs yet. You can still design your strip at the booth.</p>
        </div>
      </Shell>
    );

  const newDesign = (t: CatalogTemplate): PassDesign => ({
    templateId: t.id,
    customerName: '',
    personalMessage: '',
    showDate: t.permissions.date !== 'hidden',
    color: t.permissions.colors === 'presets' ? (t.permissions.colorPresets[0] ?? null) : null,
    filter: catalog.defaultFilter,
    stickers: catalog.stamp.enabled ? [defaultStamp(t.layout)] : []
  });

  if (screen.kind === 'choose')
    return (
      <Shell onBack={() => setScreen({ kind: 'home' })}>
        <h1>Choose your design</h1>
        <div className="designs">
          {catalog.templates.map((t) => (
            <button key={t.id} type="button" className="design" onClick={() => setScreen({ kind: 'edit', template: t, design: newDesign(t), token: null })}>
              <span className="design__img">{t.previewUrl ? <img src={t.previewUrl} alt="" loading="lazy" /> : null}</span>
              <b>{t.name}</b>
              <span className="muted">
                {t.photoSlots} photo{t.photoSlots === 1 ? '' : 's'} · {t.formatName}
              </span>
            </button>
          ))}
        </div>
      </Shell>
    );

  if (screen.kind === 'edit')
    return (
      <Editor
        catalog={catalog}
        template={screen.template}
        initial={screen.design}
        token={screen.token}
        onBack={() => (screen.token ? setScreen({ kind: 'pass', token: screen.token }) : setScreen({ kind: 'choose' }))}
        onSaved={(token) => setScreen({ kind: 'pass', token })}
      />
    );

  if (screen.kind === 'pass')
    return (
      <PassView
        catalog={catalog}
        token={screen.token}
        onHome={() => setScreen({ kind: 'home' })}
        onEdit={(template, design) => setScreen({ kind: 'edit', template, design, token: screen.token })}
      />
    );

  return <Home catalog={catalog} onStart={() => setScreen({ kind: 'choose' })} onOpen={(token) => setScreen({ kind: 'pass', token })} />;
}

function Shell({ children, onBack }: { children: React.ReactNode; onBack?: () => void }) {
  return (
    <>
      <header className="top">
        <a className="brand" href="index.html">
          <span className="logo">
            <img src="assets/img/logo-mark.png" alt="" />
          </span>
          <span>SiquiCrafts</span>
        </a>
        <span className="top__tag">Photo Booth</span>
        <a className="top__acct" href="account.html">
          Account
        </a>
      </header>
      <main className="bmain">
        {onBack && (
          <button type="button" className="back" onClick={onBack}>
            ← Back
          </button>
        )}
        {children}
      </main>
    </>
  );
}

function Home({ catalog, onStart, onOpen }: { catalog: AppCatalog; onStart: () => void; onOpen: (token: string) => void }) {
  const [passes, setPasses] = useState<SavedPass[]>(() => savedPasses());
  return (
    <Shell>
      <section className="hero card">
        <img className="hero__logo" src="assets/img/logo.webp" alt="SiquiCrafts Studio" />
        <h1>Design your photo strip before your turn</h1>
        <p className="muted">
          Pick a design, add island stickers and your name, and get a Session Pass. At the {catalog.boothName || 'photo booth'}, tap <b>Scan Session Pass</b>{' '}
          and show your pass. Then just smile for the camera.
        </p>
        <button className="btn pri big" type="button" onClick={onStart}>
          Start my design
        </button>
      </section>
      {passes.length > 0 && (
        <section className="card">
          <h2>My Session Passes</h2>
          <ul className="passes">
            {passes.map((p) => (
              <li key={p.token}>
                <button type="button" className="passrow" onClick={() => onOpen(p.token)}>
                  <b>{p.templateName}</b>
                  <span className="muted">
                    Code <span className="code">{p.code}</span> · until {fmtDate(p.expiresAt)}
                  </span>
                </button>
                <button
                  type="button"
                  className="btn sm"
                  aria-label={`Remove pass ${p.code} from this phone`}
                  onClick={() => {
                    forgetPass(p.token);
                    setPasses(savedPasses());
                  }}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <p className="muted small center">Your design is kept for 7 days. Your photos are never shown publicly.</p>
      <SignedInNote />
      {!standalone && (
        <p className="muted small center">Tip: add this page to your Home Screen (Share or ⋮ menu, then Add to Home Screen) to open it like an app.</p>
      )}
    </Shell>
  );
}

function SignedInNote() {
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  useEffect(() => {
    void accessToken().then((t) => setSignedIn(!!t));
  }, []);
  if (signedIn === null) return null;
  return signedIn ? (
    <p className="muted small center">
      You're signed in, so new passes and photos are also saved in <a href="account.html">your account</a>.
    </p>
  ) : (
    <p className="muted small center">
      <a href="account.html">Sign in or create an account</a> to keep your passes and photos in one place.
    </p>
  );
}

/* ---------------- Preview ---------------- */

function useImages(template: CatalogTemplate, catalog: AppCatalog) {
  const [images, setImages] = useState<Map<string, Drawable> | null>(null);
  const [stickerImgs, setStickerImgs] = useState<StickerImages>(new Map());
  useEffect(() => {
    let alive = true;
    void Promise.all([
      loadLayoutImages(template.layout, template.assetUrls),
      loadStickerImages(catalog.stickerPacks.flatMap((p) => p.stickers)),
      ensureFonts(template.layout)
    ]).then(([imgs, st]) => {
      if (!alive) return;
      setImages(imgs);
      setStickerImgs(st);
    });
    return () => {
      alive = false;
    };
  }, [template, catalog]);
  return { images, stickerImgs };
}

function valuesFor(d: PassDesign, t: CatalogTemplate): RenderValues {
  return {
    customerName: t.permissions.customerName === 'editable' ? d.customerName.trim() : '',
    personalMessage: t.permissions.personalMessage === 'editable' ? d.personalMessage.trim() : '',
    showDate: d.showDate,
    date: new Date(),
    customerColor: d.color
  };
}

function Preview({
  template,
  design,
  images,
  stickerImgs,
  stamp,
  selected = null,
  onSelect,
  onChange,
  maxHeight
}: {
  template: CatalogTemplate;
  design: PassDesign;
  images: Map<string, Drawable>;
  stickerImgs: StickerImages;
  stamp: StampInfo;
  selected?: number | null;
  onSelect?: (i: number | null) => void;
  onChange?: (i: number, patch: Partial<Pick<PlacedSticker, 'x' | 'y' | 'size' | 'rotation'>>) => void;
  maxHeight: number;
}) {
  const box = useRef<HTMLDivElement>(null);
  const ref = useRef<HTMLCanvasElement>(null);
  const fit = useRef(1);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const layout = template.layout;
  const values = useMemo(() => valuesFor(design, template), [design, template]);
  useEffect(() => {
    const c = ref.current;
    if (!c || !w) return;
    const dpr = window.devicePixelRatio || 1;
    const f = Math.min(w / layout.widthPx, maxHeight / layout.heightPx);
    const size = canvasSize(layout, { scale: f * dpr, includeBleed: false });
    c.width = size.width;
    c.height = size.height;
    c.style.width = `${size.width / dpr}px`;
    c.style.height = `${size.height / dpr}px`;
    fit.current = f;
    const ctx = c.getContext('2d')!;
    drawLayout(ctx, layout, { scale: f * dpr, includeBleed: false, images, values, labelPlaceholders: true });
    drawStickers(ctx, layout, design.stickers, { scale: f * dpr, includeBleed: false, images: stickerImgs, stamp, selected });
  }, [w, layout, images, values, design.stickers, stickerImgs, stamp, selected, maxHeight]);
  const g = useStickerGestures({
    canvas: ref,
    fit,
    layout,
    stickers: design.stickers,
    selected,
    onSelect: onSelect ?? (() => {}),
    onChange: onChange ?? (() => {})
  });
  const interactive = !!onChange;
  return (
    <div
      ref={box}
      className="preview"
      style={interactive ? { touchAction: 'none' } : undefined}
      {...(interactive ? { onPointerDown: g.onPointerDown, onPointerMove: g.onPointerMove, onPointerUp: g.onPointerUp, onPointerCancel: g.onPointerUp, onWheel: g.onWheel } : {})}
    >
      <canvas ref={ref} aria-label="Preview of your photo strip" />
    </div>
  );
}

/* ---------------- Editor ---------------- */

function Editor({
  catalog,
  template,
  initial,
  token,
  onBack,
  onSaved
}: {
  catalog: AppCatalog;
  template: CatalogTemplate;
  initial: PassDesign;
  token: string | null;
  onBack: () => void;
  onSaved: (token: string) => void;
}) {
  const [design, setDesign] = useState<PassDesign>(initial);
  const [selected, setSelected] = useState<number | null>(null);
  const [pack, setPack] = useState('island');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { images, stickerImgs } = useImages(template, catalog);
  const stamp = useMemo<StampInfo>(() => ({ place: catalog.stamp.place, date: new Date() }), [catalog.stamp.place]);
  const p = template.permissions;
  const layout = template.layout;
  const count = design.stickers.filter((s) => s.id !== STAMP_ID).length;
  const hasStamp = design.stickers.some((s) => s.id === STAMP_ID);

  const setStickers = (fn: (l: PlacedSticker[]) => PlacedSticker[]) => setDesign((d) => ({ ...d, stickers: fn(d.stickers) }));
  const add = (id: string) => {
    if (count >= MAX_STICKERS) return;
    const size = Math.round(Math.min(layout.widthPx, layout.heightPx) * 0.3);
    const n = count % 6;
    setDesign((d) => {
      setSelected(d.stickers.length);
      return { ...d, stickers: [...d.stickers, { id, x: Math.round(layout.widthPx / 2), y: Math.round(layout.heightPx * (0.2 + n * 0.12)), size, rotation: 0 }] };
    });
  };
  const change = (fn: (s: PlacedSticker) => PlacedSticker | null) => {
    if (selected === null) return;
    setStickers((l) => {
      const cur = l[selected];
      if (!cur) return l;
      const next = fn(cur);
      return next ? l.map((s, i) => (i === selected ? fitSticker(next, layout) : s)) : l.filter((_, i) => i !== selected);
    });
  };
  const packs = catalog.stickersEnabled
    ? [{ id: 'island', name: 'Island', stickers: STICKERS.map((s) => ({ key: s.id, name: s.name, url: stickerDataUrl(s) })) }, ...catalog.stickerPacks]
    : [];
  const shown = packs.find((x) => x.id === pack) ?? packs[0];

  const save = async () => {
    setSaving(true);
    setError(null);
    setSelected(null);
    try {
      if (token) {
        const r = await updatePass(token, design);
        const old = savedPasses().find((x) => x.token === token);
        if (old) savePass({ ...old, templateName: template.name, expiresAt: r.expiresAt });
        onSaved(token);
      } else {
        const r = await createPass(design);
        savePass({ token: r.token, code: r.code, templateName: template.name, expiresAt: r.expiresAt, savedAt: new Date().toISOString() });
        onSaved(r.token);
      }
    } catch (e) {
      setError(e instanceof AppError ? e.message : 'Something went wrong. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Shell onBack={onBack}>
      <h1>Make it yours</h1>
      <p className="muted small">Your photos go in the empty boxes at the booth. Tap a sticker to add it, drag to move, pinch to resize and turn.</p>
      <div className="editor">
        <div className="editor__preview">
          {images ? (
            <Preview
              template={template}
              design={design}
              images={images}
              stickerImgs={stickerImgs}
              stamp={stamp}
              selected={selected}
              onSelect={setSelected}
              onChange={(i, patch) => setStickers((l) => l.map((s, k) => (k === i ? fitSticker({ ...s, ...patch }, layout) : s)))}
              maxHeight={Math.min(window.innerHeight * 0.62, 640)}
            />
          ) : (
            <p className="muted center">Loading design…</p>
          )}
        </div>
        <div className="editor__side">
          {selected !== null && design.stickers[selected] && (
            <div className="tools" role="group" aria-label="Selected sticker">
              <button type="button" className="chip" onClick={() => change((s) => ({ ...s, size: s.size * 1.2 }))}>
                Bigger
              </button>
              <button type="button" className="chip" onClick={() => change((s) => ({ ...s, size: s.size / 1.2 }))}>
                Smaller
              </button>
              <button type="button" className="chip" onClick={() => change((s) => ({ ...s, rotation: s.rotation + 15 }))}>
                Turn
              </button>
              <button
                type="button"
                className="chip"
                onClick={() => {
                  change(() => null);
                  setSelected(null);
                }}
              >
                Remove
              </button>
              <button type="button" className="chip" onClick={() => setSelected(null)}>
                Looks good
              </button>
            </div>
          )}

          {packs.length > 0 && (
            <section>
              <h2 className="label">Stickers</h2>
              {packs.length > 1 && (
                <div className="chips" role="group" aria-label="Sticker packs">
                  {packs.map((pk) => (
                    <button key={pk.id} type="button" className="chip" aria-pressed={shown?.id === pk.id} onClick={() => setPack(pk.id)}>
                      {pk.name}
                    </button>
                  ))}
                </div>
              )}
              <div className="stickers" role="group" aria-label="Stickers">
                {shown?.stickers.map((s) => (
                  <button key={s.key} type="button" className="sticker" aria-label={`Add ${s.name} sticker`} disabled={count >= MAX_STICKERS} onClick={() => add(s.key)}>
                    <img src={s.url} alt="" />
                  </button>
                ))}
                {catalog.stamp.enabled && !hasStamp && (
                  <button type="button" className="sticker sticker--wide" onClick={() => setDesign((d) => ({ ...d, stickers: [...d.stickers, defaultStamp(layout)] }))}>
                    + Stamp
                  </button>
                )}
              </div>
            </section>
          )}

          {p.colors === 'presets' && p.colorPresets.length > 1 && (
            <section>
              <h2 className="label">Color</h2>
              <div className="chips" role="group" aria-label="Color">
                {p.colorPresets.map((c) => (
                  <button key={c} type="button" className="swatch" style={{ background: c }} aria-label={`Color ${c}`} aria-pressed={design.color === c} onClick={() => setDesign({ ...design, color: c })} />
                ))}
              </div>
            </section>
          )}

          {p.customerName === 'editable' && (
            <label className="f">
              Your name (optional)
              <input type="text" maxLength={40} value={design.customerName} onChange={(e) => setDesign({ ...design, customerName: e.target.value })} />
            </label>
          )}
          {p.personalMessage === 'editable' && (
            <label className="f">
              Message (optional)
              <input
                type="text"
                maxLength={p.personalMessageMaxLength}
                value={design.personalMessage}
                onChange={(e) => setDesign({ ...design, personalMessage: e.target.value })}
              />
            </label>
          )}
          {p.date === 'optional' && (
            <label className="check">
              <input type="checkbox" checked={design.showDate} onChange={(e) => setDesign({ ...design, showDate: e.target.checked })} /> Show the date
            </label>
          )}

          {error && <p className="msg">{error}</p>}
          <button type="button" className="btn pri big" disabled={saving || !images} onClick={() => void save()}>
            {saving ? 'Saving…' : token ? 'Save changes' : 'Save and get my pass'}
          </button>
        </div>
      </div>
    </Shell>
  );
}

/* ---------------- Pass ---------------- */

function PassView({
  catalog,
  token,
  onHome,
  onEdit
}: {
  catalog: AppCatalog;
  token: string;
  onHome: () => void;
  onEdit: (t: CatalogTemplate, d: PassDesign) => void;
}) {
  const [info, setInfo] = useState<PassInfo | 'loading' | 'error' | 'missing'>('loading');
  const [qr, setQr] = useState<string | null>(null);
  const link = `${location.origin}${location.pathname}#p=${token}`;
  const load = useCallback(() => {
    getPass(token)
      .then((r) => {
        setInfo(r);
        if (r.code && r.expiresAt) {
          const t = catalog.templates.find((x) => x.id === r.design?.templateId);
          const old = savedPasses().find((x) => x.token === token);
          savePass({ token, code: r.code, templateName: t?.name ?? old?.templateName ?? 'Photo strip', expiresAt: r.expiresAt, savedAt: old?.savedAt ?? new Date().toISOString() });
        }
      })
      .catch((e) => setInfo(e instanceof AppError && e.code === 'not_found' ? 'missing' : 'error'));
  }, [token, catalog]);
  useEffect(load, [load]);
  useEffect(() => {
    void QRCode.toDataURL(link, { margin: 1, width: 520, errorCorrectionLevel: 'M' }).then(setQr);
  }, [link]);
  // After the session, check for the photo every 20 seconds while it is still on its way.
  useEffect(() => {
    if (typeof info !== 'object' || info.status !== 'used' || info.photo?.status === 'ready' || info.photo?.status === 'expired') return;
    const t = setTimeout(load, 20_000);
    return () => clearTimeout(t);
  }, [info, load]);

  const template = typeof info === 'object' ? catalog.templates.find((x) => x.id === info.design?.templateId) : undefined;
  const { images, stickerImgs } = useImagesMaybe(template, catalog);
  const stamp = useMemo<StampInfo>(() => ({ place: catalog.stamp.place, date: new Date() }), [catalog.stamp.place]);

  if (info === 'loading') return <Shell onBack={onHome}><p className="muted center">Loading your pass…</p></Shell>;
  if (info === 'missing' || info === 'error' || info.status === 'expired')
    return (
      <Shell onBack={onHome}>
        <div className="card">
          <h1>{info === 'error' ? 'We could not load your pass' : 'This pass is no longer available'}</h1>
          <p className="muted">{info === 'error' ? 'Please check your internet connection and try again.' : 'Passes last 7 days. You can make a new design any time.'}</p>
          {info === 'error' ? (
            <button className="btn pri" type="button" onClick={load}>
              Try again
            </button>
          ) : (
            <button
              className="btn pri"
              type="button"
              onClick={() => {
                forgetPass(token);
                onHome();
              }}
            >
              Make a new design
            </button>
          )}
        </div>
      </Shell>
    );

  if (info.status === 'used')
    return (
      <Shell onBack={onHome}>
        <div className="card">
          <h1>Your photo strip</h1>
          {info.photo?.status === 'ready' ? (
            <>
              <img className="photo" src={info.photo.viewUrl} alt="Your photo booth print" />
              <a className="btn pri big" href={info.photo.downloadUrl} download={info.photo.fileName} rel="noopener">
                Download photo
              </a>
              <p className="muted small">On a phone you can also press and hold the photo, then choose Save to Photos.</p>
            </>
          ) : info.photo?.status === 'expired' ? (
            <p className="muted">This photo is no longer available online. Photos are deleted after a few days to keep them private.</p>
          ) : (
            <p className="muted">Your session is done. Your photo appears here as soon as the booth uploads it, usually within a few minutes.</p>
          )}
        </div>
      </Shell>
    );

  return (
    <Shell onBack={onHome}>
      <div className="card pass">
        <h1>Your Session Pass</h1>
        <p className="muted">
          At the booth, tap <b>Scan Session Pass</b> and hold this QR code up to the camera.
        </p>
        {qr && <img className="pass__qr" src={qr} alt="Session Pass QR code" />}
        <p className="pass__code">
          Or type this code: <span className="code">{info.code}</span>
        </p>
        <p className="muted small">Works until {info.expiresAt ? fmtDate(info.expiresAt) : ''}. Keep this page or take a screenshot.</p>
      </div>
      {template && images && info.design && (
        <div className="card">
          <h2>Your design: {template.name}</h2>
          <Preview template={template} design={info.design} images={images} stickerImgs={stickerImgs} stamp={stamp} maxHeight={420} />
          <button type="button" className="btn" onClick={() => onEdit(template, info.design!)}>
            Change my design
          </button>
        </div>
      )}
      {info.design && !template && <p className="msg">This design is no longer offered. You can choose another one at the booth.</p>}
    </Shell>
  );
}

function useImagesMaybe(template: CatalogTemplate | undefined, catalog: AppCatalog) {
  const [state, setState] = useState<{ images: Map<string, Drawable> | null; stickerImgs: StickerImages }>({ images: null, stickerImgs: new Map() });
  useEffect(() => {
    if (!template) return;
    let alive = true;
    void Promise.all([
      loadLayoutImages(template.layout, template.assetUrls),
      loadStickerImages(catalog.stickerPacks.flatMap((p) => p.stickers)),
      ensureFonts(template.layout)
    ]).then(([images, stickerImgs]) => alive && setState({ images, stickerImgs }));
    return () => {
      alive = false;
    };
  }, [template, catalog]);
  return state;
}
