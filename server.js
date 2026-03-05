const http = require('http');
const { config, SCHEMA } = require('./config-manager');

const PORT = 19198;

const MAX_BODY_SIZE = 1048576; // 1MB

// Sensitive config keys — values redacted in GET /config response
const SENSITIVE_KEYS = new Set(['llm.apiKey', 'tts.apiKey', 'stt.apiKey']);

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

function startServer(initialWindow) {
  let mainWindow = initialWindow;
  let claudeMonitor = null;

  const server = http.createServer(async (req, res) => {
    // Block cross-origin requests from browsers (prevent CSRF from malicious webpages)
    const origin = req.headers['origin'];
    if (origin) {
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
      } catch (err) {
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
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid JSON' }));
      }

      return;
    }

    // 404 for everything else
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  });

  server.listen(PORT, '127.0.0.1', () => {
    console.log(`Aniya notification server listening on http://127.0.0.1:${PORT}`);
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
  return server;
}

module.exports = { startServer };
