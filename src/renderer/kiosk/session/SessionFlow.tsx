import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KioskConfig } from '@shared/schemas/booth';
import type { KioskPass } from '@shared/schemas/customerApp';
import { SHARE_MAX_SIDE, type KioskDelivery } from '@shared/schemas/delivery';
import type { Customization, KioskProduct, KioskTemplate, Party, ResumedSession, StartedSession } from '@shared/schemas/session';
import { applyFilter, cameraErrorMessage, canvasToJpegBase64, canvasToPngBase64, captureFrame, openCamera, reopenCamera, stopStream, streamInfo } from '../../camera/camera';
import { Icon } from '../../design-system/Icon';
import { api, ApiError } from '../../lib/api';
import { ensureFonts, loadLayoutImages, renderToCanvas, type Drawable, type RenderValues } from '../../rendering/renderTemplate';
import { drawStickers, loadStickerImages, type StampInfo, type StickerImages } from '../../rendering/stickers';
import { afterPhotoLine, allVoices, countdownLine, say, SMILE, SMILE_MS, stopTalking, untilQuiet } from '../../lib/voice';
import { poseFor } from '../poses';
import { beep } from '../sound';
import { CameraScreen } from './CameraScreen';
import { forDesign, freshChoices, fromPass, NO_CHOICES, photoFromUrl, previewCopy, shotCount, slotPhotos, spotPans, spotShape, toDesign, withOwnDesign } from './choices';
import { DesignScreen, PartyScreen, ProductScreen } from './ChooseScreens';
import { CLIP_FRAMES, CLIP_GAP_MS, CLIP_WIDTH, makeClip } from './clip';
import { Editor, type Edit } from './Editor';
import { CheckScreen, DoneScreen } from './EndScreens';
import { PayScreen } from './PayScreen';
import { useCameraWatch } from './useCameraWatch';

type Step =
  | { kind: 'start' }
  | { kind: 'party' }
  | { kind: 'product' }
  | { kind: 'choose' }
  | { kind: 'pay'; started: StartedSession }
  | { kind: 'loading'; text: string }
  /** `retake`: the one photo to take again. */
  | { kind: 'ready'; retake?: number }
  | { kind: 'shooting'; retake?: number }
  | { kind: 'review' }
  | { kind: 'check'; previewUrl: string }
  | { kind: 'saving' }
  | { kind: 'done'; shortCode: string; previewUrl: string; printing: boolean; delivery: KioskDelivery | null; clip: boolean }
  | { kind: 'problem'; title: string; body: string; retry: boolean };

/** Families get this much longer before the first photo. */
const FAMILY_EXTRA_SECONDS = 3;
/** After each photo: a moment to see it in the list before the next countdown. */
const SHOW_PHOTO_MS = 900;
/** Undo steps kept. */
const MAX_UNDO = 60;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The customer photo session: who is in the photo, a design, the photos with a countdown, personalize, check the print,
 * then the final print is drawn by the same renderer as the Template Editor and saved on this booth.
 */
