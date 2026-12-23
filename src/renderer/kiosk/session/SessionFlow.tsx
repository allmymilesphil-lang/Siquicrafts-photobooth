import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { KioskConfig } from '@shared/schemas/booth';
import type { Customization, KioskProduct, KioskTemplate, ResumedSession, StartedSession } from '@shared/schemas/session';
import { formatPeso } from '@shared/util/money';
import { PHOTO_FILTER_LABEL, type PhotoFilter } from '@shared/schemas/template';
import { Icon } from '../../design-system/Icon';
import { api, ApiError } from '../../lib/api';
import { useCameraWatch } from './useCameraWatch';
import {
  applyFilter,
  cameraErrorMessage,
  canvasToJpegBase64,
  canvasToPngBase64,
  captureFrame,
  openCamera,
  reopenCamera,
  stopStream,
  streamInfo
} from '../../camera/camera';
import { canvasSize, drawLayout, ensureFonts, loadLayoutImages, renderToCanvas, type Drawable, type RenderValues } from '../../rendering/renderTemplate';
import { OnScreenKeyboard } from './OnScreenKeyboard';
import { QrCode } from '../../components/QrCode';
import type { KioskDelivery } from '@shared/schemas/delivery';
import type { KioskPass } from '@shared/schemas/customerApp';
import { applyOwnDesign } from '@shared/render/ownDesign';
import { SHARE_MAX_SIDE } from '@shared/schemas/delivery';
import { boomerang, encodeGif } from '../../rendering/gif';
import { formatCalendarDate, manilaDate } from '@shared/util/time';
import { MAX_STICKERS, STAMP_ID, STICKERS, stickerDataUrl } from '@shared/stickers';
import type { PlacedSticker } from '@shared/schemas/session';
import { useStickerGestures } from '../../rendering/useStickerGestures';
import { defaultStamp, drawStickers, fitSticker, hitSticker, loadStickerImages, type StampInfo, type StickerImages } from '../../rendering/stickers';
import type { PhotoLayer, TemplateLayout } from '@shared/schemas/template';

type Step =
  | { kind: 'product' }
  | { kind: 'choose' }
  | { kind: 'loading'; text: string }
  | { kind: 'ready' }
  | { kind: 'shooting' }
  | { kind: 'review' }
  | { kind: 'saving' }
  | { kind: 'done'; shortCode: string; previewUrl: string; printing: boolean; delivery: KioskDelivery | null; clip: boolean }
  | { kind: 'problem'; title: string; body: string; retry: boolean };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/* Moving clip: 16 small frames about 8 per second (2 seconds), played forward and back as a looping GIF. */
const CLIP_FRAMES = 16;
const CLIP_GAP_MS = 110;
const CLIP_WIDTH = 400;

