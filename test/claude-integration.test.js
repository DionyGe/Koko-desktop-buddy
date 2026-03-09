import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import os from 'os';

const MOD_PATH = path.resolve(import.meta.dirname, '..', 'claude-integration.js');

function loadModule() {
  delete require.cache[MOD_PATH];
  return require(MOD_PATH);
}

describe('claude-integration', () => {
  let mod;
  let tmpDir;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aniya-test-'));
    fs.mkdirSync(path.join(tmpDir, '.claude'), { recursive: true });
    mod = loadModule();
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  // ─── registerMCP ───

  describe('registerMCP', () => {
    it('creates mcpServers entry when ~/.claude.json does not exist', () => {
      const mcpPath = '/fake/mcp-server.js';
      mod.registerMCP(tmpDir, mcpPath);

      const result = JSON.parse(fs.readFileSync(path.join(tmpDir, '.claude.json'), 'utf-8'));
      expect(result.mcpServers['aniya-companion']).toEqual({
        type: 'stdio',
        command: 'node',
        args: [mcpPath],
        env: {},
      });
    });

    it('creates mcpServers entry when file exists but has no mcpServers', () => {
      fs.writeFileSync(path.join(tmpDir, '.claude.json'), JSON.stringify({ numStartups: 5 }));
      mod.registerMCP(tmpDir, '/fake/mcp.js');

      const result = JSON.parse(fs.readFileSync(path.join(tmpDir, '.claude.json'), 'utf-8'));
      expect(result.numStartups).toBe(5); // preserves existing data
      expect(result.mcpServers['aniya-companion'].args).toEqual(['/fake/mcp.js']);
    });

    it('does not overwrite if already registered with same path', () => {
      const existing = {
        mcpServers: {
          'aniya-companion': { type: 'stdio', command: 'node', args: ['/fake/mcp.js'], env: {} },
          'other-server': { command: 'python', args: ['server.py'] },
        },
      };
      fs.writeFileSync(path.join(tmpDir, '.claude.json'), JSON.stringify(existing));

      const mtimeBefore = fs.statSync(path.join(tmpDir, '.claude.json')).mtimeMs;
      // Small delay to detect file modification
      const content = fs.readFileSync(path.join(tmpDir, '.claude.json'), 'utf-8');

      mod.registerMCP(tmpDir, '/fake/mcp.js');

      const after = fs.readFileSync(path.join(tmpDir, '.claude.json'), 'utf-8');
      expect(after).toBe(content); // file unchanged
    });

    it('updates path when app is moved', () => {
      const existing = {
        mcpServers: {
          'aniya-companion': { type: 'stdio', command: 'node', args: ['/old/path/mcp.js'], env: {} },
        },
      };
      fs.writeFileSync(path.join(tmpDir, '.claude.json'), JSON.stringify(existing));

      mod.registerMCP(tmpDir, '/new/path/mcp.js');

      const result = JSON.parse(fs.readFileSync(path.join(tmpDir, '.claude.json'), 'utf-8'));
      expect(result.mcpServers['aniya-companion'].args).toEqual(['/new/path/mcp.js']);
    });

    it('preserves other mcpServers entries', () => {
      const existing = {
        mcpServers: { 'other-mcp': { command: 'python', args: ['s.py'] } },
      };
      fs.writeFileSync(path.join(tmpDir, '.claude.json'), JSON.stringify(existing));

      mod.registerMCP(tmpDir, '/fake/mcp.js');

      const result = JSON.parse(fs.readFileSync(path.join(tmpDir, '.claude.json'), 'utf-8'));
      expect(result.mcpServers['other-mcp']).toEqual({ command: 'python', args: ['s.py'] });
      expect(result.mcpServers['aniya-companion']).toBeDefined();
    });

    it('silently handles corrupt JSON', () => {
      fs.writeFileSync(path.join(tmpDir, '.claude.json'), 'not json{{{');
      // Should not throw
      mod.registerMCP(tmpDir, '/fake/mcp.js');

      const result = JSON.parse(fs.readFileSync(path.join(tmpDir, '.claude.json'), 'utf-8'));
      expect(result.mcpServers['aniya-companion']).toBeDefined();
    });
  });

  // ─── registerHooks ───

  describe('registerHooks', () => {
    it('creates hooks for all 8 events when settings.json does not exist', () => {
      mod.registerHooks(tmpDir);

      const result = JSON.parse(fs.readFileSync(
        path.join(tmpDir, '.claude', 'settings.json'), 'utf-8'));
      expect(Object.keys(result.hooks)).toHaveLength(8);
      for (const event of mod.HOOK_EVENTS) {
        expect(result.hooks[event]).toHaveLength(1);
        expect(result.hooks[event][0].hooks[0].url).toBe(mod.HOOK_URL);
        expect(result.hooks[event][0].hooks[0].timeout).toBe(3);
      }
    });

    it('preserves existing hooks and settings', () => {
      const existing = {
        env: { SOME_VAR: '1' },
        hooks: {
          Notification: [{ matcher: '', hooks: [{ type: 'command', command: 'notify.sh' }] }],
        },
      };
      fs.writeFileSync(
        path.join(tmpDir, '.claude', 'settings.json'), JSON.stringify(existing));

      mod.registerHooks(tmpDir);

      const result = JSON.parse(fs.readFileSync(
        path.join(tmpDir, '.claude', 'settings.json'), 'utf-8'));
      expect(result.env.SOME_VAR).toBe('1');
      // Original Notification hook preserved + companion hook added
      expect(result.hooks.Notification).toHaveLength(2);
      expect(result.hooks.Notification[0].hooks[0].command).toBe('notify.sh');
      expect(result.hooks.Notification[1].hooks[0].url).toBe(mod.HOOK_URL);
    });

    it('does not duplicate hooks on repeated calls', () => {
      mod.registerHooks(tmpDir);
      mod.registerHooks(tmpDir);
      mod.registerHooks(tmpDir);

      const result = JSON.parse(fs.readFileSync(
        path.join(tmpDir, '.claude', 'settings.json'), 'utf-8'));
      for (const event of mod.HOOK_EVENTS) {
        expect(result.hooks[event]).toHaveLength(1);
      }
    });

    it('skips when ~/.claude directory does not exist', () => {
      const noClaudeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aniya-noclause-'));
      // Should not throw
      mod.registerHooks(noClaudeDir);
      expect(fs.existsSync(path.join(noClaudeDir, '.claude', 'settings.json'))).toBe(false);
      fs.rmSync(noClaudeDir, { recursive: true, force: true });
    });

    it('handles empty settings.json', () => {
      fs.writeFileSync(path.join(tmpDir, '.claude', 'settings.json'), '{}');
      mod.registerHooks(tmpDir);

      const result = JSON.parse(fs.readFileSync(
        path.join(tmpDir, '.claude', 'settings.json'), 'utf-8'));
      expect(Object.keys(result.hooks)).toHaveLength(8);
    });
  });

  // ─── autoRegisterClaudeIntegration (integration) ───

  describe('autoRegisterClaudeIntegration', () => {
    it('registers both MCP and hooks in one call', () => {
      // Create a fake app dir with mcp-server.js
      const appDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aniya-app-'));
      fs.writeFileSync(path.join(appDir, 'mcp-server.js'), '// mcp');

      // Mock os.homedir to return tmpDir
      const origHomedir = os.homedir;
      os.homedir = () => tmpDir;

      try {
        mod.autoRegisterClaudeIntegration(appDir);

        // MCP registered
        const claude = JSON.parse(fs.readFileSync(path.join(tmpDir, '.claude.json'), 'utf-8'));
        expect(claude.mcpServers['aniya-companion'].args[0]).toBe(
          path.join(appDir, 'mcp-server.js'));

        // Hooks registered
        const settings = JSON.parse(fs.readFileSync(
          path.join(tmpDir, '.claude', 'settings.json'), 'utf-8'));
        expect(Object.keys(settings.hooks)).toHaveLength(8);
      } finally {
        os.homedir = origHomedir;
        fs.rmSync(appDir, { recursive: true, force: true });
      }
    });
  });
});
