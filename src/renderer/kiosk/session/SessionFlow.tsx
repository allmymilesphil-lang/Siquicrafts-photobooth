import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { KioskConfig } from '@shared/schemas/booth';
import type { Customization, KioskProduct, KioskTemplate, StartedSession } from '@shared/schemas/session';
import { formatPeso } from '@shared/util/money';
import { PHOTO_FILTER_LABEL, type PhotoFilter } from '@shared/schemas/template';
import { Icon } from '../../design-system/Icon';
import { api, ApiError } from '../../lib/api';
import {
  applyFilter,
  cameraErrorMessage,
  canvasToJpegBase64,
  canvasToPngBase64,
  captureFrame,
  openCamera,
  stopStream,
  streamInfo
} from '../../camera/camera';
import { canvasSize, drawLayout, ensureFonts, loadLayoutImages, renderToCanvas, type Drawable, type RenderValues } from '../../rendering/renderTemplate';
import { OnScreenKeyboard } from './OnScreenKeyboard';
import { QrCode } from '../../components/QrCode';
import type { KioskDelivery } from '@shared/schemas/delivery';
import { SHARE_MAX_SIDE } from '@shared/schemas/delivery';
import { formatCalendarDate, manilaDate } from '@shared/util/time';
import { MAX_STICKERS, STAMP_ID, STICKERS, stickerDataUrl } from '@shared/stickers';
import type { PlacedSticker } from '@shared/schemas/session';
import { defaultStamp, drawStickers, fitSticker, hitHandle, hitSticker, loadStickerImages, type StampInfo, type StickerImages } from '../../rendering/stickers';

type Step =
  | { kind: 'product' }
  | { kind: 'choose' }
  | { kind: 'loading'; text: string }
  | { kind: 'ready' }
  | { kind: 'shooting' }
  | { kind: 'review' }
  | { kind: 'saving' }
  | { kind: 'done'; shortCode: string; previewUrl: string; printing: boolean; delivery: KioskDelivery | null }
  | { kind: 'problem'; title: string; body: string };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Scales a capture down for the on-screen preview (full-size photos are used for the print). */
function previewCopy(src: HTMLCanvasElement, maxSide = 900): HTMLCanvasElement {
  const k = Math.min(1, maxSide / Math.max(src.width, src.height));
  if (k === 1) return src;
  const c = document.createElement('canvas');
  c.width = Math.round(src.width * k);
  c.height = Math.round(src.height * k);
  c.getContext('2d')!.drawImage(src, 0, 0, c.width, c.height);
  return c;
}

/**
 * The customer photo session: choose a design, take the photos with a countdown, review and personalize,
 * then the final print is drawn by the same renderer as the Template Editor and saved on this booth.
 */
