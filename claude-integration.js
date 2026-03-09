// Auto-register Aniya's MCP server + HTTP hooks with Claude Code
// Runs on every startup, idempotent, silent failure if Claude not installed

const fs = require('fs');
const path = require('path');
const os = require('os');

const HOOK_EVENTS = [
  'SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse',
  'PostToolUseFailure', 'Stop', 'Notification', 'SessionEnd',
];
const HOOK_URL = 'http://localhost:19198/claude-event';

/**
 * Register MCP server + HTTP hooks with Claude Code.
 * @param {string} appDir — __dirname of the app (to locate mcp-server.js)
 */
function autoRegisterClaudeIntegration(appDir) {
  const home = os.homedir();
  const mcpServerPath = path.join(appDir, 'mcp-server.js');

  registerMCP(home, mcpServerPath);
  registerHooks(home);
}

function registerMCP(home, mcpServerPath) {
  try {
    const claudeJsonPath = path.join(home, '.claude.json');
    let claudeJson = {};
    try { claudeJson = JSON.parse(fs.readFileSync(claudeJsonPath, 'utf-8')); } catch { /* new file */ }

    if (!claudeJson.mcpServers) claudeJson.mcpServers = {};

    const existing = claudeJson.mcpServers['aniya-companion'];
    if (!existing) {
      claudeJson.mcpServers['aniya-companion'] = {
        type: 'stdio',
        command: 'node',
        args: [mcpServerPath],
        env: {},
      };
      fs.writeFileSync(claudeJsonPath, JSON.stringify(claudeJson, null, 2));
      console.log('[MCP] Auto-registered aniya-companion MCP server');
    } else if (existing.args && existing.args[0] !== mcpServerPath) {
      existing.args = [mcpServerPath];
      fs.writeFileSync(claudeJsonPath, JSON.stringify(claudeJson, null, 2));
      console.log('[MCP] Updated aniya-companion MCP server path');
    }
  } catch (err) {
    console.warn('[MCP] Auto-register skipped:', err.message);
  }
}

function registerHooks(home) {
  try {
    const claudeDir = path.join(home, '.claude');
    if (!fs.existsSync(claudeDir)) return;

    const settingsPath = path.join(claudeDir, 'settings.json');
    let settings = {};
    try { settings = JSON.parse(fs.readFileSync(settingsPath, 'utf-8')); } catch { /* new file */ }

    if (!settings.hooks) settings.hooks = {};

    let modified = false;
    for (const event of HOOK_EVENTS) {
      if (!settings.hooks[event]) settings.hooks[event] = [];
      const exists = settings.hooks[event].some(matcher =>
        matcher.hooks && matcher.hooks.some(h => h.url === HOOK_URL));
      if (!exists) {
        settings.hooks[event].push({ hooks: [{ type: 'http', url: HOOK_URL, timeout: 3 }] });
        modified = true;
      }
    }

    if (modified) {
      fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2));
      console.log('[Hooks] Auto-registered Claude Code hooks');
    }
  } catch (err) {
    console.warn('[Hooks] Auto-register skipped:', err.message);
  }
}

module.exports = { autoRegisterClaudeIntegration, registerMCP, registerHooks, HOOK_EVENTS, HOOK_URL };
