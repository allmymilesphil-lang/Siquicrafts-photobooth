# Hardware

## What SiquiCrafts has (December 2026)

| Part | Status |
|---|---|
| Booth computer | M1 MacBook Air (macOS, Apple Silicon) |
| Customer screen | Touchscreen monitor as a second screen (bought, not yet tested; model unknown) |
| Camera | Not chosen. The booth uses a **webcam** for now (the MacBook's built-in camera or a USB webcam) |
| Printer | Not chosen (Phase 4) |

Still useful to know later: the touchscreen's make and model, internet at the booth (Wi-Fi, mobile data, none),
and whether QR codes will be scanned with the booth camera or a USB scanner.

## Camera (Phase 3): webcam

- Opened through the operating system's camera support (browser media APIs inside Electron). No extra driver.
- **Devices** page: test the camera live, take a test photo (not saved), choose which camera and resolution
  (1920×1080 recommended; the camera delivers the closest size it supports, shown on the page).
- macOS asks once for camera permission. The Devices page shows the permission state and can ask for it.
  If it was refused: System Settings → Privacy & Security → Camera. A packaged app will need
  `NSCameraUsageDescription` in its Info.plist (added when the installer is built).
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

## Printer (Phase 4)

- `PrinterDriver`: list printers, supported media, print a file with copies, job status.
  Only paper sizes the printer reports and you approve are offered to customers.
- Until then: Sessions → open a session → **Save print file** (PNG at 300 dpi) and print it from the Mac.
