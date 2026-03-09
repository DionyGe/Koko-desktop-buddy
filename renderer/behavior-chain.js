// Behavior Chain Engine — narrative behavior sequences driven by parameter animation
// Replaces random expression cycling with storytelling: sleepy→nod→jolt→sleep, etc.
// Chains run after scene-engine drift phase, yield to user interaction.

class BehaviorChainEngine {
  constructor(paramAnimator, renderer, bubble, tts, mood) {
    this._pa = paramAnimator;
    this._renderer = renderer;
    this._bubble = bubble;
    this._tts = tts;
    this._mood = mood;

    this._chains = [];             // registered chain definitions
    this._running = false;
    this._currentChain = null;     // active chain definition
    this._currentStepIdx = 0;
    this._stepTimer = null;
    this._interrupted = false;
    this._enabled = false;         // set true when drift phase reached
    this._idleTimer = null;        // timer between chains
    this._cooldowns = new Map();   // chainId → lastRunTimestamp
    this._gotoDepth = 0;           // guard against infinite goto loops

    // External context — updated by app.js
    this._context = {
      scene: 'idle',
      moodValue: 0,
      timeSinceInteraction: 0,
      hour: new Date().getHours(),
      activity: 'free',
      energy: 0.5,
    };

    // Callbacks for integration (wired by app.js)
    this._onSleep = null;        // called when dozing chain ends in sleep
    this._onChainStart = null;   // called when any chain starts (pause scene cycling)
    this._onChainEnd = null;     // called when chain ends normally or is interrupted

  }

  // Set callback: chain reached sleep state → trigger sleep system
  onSleep(fn) { this._onSleep = fn; }

  // Set callback: chain started → pause scene cycling
  onChainStart(fn) { this._onChainStart = fn; }

  // Set callback: chain ended → resume scene cycling
  onChainEnd(fn) { this._onChainEnd = fn; }

  // --- Registration ---

  register(chainDef) {
    this._chains.push(chainDef);
  }

  // --- External context ---

  setContext(ctx) {
    Object.assign(this._context, ctx);
  }

  // --- Lifecycle ---

  // Called when scene-engine enters drift phase — enables chain selection
  enable() {
    if (this._enabled) return;
    this._enabled = true;
    console.log('[BehaviorChain] Enabled — drift phase reached');
    this._scheduleNext();
  }

  // Called on scene change — disables and stops current chain
  disable() {
    this._enabled = false;
    this._stopCurrent();
    clearTimeout(this._idleTimer);
    this._idleTimer = null;
  }

  // --- Interruption (user interaction) ---

  interrupt(reason) {
    if (!this._running) return;
    console.log(`[BehaviorChain] Interrupted by: ${reason}`);

    this._interrupted = true;
    this._stopCurrent();

    // Play interrupt reaction if defined
    const chain = this._currentChain;
    if (chain && chain.interruptReaction) {
      const ir = chain.interruptReaction;
      if (ir.expression) this._renderer.setExpression(ir.expression);
      if (ir.squish) this._renderer.squish(ir.squish);
      if (ir.bubble && Math.random() < (ir.bubble.probability || 0.5)) {
        const text = typeof ir.bubble.getText === 'function' ? ir.bubble.getText() : ir.bubble.text;
        if (text) this._bubble.show(text, 3000);
      }
    }

    const interruptedChainId = this._currentChain ? this._currentChain.id : null;
    this._currentChain = null;
    this._running = false;
    if (this._onChainEnd) this._onChainEnd(interruptedChainId, true);

    // Re-schedule if still enabled (after user interaction settles)
    if (this._enabled) {
      clearTimeout(this._idleTimer);
      this._idleTimer = setTimeout(() => this._scheduleNext(), 30000);
    }
  }

  // --- Force trigger a specific chain by ID (skips requirements/cooldown) ---

  triggerChain(chainId) {
    const chain = this._chains.find(c => c.id === chainId);
    if (!chain) {
      console.warn(`[BehaviorChain] Chain not found: ${chainId}`);
      return false;
    }
    if (this._running) {
      const prevChainId = this._currentChain ? this._currentChain.id : null;
      this._stopCurrent();
      this._running = false;
      if (this._onChainEnd) this._onChainEnd(prevChainId, true);
    }
    console.log(`[BehaviorChain] Force-trigger: ${chainId}`);
    this._currentChain = chain;
    this._currentStepIdx = 0;
    this._running = true;
    this._interrupted = false;
    this._cooldowns.set(chain.id, Date.now());
    this._gotoDepth = 0;
    if (this._onChainStart) this._onChainStart(chain.id);
    this._executeStep(0);
    return true;
  }

  // --- State ---

  get isRunning() { return this._running; }
  get currentChain() { return this._currentChain ? this._currentChain.id : null; }

  // --- Internal: chain selection ---

  _scheduleNext() {
    if (!this._enabled || this._running) return;
    clearTimeout(this._idleTimer);

    // Random delay before picking next chain: 15-60s
    const delay = 15000 + Math.random() * 45000;
    this._idleTimer = setTimeout(() => {
      if (!this._enabled || this._running) return;
      this._pickAndRun();
    }, delay);
  }

  _pickAndRun() {
    const candidates = this._chains.filter(c => this._meetsRequirements(c));
    if (candidates.length === 0) {
      // Nothing eligible — retry later
      this._scheduleNext();
      return;
    }

    // Weighted random selection
    const totalWeight = candidates.reduce((sum, c) => sum + (c.weight || 1), 0);
    let roll = Math.random() * totalWeight;
    let picked = candidates[0];
    for (const c of candidates) {
      roll -= (c.weight || 1);
      if (roll <= 0) { picked = c; break; }
    }

    console.log(`[BehaviorChain] Starting: ${picked.id}`);
    this._currentChain = picked;
    this._currentStepIdx = 0;
    this._running = true;
    this._interrupted = false;
    this._cooldowns.set(picked.id, Date.now());
    this._gotoDepth = 0;

    if (this._onChainStart) this._onChainStart(picked.id);
    this._executeStep(0);
  }

  _meetsRequirements(chain) {
    const req = chain.requirements;
    if (!req) return true;

    // Scene check
    if (req.scenes && !req.scenes.includes(this._context.scene)) return false;

    // Minimum time since interaction
    if (req.minTimeSinceInteraction && this._context.timeSinceInteraction < req.minTimeSinceInteraction) return false;

    // Mood range [min, max]
    if (req.mood) {
      const [min, max] = req.mood;
      if (this._context.moodValue < min || this._context.moodValue > max) return false;
    }

    // Hour range
    if (req.hours) {
      const [minH, maxH] = req.hours;
      if (minH <= maxH) {
        if (this._context.hour < minH || this._context.hour > maxH) return false;
      } else {
        // Wraps midnight: e.g. [22, 4]
        if (this._context.hour < minH && this._context.hour > maxH) return false;
      }
    }

    // Activity check
    if (req.activity && this._context.activity !== req.activity) return false;

    // Energy ceiling (chain requires energy below threshold)
    if (req.maxEnergy != null && this._context.energy >= req.maxEnergy) return false;

    // Cooldown
    if (chain.cooldownMs > 0) {
      const lastRun = this._cooldowns.get(chain.id) || 0;
      if (Date.now() - lastRun < chain.cooldownMs) return false;
    }

    return true;
  }