function bytesToBase64(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Turns the recorded frames into the boomerang GIF, with the same look (filter) the guest chose for the print. */
function makeClip(frames: HTMLCanvasElement[], filter: PhotoFilter, label: string): string {
  const rgba = frames.map((f) => {
    const c = applyFilter(f, filter);
    const ctx = c.getContext('2d')!;
    if (label) {
      const fs = Math.round(c.height * 0.075);
      ctx.font = `700 ${fs}px "Plus Jakarta Sans Variable", sans-serif`;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'bottom';
      ctx.shadowColor = 'rgba(0,0,0,.55)';
      ctx.shadowBlur = fs * 0.4;
      ctx.fillStyle = '#fff';
      ctx.fillText(label, c.width - fs * 0.6, c.height - fs * 0.5);
    }
    return ctx.getImageData(0, 0, c.width, c.height);
  });
  return bytesToBase64(encodeGif(boomerang(rgba), 90));
}

/** Applies a Session Pass design, keeping only what this design and this booth allow (the booth checks again on save). */
function fromPass(pass: KioskPass, fresh: Customization, p: StartedSession['template']['permissions'], config: KioskConfig): Customization {
  const d = pass.design;
  const customKeys = new Set(config.stickerPacks.flatMap((pk) => pk.stickers.map((s) => s.key)));
  const builtIn = new Set(STICKERS.map((s) => s.id));
  let stamped = false;
  const stickers = d.stickers.filter((s) => {
    if (s.id === STAMP_ID) {
      if (!config.passportStamp || stamped) return false;
      return (stamped = true);
    }
    if (!config.stickersEnabled) return false;
    return builtIn.has(s.id) || customKeys.has(s.id);
  });
  const nonStamp = stickers.filter((s) => s.id !== STAMP_ID).slice(0, MAX_STICKERS);
  return {
    customerName: p.customerName === 'editable' ? d.customerName.slice(0, 40) : '',
    personalMessage: p.personalMessage === 'editable' ? d.personalMessage.slice(0, p.personalMessageMaxLength) : '',
    showDate: p.date === 'optional' ? d.showDate : fresh.showDate,
    color: p.colors === 'presets' && d.color && p.colorPresets.some((c) => c.toLowerCase() === d.color!.toLowerCase()) ? d.color : fresh.color,
    filter: p.filters.includes(d.filter) ? d.filter : fresh.filter,
    stickers: [...stickers.filter((s) => s.id === STAMP_ID), ...nonStamp],
    own: d.own ?? null,
    arrangement: null
  };
}

/** Photos the camera takes: the booth's setting, but never fewer than the design's photo spots. */
function shotCount(s: StartedSession): number {
  return Math.min(8, Math.max(s.template.captureOrder.length, s.config.shotsToTake ?? s.template.captureOrder.length));
}

/** Photo spot (capture index of the design) → photo number, from the guest's arrangement. */
function slotPhotos(s: StartedSession, arrangement: number[]): Map<number, number> {
  const m = new Map<number, number>();
  s.template.captureOrder.forEach((spot, j) => m.set(spot, arrangement[j] ?? j + 1));
  return m;
}

/** The photo spot (capture index) under a point in template pixels, or null. Topmost layer wins. */
function spotAt(layout: TemplateLayout, x: number, y: number): number | null {
  const photos = layout.layers.filter((l): l is PhotoLayer => l.type === 'photo' && l.visible !== false);
  for (let i = photos.length - 1; i >= 0; i--) {
    const l = photos[i]!;
    if (x >= l.x && x <= l.x + l.w && y >= l.y && y <= l.y + l.h) return l.captureIndex;
  }
  return null;
}

/** Reads a saved photo back into a canvas, at full size. Not cached: guest photos must not stay in memory. */
function photoFromUrl(url: string): Promise<HTMLCanvasElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      c.getContext('2d')!.drawImage(img, 0, 0);
      resolve(c);
    };
    img.onerror = () => reject(new Error('Could not read the saved photo'));
    img.src = url;
  });
}

/** A guest's own design from the app: same photo slots, their background, frames and text. Name, message, date and
 *  color belong to the original artwork, so they are not offered. */
