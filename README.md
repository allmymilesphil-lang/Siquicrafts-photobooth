# SiquiCrafts Photo Booth

Offline-first desktop photo booth software and admin dashboard for **SiquiCrafts**, Siquijor, Philippines.

This repository holds the booth computer's application: a private admin dashboard and a separate fullscreen
customer kiosk. It is built so a cloud backend and the future SiquiCrafts customer app can connect later
without rebuilding it.

> **Status: Phase 4b (QR photo delivery) complete; the cloud part is live, the website page is waiting to be published.** See [docs/ROADMAP.md](docs/ROADMAP.md).

## What works today

- First-run owner setup, admin sign-in with lockout, staff accounts with roles (owner, manager, operator)
- Overview built only from real data: mode, live event, booth screen state, sessions, print jobs, pending uploads, internet check
- Tourist Mode and Event Mode, switchable from the dashboard; the booth screen updates live
- Events: create, edit, duplicate, activate/deactivate, archive/restore, branding colors, welcome artwork and logo import (PNG/JPEG), session rules, QR delivery and retention settings, operating schedule, live welcome-screen preview
- Settings: business and booth, Tourist Mode, kiosk behavior and exit PIN, delivery and retention defaults, storage info, language and region, administrator access
- Customer kiosk: fullscreen welcome screen with **Start photo session** and **Scan Session Pass** (coming with the customer app), inactivity reset, privacy notice, hidden staff exit (tap the top-left corner 5 times, or press Ctrl+Shift+E / Cmd+Shift+E on a Mac, then enter the PIN; "Forgot PIN?" lets the owner sign in instead). The OS-level window lock only applies in the installed app (double-click `Install or Update Booth.command`, see docs/INSTALL-MAC.md); from `npm start` the booth is fullscreen but Cmd+Tab still works
- Template Library: collections, approved print sizes (2×6 strip and 4R), search and status filters, duplicate, archive, export/import template files
- Visual Template Editor: photo placeholders, text and customer fields, artwork import, move/resize/rotate with snapping, layers, undo/redo, customer permissions, versions with restore, preview and full-resolution test-print PNG
- Events choose their templates; the Launch page shows which templates customers can choose
- Photo sessions on the booth screen with a webcam: choose a design, countdown, retakes, looks, name and message on a touch keyboard, full-resolution print saved on the booth
- Devices (camera test, booth screen choice), Sessions (details, Save print file, delete photos) and Photo Gallery
- Products and Packages with prices in pesos, Print Manager (Epson L8050 and Canon SELPHY CP1500 paper setups, test prints, queue with retry), printer and products per event, product choice on the booth, print and reprint from Sessions
- QR photo delivery: QR code on the thank-you screen, background upload that waits while offline, expiring private links, website download page (cloud part in `cloud/`)
- Every change is written to a local sync queue so it can upload once a cloud backend exists

## Requirements

- Node.js 22.12 or newer (for development only; the packaged app bundles its own runtime)
- Windows, macOS or Linux. Hardware has not been chosen yet; see [docs/HARDWARE.md](docs/HARDWARE.md)

## Commands

```bash
npm install          # install dependencies
npm run dev          # run the app with hot reload
npm start            # build and run the production build
npm run app:mac      # on the booth Mac: build the installed app into Applications (see docs/INSTALL-MAC.md)
npm test             # unit tests (database, services, security rules)
npm run test:e2e     # build, then drive the real app end to end and save screenshots
npm run typecheck    # TypeScript checks
```

On Linux without a display, run the end-to-end test as `xvfb-run -a npm run test:e2e`.

Data is stored in the operating system's app-data folder (shown under **Settings → Storage and sync**).

## Documentation

| Document | What it covers |
|---|---|
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Stack decision, process model, folder structure, security model |
| [docs/DATABASE.md](docs/DATABASE.md) | Current schema and the planned tables for later phases |
| [docs/DESIGN_SYSTEM.md](docs/DESIGN_SYSTEM.md) | Colors, type, components, kiosk guidelines |
| [docs/INTEGRATION.md](docs/INTEGRATION.md) | Cloud sync, QR tokens, Session Pass and customer app foundations |
| [docs/HARDWARE.md](docs/HARDWARE.md) | Hardware questions and the camera/printer driver plan |
| [docs/ROADMAP.md](docs/ROADMAP.md) | Phase status, known limitations, next steps |

## Brand assets

`assets/brand/siquicrafts-logo-official.png` is the official logo supplied by SiquiCrafts. The transparent and
"mark" versions next to it are cut-outs made from that file for use on screen. No other artwork in this
repository is official SiquiCrafts design.