  // --- Internal: step execution ---

  _executeStep(stepIdx) {
    if (this._interrupted || !this._running) return;

    const chain = this._currentChain;
    if (!chain || stepIdx >= chain.steps.length) {
      this._finishChain();
      return;
    }

    const step = chain.steps[stepIdx];
    this._currentStepIdx = stepIdx;

    // Handle branch step
    if (step.type === 'branch') {
      this._handleBranch(step);
      return;
    }

    console.log(`[BehaviorChain] ${chain.id} step: ${step.name || stepIdx}`);

    // Apply expression
    if (step.expression) {
      this._renderer.setExpression(step.expression);
    }

    // Apply squish
    if (step.squish) {
      this._renderer.squish(step.squish);
    }

    // Apply parameter animations via ParamAnimator
    if (step.params && step.params.length > 0 && this._pa && !this._pa.isPaused) {
      for (const p of step.params) {
        const targetValue = this._resolveValue(p.to);
        this._pa.animate(p.id, {
          to: targetValue,
          duration: p.duration || 1000,
          easing: p.easing || 'easeInOut',
          from: p.from,
        });
      }
    }

    // Apply bubble (probability gated)
    if (step.bubble && Math.random() < (step.bubble.probability || 1.0)) {
      const text = typeof step.bubble.getText === 'function' ? step.bubble.getText() : step.bubble.text;
      if (text) {
        this._bubble.show(text, 3000);
      }
    }

    // Schedule next step after duration
    const duration = this._resolveDuration(step.duration);
    this._stepTimer = setTimeout(() => {
      if (this._interrupted || !this._running) return;
      this._executeStep(stepIdx + 1);
    }, duration);
  }

  _handleBranch(step) {
    if (!step.branches || step.branches.length === 0) {
      this._finishChain();
      return;
    }

    const totalWeight = step.branches.reduce((sum, b) => sum + (b.weight || 1), 0);
    let roll = Math.random() * totalWeight;
    let picked = step.branches[0];
    for (const b of step.branches) {
      roll -= (b.weight || 1);
      if (roll <= 0) { picked = b; break; }
    }

    if (picked.action === 'sleep') {
      // Special: trigger sleep state
      console.log('[BehaviorChain] Dozing off → sleep');
      this._running = false;
      this._currentChain = null;
      if (this._onSleep) {
        this._onSleep(); // let startup-greeting handle sleep expression
      } else {
        this._renderer.setExpression('sleep');
      }
      return;
    }

    if (typeof picked.goto === 'number') {
      this._gotoDepth++;
      if (this._gotoDepth > 10) {
        console.warn(`[BehaviorChain] goto depth exceeded (${this._gotoDepth}), finishing chain`);
        this._finishChain();
        return;
      }
      console.log(`[BehaviorChain] Branch → step ${picked.goto}`);
      this._executeStep(picked.goto);
      return;
    }

    // Default: finish chain
    this._finishChain();
  }

  _finishChain() {
    const chainId = this._currentChain ? this._currentChain.id : '?';
    console.log(`[BehaviorChain] Finished: ${chainId}`);
    this._running = false;
    this._currentChain = null;
    clearTimeout(this._stepTimer);
    if (this._onChainEnd) this._onChainEnd(chainId, false);

    // Schedule next chain if still enabled
    if (this._enabled) {
      this._scheduleNext();
    }
  }

  _stopCurrent() {
    clearTimeout(this._stepTimer);
    this._stepTimer = null;
    if (this._pa) this._pa.stopAll();
  }

  // --- Helpers ---

  _resolveDuration(duration) {
    if (Array.isArray(duration)) {
      const [min, max] = duration;
      return min + Math.random() * (max - min);
    }
    return duration || 5000;
  }

  _resolveValue(val) {
    if (typeof val === 'number') return val;
    if (typeof val !== 'string') return 0;

    // random(min, max)
    const randomMatch = val.match(/^random\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\)$/);
    if (randomMatch) {
      const min = parseFloat(randomMatch[1]);
      const max = parseFloat(randomMatch[2]);
      return min + Math.random() * (max - min);
    }

    return parseFloat(val) || 0;
  }

  // --- Cleanup ---

  destroy() {
    this.disable();
    this._chains = [];
    this._cooldowns.clear();
  }
}

// ═══════════════════════════════════════════════════════════════
// CHAIN DEFINITIONS
// ═══════════════════════════════════════════════════════════════

// Dozing-off chain: still-working → getting-sleepy → head-nod → jolt-awake → branch
BehaviorChainEngine.DOZING_CHAIN = {
  id: 'dozing-off',
  category: 'rest',
  requirements: {
    scenes: ['idle', 'working', 'working_music'],
    minTimeSinceInteraction: 180000, // 3 min no interaction
    mood: [-3, 1.5],
  },
  weight: 1.0,
  cooldownMs: 0,

  steps: [
    {
      name: 'still-working',
      expression: 'default',
      params: [
        { id: 'ParamBreath', to: 0.3, duration: 3000, easing: 'easeInOut' },
      ],
      duration: [15000, 25000],
    },
    {
      name: 'getting-sleepy',
      expression: 'smalleye',
      params: [
        { id: 'ParamEyeLOpen', to: 0.5, duration: 5000, easing: 'easeInOut' },
        { id: 'ParamEyeROpen', to: 0.5, duration: 5000, easing: 'easeInOut' },
        { id: 'ParamAngleY', to: 8, duration: 8000, easing: 'easeInOut' },
      ],
      duration: [8000, 12000],
      bubble: { getText: () => i18n.t('behavior.dozing.gettingSleepy'), probability: 0.2 },
    },
    {
      name: 'head-nodding',
      params: [
        { id: 'ParamAngleY', to: 15, duration: 3000, easing: 'easeIn' },
        { id: 'ParamEyeLOpen', to: 0.2, duration: 2000, easing: 'easeIn' },
        { id: 'ParamEyeROpen', to: 0.2, duration: 2000, easing: 'easeIn' },
      ],
      duration: [3000, 5000],
    },
    {
      name: 'jolt-awake',
      expression: 'surprise',
      squish: 'soft',
      params: [
        { id: 'ParamAngleY', to: -3, duration: 300, easing: 'spring' },
        { id: 'ParamEyeLOpen', to: 1.0, duration: 200, easing: 'easeOut' },
        { id: 'ParamEyeROpen', to: 1.0, duration: 200, easing: 'easeOut' },
      ],
      duration: [1500, 2500],
      bubble: { getText: () => i18n.t('behavior.dozing.joltAwake'), probability: 0.4 },
    },
    {
      name: 'branch',
      type: 'branch',
      branches: [
        { weight: 5, goto: 0 },   // back to still-working (fight sleep)
        { weight: 3, goto: 1 },   // back to getting-sleepy (drowsy again)
        { weight: 2, action: 'sleep' }, // give in, fall asleep
      ],
    },
  ],

  interruptReaction: {
    expression: 'surprise',
    bubble: { getText: () => i18n.t('behavior.dozing.interrupt'), probability: 0.6 },
    squish: 'soft',
  },
};

