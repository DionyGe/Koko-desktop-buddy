// Soul Engine — 5 internal dimensions with competing-needs behavior composer
// Sits above scene-engine, mood-system, behavior-chain to drive character behavior
// from internal state rather than random pools and fixed timers.

// ═══════════════════════════════════════════════════════════════
// BUBBLE TEMPLATE POOLS (organized by intent × dimension level)
// ═══════════════════════════════════════════════════════════════

const SOUL_BUBBLES = {
  rest: {
    low:    ['好困...', '眼睛要闭上了...', '阿尼亚也累了呢...', '不行了...好困...', '呜...困困...'],
    medium: ['伸个懒腰~', '坐太久了嘛', '休息一下吧...', '好想躺下来呀'],
    high:   ['有点累了呢', '歇会儿吧~', '稍微放松一下'],
  },
  observe: {
    high:   ['这是什么呀？', '好有趣！', '让阿尼亚看看！', '哇...这个好厉害', '阿尼亚发现了新东西！'],
    medium: ['嗯...', '嗯哼..', '在看呢...', '阿尼亚好奇'],
    low:    ['...那是什么', '嗯...', '看看...'],
  },
  'seek-attention': {
    low:    ['...', '那个...', '你...还在吗？', '...阿尼亚在这里呢', '好安静...'],
    normal: ['你怎么不理阿尼亚...', '在忙吗？', '主人~', '阿尼亚无聊了啦'],
    high:   ['看这里看这里！', '嘿嘿~注意到阿尼亚了吗？', '阿尼亚在呢！'],
  },
  'self-talk': {
    happy:   ['嘿嘿~', '今天真不错呢', '好开心呀', '阿尼亚心情好好', 'wakuwaku~'],
    neutral: [() => (window._charProfile && window._charProfile.selfTalkCraving) || '在想好吃的东西呢...', '阿尼亚在想事情呢', '嗯嗯嗯...', '今天天气怎么样呢'],
    low:     ['嗯...', '有点无聊呢', '...', '阿尼亚有点不开心'],
  },
};

// Expression mapping per intent × dimension level
const INTENT_EXPRESSIONS = {
  rest: {
    low:    ['smalleye', 'sleep'],
    medium: ['smalleye', 'default'],
    high:   ['default', 'grin'],
  },
  observe: {
    high:   ['surprise', 'waku', 'question'],
    medium: ['question', 'default'],
    low:    ['default', 'gesture'],
  },
  'seek-attention': {
    low:    ['smalleye', 'cry'],
    normal: ['smalleye', 'default', 'question'],
    high:   ['grin', 'waku'],
  },
  'self-talk': {
    happy:   ['grin', 'waku', 'star'],
    neutral: ['default', 'grin', 'gesture'],
    low:     ['smalleye', 'speechless'],
  },
  idle: ['default', 'grin', 'gesture', 'smalleye'],
  play: ['waku', 'grin', 'star', 'surprise'],
};

// ═══════════════════════════════════════════════════════════════
// SOUL ENGINE CLASS
// ═══════════════════════════════════════════════════════════════

class SoulEngine {
  constructor() {
    // ── 5 Internal Dimensions (0.0 - 1.0) ──
    this.energy = 0.5;
    this.curiosity = 0.3;
    this.emotion = 0.5;   // 0=sad, 0.5=neutral, 1=happy
    this.security = 0.7;
    this.agency = 0.1;

    // ── Emotion spring model ──
    this._emotionVelocity = 0;

    // ── Short-term memory (last 5 intents) ──
    this._recentIntents = [];
    this._lastIntent = 'idle';

    // ── Timing ──
    this._tickInterval = null;
    this._tickCount = 0;
    this._lastInteractionTime = Date.now();
    this._lastStimulationTime = Date.now();
    this._lastActionTime = 0;

    // ── External context ──
    this._scene = 'idle';
    this._hour = new Date().getHours();
    this._mouseInWindow = false;
    this._mouseProximity = 0; // 0.0-1.0

    // ── System references (set via init()) ──
    this._renderer = null;
    this._paramAnimator = null;
    this._bubble = null;
    this._mood = null;
    this._sceneEngine = null;
    this._chainEngine = null;
    this._particles = null;
    this._affinityLevel = 1;

    // ── Chain management ──
    this._chainsEnabled = false;

    // ── Notification pause ──
    this._paused = false;

    // ── Active flag ──
    this._active = false;
  }

