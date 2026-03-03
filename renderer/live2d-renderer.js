// Live2D renderer — Anya model with full expression + motion API
// Uses PixiJS + pixi-live2d-display for smooth mesh animation with physics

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

  async init(container) {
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

    try {
      const model = await PIXI.live2d.Live2DModel.from(
        'assets/live2d/ANIYA-walk/ANIYA-walk/ANIYA.model3.json'
      );

      this.model = model;
      this._fitModel(container);
      this.app.stage.addChild(model);

      // Hide the built-in zzz part so it never renders
      const coreModel = model.internalModel.coreModel;
      const zzzPartIndex = coreModel._partIds.indexOf('zzz');
      if (zzzPartIndex >= 0) {
        coreModel.setPartOpacityByIndex(zzzPartIndex, 0);
        // Override on every tick to prevent expressions from re-enabling it
        model.internalModel.motionManager.on('afterUpdate', () => {
          coreModel.setPartOpacityByIndex(zzzPartIndex, 0);
        });
        console.log('[Live2D] zzz part hidden permanently');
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

      this.ready = true;
      this._onReadyCallbacks.forEach(cb => cb());
      this._onReadyCallbacks = [];

      console.log(`[Live2D] Anya loaded — ${this._expressionMap.size} expressions, physics active.`);
    } catch (err) {
      console.error('[Live2D] Failed to load model:', err);
      // Show static fallback image so the window isn't empty
      const fallback = document.createElement('img');
      fallback.src = 'assets/sprites/base.png';
      fallback.style.cssText = 'position:absolute;bottom:0;left:50%;transform:translateX(-50%);max-width:85%;max-height:85%;object-fit:contain;';
      container.appendChild(fallback);
      // Still mark as ready so the app continues running
      this.ready = true;
      this._onReadyCallbacks.forEach(cb => cb());
      this._onReadyCallbacks = [];
    }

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
  // durationMs: estimated duration so we can track when it ends
  playMotion(group, index = 0, durationMs = 0) {
    if (!this.model) return;
    this.model.motion(group, index);
    this._motionPlaying = true;
    console.log(`[Live2D] Motion: ${group}[${index}]`);

    // Auto-clear motion flag after estimated duration
    clearTimeout(this._motionEndTimer);
    if (durationMs > 0) {
      this._motionEndTimer = setTimeout(() => {
        this._motionPlaying = false;
        console.log(`[Live2D] Motion ${group} ended (timer)`);
      }, durationMs);
    } else {
      // Default: clear after 15 seconds max
      this._motionEndTimer = setTimeout(() => {
        this._motionPlaying = false;
      }, 15000);
    }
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

  // Whether Anya is in a costumed state (peanut, costume)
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

  onReady(callback) {
    if (this.ready) {
      callback();
    } else {
      this._onReadyCallbacks.push(callback);
    }
  }
}
