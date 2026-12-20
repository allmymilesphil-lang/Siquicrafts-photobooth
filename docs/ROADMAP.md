# Roadmap and status

## Phase 1: Application foundation — done

- Architecture, folder structure, typed IPC contract with security checks
- Local SQLite database with migrations, audit log and sync outbox
- SiquiCrafts design system from the official logo
- Admin authentication, roles, staff accounts, kiosk exit PIN
- Admin dashboard navigation (13 sections; future ones clearly marked with their phase)
- Overview, Launch Photo Booth, Events (full lifecycle), Settings
- Tourist Mode and Event Mode with live switching
- Customer kiosk welcome screen, inactivity reset, PIN-protected staff exit
- Tests: 25 unit tests, plus an end-to-end test that drives the real app (setup, events, modes, settings, kiosk, restart)

### Known limitations

- Start photo session and Scan Session Pass show "coming soon" screens.
- Internet status uses a quick check against Google's connectivity endpoint; behind a captive portal it may read online.
- Packages cannot be assigned to events until Phase 4 (templates can, since Phase 2).
- QR delivery and retention settings are stored but have no effect until delivery exists.
- There is no installer yet (packaging with electron-builder comes once the target OS is known).
- Kiosk lock (`kiosk: true`) is applied in production builds only, so development stays escapable.

## Phase 2: Template management — done

- Print sizes: 2×6 in photo strip (50.8×152.4 mm) and 4R (101.6×152.4 mm), both 300 dpi, approved. Other sizes (badges,
  magnets, custom) can be added but start **not approved**, so customers never see them until an administrator approves.
- Collections: Paliton Beach, Salagdoong Beach, Cambugahay Falls, Mystic Siquijor (editable, plus your own).
- Template data format `sqc-template@1` (pixel layout at print resolution; layers: photo, image, text, shape) with
  immutable versions, restore, duplicate, enable/disable/archive.
- Visual Template Editor: add photo placeholders, text, customer name, message, date, color blocks; import background,
  frame overlay, logo and decoration artwork (PNG/JPEG, low-resolution warning); move, resize, rotate, snap, grid,
  safe-area guides, layer order/lock/hide, undo/redo, keyboard nudging.
- Customer permissions per template: name and message editable or not, message length, date, color presets, allowed filters.
- Preview with sample photos and an exported full-resolution test print PNG made with the same renderer.
- Template files (`.sqctemplate.json`, `sqc-template-file@1`) for export/import between booths; images re-checked on import;
  unknown print sizes are imported as unapproved.
- Events choose their templates; Launch Photo Booth shows which templates customers can choose right now.
- Starter layouts contain placeholders and text only. No SiquiCrafts artwork yet: add it once designed.
- Tests: 37 unit tests; end-to-end tests now cover the Phase 1 flow plus the full template workflow.

### Known limitations

- Bleed is 0 mm and safe margin 3 mm as starting values; confirm both with a test print once the printer is chosen.
- Photo filters are stored as allowed choices but are applied in Phase 3, when real photos are captured.
- The number of photos per session in Settings is independent of the template's photo slots; Phase 3 will take
  the count from the template the customer picks.
- Text uses bundled fonts (Plus Jakarta Sans, Fraunces, Dancing Script, Bebas Neue); custom font upload is not built.

## Phases 3–6

See the project brief: kiosk capture flow and camera drivers (3); print manager, products, QR delivery and sync (4);
Session Pass and customer app APIs (5); future expansion (6).
