import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import http from 'http';
import path from 'path';

vi.mock('../config-manager', () => ({
  config: {
    getSchema: () => ({ schema: {}, groups: [] }),
    getAll: () => ({}),
    setMany: vi.fn(),
  },
  SCHEMA: {},
}));

const SERVER_PATH = path.resolve(import.meta.dirname, '..', 'server.js');

function loadServer() {
  delete require.cache[SERVER_PATH];
  return require(SERVER_PATH);
}

let testPort;

function request(method, urlPath, body) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1',
      port: testPort,
      path: urlPath,
      method,
      headers: { 'Content-Type': 'application/json' },
    }, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => {
        try { resolve({ status: res.statusCode, body: JSON.parse(data) }); }
        catch { resolve({ status: res.statusCode, body: data }); }
      });
    });
    req.on('error', reject);
    if (body !== undefined) req.write(typeof body === 'string' ? body : JSON.stringify(body));
    req.end();
  });
}

function waitForListen(server) {
  return new Promise((resolve, reject) => {
    if (server.listening) return resolve();
    server.on('listening', resolve);
    server.on('error', reject);
  });
}

function closeServer(server) {
  return new Promise((resolve) => server.close(resolve));
}

beforeAll(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterAll(() => vi.restoreAllMocks());

// ─── POST /express ───

describe('POST /express', () => {
  let server, sendSpy;

  beforeAll(async () => {
    sendSpy = vi.fn();
    server = loadServer().startServer(
      { isDestroyed: () => false, webContents: { send: sendSpy } },
      0,
    );
    await waitForListen(server);
    testPort = server.address().port;
  });
  afterAll(() => closeServer(server));

  it('returns 400 for invalid expression', async () => {
    const res = await request('POST', '/express', { expression: 'invalid', bubble: 'hi' });
    expect(res.status).toBe(400);
    expect(res.body.error).toContain('Invalid expression');
  });

  it('returns 400 for invalid particle', async () => {
    const res = await request('POST', '/express', { expression: 'grin', bubble: 'hi', particle: 'invalid' });
    expect(res.status).toBe(400);
    expect(res.body.error).toContain('Invalid particle');
  });

  it('returns 400 for invalid JSON body', async () => {
    const res = await request('POST', '/express', 'not json');
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Invalid JSON');
  });

  it('returns 200 and sends IPC for valid request', async () => {
    const res = await request('POST', '/express', { expression: 'waku', bubble: 'Yay!', particle: 'confetti' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok', expression: 'waku' });
    expect(sendSpy).toHaveBeenCalledWith('agent-express', {
      expression: 'waku',
      bubble: 'Yay!',
      particle: 'confetti',
    });
  });

  it('returns 429 on cooldown (second call within 15s)', async () => {
    const res = await request('POST', '/express', { expression: 'grin', bubble: 'Again' });
    expect(res.status).toBe(429);
    expect(res.body.error).toContain('15 seconds');
  });
});

// ─── GET /user-state ───

describe('GET /user-state', () => {
  let server;

  beforeAll(async () => {
    server = loadServer().startServer(
      { isDestroyed: () => false, webContents: { send: vi.fn() } },
      0,
    );
    await waitForListen(server);
    testPort = server.address().port;
  });
  afterAll(() => closeServer(server));

  it('returns defaults when subsystems are null', async () => {
    const res = await request('GET', '/user-state');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      scene: 'idle',
      claudeStatus: 'idle',
    });
    expect(typeof res.body.hour).toBe('number');
    expect(typeof res.body.isLateNight).toBe('boolean');
  });

  it('returns subsystem values when context is set', async () => {
    server.setContext({
      desktopMonitor: { currentScene: 'coding' },
    });
    server.setClaudeMonitor({
      getStatus: () => 'active',
      _sessionStartTime: Date.now() - 120000,
    });

    const res = await request('GET', '/user-state');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      scene: 'coding',
      claudeStatus: 'active',
      sessionMinutes: 2,
    });
  });
});

