// Load .env before anything else (zero-dependency)
const _fs = require('fs');
const _path = require('path');
try {
  const envPath = _path.join(__dirname, '.env');
  const envContent = _fs.readFileSync(envPath, 'utf-8');
  for (const line of envContent.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const value = trimmed.slice(eqIdx + 1).trim();
    if (key && !process.env[key]) {
      process.env[key] = value;
    }
  }
  console.log('[App] Loaded .env');
} catch (_) {
  // .env is optional
}

const { app, BrowserWindow, Tray, Menu, ipcMain, screen, shell, globalShortcut } = require('electron');
const path = require('path');
const fs = require('fs');
const { startServer } = require('./server');
const { DesktopMonitor } = require('./desktop-monitor');
const { config } = require('./config-manager');
const { positionFile: POSITION_FILE } = require('./data-paths');
const i18n = require('./i18n');
i18n.init(config.get('language', 'en'));
const tts = require('./tts');
const { createTrayIcon } = require('./tray-icon');
const { ClaudeMonitor } = require('./claude-monitor');
const { autoRegisterClaudeIntegration } = require('./claude-integration');

let mainWindow = null;
let settingsWindow = null;
let desktopMonitor = null;
let tray = null;
let notifyServer = null;
let claudeMonitor = null;
let lastForwardedScene = null;
let savePositionTimer = null;

function sendToRenderer(channel, ...args) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, ...args);
  }
}

function loadSavedPosition(defaultX, defaultY) {
  try {
    const data = JSON.parse(fs.readFileSync(POSITION_FILE, 'utf-8'));
    if (typeof data.x === 'number' && typeof data.y === 'number') {
      // Verify position is within a visible display
      const displays = screen.getAllDisplays();
      const onScreen = displays.some(d => {
        const b = d.bounds;
        return data.x >= b.x - 100 && data.x < b.x + b.width + 100 &&
               data.y >= b.y - 100 && data.y < b.y + b.height + 100;
      });
      if (onScreen) return { x: data.x, y: data.y };
      console.log('[App] Saved position offscreen, resetting to default');
    }
  } catch (_) {}
  return { x: defaultX, y: defaultY };
}

function savePosition() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const [x, y] = mainWindow.getPosition();
  fs.writeFile(POSITION_FILE, JSON.stringify({ x, y }), () => {});
}

function debouncedSavePosition() {
  clearTimeout(savePositionTimer);
  savePositionTimer = setTimeout(savePosition, 500);
}

