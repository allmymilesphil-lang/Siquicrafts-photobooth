# Installing the booth on the Mac

The booth used to run from Terminal (`git pull`, `npm start`). It can now be installed as a normal Mac app,
**SiquiCrafts Photo Booth**, in Applications. Only the installed app gets the full kiosk lock (no Cmd+Tab or Force Quit
for guests) and can open by itself when the Mac starts.

## Install or update (same steps every time)

1. Open Finder, go to the `siquicrafts-photobooth` folder (where you used to run `npm start`).
2. Double-click **Install or Update Booth.command**.
   - The very first time, macOS may say it can't be opened. Right-click it, choose **Open**, then **Open** again.
     If double-clicking opens it in a text editor instead, right-click → Open With → Terminal.
3. A Terminal window gets the latest version, builds the app (a few minutes the first time) and opens it.
4. Close the Terminal window when it says **Done**.

Events, designs, sessions, products and settings stay: they are kept in the booth's data folder, not inside the app.
The installed app and `npm start` use the same data.

## After installing

- Open it from Launchpad or Applications like any app. Drag it to the Dock if you like.
- macOS asks once for camera permission. After an update it may ask again.
- Settings → Storage shows **Running as: Installed app** and the version (commit and build date).
- Settings → Customer screen → **Open the booth app when this Mac starts** (off by default, since the MacBook is also used
  for other work).
- Staff exit is unchanged: tap the top-left corner 5 times or press Cmd+Shift+E, then the PIN.

## Guests tap while you use the mouse (trial)

1. Quit any other touch app (for example Touchscreen Gestures), so it lets go of the touchscreen.
2. Devices → Booth screen → turn on **Guests tap while you use the mouse**, then open the booth screen.
3. macOS asks for **Input Monitoring**. Turn on SiquiCrafts Photo Booth there, then quit and open the booth app again.
   After an update macOS may need this again: remove the app from that list with **−** and add it back.

## Why not a download with automatic updates?

Self-updating Mac apps must be signed with an Apple Developer ID, which costs a yearly fee. Building the app on the booth
Mac itself is free and macOS trusts it, so updating is "double-click Install or Update Booth" instead.

## For developers

`npm run app:mac` runs `scripts/package-mac.mjs`: `npm run build`, makes the icon from the logo (sips + iconutil), packages
`dist/` with @electron/packager (asar, camera usage text in Info.plist), signs it ad hoc (`codesign --sign -`), quits the
running app and copies it to /Applications (or ~/Applications). `--no-install` only builds into `out/`.