  // ── Initialize with system references ──
  init({ renderer, paramAnimator, bubble, mood, sceneEngine, chainEngine, particles }) {
    this._renderer = renderer;
    this._paramAnimator = paramAnimator;
    this._bubble = bubble;
    this._mood = mood;
    this._sceneEngine = sceneEngine;
    this._chainEngine = chainEngine;
    this._particles = particles;
  }

  // ── Start the 1Hz tick loop ──
  start() {
    if (this._tickInterval) return;
    this._active = true;
    this._hour = new Date().getHours();
    this._tickInterval = setInterval(() => this.tick(), 1000);
    console.log('[Soul] Engine started');
  }

  // ── Stop the tick loop ──
  stop() {
    this._active = false;
    clearInterval(this._tickInterval);
    this._tickInterval = null;
  }

  // ── Pause/resume for notifications ──
  pause() { this._paused = true; }
  resume() { this._paused = false; }

  get isActive() { return this._active; }

  setAffinityLevel(level) { this._affinityLevel = level; }

  // ═══════════════════════════════════════════════════════════
  // INPUT SIGNALS
  // ═══════════════════════════════════════════════════════════

  onSceneChanged(scene) {
    const old = this._scene;
    this._scene = scene;
    // Curiosity spike on scene change
    this.curiosity = Math.min(1, this.curiosity + 0.3);
    this._lastStimulationTime = Date.now();
    // Disable chains on scene change (will re-enable via agency)
    if (this._chainsEnabled && this._chainEngine) {
      this._chainEngine.disable();
      this._chainsEnabled = false;
    }
    console.log(`[Soul] Scene: ${old} → ${scene}, curiosity → ${this.curiosity.toFixed(2)}`);
  }

  onUserInteraction(type) {
    this._lastInteractionTime = Date.now();
    this._lastStimulationTime = Date.now();
    // Energy spike
    this.energy = Math.min(1, this.energy + 0.05);
    // Security boost
    this.security = Math.min(1, this.security + 0.1);
    // Agency reset (needs are being met externally)
    this.agency = 0.1;
    // Disable chains (user is active)
    if (this._chainsEnabled && this._chainEngine) {
      this._chainEngine.disable();
      this._chainsEnabled = false;
    }
  }

  onMousePosition(x, y) {
    // Calculate proximity to character window
    const winX = window.screenX || 0;
    const winY = window.screenY || 0;
    const winW = window.innerWidth || 300;
    const winH = window.innerHeight || 350;
    const centerX = winX + winW / 2;
    const centerY = winY + winH / 2;
    const dist = Math.sqrt((x - centerX) ** 2 + (y - centerY) ** 2);
    this._mouseProximity = Math.max(0, 1 - dist / 500);
    // In-window check
    this._mouseInWindow = x >= winX && x <= winX + winW && y >= winY && y <= winY + winH;
  }

  onTaskEvent(type) {
    this._lastStimulationTime = Date.now();
    this.curiosity = Math.min(1, this.curiosity + 0.1);
  }

  onMoodAdjusted(delta) {
    // External mood.adjust() → feed into emotion dimension
    this.emotion = Math.max(0, Math.min(1, this.emotion + delta * 0.15));
  }

  // ═══════════════════════════════════════════════════════════
  // CORE TICK (1Hz)
  // ═══════════════════════════════════════════════════════════

