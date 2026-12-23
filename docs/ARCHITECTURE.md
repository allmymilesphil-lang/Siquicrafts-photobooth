# Architecture

## Stack decision

| Need | Choice | Why |
|---|---|---|
| Desktop app that runs offline, fullscreen, with camera and printer access | **Electron 45** | Chromium gives reliable webcam access (getUserMedia), full kiosk mode, and native access for printers and camera SDKs. One codebase for Windows and macOS. |
| UI | **React 19 + TypeScript + Vite** | Large ecosystem, typed components, fast builds. The same React skills carry over to the future customer app (React Native or web). |
| Local database | **SQLite via Node's built-in `node:sqlite`** | Zero native compilation on booth computers (a common failure point with `better-sqlite3`), transactional, single file, easy backup. Wrapped in a tiny `Db` class so it can be swapped if needed. |
| Validation | **zod** | One schema validates data in the UI, at the IPC boundary and in services. The same schemas can be shared with the cloud API. |
| Cloud backend (Phase 4) | **Recommended: Supabase (Postgres + Storage + Auth)** | SiquiCrafts already uses Supabase for the badge-board website, so customers can have one account across products. Not connected yet; any costs will be discussed first. |

Alternatives considered: **Tauri** (smaller, but webcam/kiosk support depends on each OS webview and camera SDKs
are harder to bind), **a web app in a browser kiosk** (no reliable printer control or offline data), **better-sqlite3**
(fast, but needs native rebuilds per Electron version).

## Process model

```
┌──────────────────────── Electron main process (Node) ────────────────────────┐
│  services/   Auth · Events · Modes · Settings · Overview · Kiosk · Assets     │
│  db/         SQLite · migrations · repositories · sync outbox                 │
│  ipc/        router (validates channel, window, sign-in, role, input)        │
│  (later)     camera drivers · print drivers · sync worker · QR tokens         │
└───────────────▲───────────────────────────────────────▲──────────────────────┘
                │ contextBridge: invoke(channel, input)  │
     ┌──────────┴──────────┐                  ┌──────────┴──────────┐
     │ Admin window        │                  │ Kiosk window        │
     │ #/  dashboard       │                  │ #/kiosk  customers  │
     └─────────────────────┘                  └─────────────────────┘
```

- Both windows load the same renderer bundle but different routes.
- Windows have no Node access (`contextIsolation`, `sandbox`, no `nodeIntegration`, strict CSP, navigation and pop-ups blocked).
- Every call goes through one IPC channel and `src/main/ipc/router.ts`, which checks, in order:
  the channel exists, the calling window is allowed (`admin`, `kiosk`, `public`), an admin is signed in with the right
  permission, and the input matches its zod schema. The kiosk window can only read display config and submit the exit PIN.
- The signed-in admin lives only in main-process memory. The renderer never holds a token.
- Imported images are copied into the app-data folder, identified by file signature (not extension), deduplicated by
  SHA-256, and served to windows through a private `sqc-asset://` protocol by id. File paths never reach the renderer.

## Folder structure

```
src/
  shared/            Used by main, renderer and (later) the cloud API
    schemas/         zod schemas + types: events, settings, auth, booth, assets, printFormat, template
    render/          Pure layout geometry (fit, wrap, snap) shared by renderer and tests
    ipc/contract.ts  Every IPC channel: input schema, output type, audience, permission
    util/            Manila time, PHP money, error types
  main/              Electron main process
    db/              sqlite wrapper, migrations/, repositories/
    services/        Business rules, one service per area; container.ts wires them
    auth/            Password/PIN hashing (scrypt)
    ipc/             router.ts (security checks) and handlers.ts (channel → service)
    main.ts          Windows, protocol, connectivity check
  preload/           The only bridge exposed to web content
  renderer/
    design-system/   Tokens, components, icons, logo
    admin/           Dashboard shell, auth screens, pages; templates/ = library and visual editor
    rendering/       renderTemplate.ts: the ONE canvas renderer for editor, previews and test-print export
    kiosk/           Customer screens
    lib/api.ts       Typed client for the IPC contract
tests/
  unit/              Vitest: database, auth, events, modes, settings, IPC security, artwork import
  e2e/               Playwright drives the real Electron app
docs/
assets/brand/
```

