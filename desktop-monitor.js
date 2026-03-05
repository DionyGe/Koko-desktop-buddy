const { exec } = require('child_process');
const { EventEmitter } = require('events');
const { config } = require('./config-manager');

// macOS apps that indicate "working" context
const IDE_APPS = [
  'Cursor', 'Code', 'Visual Studio Code',
  'Xcode', 'IntelliJ IDEA', 'WebStorm', 'PyCharm',
  'Sublime Text', 'Nova', 'Zed',
  'Terminal', 'iTerm2', 'Warp', 'Alacritty',
];

const BROWSER_APPS = [
  'Safari', 'Google Chrome', 'Arc', 'Firefox',
  'Microsoft Edge', 'Brave Browser', 'Opera',
];

// Browser pages that count as "working" (matched against window title)
const WORK_SITES = ['antigravity'];

const POLL_INTERVAL_MS = 30000; // 30 seconds — desktop context rarely changes faster

// Apps with native AppleScript title support (no Accessibility permission needed)
const BROWSER_TITLE_SCRIPT = {
  'Google Chrome': `tell application "Google Chrome" to get title of active tab of front window`,
  'Arc': `tell application "Arc" to get title of active tab of front window`,
  'Safari': `tell application "Safari" to get name of front document`,
  'Firefox': `tell application "System Events" to get title of first window of (application process "Firefox")`,
};

class DesktopMonitor extends EventEmitter {
  constructor(memoryTracker) {
    super();
    this._timer = null;
    this._memoryTracker = memoryTracker || null;
    this._currentScene = 'idle';
    this._currentApp = '';
    this._currentTitle = '';
    this._musicPlaying = false;
    this._musicTrack = null;          // {name, artist} or null
    this._workStartTime = null;       // when continuous work began
    this._lastActivityTime = Date.now();
    this._previousApp = '';
    this._previousTitle = '';
    this._lastOverworkEmit = 0;
    this._lastLateNightEmit = 0;
  }

  get currentScene() { return this._currentScene; }
  get currentApp() { return this._currentApp; }
  get currentTitle() { return this._currentTitle; }
  get isMusicPlaying() { return this._musicPlaying; }
  get musicTrack() { return this._musicTrack; }

  // How long (ms) user has been continuously working
  get workDurationMs() {
    if (!this._workStartTime) return 0;
    return Date.now() - this._workStartTime;
  }

  start() {
    if (this._timer) return;
    this._poll();  // first check immediately
    this._timer = setInterval(() => this._poll(), POLL_INTERVAL_MS);
    console.log('[DesktopMonitor] Started (polling every 30s)');
  }

  stop() {
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
  }

  async _poll() {
    // Desktop monitoring requires macOS osascript — skip on other platforms
    if (process.platform !== 'darwin') return;

    try {
      const [frontApp, musicState] = await Promise.all([
        this._getFrontmostApp(),
        this._getMusicState(),
      ]);

      // L1: Get window title + music track (parallel)
      const [windowTitle, musicTrack] = await Promise.all([
        this._getWindowTitle(frontApp),
        musicState ? this._getMusicTrack() : Promise.resolve(null),
      ]);

      // Store previous state before updating
      this._previousApp = this._currentApp;
      this._previousTitle = this._currentTitle;

      this._currentApp = frontApp;
      this._currentTitle = windowTitle;
      this._musicPlaying = musicState;
      this._musicTrack = musicTrack;

      const newScene = this._determineScene(frontApp, musicState, windowTitle);

      // Track work duration
      const isWorking = newScene === 'working' || newScene === 'working_music';
      if (isWorking && !this._workStartTime) {
        this._workStartTime = Date.now();
      } else if (!isWorking) {
        this._workStartTime = null;
        this._lastOverworkEmit = 0;  // reset cooldown when work session ends
      }

      // Record to behavioral memory
      if (this._memoryTracker && frontApp) {
        this._memoryTracker.recordAppUsage(frontApp, POLL_INTERVAL_MS);
        this._memoryTracker.recordActiveHour();
      }

      // Always emit context-update (Context Brain needs every poll)
      const contextData = {
        app: frontApp,
        title: windowTitle,
        scene: newScene,
        music: musicState,
        musicTrack,
        previousApp: this._previousApp,
        previousTitle: this._previousTitle,
        workDurationMs: this.workDurationMs,
      };
      this.emit('context-update', contextData);

      if (windowTitle) {
        console.log(`[DesktopMonitor] L1: ${frontApp} | "${windowTitle}"`);
      }

      if (newScene !== this._currentScene) {
        const oldScene = this._currentScene;
        this._currentScene = newScene;
        this.emit('scene-changed', {
          scene: newScene,
          previousScene: oldScene,
          app: frontApp,
          music: musicState,
        });
        console.log(`[DesktopMonitor] Scene: ${oldScene} → ${newScene} (app: ${frontApp}, music: ${musicState})`);
      }

      // Overwork warnings (thresholds from config, 30min cooldown)
      if (isWorking) {
        const hours = this.workDurationMs / (1000 * 60 * 60);
        const now = Date.now();
        const COOLDOWN = 30 * 60 * 1000; // 30 minutes
        const criticalH = config.get('desktopMonitor.overworkCriticalHours', 4);
        const warningH = config.get('desktopMonitor.overworkWarningHours', 2);
        if (hours >= criticalH && now - this._lastOverworkEmit > COOLDOWN) {
          this._lastOverworkEmit = now;
          this.emit('overwork', { hours: Math.floor(hours), level: 'critical' });
        } else if (hours >= warningH && now - this._lastOverworkEmit > COOLDOWN) {
          this._lastOverworkEmit = now;
          this.emit('overwork', { hours: Math.floor(hours), level: 'warning' });
        }
      }

      // Late night check (toggle from config, 30min cooldown)
      if (config.get('desktopMonitor.lateNightEnabled', true)) {
        const hour = new Date().getHours();
        const now = Date.now();
        const COOLDOWN = 30 * 60 * 1000;
        if (isWorking && hour >= 2 && hour < 5 && now - this._lastLateNightEmit > COOLDOWN) {
          this._lastLateNightEmit = now;
          this.emit('late-night', { hour });
        }
      }

    } catch (err) {
      // Silent — osascript may fail briefly during app switches
    }
  }