// Curious-observation chain: notice → tilt head → observe → satisfied → return
BehaviorChainEngine.CURIOUS_CHAIN = {
  id: 'curious-observation',
  category: 'explore',
  requirements: {
    scenes: ['idle', 'browsing'],
    minTimeSinceInteraction: 60000,
    mood: [-1, 3],
  },
  weight: 1.2,
  cooldownMs: 60000,
  onInterrupt: 'cancel',

  steps: [
    {
      name: 'notice-something',
      expression: 'question',
      squish: 'soft',
      params: [
        { id: 'ParamAngleX', to: 'random(-15,15)', duration: 800, easing: 'easeOut' },
        { id: 'ParamAngleZ', to: 'random(-5,5)', duration: 1000, easing: 'easeInOut' },
        { id: 'ParamBrowLY', to: 0.5, duration: 500, easing: 'easeOut' },
        { id: 'ParamBrowRY', to: 0.5, duration: 500, easing: 'easeOut' },
      ],
      duration: [3000, 6000],
    },
    {
      name: 'observe-closely',
      expression: null,
      params: [
        { id: 'ParamAngleZ', to: 'random(-5,5)', duration: 2000, easing: 'easeInOut' },
      ],
      duration: [5000, 10000],
      bubble: { getText: () => i18n.t('behavior.curious.observeClosely'), probability: 0.3 },
    },
    {
      name: 'satisfied',
      expression: 'grin',
      params: [
        { id: 'ParamAngleX', to: 0, duration: 800, easing: 'easeInOut' },
        { id: 'ParamAngleZ', to: 0, duration: 800, easing: 'easeInOut' },
        { id: 'ParamBrowLY', to: 0, duration: 500, easing: 'easeOut' },
        { id: 'ParamBrowRY', to: 0, duration: 500, easing: 'easeOut' },
        { id: 'ParamEyeLSmile', to: 0.3, duration: 500, easing: 'easeOut' },
        { id: 'ParamEyeRSmile', to: 0.3, duration: 500, easing: 'easeOut' },
      ],
      duration: [2000, 3000],
      bubble: { getText: () => i18n.t('behavior.curious.satisfied'), probability: 0.2 },
    },
  ],

  interruptReaction: {
    expression: 'surprise',
    bubble: { getText: () => i18n.t('behavior.curious.interrupt'), probability: 0.5 },
    squish: 'soft',
  },
};

// Stretching chain: stiff → stretch-up → stretch-side → relax
BehaviorChainEngine.STRETCHING_CHAIN = {
  id: 'stretching',
  category: 'rest',
  requirements: {
    scenes: ['working', 'working_music'],
    minTimeSinceInteraction: 120000, // 2 min
  },
  weight: 0.8,
  cooldownMs: 1800000, // 30 min cooldown

  steps: [
    {
      name: 'stiff',
      expression: 'smalleye',
      duration: [2000, 3000],
      bubble: { getText: () => i18n.t('behavior.stretching.stiff'), probability: 0.7 },
    },
    {
      name: 'stretch-up',
      expression: 'default',
      params: [
        { id: 'ParamBodyAngleX', to: -3, duration: 1000, easing: 'easeInOut' },
      ],
      duration: 1500,
      bubble: { getText: () => i18n.t('behavior.stretching.stretchUp'), probability: 0.8 },
    },
    {
      name: 'stretch-side',
      params: [
        { id: 'ParamBodyAngleX', to: 3, duration: 1200, easing: 'easeInOut' },
      ],
      duration: 1200,
    },
    {
      name: 'relax',
      expression: 'grin',
      params: [
        { id: 'ParamBodyAngleX', to: 0, duration: 800, easing: 'easeOut' },
        { id: 'ParamEyeLSmile', to: 0.3, duration: 500, easing: 'easeOut' },
        { id: 'ParamEyeRSmile', to: 0.3, duration: 500, easing: 'easeOut' },
      ],
      duration: [1500, 2500],
      bubble: { getText: () => i18n.t('behavior.stretching.relax'), probability: 0.6 },
    },
  ],

  interruptReaction: {
    expression: 'surprise',
    bubble: { getText: () => i18n.t('behavior.stretching.interrupt'), probability: 0.5 },
    squish: 'soft',
  },
};

// Bored chain: sigh → look-around → sway → perk-up
BehaviorChainEngine.BORED_CHAIN = {
  id: 'bored',
  category: 'explore',
  requirements: {
    scenes: ['idle'],
    minTimeSinceInteraction: 120000,
    mood: [-3, 1],
  },
  weight: 1.0,
  cooldownMs: 600000, // 10 min cooldown

  steps: [
    {
      name: 'bored-sigh',
      expression: 'smalleye',
      duration: [2000, 3000],
      bubble: { getText: () => i18n.t('behavior.bored.sigh'), probability: 0.7 },
    },
    {
      name: 'look-around',
      expression: 'question',
      params: [
        { id: 'ParamBodyAngleZ', to: 4, duration: 1500, easing: 'easeInOut' },
        { id: 'ParamAngleX', to: 'random(-10,10)', duration: 1000, easing: 'easeOut' },
      ],
      duration: [2000, 3000],
      bubble: { getText: () => i18n.t('behavior.bored.lookAround'), probability: 0.5 },
    },
    {
      name: 'sway',
      expression: 'gesture',
      params: [
        { id: 'ParamBodyAngleZ', to: -3, duration: 1200, easing: 'easeInOut' },
        { id: 'ParamAngleX', to: 0, duration: 800, easing: 'easeInOut' },
      ],
      duration: 2000,
    },
    {
      name: 'perk-up',
      expression: 'grin',
      squish: 'soft',
      params: [
        { id: 'ParamBodyAngleZ', to: 0, duration: 800, easing: 'easeOut' },
        { id: 'ParamEyeLSmile', to: 0.3, duration: 500, easing: 'easeOut' },
        { id: 'ParamEyeRSmile', to: 0.3, duration: 500, easing: 'easeOut' },
      ],
      duration: [1500, 2500],
      bubble: { getText: () => i18n.t('behavior.bored.perkUp'), probability: 0.6 },
    },
  ],

  interruptReaction: {
    expression: 'waku',
    bubble: { getText: () => i18n.t('behavior.bored.interrupt'), probability: 0.7 },
    squish: 'soft',
  },
};

