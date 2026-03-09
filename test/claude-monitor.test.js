import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import path from 'path';

const MOD_PATH = path.resolve(import.meta.dirname, '..', 'claude-monitor.js');

function loadClaudeMonitor() {
  delete require.cache[MOD_PATH];
  return require(MOD_PATH).ClaudeMonitor;
}

describe('ClaudeMonitor', () => {
  let ClaudeMonitor;
  let monitor;

  beforeEach(() => {
    vi.useFakeTimers();
    ClaudeMonitor = loadClaudeMonitor();
    monitor = new ClaudeMonitor();
  });

  afterEach(() => {
    monitor.destroy();
    vi.useRealTimers();
  });

  describe('_extractContext', () => {
    it('returns null when no toolInput', () => {
      expect(monitor._extractContext('Edit', null)).toBeNull();
      expect(monitor._extractContext('Edit', undefined)).toBeNull();
    });

    it('returns null when no toolName', () => {
      expect(monitor._extractContext('', { file_path: '/a/b.js' })).toBeNull();
      expect(monitor._extractContext(null, { file_path: '/a/b.js' })).toBeNull();
    });

    it('extracts file name from Edit', () => {
      const ctx = monitor._extractContext('Edit', { file_path: '/Users/me/project/src/app.js' });
      expect(ctx).toEqual({ type: 'file', file: 'app.js' });
    });

    it('extracts file name from Read', () => {
      const ctx = monitor._extractContext('Read', { file_path: '/foo/bar/README.md' });
      expect(ctx).toEqual({ type: 'file', file: 'README.md' });
    });

    it('extracts file name from Write', () => {
      const ctx = monitor._extractContext('Write', { file_path: '/a/new-file.ts' });
      expect(ctx).toEqual({ type: 'file', file: 'new-file.ts' });
    });

    it('returns null for file tools with empty path', () => {
      expect(monitor._extractContext('Edit', { file_path: '' })).toBeNull();
      expect(monitor._extractContext('Read', {})).toBeNull();
    });

    it('extracts command from Bash', () => {
      const ctx = monitor._extractContext('Bash', { command: 'npm test' });
      expect(ctx).toEqual({ type: 'command', command: 'npm test' });
    });

    it('extracts first segment before && from Bash', () => {
      const ctx = monitor._extractContext('Bash', { command: 'npm install && npm run build' });
      expect(ctx).toEqual({ type: 'command', command: 'npm install' });
    });

    it('extracts first segment before pipe from Bash', () => {
      const ctx = monitor._extractContext('Bash', { command: 'cat file.txt | head -5' });
      expect(ctx).toEqual({ type: 'command', command: 'cat file.txt' });
    });

    it('truncates long commands to 60 chars', () => {
      const long = 'a'.repeat(100);
      const ctx = monitor._extractContext('Bash', { command: long });
      expect(ctx.command).toHaveLength(60);
    });

    it('returns null for Bash with empty command', () => {
      expect(monitor._extractContext('Bash', { command: '' })).toBeNull();
      expect(monitor._extractContext('Bash', { command: '   ' })).toBeNull();
    });

    it('extracts pattern from Grep', () => {
      const ctx = monitor._extractContext('Grep', { pattern: 'handleEvent' });
      expect(ctx).toEqual({ type: 'search', pattern: 'handleEvent' });
    });

    it('extracts pattern from Glob', () => {
      const ctx = monitor._extractContext('Glob', { pattern: '**/*.test.js' });
      expect(ctx).toEqual({ type: 'search', pattern: '**/*.test.js' });
    });

    it('truncates long patterns to 40 chars', () => {
      const long = 'x'.repeat(50);
      const ctx = monitor._extractContext('Grep', { pattern: long });
      expect(ctx.pattern).toHaveLength(40);
    });

    it('returns null for search tools with empty pattern', () => {
      expect(monitor._extractContext('Grep', { pattern: '' })).toBeNull();
    });

    it('extracts description from Agent', () => {
      const ctx = monitor._extractContext('Agent', { description: 'Explore codebase' });
      expect(ctx).toEqual({ type: 'agent', description: 'Explore codebase' });
    });

    it('truncates long agent descriptions to 40 chars', () => {
      const long = 'd'.repeat(50);
      const ctx = monitor._extractContext('Agent', { description: long });
      expect(ctx.description).toHaveLength(40);
    });

    it('returns null for unknown tools', () => {
      expect(monitor._extractContext('WebSearch', { query: 'test' })).toBeNull();
    });
  });

  describe('context propagation', () => {
    it('includes context in claude-status-changed event', () => {
      const handler = vi.fn();
      monitor.on('claude-status-changed', handler);

      monitor.handleEvent({
        hook_event_name: 'PreToolUse',
        tool_name: 'Edit',
        tool_input: { file_path: '/src/index.js' },
      });

      expect(handler).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'working',
          context: { type: 'file', file: 'index.js' },
        }),
      );
    });

    it('retains last context across state changes', () => {
      const handler = vi.fn();
      monitor.on('claude-status-changed', handler);

      // First event sets context
      monitor.handleEvent({
        hook_event_name: 'PreToolUse',
        tool_name: 'Edit',
        tool_input: { file_path: '/src/app.js' },
      });

      // Second event has no extractable context (UserPromptSubmit)
      monitor.handleEvent({
        hook_event_name: 'Stop',
      });

      const lastCall = handler.mock.calls[handler.mock.calls.length - 1][0];
      // Short session (<30s) → 'waiting' (Claude stopped, needs input)
      expect(lastCall.status).toBe('waiting');
      expect(lastCall.context).toEqual({ type: 'file', file: 'app.js' });
    });

    it('updates context when new tool_input arrives after debounce', () => {
      const handler = vi.fn();
      monitor.on('claude-status-changed', handler);

      // First event: idle → working (immediate, no debounce)
      monitor.handleEvent({
        hook_event_name: 'PreToolUse',
        tool_name: 'Edit',
        tool_input: { file_path: '/src/old.js' },
      });

      // Second event: still working but context updates
      monitor.handleEvent({
        hook_event_name: 'PreToolUse',
        tool_name: 'Bash',
        tool_input: { command: 'npm test' },
      });

      // Complete to trigger a new status change carrying the latest context
      monitor.handleEvent({ hook_event_name: 'Stop' });

      const lastCall = handler.mock.calls[handler.mock.calls.length - 1][0];
      // Short session (<30s) → 'waiting' (Claude stopped, needs input)
      expect(lastCall.status).toBe('waiting');
      expect(lastCall.context).toEqual({ type: 'command', command: 'npm test' });
    });
  });
});
