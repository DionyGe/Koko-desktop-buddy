#!/bin/bash
# Setup Claude Code HTTP hooks to send events to Aniya Companion
# Usage: bash claude-hooks-setup.sh

SETTINGS_FILE="$HOME/.claude/settings.json"
BACKUP_FILE="$HOME/.claude/settings.json.bak"

# Ensure ~/.claude directory exists
mkdir -p "$HOME/.claude"

# Create settings file if it doesn't exist
if [ ! -f "$SETTINGS_FILE" ]; then
  echo '{}' > "$SETTINGS_FILE"
fi

# Backup existing settings
cp "$SETTINGS_FILE" "$BACKUP_FILE"
echo "Backed up settings to $BACKUP_FILE"

# Use node to merge hooks (preserves existing settings)
node -e '
const fs = require("fs");
const settingsFile = process.argv[1];
let settings = {};
try {
  settings = JSON.parse(fs.readFileSync(settingsFile, "utf-8"));
} catch (_) {}

const HOOK_EVENTS = [
  "SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse",
  "PostToolUseFailure", "Stop", "Notification", "SessionEnd"
];

const companionHook = { type: "http", url: "http://localhost:19198/claude-event", timeout: 3 };

if (!settings.hooks) settings.hooks = {};

for (const event of HOOK_EVENTS) {
  if (!settings.hooks[event]) settings.hooks[event] = [];
  // Check if companion hook already exists
  const exists = settings.hooks[event].some(matcher =>
    matcher.hooks && matcher.hooks.some(h => h.url === companionHook.url)
  );
  if (!exists) {
    settings.hooks[event].push({ hooks: [companionHook] });
  }
}

fs.writeFileSync(settingsFile, JSON.stringify(settings, null, 2));
console.log("Hooks configured successfully!");
console.log("Events:", HOOK_EVENTS.join(", "));
' "$SETTINGS_FILE"

echo ""
echo "Done! Claude Code will now send events to Aniya on port 19198."
echo "If Aniya is not running, hooks will silently fail (no impact on Claude)."
