// Startup greeting + sleep system
// Handles Anya's first words on launch and idle-sleep transition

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
    const slot = StartupGreeting._getTimeSlot();
    const pool = StartupGreeting.GREETINGS[slot];
    const pick = pool[Math.floor(Math.random() * pool.length)];

    this._renderer.setExpression(pick.expr);
    this._renderer.squish('soft');

    this._tts.setPriority(true);
    this._tts.speak(pick.text).then(dur => {
      this._bubble.show(pick.text, Math.max(4000, dur * 1000));
      setTimeout(() => { this._tts.setPriority(false); }, Math.max(500, dur * 1000));
    }).catch(() => { this._tts.setPriority(false); });

    this._mood.adjust(+0.5);
    console.log(`[App] Startup greeting (${slot}): ${pick.text}`);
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
        console.log('[App] Anya fell asleep (idle timeout)');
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

StartupGreeting.GREETINGS = {
  morning: [
    { expr: 'waku', text: 'おはよう！今日も一緒にがんばるます！' },
    { expr: 'grin', text: '朝だ！わくわく～' },
    { expr: 'gesture', text: 'おはよ。ちゃんと寝た？' },
    { expr: 'waku', text: '新しい一日！冒険の始まります！' },
    { expr: 'grin', text: 'アーニャ、準備万端ます' },
  ],
  afternoon: [
    { expr: 'grin', text: 'うぃ、来たます' },
    { expr: 'gesture', text: 'アーニャ、ここにいるます' },
    { expr: 'waku', text: 'お、来た来た。何するます？' },
    { expr: 'surprise', text: 'あ、呼ばれたます？' },
    { expr: 'grin', text: '午後もがんばるます！' },
  ],
  evening: [
    { expr: 'grin', text: 'こんばんは。まだやるます？' },
    { expr: 'smalleye', text: '夜だね...無理しないでます' },
    { expr: 'gesture', text: 'アーニャ、一緒にいるます' },
    { expr: 'grin', text: 'お疲れ。アーニャが見守るます' },
  ],
  lateNight: [
    { expr: 'smalleye', text: 'こんな時間...大丈夫ます？' },
    { expr: 'speechless', text: '...まだ起きてるます？' },
    { expr: 'surprise', text: 'え、今から？アーニャ眠います...' },
    { expr: 'smalleye', text: '遅いね...早く寝るます' },
  ],
};
