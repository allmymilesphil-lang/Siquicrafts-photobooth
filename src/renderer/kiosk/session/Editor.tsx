import { useState } from 'react';
import type { KioskConfig } from '@shared/schemas/booth';
import { MAX_BRIGHTNESS, MAX_ZOOM, type Customization, type KioskTemplate, type PlacedSticker, type StartedSession } from '@shared/schemas/session';
import { PHOTO_FILTER_LABEL } from '@shared/schemas/template';
import type { Pan } from '@shared/render/geometry';
import { MAX_STICKERS, STAMP_ID, STICKERS, stickerDataUrl } from '@shared/stickers';
import { Icon } from '../../design-system/Icon';
import type { Drawable, RenderValues } from '../../rendering/renderTemplate';
import { defaultStamp, fitSticker, type StampInfo, type StickerImages } from '../../rendering/stickers';
import { DesignPicture } from './ChooseScreens';
import { OnScreenKeyboard } from './OnScreenKeyboard';
import { LivePreview, PhotoThumb } from './LivePreview';

const TABS = ['Photos', 'Look', 'Stickers', 'Words', 'Design'] as const;
type Tab = (typeof TABS)[number];

/** Changes the guest's choices. Quick changes with the same tag (dragging, a slider, typing) count as one undo step. */
export type Edit = (change: (c: Customization) => Customization, tag?: string) => void;

