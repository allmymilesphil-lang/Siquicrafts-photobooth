#!/bin/bash
# SiquiCrafts Photo Booth: double-click this file on the booth Mac to install the app, or to update it.
# It gets the latest booth version from GitHub, builds the Mac app, puts it in Applications and opens it.
# Your events, designs, sessions and settings are kept.

cd "$(dirname "$0")" || exit 1
APP="SiquiCrafts Photo Booth"
stop() {
  echo ""
  echo "✗ $1"
  echo ""
  read -n 1 -s -r -p "Press any key to close this window."
  exit 1
}

echo "SiquiCrafts Photo Booth: install or update"
echo "=========================================="
echo ""
echo "▸ Getting the latest version"
git pull --ff-only || stop "Could not get the latest version. Check the internet connection and try again."

echo ""
echo "▸ Getting the parts the booth needs (the first time takes a few minutes)"
npm install --no-audit --no-fund || stop "Could not download the booth parts. Check the internet connection and try again."

npm run app:mac || stop "The app could not be built. Send a screenshot of this window to your developer."

echo ""
echo "▸ Opening the booth"
open -a "$APP" || open "$HOME/Applications/$APP.app"
echo ""
echo "✓ Done. You can close this window."
