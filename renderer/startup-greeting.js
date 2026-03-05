// Startup greeting + sleep system
// Handles character's first words on launch and idle-sleep transition

class StartupGreeting {
  constructor(renderer, bubble, tts, mood, particles) {
    this._renderer = renderer;
    this._bubble = bubble;
    this._tts = tts;
    this._mood = mood;
    this._particles = particles;

    this._sleepTimer = null;
    this._sleepMs = 3 * 60 * 1000; // 3 min idle → sleep
    this._getScene = null; // set via setSceneGetter
  }

  setSceneGetter(fn) {
    this._getScene = fn;
  }

  play() {
    // Always try memory greeting first; main process controls probability
    this._tryMemoryGreeting();
  }

  async _tryMemoryGreeting() {
    try {
      if (window.aniya && window.aniya.getMemoryGreeting) {
        const memCtx = await window.aniya.getMemoryGreeting();
        if (memCtx && memCtx.text) {
          this._renderer.setExpression(memCtx.expression || 'grin');
          this._renderer.squish('soft');
          this._tts.setPriority(true);
          this._tts.speak(memCtx.text).then(dur => {
            this._bubble.show(memCtx.text, Math.max(4000, dur * 1000));
            setTimeout(() => { this._tts.setPriority(false); }, Math.max(500, dur * 1000));
          }).catch(() => { this._tts.setPriority(false); });
          this._mood.adjust(+0.5);
          console.log(`[App] Memory greeting: ${memCtx.text}`);
          return;
        }
      }
    } catch (e) {
      console.warn('[App] Memory greeting failed, falling back to pool:', e.message);
    }
    // Fallback to pool greeting
    this._playPoolGreeting();
  }

  async _playPoolGreeting() {
    // Fetch character name for greeting templates
    let charName = '可可';
    try {
      if (window.aniya && window.aniya.getCharacterConfig) {
        const cfg = await window.aniya.getCharacterConfig();
        if (cfg && cfg.name) charName = cfg.name;
      }
    } catch (_) {}

    const slot = StartupGreeting._getTimeSlot();
    const pool = StartupGreeting.GREETINGS[slot];
    const pick = pool[Math.floor(Math.random() * pool.length)];
    const text = pick.text.replace(/\{name\}/g, charName);

    this._renderer.setExpression(pick.expr);
    this._renderer.squish('soft');

    this._tts.setPriority(true);
    this._tts.speak(text).then(dur => {
      this._bubble.show(text, Math.max(4000, dur * 1000));
      setTimeout(() => { this._tts.setPriority(false); }, Math.max(500, dur * 1000));
    }).catch(() => { this._tts.setPriority(false); });

    this._mood.adjust(+0.5);
    console.log(`[App] Startup greeting (${slot}): ${text}`);
  }

  resetSleepTimer() {
    clearTimeout(this._sleepTimer);
    this._sleepTimer = setTimeout(() => {
      const scene = this._getScene ? this._getScene() : 'idle';
      if (scene === 'idle') {
        this._renderer.transitionExpression('sleep');
        if (this._particles) {
          this._particles.startAmbient('zzz', 2500);
        }
        console.log('[App] Character fell asleep (idle timeout)');
      }
    }, this._sleepMs);
  }

  static _getTimeSlot() {
    const h = new Date().getHours();
    if (h >= 6 && h < 12) return 'morning';
    if (h >= 12 && h < 18) return 'afternoon';
    if (h >= 18 && h < 23) return 'evening';
    return 'lateNight';
  }
}

// Template greetings — {name} is replaced with character name at runtime
StartupGreeting.GREETINGS = {
  morning: [
    { expr: 'waku', text: '早上好！今天也一起加油呀！' },
    { expr: 'grin', text: '早上啦！好开心～' },
    { expr: 'gesture', text: '早呀，昨晚睡好了嘛？' },
    { expr: 'waku', text: '新的一天！冒险开始啦！' },
    { expr: 'grin', text: '{name}准备好了哦' },
  ],
  afternoon: [
    { expr: 'grin', text: '嘿，你来啦' },
    { expr: 'gesture', text: '{name}在这里呢' },
    { expr: 'waku', text: '哦，来了来了，要做什么呀？' },
    { expr: 'surprise', text: '啊，是在叫{name}吗？' },
    { expr: 'grin', text: '下午也加油呀！' },
  ],
  evening: [
    { expr: 'grin', text: '晚上好，还要继续嘛？' },
    { expr: 'smalleye', text: '天黑了呢...不要太勉强啦' },
    { expr: 'gesture', text: '{name}会陪着你的' },
    { expr: 'grin', text: '辛苦啦，{name}看着你呢' },
  ],
  lateNight: [
    { expr: 'smalleye', text: '这么晚了...没事吧？' },
    { expr: 'speechless', text: '...还没睡呢？' },
    { expr: 'surprise', text: '诶，现在才来？{name}好困呀...' },
    { expr: 'smalleye', text: '好晚了呢...快去睡啦' },
  ],
};