## Adding a feature (pattern)

1. Add or extend a zod schema in `src/shared/schemas`.
2. Add a migration in `src/main/db/migrations` (never edit a released one).
3. Add a repository for SQL and a service for rules.
4. Register the channel in `src/shared/ipc/contract.ts` with its audience and permission, and its handler in `handlers.ts`.
5. Build UI with design-system components and call it through `api()`.
6. Add unit tests for the service and extend the e2e smoke test.

## Templates

- A template version's layout is JSON in **pixels at print resolution** (`src/shared/schemas/template.ts`).
  Layers draw bottom to top: `photo` (filled by capture order), `image` (artwork asset), `text` (static or bound to
  customer name, message, date, event name), `shape`.
- Saving always creates a new immutable version. Sessions (Phase 3) will record the version id.
- `renderTemplate.ts` draws the same layout for the editor canvas, previews and the full-resolution PNG, so what the
  admin sees is what prints. The print pipeline in Phase 4 should reuse it rather than re-implement drawing.
- Customers only ever see templates from `templates:available`: enabled, on an approved print size, and either
  assigned to the live event or public (Tourist Mode, or an event with none assigned).
  The booth also leaves out designs whose print size no product sells; the library says so (`src/shared/onBooth.ts`).
  Templates ticked for a group (Classic, Couple, Barkada, Family) come first for it, and no template is hidden.

## Touch without the mouse pointer (Mac)

macOS has one pointer, and touch drivers turn taps into clicks with it, so staff and a guest can't work at the same time.
With Devices → "Guests tap while you use the mouse", `native/touch-reader.c` holds the USB touchscreen for the booth and
prints its touches; `src/main/touch/directTouch.ts` sends them to the booth window as real touches (Chromium's
`Input.dispatchTouchEvent`), also while the admin is in front. It runs only while the booth screen is open, and gives the
touchscreen back when that closes. One finger. `npm run app:mac` compiles the reader with Apple's command line tools.
Off by default. The end-to-end test uses a stand-in for the reader: the reader itself can only be tried on a Mac.

## Photo sessions

- The kiosk starts a session only for a template returned by `templates:available` for the current mode.
- Photos are captured in the renderer (`src/renderer/camera/camera.ts`) and sent as JPEG; the final print is drawn by
  `renderTemplate.ts` and sent as PNG. `SessionService` checks image signatures, sizes, slot numbers, retake limits
  and the template's customer permissions before saving.
- Files are served to the app's windows as `sqc-asset://session/<file id>`; template artwork as `sqc-asset://asset/<id>`.
- Electron grants camera permission only for video, only to the app's own windows. Microphone is always refused.

### Guest screens

- `kiosk/session/SessionFlow.tsx` holds the order: who is in the photo (Tourist Mode only), design, camera, "Make it
  yours", "Happy with it?", thank you. Each step is its own component beside it. Sizes are in `em` from the screen
  (`kiosk.css`); colors come from the owner's settings through `guestTheme.ts`, darkened until white text is readable.
- The people on the design cards and pose ideas are drawings (`guestArt.ts`, `samplePrint.ts`), never guest photos.
- `kiosk:changeDesign` moves a session to another design on offer without retaking photos, if enough photos were taken.
- Zoom and position are saved per photo spot in `customization.crops` and applied by `panRect` in both the preview and
  the final render. `customization.brightness` is applied with the filter.
- A guest may order up to `MAX_QUANTITY` sets of a product. `sessions.quantity` multiplies the copies printed, and
  `price_centavos` holds the total.
- Pay first (`settings.kiosk.payFirst`, on by default): a session with a price starts with `sessions.pay_first = 1` and
  shows `PayScreen.tsx` before the camera. The main process refuses photos until `paid_at` is set, by the guest's pay QR
  (`kiosk:payCredits`) or by staff with the booth PIN (`kiosk:payStaff`). The Session Pass is never accepted as payment.
  The paid number of sets stays fixed. Hosted events and free products show no pay screen.
