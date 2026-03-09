// Scene engine — handles scene transitions, phase state machine, expression cycling
// Each scene has 3 phases: entry (curious) → settled (normal) → drift (zoning out)

const TRANSITIONS = {
  'idle→working': {
    steps: [
      { type: 'squish', intensity: 'medium' },
    ],
    // Scene1 = star/wakuwaku animation — stars orbit around Aniya's head
    motion: { group: 'Scene1', duration: 3717 },
    duration: 400,
  },
  'idle→working_music': {
    steps: [
      { type: 'squish', intensity: 'medium' },
    ],
    motion: { group: 'Scene1', duration: 3717 },
    duration: 400,
  },
  'idle→music': {
    steps: [
      { type: 'expression', value: 'waku' },
      { type: 'param', id: 'ParamBodyAngleY', to: 2, duration: 400, easing: 'easeOut' },
      { type: 'param', id: 'ParamBodyAngleY', to: -2, duration: 400, easing: 'easeInOut' },
      { type: 'param', id: 'ParamBodyAngleY', to: 0, duration: 300, easing: 'easeOut' },
      { type: 'squish', intensity: 'medium' },
    ],
    duration: 1300,
  },
  'working→idle': {
    steps: [
      { type: 'param', id: 'ParamBodyAngleX', to: -2, duration: 800, easing: 'easeInOut' },
      { type: 'expression', value: 'smalleye' },
      { type: 'param', id: 'ParamBodyAngleX', to: 0, duration: 600, easing: 'easeOut' },
      { type: 'squish', intensity: 'soft' },
    ],
    duration: 1900,
  },
  'working→music': {
    steps: [
      { type: 'expression', value: 'grin' },
      { type: 'param', id: 'ParamBodyAngleZ', to: 2, duration: 500, easing: 'easeOut' },
      { type: 'param', id: 'ParamBodyAngleZ', to: -1, duration: 400, easing: 'easeInOut' },
      { type: 'param', id: 'ParamBodyAngleZ', to: 0, duration: 300, easing: 'easeOut' },
    ],
    duration: 1400,
  },
  'music→working': {
    steps: [
      { type: 'expression', value: 'smalleye' },
      { type: 'param', id: 'ParamBodyAngleX', to: 1, duration: 500, easing: 'easeIn' },
      { type: 'param', id: 'ParamBodyAngleX', to: 0, duration: 400, easing: 'easeOut' },
      { type: 'squish', intensity: 'soft' },
    ],
    duration: 1300,
  },
  'music→idle': {
    steps: [
      { type: 'expression', value: 'grin' },
      { type: 'param', id: 'ParamBodyAngleZ', to: 1, duration: 600, easing: 'easeInOut' },
      { type: 'param', id: 'ParamBodyAngleZ', to: 0, duration: 500, easing: 'easeOut' },
    ],
    duration: 1400,
  },
  'idle→browsing': {
    steps: [
      { type: 'expression', value: 'default' },
      { type: 'param', id: 'ParamBodyAngleY', to: 1, duration: 400, easing: 'easeOut' },
      { type: 'param', id: 'ParamBodyAngleY', to: 0, duration: 300, easing: 'easeOut' },
    ],
    duration: 900,
  },
  'browsing→idle': {
    steps: [
      { type: 'param', id: 'ParamBodyAngleX', to: -1, duration: 500, easing: 'easeInOut' },
      { type: 'expression', value: 'smalleye' },
      { type: 'param', id: 'ParamBodyAngleX', to: 0, duration: 400, easing: 'easeOut' },
    ],
    duration: 1300,
  },
  'browsing→working': {
    steps: [
      { type: 'squish', intensity: 'soft' },
    ],
    motion: { group: 'Scene1', duration: 3717 },
    duration: 400,
  },
  'browsing→working_music': {
    steps: [
      { type: 'squish', intensity: 'soft' },
    ],
    motion: { group: 'Scene1', duration: 3717 },
    duration: 400,
  },
};

const DEFAULT_TRANSITION = {
  steps: [{ type: 'squish', intensity: 'soft' }],
  duration: 400,
};