  tick() {
    if (this._paused) return;
    this._tickCount++;
    this._hour = new Date().getHours();
    const now = Date.now();

    // ── Update dimensions ──
    this._updateEnergy(now);
    this._updateCuriosity();
    this._updateEmotion();
    this._updateSecurity(now);
    this._updateAgency();

    // ── Resolve intent via competing needs ──
    const intent = this._resolveIntent();

    // ── Dispatch behavior (Poisson-gated, guaranteed first at tick 8) ──
    // Skip dispatch while behavior chain is running to avoid expression flicker
    if (this._tickCount === 8 || this._shouldAct()) {
      if (!this._chainEngine || !this._chainEngine.isRunning) {
        this._dispatchIntent(intent);
        this._lastActionTime = now;
      }
    }

    // ── Chain management ──
    this._manageChains();

    // ── Ambient parameter targets (throttled) ──
    if (this._tickCount % 10 === 0) {
      this._updateAmbientParams();
    }
  }

  // ═══════════════════════════════════════════════════════════
  // DIMENSION UPDATES (per tick = 1 second)
  // ═══════════════════════════════════════════════════════════

  _updateEnergy(now) {
    const baseEnergy = this._getBaseEnergy(this._hour);
    // Lerp toward base curve at 0.002/tick
    this.energy += (baseEnergy - this.energy) * 0.002;
    // Decay when no stimulation for >5min
    if ((now - this._lastStimulationTime) / 1000 > 300) {
      this.energy = Math.max(0, this.energy - 0.01);
    }
    this.energy = Math.max(0, Math.min(1, this.energy));
  }

  _updateCuriosity() {
    // Natural decay: -0.005/tick
    this.curiosity = Math.max(0, this.curiosity - 0.005);
  }

  _updateEmotion() {
    // Spring model: restore toward 0.5 (neutral)
    this._emotionVelocity += (0.5 - this.emotion) * 0.01;
    this._emotionVelocity *= 0.95; // damping
    this.emotion += this._emotionVelocity;
    // Blend toward mood value (normalize from [-3,3] to [0,1])
    if (this._mood) {
      const moodNorm = (this._mood.value + 3) / 6;
      this.emotion += (moodNorm - this.emotion) * 0.005;
    }
    this.emotion = Math.max(0, Math.min(1, this.emotion));
  }

  _updateSecurity(now) {
    const timeSinceInteraction = (now - this._lastInteractionTime) / 1000;
    // Gain when mouse in window
    if (this._mouseInWindow) {
      this.security = Math.min(1, this.security + 0.001);
    }
    // Gain when mouse near window (proximity > 0)
    if (this._mouseProximity > 0 && !this._mouseInWindow) {
      this.security = Math.min(1, this.security + this._mouseProximity * 0.02);
    }
    // Decay when no interaction for >2min
    if (timeSinceInteraction > 120) {
      this.security = Math.max(0, this.security - 0.002);
    }
    this.security = Math.max(0, Math.min(1, this.security));
  }

  _updateAgency() {
    // Constant growth: +0.003/tick
    this.agency = Math.min(1, this.agency + 0.003);
  }

  // ═══════════════════════════════════════════════════════════
  // ENERGY DAILY CURVE
  // ═══════════════════════════════════════════════════════════

  _getBaseEnergy(hour) {
    if (hour >= 6 && hour < 8)   return 0.3 + (hour - 6) / 2 * 0.4;    // 0.3→0.7
    if (hour >= 8 && hour < 12)  return 0.7 + (hour - 8) / 4 * 0.2;    // 0.7→0.9
    if (hour >= 12 && hour < 14) return 0.9 - (hour - 12) / 2 * 0.3;   // 0.9→0.6
    if (hour >= 14 && hour < 18) return 0.6 + (hour - 14) / 4 * 0.2;   // 0.6→0.8
    if (hour >= 18 && hour < 21) return 0.8 - (hour - 18) / 3 * 0.3;   // 0.8→0.5
    if (hour >= 21 && hour < 23) return 0.5 - (hour - 21) / 2 * 0.3;   // 0.5→0.2
    return 0.15; // 23:00-6:00
  }