- A paid session is never thrown away by leaving or a timeout: it is offered again on the welcome screen, and staff
  confirm with the PIN. If it is abandoned after all, `refund_due` makes `SalesSyncService` give any credits back when
  the booth is online. `credits_tried` covers a payment whose answer got lost. Staff give back cash and GCash themselves.
- `kiosk:printState` reports the state of the session's own print jobs. "Sent" means the Mac accepted the job; the booth
  can't know that the paper came out, so the screen never says so.

### Interrupted sessions

- Photos are flushed to disk before they are recorded, and the database runs with `synchronous = FULL`, so a power cut
  loses at most the photo being taken. The guest's choices are saved as `sessions.progress_json` while they decide.
- `SessionService.interrupted()` finds an unfinished session, with photos or already paid, from the last 30 minutes in the current mode.
  The kiosk offers to continue it without showing any photo. After 60 minutes untouched it is abandoned and deleted.
- `useCameraWatch` notices an unplugged or frozen camera, pauses the countdown and reopens the same camera only.
- With a second screen, `placeAdmin` in `main.ts` keeps the admin window open on the screen without the booth. With one
  screen, or after the touchscreen is unplugged, the admin hides so guests never see it.
- `main.ts` reloads a crashed or frozen window, keeps the Mac awake while the kiosk is open, allows one running copy,
  and reopens the kiosk after an unclean stop (`booth_state.kiosk_open`).

## Backup and ready check

- `BackupService` writes to `<drive>/SiquiCrafts Booth Backup/<booth id>/`: a checked database copy, artwork, and photos
  only if the owner turns them on. `backup.json` is written last. Photos deleted on the booth leave the backup next run.
- Restoring copies into `restore-staging`; `applyPendingRestore` swaps it in at the next start, before the database
  opens, and keeps the replaced data in `before-restore-…`.
- `ReadyService` reports only what it can read. Paper is entered by staff; the booth subtracts the sheets it sent.

## Printing and products

- `ProductService` holds products and event products; `SessionService.start` requires a product when any is on sale,
  and the product's print size must match the template.
- `PrintService` owns printers, paper setups (`print_profiles`), routes (printer per size for `tourist` or an event)
  and a single-worker queue. The OS side is an injected `PrintBackend` (list printers, print one sheet) built in
  `main.ts`: a hidden window loads `sheetHtml()` from `src/main/printing/sheet.ts` and calls `webContents.print`
  silently with the paper size in microns. Unit tests use a fake backend.
- A job is marked "completed" (shown as "Sent to printer") when macOS accepts it; the app does not claim more.

## QR photo delivery

- `DeliveryService` creates a random token when a session finishes (QR shown at once), stores a JPEG share copy
  next to the session's photos, and uploads it through `CloudClient` (`src/main/cloud/`) in a single-worker queue
  with backoff. Only the token's SHA-256 leaves the booth. `SessionService.onPhotosDeleted` triggers removal online.
- The booth key is encrypted with Electron `safeStorage` (`SecretBox` in `main.ts`). Cloud calls use `net.fetch`.
- Cloud code lives in `cloud/` and is deployed separately (see cloud/README.md).

## Test hooks

End-to-end tests replace native dialogs with environment variables read in `main.ts`: `SQC_E2E_DIALOG_DIR`
(save dialogs write there), `SQC_E2E_PICK_FILE` and `SQC_E2E_PICK_TEMPLATE` (open dialogs return that file).
`SQC_E2E_FAKE_CAMERA=1` turns on Chromium's fake webcam. `SQC_E2E_PRINT_LOG=1` (with the dialog dir) lists one stand-in
printer and writes each sheet spec as `print-*.json` instead of printing. `SQC_E2E_CLOUD=1` lets the booth key be
stored without a keychain (Linux test machines); the tests run a local fake cloud (`tests/e2e/fakeCloud.mjs`).
`SQC_E2E_PICK_FOLDER` is the folder returned by folder dialogs (backup). They have no effect when unset.

## Time, money and language

- Timestamps are stored in UTC. Displayed times use **Asia/Manila** (`src/shared/util/time.ts`).
- Money will be stored as integer **centavos** and shown in **PHP** (`src/shared/util/money.ts`).
- UI text is English. Strings are kept in components for now; an i18n layer is planned before a second language.
