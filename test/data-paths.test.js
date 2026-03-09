import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import os from 'os';

let tmpDir;
let dataPaths;

const DATA_PATHS_MOD = path.resolve(import.meta.dirname, '..', 'data-paths.js');

function loadDataPaths() {
  delete require.cache[DATA_PATHS_MOD];
  dataPaths = require(DATA_PATHS_MOD);
}

describe('DataPaths', () => {
  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aniya-test-'));
    process.env.ANIYA_DATA_DIR = tmpDir;
    vi.spyOn(console, 'log').mockImplementation(() => {});

    loadDataPaths();
  });

  afterEach(() => {
    delete process.env.ANIYA_DATA_DIR;
    vi.restoreAllMocks();
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch (_) {}
  });

  it('uses ANIYA_DATA_DIR when env var is set', () => {
    expect(dataPaths.dataDir).toBe(tmpDir);
  });

  it('creates data directory on load', () => {
    // Remove and reload to verify mkdirSync is called
    fs.rmSync(tmpDir, { recursive: true, force: true });
    const freshDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aniya-test-'));
    fs.rmSync(freshDir, { recursive: true, force: true });
    process.env.ANIYA_DATA_DIR = freshDir;

    loadDataPaths();

    expect(fs.existsSync(freshDir)).toBe(true);
    // Clean up the extra dir
    try { fs.rmSync(freshDir, { recursive: true, force: true }); } catch (_) {}
  });

  it('exports all 3 expected file paths', () => {
    const expectedKeys = [
      'configFile', 'positionFile', 'personalityFile',
    ];
    for (const key of expectedKeys) {
      expect(dataPaths).toHaveProperty(key);
      expect(typeof dataPaths[key]).toBe('string');
    }
  });

  it('all exported paths are under dataDir', () => {
    const fileKeys = [
      'configFile', 'positionFile', 'personalityFile',
    ];
    for (const key of fileKeys) {
      expect(dataPaths[key].startsWith(dataPaths.dataDir)).toBe(true);
    }
  });

  it('file paths use correct filenames', () => {
    const expected = {
      configFile: 'config.json',
      positionFile: 'position.json',
      personalityFile: 'personality.json',
    };
    for (const [key, filename] of Object.entries(expected)) {
      expect(path.basename(dataPaths[key])).toBe(filename);
    }
  });

  it('dataDir is an absolute path', () => {
    expect(path.isAbsolute(dataPaths.dataDir)).toBe(true);
  });

  it('falls back to ~/.aniya-companion when electron is unavailable and no env var', () => {
    delete process.env.ANIYA_DATA_DIR;
    delete require.cache[DATA_PATHS_MOD];

    const mod = require(DATA_PATHS_MOD);

    // electron require will throw in test env, so fallback is ~/.aniya-companion
    expect(mod.dataDir).toBe(path.join(os.homedir(), '.aniya-companion'));
  });
});
