// Groq Whisper STT integration — speech-to-text via Groq API
// Runs in Electron main process, receives audio buffer from renderer, returns transcription text

const { ipcMain, systemPreferences } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');

const GROQ_API_URL = 'https://api.groq.com/openai/v1/audio/transcriptions';
const GROQ_MODEL = 'whisper-large-v3-turbo';

function loadApiKey() {
  // 1. Environment variable
  if (process.env.GROQ_API_KEY) return process.env.GROQ_API_KEY;
  // 2. Config file (~/.aniya-config.json)
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.aniya-config.json'), 'utf-8'));
    if (cfg.groqApiKey) return cfg.groqApiKey;
  } catch (_) {}
  return null;
}

let currentAbort = null;

function init() {
  const apiKey = loadApiKey();
  if (!apiKey) {
    console.warn('[STT] No Groq API key found. Set GROQ_API_KEY env var or add groqApiKey to ~/.aniya-config.json');
  }

  // Check microphone permission on macOS
  ipcMain.handle('stt-check-mic', async () => {
    if (process.platform !== 'darwin') return 'granted';
    const status = systemPreferences.getMediaAccessStatus('microphone');
    if (status === 'granted') return 'granted';
    if (status === 'not-determined') {
      const granted = await systemPreferences.askForMediaAccess('microphone');
      return granted ? 'granted' : 'denied';
    }
    return status; // 'denied' or 'restricted'
  });

  // Transcribe audio buffer
  ipcMain.handle('stt-transcribe', async (_, audioBuffer) => {
    const key = loadApiKey();
    if (!key) {
      return { error: 'No Groq API key configured' };
    }

    // Abort any in-flight STT request
    if (currentAbort) {
      currentAbort.abort();
      currentAbort = null;
    }

    const abort = new AbortController();
    currentAbort = abort;

    // Auto-abort after 30s
    const timeout = setTimeout(() => abort.abort(), 30000);

    try {
      // Build multipart form data directly from IPC buffer
      const blob = new Blob([Buffer.from(audioBuffer)], { type: 'audio/webm' });

      const form = new FormData();
      form.append('file', blob, 'audio.webm');
      form.append('model', GROQ_MODEL);
      form.append('language', 'zh');
      form.append('response_format', 'json');

      const res = await fetch(GROQ_API_URL, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${key}`,
        },
        body: form,
        signal: abort.signal,
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        console.error(`[STT] Groq API error: ${res.status} ${res.statusText} — ${errText}`);
        return { error: `API error: ${res.status}` };
      }

      const result = await res.json();
      clearTimeout(timeout);

      const text = (result.text || '').trim();
      console.log(`[STT] Transcribed: "${text.slice(0, 50)}${text.length > 50 ? '...' : ''}"`);
      return { text };
    } catch (err) {
      clearTimeout(timeout);
      if (err.name === 'AbortError') return { error: 'cancelled' };
      console.error('[STT] Error:', err.message);
      return { error: err.message };
    } finally {
      if (currentAbort === abort) currentAbort = null;
    }
  });

  console.log(`[STT] Groq Whisper STT initialized${apiKey ? '' : ' (NO API KEY)'}`);
}

module.exports = { init };
