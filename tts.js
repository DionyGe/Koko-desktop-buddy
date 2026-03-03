// Fish Audio TTS integration — text-to-speech via Fish Audio API
// Runs in Electron main process, returns temp file path to renderer

const { ipcMain } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');

const FISH_API_URL = 'https://api.fish.audio/v1/tts';
const FISH_MODEL_ID = 'c3c5599aec5c45e1a4c826baae1e08f8'; // Anya Forger voice

function loadApiKey() {
  // 1. Environment variable
  if (process.env.FISH_API_KEY) return process.env.FISH_API_KEY;
  // 2. Config file (~/.aniya-config.json)
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.aniya-config.json'), 'utf-8'));
    if (cfg.fishApiKey) return cfg.fishApiKey;
  } catch (_) {}
  return '';
}

let warned = false;
let currentAbort = null;
let lastTmpFile = null;

function cleanupTmpFile() {
  if (lastTmpFile) {
    fs.unlink(lastTmpFile, () => {});
    lastTmpFile = null;
  }
}

function init() {
  ipcMain.handle('tts-speak', async (_, text) => {
    const apiKey = loadApiKey();
    if (apiKey) warned = false;
    if (!apiKey) {
      if (!warned) {
        console.warn('[TTS] No API key configured — TTS disabled. Set FISH_API_KEY env var or fishApiKey in ~/.aniya-config.json');
        warned = true;
      }
      return null;
    }

    if (!text || text.length < 2) return null;

    // Abort any in-flight TTS request
    if (currentAbort) {
      currentAbort.abort();
      currentAbort = null;
    }

    const abort = new AbortController();
    currentAbort = abort;

    // Auto-abort after 15s to prevent hanging on API issues
    const timeout = setTimeout(() => abort.abort(), 15000);

    try {
      const res = await fetch(FISH_API_URL, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          reference_id: FISH_MODEL_ID,
          text: text,
          format: 'mp3',
          mp3_bitrate: 128,
        }),
        signal: abort.signal,
      });

      if (!res.ok) {
        console.error(`[TTS] Fish Audio API error: ${res.status} ${res.statusText}`);
        return null;
      }

      const buffer = await res.arrayBuffer();

      // Write to temp file instead of base64 encoding
      cleanupTmpFile();
      const tmpFile = path.join(os.tmpdir(), `aniya-tts-${Date.now()}.mp3`);
      fs.writeFileSync(tmpFile, Buffer.from(buffer));
      lastTmpFile = tmpFile;

      clearTimeout(timeout);
      console.log(`[TTS] Generated audio for: "${text.slice(0, 30)}..." (${buffer.byteLength} bytes → ${tmpFile})`);
      return tmpFile;
    } catch (err) {
      clearTimeout(timeout);
      if (err.name === 'AbortError') return null; // cancelled by newer request
      console.error('[TTS] Error:', err.message);
      return null;
    } finally {
      if (currentAbort === abort) currentAbort = null;
    }
  });

  console.log('[TTS] Fish Audio TTS initialized');
}

function cleanup() {
  cleanupTmpFile();
}

module.exports = { init, cleanup };
