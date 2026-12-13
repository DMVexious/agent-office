#!/bin/sh
# Updates Agent Office on the Pi from GitHub and restarts the collector. Settings in ~/.agent-office stay as they are.
#   sh setup/pi/update-office.sh
set -e
cd "$(dirname "$0")/../.."
[ -d .git ] || { echo 'This folder is not a git clone of the Agent Office repo. See "Updating" in the README.'; exit 1; }
git pull --ff-only
node setup/install.js --no-agents --no-config
systemctl --user restart agent-office-collector 2>/dev/null && echo 'Collector restarted.' || echo 'Restart the collector yourself if it is not a systemd service.'