  // ═══════════════════════════════════════════════════════════
  // POISSON PROCESS — BEHAVIOR TIMING
  // ═══════════════════════════════════════════════════════════

  _shouldAct() {
    // Skip if behavior chain is running
    if (this._chainEngine && this._chainEngine.isRunning) return false;
    // Probability per tick, scaled by energy
    // energy=0.9 → ~once per 20s, energy=0.1 → ~once per 90s
    const baseRate = 0.01 + this.energy * 0.04;
    return Math.random() < baseRate;
  }

  // ═══════════════════════════════════════════════════════════
  // COMPETING NEEDS RESOLVER
  // ═══════════════════════════════════════════════════════════

  _resolveIntent() {
    const pressures = {
      rest:              (1 - this.energy) * 1.5,
      observe:           this.curiosity * 1.3,
      'seek-attention':  (1 - this.security) * 1.2,
      'self-talk':       this.agency * 1.1,
      play:              this.energy * this.curiosity * 1.0,
      idle:              0.3,
    };

    // Add noise (±20%)
    for (const key of Object.keys(pressures)) {
      pressures[key] *= (0.8 + Math.random() * 0.4);
    }

    // Penalize recent intents (short-term memory)
    for (const recent of this._recentIntents) {
      if (pressures[recent] !== undefined) {
        pressures[recent] *= 0.6;
      }
    }

    // Pick highest pressure
    let maxPressure = -1;
    let intent = 'idle';
    for (const [key, pressure] of Object.entries(pressures)) {
      if (pressure > maxPressure) {
        maxPressure = pressure;
        intent = key;
      }
    }

    // Update short-term memory (keep last 5)
    this._recentIntents.push(intent);
    if (this._recentIntents.length > 5) this._recentIntents.shift();
    this._lastIntent = intent;

    return intent;
  }

  // ═══════════════════════════════════════════════════════════
  // CHAIN MANAGEMENT (replaces drift-phase trigger)
  // ═══════════════════════════════════════════════════════════

  _manageChains() {
    if (!this._chainEngine) return;
    if (this._chainEngine.isRunning) return;

    // Enable chains when agency builds up (replaces drift-phase timer)
    if (this.agency > 0.4 && !this._chainsEnabled) {
      this._chainEngine.setContext({
        scene: this._scene,
        moodValue: this._mood ? this._mood.value : 0,
        timeSinceInteraction: Date.now() - this._lastInteractionTime,
        hour: this._hour,
        affinityLevel: this._affinityLevel,
      });
      this._chainEngine.enable();
      this._chainsEnabled = true;
    }

    // Update chain context periodically when enabled
    if (this._chainsEnabled && this._tickCount % 30 === 0) {
      this._chainEngine.setContext({
        scene: this._scene,
        moodValue: this._mood ? this._mood.value : 0,
        timeSinceInteraction: Date.now() - this._lastInteractionTime,
        hour: this._hour,
        affinityLevel: this._affinityLevel,
      });
    }
  }

  // ═══════════════════════════════════════════════════════════
  // INTENT DISPATCH
  // ═══════════════════════════════════════════════════════════

  _dispatchIntent(intent) {
    switch (intent) {
      case 'rest':             this._handleRest(); break;
      case 'observe':          this._handleObserve(); break;
      case 'seek-attention':   this._handleSeekAttention(); break;
      case 'self-talk':        this._handleSelfTalk(); break;
      case 'play':             this._handlePlay(); break;
      case 'idle':             this._handleIdle(); break;
    }
    // Agency reset after own behavior dispatch
    this.agency = 0.1;
  }