// Humming chain: notice-music → sway-right → sway-left → sway-center → happy-ending
BehaviorChainEngine.HUMMING_CHAIN = {
  id: 'humming',
  category: 'music',
  requirements: {
    scenes: ['music', 'working_music'],
    mood: [-1, 3],
  },
  weight: 1.2,
  cooldownMs: 300000, // 5 min cooldown

  steps: [
    {
      name: 'notice-music',
      expression: 'grin',
      duration: [1500, 2500],
      bubble: { getText: () => i18n.t('behavior.humming.noticeMusic'), probability: 0.6 },
    },
    {
      name: 'sway-right',
      expression: 'waku',
      params: [
        { id: 'ParamBodyAngleZ', to: 2, duration: 800, easing: 'easeInOut' },
      ],
      duration: 2000,
    },
    {
      name: 'sway-left',
      params: [
        { id: 'ParamBodyAngleZ', to: -2, duration: 800, easing: 'easeInOut' },
      ],
      duration: 1000,
    },
    {
      name: 'sway-center',
      params: [
        { id: 'ParamBodyAngleZ', to: 1, duration: 600, easing: 'easeInOut' },
      ],
      duration: 800,
    },
    {
      name: 'happy-ending',
      expression: 'star',
      params: [
        { id: 'ParamBodyAngleZ', to: 0, duration: 500, easing: 'easeOut' },
        { id: 'ParamEyeLSmile', to: 0.4, duration: 500, easing: 'easeOut' },
        { id: 'ParamEyeRSmile', to: 0.4, duration: 500, easing: 'easeOut' },
      ],
      duration: [2000, 3000],
      bubble: { getText: () => i18n.t('behavior.humming.happyEnding'), probability: 0.7 },
    },
  ],

  interruptReaction: {
    expression: 'surprise',
    bubble: { getText: () => i18n.t('behavior.humming.interrupt'), probability: 0.5 },
    squish: 'soft',
  },
};

// ═══════════════════════════════════════════════════════════════
// SOCIAL CHAINS
// ═══════════════════════════════════════════════════════════════

// Active Affection — seeks your attention when idle too long
BehaviorChainEngine.ACTIVE_AFFECTION_CHAIN = {
  id: 'active-affection',
  category: 'affection',
  requirements: {
    scenes: ['idle'],
    minTimeSinceInteraction: 300000, // 5 min
    mood: [0, 3],
  },
  weight: 1.0,
  cooldownMs: 600000, // 10 min

  steps: [
    {
      name: 'look-at-user',
      expression: 'default',
      params: [
        { id: 'ParamAngleX', to: 0, duration: 800, easing: 'easeInOut' },
        { id: 'ParamAngleY', to: -3, duration: 800, easing: 'easeInOut' },
      ],
      duration: 2000,
    },
    {
      name: 'sway-toward',
      params: [
        { id: 'ParamBodyAngleX', to: 3, duration: 600, easing: 'easeInOut' },
      ],
      duration: 1500,
    },
    {
      name: 'pout',
      expression: 'smalleye',
      duration: [3000, 5000],
      bubble: { getText: () => i18n.t('behavior.activeAffection.pout'), probability: 0.9 },
    },
    {
      name: 'wait-for-click',
      expression: 'smalleye',
      params: [
        { id: 'ParamBodyAngleX', to: 0, duration: 1000, easing: 'easeOut' },
      ],
      duration: [8000, 10000],
    },
    {
      name: 'sad-pout',
      expression: 'cry',
      params: [
        { id: 'ParamAngleY', to: 5, duration: 800, easing: 'easeInOut' },
        { id: 'ParamAngleX', to: 0, duration: 800, easing: 'easeInOut' },
      ],
      duration: [3000, 5000],
      bubble: { getText: () => i18n.t('behavior.activeAffection.sadPout'), probability: 0.8 },
    },
  ],

  interruptReaction: {
    expression: 'star',
    bubble: { getText: () => i18n.t('behavior.activeAffection.interrupt'), probability: 0.9 },
    squish: 'medium',
  },
};

// Missing You — unlocks at Lv.6
BehaviorChainEngine.MISSING_YOU_CHAIN = {
  id: 'missing-you',
  category: 'affection',
  requirements: {
    scenes: ['idle'],
    minTimeSinceInteraction: 600000, // 10 min
  },
  weight: 0.8,
  cooldownMs: 900000, // 15 min

  steps: [
    {
      name: 'sigh',
      expression: 'default',
      params: [
        { id: 'ParamBreath', to: 0.5, duration: 2000, easing: 'easeInOut' },
      ],
      duration: [3000, 5000],
    },
    {
      name: 'look-where-mouse-was',
      expression: 'smalleye',
      params: [
        { id: 'ParamEyeBallX', to: 'random(-0.5,0.5)', duration: 1200, easing: 'easeOut' },
        { id: 'ParamEyeBallY', to: 'random(-0.3,0.3)', duration: 1200, easing: 'easeOut' },
      ],
      duration: [4000, 6000],
      bubble: { getText: () => i18n.t('behavior.missingYou.lookWhereMouse'), probability: 0.8 },
    },
    {
      name: 'daydream',
      params: [
        { id: 'ParamAngleY', to: 5, duration: 2000, easing: 'easeInOut' },
        { id: 'ParamEyeLSmile', to: 0.2, duration: 1500, easing: 'easeOut' },
        { id: 'ParamEyeRSmile', to: 0.2, duration: 1500, easing: 'easeOut' },
      ],
      duration: [5000, 8000],
    },
    {
      name: 'snap-back',
      expression: 'grin',
      params: [
        { id: 'ParamAngleY', to: 0, duration: 500, easing: 'easeOut' },
        { id: 'ParamEyeBallX', to: 0, duration: 500, easing: 'easeOut' },
        { id: 'ParamEyeBallY', to: 0, duration: 500, easing: 'easeOut' },
        { id: 'ParamEyeLSmile', to: 0, duration: 500, easing: 'easeOut' },
        { id: 'ParamEyeRSmile', to: 0, duration: 500, easing: 'easeOut' },
      ],
      duration: [2000, 3000],
      bubble: { getText: () => i18n.t('behavior.missingYou.snapBack'), probability: 0.5 },
    },
  ],

  interruptReaction: {
    expression: 'surprise',
    bubble: { getText: () => i18n.t('behavior.missingYou.interrupt'), probability: 0.9 },
    squish: 'soft',
  },
};