function withOwnDesign(s: StartedSession, own: Customization['own']): StartedSession {
  if (!own) return s;
  return {
    ...s,
    template: {
      ...s.template,
      layout: applyOwnDesign(s.template.layout, own),
      permissions: { ...s.template.permissions, customerName: 'hidden', personalMessage: 'hidden', date: 'hidden', colors: 'locked' }
    }
  };
}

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
export function SessionFlow({
  config,
  onExit,
  keepAlive,
  pass = null,
  resumeId = null
}: {
  config: KioskConfig;
  onExit: () => void;
  keepAlive: () => void;
  /** A Session Pass design from the customer app: its template starts right away, pre-filled. */
  pass?: KioskPass | null;
  /** An interrupted session to continue instead of starting a new one. */
  resumeId?: string | null;
}) {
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
  const [custom, setCustom] = useState<Customization>({ customerName: '', personalMessage: '', showDate: true, color: null, filter: 'original', stickers: [], own: null, arrangement: null });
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
  const passTemplate = useRef<KioskTemplate | null>(null);
  const productRef = useRef<KioskProduct | null>(null);
  const live = useRef<{ sessionId: string | null; done: boolean }>({ sessionId: null, done: false });
  /** Set while the booth itself has a problem (camera gone, saving failed): leaving then keeps the photos. */
  const keepPhotos = useRef(false);
  const clipFrames = useRef<HTMLCanvasElement[] | null>(null);
  const theme = { ['--k-primary' as string]: config.primaryColor, ['--k-accent' as string]: config.accentColor } as CSSProperties;

  // Leaving mid-session (back button, inactivity) abandons it, which deletes its photos. After a booth problem the
  // photos are kept instead, so the session can be continued from the welcome screen.
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      stopStream(stream.current);
      stream.current = null;
      const l = live.current;
      if (l.sessionId && !l.done && !keepPhotos.current) void api('kiosk:abandonSession', { sessionId: l.sessionId }).catch(() => {});
    };
  }, []);

  const problem = useCallback((title: string, body: string) => {
    stopStream(stream.current);
    stream.current = null;
    const l = live.current;
    if (l.sessionId && !l.done) void api('kiosk:abandonSession', { sessionId: l.sessionId }).catch(() => {});
    live.current = { sessionId: null, done: false };
    setStep({ kind: 'problem', title, body, retry: false });
  }, []);
  /** Saving failed, but the photos taken so far are safe: offer to go on from there. */
  const savingProblem = (title: string, body: string) => {
    keepPhotos.current = true;
    setStep({ kind: 'problem', title, body, retry: true });
  };

  /* ---------- Camera: opened once, watched, and opened again when it comes back ---------- */
  const cameraLabel = useRef('');
  const openFirst = useCallback(async () => {
    try {
      const s = await openCamera(cfg.current.camera);
      if (!alive.current) return stopStream(s);
      stream.current = s;
      const i = streamInfo(s);
      cameraLabel.current = i.label;
      void api('kiosk:reportCamera', { ok: true, label: i.label, width: i.width, height: i.height, error: '' }).catch(() => {});
    } catch (e) {
      void api('kiosk:reportCamera', { ok: false, label: '', width: 0, height: 0, error: cameraErrorMessage(e) }).catch(() => {});
    }
  }, []);
  const cameraOn = step.kind === 'ready' || step.kind === 'shooting';
  const { lost: cameraLost, whenReady } = useCameraWatch({
    active: cameraOn,
    video,
    stream,
    reopen: async () => {
      const c = cfg.current.camera;
      // Before the camera ever worked in this session, any allowed camera will do; after that only the same one.
      const s = cameraLabel.current ? await reopenCamera(c, cameraLabel.current) : await openCamera(c);
      const i = streamInfo(s);
      cameraLabel.current = i.label;
      void api('kiosk:reportCamera', { ok: true, label: i.label, width: i.width, height: i.height, error: '' }).catch(() => {});
      return s;
    },
    onLost: () => {
      keepPhotos.current = true;
      void api('kiosk:reportCamera', { ok: false, label: cameraLabel.current, width: 0, height: 0, error: 'The camera stopped during a session. The booth is trying to reconnect.' }).catch(() => {});
    },
    onBack: () => {
      keepPhotos.current = false;
      keepAlive();
    }
  });

  /** Artwork and stickers of a session, loaded together before its first screen. */
  const prepare = useCallback(async (started: StartedSession) => {
    const [imgs, stickerSet] = await Promise.all([
      loadLayoutImages(started.template.layout, started.template.assetUrls),
      loadStickerImages(cfg.current.stickerPacks.flatMap((pk) => pk.stickers)),
      ensureFonts(started.template.layout)
    ]);
    if (!alive.current) return false;
    setImages(imgs);
    setStickerImgs(stickerSet);
    setSelected(null);
    setPickedSpot(null);
    setPickedShot(null);
    setSession(started);
    return true;
  }, []);

  /* ---------- Start: pick a design, open the camera ---------- */
  const begin = useCallback(
    async (t: KioskTemplate) => {
      setStep({ kind: 'loading', text: 'Getting the camera ready…' });
      let started: StartedSession;
      try {
        started = await api('kiosk:startSession', { templateId: t.id, productId: productRef.current?.id ?? null, passTokenHash: pass?.tokenHash ?? null });
      } catch (e) {
        problem('This design is not available', e instanceof ApiError ? e.message : 'Please choose another design or ask our staff.');
        return;
      }
      live.current = { sessionId: started.sessionId, done: false };
      started = withOwnDesign(started, pass && pass.design.templateId === started.template.id ? pass.design.own : null);
      await openFirst();
      if (!alive.current || !(await prepare(started))) return;
      const p = started.template.permissions;
      sessionDate.current = new Date();
      setPhotos(new Map());
      setRetakesUsed(0);
      const fresh: Customization = {
        customerName: '',
        personalMessage: '',
        showDate: p.date !== 'hidden',
        color: p.colors === 'presets' ? (p.colorPresets[0] ?? null) : null,
        filter: p.defaultFilter,
        stickers: cfg.current.passportStamp ? [defaultStamp(started.template.layout)] : [],
        own: null,
        arrangement: null
      };
      setCustom(pass && pass.design.templateId === started.template.id ? fromPass(pass, fresh, p, cfg.current) : fresh);
      setStep({ kind: 'ready' });
    },
    [problem, openFirst, prepare]
  );

  /** Continues an interrupted session: same design, the saved photos and what the guest had chosen. */
  const resume = useCallback(
    async (id: string) => {
      setStep({ kind: 'loading', text: 'Getting your photos back…' });
      let r: ResumedSession;
      let saved: Map<number, HTMLCanvasElement>;
      try {
        r = await api('kiosk:resumeSession', { sessionId: id });
        saved = new Map(await Promise.all(r.photos.map(async (f) => [f.number, await photoFromUrl(f.url)] as const)));
      } catch (e) {
        problem('Your photos could not be opened', e instanceof ApiError ? e.message : 'Please ask our staff for help.');
        return;
      }
      if (!alive.current) return;
      live.current = { sessionId: r.session.sessionId, done: false };
      const started = withOwnDesign(r.session, r.customization?.own ?? null);
      const allTaken = saved.size >= shotCount(started);
      if (!allTaken) await openFirst();
      if (!alive.current || !(await prepare(started))) return;
      sessionDate.current = new Date(r.startedAt);
      if (r.customization) setCustom(r.customization);
      setPhotos(saved);
      setRetakesUsed(r.retakesUsed);
      setStep({ kind: allTaken ? 'review' : 'ready' });
    },
    [problem, openFirst, prepare]
  );

  // Save the guest's choices shortly after each change, so a restart brings them back.
  const sessionId = session?.sessionId ?? null;
  const deciding = step.kind === 'ready' || step.kind === 'shooting' || step.kind === 'review';
  useEffect(() => {
    if (!sessionId || !deciding) return;
    const t = setTimeout(() => void api('kiosk:saveProgress', { sessionId, customization: custom }).catch(() => {}), 400);
    return () => clearTimeout(t);
  }, [sessionId, deciding, custom]);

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
    if (resumeId) return void resume(resumeId);
    void api('kiosk:products')
      .then(async (all) => {
        if (!alive.current) return;
        let list = all;
        if (pass) {
          // A pass already chose the design: offer only products that print it, then start it straight away.
          const designs = await api('kiosk:templates', { productId: null });
          const t = designs.find((d) => d.id === pass.design.templateId);
          if (!t) return problem('The design on your pass is not available', 'Please choose another design here.');
          if (all.length === 0) return void begin(t);
          list = all.filter((pr) => pr.formatId === t.formatId);
          if (list.length === 0) return problem('The design on your pass is not available', 'Please ask our staff for help.');
          passTemplate.current = t;
          setProducts(list);
          if (list.length === 1) {
            productRef.current = list[0]!;
            setProduct(list[0]!);
            return void begin(t);
          }
          return setStep({ kind: 'product' });
        }
        setProducts(list);
        if (list.length === 0) chooseProduct(null, true);
        else if (list.length === 1) chooseProduct(list[0]!, true);
        else setStep({ kind: 'product' });
      })
      .catch(() => problem('The booth is taking a short break', 'Please ask our staff for help.'));
  }, [chooseProduct, problem, pass, begin, resumeId, resume]);

  const pickPassProduct = (pr: KioskProduct) => {
    productRef.current = pr;
    setProduct(pr);
    void begin(passTemplate.current!);
  };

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
  /** `indices`: photo numbers to take (1 = first photo). */
  const shoot = async (indices: number[], isRetake: boolean) => {
    if (!session) return;
    keepPhotos.current = false;
    const total = shotCount(session);
    if (!stream.current) {
      // The camera is off, e.g. for a retake after a restart.
      setStep({ kind: 'loading', text: 'Getting the camera ready…' });
      await openFirst();
      if (!alive.current) return;
    }
    setStep({ kind: 'shooting' });
    await sleep(0); // let the camera screen appear
    for (let k = 0; k < indices.length; k++) {
      const idx = indices[k]!;
      setShotLabel(isRetake ? 'Retake' : `Photo ${idx} of ${total}`);
      // If the camera drops out during the countdown, wait for it and count down again for the same photo.
      for (let n = session.config.countdownSeconds; n > 0; n--) {
        if (await whenReady(() => setCount(null))) n = session.config.countdownSeconds;
        if (!alive.current) return;
        setCount(n);
        keepAlive();
        await sleep(1000);
        if (!alive.current) return;
      }
      setCount(null);
      if (await whenReady()) {
        k--;
        continue;
      }
      if (!alive.current || !video.current) return;
      const frame = captureFrame(video.current);
      setFlash(true);
      setTimeout(() => setFlash(false), 220);
      try {
        const r = await api('kiosk:savePhoto', { sessionId: session.sessionId, captureIndex: idx, data: await canvasToJpegBase64(frame) });
        setRetakesUsed(r.retakesUsed);
      } catch (e) {
        savingProblem('This photo could not be saved', e instanceof ApiError ? e.message : 'The photos before it are safe. Please try again, or ask our staff for help.');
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
    if (!isRetake && cfg.current.movingClip && !clipFrames.current && !(await whenReady())) {
      await recordClip();
      if (!alive.current) return;
    }
    setStep({ kind: 'review' });
  };

  /** Bonus moving clip after the photos (not on retakes). Frames stay in memory until the print is saved. */
  const recordClip = async () => {
    setShotLabel('Bonus: a moving clip! Wave, jump or make a funny face');
    await sleep(1200);
    for (let n = 3; n > 0; n--) {
      setCount(n);
      keepAlive();
      await sleep(1000);
      if (!alive.current) return;
    }
    setCount(null);
    const v = video.current;
    if (!v || !v.videoWidth) return;
    setShotLabel('● Recording… keep moving!');
    const w = CLIP_WIDTH;
    const h = Math.round((w * v.videoHeight) / v.videoWidth / 2) * 2;
    const frames: HTMLCanvasElement[] = [];
    for (let i = 0; i < CLIP_FRAMES; i++) {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      c.getContext('2d')!.drawImage(v, 0, 0, w, h);
      frames.push(c);
      await sleep(CLIP_GAP_MS);
      if (!alive.current) return;
    }
    clipFrames.current = frames;
    setShotLabel('Got it!');
    await sleep(700);
  };

  /* ---------- Choose and arrange photos ---------- */
  const arrangement = useMemo(() => (session ? (custom.arrangement ?? session.template.captureOrder.map((_, j) => j + 1)) : []), [session, custom.arrangement]);
  const [pickedSpot, setPickedSpot] = useState<number | null>(null);
  const [pickedShot, setPickedShot] = useState<number | null>(null);
  /** Puts photo `shot` in spot position `j`; if that photo was already in another spot, the two swap. */
  const place = (shot: number, j: number) => {
    const arr = [...arrangement];
    const k = arr.indexOf(shot);
    if (k === j) return;
    if (k >= 0) arr[k] = arr[j]!;
    arr[j] = shot;
    setCustom((c) => ({ ...c, arrangement: arr }));
    keepAlive();
  };
  const swapSpots = (a: number, b: number) => {
    if (!session) return;
    const order = session.template.captureOrder;
    const i = order.indexOf(a);
    const k = order.indexOf(b);
    if (i < 0 || k < 0 || i === k) return;
    const arr = [...arrangement];
    [arr[i], arr[k]] = [arr[k]!, arr[i]!];
    setCustom((c) => ({ ...c, arrangement: arr }));
    keepAlive();
  };
  const tapSpot = (spot: number) => {
    if (!session) return;
    const j = session.template.captureOrder.indexOf(spot);
    setSelected(null);
    if (pickedShot !== null) {
      place(pickedShot, j);
      setPickedShot(null);
      setPickedSpot(null);
    } else if (pickedSpot !== null && pickedSpot !== spot) {
      swapSpots(pickedSpot, spot);
      setPickedSpot(null);
    } else setPickedSpot(pickedSpot === spot ? null : spot);
  };
  const tapShot = (shot: number) => {
    if (!session) return;
    if (pickedSpot !== null) {
      place(shot, session.template.captureOrder.indexOf(pickedSpot));
      setPickedSpot(null);
      setPickedShot(null);
    } else setPickedShot(pickedShot === shot ? null : shot);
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
      for (const [spot, shot] of slotPhotos(session, arrangement)) {
        const c = photos.get(shot);
        if (c) full.set(spot, applyFilter(c, custom.filter));
      }
      const canvas = renderToCanvas(session.template.layout, { scale: 1, includeBleed: true, images, photos: full, values });
      drawStickers(canvas.getContext('2d')!, session.template.layout, custom.stickers, { scale: 1, includeBleed: true, images: stickerImgs, stamp });
      // A smaller JPEG copy for QR download; the full PNG stays on the booth for printing.
      const shareJpeg = previewCopy(canvas, SHARE_MAX_SIDE).toDataURL('image/jpeg', 0.85).split(',')[1] ?? null;
      let clipGif: string | null = null;
      if (clipFrames.current?.length) {
        try {
          clipGif = makeClip(clipFrames.current, custom.filter, config.businessName || 'SiquiCrafts');
        } catch {
          clipGif = null; // the clip is a bonus; never lose the print over it
        }
      }
      const r = await api('kiosk:completeSession', { sessionId: session.sessionId, customization: { ...custom, arrangement }, finalPng: await canvasToPngBase64(canvas), shareJpeg, clipGif });
      live.current.done = true;
      keepPhotos.current = false;
      clipFrames.current = null;
      setStep({ kind: 'done', printing: r.printing, delivery: r.delivery, shortCode: r.shortCode, previewUrl: previewCopy(canvas, 1400).toDataURL('image/jpeg', 0.9), clip: !!clipGif });
    } catch (e) {
      savingProblem('Your print could not be saved', e instanceof ApiError ? e.message : 'Your photos are safe. Please try again, or ask our staff for help.');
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
      {cameraLost && (
        <div className="cam__lost" role="alert">
          <div className="kspinner" />
          <h2>The camera is taking a moment</h2>
          <p>{photos.size > 0 ? `Your ${photos.size === 1 ? 'photo is' : `${photos.size} photos are`} safe. We continue as soon as the camera is back.` : 'We start as soon as the camera is ready.'}</p>
          <p className="cam__lost-staff">If this takes long, please call our staff.</p>
        </div>
      )}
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
            <button key={pr.id} type="button" className="pchoice" onClick={() => (pass && passTemplate.current ? pickPassProduct(pr) : chooseProduct(pr, true))}>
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
          {step.retry && (
            <button
              type="button"
              className="kbtn kbtn--primary"
              onClick={() => {
                keepPhotos.current = false;
                setStep({ kind: session && photos.size >= shotCount(session) ? 'review' : 'ready' });
              }}
            >
              <Icon name="restore" size={30} /> Try again
            </button>
          )}
          <button type="button" className={`kbtn ${step.retry ? 'kbtn--secondary' : 'kbtn--primary'}`} onClick={onExit}>
            <Icon name="back" size={30} /> Back to start
          </button>
        </div>
      </div>
    );
  }

  if (!session) return null;
  const order = session.template.captureOrder;
  const shots = Array.from({ length: shotCount(session) }, (_, i) => i + 1);
  const extra = shots.length > order.length;
  const remaining = shots.filter((i) => !photos.has(i));
  const continuing = photos.size > 0;

  if (step.kind === 'ready' || step.kind === 'shooting') {
    return (
      <div className="ks ks--camera" style={theme}>
        {cameraView}
        <div className="ks__overlay-top">
          {step.kind === 'ready' ? <span className="pill">{continuing ? `Your first ${photos.size === 1 ? 'photo is' : `${photos.size} photos are`} safe · ${remaining.length} to go` : <>{shots.length} photos{config.movingClip ? ' + a moving clip' : ''} · get ready!{extra ? ' You pick the best ones after.' : ''}</>}</span> : <span className="pill">{shotLabel}</span>}
        </div>
        <div className="ks__thumbs" aria-label="Photos taken">
          {shots.map((i) => (
            <span key={i} className={`ks__thumb${photos.has(i) ? ' is-done' : ''}`}>
              {photos.has(i) ? <Icon name="check" size={22} /> : i}
            </span>
          ))}
        </div>
        {step.kind === 'ready' && (
          <div className={`ks__overlay-bottom${cameraLost ? ' is-waiting' : ''}`}>
            <button
              type="button"
              className="ks__back ks__back--light"
              aria-label="Back"
              onClick={cancelReady}
            >
              <Icon name="back" size={34} />
            </button>
            <button type="button" className="kbtn kbtn--primary kbtn--huge" disabled={cameraLost} onClick={() => void shoot(remaining, false)}>
              <Icon name="camera" size={36} /> {continuing ? 'Continue' : 'Start'}
            </button>
          </div>
        )}
      </div>
    );
  }

  function cancelReady() {
    // Back from the "ready" screen. With photos already taken (a continued session), keep them and leave.
    if (photos.size > 0) {
      keepPhotos.current = true;
      return onExit();
    }
    // No photos yet: cancel this session and choose again or leave.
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
                    <strong>{step.clip ? 'Scan for your photo and moving clip' : 'Scan to download'}</strong>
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
            arrangement={arrangement}
            pickedSpot={pickedSpot}
            onSpotTap={tapSpot}
            onSpotSwap={(a, b) => {
              swapSpots(a, b);
              setPickedSpot(null);
            }}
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
            <h2 className="review__label">
              Your photos {retakesLeft > 0 && <span>· {retakesLeft} retake{retakesLeft === 1 ? '' : 's'} left</span>}
            </h2>
            <p className="review__note review__hint" aria-live="polite">
              {pickedSpot !== null
                ? `Now tap the photo you want in spot ${order.indexOf(pickedSpot) + 1}, or another spot on your strip to swap.`
                : pickedShot !== null
                  ? 'Now tap the spot on your strip where this photo goes.'
                  : `Drag photos on your strip to swap them.${extra ? ' To use another photo, tap it here, then tap a spot on your strip.' : ''}`}
            </p>
            <div className="review__photos" role="group" aria-label="Your photos">
              {shots.map((i) => {
                const pos = arrangement.indexOf(i);
                return (
                  <div key={i} className="review__photo">
                    <button
                      type="button"
                      className={`review__pick${pos >= 0 ? ' is-used' : ''}${pickedShot === i ? ' is-picked' : ''}`}
                      aria-label={pos >= 0 ? `Photo ${i}, in spot ${pos + 1}` : `Photo ${i}, not used`}
                      aria-pressed={pickedShot === i}
                      onClick={() => tapShot(i)}
                    >
                      <PhotoThumb canvas={photos.get(i)} filter={custom.filter} />
                      {pos >= 0 && <span className="review__badge">{pos + 1}</span>}
                    </button>
                    {retakesLeft > 0 && (
                      <button type="button" className="chip" onClick={() => void shoot([i], true)}>
                        <Icon name="restore" size={20} /> Retake
                      </button>
                    )}
                  </div>
                );
              })}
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
  arrangement,
  pickedSpot,
  onSpotTap,
  onSpotSwap,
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
  arrangement: number[];
  pickedSpot: number | null;
  onSpotTap: (spot: number) => void;
  onSpotSwap: (from: number, to: number) => void;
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
  const filtered = useMemo(() => {
    const m = new Map<number, Drawable>();
    for (const [i, c] of photos) m.set(i, applyFilter(previewCopy(c), filter));
    return m;
  }, [photos, filter]);
  const small = useMemo(() => {
    const m = new Map<number, Drawable>();
    for (const [spot, shot] of slotPhotos(session, arrangement)) {
      const d = filtered.get(shot);
      if (d) m.set(spot, d);
    }
    return m;
  }, [session, arrangement, filtered]);
  // Dragging a photo on the strip to swap it with another spot.
  const drag = useRef<{ id: number; from: number; x: number; y: number; moved: boolean } | null>(null);
  const [dragOver, setDragOver] = useState<{ from: number; to: number | null } | null>(null);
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
    // Outline the picked spot, and while dragging the photo being moved and where it would go.
    const outline = (spot: number, color: string, dashed: boolean) => {
      for (const l of layout.layers) {
        if (l.type !== 'photo' || l.captureIndex !== spot) continue;
        const k = fit * dpr;
        ctx.save();
        ctx.lineWidth = Math.max(3, 5 * dpr);
        ctx.strokeStyle = color;
        if (dashed) ctx.setLineDash([12 * dpr, 8 * dpr]);
        ctx.strokeRect(l.x * k, l.y * k, l.w * k, l.h * k);
        ctx.restore();
      }
    };
    if (dragOver) {
      outline(dragOver.from, '#ec2a6f', true);
      if (dragOver.to !== null && dragOver.to !== dragOver.from) outline(dragOver.to, '#0a9c98', false);
    } else if (pickedSpot !== null) outline(pickedSpot, '#ec2a6f', false);
    drawStickers(ctx, layout, stickers, { scale: fit * dpr, includeBleed: false, images: stickerImages, stamp, selected });
  }, [session, images, small, values, boxSize, stickers, stickerImages, stamp, selected, pickedSpot, dragOver]);

  const g = useStickerGestures({ canvas: ref, fit: fitRef, layout: session.template.layout, stickers, selected, onSelect, onChange });
  const toTemplate = (e: { clientX: number; clientY: number }) => {
    const r = ref.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / fitRef.current, y: (e.clientY - r.top) / fitRef.current };
  };
  const down = (e: React.PointerEvent<HTMLDivElement>) => {
    // Stickers come first: a selected sticker, a sticker under the finger, or a second finger (pinch).
    if (ref.current && e.isPrimary && selected === null && !drag.current) {
      const p = toTemplate(e);
      const spot = hitSticker(stickers, p.x, p.y) < 0 ? spotAt(session.template.layout, p.x, p.y) : null;
      if (spot !== null) {
        drag.current = { id: e.pointerId, from: spot, x: e.clientX, y: e.clientY, moved: false };
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // ignore: the tap still works without capture
        }
        return;
      }
    }
    if (drag.current) return;
    g.onPointerDown(e);
  };
  const move = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return g.onPointerMove(e);
    if (d.id !== e.pointerId) return;
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 12) d.moved = true;
    if (d.moved) {
      const p = toTemplate(e);
      const to = spotAt(session.template.layout, p.x, p.y);
      setDragOver((o) => (o && o.to === to ? o : { from: d.from, to }));
    }
  };
  const up = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return g.onPointerUp(e);
    if (d.id !== e.pointerId) return;
    drag.current = null;
    setDragOver(null);
    const p = toTemplate(e);
    const to = spotAt(session.template.layout, p.x, p.y);
    if (!d.moved) onSpotTap(d.from);
    else if (to !== null && to !== d.from) onSpotSwap(d.from, to);
  };
  return (
    <div
      ref={box}
      className="livepreview"
      style={{ touchAction: 'none' }}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={(e) => {
        if (drag.current) {
          drag.current = null;
          setDragOver(null);
        } else g.onPointerUp(e);
      }}
      onWheel={g.onWheel}
    >
      <canvas
        ref={ref}
        aria-label="Preview of your print"
        data-arrangement={arrangement.join(',')}
        data-spots={JSON.stringify(
          session.template.captureOrder.map((spot) => {
            const l = session.template.layout.layers.find((x): x is PhotoLayer => x.type === 'photo' && x.captureIndex === spot)!;
            const L = session.template.layout;
            return { spot, cx: (l.x + l.w / 2) / L.widthPx, cy: (l.y + l.h / 2) / L.heightPx };
          })
        )}
        data-sticker-count={stickers.length}
        data-selected-sticker={selected !== null && stickers[selected] ? JSON.stringify({ ...stickers[selected], fit: fitRef.current }) : undefined}
      />
    </div>
  );
}
