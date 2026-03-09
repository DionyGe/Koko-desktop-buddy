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

  async play() {
    // Priority 0: First-launch guide
    const onboarded = await this._checkOnboarded();
    if (!onboarded) {
      this._playFirstLaunch();
      return;
    }

    // Priority 1: Holiday greeting (pure date logic)
    const holiday = await this._checkHoliday();
    if (holiday) {
      this._playSpecial(holiday);
      return;
    }

    // Priority 2: Pool greeting
    this._playPoolGreeting();
  }

  async _checkOnboarded() {
    try {
      if (window.aniya && window.aniya.getOnboarded) {
        return await window.aniya.getOnboarded();
      }
    } catch (_) {}
    return true; // fail-safe: skip guide if IPC unavailable
  }

  async _playFirstLaunch() {
    let charName = i18n.t('startup.defaultName');
    try {
      if (window.aniya && window.aniya.getCharacterConfig) {
        const cfg = await window.aniya.getCharacterConfig();
        if (cfg && cfg.name) charName = cfg.name;
      }
    } catch (_) {}

    const welcome = i18n.t('startup.firstLaunch.welcome', { name: charName });
    const tips = [
      { text: i18n.t('startup.firstLaunch.tipClick', { name: charName }),      expr: 'waku' },
      { text: i18n.t('startup.firstLaunch.tipRightClick', { name: charName }), expr: 'grin' },
      { text: i18n.t('startup.firstLaunch.tipTray', { name: charName }),       expr: 'gesture' },
    ];

    // Step 1: Excited welcome
    this._renderer.setExpression('star');
    this._renderer.squish('hard');
    this._particles.emit('confetti');
    this._tts.setPriority(true);
    this._tts.speak(welcome).then(dur => {
      this._bubble.show(welcome, Math.max(5000, dur * 1000));
      setTimeout(() => { this._tts.setPriority(false); }, Math.max(500, dur * 1000));
    }).catch(() => { this._tts.setPriority(false); });
    this._mood.adjust(+2);

    // Step 2: Timed tips sequence
    let delay = 6000;
    for (const tip of tips) {
      setTimeout(() => {
        this._renderer.setExpression(tip.expr);
        this._renderer.squish('soft');
        this._bubble.show(tip.text, 5000);
      }, delay);
      delay += 6000;
    }

    // Mark onboarding complete
    setTimeout(() => {
      if (window.aniya && window.aniya.setOnboarded) {
        window.aniya.setOnboarded();
      }
    }, delay);

    console.log('[App] First launch guide started');
  }

  async _playPoolGreeting() {
    // Fetch character name for greeting templates
    let charName = i18n.t('startup.defaultName');
    try {
      if (window.aniya && window.aniya.getCharacterConfig) {
        const cfg = await window.aniya.getCharacterConfig();
        if (cfg && cfg.name) charName = cfg.name;
      }
    } catch (_) {}

    const slot = StartupGreeting._getTimeSlot();
    const exprs = StartupGreeting.EXPRESSIONS[slot];
    const texts = i18n.tAll(`startup.greeting.${slot}`);
    const idx = Math.floor(Math.random() * texts.length);
    const text = texts[idx].replace(/\{name\}/g, charName);
    const pick = { expr: exprs[idx % exprs.length], text };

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
        console.log('[App] Character fell asleep (idle timeout)');
      }
    }, this._sleepMs);
  }

  _playSpecial(special) {
    this._renderer.setExpression(special.expression);
    this._renderer.squish('hard');
    if (special.particles) this._particles.emit(special.particles);
    this._tts.setPriority(true);
    this._tts.speak(special.text).then(dur => {
      this._bubble.show(special.text, Math.max(6000, dur * 1000), null, 'anniversary');
      setTimeout(() => { this._tts.setPriority(false); }, Math.max(500, dur * 1000));
    }).catch(() => { this._tts.setPriority(false); });
    this._mood.adjust(+2);
    console.log(`[App] Special greeting: ${special.text}`);
  }

  // --- Holiday Greeting ---
  async _checkHoliday() {
    try {
      const holiday = StartupGreeting._getTodayHoliday();
      if (!holiday) return null;
      const text = i18n.t(`holidays.${holiday.id}`);
      if (!text || text === `holidays.${holiday.id}`) return null;
      const expressions = {
        halloween: 'costume', christmas: 'star', christmas_eve: 'star',
        valentine: 'grin', white_day: 'grin', new_year: 'waku', labor_day: 'waku',
      };
      return {
        text,
        expression: expressions[holiday.id] || 'waku',
        particles: 'confetti',
      };
    } catch (_) {}
    return null;
  }

  static _getTimeSlot() {
    const h = new Date().getHours();
    if (h >= 6 && h < 12) return 'morning';
    if (h >= 12 && h < 18) return 'afternoon';
    if (h >= 18 && h < 23) return 'evening';
    return 'lateNight';
  }
}

// Expression arrays — paired by index with i18n text arrays
StartupGreeting.EXPRESSIONS = {
  morning: ['waku', 'grin', 'gesture', 'waku', 'grin'],
  afternoon: ['grin', 'gesture', 'waku', 'surprise', 'grin'],
  evening: ['grin', 'smalleye', 'gesture', 'grin'],
  lateNight: ['smalleye', 'speechless', 'surprise', 'smalleye'],
};

// Inline holiday detection (no IPC needed — pure date logic)
StartupGreeting._HOLIDAYS = [
  { month: 1, day: 1,   id: 'new_year' },
  { month: 2, day: 14,  id: 'valentine' },
  { month: 3, day: 14,  id: 'white_day' },
  { month: 5, day: 1,   id: 'labor_day' },
  { month: 10, day: 31, id: 'halloween' },
  { month: 12, day: 24, id: 'christmas_eve' },
  { month: 12, day: 25, id: 'christmas' },
];
StartupGreeting._getTodayHoliday = function () {
  const now = new Date();
  const m = now.getMonth() + 1;
  const d = now.getDate();
  return StartupGreeting._HOLIDAYS.find(h => h.month === m && h.day === d) || null;
};
