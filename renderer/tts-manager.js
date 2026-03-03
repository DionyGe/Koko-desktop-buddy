// TTS audio playback manager
// Handles Fish Audio TTS via IPC, priority protection, and cooldown

class TTSManager {
  constructor() {
    this._currentAudio = null;
    this._generation = 0;
    this._prioritySpeaking = false;
    this._lastTime = 0;
    this._cooldownMs = 2000;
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
    const gen = ++this._generation;
    if (this._currentAudio) {
      this._currentAudio.pause();
      this._currentAudio = null;
    }
    try {
      const filePath = await window.aniya.speak(text);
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

      audio.play().catch(() => {});
      audio.onended = () => {
        if (this._currentAudio === audio) this._currentAudio = null;
      };
      return duration;
    } catch (err) {
      console.warn('[TTS] Playback error:', err.message);
      return 0;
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
