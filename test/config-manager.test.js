import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import os from 'os';

// Config-manager uses data-paths.js for file resolution.
// We set ANIYA_DATA_DIR env var to redirect to a temp dir.
let tmpDir;
let config, SCHEMA, GROUPS;

function loadConfigManager() {
  // Clear require cache for fresh singleton + data-paths
  const modPath = path.resolve(import.meta.dirname, '..', 'config-manager.js');
  const dataPathsMod = path.resolve(import.meta.dirname, '..', 'data-paths.js');
  delete require.cache[modPath];
  delete require.cache[dataPathsMod];

  const mod = require(modPath);
  config = mod.config;
  SCHEMA = mod.SCHEMA;
  GROUPS = mod.GROUPS;
}

describe('ConfigManager', () => {
  beforeEach(() => {
    // Create temp dir for config file isolation
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aniya-test-'));
    // Set data dir to temp dir (data-paths.js reads this)
    process.env.ANIYA_DATA_DIR = tmpDir;
    // Silence console.log from config-manager
    vi.spyOn(console, 'log').mockImplementation(() => {});

    loadConfigManager();
  });

  afterEach(() => {
    delete process.env.ANIYA_DATA_DIR;
    vi.restoreAllMocks();
    // Cleanup temp dir
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch (_) {}
  });

  describe('get()', () => {
    it('returns schema default when no value set', () => {
      expect(config.get('features.mute')).toBe(false);
      expect(config.get('character.id')).toBe('anya');
      expect(config.get('user.name')).toBe('');
    });

    it('returns provided fallback for unknown keys', () => {
      expect(config.get('nonexistent.key', 'fallback')).toBe('fallback');
    });

    it('returns undefined for unknown keys with no fallback', () => {
      expect(config.get('nonexistent.key')).toBeUndefined();
    });
  });

  describe('set()', () => {
    it('persists value and emits changed event', () => {
      const listener = vi.fn();
      config.on('changed', listener);

      config.set('user.name', 'Alice');

      expect(config.get('user.name')).toBe('Alice');
      expect(listener).toHaveBeenCalledWith({
        key: 'user.name',
        value: 'Alice',
        oldValue: '',
      });
    });

    it('writes to disk via atomic rename', () => {
      config.set('user.name', 'Bob');

      // Verify config file exists on disk
      const configFile = path.join(tmpDir, 'config.json');
      const diskData = JSON.parse(fs.readFileSync(configFile, 'utf-8'));
      expect(diskData['user.name']).toBe('Bob');
    });

    it('rejects keys not in schema', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      config.set('invalid.key', 'value');

      expect(config.get('invalid.key')).toBeUndefined();
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('Rejecting unknown key'));
    });

    it('does not emit when value unchanged', () => {
      config.set('user.name', 'Alice');
      const listener = vi.fn();
      config.on('changed', listener);

      config.set('user.name', 'Alice'); // same value

      expect(listener).not.toHaveBeenCalled();
    });
  });

  describe('type coercion', () => {
    it('coerces booleans from strings', () => {
      config.set('features.mute', 'true');
      expect(config.get('features.mute')).toBe(true);

      config.set('features.mute', 'false');
      expect(config.get('features.mute')).toBe(false);

      config.set('features.mute', false);
      expect(config.get('features.mute')).toBe(false);
    });

    it('coerces numbers and clamps to min/max', () => {
      config.set('desktopMonitor.overworkWarningHours', '5');
      expect(config.get('desktopMonitor.overworkWarningHours')).toBe(5);

      // Below min (1)
      config.set('desktopMonitor.overworkWarningHours', 0);
      expect(config.get('desktopMonitor.overworkWarningHours')).toBe(1);

      // Above max (8)
      config.set('desktopMonitor.overworkWarningHours', 99);
      expect(config.get('desktopMonitor.overworkWarningHours')).toBe(8);
    });

    it('rejects NaN numbers silently', () => {
      config.set('desktopMonitor.overworkWarningHours', 5);
      config.set('desktopMonitor.overworkWarningHours', 'not-a-number');
      expect(config.get('desktopMonitor.overworkWarningHours')).toBe(5);
    });

    it('coerces non-string values to strings for string fields', () => {
      config.set('user.name', 123);
      expect(config.get('user.name')).toBe('123');
    });
  });

  describe('setMany()', () => {
    it('applies multiple updates in one save', () => {
      const listener = vi.fn();
      config.on('changed', listener);

      config.setMany({
        'user.name': 'Charlie',
        'features.mute': true,
        'character.id': 'test-char',
      });

      expect(config.get('user.name')).toBe('Charlie');
      expect(config.get('features.mute')).toBe(true);
      expect(config.get('character.id')).toBe('test-char');
      expect(listener).toHaveBeenCalledTimes(3);
    });

    it('skips unchanged values', () => {
      config.set('user.name', 'Dave');
      const listener = vi.fn();
      config.on('changed', listener);

      config.setMany({
        'user.name': 'Dave',       // unchanged
        'features.mute': true,    // changed (default is false)
      });

      expect(listener).toHaveBeenCalledTimes(1);
    });
  });

  describe('getAll()', () => {
    it('returns all schema keys with values and metadata', () => {
      const all = config.getAll();

      expect(all).toHaveProperty('user.name');
      expect(all['user.name']).toEqual({
        value: '',
        type: 'string',
        default: '',
        label: 'Your Name',
        group: 'user',
      });
    });
  });

  describe('getSchema()', () => {
    it('returns schema and groups', () => {
      const { schema, groups } = config.getSchema();

      expect(schema).toBe(SCHEMA);
      expect(groups).toBe(GROUPS);
      expect(groups.character).toEqual({
        label: 'Character',
        icon: expect.any(String),
        order: 0,
      });
    });
  });

  describe('loading from disk', () => {
    it('loads existing config file', () => {
      // Write config to disk BEFORE loading config-manager
      const configFile = path.join(tmpDir, 'config.json');
      fs.writeFileSync(configFile, JSON.stringify({
        'user.name': 'Persisted',
        'character.id': 'test-char',
      }));

      loadConfigManager();

      expect(config.get('user.name')).toBe('Persisted');
      expect(config.get('character.id')).toBe('test-char');
      expect(config.get('features.mute')).toBe(false); // default
    });

    it('migrates legacy keys', () => {
      const configFile = path.join(tmpDir, 'config.json');
      fs.writeFileSync(configFile, JSON.stringify({
        fishApiKey: 'old-fish-key',
      }));

      loadConfigManager();

      expect(config.get('tts.apiKey')).toBe('old-fish-key');
    });
  });
});