class SceneEngine {
  constructor(renderer, particles, mood, bubble) {
    SceneEngine._initBubbles();
    this._renderer = renderer;
    this._particles = particles;
    this._mood = mood;
    this._bubble = bubble;

    this._currentScene = 'idle';
    this._currentPhase = 'entry';
    this._sceneEnteredAt = 0;
    this._sceneTimer = null;
    this._returnToSceneTimer = null;
    this._phaseTimer = null;
    this._driftTimer = null;
    this._ambientBubbleTimer = null;
    this._onDrift = null;
    this._paramAnimator = null;
    this._isTransitioning = false;
    this._pendingScene = null;
    this._transitionMotionTimer = null;

    // Claude work state overlay
    this._claudeStatus = 'idle';
    this._claudeContext = null; // latest work context {type, file/command/pattern/description}
    this._claudeBubbleTimer = null;
    this._isUserWatching = false; // true when user is at terminal/IDE

    this._workRespectTimer = null;
  }

  // Set callback: drift phase reached → behavior chains can start
  onDrift(fn) { this._onDrift = fn; }

  setParamAnimator(pa) { this._paramAnimator = pa; }

  getCurrentPhase() { return this._currentPhase; }

  setClaudeStatus(status, isUserWatching, context) {
    const old = this._claudeStatus;
    this._claudeStatus = status;
    if (isUserWatching !== undefined) this._isUserWatching = isUserWatching;
    if (context) this._claudeContext = context;

    if (status === 'idle') {
      // Relax: ease params back to 0
      this._stopClaudeBubbles();
      this._claudeContext = null;
      clearTimeout(this._workRespectTimer);
      this._workRespectTimer = null;
      if (this._paramAnimator && old !== 'idle') {
        this._paramAnimator.animate('ParamAngleZ', { to: 0, duration: 1000, easing: 'easeOut' });
        this._paramAnimator.animate('ParamBodyAngleY', { to: 0, duration: 1000, easing: 'easeOut' });
      }
      return;
    }

    // Entry param animation per state
    if (this._paramAnimator) {
      const anim = SceneEngine.CLAUDE_ENTRY_ANIMS[status];
      if (anim) {
        for (const step of anim) {
          this._paramAnimator.animate(step.id, {
            to: step.to,
            duration: step.duration,
            easing: step.easing || 'easeOut',
          });
        }
      }
    }

    // Start claude-specific ambient bubbles (not for error/complete — those use notifications)
    // Skip bubbles when user is at terminal/IDE — they can see Claude working
    if (status === 'working' && !this._isUserWatching) {
      this._startClaudeBubbles(status);
    } else {
      this._stopClaudeBubbles();
    }

  }

  get currentScene() {
    return this._currentScene;
  }

  async _playTransition(oldScene, newScene, callback) {
    const key = `${oldScene}→${newScene}`;
    const transition = TRANSITIONS[key] || DEFAULT_TRANSITION;

    if (!this._paramAnimator) {
      callback();
      return;
    }

    this._isTransitioning = true;

    // Steps run sequentially — param animations on the same parameter
    // must complete before the next starts (otherwise animate() cancels the previous)
    for (const step of transition.steps) {
      if (step.type === 'expression') {
        this._renderer.transitionExpression(step.value);
      } else if (step.type === 'squish') {
        this._renderer.squish(step.intensity);
      } else if (step.type === 'param') {
        await this._paramAnimator.animate(step.id, {
          to: step.to,
          duration: step.duration,
          easing: step.easing || 'easeInOut',
        });
      }
    }

    // Play scene motion if defined (e.g., Scene1 star animation for working)
    if (transition.motion) {
      this._paramAnimator.stopAll();
      this._renderer.playMotion(
        transition.motion.group,
        0,
        transition.motion.duration
      );
      // Wait for motion to complete before entering scene phase
      await new Promise(resolve => {
        this._transitionMotionTimer = setTimeout(resolve, transition.motion.duration);
      });
      this._transitionMotionTimer = null;
    }

    this._isTransitioning = false;
    callback();
  }

