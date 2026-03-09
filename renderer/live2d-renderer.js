// Live2D renderer — character model with full expression + motion API
// Uses PixiJS + pixi-live2d-display for smooth mesh animation with physics

// eslint-disable-next-line no-unused-vars -- used as global from app.js
class Live2DRenderer {
  constructor() {
    this.app = null;
    this.model = null;
    this.ready = false;
    this._onReadyCallbacks = [];
    this._currentExpression = 'default';
    this._sleeping = false;
    this._costumed = false;           // peanut/costume state
    this._motionEndTimer = null;      // track motion duration
  }

  get isAsleep() {
    return this._sleeping;
  }

  async init(container, modelPath, hideZzzPart) {
    this.app = new PIXI.Application({
      width: container.clientWidth,
      height: container.clientHeight,
      backgroundAlpha: 0,
      antialias: true,
      resolution: window.devicePixelRatio || 1,
      autoDensity: true,
      preserveDrawingBuffer: true,
    });
    container.appendChild(this.app.view);

    this.app.view.style.position = 'absolute';
    this.app.view.style.top = '0';
    this.app.view.style.left = '0';
    this.app.view.style.width = '100%';
    this.app.view.style.height = '100%';

    const FALLBACK_MODEL = 'assets/live2d/hiyori_free_t08.model3.json';
    const primaryPath = modelPath || FALLBACK_MODEL;
    const attempts = [primaryPath];
    if (primaryPath !== FALLBACK_MODEL) attempts.push(FALLBACK_MODEL);

    let loaded = false;
    for (const attemptPath of attempts) {
      try {
        const model = await PIXI.live2d.Live2DModel.from(attemptPath);

        this.model = model;
        this._fitModel(container);
        this.app.stage.addChild(model);

        // Hide the built-in zzz part so it never renders (model-specific)
        if (hideZzzPart) {
          const coreModel = model.internalModel.coreModel;
          const zzzPartIndex = coreModel._partIds.indexOf('zzz');
          if (zzzPartIndex >= 0) {
            coreModel.setPartOpacityByIndex(zzzPartIndex, 0);
            model.internalModel.motionManager.on('afterUpdate', () => {
              coreModel.setPartOpacityByIndex(zzzPartIndex, 0);
            });
            console.log('[Live2D] zzz part hidden permanently');
          }
        }

        // Throttle to 24fps — a desktop pet doesn't need 60fps
        this.app.ticker.maxFPS = 24;

        // Build expression name → index map for O(1) lookup
        const exprMgr = model.internalModel.motionManager.expressionManager;
        this._expressionMap = new Map();
        if (exprMgr && exprMgr.definitions) {
          exprMgr.definitions.forEach((d, idx) => {
            this._expressionMap.set(d.Name, idx);
          });
        }

        loaded = true;
        if (attemptPath !== primaryPath) {
          console.warn(`[Live2D] Primary model not found, using fallback: ${attemptPath}`);
        }
        console.log(`[Live2D] Model loaded — ${this._expressionMap.size} expressions, physics active.`);
        break;
      } catch (err) {
        console.error(`[Live2D] Failed to load ${attemptPath}:`, err);
      }
    }

    if (!loaded) {
      const fallback = document.createElement('div');
      fallback.textContent = 'Live2D model failed to load';
      fallback.style.cssText = 'position:absolute;bottom:40%;left:50%;transform:translateX(-50%);color:#fff;font-size:14px;text-align:center;opacity:0.6;';
      container.appendChild(fallback);
    }

    this.ready = true;
    this._onReadyCallbacks.forEach(cb => cb());
    this._onReadyCallbacks = [];

    window.addEventListener('resize', () => {
      if (!this.app || !this.model) return;
      this.app.renderer.resize(container.clientWidth, container.clientHeight);
      this._fitModel(container);
    });
  }

  _fitModel(container) {
    const model = this.model;
    if (!model) return;

    model.scale.set(1);
    const naturalW = model.width;
    const naturalH = model.height;

    const padding = 0.85;
    const scaleX = (container.clientWidth * padding) / naturalW;
    const scaleY = (container.clientHeight * padding) / naturalH;
    const scale = Math.min(scaleX, scaleY);

    model.scale.set(scale);
    model.x = container.clientWidth / 2;
    model.y = container.clientHeight;
    model.anchor.set(0.5, 1);
  }

  // Set a specific expression by name
  setExpression(name) {
    if (!this.model) return;

    const index = this._expressionMap ? this._expressionMap.get(name) : undefined;
    if (index !== undefined) {
      this.model.expression(index);
      this._currentExpression = name;
      this._sleeping = (name === 'sleep');
      // Track costumed state
      this._costumed = (name === 'peanut' || name === 'costume');
      console.log(`[Live2D] Expression: ${name}`);
    } else {
      console.warn(`[Live2D] Expression not found: ${name}`);
    }
  }

  // Pick a random expression from an array of names and apply it
  randomExpression(names) {
    if (!names || names.length === 0) return;
    const pick = names[Math.floor(Math.random() * names.length)];
    this.setExpression(pick);
    return pick;
  }