// Secret Sharing — unlocks at Lv.8
// Pool loaded from character profile (characters/{id}.js)

BehaviorChainEngine.SECRET_SHARING_CHAIN = {
  id: 'secret-sharing',
  category: 'affection',
  requirements: {
    scenes: ['idle', 'working', 'browsing', 'music', 'working_music'],
    mood: [1, 3],
  },
  weight: 0.5, // rare
  cooldownMs: 1800000, // 30 min

  steps: [
    {
      name: 'look-left',
      expression: 'default',
      params: [
        { id: 'ParamAngleX', to: -15, duration: 400, easing: 'easeOut' },
      ],
      duration: 1000,
    },
    {
      name: 'look-right',
      params: [
        { id: 'ParamAngleX', to: 15, duration: 400, easing: 'easeOut' },
      ],
      duration: 1000,
    },
    {
      name: 'lean-forward',
      expression: 'grin',
      params: [
        { id: 'ParamAngleX', to: 0, duration: 300, easing: 'easeOut' },
        { id: 'ParamBodyAngleZ', to: 3, duration: 600, easing: 'easeInOut' },
      ],
      duration: 1500,
    },
    {
      name: 'whisper-secret',
      expression: 'smalleye',
      params: [],
      duration: [4000, 6000],
      bubble: {
        getText: () => { const pool = (window._charProfile && window._charProfile.secrets) || []; return pool.length ? pool[Math.floor(Math.random() * pool.length)] : i18n.t('behavior.secretSharing.whisperFallback'); },
        probability: 1.0,
      },
    },
    {
      name: 'giggle',
      expression: 'grin',
      params: [
        { id: 'ParamBodyAngleZ', to: 0, duration: 800, easing: 'easeOut' },
        { id: 'ParamEyeLSmile', to: 0.5, duration: 500, easing: 'easeOut' },
        { id: 'ParamEyeRSmile', to: 0.5, duration: 500, easing: 'easeOut' },
      ],
      duration: [2000, 3000],
      bubble: { getText: () => i18n.t('behavior.secretSharing.giggle'), probability: 0.7 },
    },
  ],

  interruptReaction: {
    expression: 'surprise',
    bubble: { getText: () => i18n.t('behavior.secretSharing.interrupt'), probability: 0.8 },
    squish: 'soft',
  },
};

// ═══════════════════════════════════════════════════════════════
// RARE EVENT CHAINS (very low weight — "special moments")
// ═══════════════════════════════════════════════════════════════

// Secret Dance — spontaneous happy dance
BehaviorChainEngine.SECRET_DANCE_CHAIN = {
  id: 'secret-dance',
  category: 'play',
  requirements: {
    scenes: ['idle', 'music', 'working_music'],
    mood: [0.5, 3],
    minTimeSinceInteraction: 60000,
  },
  weight: 0.15, // very rare
  cooldownMs: 3600000, // 1 hour

  steps: [
    {
      name: 'feel-the-beat',
      expression: 'grin',
      params: [
        { id: 'ParamAngleZ', to: 3, duration: 600, easing: 'easeInOut' },
      ],
      duration: [2000, 3000],
      bubble: { getText: () => i18n.t('behavior.secretDance.feelBeat'), probability: 0.7 },
    },
    {
      name: 'bob-head-right',
      expression: 'waku',
      params: [
        { id: 'ParamAngleZ', to: -4, duration: 400, easing: 'easeInOut' },
        { id: 'ParamAngleY', to: -3, duration: 400, easing: 'easeInOut' },
      ],
      duration: 800,
    },
    {
      name: 'bob-head-left',
      params: [
        { id: 'ParamAngleZ', to: 4, duration: 400, easing: 'easeInOut' },
        { id: 'ParamAngleY', to: -3, duration: 400, easing: 'easeInOut' },
      ],
      duration: 800,
    },
    {
      name: 'sway-right',
      params: [
        { id: 'ParamBodyAngleZ', to: 3, duration: 500, easing: 'easeInOut' },
        { id: 'ParamAngleZ', to: -3, duration: 500, easing: 'easeInOut' },
      ],
      duration: 700,
    },
    {
      name: 'sway-left',
      params: [
        { id: 'ParamBodyAngleZ', to: -3, duration: 500, easing: 'easeInOut' },
        { id: 'ParamAngleZ', to: 3, duration: 500, easing: 'easeInOut' },
      ],
      duration: 700,
    },
    {
      name: 'sway-right-2',
      params: [
        { id: 'ParamBodyAngleZ', to: 2, duration: 400, easing: 'easeInOut' },
        { id: 'ParamAngleZ', to: -2, duration: 400, easing: 'easeInOut' },
      ],
      duration: 600,
    },
    {
      name: 'sway-left-2',
      params: [
        { id: 'ParamBodyAngleZ', to: -2, duration: 400, easing: 'easeInOut' },
        { id: 'ParamAngleZ', to: 2, duration: 400, easing: 'easeInOut' },
      ],
      duration: 600,
    },
    {
      name: 'spin-finish',
      expression: 'star',
      squish: 'medium',
      params: [
        { id: 'ParamBodyAngleZ', to: 0, duration: 300, easing: 'spring' },
        { id: 'ParamAngleZ', to: 0, duration: 300, easing: 'spring' },
        { id: 'ParamAngleY', to: 0, duration: 300, easing: 'spring' },
        { id: 'ParamEyeLSmile', to: 0.5, duration: 400, easing: 'easeOut' },
        { id: 'ParamEyeRSmile', to: 0.5, duration: 400, easing: 'easeOut' },
      ],
      duration: [2000, 3000],
      bubble: { getText: () => i18n.t('behavior.secretDance.finish'), probability: 0.9 },
    },
  ],

  interruptReaction: {
    expression: 'surprise',
    bubble: { getText: () => i18n.t('behavior.secretDance.interrupt'), probability: 0.9 },
    squish: 'soft',
  },
};

