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

const { app, BrowserWindow, Tray, Menu, ipcMain, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { startServer } = require('./server');
const { DailyScript } = require('./daily-script');
const { DesktopMonitor } = require('./desktop-monitor');
const { LLMBridge } = require('./llm-bridge');
const { MemoryTracker } = require('./memory-tracker');
const { ContextBrain } = require('./context-brain');
const { config } = require('./config-manager');
const tts = require('./tts');
const stt = require('./stt');
const { createTrayIcon } = require('./tray-icon');
const { HealthReminder } = require('./health-reminder');

const POSITION_FILE = path.join(os.homedir(), '.aniya-position.json');

let mainWindow = null;
let dailyScript = null;
let desktopMonitor = null;
let contextBrain = null;
let llm = null;
let memoryTracker = null;
let tray = null;
let healthReminder = null;
let notifyServer = null;
let savePositionTimer = null;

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
    // Set window level above normal windows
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

function createTray() {
  const icon = createTrayIcon();
  tray = new Tray(icon);
  tray.setToolTip('Aniya Companion');

  const contextMenu = Menu.buildFromTemplate([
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
      label: '重置起床时间',
      click: () => {
        if (healthReminder) healthReminder.resetWakeTime();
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

  tray.setContextMenu(contextMenu);
}

// IPC handlers
function setupIPC() {
  // Toggle mouse passthrough from renderer
  ipcMain.on('set-mouse-passthrough', (event, passthrough) => {
    if (mainWindow) {
      mainWindow.setIgnoreMouseEvents(passthrough, { forward: true });
    }
  });

  ipcMain.on('move-window', (event, { deltaX, deltaY }) => {
    if (mainWindow) {
      const [x, y] = mainWindow.getPosition();
      mainWindow.setPosition(x + deltaX, y + deltaY);
      debouncedSavePosition();
    }
  });

  // Chat with Anya via LLM Bridge (streaming with conversation history)
  ipcMain.handle('chat', async (event, message) => {
    if (!llm) return 'アーニャ、ちょっと考え中...';
    try {
      const reply = await llm.chatStream(
        message,
        (chunk) => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('chat-stream', { chunk });
          }
        }
      );
      // Signal stream end
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('chat-stream', { done: true });
      }
      return reply;
    } catch (err) {
      console.error('[Chat] Error:', err.message);
      return '...アーニャ、うまく言えないます。';
    }
  });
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
  stt.init();
  notifyServer = startServer(mainWindow);

  // Initialize LLM bridge + behavioral memory
  llm = new LLMBridge();
  memoryTracker = new MemoryTracker();
  llm.setMemoryTracker(memoryTracker);
  memoryTracker.recordWakeTime();
  memoryTracker.startAutoSave();

  // Track config changes in behavioral memory
  config.on('changed', ({ key, value }) => {
    memoryTracker.recordConfigChange(key, value);
  });

  // Start daily script system (templates, no LLM dependency)
  dailyScript = new DailyScript(mainWindow);
  dailyScript.start();

  // Start desktop monitor (feeds behavioral memory)
  desktopMonitor = new DesktopMonitor(memoryTracker);
  desktopMonitor.start();

  // Health Reminder — wake-time-based health reminders (feeds behavioral memory)
  healthReminder = new HealthReminder(mainWindow, desktopMonitor, memoryTracker);
  healthReminder.start();

  // Context Brain — local decision engine for context-aware reactions
  contextBrain = new ContextBrain();
  desktopMonitor.on('context-update', (ctx) => contextBrain.update(ctx));

  contextBrain.on('should-react', async (reaction) => {
    console.log(`[ContextBrain] Reacting: ${reaction.patternName} (${reaction.type})`);
    try {
      const text = await llm.contextReaction(reaction);
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('notify', {
          event: 'context-brain',
          type: `context_${reaction.type.replace(/-/g, '_')}`,
          text,
        });
      }
    } catch (err) {
      console.error('[ContextBrain] Reaction failed:', err.message);
    }
  });

  // Forward scene changes to renderer (deduplicated)
  let lastForwardedScene = null;
  desktopMonitor.on('scene-changed', (data) => {
    if (data.scene === lastForwardedScene) return;
    lastForwardedScene = data.scene;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('scene-changed', data);
    }
  });

  // Forward overwork warnings to renderer
  desktopMonitor.on('overwork', (data) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('notify', {
        event: 'desktop-monitor',
        type: 'overwork',
        title: 'Overwork',
        text: data.level === 'critical'
          ? `你已经连续工作${data.hours}小时了...该休息了吧？`
          : `已经工作${data.hours}小时了，要不要休息一下？`,
        level: data.level,
      });
    }
  });

  // Forward late night warnings to renderer
  desktopMonitor.on('late-night', (data) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('notify', {
        event: 'desktop-monitor',
        type: 'late_night',
        title: 'Late Night',
        text: data.hour >= 3
          ? '都凌晨三点了...你不睡觉的吗？'
          : '这么晚还在工作...注意身体。',
      });
    }
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
      // Reconnect subsystems to new window
      if (notifyServer) notifyServer.updateWindow(mainWindow);
      if (dailyScript) dailyScript.updateWindow(mainWindow);
      if (healthReminder) healthReminder.updateWindow(mainWindow);
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

// Keep reference to prevent GC
app.on('before-quit', () => {
  if (dailyScript) {
    dailyScript.stop();
  }
  if (healthReminder) {
    healthReminder.stop();
  }
  if (desktopMonitor) {
    desktopMonitor.stop();
  }
  if (memoryTracker) {
    memoryTracker.stop();
  }
  if (notifyServer) {
    notifyServer.close();
  }
  if (tray) {
    tray.destroy();
    tray = null;
  }
  tts.cleanup();
});
