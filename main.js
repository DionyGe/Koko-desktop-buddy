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

const { app, BrowserWindow, Tray, Menu, ipcMain, screen, shell } = require('electron');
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
const { ClaudeMonitor } = require('./claude-monitor');
const { AffinitySystem } = require('./affinity-system');
const { EpisodicMemory } = require('./episodic-memory');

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
let claudeMonitor = null;
let dashboardWindow = null;
let onboardingWindow = null;
let affinity = null;
let episodicMemory = null;
let lastForwardedScene = null;
let savePositionTimer = null;
let mouseTrackTimer = null;

function sendToRenderer(channel, ...args) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, ...args);
  }
}

function sendToDashboard(channel, ...args) {
  if (dashboardWindow && !dashboardWindow.isDestroyed()) {
    dashboardWindow.webContents.send(channel, ...args);
  }
}

function createDashboardWindow() {
  if (dashboardWindow && !dashboardWindow.isDestroyed()) {
    dashboardWindow.focus();
    return;
  }

  dashboardWindow = new BrowserWindow({
    width: 420,
    height: 620,
    frame: false,
    transparent: true,
    vibrancy: 'under-window',
    visualEffectState: 'active',
    resizable: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload-dashboard.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  dashboardWindow.loadFile(path.join(__dirname, 'dashboard.html'));

  dashboardWindow.once('ready-to-show', () => {
    dashboardWindow.show();
  });

  dashboardWindow.on('closed', () => {
    dashboardWindow = null;
  });
}

function needsOnboarding() {
  if (config.get('onboarding.completed', false)) return false;
  // Also skip if user already has an LLM key configured (e.g. via .env or manual config edit)
  const provider = config.get('llm.provider', 'deepseek');
  if (provider === 'ollama') return false;
  const cfgKey = config.get('llm.apiKey', '');
  if (cfgKey) return false;
  // Check env vars
  if (process.env.DEEPSEEK_API_KEY || process.env.ANTHROPIC_API_KEY) return false;
  return true;
}

function createOnboardingWindow() {
  if (onboardingWindow && !onboardingWindow.isDestroyed()) {
    onboardingWindow.focus();
    return;
  }

  onboardingWindow = new BrowserWindow({
    width: 380,
    height: 480,
    center: true,
    frame: false,
    resizable: false,
    backgroundColor: '#fff0f5',
    webPreferences: {
      preload: path.join(__dirname, 'preload-onboarding.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  onboardingWindow.loadFile(path.join(__dirname, 'onboarding.html'));

  onboardingWindow.on('closed', () => {
    onboardingWindow = null;
  });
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
      label: `${config.get('character.name', '阿尼亚')} 档案`,
      click: () => {
        createDashboardWindow();
      },
    },
    { type: 'separator' },
    {
      label: '静音模式',
      type: 'checkbox',
      checked: config.get('features.mute', false),
      click: (menuItem) => {
        config.set('features.mute', menuItem.checked);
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
      label: '功能说明',
      click: () => {
        shell.openExternal('file://' + _path.join(__dirname, 'features.html'));
      },
    },
    { type: 'separator' },
    {
      label: '重启',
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
  const charName = config.get('character.name', '阿尼亚');
  tray.setToolTip(`${charName} Companion`);
  tray.setContextMenu(buildTrayMenu());

  // Rebuild menu when mute changes so checkbox stays in sync
  config.on('changed', ({ key }) => {
    if (key === 'features.mute' && tray) {
      tray.setContextMenu(buildTrayMenu());
    }
  });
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

  // Discovery system — persist first-time interaction state to config file
  const DISCOVERY_CONFIG = path.join(os.homedir(), '.aniya-config.json');

  ipcMain.handle('get-discoveries', () => {
    try {
      const data = JSON.parse(fs.readFileSync(DISCOVERY_CONFIG, 'utf-8'));
      return data.discoveries || {};
    } catch (_) {
      return {};
    }
  });

  ipcMain.on('save-discoveries', (event, discoveries) => {
    try {
      let data = {};
      try { data = JSON.parse(fs.readFileSync(DISCOVERY_CONFIG, 'utf-8')); } catch (_) {}
      data.discoveries = discoveries;
      const tmp = DISCOVERY_CONFIG + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
      fs.renameSync(tmp, DISCOVERY_CONFIG);
    } catch (err) {
      console.error('[Discovery] Failed to save:', err.message);
    }
  });

  // Character config — returns all character.* values + personality profile for renderer
  ipcMain.handle('get-character-config', () => {
    const id = config.get('character.id', 'anya');
    let profile;
    try {
      profile = require(`./characters/${id}.js`);
    } catch (_) {
      profile = require('./characters/anya.js');
    }
    return {
      id,
      name: config.get('character.name', '阿尼亚'),
      modelPath: config.get('character.modelPath', 'assets/live2d/ANIYA-walk/ANIYA-walk/ANIYA.model3.json'),
      fishVoiceId: config.get('character.fishVoiceId', ''),
      systemVoice: config.get('character.systemVoice', ''),
      promptFile: config.get('character.promptFile', 'prompts/aniya.md'),
      hideZzzPart: config.get('character.hideZzzPart', false),
      profile,
    };
  });

  // Chat with character via LLM Bridge (streaming with conversation history)
  ipcMain.handle('chat', async (event, message) => {
    if (!llm) return `${config.get('character.name', '阿尼亚')}在想呢...`;
    try {
      const reply = await llm.chatStream(
        message,
        (chunk) => {
          try {
            sendToRenderer('chat-stream', { chunk });
          } catch (cbErr) {
            console.error('[Chat] onChunk callback error:', cbErr.message);
          }
        }
      );
      // Signal stream end
      sendToRenderer('chat-stream', { done: true });
      // Chat XP
      if (affinity) affinity.addXp(5, 'chat');
      return reply;
    } catch (err) {
      console.error('[Chat] Error:', err.message);
      sendToRenderer('chat-stream', { done: true, error: err.message });
      // Re-throw API errors so renderer can show specific messages
      throw err;
    }
  });

  ipcMain.handle('chat-cancel', async () => {
    if (llm) llm.cancelStream();
  });

  ipcMain.handle('chat-clear', async () => {
    if (llm) llm.clearChatHistory();
  });

  ipcMain.handle('get-chat-history', () => {
    if (!llm) return [];
    return llm.getChatHistory();
  });

  ipcMain.handle('get-last-mood', () => {
    return memoryTracker ? memoryTracker.getLastMood() : null;
  });

  // Soul state persistence
  ipcMain.handle('get-soul-state', () => {
    return memoryTracker ? memoryTracker.getSoulState() : null;
  });

  ipcMain.handle('save-soul-state', (event, data) => {
    if (memoryTracker) memoryTracker.saveSoulState(data);
  });

  ipcMain.handle('save-mood', (event, data) => {
    if (memoryTracker) memoryTracker.saveMood(data);
    // Record mood extremes as episodes
    if (episodicMemory && data && data.tier) {
      const tier = data.tier;
      if ((tier === 'happy' || tier === 'grumpy') && episodicMemory._lastRecordedMoodTier !== tier) {
        episodicMemory._lastRecordedMoodTier = tier;
        episodicMemory.record('mood_extreme',
          tier === 'happy' ? '心情特别好！' : '心情不太好...',
          { moodValue: data.value, tier }, 2, ['mood']);
      }
    }
    sendToDashboard('dashboard-profile-update', {
      mood: data,
      affinity: affinity ? affinity.getProfileData() : null,
    });
  });

  ipcMain.handle('get-daily-summary', () => {
    if (!memoryTracker) return null;
    const summary = memoryTracker.generateDailySummary();
    return memoryTracker.formatDiarySummary(summary);
  });

  ipcMain.handle('get-affinity-level', () => {
    return affinity ? affinity.getLevel() : 1;
  });

  // ─── Affinity XP from renderer interactions ───
  const INTERACTION_XP = { click: 2, doubleClick: 3, longPress: 5, rapidClick: 1, drag: 1 };
  ipcMain.on('affinity-interaction-xp', (event, type) => {
    if (affinity && INTERACTION_XP[type]) {
      affinity.addXp(INTERACTION_XP[type], 'interaction');
    }
  });

  // ─── Dashboard IPC ───

  ipcMain.handle('dashboard-get-profile', () => {
    // Read discoveries from config file
    let discoveries = {};
    try {
      const data = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.aniya-config.json'), 'utf-8'));
      discoveries = data.discoveries || {};
    } catch (_) {}

    return {
      affinity: affinity ? affinity.getProfileData() : null,
      mood: memoryTracker ? memoryTracker.getLastMood() : null,
      scene: lastForwardedScene,
      taskProgress: dailyScript ? dailyScript.getTaskProgress() : null,
      discoveries,
    };
  });

  ipcMain.handle('dashboard-get-config', () => {
    return {
      all: config.getAll(),
      groups: require('./config-manager').GROUPS,
    };
  });

  ipcMain.handle('dashboard-set-config', (event, key, value) => {
    config.set(key, value);
    return true;
  });

  ipcMain.on('dashboard-close', () => {
    if (dashboardWindow && !dashboardWindow.isDestroyed()) {
      dashboardWindow.close();
    }
  });

  // Push config changes to dashboard
  config.on('changed', ({ key, value }) => {
    sendToDashboard('dashboard-config-changed', { key, value });
  });

  // ─── Episodic Memory IPC ───
  ipcMain.handle('get-recent-episodes', (event, n) => {
    if (!episodicMemory || !config.get('memory.enabled', true)) return [];
    return episodicMemory.getRecent(n);
  });

  ipcMain.handle('get-memory-greeting', () => {
    if (!episodicMemory || !config.get('memory.enabled', true)) return null;
    // Probability gate: renderer always calls, main decides via config
    const chance = config.get('memory.greetingMemoryChance', 0.2);
    if (Math.random() >= chance) return null;
    return episodicMemory.getGreetingContext();
  });

  ipcMain.handle('get-memory-bubble', (event, scene) => {
    if (!episodicMemory || !config.get('memory.enabled', true)) return null;
    return episodicMemory.getMemoryBubble(scene);
  });

  ipcMain.handle('record-behavior-chain', (event, { chainId, wasInterrupted }) => {
    if (!episodicMemory || !config.get('memory.enabled', true)) return;
    const CHAIN_NAMES = {
      'dozing-off': '打瞌睡', 'stretching': '伸懒腰', 'bored': '无聊发呆',
      'humming': '哼歌', 'curious': '东张西望', 'sleepy-drool': '困困流口水',
      'active-affection': '撒娇', 'missing-you': '想你', 'secret-sharing': '说秘密',
    };
    const cn = config.get('character.name', '阿尼亚');
    episodicMemory.record('behavior_chain', `${cn}${CHAIN_NAMES[chainId] || chainId}了`,
      { chainId, wasInterrupted }, 1, ['behavior']);
  });

  // Onboarding IPC
  ipcMain.on('onboarding-complete', () => {
    config.set('onboarding.completed', true);
    if (onboardingWindow && !onboardingWindow.isDestroyed()) {
      onboardingWindow.close();
    }
    sendToRenderer('onboarding-complete');
  });

  ipcMain.on('onboarding-skip', () => {
    config.set('onboarding.completed', true);
    if (onboardingWindow && !onboardingWindow.isDestroyed()) {
      onboardingWindow.close();
    }
  });

  ipcMain.on('open-external', (event, url) => {
    if (url && typeof url === 'string' && url.startsWith('https://')) {
      shell.openExternal(url);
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

  // First-launch onboarding
  if (needsOnboarding()) {
    createOnboardingWindow();
    console.log('[App] First launch detected — showing onboarding');
  }

  // Claude Code work state monitor
  claudeMonitor = new ClaudeMonitor();
  notifyServer.setClaudeMonitor(claudeMonitor);

  claudeMonitor.on('claude-status-changed', ({ status, old }) => {
    console.log(`[ClaudeMonitor] ${old} → ${status}`);
    sendToRenderer('claude-status', { status, old });

    // Transient events → also send as notifications for expression/particles
    if (status === 'complete') {
      const cn = config.get('character.name', '阿尼亚');
      const texts = [
        `太好了，${cn}觉得搞定了！`,
        `任务完成了！${cn}好开心呀！`,
        `好厉害呀，做完了呢！`,
        '任务完成！waku waku！',
      ];
      sendToRenderer('notify', {
        event: 'claude',
        type: 'claude_complete',
        text: texts[Math.floor(Math.random() * texts.length)],
      });
    } else if (status === 'error') {
      const cn = config.get('character.name', '阿尼亚');
      const texts = [
        '呜呜，好像出了点问题呢',
        '没关系没关系，可以修好的！',
        `${cn}相信你，一定能解决！`,
        '出错了呢，不过别担心呀！',
      ];
      sendToRenderer('notify', {
        event: 'claude',
        type: 'claude_error',
        text: texts[Math.floor(Math.random() * texts.length)],
      });
    }
  });

  // Initialize LLM bridge + behavioral memory
  llm = new LLMBridge();
  memoryTracker = new MemoryTracker();
  llm.setMemoryTracker(memoryTracker);
  memoryTracker.recordWakeTime();
  memoryTracker.startAutoSave();

  // Initialize episodic memory (海马体)
  episodicMemory = new EpisodicMemory();
  episodicMemory.startAutoSave();
  llm.setEpisodicMemory(episodicMemory);

  // Initialize affinity system
  affinity = new AffinitySystem(memoryTracker, config);
  affinity.init();
  affinity.processLogin();

  // Forward affinity events to renderer + dashboard
  affinity.on('level-up', (data) => {
    if (episodicMemory) {
      const TITLES = ['陌生人','认识的人','有点熟了','朋友','好朋友','很好的朋友','知己','最好的朋友','灵魂伙伴','永远的伙伴'];
      episodicMemory.record('milestone', `好感度升到了${data.level}级「${TITLES[data.level-1] || '???'}」！`,
        { level: data.level, title: TITLES[data.level-1] || '???' }, 5, ['milestone', 'level-up']);
    }
    sendToRenderer('notify', {
      event: 'affinity',
      type: 'level_up',
      text: data.text,
      level: data.level,
    });
    sendToDashboard('dashboard-profile-update', {
      affinity: affinity.getProfileData(),
    });
  });

  affinity.on('xp-gained', () => {
    sendToDashboard('dashboard-profile-update', {
      affinity: affinity.getProfileData(),
    });
  });

  affinity.on('milestone', (data) => {
    if (episodicMemory) {
      episodicMemory.record('milestone', `达成里程碑：${data.text || data.id}`,
        { milestone: data.id }, 4, ['milestone']);
    }
    sendToRenderer('notify', {
      event: 'affinity',
      type: 'milestone',
      text: data.text,
      milestoneId: data.id,
    });
  });

  affinity.on('migration', (data) => {
    sendToRenderer('notify', {
      event: 'affinity',
      type: 'migration',
      text: data.text,
      level: data.level,
    });
  });

  // Online XP tick (every 5 minutes)
  setInterval(() => {
    if (affinity) affinity.addXp(1, 'online');
  }, 5 * 60 * 1000);

  // Track config changes in behavioral memory
  config.on('changed', ({ key, value }) => {
    memoryTracker.recordConfigChange(key, value);
  });

  // Start daily script system (templates, no LLM dependency)
  dailyScript = new DailyScript(mainWindow);
  dailyScript.setOnTaskCompleteHook(() => {
    if (affinity) affinity.addXp(10, 'interaction');
  });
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
      sendToRenderer('notify', {
        event: 'context-brain',
        type: `context_${reaction.type.replace(/-/g, '_')}`,
        text,
      });
      // Record significant context reactions as episodes
      if (episodicMemory && reaction.type) {
        const sigMap = { 'struggling': 3, 'self-aware': 4, 'late-night': 3 };
        const sig = sigMap[reaction.type] || 2;
        if (sig >= 3) {
          episodicMemory.record(`context_${reaction.type.replace(/-/g, '_')}`,
            text || reaction.patternName,
            { patternName: reaction.patternName, type: reaction.type }, sig, ['context']);
        }
      }
    } catch (err) {
      console.error('[ContextBrain] Reaction failed:', err.message);
    }
  });

  // ─── Mouse position tracking for soul-engine proximity sensing ───
  mouseTrackTimer = setInterval(() => {
    try {
      const point = screen.getCursorScreenPoint();
      const display = screen.getPrimaryDisplay();
      sendToRenderer('mouse-position', {
        x: point.x,
        y: point.y,
        screenWidth: display.size.width,
        screenHeight: display.size.height,
      });
    } catch (_) {}
  }, 2000);

  // Forward scene changes to renderer (deduplicated)
  desktopMonitor.on('scene-changed', (data) => {
    if (data.scene === lastForwardedScene) return;
    lastForwardedScene = data.scene;
    sendToRenderer('scene-changed', data);
    sendToDashboard('dashboard-profile-update', {
      scene: data.scene,
      affinity: affinity ? affinity.getProfileData() : null,
    });
  });

  // Forward overwork warnings to renderer
  desktopMonitor.on('overwork', (data) => {
    if (episodicMemory) {
      episodicMemory.record('overwork', `连续工作${data.hours}小时`,
        { app: data.app || 'unknown', workMinutes: data.hours * 60, level: data.level }, 3, ['overwork']);
    }
    sendToRenderer('notify', {
      event: 'desktop-monitor',
      type: 'overwork',
      title: 'Overwork',
      text: data.level === 'critical'
        ? `你已经连续工作${data.hours}小时了...该休息了吧？`
        : `已经工作${data.hours}小时了，要不要休息一下？`,
      level: data.level,
    });
  });

  // Forward late night warnings to renderer
  desktopMonitor.on('late-night', (data) => {
    if (episodicMemory) {
      episodicMemory.record('late_night', `凌晨${data.hour}点还在工作`,
        { hour: data.hour }, 3, ['overwork', 'late']);
    }
    sendToRenderer('notify', {
      event: 'desktop-monitor',
      type: 'late_night',
      title: 'Late Night',
      text: data.hour >= 3
        ? '都凌晨三点了...你不睡觉的吗？'
        : '这么晚还在工作...注意身体。',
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
  if (episodicMemory) {
    episodicMemory.stop();
  }
  if (claudeMonitor) {
    claudeMonitor.destroy();
  }
  if (mouseTrackTimer) {
    clearInterval(mouseTrackTimer);
    mouseTrackTimer = null;
  }
  if (notifyServer) {
    notifyServer.close();
  }
  if (dashboardWindow && !dashboardWindow.isDestroyed()) {
    dashboardWindow.close();
  }
  if (tray) {
    tray.destroy();
    tray = null;
  }
  tts.cleanup();
});
