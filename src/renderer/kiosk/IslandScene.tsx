import { STICKERS, stickerDataUrl } from '@shared/stickers';

const DECOR = ['palm', 'hibiscus', 'hibiscus', 'turtle', 'coconut', 'starfish', 'hibiscus'];

/** The sun over a colorful sea, in the booth's or the event's colors. It fills its (positioned) parent. */
export function IslandScene({ decor }: { /** Palm, flowers and island friends around the edges. */ decor?: boolean }) {
  return (
    <>
      <div className="island__sun" aria-hidden />
      <svg className="island__sea" viewBox="0 0 1000 300" preserveAspectRatio="none" aria-hidden>
        <path d="M-20 60Q120 20 260 60T540 60T820 60T1120 60V300H-20Z" fill="var(--g-sea1)" />
        <path d="M-20 100Q100 70 220 100T460 100T700 100T940 100T1180 100V300H-20Z" fill="var(--g-sea2)" />
        <path d="M-20 160Q130 120 280 160T580 160T880 160T1180 160V300H-20Z" fill="var(--g-sea3)" />
        <path d="M-20 220Q110 190 240 220T500 220T760 220T1020 220T1280 220V300H-20Z" fill="var(--g-sea4)" />
      </svg>
      {decor &&
        DECOR.map((id, i) => (
          <img key={i} className={`island__decor island__decor--${i + 1}`} src={stickerDataUrl(STICKERS.find((s) => s.id === id)!)} alt="" draggable={false} aria-hidden />
        ))}
    </>
  );
}