function createWindow() {
  const { workAreaSize } = screen.getPrimaryDisplay();

  const winWidth = 300;
  const winHeight = 350;
  const defaultX = workAreaSize.width - winWidth - 20;
  const defaultY = workAreaSize.height - winHeight - 20;
  const pos = loadSavedPosition(defaultX, defaultY);

  mainWindow = new BrowserWindow({
    width: winWidth,
    height: winHeight,
    x: pos.x,
    y: pos.y,
    transparent: true,
    frame: false,
    hasShadow: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  // Allow clicks to pass through transparent areas
  mainWindow.setIgnoreMouseEvents(true, { forward: true });

  // macOS: keep window on all workspaces
  if (process.platform === 'darwin') {
    mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    mainWindow.setAlwaysOnTop(true, 'floating');
  }

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  // Capture renderer console output for debugging
  mainWindow.webContents.on('console-message', (_event, level, message) => {
    const prefix = ['DEBUG', 'LOG', 'WARN', 'ERR'][level] || 'LOG';
    console.log(`[Renderer ${prefix}] ${message}`);
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function openSettings() {
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.focus();
    return;
  }
  settingsWindow = new BrowserWindow({
    width: 520,
    height: 600,
    title: i18n.t('tray.settings'),
    resizable: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload-settings.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  settingsWindow.loadFile(path.join(__dirname, 'renderer', 'settings.html'));
  settingsWindow.on('closed', () => { settingsWindow = null; });
}

function buildTrayMenu() {
  return Menu.buildFromTemplate([
    {
      label: 'Show / Hide',
      click: () => {
        if (mainWindow) {
          if (mainWindow.isVisible()) {
            mainWindow.hide();
          } else {
            mainWindow.show();
          }
        }
      },
    },
    { type: 'separator' },
    {
      label: i18n.t('tray.settings'),
      click: () => openSettings(),
    },
    { type: 'separator' },
    {
      label: i18n.t('tray.muteMode'),
      type: 'checkbox',
      checked: config.get('features.mute', false),
      click: (menuItem) => {
        config.set('features.mute', menuItem.checked);
      },
    },
    { type: 'separator' },
    {
      label: i18n.t('tray.restart'),
      click: () => {
        app.relaunch();
        app.quit();
      },
    },
    { type: 'separator' },
    {
      label: 'Quit',
      click: () => {
        app.quit();
      },
    },
  ]);
}

function createTray() {
  const icon = createTrayIcon();
  tray = new Tray(icon);
  const charName = config.get('character.name', i18n.t('main.charNameDefault'));
  tray.setToolTip(`${charName} Companion`);
  tray.setContextMenu(buildTrayMenu());

  // Rebuild menu when mute changes so checkbox stays in sync
  config.on('changed', ({ key }) => {
    if (key === 'features.mute' && tray) {
      tray.setContextMenu(buildTrayMenu());
    }
  });
}

// IPC handlers — modularized into ipc/ directory
function setupIPC() {
  const ctx = {
    get mainWindow() { return mainWindow; },
    sendToRenderer,
    debouncedSavePosition,
    config,
    i18n,
  };

  require('./ipc/window').register(ipcMain, ctx);
  require('./ipc/state').register(ipcMain, ctx);
  require('./ipc/system').register(ipcMain, ctx);
}

// Single instance lock — prevent dual-voice from multiple processes
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  console.log('[App] Another instance is running. Quitting.');
  app.quit();
}
app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

// Global error handlers — prevent silent crashes
process.on('uncaughtException', (err) => {
  console.error('[FATAL] Uncaught exception:', err);
});
process.on('unhandledRejection', (reason) => {
  console.error('[FATAL] Unhandled rejection:', reason);
});

// App lifecycle
app.whenReady().then(() => {
  createWindow();
  createTray();
  setupIPC();
  tts.init();
  notifyServer = startServer(mainWindow);

  // Claude Code work state monitor
  claudeMonitor = new ClaudeMonitor();
  notifyServer.setClaudeMonitor(claudeMonitor);

  // Auto-register MCP server + hooks with Claude Code (silent, idempotent)
  autoRegisterClaudeIntegration(__dirname);

  claudeMonitor.on('claude-status-changed', ({ status, old, sessionDuration, context }) => {
    console.log(`[ClaudeMonitor] ${old} → ${status}${sessionDuration ? ` (${Math.round(sessionDuration / 1000)}s)` : ''}${context ? ` [${context.type}: ${context.file || context.command || context.pattern || context.description || ''}]` : ''}`);

    // Forward status to renderer (isUserWatching gates ambient bubbles, not notifications)
    const isUserWatching = desktopMonitor &&
      (desktopMonitor.currentScene === 'working' || desktopMonitor.currentScene === 'working_music');
    sendToRenderer('claude-status', { status, old, isUserWatching, context });

    // Always notify on complete/waiting/error — Aniya announces via TTS regardless of where user is
    if (status === 'complete') {
      const cn = config.get('character.name', i18n.t('main.charNameDefault'));
      sendToRenderer('notify', {
        event: 'claude',
        type: 'claude_complete',
        text: i18n.tRandom('main.claudeComplete', { name: cn }),
      });
    } else if (status === 'waiting') {
      const cn = config.get('character.name', i18n.t('main.charNameDefault'));
      sendToRenderer('notify', {
        event: 'claude',
        type: 'claude_waiting',
        text: i18n.tRandom('main.claudeWaiting', { name: cn }),
      });
    } else if (status === 'error') {
      const cn = config.get('character.name', i18n.t('main.charNameDefault'));
      sendToRenderer('notify', {
        event: 'claude',
        type: 'claude_error',
        text: i18n.tRandom('main.claudeError', { name: cn }),
      });
    }
  });

  // Start desktop monitor (scene detection + music awareness)
  desktopMonitor = new DesktopMonitor();
  desktopMonitor.start();

  // Forward scene changes to renderer (deduplicated)
  desktopMonitor.on('scene-changed', (data) => {
    if (data.scene === lastForwardedScene) return;
    lastForwardedScene = data.scene;
    sendToRenderer('scene-changed', data);
  });

  // Forward overwork warnings to renderer
  desktopMonitor.on('overwork', (data) => {
    sendToRenderer('notify', {
      event: 'desktop-monitor',
      type: 'overwork',
      title: i18n.t('main.overwork.title'),
      text: data.level === 'critical'
        ? i18n.t('main.overwork.critical', { hours: data.hours })
        : i18n.t('main.overwork.warning', { hours: data.hours }),
      level: data.level,
    });
  });

  // Forward late night warnings to renderer
  desktopMonitor.on('late-night', (data) => {
    sendToRenderer('notify', {
      event: 'desktop-monitor',
      type: 'late_night',
      title: i18n.t('main.lateNight.title'),
      text: data.hour >= 3
        ? i18n.t('main.lateNight.veryLate')
        : i18n.t('main.lateNight.late'),
    });
  });

  // Reposition window when a display is disconnected
  screen.on('display-removed', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const [x, y] = mainWindow.getPosition();
    const displays = screen.getAllDisplays();
    const onScreen = displays.some(d => {
      const b = d.bounds;
      return x >= b.x - 100 && x < b.x + b.width + 100 &&
             y >= b.y - 100 && y < b.y + b.height + 100;
    });
    if (!onScreen) {
      const { workAreaSize } = screen.getPrimaryDisplay();
      const defaultX = workAreaSize.width - 300 - 20;
      const defaultY = workAreaSize.height - 350 - 20;
      mainWindow.setPosition(defaultX, defaultY);
      console.log('[App] Display removed — repositioned window to primary display');
    }
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
      if (notifyServer) notifyServer.updateWindow(mainWindow);
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', () => {
  if (desktopMonitor) {
    desktopMonitor.stop();
  }
  if (claudeMonitor) {
    claudeMonitor.destroy();
  }
  if (notifyServer) {
    notifyServer.close();
  }
  if (tray) {
    tray.destroy();
    tray = null;
  }
  globalShortcut.unregisterAll();
  tts.cleanup();
});
