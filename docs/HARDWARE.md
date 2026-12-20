# Hardware

No hardware has been chosen or tested yet. The app reports camera and printer as **Not set up**.

## Questions for SiquiCrafts (needed before Phase 3)

1. Booth computer: Windows or macOS? Model, RAM and storage?
2. Screen: size, resolution, and is it a touchscreen?
3. Camera: webcam model, or DSLR/mirrorless make and model?
4. Printer: make and model (e.g. dye-sublimation), paper sizes and finishes you stock (2×6 strips, 4R, square)?
5. Internet at the booth: Wi-Fi, mobile data, or often none?
6. QR scanning: use the booth camera, or a separate USB scanner?

## Driver plan

- `CameraDriver` interface (Phase 3): list devices, start preview, capture full resolution, report connection, reconnect.
  First implementations: **simulated camera** (for development and demos, clearly labeled) and **webcam** (getUserMedia).
  DSLR/mirrorless only through each manufacturer's SDK or a proven tool (e.g. Canon EDSDK, gPhoto2), and only marked supported after testing with your exact model.
- `PrinterDriver` interface (Phase 4): list printers, supported media, print a file with copies, job status.
  Only paper sizes the printer reports and you approve are offered to customers.