/** "Make it yours": the live print on the left, one tab at a time on the right. */
export function Editor({
  config,
  session,
  images,
  stickerImages,
  stamp,
  photos,
  custom,
  values,
  arrangement,
  designs,
  retakesLeft,
  canUndo,
  canRedo,
  edit,
  onUndo,
  onRedo,
  onRetake,
  onDesign,
  onDone
}: {
  config: KioskConfig;
  session: StartedSession;
  images: Map<string, Drawable>;
  stickerImages: StickerImages;
  stamp: StampInfo;
  photos: Map<number, HTMLCanvasElement>;
  custom: Customization;
  values: RenderValues;
  /** Photo number in each photo spot, in capture order. */
  arrangement: number[];
  /** Designs these photos can move to, the current one included. */
  designs: KioskTemplate[];
  retakesLeft: number;
  canUndo: boolean;
  canRedo: boolean;
  edit: Edit;
  onUndo: () => void;
  onRedo: () => void;
  onRetake: (photo: number) => void;
  onDesign: (t: KioskTemplate) => void;
  onDone: () => void;
}) {
  const [tab, setTab] = useState<Tab>('Photos');
  const [selected, setSelected] = useState<number | null>(null);
  const [pickedSpot, setPickedSpot] = useState<number | null>(null);
  const [pickedShot, setPickedShot] = useState<number | null>(null);
  const [pack, setPack] = useState('island');
  const [typing, setTyping] = useState<'customerName' | 'personalMessage' | null>(null);

  const p = session.template.permissions;
  const layout = session.template.layout;
  const order = session.template.captureOrder;
  const shots = [...photos.keys()].sort((a, b) => a - b);

  const letGo = () => {
    setSelected(null);
    setPickedSpot(null);
    setPickedShot(null);
  };
  const open = (t: Tab) => {
    letGo();
    setTab(t);
  };

  /* ---------- Photos ---------- */
  /** Puts photo `shot` in spot position `j`; if that photo was already in another spot, the two swap. */
  const place = (shot: number, j: number) => {
    const k = arrangement.indexOf(shot);
    if (j < 0 || k === j) return;
    const arr = [...arrangement];
    if (k >= 0) arr[k] = arr[j]!;
    arr[j] = shot;
    edit((c) => ({ ...c, arrangement: arr }));
  };
  const tapSpot = (spot: number) => {
    setSelected(null);
    setTab('Photos');
    if (pickedShot !== null) {
      place(pickedShot, order.indexOf(spot));
      setPickedShot(null);
      setPickedSpot(null);
    } else setPickedSpot(pickedSpot === spot ? null : spot);
  };
  const tapShot = (shot: number) => {
    if (pickedSpot !== null) place(shot, order.indexOf(pickedSpot));
    else setPickedShot(pickedShot === shot ? null : shot);
  };
  const pickedPhoto = pickedSpot !== null ? arrangement[order.indexOf(pickedSpot)]! : pickedShot;
  const crop = custom.crops.find((x) => x.photo === pickedPhoto);
  const setCrop = (photo: number, pan: Pan) =>
    edit((c) => {
      const others = c.crops.filter((x) => x.photo !== photo);
      const same = pan.zoom === 1 && !pan.x && !pan.y;
      return { ...c, crops: same ? others : [...others, { photo, zoom: pan.zoom, x: pan.x, y: pan.y }] };
    }, `crop-${photo}`);

  /* ---------- Stickers ---------- */
  const stickerCount = custom.stickers.filter((s) => s.id !== STAMP_ID).length;
  const hasStamp = custom.stickers.some((s) => s.id === STAMP_ID);
  const add = (s: PlacedSticker) => {
    letGo();
    setSelected(custom.stickers.length);
    edit((c) => ({ ...c, stickers: [...c.stickers, s] }));
  };
  const addSticker = (id: string) => {
    if (stickerCount >= MAX_STICKERS) return;
    // Each new sticker lands a little lower than the last so they don't stack exactly.
    const y = layout.heightPx * (0.2 + (stickerCount % 6) * 0.12);
    add({ id, x: Math.round(layout.widthPx / 2), y: Math.round(y), size: Math.round(Math.min(layout.widthPx, layout.heightPx) * 0.3), rotation: 0 });
  };
  const changeSticker = (i: number, change: (s: PlacedSticker) => PlacedSticker, tag?: string) =>
    edit((c) => ({ ...c, stickers: c.stickers.map((s, k) => (k === i ? fitSticker(change(s), layout) : s)) }), tag);
  const sticker = selected !== null ? custom.stickers[selected] : undefined;
  const packStickers =
    config.stickerPacks.find((pk) => pk.id === pack)?.stickers ?? STICKERS.map((st) => ({ key: st.id, name: st.name, url: stickerDataUrl(st) }));

  const tabs = TABS.filter(
    (t) =>
      t === 'Photos' ||
      t === 'Look' ||
      (t === 'Stickers' && (config.stickersEnabled || config.passportStamp)) ||
      (t === 'Words' && (p.customerName === 'editable' || p.personalMessage === 'editable' || p.date === 'optional')) ||
      (t === 'Design' && designs.length > 1)
  );
  const tip = sticker
    ? 'Drag to move. Pinch, or drag the pink corner, to resize and turn.'
    : pickedSpot !== null
      ? 'Drag to move the photo. Pinch to zoom.'
      : 'Tap a photo to zoom or change it. Drag it to another spot to swap.';

  return (
    <div className="ks ks--split ks--review">
      <div className="review__preview">
        <div className="review__bar">
          <button type="button" className="ks__back" aria-label="Undo" disabled={!canUndo} onClick={() => (letGo(), onUndo())}>
            <Icon name="undo" size={30} />
          </button>
          <button type="button" className="ks__back" aria-label="Redo" disabled={!canRedo} onClick={() => (letGo(), onRedo())}>
            <Icon name="redo" size={30} />
          </button>
          <span className="ks__note">{tip}</span>
        </div>
        <LivePreview
          session={session}
          images={images}
          photos={photos}
          arrangement={arrangement}
          pickedSpot={pickedSpot}
          onSpotTap={tapSpot}
          onSpotSwap={(a, b) => {
            place(arrangement[order.indexOf(a)]!, order.indexOf(b));
            letGo();
          }}
          crops={custom.crops}
          onCrop={setCrop}
          filter={custom.filter}
          brightness={custom.brightness}
          values={values}
          stickers={custom.stickers}
          stickerImages={stickerImages}
          stamp={stamp}
          selected={selected}
          onSelect={(i) => {
            setSelected(i);
            if (i === null) return;
            setPickedSpot(null);
            setPickedShot(null);
            setTab('Stickers');
          }}
          onChange={(i, patch) => changeSticker(i, (s) => ({ ...s, ...patch }), `sticker-${i}`)}
        />
      </div>
      <div className="review__side">
        <h1 className="ks__title">Make it yours</h1>
        <div className="gtabs" role="tablist">
          {tabs.map((t) => (
            <button key={t} type="button" role="tab" aria-selected={t === tab} onClick={() => open(t)}>
              {t}
            </button>
          ))}
        </div>
        <div className="review__pane" role="tabpanel">
          {tab === 'Photos' && (
            <>
              <p className="ks__note" aria-live="polite">
                {pickedSpot !== null
                  ? `Spot ${order.indexOf(pickedSpot) + 1} is picked. Tap another photo to use it there.`
                  : pickedShot !== null
                    ? 'Now tap the spot on your print where this photo goes.'
                    : 'Tap a photo on your print to zoom in or change it.'}
              </p>
              {pickedPhoto !== null && (
                <div className="review__tools">
                  {pickedSpot !== null && (
                    <label className="slider">
                      Zoom
                      <input
                        type="range"
                        min={1}
                        max={MAX_ZOOM}
                        step={0.05}
                        value={crop?.zoom ?? 1}
                        onChange={(e) => setCrop(pickedPhoto, { x: crop?.x ?? 0, y: crop?.y ?? 0, zoom: Number(e.target.value) })}
                      />
                    </label>
                  )}
                  <div className="chips">
                    {retakesLeft > 0 && (
                      <button type="button" className="chip" onClick={() => onRetake(pickedPhoto)}>
                        <Icon name="restore" size={20} /> Retake this photo ({retakesLeft} left)
                      </button>
                    )}
                    <button type="button" className="chip" onClick={letGo}>
                      Done
                    </button>
                  </div>
                </div>
              )}
              <div className="tiles" role="group" aria-label="Your photos">
                {shots.map((i) => {
                  const pos = arrangement.indexOf(i);
                  return (
                    <button
                      key={i}
                      type="button"
                      className={`tile${pos >= 0 ? '' : ' is-spare'}`}
                      aria-label={pos >= 0 ? `Photo ${i}, in spot ${pos + 1}` : `Photo ${i}, not used`}
                      aria-pressed={pickedPhoto === i}
                      onClick={() => tapShot(i)}
                    >
                      <PhotoThumb canvas={photos.get(i)} filter={custom.filter} brightness={custom.brightness} />
                      {pos >= 0 && <span className="tile__badge">{pos + 1}</span>}
                    </button>
                  );
                })}
              </div>
            </>
          )}

          {tab === 'Look' && (
            <>
              <div className="tiles" role="group" aria-label="Look">
                {p.filters.map((f) => (
                  <button key={f} type="button" className="tile" aria-pressed={custom.filter === f} onClick={() => edit((c) => ({ ...c, filter: f }))}>
                    <PhotoThumb canvas={photos.get(arrangement[0]!)} filter={f} brightness={custom.brightness} />
                    <span className="tile__name">{PHOTO_FILTER_LABEL[f]}</span>
                  </button>
                ))}
              </div>
              <label className="slider">
                Brightness
                <input
                  type="range"
                  min={-MAX_BRIGHTNESS}
                  max={MAX_BRIGHTNESS}
                  step={5}
                  value={custom.brightness}
                  onChange={(e) => {
                    const brightness = Number(e.target.value);
                    edit((c) => ({ ...c, brightness }), 'brightness');
                  }}
                />
              </label>
              {p.colors === 'presets' && p.colorPresets.length > 1 && (
                <div className="slider">
                  Color
                  <div className="chips" role="group" aria-label="Color">
                    {p.colorPresets.map((color) => (
                      <button key={color} type="button" className="gswatch" style={{ background: color }} aria-label={`Color ${color}`} aria-pressed={custom.color === color} onClick={() => edit((c) => ({ ...c, color }))} />
                    ))}
                  </div>
                </div>
              )}
            </>
          )}

          {tab === 'Stickers' && (
            <>
              {sticker && selected !== null ? (
                <div className="chips" role="group" aria-label="Selected sticker">
                  <button type="button" className="chip" onClick={() => changeSticker(selected, (s) => ({ ...s, size: s.size * 1.2 }))}>
                    Bigger
                  </button>
                  <button type="button" className="chip" onClick={() => changeSticker(selected, (s) => ({ ...s, size: s.size / 1.2 }))}>
                    Smaller
                  </button>
                  <button type="button" className="chip" onClick={() => changeSticker(selected, (s) => ({ ...s, rotation: s.rotation + 15 }))}>
                    Turn
                  </button>
                  <button
                    type="button"
                    className="chip"
                    onClick={() => {
                      edit((c) => ({ ...c, stickers: c.stickers.filter((_, i) => i !== selected) }));
                      setSelected(null);
                    }}
                  >
                    Remove
                  </button>
                  <button type="button" className="chip" onClick={() => setSelected(null)}>
                    Looks good
                  </button>
                </div>
              ) : (
                <p className="ks__note">{stickerCount >= MAX_STICKERS ? "That's the most stickers for one print." : 'Tap to add. Drag on the print to move.'}</p>
              )}
              {config.stickersEnabled && config.stickerPacks.length > 0 && (
                <div className="chips" role="group" aria-label="Sticker packs">
                  {[{ id: 'island', name: 'Island' }, ...config.stickerPacks].map((pk) => (
                    <button key={pk.id} type="button" className="chip" aria-pressed={pack === pk.id} onClick={() => setPack(pk.id)}>
                      {pk.name}
                    </button>
                  ))}
                </div>
              )}
              <div className="tiles tiles--stickers" role="group" aria-label="Stickers">
                {config.stickersEnabled &&
                  packStickers.map((st) => (
                    <button key={st.key} type="button" className="tile" aria-label={`Add ${st.name} sticker`} disabled={stickerCount >= MAX_STICKERS || !stickerImages.has(st.key)} onClick={() => addSticker(st.key)}>
                      <img src={st.url} alt="" draggable={false} />
                    </button>
                  ))}
                {config.passportStamp && !hasStamp && (
                  <button type="button" className="tile" aria-label="Add passport stamp" onClick={() => add(defaultStamp(layout))}>
                    <span className="tile__name">Stamp</span>
                  </button>
                )}
              </div>
            </>
          )}

          {tab === 'Words' && (
            <>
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
              {p.date === 'optional' && (
                <button type="button" className="chip" aria-pressed={custom.showDate} onClick={() => edit((c) => ({ ...c, showDate: !c.showDate }))}>
                  {custom.showDate ? 'The date is on your print' : 'Add the date'}
                </button>
              )}
            </>
          )}

          {tab === 'Design' && (
            <>
              <p className="ks__note">Your photos, stickers and words move to the new design.</p>
              <div className="tiles" role="group" aria-label="Designs">
                {designs.map((t) => (
                  <button key={t.id} type="button" className="tile tile--design" aria-pressed={t.id === session.template.id} onClick={() => t.id !== session.template.id && onDesign(t)}>
                    <DesignPicture template={t} party={custom.party} />
                    <span className="tile__name">{t.name}</span>
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
        <button type="button" className="kbtn kbtn--hot" onClick={onDone}>
          <Icon name="check" size={30} /> See my print
        </button>
      </div>
      {typing && (
        <OnScreenKeyboard
          label={typing === 'customerName' ? 'Your name' : 'Your message'}
          value={custom[typing]}
          maxLength={typing === 'customerName' ? 40 : p.personalMessageMaxLength}
          onChange={(v) => edit((c) => ({ ...c, [typing]: v }), typing)}
          onDone={() => setTyping(null)}
        />
      )}
    </div>
  );
}
