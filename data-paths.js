// Data Paths — centralized data file path resolution
// All modules import paths from here instead of computing os.homedir() paths.
// Migration from legacy ~/.aniya-* files runs automatically on first load.

const path = require('path');
const os = require('os');
const fs = require('fs');

// File name mapping: key → new filename
const FILES = {
  config: 'config.json',
  position: 'position.json',
  personality: 'personality.json',
};

// Legacy file names (in home directory)
const LEGACY = {
  config: '.aniya-config.json',
  position: '.aniya-position.json',
  personality: '.aniya-personality.json',
};

// Resolve data directory
let dataDir;

if (process.env.ANIYA_DATA_DIR) {
  // Test or manual override
  dataDir = process.env.ANIYA_DATA_DIR;
} else {
  try {
    const { app } = require('electron');
    // Use appData + hardcoded name for consistency between dev and prod
    // (app.getPath('userData') varies: "aniya-companion" in dev vs "Aniya Companion" in prod)
    dataDir = path.join(app.getPath('appData'), 'Aniya Companion');
  } catch {
    // Non-Electron context (tests without ANIYA_DATA_DIR)
    dataDir = path.join(os.homedir(), '.aniya-companion');
  }
}

// Ensure directory exists
try { fs.mkdirSync(dataDir, { recursive: true }); } catch {}

// Auto-migrate legacy files (idempotent, only in non-test Electron context)
if (!process.env.ANIYA_DATA_DIR) {
  const homeDir = os.homedir();
  for (const key of Object.keys(FILES)) {
    const oldPath = path.join(homeDir, LEGACY[key]);
    const newPath = path.join(dataDir, FILES[key]);
    try {
      if (fs.existsSync(oldPath) && !fs.existsSync(newPath)) {
        fs.copyFileSync(oldPath, newPath);
        console.log(`[DataPaths] Migrated ${LEGACY[key]} → ${dataDir}/${FILES[key]}`);
      }
    } catch (err) {
      console.error(`[DataPaths] Migration failed for ${key}:`, err.message);
    }
  }
}

module.exports = {
  dataDir,
  configFile: path.join(dataDir, FILES.config),
  positionFile: path.join(dataDir, FILES.position),
  personalityFile: path.join(dataDir, FILES.personality),
};
