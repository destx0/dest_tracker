#!/bin/bash
# Rebuild Tab Time Tracker XPI and deploy to root-owned locked location
# Usage: ./rebuild-and-lock.sh (requires sudo)

set -e

EXT_ID="tab-time-tracker@dest_tracker.local"
SRC_DIR="$(dirname "$0")/dist"
XPI="/opt/zen-browser-bin/distribution/extensions/${EXT_ID}.xpi"
POLICIES="/opt/zen-browser-bin/distribution/policies.json"

echo "Building XPI from ${SRC_DIR}..."
cd "$SRC_DIR"
rm -f "/tmp/${EXT_ID}.xpi" # zip would add to an old one
zip -r "/tmp/${EXT_ID}.xpi" . -x "*.DS_Store"

echo "Deploying to ${XPI}..."
sudo chattr -i "$XPI" 2>/dev/null || true # locked by the last run
sudo cp "/tmp/${EXT_ID}.xpi" "$XPI"
sudo chown root:root "$XPI"

# Ensure policies.json is still intact
if [ ! -f "$POLICIES" ] || ! grep -q "force_installed" "$POLICIES" 2>/dev/null; then
    echo "Restoring policies.json..."
    sudo chattr -i "$POLICIES" 2>/dev/null || true
    sudo tee "$POLICIES" > /dev/null <<'POLICIES'
{
  "policies": {
    "DisableAppUpdate": true,
    "ExtensionSettings": {
      "tab-time-tracker@dest_tracker.local": {
        "installation_mode": "force_installed",
        "install_url": "file:///opt/zen-browser-bin/distribution/extensions/tab-time-tracker@dest_tracker.local.xpi"
      }
    },
    "Extensions": {
      "Locked": ["tab-time-tracker@dest_tracker.local"]
    },
    "Preferences": {
      "xpinstall.signatures.required": {
        "Value": false,
        "Status": "locked"
      }
    }
  }
}
POLICIES
fi

# Re-apply immutable flags
sudo chattr +i "$XPI" 2>/dev/null || true
sudo chattr +i "$POLICIES" 2>/dev/null || true

echo "Done. Restart Zen to pick up changes."