  onSceneChanged(data) {
    const { scene } = data;
    if (scene === this._currentScene) return;

    // If already transitioning, queue this scene change
    if (this._isTransitioning) {
      this._pendingScene = scene;
      return;
    }

    const oldScene = this._currentScene;
    console.log(`[Scene] ${oldScene} → ${scene}`);
    this._currentScene = scene;
    this._sceneEnteredAt = Date.now();
    this._currentPhase = 'entry';

    // Stop any playing motion from previous scene
    this._renderer.stopMotion();
    clearTimeout(this._transitionMotionTimer);
    clearTimeout(this._returnToSceneTimer);
    clearTimeout(this._sceneTimer);
    this._clearPhaseTimers();
    this._stopAmbientBubbles();

    // Scene-based ambient particles
    this._particles.stopAmbient('notes');
    this._particles.stopAmbient('focus');
    if (scene === 'music' || scene === 'working_music') {
      this._particles.startAmbient('notes', 3500);
    } else if (scene === 'working') {
      this._particles.startAmbient('focus', 8000);
    }

    const config = SceneEngine.SCENE_CONFIG[scene];
    if (!config) return;

    // Play transition animation, then enter the new scene
    this._playTransition(oldScene, scene, () => {
      // Check if a newer scene change came in during transition
      if (this._pendingScene) {
        const pending = this._pendingScene;
        this._pendingScene = null;
        this.onSceneChanged({ scene: pending });
        return;
      }

      // Entry phase: curious/excited first reaction + squish
      const entryPool = config.phases.entry.pool;
      this._renderer.setExpression(this._mood.pickFromPool(entryPool));
      this._renderer.squish('soft');
      console.log(`[Phase] ${scene}: entry`);

      // Schedule entry → settled transition
      const [minEntry, maxEntry] = config.phases.entry.duration;
      const entryDuration = minEntry + Math.random() * (maxEntry - minEntry);

      this._phaseTimer = setTimeout(() => {
        this._currentPhase = 'settled';
        console.log(`[Phase] ${scene}: entry → settled`);
        this.startSceneCycle(scene);
        this._startAmbientBubbles(scene);

        // Schedule settled → drift transition
        this._driftTimer = setTimeout(() => {
          if (this._currentScene !== scene) return;
          this._currentPhase = 'drift';
          console.log(`[Phase] ${scene}: settled → drift`);
          if (this._onDrift) this._onDrift(scene);
        }, config.driftAfter);
      }, entryDuration);
    });
  }

  startSceneCycle(scene) {
    clearTimeout(this._sceneTimer);

    const config = SceneEngine.SCENE_CONFIG[scene];
    if (!config) return;

    const pool = this._getCurrentPool(scene);
    const expr = this._mood.pickFromPool(pool);
    this._renderer.transitionExpression(expr);

    this._scheduleNextCycle(scene);
  }

  // Schedule return to scene cycle after notification/interaction interruption
  scheduleReturn(delayMs) {
    clearTimeout(this._returnToSceneTimer);
    this._returnToSceneTimer = setTimeout(() => {
      this.startSceneCycle(this._currentScene);
    }, delayMs);
  }

  destroy() {
    clearTimeout(this._sceneTimer);
    clearTimeout(this._returnToSceneTimer);
    clearTimeout(this._transitionMotionTimer);
    clearTimeout(this._workRespectTimer);
    this._clearPhaseTimers();
    this._stopAmbientBubbles();
    this._stopClaudeBubbles();
  }

  _getCurrentPool(scene) {
    const config = SceneEngine.SCENE_CONFIG[scene];
    if (!config) return { grin: 1 };
    const phase = config.phases[this._currentPhase] || config.phases.settled;
    return phase.pool;
  }

  _scheduleNextCycle(scene) {
    clearTimeout(this._sceneTimer);

    const config = SceneEngine.SCENE_CONFIG[scene];
    if (!config) return;

    const [minMs, maxMs] = config.interval;
    const delay = minMs + Math.random() * (maxMs - minMs);

    this._sceneTimer = setTimeout(() => {
      if (this._currentScene !== scene) return;

      const pool = this._getCurrentPool(scene);
      const expr = this._mood.pickFromPool(pool);
      this._renderer.transitionExpression(expr);

      this._scheduleNextCycle(scene);
    }, delay);
  }

  _startAmbientBubbles(scene) {
    this._stopAmbientBubbles();
    const pool = SceneEngine.AMBIENT_BUBBLES[scene];
    if (!pool || !this._bubble) return;

    const scheduleNext = () => {
      const delay = 30000 + Math.random() * 30000; // 30-60s
      this._ambientBubbleTimer = setTimeout(async () => {
        if (this._currentScene !== scene) return;

        const text = SceneEngine._pickAmbientBubble(scene, pool);
        this._bubble.show(text, 4000);
        scheduleNext();
      }, delay);
    };
    scheduleNext();
  }

