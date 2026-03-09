import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import path from 'path';

const MOD_PATH = path.resolve(import.meta.dirname, '..', 'desktop-monitor.js');

// Capture the real child_process module and patch exec on it
// desktop-monitor.js destructures { exec } at require time, so we must
// patch the module's exports BEFORE desktop-monitor.js is required
const realCp = require('child_process');
const realExec = realCp.exec;
const mockExec = vi.fn();

function loadDesktopMonitor() {
  // Patch exec on child_process before desktop-monitor destructures it
  realCp.exec = mockExec;
  delete require.cache[MOD_PATH];
  const mod = require(MOD_PATH);
  // Keep it patched — desktop-monitor captured our mockExec
  return mod.DesktopMonitor;
}

describe('DesktopMonitor', () => {
  let DesktopMonitor;
  let originalPlatform;

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: false });
    originalPlatform = process.platform;
    Object.defineProperty(process, 'platform', { value: 'darwin', writable: true });
    vi.spyOn(console, 'log').mockImplementation(() => {});
    mockExec.mockReset();

    DesktopMonitor = loadDesktopMonitor();
  });

  afterEach(() => {
    Object.defineProperty(process, 'platform', { value: originalPlatform, writable: true });
    vi.useRealTimers();
    vi.restoreAllMocks();
    realCp.exec = realExec;
  });

  // Helper: stub the osascript methods on a DesktopMonitor instance
  function stubOsascript(dm, { app = 'Finder', music = false, title = '', track = null } = {}) {
    vi.spyOn(dm, '_getFrontmostApp').mockResolvedValue(app);
    vi.spyOn(dm, '_getMusicState').mockResolvedValue(music);
    vi.spyOn(dm, '_getWindowTitle').mockResolvedValue(title);
    vi.spyOn(dm, '_getMusicTrack').mockResolvedValue(track);
  }

  // --- Scene Detection ---

  describe('scene detection', () => {
    it('returns idle for unknown apps', () => {
      const dm = new DesktopMonitor();
      expect(dm._determineScene('Finder', false)).toBe('idle');
      expect(dm._determineScene('Preview', false)).toBe('idle');
    });

    it('returns working for IDE apps', () => {
      const dm = new DesktopMonitor();
      expect(dm._determineScene('Cursor', false)).toBe('working');
      expect(dm._determineScene('Visual Studio Code', false)).toBe('working');
      expect(dm._determineScene('Terminal', false)).toBe('working');
      expect(dm._determineScene('iTerm2', false)).toBe('working');
    });

    it('returns browsing for browser apps', () => {
      const dm = new DesktopMonitor();
      expect(dm._determineScene('Google Chrome', false)).toBe('browsing');
      expect(dm._determineScene('Safari', false)).toBe('browsing');
      expect(dm._determineScene('Arc', false)).toBe('browsing');
    });

    it('returns music when music playing and non-browser app', () => {
      const dm = new DesktopMonitor();
      expect(dm._determineScene('Finder', true)).toBe('music');
      expect(dm._determineScene('Preview', true)).toBe('music');
    });

    it('returns working_music when IDE app with music', () => {
      const dm = new DesktopMonitor();
      expect(dm._determineScene('Cursor', true)).toBe('working_music');
      expect(dm._determineScene('Xcode', true)).toBe('working_music');
    });

    it('returns working for browser on work site', () => {
      const dm = new DesktopMonitor();
      expect(dm._determineScene('Google Chrome', false, 'AntiGravity Dashboard')).toBe('working');
    });

    it('returns working_music for browser on work site with music', () => {
      const dm = new DesktopMonitor();
      expect(dm._determineScene('Google Chrome', true, 'antigravity board')).toBe('working_music');
    });

    it('returns browsing for browser on non-work site even with music', () => {
      const dm = new DesktopMonitor();
      expect(dm._determineScene('Google Chrome', true, 'YouTube')).toBe('browsing');
    });
  });

  // --- Polling Lifecycle ---

  describe('polling lifecycle', () => {
    it('starts and stops polling', () => {
      const dm = new DesktopMonitor();
      stubOsascript(dm);

      dm.start();
      expect(dm._timer).not.toBeNull();

      dm.stop();
      expect(dm._timer).toBeNull();
    });

    it('does not start twice', () => {
      const dm = new DesktopMonitor();
      stubOsascript(dm);

      dm.start();
      const timer1 = dm._timer;
      dm.start();
      expect(dm._timer).toBe(timer1);

      dm.stop();
    });

    it('polls at 30-second intervals', () => {
      const dm = new DesktopMonitor();
      stubOsascript(dm);
      const pollSpy = vi.spyOn(dm, '_poll');

      dm.start();
      expect(pollSpy).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(30000);
      expect(pollSpy).toHaveBeenCalledTimes(2);

      vi.advanceTimersByTime(30000);
      expect(pollSpy).toHaveBeenCalledTimes(3);

      dm.stop();
    });
  });

  // --- Events ---

  describe('events', () => {
    it('emits context-update on every poll', async () => {
      const dm = new DesktopMonitor();
      stubOsascript(dm, { app: 'Cursor', music: false });
      const listener = vi.fn();
      dm.on('context-update', listener);

      await dm._poll();

      expect(listener).toHaveBeenCalledTimes(1);
      expect(listener).toHaveBeenCalledWith(expect.objectContaining({
        app: 'Cursor',
        scene: 'working',
        music: false,
      }));
    });

    it('emits scene-changed when scene transitions', async () => {
      const dm = new DesktopMonitor();
      stubOsascript(dm, { app: 'Cursor', music: false });
      const listener = vi.fn();
      dm.on('scene-changed', listener);

      await dm._poll();

      expect(listener).toHaveBeenCalledTimes(1);
      expect(listener).toHaveBeenCalledWith(expect.objectContaining({
        scene: 'working',
        previousScene: 'idle',
        app: 'Cursor',
      }));
    });

    it('does not emit scene-changed when scene stays the same', async () => {
      const dm = new DesktopMonitor();
      stubOsascript(dm, { app: 'Cursor', music: false });

      await dm._poll(); // idle -> working

      const listener = vi.fn();
      dm.on('scene-changed', listener);

      await dm._poll(); // still working

      expect(listener).not.toHaveBeenCalled();
    });

    it('emits overwork warning after configured hours', async () => {
      // Mock config.get via the module's config reference
      const configMod = require(path.resolve(import.meta.dirname, '..', 'config-manager.js'));
      const originalGet = configMod.config.get;
      configMod.config.get = (key, fallback) => {
        if (key === 'desktopMonitor.overworkWarningHours') return 2;
        if (key === 'desktopMonitor.overworkCriticalHours') return 4;
        if (key === 'desktopMonitor.lateNightEnabled') return false;
        return fallback;
      };

      const dm = new DesktopMonitor();
      stubOsascript(dm, { app: 'Cursor', music: false });
      const overworkListener = vi.fn();
      dm.on('overwork', overworkListener);

      // First poll starts work tracking — _workStartTime = Date.now()
      await dm._poll();

      // Advance fake time past 2 hours
      vi.advanceTimersByTime(2 * 60 * 60 * 1000 + 1000);
      await dm._poll();

      expect(overworkListener).toHaveBeenCalledWith(expect.objectContaining({
        level: 'warning',
      }));

      // Restore
      configMod.config.get = originalGet;
    });
  });

  // --- osascript Mocking ---

  describe('osascript methods', () => {
    it('_getFrontmostApp returns trimmed app name', async () => {
      mockExec.mockImplementation((_cmd, _opts, cb) => cb(null, 'Cursor\n'));

      const dm = new DesktopMonitor();
      const result = await dm._getFrontmostApp();

      expect(result).toBe('Cursor');
    });

    it('_getFrontmostApp returns empty string on error', async () => {
      mockExec.mockImplementation((_cmd, _opts, cb) => cb(new Error('fail'), '', ''));

      const dm = new DesktopMonitor();
      const result = await dm._getFrontmostApp();

      expect(result).toBe('');
    });

    it('_getMusicState returns true when playing', async () => {
      mockExec.mockImplementation((_cmd, _opts, cb) => cb(null, 'playing\n'));

      const dm = new DesktopMonitor();
      const result = await dm._getMusicState();

      expect(result).toBe(true);
    });

    it('_getMusicState returns false when stopped', async () => {
      mockExec.mockImplementation((_cmd, _opts, cb) => cb(null, 'stopped\n'));

      const dm = new DesktopMonitor();
      const result = await dm._getMusicState();

      expect(result).toBe(false);
    });

    it('_getMusicState returns false on error', async () => {
      mockExec.mockImplementation((_cmd, _opts, cb) => cb(new Error('timeout'), '', ''));

      const dm = new DesktopMonitor();
      const result = await dm._getMusicState();

      expect(result).toBe(false);
    });
  });

  // --- Edge Cases ---

  describe('edge cases', () => {
    it('skips polling on non-darwin platforms', async () => {
      Object.defineProperty(process, 'platform', { value: 'win32', writable: true });

      const dm = new DesktopMonitor();
      const getFrontSpy = vi.spyOn(dm, '_getFrontmostApp');
      const listener = vi.fn();
      dm.on('context-update', listener);

      await dm._poll();

      expect(getFrontSpy).not.toHaveBeenCalled();
      expect(listener).not.toHaveBeenCalled();
    });

    it('handles empty app name gracefully', async () => {
      const dm = new DesktopMonitor();
      stubOsascript(dm, { app: '', music: false });

      await expect(dm._poll()).resolves.not.toThrow();
    });

    it('tracks workDurationMs correctly', async () => {
      const dm = new DesktopMonitor();
      stubOsascript(dm, { app: 'Cursor', music: false });
      expect(dm.workDurationMs).toBe(0);

      await dm._poll(); // enters working state

      vi.advanceTimersByTime(5000);
      expect(dm.workDurationMs).toBeGreaterThanOrEqual(5000);
    });

    it('resets work duration when leaving working scene', async () => {
      const dm = new DesktopMonitor();
      stubOsascript(dm, { app: 'Cursor', music: false });
      await dm._poll();
      expect(dm._workStartTime).not.toBeNull();

      // Switch to idle
      dm._getFrontmostApp.mockResolvedValue('Finder');
      await dm._poll();
      expect(dm._workStartTime).toBeNull();
      expect(dm.workDurationMs).toBe(0);
    });
  });

  // --- Getters ---

  describe('getters', () => {
    it('exposes currentScene, currentApp, currentTitle, isMusicPlaying, musicTrack', () => {
      const dm = new DesktopMonitor();
      expect(dm.currentScene).toBe('idle');
      expect(dm.currentApp).toBe('');
      expect(dm.currentTitle).toBe('');
      expect(dm.isMusicPlaying).toBe(false);
      expect(dm.musicTrack).toBeNull();
    });
  });
});