  _determineScene(app, musicPlaying, title = '') {
    const isIDE = IDE_APPS.some(name =>
      app.toLowerCase().includes(name.toLowerCase())
    );
    const isBrowser = BROWSER_APPS.some(name =>
      app.toLowerCase().includes(name.toLowerCase())
    );
    const isWorkSite = isBrowser && WORK_SITES.some(name =>
      title.toLowerCase().includes(name.toLowerCase())
    );

    if ((isIDE || isWorkSite) && musicPlaying) return 'working_music';
    if (isIDE || isWorkSite) return 'working';
    if (musicPlaying && !isBrowser) return 'music';
    if (isBrowser) return 'browsing';
    return 'idle';
  }

  // L1: Get window title via app-specific AppleScript (no Accessibility permission needed)
  _getWindowTitle(appName) {
    // Find matching browser script
    const browserScript = Object.entries(BROWSER_TITLE_SCRIPT).find(
      ([name]) => appName.toLowerCase().includes(name.toLowerCase())
    );

    if (browserScript) {
      return this._execOsascript(browserScript[1]);
    }

    // For non-browser apps, return empty (L0 only)
    return Promise.resolve('');
  }

  // Get current music track info (artist + song name)
  _getMusicTrack() {
    return new Promise((resolve) => {
      exec(
        `osascript -e '
          try
            tell application "System Events"
              if exists (process "Spotify") then
                tell application "Spotify"
                  set trackName to name of current track
                  set artistName to artist of current track
                  return artistName & " - " & trackName
                end tell
              end if
            end tell
          end try
          try
            tell application "System Events"
              if exists (process "Music") then
                tell application "Music"
                  set trackName to name of current track
                  set artistName to artist of current track
                  return artistName & " - " & trackName
                end tell
              end if
            end tell
          end try
          return ""
        '`,
        { timeout: 3000 },
        (err, stdout) => {
          if (err || !stdout.trim()) return resolve(null);
          const parts = stdout.trim().split(' - ');
          if (parts.length >= 2) {
            resolve({ artist: parts[0], name: parts.slice(1).join(' - ') });
          } else {
            resolve({ artist: '', name: stdout.trim() });
          }
        }
      );
    });
  }

  // Helper: run osascript and return trimmed output
  _execOsascript(script) {
    return new Promise((resolve) => {
      exec(
        `osascript -e '${script.replace(/'/g, "'\"'\"'")}'`,
        { timeout: 3000 },
        (err, stdout) => {
          if (err) return resolve('');
          resolve(stdout.trim());
        }
      );
    });
  }

  _getFrontmostApp() {
    return new Promise((resolve) => {
      // Use NSWorkspace localizedName — returns the real app name (e.g. "Cursor")
      // instead of process name (e.g. "Electron") for Electron-based apps
      exec(
        `osascript -l JavaScript -e 'ObjC.import("AppKit"); $.NSWorkspace.sharedWorkspace.frontmostApplication.localizedName.js'`,
        { timeout: 3000 },
        (err, stdout) => {
          if (err) return resolve('');
          resolve(stdout.trim());
        }
      );
    });
  }

  _getMusicState() {
    return new Promise((resolve) => {
      // Try Spotify first, then Apple Music
      exec(
        `osascript -e '
          try
            tell application "System Events"
              if exists (process "Spotify") then
                tell application "Spotify" to return player state as string
              end if
            end tell
          end try
          try
            tell application "System Events"
              if exists (process "Music") then
                tell application "Music" to return player state as string
              end if
            end tell
          end try
          return "stopped"
        '`,
        { timeout: 3000 },
        (err, stdout) => {
          if (err) return resolve(false);
          const state = stdout.trim().toLowerCase();
          resolve(state === 'playing' || state === 'kmspcplaying');
        }
      );
    });
  }
}

module.exports = { DesktopMonitor };
