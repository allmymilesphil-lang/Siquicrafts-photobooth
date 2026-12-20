# SiquiCrafts design system

Source: `src/renderer/design-system/` (`tokens.css`, `components.css`, `components/index.tsx`, `Icon.tsx`, `Logo.tsx`).

## Color

Sampled from the official logo. Bright colors are used for accents and fills; darker "ink" shades are used for text and
buttons so they meet WCAG AA contrast on light backgrounds.

| Token | Hex | Use |
|---|---|---|
| `--sqc-teal` / `--sqc-teal-ink` | #03AE9E / #00756A | Primary brand, primary buttons, active navigation, Tourist Mode |
| `--sqc-ocean` / `-ink` | #027EA7 / #015F7F | Focus rings, info |
| `--sqc-wave` | #02C7D2 | Decorative |
| `--sqc-sunset` / `-ink` | #F7931E / #B45F00 | Call to action (Launch), eyebrow labels, warnings |
| `--sqc-gold` | #FEC104 | Sun glow accents |
| `--sqc-coral` / `-ink` | #EC3F7C / #B8235A | Event Mode, live badges |
| `--sqc-palm` / `-ink` | #76B802 / #3F7A00 | Success, online |
| `--sqc-navy` | #00265C | Text |
| `--sqc-cream` | #FFF9F0 | App background (coconut cream) |
| `--sqc-sand` | #F3E6CF | Borders, muted surfaces (warm sand) |

## Type

- **Fraunces** (display serif) for page titles, big numbers and kiosk headlines: warm, crafted, nostalgic.
- **Plus Jakarta Sans** (sans) for everything else: friendly and very legible on touchscreens.
- Both are bundled with the app (no internet needed).

## Components

Button (primary, secondary, ghost, sunset, danger; sm, lg), Card, Field, TextField, TextAreaField, SelectField,
NumberField (clamped), ColorField, Toggle (switch), Segmented, Tabs, Badge, Stat, Alert, EmptyState, Modal, Toast, Spinner, Icon.

## Rules

- Admin touch targets are at least 44 px; kiosk targets at least 88 px.
- Clean cream backgrounds with one soft sun glow and one wave line. No busy tropical clip-art.
- Never show a number that is not computed from real data. Features that are not built say so plainly.
- Kiosk text sizes scale with the screen (container units), so the same screen works on 10" to 32" displays.
