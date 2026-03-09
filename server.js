const http = require('http');
const { config, SCHEMA } = require('./config-manager');

const PORT = 19198;

const MAX_BODY_SIZE = 1048576; // 1MB

// Sensitive config keys — values redacted in GET /config response
const SENSITIVE_KEYS = new Set(['llm.apiKey', 'tts.apiKey']);

// Helper: read POST body as JSON (with size limit)
function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_SIZE) {
        req.destroy();
        reject(new Error('Request body too large'));
        return;
      }
      body += chunk.toString();
    });
    req.on('end', () => {
      try { resolve(JSON.parse(body)); }
      catch (err) { reject(err); }
    });
    req.on('error', reject);
  });
}

// Valid values for /express endpoint
const VALID_EXPRESSIONS = new Set([
  'default', 'grin', 'waku', 'gesture', 'smalleye', 'question',
  'surprise', 'star', 'shock', 'angry', 'cry', 'bigcry',
  'peanut', 'costume', 'speechless', 'sleep',
]);
const VALID_PARTICLES = new Set(['stars', 'hearts', 'confetti', 'tears', 'angry', 'notes']);

// Cooldown tracker for API endpoints (prevents AI agent spam)
const cooldowns = {};
function checkCooldown(key, ms) {
  const now = Date.now();
  if (cooldowns[key] && now - cooldowns[key] < ms) return false;
  cooldowns[key] = now;
  return true;
}

function startServer(initialWindow, port = PORT) {
  let mainWindow = initialWindow;
  let claudeMonitor = null;
  let ctx = {}; // subsystem references (e.g. desktopMonitor)

  const server = http.createServer(async (req, res) => {
    // Block cross-origin requests from browsers (prevent CSRF from malicious webpages)
    // Check both Origin and Referer headers — some browsers omit Origin in certain conditions
    const origin = req.headers['origin'] || req.headers['referer'];
    if (origin && !origin.startsWith('file://') && !origin.startsWith('http://127.0.0.1')) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Cross-origin requests not allowed' }));
      return;
    }

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    // Health check
    if (req.method === 'GET' && req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok', app: 'aniya-companion' }));
      return;
    }

    // ─── Config API ───

    // GET /config — return config values with schema (sensitive values redacted)
    if (req.method === 'GET' && req.url === '/config') {
      const { schema, groups } = config.getSchema();
      const values = config.getAll();
      // Redact sensitive values
      for (const key of SENSITIVE_KEYS) {
        if (values[key] && values[key].value) {
          values[key] = { ...values[key], value: '***' };
        }
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ schema, groups, values }));
      return;
    }

    // POST /config — update config values { key: value, ... } (schema keys only)
    if (req.method === 'POST' && req.url === '/config') {
      try {
        const data = await readBody(req);
        // Filter to schema-defined keys only
        const filtered = {};
        for (const [key, value] of Object.entries(data)) {
          if (key in SCHEMA) {
            filtered[key] = value;
          }
        }
        if (Object.keys(filtered).length === 0) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'No valid config keys provided' }));
          return;
        }
        config.setMany(filtered);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'saved', updated: Object.keys(filtered) }));
      } catch (_err) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid JSON' }));
      }
      return;
    }

    // Claude Code hook events → ClaudeMonitor
    if (req.method === 'POST' && req.url === '/claude-event') {
      try {
        const data = await readBody(req);
        if (claudeMonitor) claudeMonitor.handleEvent(data);
      } catch (_) {
        // Silently accept even malformed data — don't block Claude
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
      return;
    }

    // Notification endpoint
    if (req.method === 'POST' && req.url === '/notify') {
      try {
        const data = await readBody(req);
        // Forward to renderer via IPC
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('notify', {
            event: data.event || '',
            type: data.type || '',
            title: data.title || '',
            text: data.text || '',
          });
        }

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'received' }));
      } catch (_err) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid JSON' }));
      }

      return;
    }

    // ─── Agent API ───
    // These endpoints are framework-agnostic (MCP, OpenClaw Skill, or direct HTTP)

    // POST /express — trigger expression + bubble + optional particles
    if (req.method === 'POST' && req.url === '/express') {
      try {
        const data = await readBody(req);
        const expr = data.expression || 'grin';
        if (!VALID_EXPRESSIONS.has(expr)) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: `Invalid expression. Valid: ${[...VALID_EXPRESSIONS].join(', ')}` }));
          return;
        }
        if (data.particle && !VALID_PARTICLES.has(data.particle)) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: `Invalid particle. Valid: ${[...VALID_PARTICLES].join(', ')}` }));
          return;
        }
        if (!checkCooldown('express', 15000)) {
          res.writeHead(429, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Too frequent. Wait 15 seconds between calls.' }));
          return;
        }
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('agent-express', {
            expression: expr,
            bubble: data.bubble || '',
            particle: data.particle || null,
          });
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'ok', expression: expr }));
      } catch (_err) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid JSON' }));
      }
      return;
    }

    // GET /user-state — return current user state for AI agent context
    if (req.method === 'GET' && req.url === '/user-state') {
      const hour = new Date().getHours();
      const state = {
        scene: ctx.desktopMonitor ? ctx.desktopMonitor.currentScene : 'idle',
        isLateNight: hour >= 23 || hour < 5,
        hour,
        claudeStatus: claudeMonitor ? claudeMonitor.getStatus() : 'idle',
      };
      // Add session duration from Claude monitor
      if (claudeMonitor && claudeMonitor._sessionStartTime > 0) {
        state.sessionMinutes = Math.round((Date.now() - claudeMonitor._sessionStartTime) / 60000);
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(state));
      return;
    }

    // 404 for everything else
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  });

  // 10s request timeout to prevent slow-loris style resource exhaustion
  server.setTimeout(10000);

  server.listen(port, '127.0.0.1', () => {
    console.log(`Aniya notification server listening on http://127.0.0.1:${server.address().port}`);
  });

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`Port ${PORT} is already in use. Notification server disabled.`);
    } else {
      console.error('Server error:', err);
    }
  });

  server.updateWindow = (win) => { mainWindow = win; };
  server.setClaudeMonitor = (monitor) => { claudeMonitor = monitor; };
  server.setContext = (newCtx) => { ctx = { ...ctx, ...newCtx }; };
  return server;
}

module.exports = { startServer };
