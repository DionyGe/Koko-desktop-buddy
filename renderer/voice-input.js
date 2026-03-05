// Voice input module — microphone recording + STT integration
// Toggle mode: click mic button to start, click again to stop and transcribe

class VoiceInput {
  constructor(renderer, bubble, tts, mood) {
    this._renderer = renderer;
    this._bubble = bubble;
    this._tts = tts;
    this._mood = mood;
    this._recording = false;
    this._starting = false; // guard against double-click during getUserMedia
    this._mediaRecorder = null;
    this._audioChunks = [];
    this._stream = null;
    this._onTranscription = null; // callback: (text) => void
    this._maxDurationTimer = null;
    this._prevExpression = null;
  }

  setOnTranscription(callback) {
    this._onTranscription = callback;
  }

  get isRecording() {
    return this._recording;
  }

  async toggle() {
    if (this._recording) {
      this.stop();
    } else {
      await this.start();
    }
  }

  async start() {
    if (this._recording || this._starting) return;
    this._starting = true;

    // Check microphone permission
    if (window.aniya && window.aniya.checkMicPermission) {
      const status = await window.aniya.checkMicPermission();
      if (status !== 'granted') {
        this._starting = false;
        this._bubble.show('麦克风权限被拒绝了...', 3000);
        this._renderer.setExpression('cry');
        this._tts.speakWithCooldown('呜...麦克风用不了...');
        return;
      }
    }

    try {
      this._stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      this._audioChunks = [];
      this._mediaRecorder = new MediaRecorder(this._stream, {
        mimeType: 'audio/webm;codecs=opus',
      });

      this._mediaRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) this._audioChunks.push(e.data);
      };

      this._mediaRecorder.onstop = () => this._handleRecordingComplete();

      this._mediaRecorder.start();
      this._recording = true;

      // Auto-stop after 60 seconds to prevent infinite recording
      this._maxDurationTimer = setTimeout(() => {
        if (this._recording) {
          console.log('[VoiceInput] Max duration reached, auto-stopping');
          this.stop();
        }
      }, 60000);
      this._starting = false;

      // Visual feedback — Aniya is listening
      this._prevExpression = this._renderer.currentExpression;
      this._renderer.setExpression('gesture');
      this._bubble.show('在听呢...', 0); // duration 0 = stay until dismissed

      this._updateMicButton(true);
    } catch (err) {
      this._starting = false;
      console.error('[VoiceInput] getUserMedia error:', err);
      this._bubble.show('麦克风打不开...', 3000);
      this._renderer.setExpression('speechless');
    }
  }

  stop() {
    if (!this._recording || !this._mediaRecorder) return;
    clearTimeout(this._maxDurationTimer);

    this._recording = false;
    this._mediaRecorder.stop();

    // Dismiss the recording bubble so notifications can show
    this._bubble.hide();

    // Stop all tracks
    if (this._stream) {
      this._stream.getTracks().forEach(t => t.stop());
      this._stream = null;
    }

    this._updateMicButton(false);
  }

  async _handleRecordingComplete() {
    if (this._audioChunks.length === 0) {
      this._bubble.hide();
      return;
    }

    // Show processing state
    this._renderer.setExpression('surprise');
    this._bubble.show('在想呢...', 0);

    try {
      const blob = new Blob(this._audioChunks, { type: 'audio/webm' });
      const arrayBuffer = await blob.arrayBuffer();

      if (!window.aniya || !window.aniya.transcribe) {
        this._bubble.show('语音功能还没准备好...', 3000);
        return;
      }

      const result = await window.aniya.transcribe(arrayBuffer);

      this._bubble.hide();

      if (result.error) {
        console.error('[VoiceInput] Transcription error:', result.error);
        this._renderer.setExpression('speechless');
        if (/API key|No Groq|key configured/i.test(result.error)) {
          this._bubble.show('语音功能需要 Groq API Key~', 4000);
        } else {
          this._bubble.show('没听清楚...再说一次？', 3000);
          this._tts.speakWithCooldown('嗯？没听清楚...');
        }
        return;
      }

      if (!result.text || result.text.length === 0) {
        this._renderer.setExpression('surprise');
        this._bubble.show('嗯？什么都没听到...', 3000);
        return;
      }

      // Pass transcription to chat flow
      if (this._onTranscription) {
        this._onTranscription(result.text);
      }
    } catch (err) {
      console.error('[VoiceInput] Processing error:', err);
      this._bubble.hide();
      this._renderer.setExpression('speechless');
      this._bubble.show('出了点问题...', 3000);
    }
  }

  _updateMicButton(recording) {
    const btn = document.getElementById('chat-mic');
    if (!btn) return;
    btn.classList.toggle('recording', recording);
    btn.textContent = recording ? '⏹' : '🎤';
  }

  bindButton() {
    const btn = document.getElementById('chat-mic');
    if (btn) {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.toggle();
      });
    }
  }
}