// Daydream — zoning out into imagination
BehaviorChainEngine.DAYDREAM_CHAIN = {
  id: 'daydream',
  category: 'explore',
  requirements: {
    scenes: ['idle', 'working', 'working_music'],
    minTimeSinceInteraction: 300000, // 5 min
    mood: [-1, 2],
  },
  weight: 0.15, // very rare
  cooldownMs: 3600000, // 1 hour

  steps: [
    {
      name: 'stare',
      expression: 'default',
      params: [
        { id: 'ParamEyeBallX', to: 'random(-0.3,0.3)', duration: 1500, easing: 'easeOut' },
        { id: 'ParamEyeBallY', to: 0.2, duration: 1500, easing: 'easeOut' },
      ],
      duration: [3000, 5000],
    },
    {
      name: 'eyes-unfocus',
      expression: 'smalleye',
      params: [
        { id: 'ParamEyeLOpen', to: 0.6, duration: 3000, easing: 'easeInOut' },
        { id: 'ParamEyeROpen', to: 0.6, duration: 3000, easing: 'easeInOut' },
        { id: 'ParamBreath', to: 0.2, duration: 4000, easing: 'easeInOut' },
      ],
      duration: [4000, 6000],
      bubble: { getText: () => i18n.t('behavior.daydream.unfocus'), probability: 0.5 },
    },
    {
      name: 'tilt-imagine',
      params: [
        { id: 'ParamAngleZ', to: 'random(3,8)', duration: 2000, easing: 'easeInOut' },
        { id: 'ParamAngleY', to: 5, duration: 2000, easing: 'easeInOut' },
        { id: 'ParamEyeBallY', to: 0.3, duration: 2000, easing: 'easeInOut' },
      ],
      duration: [5000, 8000],
      bubble: { getText: () => i18n.t('behavior.daydream.imagine'), probability: 0.7 },
    },
    {
      name: 'dream-smile',
      expression: 'grin',
      params: [
        { id: 'ParamEyeLSmile', to: 0.3, duration: 1500, easing: 'easeOut' },
        { id: 'ParamEyeRSmile', to: 0.3, duration: 1500, easing: 'easeOut' },
        { id: 'ParamMouthForm', to: 0.3, duration: 1000, easing: 'easeOut' },
      ],
      duration: [4000, 7000],
      bubble: { getText: () => i18n.t('behavior.daydream.smile'), probability: 0.6 },
    },
    {
      name: 'snap-back',
      expression: 'surprise',
      squish: 'soft',
      params: [
        { id: 'ParamAngleZ', to: 0, duration: 300, easing: 'spring' },
        { id: 'ParamAngleY', to: 0, duration: 300, easing: 'spring' },
        { id: 'ParamEyeBallX', to: 0, duration: 300, easing: 'easeOut' },
        { id: 'ParamEyeBallY', to: 0, duration: 300, easing: 'easeOut' },
        { id: 'ParamEyeLOpen', to: 1.0, duration: 200, easing: 'easeOut' },
        { id: 'ParamEyeROpen', to: 1.0, duration: 200, easing: 'easeOut' },
        { id: 'ParamEyeLSmile', to: 0, duration: 200, easing: 'easeOut' },
        { id: 'ParamEyeRSmile', to: 0, duration: 200, easing: 'easeOut' },
        { id: 'ParamMouthForm', to: 0, duration: 200, easing: 'easeOut' },
      ],
      duration: [2000, 3000],
      bubble: { getText: () => i18n.t('behavior.daydream.snapBack'), probability: 0.9 },
    },
  ],

  interruptReaction: {
    expression: 'surprise',
    bubble: { getText: () => i18n.t('behavior.daydream.interrupt'), probability: 0.9 },
    squish: 'soft',
  },
};

// Air Doodle — pretending to draw in the air
BehaviorChainEngine.AIR_DOODLE_CHAIN = {
  id: 'air-doodle',
  category: 'play',
  requirements: {
    scenes: ['idle'],
    minTimeSinceInteraction: 180000, // 3 min
    mood: [0, 3],
  },
  weight: 0.15, // very rare
  cooldownMs: 3600000, // 1 hour

  steps: [
    {
      name: 'get-idea',
      expression: 'waku',
      squish: 'soft',
      params: [
        { id: 'ParamBrowLY', to: 0.5, duration: 400, easing: 'easeOut' },
        { id: 'ParamBrowRY', to: 0.5, duration: 400, easing: 'easeOut' },
      ],
      duration: [2000, 3000],
      bubble: { getText: () => i18n.t('behavior.airDoodle.idea'), probability: 0.8 },
    },
    {
      name: 'concentrate',
      expression: 'default',
      params: [
        { id: 'ParamAngleY', to: -3, duration: 800, easing: 'easeInOut' },
        { id: 'ParamBrowLY', to: -0.2, duration: 500, easing: 'easeOut' },
        { id: 'ParamBrowRY', to: -0.2, duration: 500, easing: 'easeOut' },
        { id: 'ParamEyeBallY', to: -0.2, duration: 800, easing: 'easeOut' },
      ],
      duration: [2000, 3000],
    },
    {
      name: 'draw-stroke-1',
      params: [
        { id: 'ParamAngleX', to: -8, duration: 800, easing: 'easeInOut' },
        { id: 'ParamAngleY', to: -5, duration: 800, easing: 'easeInOut' },
        { id: 'ParamEyeBallX', to: -0.3, duration: 600, easing: 'easeOut' },
      ],
      duration: 1000,
    },
    {
      name: 'draw-stroke-2',
      params: [
        { id: 'ParamAngleX', to: 8, duration: 800, easing: 'easeInOut' },
        { id: 'ParamAngleY', to: -3, duration: 800, easing: 'easeInOut' },
        { id: 'ParamEyeBallX', to: 0.3, duration: 600, easing: 'easeOut' },
      ],
      duration: 1000,
    },
    {
      name: 'draw-stroke-3',
      params: [
        { id: 'ParamAngleX', to: -5, duration: 600, easing: 'easeInOut' },
        { id: 'ParamAngleY', to: -6, duration: 600, easing: 'easeInOut' },
        { id: 'ParamEyeBallX', to: -0.2, duration: 400, easing: 'easeOut' },
      ],
      duration: 800,
      bubble: { getText: () => i18n.t('behavior.airDoodle.drawing'), probability: 0.5 },
    },
    {
      name: 'draw-detail',
      params: [
        { id: 'ParamAngleX', to: 3, duration: 500, easing: 'easeInOut' },
        { id: 'ParamAngleY', to: -4, duration: 500, easing: 'easeInOut' },
        { id: 'ParamEyeBallX', to: 0.1, duration: 400, easing: 'easeOut' },
      ],
      duration: 800,
    },
    {
      name: 'step-back-admire',
      expression: 'question',
      params: [
        { id: 'ParamAngleX', to: 0, duration: 600, easing: 'easeOut' },
        { id: 'ParamAngleY', to: 0, duration: 600, easing: 'easeOut' },
        { id: 'ParamEyeBallX', to: 0, duration: 400, easing: 'easeOut' },
        { id: 'ParamEyeBallY', to: 0, duration: 400, easing: 'easeOut' },
        { id: 'ParamBrowLY', to: 0.3, duration: 400, easing: 'easeOut' },
        { id: 'ParamBrowRY', to: 0.3, duration: 400, easing: 'easeOut' },
      ],
      duration: [2000, 3000],
      bubble: { getText: () => i18n.t('behavior.airDoodle.admire'), probability: 0.7 },
    },
    {
      name: 'proud',
      expression: 'star',
      squish: 'soft',
      params: [
        { id: 'ParamBrowLY', to: 0, duration: 300, easing: 'easeOut' },
        { id: 'ParamBrowRY', to: 0, duration: 300, easing: 'easeOut' },
        { id: 'ParamEyeLSmile', to: 0.4, duration: 500, easing: 'easeOut' },
        { id: 'ParamEyeRSmile', to: 0.4, duration: 500, easing: 'easeOut' },
      ],
      duration: [2000, 3000],
      bubble: { getText: () => i18n.t('behavior.airDoodle.proud'), probability: 0.9 },
    },
  ],

  interruptReaction: {
    expression: 'surprise',
    bubble: { getText: () => i18n.t('behavior.airDoodle.interrupt'), probability: 0.9 },
    squish: 'soft',
  },
};