export function SessionFlow({
  config,
  onExit,
  keepAlive,
  pass = null,
  resumeId = null,
  resumed = null,
  sound = false
}: {
  config: KioskConfig;
  onExit: () => void;
  keepAlive: () => void;
  /** A Session Pass design from the customer app: its template starts right away, pre-filled. */
  pass?: KioskPass | null;
  /** An interrupted session to continue instead of starting a new one. */
  resumeId?: string | null;
  /** A paid session that staff opened again with the PIN. */
  resumed?: ResumedSession | null;
  /** Countdown and shutter beeps, and the voice when the booth has one. */
  sound?: boolean;
}) {
  const [step, setStep] = useState<Step>({ kind: 'start' });
  const [products, setProducts] = useState<KioskProduct[] | null>(null);
  const [templates, setTemplates] = useState<KioskTemplate[] | null>(null);
  const [session, setSession] = useState<StartedSession | null>(null);
  const [images, setImages] = useState<Map<string, Drawable>>(new Map());
  const [photos, setPhotos] = useState<Map<number, HTMLCanvasElement>>(new Map());
  const [retakesUsed, setRetakesUsed] = useState(0);
  const [count, setCount] = useState<number | null>(null);
  const [flash, setFlash] = useState(false);
  const [current, setCurrent] = useState<number | null>(null);
  const [clipText, setClipText] = useState<string | null>(null);
  const [quantity, setQuantity] = useState(1);
  const [custom, setCustomState] = useState<Customization>(NO_CHOICES);
  const [stickerImgs, setStickerImgs] = useState<StickerImages>(new Map());
  const sessionDate = useRef(new Date());
  /** Poses, and time to get ready. Picked before the session exists, then kept with the guest's choices. */
  const party = useRef<Party>('classic');

  /* ---------- The guest's choices, with undo ---------- */
  const latest = useRef(custom);
  const history = useRef<{ past: Customization[]; next: Customization[]; tag: string; at: number }>({ past: [], next: [], tag: '', at: 0 });
  const setCustom = (c: Customization) => {
    latest.current = c;
    setCustomState(c);
  };
  /** New choices that undo can't go behind: a new session, a continued one, or another design. */
  const startFrom = (c: Customization) => {
    history.current = { past: [], next: [], tag: '', at: 0 };
    setCustom(c);
  };
  const edit: Edit = (change, tag = '') => {
    const h = history.current;
    const now = Date.now();
    if (!tag || tag !== h.tag || now - h.at > 900) h.past = [...h.past, latest.current].slice(-MAX_UNDO);
    history.current = { past: h.past, next: [], tag, at: now };
    setCustom(change(latest.current));
    keepAlive();
  };
  const travel = (from: 'past' | 'next', to: 'past' | 'next') => {
    const h = history.current;
    const c = h[from].at(-1);
    if (!c) return;
    history.current = { ...h, [from]: h[from].slice(0, -1), [to]: [...h[to], latest.current], tag: '' };
    setCustom(c);
  };

  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const alive = useRef(true);
  const soundOn = useRef(sound);
  soundOn.current = sound;
  const cfg = useRef(config);
  cfg.current = config;
  /** Speaks a short line. False when the voice or the sound is off, or this computer has no voice. */
  const speak = (line: string) => soundOn.current && cfg.current.voice && say(line, cfg.current.voiceName);
  const passTemplate = useRef<KioskTemplate | null>(null);
  const live = useRef<{ sessionId: string | null; done: boolean }>({ sessionId: null, done: false });
  /** Set while the booth itself has a problem (camera gone, saving failed): leaving then keeps the photos. */
  const keepPhotos = useRef(false);
  /** Paid before the camera: whatever happens, the session is kept so that staff can continue it. */
  const paid = useRef(false);
  const clipFrames = useRef<HTMLCanvasElement[] | null>(null);

  // Leaving mid-session (back button, inactivity) abandons it, which deletes its photos. After a booth problem the
  // photos are kept instead, so the session can be continued from the welcome screen. So is a session that is paid.
  useEffect(() => {
    alive.current = true;
    allVoices(); // the computer loads its voices the first time they are asked for
    return () => {
      alive.current = false;
      stopTalking();
      stopStream(stream.current);
      stream.current = null;
      const l = live.current;
      if (l.sessionId && !l.done && !keepPhotos.current && !paid.current) void api('kiosk:abandonSession', { sessionId: l.sessionId }).catch(() => {});
    };
  }, []);

  const problem = useCallback((title: string, body: string) => {
    stopStream(stream.current);
    stream.current = null;
    const l = live.current;
    if (l.sessionId && !l.done && !paid.current) void api('kiosk:abandonSession', { sessionId: l.sessionId }).catch(() => {});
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
    setSession(started);
    return true;
  }, []);

  /* ---------- Start: pick a design, open the camera ---------- */
  const open = useCallback(
    async (from: StartedSession) => {
      setStep({ kind: 'loading', text: 'Getting the camera ready…' });
      const started = withOwnDesign(from, pass && pass.design.templateId === from.template.id ? pass.design.own : null);
      await openFirst();
      if (!alive.current || !(await prepare(started))) return;
      sessionDate.current = new Date();
      setPhotos(new Map());
      setRetakesUsed(0);
      setQuantity(from.quantity);
      const fresh = { ...freshChoices(started, cfg.current.passportStamp), party: party.current };
      startFrom(pass && pass.design.templateId === started.template.id ? fromPass(pass, fresh, started.template.permissions, cfg.current) : fresh);
      setStep({ kind: 'ready' });
    },
    [openFirst, prepare]
  );
  const begin = useCallback(
    async (t: KioskTemplate, product: KioskProduct | null) => {
      setStep({ kind: 'loading', text: 'Getting the camera ready…' });
      let started: StartedSession;
      try {
        started = await api('kiosk:startSession', { templateId: t.id, productId: product?.id ?? null, passTokenHash: pass?.tokenHash ?? null });
      } catch (e) {
        problem('This design is not available', e instanceof ApiError ? e.message : 'Please choose another design or ask our staff.');
        return;
      }
      live.current = { sessionId: started.sessionId, done: false };
      if (started.payFirst && !started.paid) setStep({ kind: 'pay', started });
      else await open(started);
    },
    [problem, open]
  );

  /** Continues an interrupted session: same design, the saved photos and what the guest had chosen. */
  const resume = useCallback(
    async (id: string, ready: ResumedSession | null) => {
      setStep({ kind: 'loading', text: 'Getting your photos back…' });
      let r: ResumedSession;
      let saved: Map<number, HTMLCanvasElement>;
      try {
        r = ready ?? (await api('kiosk:resumeSession', { sessionId: id }));
        paid.current = r.session.payFirst && r.session.paid;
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
      startFrom(r.customization ?? freshChoices(started, cfg.current.passportStamp));
      void api('kiosk:templates', { productId: null })
        .then((list) => alive.current && setTemplates(list))
        .catch(() => {});
      setPhotos(saved);
      setRetakesUsed(r.retakesUsed);
      setQuantity(r.session.quantity);
      setStep({ kind: allTaken ? 'review' : 'ready' });
    },
    [problem, openFirst, prepare]
  );

  // Save the guest's choices shortly after each change, so a restart brings them back.
  const sessionId = session?.sessionId ?? null;
  const deciding = step.kind === 'ready' || step.kind === 'shooting' || step.kind === 'review' || step.kind === 'check';
  useEffect(() => {
    if (!sessionId || !deciding) return;
    const t = setTimeout(() => void api('kiosk:saveProgress', { sessionId, customization: custom }).catch(() => {}), 400);
    return () => clearTimeout(t);
  }, [sessionId, deciding, custom]);

  /** One design and at most one product: nothing to choose. */
  const onlyChoice = (list: KioskTemplate[], prods: KioskProduct[]) => {
    const fitting = prods.filter((pr) => pr.formatId === list[0]?.formatId);
    return list.length === 1 && fitting.length <= 1 ? { template: list[0]!, product: fitting[0] ?? null } : null;
  };
  /** From the start, or after "Who is in the photo?": the designs, or straight to the camera. */
  const toDesigns = (list: KioskTemplate[], prods: KioskProduct[]) => {
    const only = onlyChoice(list, prods);
    if (only) void begin(only.template, only.product);
    else setStep({ kind: 'choose' });
  };
  // Events already say who the guests are.
  const asksParty = config.mode === 'tourist' && !pass;

  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    if (resumed) return void resume(resumed.session.sessionId, resumed);
    if (resumeId) return void resume(resumeId, null);
    void Promise.all([api('kiosk:products'), api('kiosk:templates', { productId: null })])
      .then(([prods, designs]) => {
        if (!alive.current) return;
        // A design with no product to print it can't be sold; without products, prints are not sold here at all.
        const list = prods.length ? designs.filter((t) => prods.some((pr) => pr.formatId === t.formatId)) : designs;
        setProducts(prods);
        setTemplates(list);
        if (pass) {
          // A pass already chose the design: offer only products that print it, then start it straight away.
          const t = designs.find((d) => d.id === pass.design.templateId);
          const fitting = prods.filter((pr) => pr.formatId === t?.formatId);
          if (!t) return problem('The design on your pass is not available', 'Please choose another design here.');
          if (prods.length > 0 && fitting.length === 0) return problem('The design on your pass is not available', 'Please ask our staff for help.');
          if (fitting.length <= 1) return void begin(t, fitting[0] ?? null);
          passTemplate.current = t;
          setProducts(fitting);
          return setStep({ kind: 'product' });
        }
        if (asksParty && list.length > 0) setStep({ kind: 'party' });
        else toDesigns(list, prods);
      })
      .catch(() => problem('The booth is taking a short break', 'Please ask our staff for help.'));
  });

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
    setStep({ kind: 'shooting', retake: isRetake ? indices[0] : undefined });
    await sleep(0); // let the camera screen appear
    const { countdownSeconds, captureIntervalSeconds } = session.config;
    // The first countdown gives time to get ready. After that the guests are in place, so the pause between photos is
    // the countdown for the next one.
    const first = countdownSeconds + (custom.party === 'family' && !isRetake ? FAMILY_EXTRA_SECONDS : 0);
    const next = captureIntervalSeconds || Math.min(3, countdownSeconds);
    for (let k = 0; k < indices.length; k++) {
      const idx = indices[k]!;
      const seconds = k === 0 ? first : next;
      setCurrent(idx);
      // If the camera drops out during the countdown, wait for it and count down again for the same photo.
      for (let n = seconds; n > 0; n--) {
        if (await whenReady(() => setCount(null))) n = seconds;
        if (!alive.current) return;
        setCount(n);
        const line = countdownLine(n, seconds);
        if (soundOn.current && !(line && speak(line))) beep(n === 1 ? 880 : 520);
        keepAlive();
        await sleep(1000);
        if (!alive.current) return;
      }
      setCount(null);
      if (speak(SMILE)) await sleep(SMILE_MS);
      if (await whenReady()) {
        k--;
        continue;
      }
      if (!alive.current || !video.current) return;
      const frame = captureFrame(video.current);
      const taken = Date.now();
      setFlash(true);
      if (soundOn.current) beep(1300);
      setTimeout(() => setFlash(false), 220);
      try {
        const r = await api('kiosk:savePhoto', { sessionId: session.sessionId, captureIndex: idx, data: await canvasToJpegBase64(frame) });
        setRetakesUsed(r.retakesUsed);
      } catch (e) {
        savingProblem('This photo could not be saved', e instanceof ApiError ? e.message : 'The photos before it are safe. Please try again, or ask our staff for help.');
        return;
      }
      setPhotos((m) => new Map(m).set(idx, frame));
      const talking = !isRetake && speak(afterPhotoLine(indices.length - 1 - k));
      await sleep(Math.max(0, SHOW_PHOTO_MS - (Date.now() - taken)));
      if (talking) await untilQuiet(1500);
      if (!alive.current) return;
    }
    setCurrent(null);
    if (!isRetake && cfg.current.movingClip && !clipFrames.current && !(await whenReady())) {
      await recordClip();
      if (!alive.current) return;
    }
    if (isRetake) {
      // The new photo is framed from scratch.
      const crops = latest.current.crops.filter((c) => !indices.includes(c.photo));
      if (crops.length !== latest.current.crops.length) edit((c) => ({ ...c, crops }));
    }
    setClipText(null);
    setStep({ kind: 'review' });
  };

  /** Bonus moving clip after the photos (not on retakes). Frames stay in memory until the print is saved. */
  const recordClip = async () => {
    setClipText('Bonus: a moving clip! Wave, jump or make a funny face');
    const talking = speak('Bonus! Wave or jump!');
    await sleep(1200);
    if (talking) await untilQuiet(1500);
    for (let n = 3; n > 0; n--) {
      setCount(n);
      speak(String(n));
      keepAlive();
      await sleep(1000);
      if (!alive.current) return;
    }
    setCount(null);
    const v = video.current;
    if (!v || !v.videoWidth) return;
    setClipText('● Recording… keep moving!');
    speak('Go!');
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
    setClipText('Got it!');
    await sleep(700);
  };

  const arrangement = useMemo(() => (session ? (custom.arrangement ?? session.template.captureOrder.map((_, j) => j + 1)) : []), [session, custom.arrangement]);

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
  }, [session, custom.customerName, custom.personalMessage, custom.showDate, custom.color]);
  const stamp = useMemo<StampInfo>(() => ({ place: config.stampPlace, date: sessionDate.current }), [config.stampPlace, session]);

  /** The print as it will come out. Full size with bleed for the printer, or smaller to look at. */
  const drawPrint = (s: StartedSession, full: boolean) => {
    const spots = new Map<number, Drawable>();
    for (const [spot, shot] of slotPhotos(s, arrangement)) {
      const c = photos.get(shot);
      if (c) spots.set(spot, applyFilter(full ? c : previewCopy(c, 1400), custom.filter, custom.brightness));
    }
    const l = s.template.layout;
    const size = { scale: full ? 1 : Math.min(1, 1600 / Math.max(l.widthPx, l.heightPx)), includeBleed: full };
    const canvas = renderToCanvas(l, { ...size, images, photos: spots, pans: spotPans(s, arrangement, custom.crops), values });
    drawStickers(canvas.getContext('2d')!, l, custom.stickers, { ...size, images: stickerImgs, stamp });
    return canvas;
  };

  /** Another design for the photos already taken. */
  const changeDesign = async (t: KioskTemplate) => {
    if (!session) return;
    keepAlive();
    try {
      const to = await api('kiosk:changeDesign', { sessionId: session.sessionId, templateId: t.id });
      if (!alive.current || !(await prepare(to))) return;
      startFrom(toDesign(latest.current, session, to));
    } catch (e) {
      savingProblem('That design could not be opened', e instanceof ApiError ? e.message : 'Your photos are safe. Please try again, or ask our staff for help.');
    }
  };

  const retake = async (photo: number) => {
    if (!stream.current) {
      // The camera is off after continuing an interrupted session.
      setStep({ kind: 'loading', text: 'Getting the camera ready…' });
      await openFirst();
      if (!alive.current) return;
    }
    setStep({ kind: 'ready', retake: photo });
  };

  const finish = async () => {
    if (!session) return;
    setStep({ kind: 'saving' });
    keepAlive();
    stopStream(stream.current);
    stream.current = null;
    try {
      await sleep(30); // let the "creating your print" screen paint
      const canvas = drawPrint(session, true);
      // A smaller JPEG copy for QR download; the full PNG stays on the booth for printing.
      const shareJpeg = previewCopy(canvas, SHARE_MAX_SIDE).toDataURL('image/jpeg', 0.85).split(',')[1] ?? null;
      let clipGif: string | null = null;
      if (clipFrames.current?.length) {
        try {
          clipGif = makeClip(clipFrames.current, custom.filter, custom.brightness, config.businessName || 'SiquiCrafts');
        } catch {
          clipGif = null; // the clip is a bonus; never lose the print over it
        }
      }
      const customization = { ...forDesign(custom, session.template.permissions), arrangement };
      const r = await api('kiosk:completeSession', { sessionId: session.sessionId, customization, finalPng: await canvasToPngBase64(canvas), shareJpeg, clipGif, quantity: session.product ? quantity : 1 });
      live.current.done = true;
      keepPhotos.current = false;
      clipFrames.current = null;
      setStep({ kind: 'done', printing: r.printing, delivery: r.delivery, shortCode: r.shortCode, previewUrl: previewCopy(canvas, 1400).toDataURL('image/jpeg', 0.9), clip: !!clipGif });
    } catch (e) {
      savingProblem('Your print could not be saved', e instanceof ApiError ? e.message : 'Your photos are safe. Please try again, or ask our staff for help.');
    }
  };

  /* ---------- Screens ---------- */
  if (step.kind === 'party') {
    return (
      <PartyScreen
        products={(products ?? []).filter((pr) => templates?.some((t) => t.formatId === pr.formatId))}
        onBack={onExit}
        onPick={(who) => {
          party.current = who;
          toDesigns(templates ?? [], products ?? []);
        }}
      />
    );
  }
  if (step.kind === 'product') return <ProductScreen products={products ?? []} onBack={onExit} onPick={(pr) => void begin(passTemplate.current!, pr)} />;
  if (step.kind === 'choose' || step.kind === 'start') {
    return (
      <DesignScreen
        templates={step.kind === 'start' ? null : templates}
        products={products ?? []}
        party={party.current}
        suggest={asksParty}
        hosted={config.mode === 'event' && products?.length === 0}
        onBack={() => (asksParty && templates?.length ? setStep({ kind: 'party' }) : onExit())}
        onUse={(t, pr) => void begin(t, pr)}
      />
    );
  }

  if (step.kind === 'loading' || step.kind === 'saving') {
    return (
      <div className="ks">
        <div className="ks__center">
          <div className="kspinner" />
          <h2 className="ks__h2">{step.kind === 'saving' ? 'Creating your print…' : step.text}</h2>
        </div>
      </div>
    );
  }

  if (step.kind === 'problem') {
    return (
      <div className="ks">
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

  if (step.kind === 'pay') {
    const { started } = step;
    return (
      <PayScreen
        config={config}
        session={started}
        keepAlive={keepAlive}
        onBack={cancelReady}
        onPaid={(sets) => {
          paid.current = true;
          // The guest may already have left; staff can then continue the session from the welcome screen.
          if (alive.current) void open({ ...started, paid: true, quantity: sets });
        }}
      />
    );
  }

  if (!session) return null;
  const shots = Array.from({ length: shotCount(session) }, (_, i) => i + 1);

  if (step.kind === 'ready' || step.kind === 'shooting') {
    const remaining = shots.filter((i) => !photos.has(i));
    const continuing = photos.size > 0;
    const retake = step.retake;
    const n = retake ?? current ?? remaining[0] ?? 1;
    const pose = poseFor(config.mode === 'event' ? 'event' : custom.party, n);
    const title = clipText
      ? 'Moving clip'
      : retake
        ? `Retake photo ${retake}`
        : step.kind === 'shooting'
          ? `Photo ${n} of ${shots.length}`
          : continuing
            ? `Your first ${photos.size === 1 ? 'photo is' : `${photos.size} photos are`} safe · ${remaining.length} to go`
            : `${shots.length} photo${shots.length === 1 ? '' : 's'}`;
    return (
      <CameraScreen
        video={video}
        mirror={session.config.mirrorPreview}
        shape={clipText ? null : spotShape(session, n)}
        pose={clipText ? null : pose}
        title={title}
        text={clipText ?? pose.text}
        shots={shots}
        photos={photos}
        current={current}
        count={count}
        flash={flash}
        lost={cameraLost}
        hint={step.kind === 'ready' && !cameraLost ? 'Fit inside the frame' : null}
      >
        {step.kind === 'ready' && (
          <div className="cam__foot">
            {(retake || photos.size > 0 || !paid.current) && (
              <button type="button" className="kbtn kbtn--secondary" aria-label="Back" onClick={() => (retake ? setStep({ kind: 'review' }) : cancelReady())}>
                <Icon name="back" size={30} /> Back
              </button>
            )}
            <button type="button" className="kbtn kbtn--hot" disabled={cameraLost} onClick={() => void shoot(retake ? [retake] : remaining, !!retake)}>
              <Icon name="camera" size={34} /> {retake ? 'Take it again' : continuing ? 'Continue' : 'I am ready'}
            </button>
          </div>
        )}
      </CameraScreen>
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
    if (pass) onExit();
    else if (!onlyChoice(templates ?? [], products ?? [])) setStep({ kind: 'choose' });
    else if (asksParty) setStep({ kind: 'party' });
    else onExit();
  }

  if (step.kind === 'done') {
    return (
      <DoneScreen
        sessionId={session.sessionId}
        shortCode={step.shortCode}
        previewUrl={step.previewUrl}
        printing={step.printing}
        delivery={step.delivery}
        clip={step.clip}
        name={values.customerName ?? ''}
        event={config.mode === 'event'}
        seconds={config.thankYouSeconds}
        onExit={onExit}
      />
    );
  }

  if (step.kind === 'check') {
    return (
      <CheckScreen
        session={session}
        previewUrl={step.previewUrl}
        quantity={quantity}
        onQuantity={(q) => {
          setQuantity(q);
          keepAlive();
        }}
        onBack={() => setStep({ kind: 'review' })}
        onConfirm={() => void finish()}
      />
    );
  }

  const here = templates?.find((t) => t.id === session.template.id);
  // The same print size when it is sold, and never more photo spots than photos taken. Own designs keep their design.
  const designs = here && !custom.own ? templates!.filter((t) => (!session.product || t.formatId === here.formatId) && t.photoSlots <= shots.length) : [];
  return (
    <Editor
      config={config}
      session={session}
      images={images}
      stickerImages={stickerImgs}
      stamp={stamp}
      photos={photos}
      custom={custom}
      values={values}
      arrangement={arrangement}
      designs={designs}
      retakesLeft={session.config.retakesAllowed ? Math.max(0, session.config.maxRetakes - retakesUsed) : 0}
      canUndo={history.current.past.length > 0}
      canRedo={history.current.next.length > 0}
      edit={edit}
      onUndo={() => travel('past', 'next')}
      onRedo={() => travel('next', 'past')}
      onRetake={(n) => void retake(n)}
      onDesign={(t) => void changeDesign(t)}
      onDone={() => {
        keepAlive();
        setStep({ kind: 'check', previewUrl: drawPrint(session, false).toDataURL('image/jpeg', 0.9) });
      }}
    />
  );
}