export function SessionFlow({ config, onExit, keepAlive }: { config: KioskConfig; onExit: () => void; keepAlive: () => void }) {
  const [step, setStep] = useState<Step>({ kind: 'choose' });
  const [products, setProducts] = useState<KioskProduct[] | null>(null);
  const [product, setProduct] = useState<KioskProduct | null>(null);
  const [templates, setTemplates] = useState<KioskTemplate[] | null>(null);
  const [session, setSession] = useState<StartedSession | null>(null);
  const [images, setImages] = useState<Map<string, Drawable>>(new Map());
  const [photos, setPhotos] = useState<Map<number, HTMLCanvasElement>>(new Map());
  const [retakesUsed, setRetakesUsed] = useState(0);
  const [count, setCount] = useState<number | null>(null);
  const [between, setBetween] = useState<number | null>(null);
  const [flash, setFlash] = useState(false);
  const [justTaken, setJustTaken] = useState<string | null>(null);
  const [shotLabel, setShotLabel] = useState('');
  const [custom, setCustom] = useState<Customization>({ customerName: '', personalMessage: '', showDate: true, color: null, filter: 'original', stickers: [] });
  const [stickerImgs, setStickerImgs] = useState<StickerImages>(new Map());
  const [selected, setSelected] = useState<number | null>(null);
  const [pack, setPack] = useState<string>('island');
  const sessionDate = useRef(new Date());
  const [typing, setTyping] = useState<'customerName' | 'personalMessage' | null>(null);

  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const alive = useRef(true);
  const cfg = useRef(config);
  cfg.current = config;
  const autoStarted = useRef(false);
  const productRef = useRef<KioskProduct | null>(null);
  const live = useRef<{ sessionId: string | null; done: boolean }>({ sessionId: null, done: false });
  const theme = { ['--k-primary' as string]: config.primaryColor, ['--k-accent' as string]: config.accentColor } as CSSProperties;

  // Leaving mid-session (back button, inactivity, staff exit) abandons it, which deletes its photos.
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      stopStream(stream.current);
      stream.current = null;
      const l = live.current;
      if (l.sessionId && !l.done) void api('kiosk:abandonSession', { sessionId: l.sessionId }).catch(() => {});
    };
  }, []);

  const problem = useCallback((title: string, body: string) => {
    stopStream(stream.current);
    stream.current = null;
    const l = live.current;
    if (l.sessionId && !l.done) void api('kiosk:abandonSession', { sessionId: l.sessionId }).catch(() => {});
    live.current = { sessionId: null, done: false };
    setStep({ kind: 'problem', title, body });
  }, []);

  /* ---------- Start: pick a design, open the camera ---------- */
  const begin = useCallback(
    async (t: KioskTemplate) => {
      setStep({ kind: 'loading', text: 'Getting the camera ready…' });
      let started: StartedSession;
      try {
        started = await api('kiosk:startSession', { templateId: t.id, productId: productRef.current?.id ?? null });
      } catch (e) {
        problem('This design is not available', e instanceof ApiError ? e.message : 'Please choose another design or ask our staff.');
        return;
      }
      live.current = { sessionId: started.sessionId, done: false };
      try {
        const s = await openCamera(cfg.current.camera);
        if (!alive.current) return stopStream(s);
        stream.current = s;
        const i = streamInfo(s);
        void api('kiosk:reportCamera', { ok: true, label: i.label, width: i.width, height: i.height, error: '' }).catch(() => {});
      } catch (e) {
        const msg = cameraErrorMessage(e);
        void api('kiosk:reportCamera', { ok: false, label: '', width: 0, height: 0, error: msg }).catch(() => {});
        problem('The camera is not available', 'Please ask our staff for help.');
        return;
      }
      const [imgs, stickerSet] = await Promise.all([
        loadLayoutImages(started.template.layout, started.template.assetUrls),
        loadStickerImages(cfg.current.stickerPacks.flatMap((pk) => pk.stickers)),
        ensureFonts(started.template.layout)
      ]);
      if (!alive.current) return;
      const p = started.template.permissions;
      setImages(imgs);
      setStickerImgs(stickerSet);
      setSelected(null);
      sessionDate.current = new Date();
      setSession(started);
      setPhotos(new Map());
      setRetakesUsed(0);
      setCustom({
        customerName: '',
        personalMessage: '',
        showDate: p.date !== 'hidden',
        color: p.colors === 'presets' ? (p.colorPresets[0] ?? null) : null,
        filter: p.defaultFilter,
        stickers: cfg.current.passportStamp ? [defaultStamp(started.template.layout)] : []
      });
      setStep({ kind: 'ready' });
    },
    [problem]
  );

  /** Loads the designs for the chosen product (or all designs when the booth sells no products). */
  const chooseProduct = useCallback(
    (prod: KioskProduct | null, autoStart: boolean) => {
      productRef.current = prod;
      setProduct(prod);
      setTemplates(null);
      setStep({ kind: 'choose' });
      void api('kiosk:templates', { productId: prod?.id ?? null })
        .then((list) => {
          if (!alive.current) return;
          setTemplates(list);
          if (autoStart && list.length === 1 && !autoStarted.current) {
            autoStarted.current = true;
            void begin(list[0]!);
          }
        })
        .catch(() => problem('The booth is taking a short break', 'Please ask our staff for help.'));
    },
    [begin, problem]
  );

  useEffect(() => {
    void api('kiosk:products')
      .then((list) => {
        if (!alive.current) return;
        setProducts(list);
        if (list.length === 0) chooseProduct(null, true);
        else if (list.length === 1) chooseProduct(list[0]!, true);
        else setStep({ kind: 'product' });
      })
      .catch(() => problem('The booth is taking a short break', 'Please ask our staff for help.'));
  }, [chooseProduct, problem]);

  const backFromDesigns = () => {
    if ((products?.length ?? 0) > 1) setStep({ kind: 'product' });
    else onExit();
  };

  // Attach the camera to the video element whenever it is on screen.
  useLayoutEffect(() => {
    if (video.current && stream.current && video.current.srcObject !== stream.current) {
      video.current.srcObject = stream.current;
      void video.current.play().catch(() => {});
    }
  });

  /* ---------- Capture ---------- */
  const waitForVideo = async () => {
    for (let i = 0; i < 50 && video.current && (video.current.readyState < 2 || !video.current.videoWidth); i++) await sleep(100);
  };

  const shoot = async (indices: number[], isRetake: boolean) => {
    if (!session) return;
    setStep({ kind: 'shooting' });
    const order = session.template.captureOrder;
    await waitForVideo();
    for (let k = 0; k < indices.length; k++) {
      const idx = indices[k]!;
      setShotLabel(isRetake ? 'Retake' : `Photo ${order.indexOf(idx) + 1} of ${order.length}`);
      for (let n = session.config.countdownSeconds; n > 0; n--) {
        setCount(n);
        keepAlive();
        await sleep(1000);
        if (!alive.current) return;
      }
      setCount(null);
      if (!video.current) return;
      const frame = captureFrame(video.current);
      setFlash(true);
      setTimeout(() => setFlash(false), 220);
      try {
        const r = await api('kiosk:savePhoto', { sessionId: session.sessionId, captureIndex: idx, data: await canvasToJpegBase64(frame) });
        setRetakesUsed(r.retakesUsed);
      } catch (e) {
        problem('Your photo could not be saved', e instanceof ApiError ? e.message : 'Please ask our staff for help.');
        return;
      }
      setPhotos((m) => new Map(m).set(idx, frame));
      setJustTaken(previewCopy(frame, 600).toDataURL('image/jpeg', 0.8));
      await sleep(1100);
      setJustTaken(null);
      if (!alive.current) return;
      if (k < indices.length - 1 && session.config.captureIntervalSeconds > 0) {
        for (let n = session.config.captureIntervalSeconds; n > 0; n--) {
          setBetween(n);
          keepAlive();
          await sleep(1000);
          if (!alive.current) return;
        }
        setBetween(null);
      }
    }
    setStep({ kind: 'review' });
  };

  /* ---------- Finish ---------- */
  const values = useMemo<RenderValues>(() => {
    if (!session) return {};
    const p = session.template.permissions;
    return {
      customerName: p.customerName === 'editable' ? custom.customerName.trim() : '',
      personalMessage: p.personalMessage === 'editable' ? custom.personalMessage.trim() : '',
      showDate: custom.showDate,
      date: sessionDate.current,
      eventName: session.eventName ?? undefined,
      customerColor: custom.color
    };
  }, [session, custom]);
  const stamp = useMemo<StampInfo>(() => ({ place: config.stampPlace, date: sessionDate.current }), [config.stampPlace, session]);

  /* ---------- Stickers ---------- */
  const setStickers = (fn: (list: PlacedSticker[]) => PlacedSticker[]) => setCustom((c) => ({ ...c, stickers: fn(c.stickers) }));
  const stickerCount = custom.stickers.filter((s) => s.id !== STAMP_ID).length;
  const hasStamp = custom.stickers.some((s) => s.id === STAMP_ID);
  const addSticker = (id: string) => {
    if (!session || stickerCount >= MAX_STICKERS) return;
    const l = session.template.layout;
    const size = Math.round(Math.min(l.widthPx, l.heightPx) * 0.3);
    // Each new sticker lands a little lower than the last so they don't stack exactly.
    const n = stickerCount % 6;
    const st: PlacedSticker = { id, x: Math.round(l.widthPx / 2), y: Math.round(l.heightPx * (0.2 + n * 0.12)), size, rotation: 0 };
    setCustom((c) => {
      setSelected(c.stickers.length);
      return { ...c, stickers: [...c.stickers, st] };
    });
  };
  const addStamp = () => {
    if (!session || hasStamp) return;
    setCustom((c) => {
      setSelected(c.stickers.length);
      return { ...c, stickers: [...c.stickers, defaultStamp(session.template.layout)] };
    });
  };
  const changeSelected = (fn: (s: PlacedSticker) => PlacedSticker | null) => {
    if (selected === null) return;
    setStickers((list) => {
      const cur = list[selected];
      if (!cur) return list;
      const next = fn(cur);
      if (!next) return list.filter((_, i) => i !== selected);
      return list.map((s, i) => (i === selected ? next : s));
    });
    keepAlive();
  };
  const resize = (k: number) => session && changeSelected((s) => fitSticker({ ...s, size: s.size * k }, session.template.layout));

  const finish = async () => {
    if (!session) return;
    setStep({ kind: 'saving' });
    keepAlive();
    stopStream(stream.current);
    stream.current = null;
    try {
      await sleep(30); // let the "creating your print" screen paint
      const full = new Map<number, Drawable>();
      for (const [i, c] of photos) full.set(i, applyFilter(c, custom.filter));
      const canvas = renderToCanvas(session.template.layout, { scale: 1, includeBleed: true, images, photos: full, values });
      drawStickers(canvas.getContext('2d')!, session.template.layout, custom.stickers, { scale: 1, includeBleed: true, images: stickerImgs, stamp });
      // A smaller JPEG copy for QR download; the full PNG stays on the booth for printing.
      const shareJpeg = previewCopy(canvas, SHARE_MAX_SIDE).toDataURL('image/jpeg', 0.85).split(',')[1] ?? null;
      const r = await api('kiosk:completeSession', { sessionId: session.sessionId, customization: custom, finalPng: await canvasToPngBase64(canvas), shareJpeg });
      live.current.done = true;
      setStep({ kind: 'done', printing: r.printing, delivery: r.delivery, shortCode: r.shortCode, previewUrl: previewCopy(canvas, 1400).toDataURL('image/jpeg', 0.9) });
    } catch (e) {
      problem('Your print could not be saved', e instanceof ApiError ? e.message : 'Please ask our staff for help.');
    }
  };

  // Thank-you screen returns to the welcome screen by itself.
  useEffect(() => {
    if (step.kind !== 'done') return;
    const t = setTimeout(onExit, config.thankYouSeconds * 1000);
    return () => clearTimeout(t);
  }, [step.kind, config.thankYouSeconds, onExit]);

  /* ---------- Screens ---------- */
  const mirror = session?.config.mirrorPreview ?? true;
  const cameraView = (
    <div className="cam">
      <video ref={video} muted playsInline className={mirror ? 'is-mirrored' : ''} aria-label="Camera" />
      {count !== null && (
        <div className="cam__count" key={count} aria-live="assertive">
          {count}
        </div>
      )}
      {between !== null && <div className="cam__between">Next photo in {between}</div>}
      {justTaken && <img className="cam__taken" src={justTaken} alt="Photo just taken" />}
      {flash && <div className="cam__flash" />}
    </div>
  );

  if (step.kind === 'product') {
    return (
      <div className="ks" style={theme}>
        <header className="ks__head">
          <button type="button" className="ks__back" onClick={onExit} aria-label="Back">
            <Icon name="back" size={34} />
          </button>
          <h1 className="ks__title">What would you like?</h1>
        </header>
        <div className="pchoices">
          {(products ?? []).map((pr) => (
            <button key={pr.id} type="button" className="pchoice" onClick={() => chooseProduct(pr, true)}>
              <span className="pchoice__name">{pr.name}</span>
              {pr.description && <span className="pchoice__desc">{pr.description}</span>}
              <span className="pchoice__meta">
                {pr.formatName} · {pr.copies} cop{pr.copies === 1 ? 'y' : 'ies'}
              </span>
              <span className="pchoice__price">{formatPeso(pr.priceCentavos)}</span>
            </button>
          ))}
        </div>
      </div>
    );
  }

  if (step.kind === 'choose') {
    return (
      <div className="ks" style={theme}>
        <header className="ks__head">
          <button type="button" className="ks__back" onClick={backFromDesigns} aria-label="Back">
            <Icon name="back" size={34} />
          </button>
          <h1 className="ks__title">Choose your design</h1>
          {product && (
            <span className="pill">
              {product.name} · {formatPeso(product.priceCentavos)}
            </span>
          )}
        </header>
        {templates === null ? (
          <div className="ks__center">
            <div className="kspinner" />
          </div>
        ) : templates.length === 0 ? (
          <div className="ks__center">
            <h2 className="ks__h2">No designs are ready yet</h2>
            <p className="ks__body">Please ask our staff for help.</p>
            <button type="button" className="kbtn kbtn--primary" onClick={backFromDesigns}>
              <Icon name="back" size={30} /> Go back
            </button>
          </div>
        ) : (
          <div className="tchoices">
            {templates.map((t) => (
              <button key={t.id} type="button" className="tchoice" onClick={() => void begin(t)}>
                <span className="tchoice__img">{t.previewUrl ? <img src={t.previewUrl} alt="" /> : <Icon name="image" size={48} />}</span>
                <span className="tchoice__name">{t.name}</span>
                <span className="tchoice__meta">
                  {t.photoSlots} photo{t.photoSlots === 1 ? '' : 's'} · {t.formatName}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  if (step.kind === 'loading' || step.kind === 'saving') {
    return (
      <div className="ks" style={theme}>
        <div className="ks__center">
          <div className="kspinner" />
          <h2 className="ks__h2">{step.kind === 'saving' ? 'Creating your print…' : step.text}</h2>
        </div>
      </div>
    );
  }

  if (step.kind === 'problem') {
    return (
      <div className="ks" style={theme}>
        <div className="ks__center">
          <div className="kscreen__icon">
            <Icon name="alert" size={64} />
          </div>
          <h2 className="ks__h2">{step.title}</h2>
          <p className="ks__body">{step.body}</p>
          <button type="button" className="kbtn kbtn--primary" onClick={onExit}>
            <Icon name="back" size={30} /> Back to start
          </button>
        </div>
      </div>
    );
  }

  if (!session) return null;
  const order = session.template.captureOrder;

  if (step.kind === 'ready' || step.kind === 'shooting') {
    return (
      <div className="ks ks--camera" style={theme}>
        {cameraView}
        <div className="ks__overlay-top">
          {step.kind === 'ready' ? <span className="pill">{order.length} photos · get ready!</span> : <span className="pill">{shotLabel}</span>}
        </div>
        <div className="ks__thumbs" aria-label="Photos taken">
          {order.map((i) => (
            <span key={i} className={`ks__thumb${photos.has(i) ? ' is-done' : ''}`}>
              {photos.has(i) ? <Icon name="check" size={22} /> : order.indexOf(i) + 1}
            </span>
          ))}
        </div>
        {step.kind === 'ready' && (
          <div className="ks__overlay-bottom">
            <button
              type="button"
              className="ks__back ks__back--light"
              aria-label="Back"
              onClick={cancelReady}
            >
              <Icon name="back" size={34} />
            </button>
            <button type="button" className="kbtn kbtn--primary kbtn--huge" onClick={() => void shoot(order, false)}>
              <Icon name="camera" size={36} /> Start
            </button>
          </div>
        )}
      </div>
    );
  }

  function cancelReady() {
    // Back from the "ready" screen: cancel this session (no photos yet) and choose again or leave.
    const l = live.current;
    if (l.sessionId) void api('kiosk:abandonSession', { sessionId: l.sessionId }).catch(() => {});
    live.current = { sessionId: null, done: false };
    stopStream(stream.current);
    stream.current = null;
    setSession(null);
    if ((templates?.length ?? 0) > 1) setStep({ kind: 'choose' });
    else backFromDesigns();
  }

  if (step.kind === 'done') {
    return (
      <div className="ks" style={theme}>
        <div className="done">
          <img className="done__img" src={step.previewUrl} alt="Your print" />
          <div className="done__text">
            <h1 className="ks__title">All done!</h1>
            <p className="ks__body">
              {step.printing
                ? 'Your print is on its way. Please wait by the printer, and see our staff if it does not come out.'
                : 'Your photos are saved on this booth. Please see our staff for your printed copy.'}
            </p>
            <div className="done__row">
              {step.delivery && (
                <div className="done__qr">
                  <QrCode value={step.delivery.url} size="22vh" label="QR code to download your photo" />
                  <div>
                    <strong>Scan to download</strong>
                    <span>Works until {formatCalendarDate(manilaDate(step.delivery.expiresAt))}</span>
                  </div>
                </div>
              )}
              <div className="done__code">
                <span>Your session code</span>
                <strong>{step.shortCode}</strong>
              </div>
            </div>
            <button type="button" className="kbtn kbtn--primary" onClick={onExit}>
              <Icon name="check" size={30} /> Finish
            </button>
          </div>
        </div>
      </div>
    );
  }

  /* ---------- Review and personalize ---------- */
  const p = session.template.permissions;
  const retakesLeft = session.config.retakesAllowed ? Math.max(0, session.config.maxRetakes - retakesUsed) : 0;
  return (
    <div className="ks ks--review" style={theme}>
      <div className="review">
        <div className="review__preview">
          <LivePreview
            session={session}
            images={images}
            photos={photos}
            filter={custom.filter}
            values={values}
            stickers={custom.stickers}
            stickerImages={stickerImgs}
            stamp={stamp}
            selected={selected}
            onSelect={setSelected}
            onChange={(i, patch) => {
              keepAlive();
              setStickers((list) => list.map((s, k) => (k === i ? fitSticker({ ...s, ...patch }, session.template.layout) : s)));
            }}
          />
        </div>
        <div className="review__side">
          <h1 className="ks__title">Make it yours</h1>

          <section>
            <h2 className="review__label">Your photos {retakesLeft > 0 && <span>· {retakesLeft} retake{retakesLeft === 1 ? '' : 's'} left</span>}</h2>
            <div className="review__photos">
              {order.map((i) => (
                <div key={i} className="review__photo">
                  <PhotoThumb canvas={photos.get(i)} filter={custom.filter} />
                  {retakesLeft > 0 && (
                    <button type="button" className="chip" onClick={() => void shoot([i], true)}>
                      <Icon name="restore" size={20} /> Retake
                    </button>
                  )}
                </div>
              ))}
            </div>
          </section>

          {p.filters.length > 1 && (
            <section>
              <h2 className="review__label">Look</h2>
              <div className="chips" role="group" aria-label="Look">
                {p.filters.map((f) => (
                  <button key={f} type="button" className="chip" aria-pressed={custom.filter === f} onClick={() => setCustom({ ...custom, filter: f })}>
                    {PHOTO_FILTER_LABEL[f]}
                  </button>
                ))}
              </div>
            </section>
          )}

          {(config.stickersEnabled || config.passportStamp) && (
            <section>
              <h2 className="review__label">
                Stickers <span>· tap to add, drag to move, pinch or use the pink corner to resize and turn</span>
              </h2>
              {config.stickersEnabled && config.stickerPacks.length > 0 && (
                <div className="chips sticker-packs" role="group" aria-label="Sticker packs">
                  <button type="button" className="chip" aria-pressed={pack === 'island'} onClick={() => setPack('island')}>
                    Island
                  </button>
                  {config.stickerPacks.map((pk) => (
                    <button key={pk.id} type="button" className="chip" aria-pressed={pack === pk.id} onClick={() => setPack(pk.id)}>
                      {pk.name}
                    </button>
                  ))}
                </div>
              )}
              {config.stickersEnabled && (
                <div className="stickers" role="group" aria-label="Stickers">
                  {(pack === 'island' || !config.stickerPacks.some((pk) => pk.id === pack)
                    ? STICKERS.map((st) => ({ key: st.id, name: st.name, url: stickerDataUrl(st) }))
                    : config.stickerPacks.find((pk) => pk.id === pack)!.stickers
                  ).map((st) => (
                    <button
                      key={st.key}
                      type="button"
                      className="sticker-btn"
                      aria-label={`Add ${st.name} sticker`}
                      title={st.name}
                      disabled={stickerCount >= MAX_STICKERS || !stickerImgs.has(st.key)}
                      onClick={() => addSticker(st.key)}
                    >
                      <img src={st.url} alt="" />
                    </button>
                  ))}
                  {config.passportStamp && !hasStamp && (
                    <button type="button" className="sticker-btn sticker-btn--stamp" aria-label="Add passport stamp" title="Passport stamp" onClick={addStamp}>
                      <Icon name="check" size={20} /> Stamp
                    </button>
                  )}
                </div>
              )}
              {!config.stickersEnabled && config.passportStamp && !hasStamp && (
                <button type="button" className="chip" onClick={addStamp}>
                  Add passport stamp
                </button>
              )}
              {selected !== null && custom.stickers[selected] && (
                <div className="chips sticker-tools" role="group" aria-label="Selected sticker">
                  <button type="button" className="chip" onClick={() => resize(1.2)}>
                    Bigger
                  </button>
                  <button type="button" className="chip" onClick={() => resize(1 / 1.2)}>
                    Smaller
                  </button>
                  <button type="button" className="chip" onClick={() => changeSelected((s) => ({ ...s, rotation: ((s.rotation + 15 + 180) % 360) - 180 }))}>
                    Turn
                  </button>
                  <button
                    type="button"
                    className="chip"
                    onClick={() => {
                      changeSelected(() => null);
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
              {stickerCount >= MAX_STICKERS && <p className="review__note">That's the most stickers for one print.</p>}
            </section>
          )}

          {p.colors === 'presets' && p.colorPresets.length > 1 && (
            <section>
              <h2 className="review__label">Color</h2>
              <div className="chips" role="group" aria-label="Color">
                {p.colorPresets.map((c) => (
                  <button
                    key={c}
                    type="button"
                    className="swatch"
                    style={{ background: c }}
                    aria-label={`Color ${c}`}
                    aria-pressed={custom.color === c}
                    onClick={() => setCustom({ ...custom, color: c })}
                  />
                ))}
              </div>
            </section>
          )}

          {(p.customerName === 'editable' || p.personalMessage === 'editable') && (
            <section className="review__texts">
              {p.customerName === 'editable' && (
                <button type="button" className="tfield" onClick={() => setTyping('customerName')}>
                  <span className="tfield__label">Your name</span>
                  <span className="tfield__value">{custom.customerName || 'Tap to add (optional)'}</span>
                </button>
              )}
              {p.personalMessage === 'editable' && (
                <button type="button" className="tfield" onClick={() => setTyping('personalMessage')}>
                  <span className="tfield__label">Message</span>
                  <span className="tfield__value">{custom.personalMessage || 'Tap to add (optional)'}</span>
                </button>
              )}
            </section>
          )}

          {p.date === 'optional' && (
            <label className="kcheck">
              <input type="checkbox" checked={custom.showDate} onChange={(e) => setCustom({ ...custom, showDate: e.target.checked })} />
              <span>Show today's date</span>
            </label>
          )}

          <div className="review__actions">
            <button
              type="button"
              className="kbtn kbtn--primary"
              onClick={() => {
                setSelected(null);
                void finish();
              }}
            >
              <Icon name="check" size={30} /> Finish
            </button>
          </div>
        </div>
      </div>
      {typing && (
        <OnScreenKeyboard
          label={typing === 'customerName' ? 'Your name' : 'Your message'}
          value={custom[typing]}
          maxLength={typing === 'customerName' ? 40 : p.personalMessageMaxLength}
          onChange={(v) => setCustom((c) => ({ ...c, [typing]: v }))}
          onDone={() => setTyping(null)}
        />
      )}
    </div>
  );
}

function PhotoThumb({ canvas, filter }: { canvas?: HTMLCanvasElement; filter: PhotoFilter }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c || !canvas) return;
    const small = previewCopy(canvas, 320);
    c.width = small.width;
    c.height = small.height;
    const ctx = c.getContext('2d')!;
    ctx.filter = 'none';
    ctx.drawImage(applyFilter(small, filter), 0, 0);
  }, [canvas, filter]);
  return <canvas ref={ref} className="review__photo-img" />;
}

/** The customer's print, drawn live with the shared renderer while they choose looks and text. */
function LivePreview({
  session,
  images,
  photos,
  filter,
  values,
  stickers,
  stickerImages,
  stamp,
  selected,
  onSelect,
  onChange
}: {
  session: StartedSession;
  images: Map<string, Drawable>;
  photos: Map<number, HTMLCanvasElement>;
  filter: PhotoFilter;
  values: RenderValues;
  stickers: PlacedSticker[];
  stickerImages: StickerImages;
  stamp: StampInfo;
  selected: number | null;
  onSelect: (i: number | null) => void;
  onChange: (i: number, patch: Partial<Pick<PlacedSticker, 'x' | 'y' | 'size' | 'rotation'>>) => void;
}) {
  const fitRef = useRef(1);
  const box = useRef<HTMLDivElement>(null);
  const ref = useRef<HTMLCanvasElement>(null);
  const small = useMemo(() => {
    const m = new Map<number, Drawable>();
    for (const [i, c] of photos) m.set(i, applyFilter(previewCopy(c), filter));
    return m;
  }, [photos, filter]);
  const [boxSize, setBoxSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBoxSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    const c = ref.current;
    const layout = session.template.layout;
    if (!c || !boxSize.w) return;
    const dpr = window.devicePixelRatio || 1;
    const full = canvasSize(layout, { scale: 1, includeBleed: false });
    const fit = Math.min(boxSize.w / full.width, boxSize.h / full.height);
    const size = canvasSize(layout, { scale: fit * dpr, includeBleed: false });
    c.width = size.width;
    c.height = size.height;
    c.style.width = `${size.width / dpr}px`;
    c.style.height = `${size.height / dpr}px`;
    fitRef.current = fit;
    const ctx = c.getContext('2d')!;
    drawLayout(ctx, layout, { scale: fit * dpr, includeBleed: false, images, photos: small, values });
    drawStickers(ctx, layout, stickers, { scale: fit * dpr, includeBleed: false, images: stickerImages, stamp, selected });
  }, [session, images, small, values, boxSize, stickers, stickerImages, stamp, selected]);

  /*
   * Sticker gestures (template pixels):
   * - one finger or mouse on a sticker: move it
   * - the round handle on the selected sticker's corner: drag to resize and turn
   * - two fingers anywhere on the preview: pinch to resize, twist to turn, and move together
   * - mouse wheel over the selected sticker: resize
   */
  const pts = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<
    | { kind: 'move'; i: number; dx: number; dy: number }
    | { kind: 'handle'; i: number; start: PlacedSticker; d0: number; a0: number }
    | { kind: 'pinch'; i: number; start: PlacedSticker; d0: number; a0: number; m0: { x: number; y: number } }
    | null
  >(null);
  const live = useRef(stickers);
  live.current = stickers;
  const sel = useRef(selected);
  sel.current = selected;

  const toTemplate = (e: { clientX: number; clientY: number }) => {
    const r = ref.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / fitRef.current, y: (e.clientY - r.top) / fitRef.current };
  };
  const startPinch = () => {
    const i = sel.current;
    const s = i === null ? undefined : live.current[i];
    if (i === null || !s || pts.current.size < 2) return;
    const [a, b] = [...pts.current.values()] as [{ x: number; y: number }, { x: number; y: number }];
    gesture.current = { kind: 'pinch', i, start: s, d0: Math.max(1, Math.hypot(b.x - a.x, b.y - a.y)), a0: Math.atan2(b.y - a.y, b.x - a.x), m0: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
  };
  const onDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!ref.current) return;
    const p = toTemplate(e);
    pts.current.set(e.pointerId, p);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Not every pointer can be captured (e.g. one that already ended); the gesture still works.
    }
    if (pts.current.size >= 2) {
      startPinch();
      return;
    }
    const cur = sel.current === null ? undefined : live.current[sel.current];
    if (cur && sel.current !== null && hitHandle(cur, p.x, p.y, fitRef.current)) {
      gesture.current = { kind: 'handle', i: sel.current, start: cur, d0: Math.max(1, Math.hypot(p.x - cur.x, p.y - cur.y)), a0: Math.atan2(p.y - cur.y, p.x - cur.x) };
      return;
    }
    const i = hitSticker(live.current, p.x, p.y);
    if (i < 0) {
      gesture.current = null;
      // A tap on empty space keeps the selection so a second finger can still pinch it; tap again to let go.
      if (e.pointerType === 'mouse') onSelect(null);
      return;
    }
    const s = live.current[i]!;
    gesture.current = { kind: 'move', i, dx: p.x - s.x, dy: p.y - s.y };
    sel.current = i;
    onSelect(i);
  };
  const onMoveEvt = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pts.current.has(e.pointerId) || !ref.current) return;
    const p = toTemplate(e);
    pts.current.set(e.pointerId, p);
    const g = gesture.current;
    if (!g) return;
    const l = session.template.layout;
    const cx = (v: number) => Math.max(0, Math.min(l.widthPx, v));
    const cy = (v: number) => Math.max(0, Math.min(l.heightPx, v));
    if (g.kind === 'move') {
      onChange(g.i, { x: cx(p.x - g.dx), y: cy(p.y - g.dy) });
    } else if (g.kind === 'handle') {
      const d = Math.hypot(p.x - g.start.x, p.y - g.start.y);
      const a = Math.atan2(p.y - g.start.y, p.x - g.start.x);
      onChange(g.i, { size: g.start.size * (d / g.d0), rotation: g.start.rotation + ((a - g.a0) * 180) / Math.PI });
    } else if (pts.current.size >= 2) {
      const [a, b] = [...pts.current.values()] as [{ x: number; y: number }, { x: number; y: number }];
      const d = Math.hypot(b.x - a.x, b.y - a.y);
      const ang = Math.atan2(b.y - a.y, b.x - a.x);
      const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      onChange(g.i, {
        size: g.start.size * (d / g.d0),
        rotation: g.start.rotation + ((ang - g.a0) * 180) / Math.PI,
        x: cx(g.start.x + m.x - g.m0.x),
        y: cy(g.start.y + m.y - g.m0.y)
      });
    }
  };
  const onUp = (e: React.PointerEvent<HTMLDivElement>) => {
    pts.current.delete(e.pointerId);
    if (pts.current.size >= 2) startPinch();
    else if (pts.current.size === 1 && gesture.current?.kind === 'pinch') {
      // One finger lifted after a pinch: keep moving with the other one.
      const [p] = [...pts.current.values()] as [{ x: number; y: number }];
      const s = live.current[gesture.current.i];
      gesture.current = s ? { kind: 'move', i: gesture.current.i, dx: p.x - s.x, dy: p.y - s.y } : null;
    } else if (pts.current.size === 0) gesture.current = null;
  };
  const onWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const i = sel.current;
    const s = i === null ? undefined : live.current[i];
    if (i === null || !s || !ref.current) return;
    onChange(i, { size: s.size * Math.pow(1.0015, -e.deltaY) });
  };
  return (
    <div
      ref={box}
      className="livepreview"
      style={{ touchAction: 'none' }}
      onPointerDown={onDown}
      onPointerMove={onMoveEvt}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onWheel={onWheel}
    >
      <canvas
        ref={ref}
        aria-label="Preview of your print"
        data-selected-sticker={selected !== null && stickers[selected] ? JSON.stringify({ ...stickers[selected], fit: fitRef.current }) : undefined}
      />
    </div>
  );
}