// Sleepy-drool chain: drowsy → eyes closing → mouth open (drooling) → jolt awake
BehaviorChainEngine.SLEEPY_DROOL_CHAIN = {
  id: 'sleepy-drool',
  category: 'rest',
  requirements: {
    scenes: ['idle', 'working', 'working_music'],
    minTimeSinceInteraction: 120000, // 2 min no interaction
    mood: [-3, 1],
  },
  weight: 0.8,
  cooldownMs: 900000, // 15 min cooldown

  steps: [
    {
      name: 'getting-drowsy',
      expression: 'smalleye',
      params: [
        { id: 'ParamEyeLOpen', to: 0.5, duration: 3000, easing: 'easeInOut' },
        { id: 'ParamEyeROpen', to: 0.5, duration: 3000, easing: 'easeInOut' },
        { id: 'ParamBreath', to: 0.2, duration: 4000, easing: 'easeInOut' },
      ],
      duration: [5000, 8000],
      bubble: { getText: () => i18n.t('behavior.sleepyDrool.gettingDrowsy'), probability: 0.9 },
    },
    {
      name: 'head-drooping',
      params: [
        { id: 'ParamAngleY', to: 12, duration: 4000, easing: 'easeIn' },
        { id: 'ParamAngleZ', to: 'random(-5,5)', duration: 3000, easing: 'easeInOut' },
        { id: 'ParamEyeLOpen', to: 0.2, duration: 3000, easing: 'easeIn' },
        { id: 'ParamEyeROpen', to: 0.2, duration: 3000, easing: 'easeIn' },
      ],
      duration: [4000, 6000],
      bubble: { getText: () => i18n.t('behavior.sleepyDrool.headDrooping'), probability: 0.5 },
    },
    {
      name: 'drooling',
      params: [
        { id: 'ParamMouthOpenY', to: 0.4, duration: 2000, easing: 'easeInOut' },
        { id: 'ParamMouthForm', to: -0.3, duration: 2000, easing: 'easeInOut' },
        { id: 'ParamAngleY', to: 15, duration: 3000, easing: 'easeIn' },
        { id: 'ParamEyeLOpen', to: 0.1, duration: 2000, easing: 'easeIn' },
        { id: 'ParamEyeROpen', to: 0.1, duration: 2000, easing: 'easeIn' },
      ],
      duration: [5000, 8000],
      bubble: { getText: () => i18n.t('behavior.sleepyDrool.drooling'), probability: 0.8 },
    },
    {
      name: 'deep-drool',
      params: [
        { id: 'ParamMouthOpenY', to: 0.5, duration: 1500, easing: 'easeInOut' },
        { id: 'ParamAngleZ', to: 'random(3,8)', duration: 2000, easing: 'easeInOut' },
      ],
      duration: [4000, 6000],
      bubble: { getText: () => (window._charProfile && window._charProfile.sleepyDroolBubble) || i18n.t('behavior.sleepyDrool.deepDroolFallback'), probability: 0.6 },
    },
    {
      name: 'jolt-awake',
      expression: 'surprise',
      squish: 'medium',
      params: [
        { id: 'ParamAngleY', to: -3, duration: 300, easing: 'spring' },
        { id: 'ParamAngleZ', to: 0, duration: 300, easing: 'spring' },
        { id: 'ParamEyeLOpen', to: 1.0, duration: 200, easing: 'easeOut' },
        { id: 'ParamEyeROpen', to: 1.0, duration: 200, easing: 'easeOut' },
        { id: 'ParamMouthOpenY', to: 0.0, duration: 300, easing: 'easeOut' },
        { id: 'ParamMouthForm', to: 0.0, duration: 300, easing: 'easeOut' },
      ],
      duration: [2000, 3000],
      bubble: { getText: () => i18n.t('behavior.sleepyDrool.joltAwake'), probability: 0.9 },
    },
  ],

  interruptReaction: {
    expression: 'surprise',
    bubble: { getText: () => i18n.t('behavior.sleepyDrool.interrupt'), probability: 0.8 },
    squish: 'medium',
  },
};

// ═══════════════════════════════════════════════════════════════
// WORKING-SCENE CHAINS (activity-gated, studying only)
// ═══════════════════════════════════════════════════════════════

// Focused-reading chain: reading-posture → eye-scan → discovery → back-to-reading → satisfied-nod
BehaviorChainEngine.FOCUSED_READING_CHAIN = {
  id: 'focused-reading',
  category: 'work',
  requirements: {
    scenes: ['working', 'working_music'],
    activity: 'studying',
  },
  weight: 1.0,
  cooldownMs: 300000, // 5 min cooldown

  steps: [
    {
      name: 'reading-posture',
      expression: 'gesture',
      params: [
        { id: 'ParamAngleY', to: 5, duration: 2000, easing: 'easeInOut' },
        { id: 'ParamEyeBallY', to: -0.2, duration: 1500, easing: 'easeOut' },
      ],
      duration: 10000,
    },
    {
      name: 'eye-scan',
      params: [
        { id: 'ParamEyeBallX', to: -0.2, duration: 1500, easing: 'easeInOut' },
        { id: 'ParamEyeBallY', to: -0.15, duration: 1000, easing: 'easeInOut' },
      ],
      duration: 5000,
    },
    {
      name: 'discovery',
      expression: 'question',
      params: [
        { id: 'ParamBrowLY', to: 0.3, duration: 400, easing: 'easeOut' },
        { id: 'ParamBrowRY', to: 0.3, duration: 400, easing: 'easeOut' },
        { id: 'ParamEyeBallX', to: 0, duration: 300, easing: 'easeOut' },
      ],
      duration: 2000,
      bubble: { getText: () => i18n.t('behavior.focusedReading.discovery'), probability: 0.2 },
    },
    {
      name: 'back-to-reading',
      expression: 'gesture',
      params: [
        { id: 'ParamBrowLY', to: 0, duration: 500, easing: 'easeOut' },
        { id: 'ParamBrowRY', to: 0, duration: 500, easing: 'easeOut' },
        { id: 'ParamEyeBallY', to: -0.2, duration: 1000, easing: 'easeInOut' },
      ],
      duration: 8000,
    },
    {
      name: 'satisfied-nod',
      expression: 'default',
      params: [
        { id: 'ParamAngleY', to: 3, duration: 400, easing: 'easeInOut' },
        { id: 'ParamEyeBallY', to: 0, duration: 500, easing: 'easeOut' },
        { id: 'ParamEyeLSmile', to: 0.2, duration: 400, easing: 'easeOut' },
        { id: 'ParamEyeRSmile', to: 0.2, duration: 400, easing: 'easeOut' },
      ],
      duration: 2000,
      bubble: { getText: () => i18n.t('behavior.focusedReading.satisfied'), probability: 0.2 },
    },
  ],

  interruptReaction: {
    expression: 'surprise',
    bubble: { getText: () => i18n.t('behavior.focusedReading.interrupt'), probability: 0.5 },
    squish: 'soft',
  },
};

