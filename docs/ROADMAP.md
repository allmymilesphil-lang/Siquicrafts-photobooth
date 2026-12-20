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
- Templates and packages cannot be assigned to events until Phases 2 and 4.
- QR delivery and retention settings are stored but have no effect until delivery exists.
- There is no installer yet (packaging with electron-builder comes once the target OS is known).
- Kiosk lock (`kiosk: true`) is applied in production builds only, so development stays escapable.

## Phase 2: Template management — next

Template library and collections (Paliton Beach, Salagdoong Beach, Cambugahay Falls, Mystic Siquijor), artwork import,
versioned template config format, visual editor with photo placeholders, customer permissions, high-resolution rendering.
Needs from SiquiCrafts: print sizes you can produce, and any artwork already designed.

## Phases 3–6

See the project brief: kiosk capture flow and camera drivers (3); print manager, products, QR delivery and sync (4);
Session Pass and customer app APIs (5); future expansion (6).
