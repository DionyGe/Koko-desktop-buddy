// Chat controller — chat panel toggle, Claude CLI integration, message display

class ChatController {
  constructor(renderer, bubble, tts, mood, scene) {
    this._renderer = renderer;
    this._bubble = bubble;
    this._tts = tts;
    this._mood = mood;
    this._scene = scene;
    this._sending = false;
    this._streamingEl = null;
  }

  toggle() {
    const panel = document.getElementById('chat-panel');
    if (!panel) return;

    const isVisible = panel.classList.contains('visible');
    if (isVisible) {
      panel.classList.remove('visible');
      if (this._scene.currentScene === 'chatting') {
        this._scene.onSceneChanged({ scene: this._sceneBeforeChat || 'idle' });
      }
      if (window.aniya) window.aniya.setMousePassthrough(true);
    } else {
      this._sceneBeforeChat = this._scene.currentScene;
      panel.classList.add('visible');
      this._scene.onSceneChanged({ scene: 'chatting' });
      this._renderer.setExpression('default');
      if (window.aniya) window.aniya.setMousePassthrough(false);
      const input = document.getElementById('chat-input');
      if (input) input.focus();
    }
  }

  // Send a message (from text input or voice transcription)
  async send(voiceText) {
    const input = document.getElementById('chat-input');
    const messages = document.getElementById('chat-messages');
    const sendBtn = document.getElementById('chat-send');
    if (!input || !messages) return;

    const text = voiceText || input.value.trim();
    if (!text) return;

    // Prevent concurrent sends — avoids orphaned typing indicators
    if (this._sending) return;
    this._sending = true;
    input.disabled = true;
    if (sendBtn) sendBtn.disabled = true;

    try {
      this._appendMessage(messages, 'user', text);
      if (!voiceText) input.value = '';

      this._renderer.setExpression('surprise');
      const typingEl = this._appendMessage(messages, 'anya', '');
      typingEl.classList.add('chat-typing');
      typingEl.textContent = '···';
      this._streamingEl = typingEl;

      if (window.aniya && window.aniya.chatWithAnya) {
        try {
          const reply = await window.aniya.chatWithAnya(text);
          // Final reply — ensure full text is shown (streaming may have partial)
          typingEl.textContent = reply;
          this._streamingEl = null;
          this._tts.speak(reply).then(dur => {
            this._bubble.show(reply, Math.max(5000, dur * 1000));
          });
          const replyExpr = ChatController._guessReplyExpression(reply);
          this._renderer.setExpression(replyExpr);
          this._mood.adjust(+0.5);
        } catch (err) {
          const msg = err && err.message || '';
          if (msg.includes('API') || msg.includes('key') || msg.includes('401') || msg.includes('403')) {
            typingEl.textContent = 'API 连接出问题了...检查一下密钥？';
          } else if (msg.includes('timeout') || msg.includes('network') || msg.includes('ECONNREFUSED')) {
            typingEl.textContent = '网络好像断了...';
          } else {
            typingEl.textContent = '...出了点问题';
          }
          this._streamingEl = null;
          this._renderer.setExpression('speechless');
        }
      }

      messages.scrollTop = messages.scrollHeight;
    } finally {
      this._sending = false;
      input.disabled = false;
      if (sendBtn) sendBtn.disabled = false;
      input.focus();
    }
  }

  // Handle streaming chunks from LLM bridge
  handleStreamChunk(data) {
    if (data.done) {
      this._streamingEl = null;
      return;
    }
    if (data.chunk && this._streamingEl) {
      if (this._streamingEl.classList.contains('chat-typing')) {
        this._streamingEl.classList.remove('chat-typing');
        this._streamingEl.textContent = '';
      }
      this._streamingEl.textContent += data.chunk;
      const messages = document.getElementById('chat-messages');
      if (messages) messages.scrollTop = messages.scrollHeight;
    }
  }

  bindEvents() {
    const sendBtn = document.getElementById('chat-send');
    const input = document.getElementById('chat-input');
    const closeBtn = document.getElementById('chat-close');
    const chatPanel = document.getElementById('chat-panel');

    if (sendBtn) sendBtn.addEventListener('click', () => this.send());
    if (closeBtn) closeBtn.addEventListener('click', () => this.toggle());

    if (input) {
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          this.send();
        }
      });
    }

    if (chatPanel) {
      chatPanel.addEventListener('mousedown', (e) => {
        e.stopPropagation();
        if (window.aniya) window.aniya.setMousePassthrough(false);
      });
    }
  }

  _appendMessage(container, role, text) {
    const el = document.createElement('div');
    el.className = `chat-msg chat-${role}`;
    el.textContent = text;
    container.appendChild(el);

    while (container.children.length > 20) {
      container.removeChild(container.firstChild);
    }

    container.scrollTop = container.scrollHeight;
    return el;
  }

  static _guessReplyExpression(text) {
    if (/[!！]{2,}|太棒|やった|わくわく/.test(text)) return 'star';
    if (/休息|睡|累|辛苦/.test(text)) return 'cry';
    if (/[?？]|什么|嗯/.test(text)) return 'surprise';
    if (/哈|笑|嘿/.test(text)) return 'grin';
    return 'waku';
  }
}
