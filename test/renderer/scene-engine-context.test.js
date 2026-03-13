/* global SceneEngine */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { setupRendererGlobals, loadRendererScript, cleanupRendererGlobals } from '../helpers/renderer-env.js';

beforeAll(() => {
  const mock = setupRendererGlobals();
  // Override tAll to return strings with placeholders matching locale files
  mock.tAll = (key) => {
    const pools = {
      'scene.claudeBubbles.contextFile': ['Working on {file}~', 'Focused on {file}...', 'Studying {file}'],
      'scene.claudeBubbles.contextCommand': ['Running {cmd}', 'Executing command...'],
      'scene.claudeBubbles.contextSearch': ['Searching "{pattern}"...', 'Looking for {pattern}~'],
      'scene.claudeBubbles.contextAgent': ['Sent a helper: {description}', 'Working on: {description}'],
    };
    return pools[key] || [`[${key}.0]`, `[${key}.1]`, `[${key}.2]`];
  };
  mock.t = (key) => {
    const vals = {
      'scene.claudeBubbles.contextTest': 'Running tests... nervous!',
      'scene.claudeBubbles.contextBuild': 'Building the project~',
      'scene.claudeBubbles.contextGitPush': 'Pushing code!',
      'scene.claudeBubbles.contextGit': 'Doing git stuff...',
    };
    return vals[key] || `[${key}]`;
  };
  globalThis.i18n = mock;
  globalThis.window.i18n = mock;
  loadRendererScript('scene-engine.js');
});

afterAll(() => {
  cleanupRendererGlobals();
});

describe('SceneEngine._contextBubble', () => {
  describe('file context', () => {
    it('returns a bubble mentioning the file name', () => {
      const text = SceneEngine._contextBubble('working', { type: 'file', file: 'app.js' });
      expect(text).toContain('app.js');
    });
  });

  describe('command context', () => {
    it('returns specific bubble for npm test', () => {
      const text = SceneEngine._contextBubble('working', { type: 'command', command: 'npm test' });
      expect(text).toMatch(/test/i);
    });

    it('returns specific bubble for npm run build', () => {
      const text = SceneEngine._contextBubble('working', { type: 'command', command: 'npm run build' });
      expect(text).toMatch(/build/i);
    });

    it('returns specific bubble for git push', () => {
      const text = SceneEngine._contextBubble('working', { type: 'command', command: 'git push origin main' });
      expect(text).toMatch(/push/i);
    });

    it('returns specific bubble for generic git commands', () => {
      const text = SceneEngine._contextBubble('working', { type: 'command', command: 'git status' });
      expect(text).toMatch(/git/i);
    });

    it('returns a bubble for unknown commands', () => {
      const text = SceneEngine._contextBubble('working', { type: 'command', command: 'ls -la' });
      expect(text).toBeTruthy();
    });

    it('truncates long commands in bubble', () => {
      const long = 'some-very-long-command-' + 'x'.repeat(50);
      const text = SceneEngine._contextBubble('working', { type: 'command', command: long });
      expect(text).toBeTruthy();
      expect(text.length).toBeLessThan(long.length);
    });
  });

  describe('search context', () => {
    it('returns a bubble mentioning the search pattern', () => {
      const text = SceneEngine._contextBubble('working', { type: 'search', pattern: 'handleEvent' });
      expect(text).toContain('handleEvent');
    });
  });

  describe('agent context', () => {
    it('returns a bubble mentioning the agent description', () => {
      const text = SceneEngine._contextBubble('working', { type: 'agent', description: 'Explore codebase' });
      expect(text).toContain('Explore codebase');
    });
  });

  describe('edge cases', () => {
    it('returns null when context is null', () => {
      expect(SceneEngine._contextBubble('working', null)).toBeNull();
    });

    it('returns null for unknown context type', () => {
      expect(SceneEngine._contextBubble('working', { type: 'unknown' })).toBeNull();
    });
  });
});
