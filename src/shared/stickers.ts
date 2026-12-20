/**
 * Island sticker set: original SiquiCrafts vector art (drawn for this app, no third-party artwork).
 * Each sticker is a square SVG (viewBox 0 0 100 100) that the renderer draws at any size, so prints stay sharp.
 * The passport stamp is not in this list: it is drawn by the renderer with the place name and date.
 */
export interface StickerDef {
  id: string;
  name: string;
  svg: string;
}

const svg = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${body}</svg>`;
const OUTLINE = 'stroke="#ffffff" stroke-width="5" paint-order="stroke" stroke-linejoin="round"';

export const STICKERS: StickerDef[] = [
  {
    id: 'hibiscus',
    name: 'Hibiscus',
    svg: svg(`<g ${OUTLINE}>
      ${[0, 72, 144, 216, 288].map((a) => `<ellipse cx="50" cy="28" rx="17" ry="24" fill="#E8336D" transform="rotate(${a} 50 50)"/>`).join('')}
      </g>
      ${[0, 72, 144, 216, 288].map((a) => `<path d="M50 50 L50 18" stroke="#B5164C" stroke-width="2" transform="rotate(${a} 50 50)"/>`).join('')}
      <circle cx="50" cy="50" r="8" fill="#FFD23F"/>
      <path d="M50 50 Q62 36 70 22" stroke="#FFD23F" stroke-width="3" fill="none" stroke-linecap="round"/>
      ${[[70, 22], [66, 18], [74, 25]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="3" fill="#F7931E"/>`).join('')}`)
  },
  {
    id: 'palm',
    name: 'Palm tree',
    svg: svg(`<g ${OUTLINE}>
      <path d="M48 95 Q44 70 52 40" stroke="#8B5A2B" stroke-width="9" fill="none" stroke-linecap="round"/>
      <path d="M52 40 Q30 22 8 34 Q30 30 52 42Z" fill="#1FA35C"/>
      <path d="M52 40 Q74 20 94 32 Q72 30 52 42Z" fill="#1FA35C"/>
      <path d="M52 40 Q40 10 22 8 Q42 18 52 42Z" fill="#27B868"/>
      <path d="M52 40 Q66 10 84 10 Q64 20 52 42Z" fill="#27B868"/>
      <path d="M52 40 Q30 46 20 64 Q36 48 52 42Z" fill="#168A4C"/>
      <path d="M52 40 Q74 46 82 64 Q68 48 52 42Z" fill="#168A4C"/>
      </g>
      <circle cx="47" cy="45" r="5" fill="#6B4423"/><circle cx="56" cy="46" r="5" fill="#6B4423"/>`)
  },
  {
    id: 'turtle',
    name: 'Sea turtle',
    svg: svg(`<g ${OUTLINE}>
      <ellipse cx="50" cy="14" rx="10" ry="12" fill="#5CC08A"/>
      <ellipse cx="24" cy="34" rx="16" ry="8" fill="#5CC08A" transform="rotate(-35 24 34)"/>
      <ellipse cx="76" cy="34" rx="16" ry="8" fill="#5CC08A" transform="rotate(35 76 34)"/>
      <ellipse cx="30" cy="76" rx="12" ry="6" fill="#5CC08A" transform="rotate(35 30 76)"/>
      <ellipse cx="70" cy="76" rx="12" ry="6" fill="#5CC08A" transform="rotate(-35 70 76)"/>
      <ellipse cx="50" cy="52" rx="27" ry="32" fill="#0F8A73"/>
      </g>
      <path d="M50 28 L62 40 L58 58 L42 58 L38 40Z M50 28 L50 20 M62 40 L74 38 M38 40 L26 38 M58 58 L66 72 M42 58 L34 72 M50 82 L50 70 M42 58 L50 70 L58 58" stroke="#7FE0B4" stroke-width="2.5" fill="none" stroke-linejoin="round"/>
      <circle cx="46" cy="10" r="1.8" fill="#073B33"/><circle cx="54" cy="10" r="1.8" fill="#073B33"/>`)
  },
  {
    id: 'sun',
    name: 'Island sun',
    svg: svg(`<g ${OUTLINE}>
      ${Array.from({ length: 12 }, (_, i) => `<path d="M50 4 L55 18 L45 18Z" fill="#F7931E" transform="rotate(${i * 30} 50 50)"/>`).join('')}
      <circle cx="50" cy="50" r="28" fill="#FFC93C"/>
      </g>
      <circle cx="41" cy="46" r="3" fill="#7A3E00"/><circle cx="59" cy="46" r="3" fill="#7A3E00"/>
      <path d="M40 57 Q50 66 60 57" stroke="#7A3E00" stroke-width="3" fill="none" stroke-linecap="round"/>
      <circle cx="35" cy="56" r="4" fill="#F59E8B" opacity="0.8"/><circle cx="65" cy="56" r="4" fill="#F59E8B" opacity="0.8"/>`)
  },
  {
    id: 'fireflies',
    name: 'Fireflies',
    svg: svg(`${[[30, 30, 11], [68, 22, 8], [58, 62, 13], [22, 72, 7], [82, 56, 6]]
      .map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r! * 1.9}" fill="#FFF27A" opacity="0.35"/><circle cx="${x}" cy="${y}" r="${r}" fill="#FFE94D"/><circle cx="${x}" cy="${y}" r="${r! * 0.45}" fill="#FFFFFF"/>`)
      .join('')}
      <path d="M78 80 L81 87 L88 90 L81 93 L78 100 L75 93 L68 90 L75 87Z" fill="#FFE94D"/>`)
  },
  {
    id: 'wave',
    name: 'Wave',
    svg: svg(`<g ${OUTLINE}>
      <path d="M6 82 Q10 40 46 30 Q78 22 90 46 Q72 36 58 46 Q48 54 56 66 Q64 76 80 70 Q70 90 40 90 L6 90Z" fill="#1E9BD7"/>
      </g>
      <path d="M58 46 Q48 54 56 66 Q64 76 80 70" stroke="#BDEBFF" stroke-width="4" fill="none" stroke-linecap="round"/>
      <path d="M14 74 Q22 54 40 46" stroke="#7FD3F7" stroke-width="3" fill="none" stroke-linecap="round"/>`)
  },
  {
    id: 'coconut',
    name: 'Coconut drink',
    svg: svg(`<g ${OUTLINE}>
      <path d="M22 54 Q22 90 50 90 Q78 90 78 54Z" fill="#7B4A26"/>
      <ellipse cx="50" cy="54" rx="28" ry="9" fill="#FFF8E8"/>
      </g>
      <path d="M58 52 L72 12" stroke="#E8336D" stroke-width="4" stroke-linecap="round"/>
      <path d="M30 34 Q44 16 60 30Z" fill="#03AE9E" stroke="#ffffff" stroke-width="2"/>
      <path d="M44 30 L48 54" stroke="#ffffff" stroke-width="2.5"/>
      <circle cx="36" cy="72" r="3" fill="#5A341A"/><circle cx="50" cy="78" r="3" fill="#5A341A"/><circle cx="64" cy="72" r="3" fill="#5A341A"/>`)
  },
  {
    id: 'starfish',
    name: 'Starfish',
    svg: svg(`<g ${OUTLINE}>
      <path d="M50 6 Q56 34 62 38 Q90 36 92 40 Q70 56 68 62 Q78 90 74 94 Q54 76 50 76 Q46 76 26 94 Q22 90 32 62 Q30 56 8 40 Q10 36 38 38 Q44 34 50 6Z" fill="#F7931E"/>
      </g>
      ${[[50, 24], [50, 40], [50, 56], [76, 44], [64, 50], [24, 44], [36, 50], [66, 80], [60, 66], [34, 80], [40, 66]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="2.6" fill="#FFD9A8"/>`).join('')}`)
  },
  {
    id: 'heart',
    name: 'Heart',
    svg: svg(`<g ${OUTLINE}>
      <path d="M50 88 Q10 60 10 36 Q10 14 30 14 Q44 14 50 28 Q56 14 70 14 Q90 14 90 36 Q90 60 50 88Z" fill="#EC3F7C"/>
      </g>
      <path d="M26 30 Q28 22 36 22" stroke="#FFB3CD" stroke-width="5" fill="none" stroke-linecap="round"/>`)
  },
  {
    id: 'shades',
    name: 'Sunglasses',
    svg: svg(`<g ${OUTLINE}>
      <path d="M6 38 L94 38 L94 44 L88 44 Q86 66 68 66 Q54 66 54 48 L46 48 Q46 66 32 66 Q14 66 12 44 L6 44Z" fill="#1B1B2F"/>
      </g>
      <path d="M20 46 L30 46 M62 46 L74 46" stroke="#5EC8F2" stroke-width="4" stroke-linecap="round"/>`)
  },
  {
    id: 'siquijor-badge',
    name: 'Siquijor badge',
    svg: svg(`<g ${OUTLINE}>
      <rect x="4" y="30" width="92" height="40" rx="20" fill="#03AE9E"/>
      </g>
      <text x="50" y="57" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-weight="900" font-size="14.5" letter-spacing="1" fill="#ffffff">SIQUIJOR</text>`)
  },
  {
    id: 'salamat',
    name: 'Salamat bubble',
    svg: svg(`<g ${OUTLINE}>
      <path d="M8 20 Q8 10 18 10 L82 10 Q92 10 92 20 L92 58 Q92 68 82 68 L40 68 L22 86 L26 68 L18 68 Q8 68 8 58Z" fill="#FFFFFF" stroke="#F7931E"/>
      </g>
      <path d="M8 20 Q8 10 18 10 L82 10 Q92 10 92 20 L92 58 Q92 68 82 68 L40 68 L22 86 L26 68 L18 68 Q8 68 8 58Z" fill="none" stroke="#F7931E" stroke-width="3"/>
      <text x="50" y="46" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-weight="900" font-size="19" fill="#E8336D">Salamat!</text>`)
  }
];

export const STICKER_IDS = STICKERS.map((s) => s.id) as [string, ...string[]];
/** The passport stamp's id in a customer's sticker list. */
export const STAMP_ID = 'passport-stamp';
export const MAX_STICKERS = 12;

export function stickerDataUrl(s: StickerDef): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(s.svg)}`;
}
