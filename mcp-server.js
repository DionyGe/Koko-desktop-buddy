#!/usr/bin/env node
// Aniya Companion MCP Server — exposes Aniya's Agent API as MCP tools for Claude Code
// Zero dependencies — pure Node.js stdlib, communicates with Aniya via HTTP (localhost:19198)
// Protocol: JSON-RPC 2.0 over stdio (MCP specification)

const http = require('http');

const ANIYA_BASE = process.env.ANIYA_BASE || 'http://127.0.0.1:19198';

// ─── MCP Tool Definitions ───

const TOOLS = [
  {
    name: 'aniya_express',
    description:
      'Make Aniya (the desktop companion) show an expression, say something, and optionally play a particle effect. ' +
      'Use this to react to significant moments: celebrating a completed task, comforting the user after an error, ' +
      'or expressing surprise at an interesting discovery. Do NOT call this on every turn — only for meaningful events.',
    inputSchema: {
      type: 'object',
      properties: {
        expression: {
          type: 'string',
          enum: [
            'default', 'grin', 'waku', 'gesture', 'smalleye', 'question',
            'surprise', 'star', 'shock', 'angry', 'cry', 'bigcry',
            'peanut', 'costume', 'speechless', 'sleep',
          ],
          description:
            'Expression to show. Common ones: waku (excited/celebrating), grin (happy), ' +
            'star (impressed), cry (sad/error), surprise (unexpected), gesture (pointing out something)',
        },
        bubble: {
          type: 'string',
          description: 'What Aniya says. Keep it short, cute, and in character (playful, curious).',
        },
        particle: {
          type: 'string',
          enum: ['stars', 'hearts', 'confetti', 'tears', 'angry', 'notes'],
          description: 'Optional particle effect. confetti for celebrations, stars for achievements, hearts for affection.',
        },
      },
      required: ['expression', 'bubble'],
    },
  },
  {
    name: 'aniya_get_user_state',
    description:
      'Get the user\'s current state from the Aniya desktop companion. Returns: current scene (working/idle/music/browsing), ' +
      'mood, time of day, whether it\'s late night, and Claude session duration. ' +
      'Call this when you want to be considerate of the user\'s state, e.g., before a long task or when deciding tone.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
];

// ─── HTTP helpers ───

function httpRequest(method, path, body) {
  return new Promise((resolve, reject) => {
    const url = new URL(path, ANIYA_BASE);
    const options = {
      hostname: url.hostname,
      port: url.port,
      path: url.pathname,
      method,
      headers: { 'Content-Type': 'application/json' },
      timeout: 5000,
    };

    const req = http.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, data: JSON.parse(data) });
        } catch {
          resolve({ status: res.statusCode, data: { raw: data } });
        }
      });
    });

    req.on('error', (err) => reject(err));
    req.on('timeout', () => { req.destroy(); reject(new Error('Request timeout')); });

    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

// ─── Tool execution ───

async function executeTool(name, args) {
  try {
    switch (name) {
      case 'aniya_express': {
        const res = await httpRequest('POST', '/express', {
          expression: args.expression,
          bubble: args.bubble || '',
          particle: args.particle || undefined,
        });
        if (res.status === 429) return { content: [{ type: 'text', text: 'Cooldown active. Wait 15 seconds.' }], isError: true };
        if (res.status !== 200) return { content: [{ type: 'text', text: `Error: ${JSON.stringify(res.data)}` }], isError: true };
        return { content: [{ type: 'text', text: `Aniya showed "${args.expression}" and said: "${args.bubble}"` }] };
      }

      case 'aniya_get_user_state': {
        const res = await httpRequest('GET', '/user-state');
        if (res.status !== 200) return { content: [{ type: 'text', text: 'Could not reach Aniya.' }], isError: true };
        return { content: [{ type: 'text', text: JSON.stringify(res.data, null, 2) }] };
      }

      default:
        return { content: [{ type: 'text', text: `Unknown tool: ${name}` }], isError: true };
    }
  } catch (err) {
    return {
      content: [{ type: 'text', text: `Aniya is not running (${err.message}). Start the Aniya Companion app first.` }],
      isError: true,
    };
  }
}

// ─── JSON-RPC / MCP stdio transport ───

let buffer = '';

function sendResponse(id, result) {
  const msg = JSON.stringify({ jsonrpc: '2.0', id, result });
  process.stdout.write(`Content-Length: ${Buffer.byteLength(msg)}\r\n\r\n${msg}`);
}

function sendError(id, code, message) {
  const msg = JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } });
  process.stdout.write(`Content-Length: ${Buffer.byteLength(msg)}\r\n\r\n${msg}`);
}

function _sendNotification(method, params) {
  const msg = JSON.stringify({ jsonrpc: '2.0', method, params });
  process.stdout.write(`Content-Length: ${Buffer.byteLength(msg)}\r\n\r\n${msg}`);
}

async function handleMessage(message) {
  const { id, method, params } = message;

  switch (method) {
    case 'initialize':
      sendResponse(id, {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'aniya-companion', version: '0.4.0' },
      });
      break;

    case 'notifications/initialized':
      // Client acknowledged initialization — no response needed
      break;

    case 'tools/list':
      sendResponse(id, { tools: TOOLS });
      break;

    case 'tools/call': {
      const { name, arguments: args } = params || {};
      const result = await executeTool(name, args || {});
      sendResponse(id, result);
      break;
    }

    case 'ping':
      sendResponse(id, {});
      break;

    default:
      if (id !== undefined) {
        sendError(id, -32601, `Method not found: ${method}`);
      }
      // Ignore unknown notifications (no id)
      break;
  }
}

function parseMessages() {
  while (true) {
    // Look for Content-Length header
    const headerEnd = buffer.indexOf('\r\n\r\n');
    if (headerEnd === -1) return;

    const header = buffer.slice(0, headerEnd);
    const match = header.match(/Content-Length:\s*(\d+)/i);
    if (!match) {
      // Malformed header — skip past it
      buffer = buffer.slice(headerEnd + 4);
      continue;
    }

    const contentLength = parseInt(match[1], 10);
    const bodyStart = headerEnd + 4;
    if (buffer.length < bodyStart + contentLength) return; // incomplete body

    const body = buffer.slice(bodyStart, bodyStart + contentLength);
    buffer = buffer.slice(bodyStart + contentLength);

    try {
      const message = JSON.parse(body);
      handleMessage(message);
    } catch {
      // Skip malformed JSON
    }
  }
}

// ─── Start ───

process.stdin.setEncoding('utf-8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  parseMessages();
});

process.stdin.on('end', () => {
  process.exit(0);
});

// Prevent unhandled rejection crashes
process.on('unhandledRejection', () => {});