  // Pick ambient bubble with 30% chance of time-specific text
  static _pickAmbientBubble(scene, scenePool) {
    const h = new Date().getHours();
    let timePool = null;
    if (h >= 23 || h < 5)       timePool = SceneEngine.TIME_BUBBLES.lateNight;
    else if (h < 8)             timePool = SceneEngine.TIME_BUBBLES.earlyMorning;
    else if (h >= 20)           timePool = SceneEngine.TIME_BUBBLES.night;
    else if (h >= 18)           timePool = SceneEngine.TIME_BUBBLES.evening;
    if (timePool && Math.random() < 0.3) {
      return timePool[Math.floor(Math.random() * timePool.length)];
    }
    const pick = scenePool[Math.floor(Math.random() * scenePool.length)];
    return typeof pick === 'function' ? pick() : pick;
  }

  _stopAmbientBubbles() {
    clearTimeout(this._ambientBubbleTimer);
    this._ambientBubbleTimer = null;
  }

  _startClaudeBubbles(status) {
    this._stopClaudeBubbles();
    const pool = SceneEngine.CLAUDE_BUBBLES[status];
    if (!pool || !this._bubble) return;

    const throttle = 50000;
    const scheduleNext = () => {
      const jitter = throttle + Math.random() * 15000;
      this._claudeBubbleTimer = setTimeout(() => {
        if (this._claudeStatus !== status) return;
        // 50% chance to show context-aware bubble if context is available
        const ctx = this._claudeContext;
        const contextBubble = ctx && Math.random() < 0.5
          ? SceneEngine._contextBubble(status, ctx) : null;
        const text = contextBubble || pool[Math.floor(Math.random() * pool.length)];
        this._bubble.show(text, 4000);
        scheduleNext();
      }, jitter);
    };
    scheduleNext();
  }

  _stopClaudeBubbles() {
    clearTimeout(this._claudeBubbleTimer);
    this._claudeBubbleTimer = null;
  }

  _clearPhaseTimers() {
    clearTimeout(this._phaseTimer);
    clearTimeout(this._driftTimer);
    this._phaseTimer = null;
    this._driftTimer = null;
  }
}

SceneEngine.SCENE_CONFIG = {
  working: {
    phases: {
      entry:   { pool: { surprise: 3, default: 2, waku: 1 }, duration: [8000, 15000] },
      settled: { pool: { default: 3, smalleye: 3, grin: 2, gesture: 1 } },
      drift:   { pool: { smalleye: 4, gesture: 3, grin: 2, default: 1 } },
    },
    interval: [25000, 50000],
    driftAfter: 300000,
  },
  music: {
    phases: {
      entry:   { pool: { waku: 4, star: 3, grin: 2 }, duration: [5000, 10000] },
      settled: { pool: { grin: 3, waku: 2, gesture: 2, star: 1 } },
      drift:   { pool: { grin: 3, smalleye: 2, gesture: 2, waku: 1 } },
    },
    interval: [6000, 12000],
    driftAfter: 300000,
  },
  working_music: {
    phases: {
      entry:   { pool: { waku: 3, grin: 3, surprise: 1 }, duration: [6000, 12000] },
      settled: { pool: { grin: 3, default: 2, smalleye: 2, waku: 1 } },
      drift:   { pool: { smalleye: 3, grin: 2, gesture: 2 } },
    },
    interval: [15000, 30000],
    driftAfter: 300000,
  },
  browsing: {
    phases: {
      entry:   { pool: { surprise: 4, waku: 3, gesture: 2, grin: 1 }, duration: [6000, 12000] },
      settled: { pool: { grin: 3, gesture: 2, surprise: 2, smalleye: 1, default: 1 } },
      drift:   { pool: { gesture: 3, smalleye: 3, grin: 2, default: 1 } },
    },
    interval: [10000, 20000],
    driftAfter: 300000,
  },
  idle: {
    phases: {
      entry:   { pool: { grin: 3, gesture: 3, surprise: 2, waku: 1 }, duration: [8000, 15000] },
      settled: { pool: { gesture: 3, grin: 3, default: 2, smalleye: 1 } },
      drift:   { pool: { smalleye: 4, gesture: 3, grin: 1 } },
    },
    interval: [12000, 25000],
    driftAfter: 180000,
  },
  chatting: {
    phases: {
      entry:   { pool: { waku: 2, grin: 2, surprise: 1 }, duration: [3000, 5000] },
      settled: { pool: { default: 3, grin: 2, gesture: 1 } },
      drift:   { pool: { default: 3, grin: 2 } },
    },
    interval: [30000, 60000],
    driftAfter: 600000,
  },
};