// Study-eureka chain: deep-reading → pause → realize! → excited-nod → calm-down
BehaviorChainEngine.STUDY_EUREKA_CHAIN = {
  id: 'study-eureka',
  category: 'work',
  requirements: {
    scenes: ['working', 'working_music'],
    activity: 'studying',
  },
  weight: 0.2, // rare
  cooldownMs: 1800000, // 30 min cooldown

  steps: [
    {
      name: 'deep-reading',
      expression: 'gesture',
      params: [
        { id: 'ParamAngleY', to: 5, duration: 2000, easing: 'easeInOut' },
        { id: 'ParamEyeBallY', to: -0.2, duration: 1500, easing: 'easeOut' },
      ],
      duration: 8000,
    },
    {
      name: 'pause',
      params: [
        { id: 'ParamEyeBallY', to: 0, duration: 800, easing: 'easeInOut' },
        { id: 'ParamBrowLY', to: 0.2, duration: 500, easing: 'easeOut' },
        { id: 'ParamBrowRY', to: 0.2, duration: 500, easing: 'easeOut' },
      ],
      duration: 2000,
    },
    {
      name: 'realize',
      expression: 'surprise',
      squish: 'medium',
      params: [
        { id: 'ParamAngleY', to: -3, duration: 300, easing: 'spring' },
        { id: 'ParamEyeLOpen', to: 1.0, duration: 200, easing: 'easeOut' },
        { id: 'ParamEyeROpen', to: 1.0, duration: 200, easing: 'easeOut' },
        { id: 'ParamBrowLY', to: 0.5, duration: 300, easing: 'easeOut' },
        { id: 'ParamBrowRY', to: 0.5, duration: 300, easing: 'easeOut' },
      ],
      duration: 2000,
      bubble: { getText: () => i18n.t('behavior.studyEureka.realize'), probability: 0.6 },
    },
    {
      name: 'excited-nod',
      expression: 'waku',
      params: [
        { id: 'ParamAngleY', to: 3, duration: 400, easing: 'easeInOut' },
        { id: 'ParamEyeLSmile', to: 0.4, duration: 400, easing: 'easeOut' },
        { id: 'ParamEyeRSmile', to: 0.4, duration: 400, easing: 'easeOut' },
      ],
      duration: 3000,
      bubble: { getText: () => i18n.t('behavior.studyEureka.excited'), probability: 0.6 },
    },
    {
      name: 'calm-down',
      expression: 'gesture',
      params: [
        { id: 'ParamAngleY', to: 5, duration: 1000, easing: 'easeInOut' },
        { id: 'ParamEyeBallY', to: -0.2, duration: 1000, easing: 'easeOut' },
        { id: 'ParamEyeLSmile', to: 0, duration: 500, easing: 'easeOut' },
        { id: 'ParamEyeRSmile', to: 0, duration: 500, easing: 'easeOut' },
        { id: 'ParamBrowLY', to: 0, duration: 500, easing: 'easeOut' },
        { id: 'ParamBrowRY', to: 0, duration: 500, easing: 'easeOut' },
      ],
      duration: 5000,
    },
  ],

  interruptReaction: {
    expression: 'waku',
    bubble: { getText: () => i18n.t('behavior.studyEureka.interrupt'), probability: 0.7 },
    squish: 'soft',
  },
};

// Study-fatigue chain: notice-fatigue → stretch → relax-sigh → back-to-studying
BehaviorChainEngine.STUDY_FATIGUE_CHAIN = {
  id: 'study-fatigue',
  category: 'work',
  requirements: {
    scenes: ['working', 'working_music'],
    activity: 'studying',
    maxEnergy: 0.5,
  },
  weight: 0.8,
  cooldownMs: 900000, // 15 min cooldown

  steps: [
    {
      name: 'notice-fatigue',
      expression: 'smalleye',
      params: [
        { id: 'ParamEyeLOpen', to: 0.6, duration: 2000, easing: 'easeInOut' },
        { id: 'ParamEyeROpen', to: 0.6, duration: 2000, easing: 'easeInOut' },
      ],
      duration: 3000,
      bubble: { getText: () => i18n.t('behavior.studyFatigue.notice'), probability: 0.4 },
    },
    {
      name: 'stretch',
      expression: 'default',
      params: [
        { id: 'ParamBodyAngleX', to: -3, duration: 1500, easing: 'easeInOut' },
        { id: 'ParamEyeLOpen', to: 1.0, duration: 500, easing: 'easeOut' },
        { id: 'ParamEyeROpen', to: 1.0, duration: 500, easing: 'easeOut' },
      ],
      duration: 5000,
      bubble: { getText: () => i18n.t('behavior.studyFatigue.stretch'), probability: 0.4 },
    },
    {
      name: 'relax-sigh',
      expression: 'smalleye',
      params: [
        { id: 'ParamBodyAngleX', to: 0, duration: 1000, easing: 'easeOut' },
        { id: 'ParamBreath', to: 0.5, duration: 2000, easing: 'easeInOut' },
      ],
      duration: 3000,
      bubble: { getText: () => i18n.t('behavior.studyFatigue.sigh'), probability: 0.4 },
    },
    {
      name: 'back-to-studying',
      expression: 'gesture',
      params: [
        { id: 'ParamAngleY', to: 5, duration: 1500, easing: 'easeInOut' },
        { id: 'ParamEyeBallY', to: -0.15, duration: 1000, easing: 'easeOut' },
        { id: 'ParamBreath', to: 0.3, duration: 1000, easing: 'easeOut' },
      ],
      duration: 5000,
    },
  ],

  interruptReaction: {
    expression: 'surprise',
    bubble: { getText: () => i18n.t('behavior.studyFatigue.interrupt'), probability: 0.5 },
    squish: 'soft',
  },
};
