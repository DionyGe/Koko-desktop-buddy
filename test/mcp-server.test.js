import { describe, it, expect, afterEach } from 'vitest';
import { spawn } from 'child_process';
import path from 'path';

const MCP_PATH = path.resolve(import.meta.dirname, '..', 'mcp-server.js');

describe('MCP Server', () => {
  let proc;

  function spawnMCP(env = {}) {
    proc = spawn('node', [MCP_PATH], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, ...env },
    });
    proc.stderr.on('data', () => {}); // drain stderr
  }

  afterEach(() => {
    if (proc && !proc.killed) {
      proc.stdin.end();
      proc.kill();
    }
  });

  function rpc(method, params = {}, spawnEnv = {}) {
    spawnMCP(spawnEnv);

    const responsePromise = new Promise((resolve, reject) => {
      let buf = '';
      const timer = setTimeout(() => reject(new Error('Timeout waiting for MCP response')), 8000);

      proc.stdout.on('data', (chunk) => {
        buf += chunk.toString();
        const headerEnd = buf.indexOf('\r\n\r\n');
        if (headerEnd === -1) return;
        const header = buf.slice(0, headerEnd);
        const match = header.match(/Content-Length:\s*(\d+)/i);
        if (!match) return;
        const len = parseInt(match[1], 10);
        const start = headerEnd + 4;
        if (Buffer.byteLength(buf.slice(start)) < len) return;
        const body = buf.slice(start, start + len);
        clearTimeout(timer);
        try { resolve(JSON.parse(body)); }
        catch (e) { reject(e); }
      });
    });

    const msg = { jsonrpc: '2.0', id: 1, method, params };
    const json = JSON.stringify(msg);
    proc.stdin.write(`Content-Length: ${Buffer.byteLength(json)}\r\n\r\n${json}`);

    return responsePromise;
  }

  it('responds to initialize with protocol version and capabilities', async () => {
    const res = await rpc('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'test', version: '1.0' },
    });
    expect(res.jsonrpc).toBe('2.0');
    expect(res.id).toBe(1);
    expect(res.result.protocolVersion).toBe('2024-11-05');
    expect(res.result.capabilities).toEqual({ tools: {} });
    expect(res.result.serverInfo.name).toBe('aniya-companion');
  });

  it('returns 2 tools on tools/list', async () => {
    const res = await rpc('tools/list');
    expect(res.result.tools).toHaveLength(2);
    const names = res.result.tools.map((t) => t.name);
    expect(names).toEqual(
      expect.arrayContaining(['aniya_express', 'aniya_get_user_state']),
    );
    for (const tool of res.result.tools) {
      expect(tool).toHaveProperty('description');
      expect(tool).toHaveProperty('inputSchema');
    }
  });

  it('returns isError when Aniya is not running (tools/call aniya_get_user_state)', async () => {
    // Point to a port nothing is listening on
    const res = await rpc('tools/call', { name: 'aniya_get_user_state', arguments: {} },
      { ANIYA_BASE: 'http://127.0.0.1:19199' });
    expect(res.result.isError).toBe(true);
    expect(res.result.content[0].text).toContain('not running');
  });

  it('returns isError for unknown tool', async () => {
    const res = await rpc('tools/call', { name: 'nonexistent_tool', arguments: {} });
    expect(res.result.isError).toBe(true);
    expect(res.result.content[0].text).toContain('Unknown tool');
  });

  it('responds to ping with empty result', async () => {
    const res = await rpc('ping');
    expect(res.result).toEqual({});
  });

  it('returns -32601 error for unknown method', async () => {
    const res = await rpc('nonexistent/method');
    expect(res.error).toBeDefined();
    expect(res.error.code).toBe(-32601);
    expect(res.error.message).toContain('Method not found');
  });
});
