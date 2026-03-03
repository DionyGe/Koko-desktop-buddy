// Scene engine — handles scene transitions, phase state machine, expression cycling
// Each scene has 3 phases: entry (curious) → settled (normal) → drift (zoning out)

class SceneEngine {
  constructor(renderer, particles, mood, bubble) {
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
  }

  get currentScene() {
    return this._currentScene;
  }

  onSceneChanged(data) {
    const { scene } = data;
    if (scene === this._currentScene) return;

    console.log(`[Scene] ${this._currentScene} → ${scene}`);
    this._currentScene = scene;
    this._sceneEnteredAt = Date.now();
    this._currentPhase = 'entry';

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
      }, config.driftAfter);
    }, entryDuration);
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
    this._clearPhaseTimers();
    this._stopAmbientBubbles();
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
      this._ambientBubbleTimer = setTimeout(() => {
        if (this._currentScene !== scene) return;
        const text = pool[Math.floor(Math.random() * pool.length)];
        this._bubble.show(text, 4000);
        scheduleNext();
      }, delay);
    };
    scheduleNext();
  }

  _stopAmbientBubbles() {
    clearTimeout(this._ambientBubbleTimer);
    this._ambientBubbleTimer = null;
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

// Ambient bubble pools — low-disturbance self-talk (bubble only, no TTS)
SceneEngine.AMBIENT_BUBBLES = {
  idle: [
    'ひまます...',
    '...何しようかなます',
    'アーニャ、ここにいるます',
    'ぼーっ...',
    'ミッション、まだます？',
    'ピーナッツ食べたいます...',
    '誰かアーニャと遊ぶます？',
    '今日はどんな一日になるます？',
  ],
  working: [
    'がんばってるます...',
    '集中してるね...',
    'アーニャも見守るます',
    'コードってむずかしいます',
    'すごいます...',
    'まだまだいけるます？',
  ],
  music: [
    'いい曲ます♪',
    'この歌、好きます',
    '♪～♪',
    'アーニャもノリノリます',
    '音楽って楽しいます',
    'もっと聞きたいます',
  ],
  working_music: [
    '音楽聞きながら...えらいます',
    'いい感じます♪',
    '集中してるます...',
  ],
  browsing: [
    '何見てるます？',
    'おもしろそうます...',
    'ふーん...',
    'アーニャも気になるます',
    'ネットって不思議ます',
    '何か探してるます？',
  ],
};
