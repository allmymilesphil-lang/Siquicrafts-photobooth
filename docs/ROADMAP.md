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
- (Fixed in Phase 4a) Products can be assigned to events.
- QR delivery and retention settings are stored but have no effect until delivery exists.
- (Fixed 2026-12-22) Mac app: `Install or Update Booth.command` / `npm run app:mac` build "SiquiCrafts Photo Booth.app" into Applications with @electron/packager (ad hoc signed on the booth Mac, no Apple Developer ID). See docs/INSTALL-MAC.md.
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
- Text uses bundled fonts (Plus Jakarta Sans, Fraunces, Dancing Script, Bebas Neue); custom font upload is not built.

## Phase 3: Photo session with a webcam — done

- Devices page: webcam test with live preview and test photo, camera and resolution choice, macOS camera permission,
  booth screen choice (automatic second screen for the touchscreen), hide pointer for touch.
- Kiosk session: choose a design (skipped when only one), countdown, photos taken automatically, retakes within the
  configured limit, looks (filters the template allows), color presets, name and message on a built-in touch
  keyboard, optional date, live preview drawn by the shared template renderer. Looks are booth-wide
  (Settings → Kiosk → Photo filters).
- Island stickers (12 original vector stickers: add, drag, resize, turn, remove; max 12 per print) and a passport
  stamp with the place (or event name) and date, drawn into the final print. Settings → Kiosk.
- Stickers page: upload your own sticker packs (transparent PNG), turn packs on or off; guests see each pack as a tab.
- Final print rendered at full resolution (e.g. 600×1800 px for a 2×6 strip) and saved with the original photos.
  The number of photos comes from the chosen design.
- Sessions page (filters, session code search, details, Save print file, delete photos) and Photo Gallery.
- Privacy: photos are files in the app's data folder, served only to the app's own windows; customers who leave
  mid-session have their photos deleted; local retention (Settings, default 90 days) deletes old photos automatically;
  sessions left open by a crash are closed after 2 hours.
- Overview camera status from real tests only.
- Tests: 46 unit tests; end-to-end runs a full booth session with Chromium's fake camera.

### Known limitations

- Tested with Chromium's fake camera only. It still needs a real test on the MacBook's camera and the touchscreen.
- (Fixed in Phase 4a) Printing from the booth.
- Session file URLs are unguessable ids, but any window of the app could load one; fine for a single-booth app,
  revisit when a customer-facing web gallery exists (Phase 4).
- (Fixed in Phase 4a) "Auto print" now prints; copies come from the product, or "Prints per session" without products.

## Phase 4a: Printing and products — done

- Products and Packages: name, kind, print size, price in pesos (stored in centavos), copies; new products start off
  sale; badges and magnets cannot go on sale until a confirmed paper setup exists for their size. Nothing is seeded.
- Events choose their products (none = all active products) and their own printer per print size.
- Print Manager: printers from macOS, model detection (Epson L8050, Canon SELPHY CP1500), suggested paper setups,
  test print and "It printed right" confirmation, Tourist Mode printer per size, print queue with retry/cancel,
  duplicate protection, jobs left mid-print by a crash marked failed (never silently reprinted).
- Booth: customers pick a product (skipped when there is one or none), then a design on that product's size.
  With Auto print on, the print is sent when they finish; otherwise staff print from Sessions.
- Sessions: product and price, Print / Reprint with copies, the session's print jobs.
- Overview printer status from printers added here and the last list macOS gave.
- Tests: 56 unit tests; end-to-end adds products, a stand-in printer, test print, product choice and printing a session.

### Known limitations

- Not yet tested with the real L8050 or SELPHY. Each paper setup needs a real test print before customers use it.
- Real prices per product still to be entered by SiquiCrafts (the tests use DEMO prices).
- SELPHY postcard paper is 100×148 mm, slightly smaller than 4×6 in: strips are scaled about 3%, 4R is cropped.
- No payment handling: the booth shows prices; staff collect payment.

