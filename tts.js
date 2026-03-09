// TTS integration — Fish Audio API with system TTS fallback
// Runs in Electron main process, returns temp file path (Fish Audio) or
// { systemTTS: true, estimatedDuration } (macOS `say` fallback)

const { ipcMain } = require('electron');
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { config } = require('./config-manager');

const FISH_API_URL = 'https://api.fish.audio/v1/tts';
const FISH_MODEL_ID_FALLBACK = ''; // Set character.fishVoiceId in config, or leave empty for system voice
const TTS_MAX_CHARS = 100; // Max chars sent to TTS — prevents model repetition loops

// Preprocess text to prevent Fish Audio TTS model from getting stuck in repetition loops.
// Long text confuses the autoregressive decoder; splitting by sentence and capping length
// dramatically reduces the probability of repeated-word artifacts.
function preprocessText(text) {
  if (!text) return '';
  // Strip emoji and special unicode that can confuse TTS
  let cleaned = text.replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '').trim();
  if (!cleaned) return '';
  // Split by sentence delimiters — take first sentence(s) up to TTS_MAX_CHARS
  const sentences = cleaned.split(/(?<=[。！？!?~～\n])/);
  let result = '';
  for (const s of sentences) {
    const trimmed = s.trim();
    if (!trimmed) continue;
    if (result.length + trimmed.length > TTS_MAX_CHARS && result.length > 0) break;
    result += trimmed;
  }
  // If no sentence delimiter found, hard-truncate at TTS_MAX_CHARS
  if (!result) result = cleaned.slice(0, TTS_MAX_CHARS);
  return result;
}

function loadApiKey() {
  // 1. Config manager (schema-managed, supports hot-reload)
  const cfgKey = config.get('tts.apiKey', '');
  if (cfgKey) return cfgKey;
  // 2. Environment variable fallback
  return process.env.FISH_API_KEY || '';
}

let warned = false;
let currentAbort = null;
const tmpFiles = [];  // track ALL temp files for cleanup
let currentSayProcess = null; // track system TTS process for cancellation

function cleanupTmpFiles() {
  while (tmpFiles.length > 0) {
    fs.unlink(tmpFiles.pop(), () => {});
  }
}

function killSystemTTS() {
  if (currentSayProcess) {
    currentSayProcess.kill();
    currentSayProcess = null;
  }
}

// System TTS fallback — uses macOS `say` command
// Only activates if character.systemVoice is explicitly configured
function systemTTSSpeak(text) {
  if (process.platform !== 'darwin') return null;

  const voice = config.get('character.systemVoice', '');
  if (!voice) return null;  // No system voice configured → silent

  killSystemTTS();

  const args = ['-v', voice, text];
  const child = execFile('say', args, { timeout: 15000 }, (err) => {
    if (err && !err.killed) {
      console.warn('[TTS] System say error:', err.message);
    }
  });

  currentSayProcess = child;
  child.on('exit', () => {
    if (currentSayProcess === child) currentSayProcess = null;
  });

  // System TTS speaks ~3.5 chars/sec (CJK estimate)
  const estimatedDuration = Math.max(1.5, text.length / 3.5);
  console.log(`[TTS] System say: "${text.slice(0, 30)}..." (~${estimatedDuration.toFixed(1)}s)`);
  return { systemTTS: true, estimatedDuration };
}

function init() {
  ipcMain.handle('tts-speak', async (_, text) => {
    // Mute mode — skip TTS entirely
    if (config.get('features.mute', false)) return null;

    // Kill any running system TTS before starting new speech
    killSystemTTS();

    if (!text || text.length < 2) return null;

    // Preprocess: truncate to first sentence(s), max TTS_MAX_CHARS
    const processedText = preprocessText(text);
    if (!processedText || processedText.length < 2) return null;

    const apiKey = loadApiKey();
    if (apiKey) warned = false;
    if (!apiKey) {
      // No Fish Audio key → use system TTS (macOS `say`)
      if (!warned) {
        console.log('[TTS] No Fish Audio key — using system TTS fallback');
        warned = true;
      }
      return systemTTSSpeak(processedText);
    }

    const voiceId = config.get('character.fishVoiceId', '') || FISH_MODEL_ID_FALLBACK;
    if (!voiceId) {
      console.warn('[TTS] Fish Audio key set but no voice ID configured (character.fishVoiceId). Using system TTS.');
      return systemTTSSpeak(processedText);
    }

    // Abort any in-flight Fish Audio TTS request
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
          reference_id: voiceId,
          text: processedText,
          format: 'mp3',
          mp3_bitrate: 128,
          temperature: config.get('tts.temperature', 0.2),
          top_p: config.get('tts.topP', 0.5),
          latency: 'normal',
        }),
        signal: abort.signal,
      });

      if (!res.ok) {
        console.error(`[TTS] Fish Audio API error: ${res.status} ${res.statusText}`);
        return null;
      }

      const buffer = await res.arrayBuffer();

      // Write to temp file — clean up previous before writing new
      cleanupTmpFiles();
      const tmpFile = path.join(os.tmpdir(), `aniya-tts-${Date.now()}.mp3`);
      fs.writeFileSync(tmpFile, Buffer.from(buffer));
      tmpFiles.push(tmpFile);

      clearTimeout(timeout);
      console.log(`[TTS] Generated audio for: "${processedText.slice(0, 30)}..." (${buffer.byteLength} bytes → ${tmpFile})`);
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
  killSystemTTS();
  cleanupTmpFiles();
}

module.exports = { init, cleanup };