  // ── REST ──
  _handleRest() {
    const level = this.energy < 0.3 ? 'low' : this.energy < 0.6 ? 'medium' : 'high';
    const expr = this._pickFrom(INTENT_EXPRESSIONS.rest[level]);
    if (this._renderer) this._renderer.transitionExpression(expr);

    if (this._paramAnimator && !this._paramAnimator.isPaused) {
      const eyeOpen = 0.3 + this.energy * 0.7;
      this._paramAnimator.animate('ParamEyeLOpen', { to: eyeOpen, duration: 2000, easing: 'easeInOut' });
      this._paramAnimator.animate('ParamEyeROpen', { to: eyeOpen, duration: 2000, easing: 'easeInOut' });
      if (this.energy < 0.4) {
        this._paramAnimator.animate('ParamAngleY', { to: 5 + Math.random() * 5, duration: 3000, easing: 'easeInOut' });
      }
    }

    this._showBubble(SOUL_BUBBLES.rest[level], 0.3, 3500);
  }

  // ── OBSERVE ──
  _handleObserve() {
    const level = this.curiosity > 0.6 ? 'high' : this.curiosity > 0.3 ? 'medium' : 'low';
    const expr = this._pickFrom(INTENT_EXPRESSIONS.observe[level]);
    if (this._renderer) this._renderer.transitionExpression(expr);

    if (this._paramAnimator && !this._paramAnimator.isPaused) {
      const tilt = (Math.random() > 0.5 ? 1 : -1) * (3 + this.curiosity * 7);
      this._paramAnimator.animate('ParamAngleZ', { to: tilt, duration: 1000, easing: 'easeOut' });
      const browUp = 0.3 + this.curiosity * 0.4;
      this._paramAnimator.animate('ParamBrowLY', { to: browUp, duration: 600, easing: 'easeOut' });
      this._paramAnimator.animate('ParamBrowRY', { to: browUp, duration: 600, easing: 'easeOut' });
    }

    this._showBubble(SOUL_BUBBLES.observe[level], 0.35, 3000);
  }

  // ── SEEK-ATTENTION ──
  _handleSeekAttention() {
    const level = this.security < 0.3 ? 'low' : this.security < 0.6 ? 'normal' : 'high';
    const expr = this._pickFrom(INTENT_EXPRESSIONS['seek-attention'][level]);
    if (this._renderer) this._renderer.transitionExpression(expr);

    // Mouth hesitate micro-animation: ParamMouthOpenY 0→0.3→0 over 600ms
    if (this._paramAnimator && !this._paramAnimator.isPaused) {
      this._paramAnimator.animate('ParamMouthOpenY', { to: 0.3, duration: 300, easing: 'easeOut' })
        .then(() => {
          if (this._paramAnimator) {
            this._paramAnimator.animate('ParamMouthOpenY', { to: 0, duration: 300, easing: 'easeIn' });
          }
        });
    }

    this._showBubble(SOUL_BUBBLES['seek-attention'][level], 0.4, 3500);
  }

  // ── SELF-TALK ──
  _handleSelfTalk() {
    const level = this.emotion > 0.65 ? 'happy' : this.emotion > 0.35 ? 'neutral' : 'low';
    const expr = this._pickFrom(INTENT_EXPRESSIONS['self-talk'][level]);
    if (this._renderer) this._renderer.transitionExpression(expr);

    // Higher bubble probability for self-talk (chatty intent)
    this._showBubble(SOUL_BUBBLES['self-talk'][level], 0.6, 4000);
  }

  // ── PLAY ──
  _handlePlay() {
    const expr = this._pickFrom(INTENT_EXPRESSIONS.play);
    if (this._renderer) {
      this._renderer.transitionExpression(expr);
      this._renderer.squish('soft');
    }
  }

  // ── IDLE ──
  _handleIdle() {
    const expr = this._pickFrom(INTENT_EXPRESSIONS.idle);
    if (this._renderer) this._renderer.transitionExpression(expr);

    if (this._paramAnimator && !this._paramAnimator.isPaused) {
      const breathRate = 0.3 + this.energy * 0.5;
      this._paramAnimator.animate('ParamBreath', { to: breathRate, duration: 3000, easing: 'easeInOut' });
    }
    // No bubble — silence is the behavior
  }