## Phase 4b: QR photo delivery — cloud part live (2026-12-20)

- Cloud part in `cloud/` (see cloud/README.md): private schema and bucket in the existing Supabase project, an Edge
  Function, and the website download page. Applied to the live project with SiquiCrafts' approval on 2026-12-20
  and checked there (upload, signed link, unknown code, bad key, public URL refused, owner sign-in required, removal).
- Booth: connect once with a SiquiCrafts owner account (key kept in the macOS Keychain); the thank-you screen shows a
  QR code at once; a JPEG copy of the print uploads in the background and waits while offline; links expire after
  7 days by default; deleting photos on the booth removes the online copy; 300 MB storage cap with warnings.
- Admin: QR and Photo Delivery page (connection, download page, storage use, recent links with QR and retry),
  QR status in session details, Overview row.
- Tests: 64 unit tests (a local fake cloud with the same routes); end-to-end connects, shows the QR, uploads and removes.

### Known limitations

- The full booth-to-phone path (owner sign-in from the booth, scanning with a real phone) still needs a test on the
  MacBook once the website page is live.
- Original photos are never uploaded in this version (only the finished print).
- Syncing events, settings and sales to the cloud is not built; it comes with the customer app.

## Phase 5: Customer app — built, cloud part live (2026-12-21)

Plan: https://claude.ai/artifact/Qy7uA6pUoxTQcz1YegWuht

- Web app (`src/web/booth`, built with `npm run build:web` into `cloud/website/booth.html` + `assets/booth/`): a
  Photo Booth section of the SiquiCrafts website. Guests pick a design, add island stickers, uploaded packs, the
  passport stamp, name, message and color, and get a Session Pass (QR + 6-character code, 7 days, kept on the phone).
  After the session the pass shows the photo and a download button. No accounts; nothing personal in the QR.