// Time-of-day, ambient, and Claude bubble pools — lazily initialized after i18n.init()
SceneEngine.TIME_BUBBLES = null;
SceneEngine.AMBIENT_BUBBLES = null;
SceneEngine.CLAUDE_BUBBLES = null;

SceneEngine._initBubbles = function () {
  if (SceneEngine.TIME_BUBBLES) return;
  SceneEngine.TIME_BUBBLES = {
    lateNight:    i18n.tAll('scene.timeBubbles.lateNight'),
    earlyMorning: i18n.tAll('scene.timeBubbles.earlyMorning'),
    evening:      i18n.tAll('scene.timeBubbles.evening'),
    night:        i18n.tAll('scene.timeBubbles.night'),
  };
  SceneEngine.AMBIENT_BUBBLES = {
    idle: [
      ...i18n.tAll('scene.ambientBubbles.idle').slice(0, 5),
      () => (window._charProfile && window._charProfile.idleCraving) || i18n.t('scene.ambientBubbles.idle.5'),
      ...i18n.tAll('scene.ambientBubbles.idle').slice(6),
    ],
    working:       i18n.tAll('scene.ambientBubbles.working'),
    music:         i18n.tAll('scene.ambientBubbles.music'),
    working_music: i18n.tAll('scene.ambientBubbles.workingMusic'),
    browsing:      i18n.tAll('scene.ambientBubbles.browsing'),
  };
  SceneEngine.CLAUDE_BUBBLES = {
    working: [
      ...i18n.tAll('scene.claudeBubbles.thinking'),
      ...i18n.tAll('scene.claudeBubbles.coding'),
      ...i18n.tAll('scene.claudeBubbles.running'),
    ],
  };
};

// Generate a context-aware Claude bubble from work context
SceneEngine._contextBubble = function (status, ctx) {
  if (!ctx) return null;

  if (ctx.type === 'file') {
    const pool = i18n.tAll('scene.claudeBubbles.contextFile');
    const text = pool[Math.floor(Math.random() * pool.length)] || '';
    return text.replace(/\{file\}/g, ctx.file);
  }

  if (ctx.type === 'command') {
    const cmd = ctx.command;
    if (/^(npm|yarn|pnpm|bun)\s+(test|t)\b/.test(cmd)) {
      return i18n.t('scene.claudeBubbles.contextTest');
    }
    if (/^(npm|yarn|pnpm|bun)\s+(run\s+)?(build|dev|start)/.test(cmd)) {
      return i18n.t('scene.claudeBubbles.contextBuild');
    }
    if (/^git\s+push/.test(cmd)) {
      return i18n.t('scene.claudeBubbles.contextGitPush');
    }
    if (/^git\s+/.test(cmd)) {
      return i18n.t('scene.claudeBubbles.contextGit');
    }
    const short = cmd.length > 30 ? cmd.slice(0, 27) + '...' : cmd;
    const pool = i18n.tAll('scene.claudeBubbles.contextCommand');
    const text = pool[Math.floor(Math.random() * pool.length)] || '';
    return text.replace(/\{cmd\}/g, short);
  }

  if (ctx.type === 'search') {
    const pool = i18n.tAll('scene.claudeBubbles.contextSearch');
    const text = pool[Math.floor(Math.random() * pool.length)] || '';
    return text.replace(/\{pattern\}/g, ctx.pattern);
  }

  if (ctx.type === 'agent') {
    const pool = i18n.tAll('scene.claudeBubbles.contextAgent');
    const text = pool[Math.floor(Math.random() * pool.length)] || '';
    return text.replace(/\{description\}/g, ctx.description);
  }

  return null;
};

// Claude work state — entry param animations
SceneEngine.CLAUDE_ENTRY_ANIMS = {
  working: [
    { id: 'ParamAngleZ', to: 5, duration: 800, easing: 'easeOut' },
  ],
  error: [
    { id: 'ParamBodyAngleY', to: -2, duration: 400, easing: 'easeOut' },
  ],
};
