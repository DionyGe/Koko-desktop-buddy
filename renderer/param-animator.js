// ParamAnimator — smooth parameter animation engine for Live2D models
// Drives parameters like head angle, eye position, blush etc. with easing & composition.
// Designed to coexist with pixi-live2d-display's autoInteract (mouse follow).

// eslint-disable-next-line no-unused-vars -- used as global from app.js
class ParamAnimator {
  constructor(model) {
    this._model = model;
    this._coreModel = model.internalModel.coreModel;

    // Active one-shot animations: Map<paramId, animationState>
    this._animations = new Map();

    // Active loops: Map<paramId, loopState>
    this._loops = new Map();

    // Overrides: Map<paramId, number|function> — written every frame after animations
    // Used by Soul Engine activity layer to hold posture params during studying etc.
    this._overrides = new Map();

    // Pause state — when true, update() writes nothing
    this._paused = false;

    // Hook into PIXI ticker for per-frame updates
    this._tickerFn = () => {
      const deltaMs = model.internalModel.deltaTime * 1000;
      this.update(deltaMs);
    };
    model.internalModel.motionManager.on('afterUpdate', this._tickerFn);

    // Parameter probe — log all available params on construction
    this._probeParams();
  }

  // --- Easing functions ---

  static easing = {
    linear: (t) => t,

    easeInOut: (t) => t < 0.5
      ? 2 * t * t
      : 1 - Math.pow(-2 * t + 2, 2) / 2,

    easeOut: (t) => 1 - Math.pow(1 - t, 3),

    easeIn: (t) => t * t * t,

    spring: (t) => {
      // Overdamped spring — overshoots then settles
      const c4 = (2 * Math.PI) / 3;
      return t === 0 ? 0
        : t === 1 ? 1
        : Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * c4) + 1;
    },
  };

  // --- Core API ---

  /**
   * Animate a single parameter from current (or specified) value to target.
   * Returns a Promise that resolves when the animation completes.
   *
   * @param {string} paramId - Live2D parameter ID (e.g. 'ParamAngleY')
   * @param {object} opts
   * @param {number} opts.to - Target value
   * @param {number} opts.duration - Duration in ms
   * @param {string} [opts.easing='easeInOut'] - Easing function name
   * @param {number} [opts.from] - Start value (defaults to current param value)
   * @returns {Promise<void>}
   */
  animate(paramId, { to, duration, easing = 'easeInOut', from }) {
    // Cancel any existing animation on this param
    this._cancelAnimation(paramId);

    const fromValue = from !== undefined ? from : this._getParamValue(paramId);
    const easingFn = ParamAnimator.easing[easing] || ParamAnimator.easing.easeInOut;

    return new Promise((resolve) => {
      this._animations.set(paramId, {
        from: fromValue,
        to,
        duration,
        elapsed: 0,
        easingFn,
        resolve,
      });
    });
  }

  /**
   * Run animations in sequence. Each argument is a function that returns a Promise.
   * Using functions (thunks) so each animation starts only after the previous completes.
   */
  async sequence(...animationFns) {
    for (const fn of animationFns) {
      await fn();
    }
  }

  stopAll() {
    // Resolve all pending animation promises
    for (const anim of this._animations.values()) {
      if (anim.resolve) anim.resolve();
    }
    this._animations.clear();
    this._loops.clear();
    this._overrides.clear();
  }

  // --- Overrides: persistent param values that write every frame ---
  // These override both animations and Idle motion values.

  setOverride(paramId, valueOrFn) {
    this._overrides.set(paramId, valueOrFn);
  }

  clearOverride(paramId) {
    this._overrides.delete(paramId);
  }

  clearAllOverrides() {
    this._overrides.clear();
  }

  // --- Priority control (autoInteract coexistence) ---
  // When paused, only autoInteract-controlled params are blocked.
  // Other params (ParamCheek, ParamEyeLSmile, etc.) still animate.

  static AUTOINTERACT_PARAMS = new Set([
    'ParamAngleX', 'ParamAngleY', 'ParamAngleZ',
    'ParamEyeBallX', 'ParamEyeBallY',
  ]);

  pause() {
    this._paused = true;
  }

  resume() {
    this._paused = false;
  }

  get isPaused() {
    return this._paused;
  }

  _isBlocked(paramId) {
    return this._paused && ParamAnimator.AUTOINTERACT_PARAMS.has(paramId);
  }

  // --- Per-frame update (called from PIXI ticker via motionManager afterUpdate) ---

  update(deltaMs) {
    // Clamp deltaMs to avoid jumps after tab switch / debugger pause
    const dt = Math.min(deltaMs, 100);

    // Update one-shot animations
    for (const [paramId, anim] of this._animations) {
      anim.elapsed += dt;
      const t = Math.min(anim.elapsed / anim.duration, 1);
      const eased = anim.easingFn(t);
      const value = anim.from + (anim.to - anim.from) * eased;

      // Skip writing blocked params (autoInteract controls them)
      if (!this._isBlocked(paramId)) {
        this._setParamValue(paramId, value);
      }

      if (t >= 1) {
        this._animations.delete(paramId);
        if (anim.resolve) anim.resolve();
      }
    }

    // Update loops
    for (const [paramId, loop] of this._loops) {
      loop.elapsed += dt;

      if (loop.elapsed >= loop.duration) {
        loop.elapsed -= loop.duration;
        loop.cyclesDone++;

        if (loop.cyclesDone >= loop.count) {
          this._loops.delete(paramId);
          continue;
        }

        if (loop.pingpong) {
          loop.forward = !loop.forward;
        }
      }

      const t = loop.elapsed / loop.duration;
      const eased = loop.easingFn(t);
      const from = loop.forward ? loop.from : loop.to;
      const to = loop.forward ? loop.to : loop.from;
      const value = from + (to - from) * eased;

      // Skip writing blocked params
      if (!this._isBlocked(paramId)) {
        this._setParamValue(paramId, value);
      }
    }

    // Apply overrides last — these win over everything (Idle motion + animations)
    for (const [paramId, valueOrFn] of this._overrides) {
      const value = typeof valueOrFn === 'function' ? valueOrFn() : valueOrFn;
      this._setParamValue(paramId, value);
    }
  }

  // --- Internal helpers ---

  _getParamValue(paramId) {
    const index = this._coreModel._parameterIds.indexOf(paramId);
    if (index < 0) return 0;
    return this._coreModel.getParameterValueByIndex(index);
  }

  _setParamValue(paramId, value) {
    const index = this._coreModel._parameterIds.indexOf(paramId);
    if (index < 0) return;
    this._coreModel.setParameterValueByIndex(index, value);
  }

  _cancelAnimation(paramId) {
    const existing = this._animations.get(paramId);
    if (existing) {
      if (existing.resolve) existing.resolve();
      this._animations.delete(paramId);
    }
  }

  // --- Parameter probe (debug) ---

  _probeParams() {
    if (!window.__ANIYA_DEBUG) return;
    const ids = this._coreModel._parameterIds;
    const count = ids.length;
    console.group(`[ParamAnimator] Parameter probe: ${count} params`);

    const targetParams = [
      'ParamAngleX', 'ParamAngleY', 'ParamAngleZ',
      'ParamEyeBallX', 'ParamEyeBallY',
      'ParamEyeLOpen', 'ParamEyeROpen',
      'ParamEyeLSmile', 'ParamEyeRSmile',
      'ParamBodyAngleX', 'ParamBodyAngleY', 'ParamBodyAngleZ',
      'ParamCheek', 'ParamBreath',
      'ParamMouthOpenY',
      'ParamBrowLY', 'ParamBrowRY',
    ];

    for (const pid of targetParams) {
      const idx = ids.indexOf(pid);
      if (idx >= 0) {
        const val = this._coreModel.getParameterValueByIndex(idx);
        const min = this._coreModel.getParameterMinimumValue(idx);
        const max = this._coreModel.getParameterMaximumValue(idx);
        const def = this._coreModel.getParameterDefaultValue(idx);
        console.log(`  ${pid}: current=${val.toFixed(2)}, range=[${min}, ${max}], default=${def}`);
      } else {
        console.warn(`  ${pid}: NOT FOUND`);
      }
    }

    console.groupEnd();
  }

  // --- Cleanup ---

  destroy() {
    this.stopAll();
    if (this._model && this._model.internalModel) {
      this._model.internalModel.motionManager.off('afterUpdate', this._tickerFn);
    }
    this._model = null;
    this._coreModel = null;
  }
}
