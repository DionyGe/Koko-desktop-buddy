/**
 * Renderer environment helper — loads non-modular renderer scripts into test context.
 *
 * Renderer modules define global classes via <script> tags. This helper:
 * 1. Provides mock globals (i18n, window.aniya, etc.)
 * 2. Loads script files via vm.runInThisContext so classes become available
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import vm from 'vm';

const RENDERER_DIR = join(import.meta.dirname, '..', '..', 'renderer');

/**
 * Set up mock globals that renderer modules expect.
 * Call this in beforeAll/beforeEach.
 */
export function setupRendererGlobals() {
  // Mock i18n
  const i18nMock = {
    t: (key, params) => {
      let text = `[${key}]`;
      if (params) {
        for (const [k, v] of Object.entries(params)) {
          text = text.replace(`{${k}}`, v);
        }
      }
      return text;
    },
    tAll: (key) => [`[${key}.0]`, `[${key}.1]`, `[${key}.2]`],
    init: async () => {},
  };

  globalThis.i18n = i18nMock;
  globalThis.window = globalThis.window || globalThis;
  globalThis.window.i18n = i18nMock;
  globalThis.window._characterName = 'TestChar';
  globalThis.window._characterId = 'test';
  globalThis.window._charProfile = {};
  globalThis.window.aniya = null; // no IPC in tests

  return i18nMock;
}

/**
 * Load a renderer script file, making its global class definitions available.
 * @param {string} filename - e.g. 'mood-system.js'
 */
export function loadRendererScript(filename) {
  const filepath = join(RENDERER_DIR, filename);
  const code = readFileSync(filepath, 'utf-8');
  vm.runInThisContext(code, { filename: filepath });
}

/**
 * Clean up globals added by setupRendererGlobals.
 */
export function cleanupRendererGlobals() {
  delete globalThis.i18n;
  delete globalThis.MoodSystem;
  delete globalThis.BehaviorChainEngine;
  delete globalThis.SceneEngine;
  delete globalThis.ParamAnimator;
  delete globalThis.Bubble;
  delete globalThis.ParticleSystem;
  delete globalThis.TTSManager;
}