  // Play a motion from a group (e.g., 'Scene1', 'Scene2', 'Scene3')
  // durationMs: safety timeout — motion ends via event if non-looping, or timeout for looping motions
  playMotion(group, index = 0, durationMs = 0) {
    if (!this.model) return;
    this.model.motion(group, index);
    this._motionPlaying = true;
    console.log(`[Live2D] Motion: ${group}[${index}]`);

    // Clean up previous motion finish listener
    const motionMgr = this.model.internalModel.motionManager;
    if (this._motionFinishCb) {
      motionMgr.off('motionFinish', this._motionFinishCb);
      this._motionFinishCb = null;
    }

    const onMotionEnd = () => {
      clearTimeout(this._motionEndTimer);
      if (this._motionFinishCb) {
        motionMgr.off('motionFinish', this._motionFinishCb);
        this._motionFinishCb = null;
      }
      this._motionPlaying = false;
      if (this.model) this.model.motion('Idle', 0);
      console.log(`[Live2D] Motion ${group} ended → idle`);
    };

    // Event-driven end: motionManager fires motionFinish for non-looping motions
    this._motionFinishCb = onMotionEnd;
    motionMgr.on('motionFinish', onMotionEnd);

    // Safety timeout for looping motions that never fire motionFinish
    clearTimeout(this._motionEndTimer);
    const dur = durationMs > 0 ? durationMs : 15000;
    this._motionEndTimer = setTimeout(onMotionEnd, dur);
  }

  // Stop any playing motion immediately and resume idle
  stopMotion() {
    if (!this._motionPlaying) return;
    clearTimeout(this._motionEndTimer);
    if (this._motionFinishCb && this.model) {
      this.model.internalModel.motionManager.off('motionFinish', this._motionFinishCb);
      this._motionFinishCb = null;
    }
    this._motionPlaying = false;
    if (this.model) this.model.motion('Idle', 0);
    console.log('[Live2D] Motion stopped → idle');
  }

  // Force-exit costumed state: reset expression to default
  exitCostume() {
    if (!this._costumed) return;
    this._costumed = false;
    this._motionPlaying = false;
    clearTimeout(this._motionEndTimer);
    // Reset to default to clear peanut/costume visuals
    this.setExpression('default');
    console.log('[Live2D] Exited costume state');
  }

  // Wake from sleep
  wake() {
    if (this._sleeping) {
      this._sleeping = false;
      console.log('[Live2D] Woke up from sleep');
    }
  }

  // Whether a motion is currently playing (timer-based tracking)
  get isMotionPlaying() {
    return this._motionPlaying || false;
  }

  // Whether character is in a costumed state
  get isCostumed() {
    return this._costumed || false;
  }

  // Smooth expression transition (same as setExpression, expressions have built-in fade)
  transitionExpression(name) {
    this.setExpression(name);
  }

  get currentExpression() {
    return this._currentExpression;
  }

  // Throttled hit test — readPixels is a sync GPU stall, limit to every 80ms
  isPointOverCharacter(cssX, cssY) {
    if (!this.app) return false;

    const now = performance.now();
    if (this._lastHitTime && now - this._lastHitTime < 80) {
      return this._lastHitResult || false;
    }
    this._lastHitTime = now;

    const gl = this.app.renderer.gl;
    const dpr = window.devicePixelRatio || 1;
    const glX = Math.floor(cssX * dpr);
    const glY = Math.floor(this.app.renderer.height - cssY * dpr);

    const pixel = new Uint8Array(4);
    gl.readPixels(glX, glY, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    this._lastHitResult = pixel[3] > 20;
    return this._lastHitResult;
  }

  getCanvas() {
    return this.app ? this.app.view : null;
  }

  // Squish/bounce animation — visual feedback for interactions
  // intensity: 'soft' | 'medium' | 'hard'
  squish(intensity = 'medium') {
    if (!this.model || this._squishing) return;
    const cfg = { soft: [0.96, 1.03, 10], medium: [0.91, 1.06, 14], hard: [0.85, 1.10, 18] };
    const [minY, maxX, frames] = cfg[intensity] || cfg.medium;
    const baseScale = this.model.scale.x;
    let frame = 0;
    this._squishing = true;
    // Temporarily boost FPS for smooth animation
    this.app.ticker.maxFPS = 60;
    const tick = () => {
      frame++;
      const t = frame / frames;
      const bounce = Math.sin(t * Math.PI) * Math.exp(-t * 2);
      this.model.scale.set(
        baseScale * (1 + (maxX - 1) * bounce),
        baseScale * (1 + (minY - 1) * bounce)
      );
      if (frame >= frames) {
        this.model.scale.set(baseScale);
        this.app.ticker.remove(tick);
        this.app.ticker.maxFPS = 24;
        this._squishing = false;
      }
    };
    this.app.ticker.add(tick);
  }

  // --- Parameter control API (for ParamAnimator / behavior chains) ---

  // Set a Live2D parameter value directly
  setParam(paramId, value) {
    if (!this.model) return;
    const coreModel = this.model.internalModel.coreModel;
    const index = coreModel._parameterIds.indexOf(paramId);
    if (index >= 0) {
      coreModel.setParameterValueByIndex(index, value);
    }
  }

  // Read current value of a Live2D parameter
  getParam(paramId) {
    if (!this.model) return 0;
    const coreModel = this.model.internalModel.coreModel;
    const index = coreModel._parameterIds.indexOf(paramId);
    if (index < 0) return 0;
    return coreModel.getParameterValueByIndex(index);
  }

  onReady(callback) {
    if (this.ready) {
      callback();
    } else {
      this._onReadyCallbacks.push(callback);
    }
  }
}