  // ═══════════════════════════════════════════════════════════
  // AMBIENT PARAMETER TARGETS (continuous body language)
  // ═══════════════════════════════════════════════════════════

  _updateAmbientParams() {
    if (!this._paramAnimator || this._paramAnimator.isPaused) return;
    if (this._chainEngine && this._chainEngine.isRunning) return;

    // Breath rate scales with energy
    const breathTarget = 0.2 + this.energy * 0.6;
    this._paramAnimator.animate('ParamBreath', { to: breathTarget, duration: 5000, easing: 'easeInOut' });
  }

  // ═══════════════════════════════════════════════════════════
  // EXPRESSION SELECTION (for mood system delegation)
  // ═══════════════════════════════════════════════════════════

  pickExpression(basePool) {
    const intent = this._lastIntent;
    let level;
    switch (intent) {
      case 'rest':
        level = this.energy < 0.3 ? 'low' : this.energy < 0.6 ? 'medium' : 'high';
        break;
      case 'observe':
        level = this.curiosity > 0.6 ? 'high' : this.curiosity > 0.3 ? 'medium' : 'low';
        break;
      case 'seek-attention':
        level = this.security < 0.3 ? 'low' : this.security < 0.6 ? 'normal' : 'high';
        break;
      case 'self-talk':
        level = this.emotion > 0.65 ? 'happy' : this.emotion > 0.35 ? 'neutral' : 'low';
        break;
      default:
        return null; // fall through to default pickFromPool
    }

    const pool = INTENT_EXPRESSIONS[intent];
    if (!pool) return null;
    const options = pool[level];
    if (!options || options.length === 0) return null;
    return this._pickFrom(options);
  }

  // ═══════════════════════════════════════════════════════════
  // PERSISTENCE (SC10)
  // ═══════════════════════════════════════════════════════════

  serialize() {
    return {
      energy: this.energy,
      curiosity: this.curiosity,
      emotion: this.emotion,
      security: this.security,
      agency: this.agency,
      timestamp: Date.now(),
    };
  }

  restore(data) {
    if (!data || !data.timestamp) return;
    const elapsed = (Date.now() - data.timestamp) / 1000;
    // Decay factor: full value if recent, 30% floor after 1 hour
    const decay = Math.max(0.3, 1 - elapsed / 3600);
    const base = this._getBaseEnergy(this._hour);

    this.energy = Math.max(0, Math.min(1, (data.energy || 0.5) * decay + base * (1 - decay)));
    this.curiosity = Math.max(0, Math.min(1, (data.curiosity || 0.3) * decay));
    this.emotion = Math.max(0, Math.min(1, data.emotion || 0.5));
    this.security = Math.max(0, Math.min(1, (data.security || 0.7) * decay));
    this.agency = 0.1; // always reset on restart

    console.log(
      `[Soul] Restored (decay=${decay.toFixed(2)}): ` +
      `energy=${this.energy.toFixed(2)} curiosity=${this.curiosity.toFixed(2)} ` +
      `emotion=${this.emotion.toFixed(2)} security=${this.security.toFixed(2)}`
    );
  }

  // ═══════════════════════════════════════════════════════════
  // HELPERS
  // ═══════════════════════════════════════════════════════════

  _pickFrom(arr) {
    return arr[Math.floor(Math.random() * arr.length)];
  }

  async _showBubble(pool, probability, duration = 4000) {
    if (!pool || !this._bubble) return;
    if (Math.random() >= probability) return;

    // 20% chance: try memory-informed text
    if (Math.random() < 0.2 && window.aniya && window.aniya.getMemoryBubble) {
      try {
        const mem = await window.aniya.getMemoryBubble('self-talk');
        if (mem && mem.text) {
          this._bubble.show(mem.text, duration);
          return;
        }
      } catch (e) { /* fallback to pool */ }
    }

    let text = this._pickFrom(pool);
    if (typeof text === 'function') text = text();
    this._bubble.show(text, duration);
  }

  destroy() {
    this.stop();
  }
}
