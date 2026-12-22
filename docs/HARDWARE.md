# Hardware

## What SiquiCrafts has (December 2026)

| Part | Status |
|---|---|
| Booth computer | M1 MacBook Air (macOS, Apple Silicon) |
| Customer screen | Touchscreen monitor as a second screen (bought, not yet tested; model unknown) |
| Camera | Not chosen. The booth uses a **webcam** for now (the MacBook's built-in camera or a USB webcam) |
| Printers | Epson EcoTank L8050 (A4 inkjet, borderless 4R) and Canon SELPHY CP1500 (dye-sub, 300 dpi, postcard 100×148 mm). The 2×6 strip printer is chosen per event and for Tourist Mode |

Still useful to know later: the touchscreen's make and model, internet at the booth (Wi-Fi, mobile data, none),
and whether QR codes will be scanned with the booth camera or a USB scanner.

## Camera (Phase 3): webcam

- Opened through the operating system's camera support (browser media APIs inside Electron). No extra driver.
- **Devices** page: test the camera live, take a test photo (not saved), choose which camera and resolution
  (1920×1080 recommended; the camera delivers the closest size it supports, shown on the page).
- macOS asks once for camera permission. The Devices page shows the permission state and can ask for it.
  If it was refused: System Settings → Privacy & Security → Camera. A packaged app will need
  `NSCameraUsageDescription` in its Info.plist (set by scripts/package-mac.mjs). The installed app asks for camera permission once
  on its own; after an update macOS may ask again because the app is signed ad hoc on the Mac.
- Camera status on Overview comes only from a real test or a real kiosk session since the app started.
- Saved photos are never mirrored; the live preview can be (Settings → session rules → Mirror preview).
- Automated tests use Chromium's built-in fake camera (`SQC_E2E_FAKE_CAMERA=1`, a moving test pattern). It is
  never used by the real booth and is not offered in the interface.
- **DSLR/mirrorless**: not supported. It needs the maker's SDK (e.g. Canon EDSDK) or a proven tool such as gPhoto2,
  and will only be marked supported after testing with the exact camera.

## Booth screen

- Devices → Booth screen: **Automatic** (default) opens the customer screen on a second screen when one is connected,
  otherwise on the MacBook screen. You can also pin the main screen or a specific screen.
- Many touchscreen monitors need the maker's macOS driver before touch works; without it the screen still works
  as a display and taps can be tested with the mouse. macOS shows no on-screen keyboard for touch monitors, so
  the booth has its own.
- "Hide the mouse pointer" is available for touch use.

## Printers (Phase 4a)

Printing uses the Mac's own printer drivers through Electron (`webContents.print`, silent, no dialog). Install each
printer in System Settings → Printers & Scanners first, then add it in **Print Manager**.

Suggested paper setups when a printer is added (all start **not confirmed**):

| Printer | Print size | Paper | Per sheet | Fit |
|---|---|---|---|---|
| Epson L8050 | 2×6 strip | 4R 101.6×152.4 mm, borderless | 2 (cut in half) | Exact |
| Epson L8050 | 4R | 4R 101.6×152.4 mm, borderless | 1 | Exact |
| Canon SELPHY CP1500 | 2×6 strip | Postcard 100×148 mm | 2 (cut in half) | Scale (about 3% smaller) |
| Canon SELPHY CP1500 | 4R | Postcard 100×148 mm | 1 | Crop (edges trimmed slightly) |

- 4R landscape designs (1800×1200) use the same 4R paper setup. The booth turns them a quarter turn to match the paper, without
  changing their proportions. Not yet printed on the real SELPHY or L8050.
- Every setup needs a **Test print** on the real printer, then **It printed right**. Changing a setup clears the confirmation.
- Borderless output may also need the borderless paper type chosen in the printer's macOS settings.
- "Sent to printer" means macOS accepted the job. The app cannot see paper jams or empty ink; check the printer.
- Untested with the real L8050 and SELPHY so far; the sizes above come from the makers' specifications.
- Automated tests use a stand-in printer (`SQC_E2E_PRINT_LOG`) that writes JSON instead of printing. It never appears in normal use.
