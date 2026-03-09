// TTS audio playback manager
// Handles Fish Audio TTS via IPC, priority protection, and cooldown

// eslint-disable-next-line no-unused-vars -- used as global from app.js
class TTSManager {
  constructor() {
    this._currentAudio = null;
    this._generation = 0;
    this._prioritySpeaking = false;
    this._lastTime = 0;
    this._cooldownMs = 2000;
    this._safetyTimer = null;
  }

  setBubble(bubble) {
    this._bubble = bubble;
  }

  get isPriority() {
    return this._prioritySpeaking;
  }

  setPriority(val) {
    this._prioritySpeaking = val;
  }

  // Core TTS — returns audio duration in seconds, or 0 on failure
  async speak(text) {
    if (!window.aniya || !window.aniya.speak) return 0;
    // Replace character name for TTS pronunciation
    const defaultName = i18n.t('tts.defaultName');
    const charName = window._characterName || defaultName;
    if (charName !== defaultName) {
      text = text.replace(new RegExp(defaultName, 'g'), charName);
    }
    const gen = ++this._generation;
    this._stopCurrent();
    try {
      const filePath = await window.aniya.speak(text);
      // System TTS: audio plays from main process via macOS `say`, no Audio element needed
      if (filePath && typeof filePath === 'object' && filePath.systemTTS) {
        return filePath.estimatedDuration || 2;
      }
      if (!filePath || gen !== this._generation) return 0;
      const audio = new Audio(`file://${filePath}`);
      this._currentAudio = audio;

      // Wait for metadata to get accurate duration (3s timeout fallback)
      const duration = await new Promise((resolve) => {
        const timeout = setTimeout(() => resolve(3), 3000);
        audio.addEventListener('loadedmetadata', () => {
          clearTimeout(timeout);
          resolve(audio.duration || 3);
        }, { once: true });
        audio.addEventListener('error', () => {
          clearTimeout(timeout);
          resolve(3);
        }, { once: true });
      });

      // Safety guard: cap playback at expected max duration for the text length.
      // Chinese speech ≈ 3-4 chars/sec. If audio far exceeds this, the TTS model
      // likely entered a repetition loop. Force-stop to prevent stuck playback.
      // Cap effective length at 120 since main process truncates text before TTS.
      const effectiveChars = Math.min(text.length, 120);
      const maxDurationSec = Math.max(effectiveChars * 0.4, 3) + 3;
      const cappedDuration = Math.min(duration, maxDurationSec);

      audio.play().catch(() => {});

      // Force-stop timer — kills audio if TTS model generated repetitive content
      this._safetyTimer = setTimeout(() => {
        if (this._currentAudio === audio) {
          console.warn(`[TTS] Safety stop: audio exceeded max ${maxDurationSec.toFixed(1)}s for ${text.length} chars`);
          this._stopCurrent();
        }
      }, maxDurationSec * 1000);

      audio.onended = () => {
        clearTimeout(this._safetyTimer);
        if (this._currentAudio === audio) {
          this._currentAudio.src = '';
          this._currentAudio.load();
          this._currentAudio = null;
        }
      };
      return cappedDuration;
    } catch (err) {
      console.warn('[TTS] Playback error:', err.message);
      return 0;
    }
  }

  // Stop current audio playback and clean up
  _stopCurrent() {
    clearTimeout(this._safetyTimer);
    if (this._currentAudio) {
      this._currentAudio.onended = null; // prevent stale onended from firing
      this._currentAudio.pause();
      this._currentAudio.src = '';
      this._currentAudio.load();
      this._currentAudio = null;
    }
  }

  // Speak with 2s cooldown — skips if priority audio is playing
  speakWithCooldown(text) {
    if (this._prioritySpeaking) return;
    const now = Date.now();
    if (now - this._lastTime >= this._cooldownMs) {
      this._lastTime = now;
      this.speak(text);
    }
  }
}