- Booth: admin Customer App page (app address, which designs and sticker packs are in the app, Publish). The welcome
  screen shows Scan Session Pass only once the app address is set and the booth is connected. The kiosk scans the
  pass QR with the camera (jsQR) or takes the typed code, loads the design (checked against the template's rules)
  and opens the camera; guests can still change everything before printing.
- Cloud: migration `20261221010000_photobooth_customer_app.sql` (catalogs, app assets with a 100 MB cap, passes) and
  new Edge Function routes. Applied to the live project with SiquiCrafts' approval on 2026-12-21 and checked there.
- Create my own (2026-12-21): guests can also build a design from scratch. They pick the photo layout of a published
  design, then a background (plain, fade, dots, stripes, gingham, waves), photo shape (square, rounded, oval), an
  optional photo frame and up to 3 lines of text in the 4 template fonts, plus stickers. Built-in colors, patterns
  and fonts only (no customer uploads). Stored on the pass as `own` (`src/shared/schemas/ownDesign.ts`); the booth
  turns it into a layout with `applyOwnDesign` (`src/shared/render/ownDesign.ts`), so photo slots, print size and
  product stay the same. Admin switch on the Customer App page (migration 009, on by default, needs Publish). The
  booth only accepts own designs from a Session Pass. No cloud change was needed.
- Tests: 78 unit tests; end-to-end publishes, designs on a phone-sized browser (also an own design), claims by code (wrong code refused)
  and links the photo to the pass (local fake cloud).

### Known limitations

- Pay at the booth only; no online payment.
- After-session edits are not built yet (the pass shows the printed photo).
- Uploaded sticker packs are only offered in the app when switched on; their licenses must allow app use.

## Phase 6

Future expansion.

## Moving clip (boomerang GIF) — done 2026-12-22

- After the photos (not on retakes) the kiosk counts down and records 16 small frames (400 px wide, about 2 seconds).
  When the print is saved they become a looping forward-and-back GIF with the guest's chosen look and the business name.
- Encoded in the kiosk window by `src/renderer/rendering/gif.ts` (own median-cut palette + LZW, no new package).
- Delivered with the photo through the same QR: saved as `clip.gif` next to `share.jpg` in the session folder and sent with the
  upload. The cloud stores it as `<delivery id>.gif` beside the photo, counts it in storage, removes it with the photo, and
  `/photo` returns `clipUrl`/`clipDownloadUrl`. The download page shows it under the photo.
- Only recorded when Photo Delivery is connected (it is digital only). Settings → Customer screen → Moving clip turns it off.
- A real-photo clip is about 1 to 1.5 MB, so online storage (300 MB cap, 7-day links) fills faster.
- Not shown in the admin Gallery yet.

## App print orders at the booth — 2026-12-22

- Admin → **App Print Orders** lists open own-photo strip orders from the SiquiCrafts app (order number, customer name, sheets, paid, status). Phone and email stay in Studio.
- **Print** downloads the customer's single 600×1800 strip through the booth's cloud connection (`/photobooth/print-orders/file`), saves it under the booth data folder (`print-orders/`), and queues it on the printer chosen for 2×6 strips in Tourist Mode, using that paper setup and fine-tune (SELPHY: 2 strips per postcard). One sheet per copy ordered. The order turns **Printing** in Studio.
- **Mark ready** sets the order to **Ready for pickup** in Studio. Payment, completing and cancelling stay in Studio.
- Cloud: three booth-key routes in the `photobooth` function (needs a redeploy). Any connected booth can see all open app print orders.

## Pay booth sessions with SiquiCrafts credits — 2026-12-22

- A guest who scanned their Session Pass (made while signed in) can pay from the prepaid credits on their account (topped up in SiquiCrafts Studio; 1 credit = ₱1; no transfers).
- Sessions detail: "Check guest's credits" shows their first name, balance and the session price; "Pay N credits" takes it. Staff ask the guest first.
- Cloud: photobooth function routes `/credits/balance`, `/credits/spend`, `/credits/refund` (booth key). Spending writes `public.sqc_credit_ledger` (ref_type `booth_session`, ref_id `<booth id>:<session id>`), under the same per-customer lock as the app, never below zero, charged once per session.
- Booth migration 012 adds `sessions.credits_centavos`; the local payment_method stays `other`, the app shows and syncs it as `credits`. Cloud migration `20261222080000_photobooth_sales_credits.sql` lets `photobooth.sales` store `credits`.
- "Give credits back" (or choosing another payment) refunds the credits first; needs the booth online.
- Not tested yet with a real customer account and the live cloud.

## Extra photos, pick and arrange — 2026-12-22

- Session setting "Photos to take" (Tourist Mode and each event; default 6, max 8, never fewer than the design's photo spots).
- "Make it yours": all photos shown with their spot number. Drag a photo on the strip onto another spot to swap them; tap a spot then a photo (or a photo then a spot) to put a spare photo in.
- Originals are stored by photo number (1 = first taken); `customization.arrangement` records which photo is in each spot (checked by the booth: one different photo per spot). No database migration.
- Not tested yet on the real touchscreen.

## Event Photo Booth Collection — in progress (booth software only)

Plan (approved 2026-12-23): 1 layouts and landscape printing, 2 categories and themes, 3 event setup and personalization,
4 booth flow and printing for events, 5 event dashboard. Never published to the customer app or website.

### Stage 1: layouts and landscape printing — 2026-12-23

- 19 event layouts in `src/shared/eventLayouts.ts` (8 landscape 4R, 7 portrait 4R, 4 strip): photo spots and a details area only,
  no artwork. Template Library → New template lists them under "Event layouts"; templates made from them start **private**,
  so guests see them only at events they are assigned to, and they cannot be published to the customer app.
- 4R landscape prints are turned to match the paper (`SheetSpec.rotate`, detected from the saved print). Before this they were
  cropped (SELPHY) or squeezed (exact size).
- No database migration.

Known limitations: landscape printing is not yet tested on the real SELPHY. Events still take the "Photos to take" number (extra
shots) and still show the "ARRIVED" passport stamp when it is on in Settings; both get event settings in stage 4.

### Stage 2: categories and themes — 2026-12-23

- Event Themes page (`src/renderer/admin/themes/`): 12 starting categories (add, rename, remove; events and themes of a removed one
  move to "Other Celebrations") and themes. Migration 015. `events.event_type` now holds a category id.
- A theme = cover image, paper and text color, font, and uploaded background, overlay and decoration per print format, or for one
  layout only. It holds no photo spots. `applyTheme.ts` puts it on an event layout; photo spots never move.
- Overlays and decorations must be transparent PNGs, and an overlay must have the shape of its format. Backgrounds of another shape
  are trimmed, never stretched. Uploads show in the preview before saving.
- Template Library → New template can use a theme with an event layout. No artwork is included; everything is uploaded.
- Booth only: themes are not part of the customer app catalog.

Known limitations: one decoration per format or layout; four built-in fonts.

### Stage 3: event setup and personalization — 2026-12-23

- Event page: "Names and message on prints" (bride, groom, celebrant, age, message; `events.details_json`) and "Print designs".
- A design = print format + event layout + theme (or none) + options (which words, font, size, colors, alignment, position, logo,
  artwork on/off). `composeDesign.ts` turns it into a layout, saved as a private, enabled template owned by one event
  (`event_designs`, migration 016). The booth screen, printing and reprints therefore needed no changes.
- Event designs are not listed in the Template Library and cannot be assigned to another event. A design changed in the Template
  Editor is marked and no longer updated by itself.
- Saving an event redoes only the designs whose print changes (`refreshDesigns`). A design keeps a copy of its theme's look, so
  editing or deleting a theme does not change it until the design is saved again.
- Text layers have an optional `autoFit`: long text shrinks to fit its box. The designer warns when text is under 5 pt.
- Duplicate copies details, designs, library templates, products and printers. `Db.transaction` calls may now be nested.

Known limitations: one logo per event. The words use the event date, not the day the photo is taken.

### Stage 4: booth flow and printing for events — 2026-12-23

- `events.booth_json` (migration 017, `eventBoothSchema`): photo count from the layout plus extra shots, or a fixed number; prints
  included (no product or price step, `sessionConfig.printQuantity` prints) or products; passport stamp on or off; public templates as
  a fallback or not. New events use `NEW_EVENT_BOOTH`. Events made before this version have `{}` and keep running as they did
  (`OLD_EVENT_BOOTH`).
- Cut guides per paper setup (`print_profiles.cut_guides`): dashed lines between prints on a sheet, or around a smaller print.
- Event page → Print designs → Print preview: the sheet from `sheetHtml` for the printer the event uses, and a full-size test print of
  the design with sample photos.

Known limitations: cut guides and the event test print are tested with the stand-in printer only, not yet on the SELPHY CP1500 or
Epson L8050. The event test print prints the saved design with sample photos, so filters and stickers are not part of it.

### Stage 5: event dashboard — 2026-12-23

- Events → Dashboard (`/events/:id/dashboard`, channels `events:dashboard` and `print:eventJobs`): sessions, prints and sheets sent,
  waiting and failed prints, sessions never sent to print, layouts used, session history, print history (reprint, retry, cancel) and
  gallery. Everything is filtered by the session's `event_id`; demo sessions and test prints do not count. No migration.
- "Layouts used" is read from the printed template version (`layoutIdOf`), so it stays right after a design is changed or removed.
- The Sessions and Gallery pages share their lists with the dashboard; the Gallery now has pages of 200.
- `tests/e2e/eventWorkflow.mjs` runs the whole workflow: create event, format, layout, upload artwork, personalize, capture, preview,
  print, dashboard, with a second event to prove they never mix.

Known limitations: a print counts once macOS accepts it; the booth cannot see paper or ink problems after that.
