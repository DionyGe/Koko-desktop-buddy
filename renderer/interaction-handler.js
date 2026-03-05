// Interaction handler — click, double-click, rapid click, drag, long-press reactions
// Contains all reaction pools (sajiao system)

class InteractionHandler {
  constructor(renderer, particles, tts, mood, scene, bubble, paramAnimator) {
    this._renderer = renderer;
    this._particles = particles;
    this._tts = tts;
    this._mood = mood;
    this._scene = scene;
    this._bubble = bubble;
    this._paramAnimator = paramAnimator || null;
    this._discovery = null;

    // Click state
    this._clickCount = 0;
    this._clickTimer = null;
    this._clickReturnTimer = null;
    this._rapidClickTimes = [];
    this._lastClickIdx = -1;
    this._lastDoubleClickIdx = -1;
    this._lastRapidClickIdx = -1;

    // Long-press head pat state
    this._longPressTimer = null;
    this._longPressActive = false;
    this._longPressOngoingTimer = null;
    this._longPressResetSleep = null;
  }

  // Inject discovery system (called from app.js after DiscoverySystem is loaded)
  setDiscovery(discovery) {
    this._discovery = discovery;
  }

  // Inject ParamAnimator (called from app.js after model loads)
  setParamAnimator(pa) {
    this._paramAnimator = pa;
  }

  handleClick(resetSleepTimer) {
    this.cancelLongPressTimer();
    const now = Date.now();

    // Wake from sleep
    if (this._renderer.isAsleep) {
      this._renderer.wake();
      this._renderer.setExpression('surprise');
      this._particles.stopAmbient('zzz');
      this._renderer.squish('soft');
      this._tts.speakWithCooldown('哈啊...阿尼亚醒了...');
      clearTimeout(this._clickReturnTimer);
      this._clickReturnTimer = setTimeout(() => {
        this._scene.startSceneCycle(this._scene.currentScene);
      }, 4000);
      resetSleepTimer();
      return;
    }

    // Costumed state — show action bubble to let user choose to remove
    if (this._renderer.isCostumed || this._renderer.isMotionPlaying) {
      // Let motion finish playing before offering removal
      if (this._renderer.isMotionPlaying) {
        resetSleepTimer();
        return;
      }

      if (!this._bubble.hasAction) {
        // Show removal prompt with action button
        this._renderer.squish('soft');
        const isPeanut = this._renderer.currentExpression === 'peanut';
        const p = window._charProfile || {};
        const text = isPeanut ? (p.costumeWearingText || '这个造型好可爱呀～') : '这套衣服好可爱！';
        const btnLabel = isPeanut ? (p.costumeRemoveButton || '换回来吧') : '换回来吧';

        if (window.aniya) window.aniya.setMousePassthrough(false);

        this._bubble.showWithAction(text, btnLabel, () => {
          // Reluctant removal reaction
          this._renderer.exitCostume();
          this._renderer.setExpression('grin');
          this._renderer.squish('medium');
          this._tts.speakWithCooldown('诶——人家还想多穿一会儿嘛...');
          this._mood.adjust(+0.5);

          clearTimeout(this._clickReturnTimer);
          this._clickReturnTimer = setTimeout(() => {
            this._scene.startSceneCycle(this._scene.currentScene);
          }, 5000);
        }, 6000);
      } else {
        // Action bubble already showing — dismiss it, stay costumed
        this._bubble.hide();
      }

      resetSleepTimer();
      return;
    }

    // Track rapid clicks (within 1s window)
    this._rapidClickTimes.push(now);
    this._rapidClickTimes = this._rapidClickTimes.filter(t => now - t < 1000);

    // Rapid click → annoyed reaction (or first-time surprise)
    if (this._rapidClickTimes.length >= 3) {
      clearTimeout(this._clickTimer);
      this._clickCount = 0;
      this._rapidClickTimes = [];

      if (this._discovery && this._discovery.isFirstTime('rapidClick')) {
        this._discovery.markDiscovered('rapidClick');
        this._applyDiscoveryReaction('rapidClick');
        resetSleepTimer();
        return;
      }

      const { idx, reaction } = this._pickReaction(InteractionHandler.RAPID_CLICK, this._lastRapidClickIdx);
      this._lastRapidClickIdx = idx;
      this._applyReaction(reaction, -1);
      if (window.aniya) window.aniya.reportInteractionXp('rapidClick');
      resetSleepTimer();
      return;
    }

    this._clickCount++;
    if (this._clickCount === 1) {
      this._clickTimer = setTimeout(() => {
        // Single click → mood-aware sajiao
        const tier = this._mood.tier;
        const pool = InteractionHandler.CLICK[tier];
        const { idx, reaction } = this._pickReaction(pool, this._lastClickIdx);
        this._lastClickIdx = idx;
        this._applyReaction(reaction, +0.5);
        if (window.aniya) window.aniya.reportInteractionXp('click');
        this._clickCount = 0;
      }, 300);
    } else if (this._clickCount >= 2) {
      // Double click → excited/shy reaction (or first-time discovery)
      clearTimeout(this._clickTimer);
      this._rapidClickTimes = []; // reset rapid-click window to prevent post-double-click rapid trigger

      if (this._discovery && this._discovery.isFirstTime('doubleClick')) {
        this._discovery.markDiscovered('doubleClick');
        this._applyDiscoveryReaction('doubleClick');
        this._clickCount = 0;
        resetSleepTimer();
        return;
      }

      const { idx, reaction } = this._pickReaction(InteractionHandler.DOUBLE_CLICK, this._lastDoubleClickIdx);
      this._lastDoubleClickIdx = idx;
      this._applyReaction(reaction, +1.5);
      if (window.aniya) window.aniya.reportInteractionXp('doubleClick');
      this._clickCount = 0;
    }

    resetSleepTimer();
  }

  handleDragStart(resetSleepTimer) {
    if (this._discovery && this._discovery.isFirstTime('drag')) {
      this._discovery.markDiscovered('drag');
      this._applyDiscoveryReaction('drag');
      resetSleepTimer();
      return;
    }

    const r = InteractionHandler.DRAG_START[Math.floor(Math.random() * InteractionHandler.DRAG_START.length)];
    this._renderer.setExpression(r.expr);
    this._renderer.squish('hard');
    if (r.text) this._tts.speakWithCooldown(r.text);
    resetSleepTimer();
  }

  handleDragEnd(distance, resetSleepTimer) {
    clearTimeout(this._clickReturnTimer);

    const pool = distance > 300 ? InteractionHandler.DRAG_DROP_ROUGH : InteractionHandler.DRAG_DROP_GENTLE;
    const r = pool[Math.floor(Math.random() * pool.length)];

    this._renderer.setExpression(r.expr);
    this._renderer.squish(distance > 300 ? 'hard' : 'medium');
    if (r.text) this._tts.speakWithCooldown(r.text);

    if (distance > 300) {
      this._mood.adjust(-0.5);
      this._particles.emit('angry');
    } else {
      this._mood.adjust(+0.5);
    }

    this._clickReturnTimer = setTimeout(() => {
      this._scene.startSceneCycle(this._scene.currentScene);
    }, 4000);
    resetSleepTimer();
  }

  // Handle right-click first-time discovery (called from app.js contextmenu handler)
  handleRightClickDiscovery() {
    if (!this._discovery || !this._discovery.isFirstTime('rightClick')) return false;
    this._discovery.markDiscovered('rightClick');
    this._applyDiscoveryReaction('rightClick');
    return true;
  }

  // --- Long-press head pat ---

  /**
   * Start the 800ms long-press detection timer.
   * Called from app.js on mousedown over the character.
   */
  startLongPressTimer(resetSleepTimer) {
    this.cancelLongPressTimer();
    this._longPressResetSleep = resetSleepTimer;

    // Don't start long-press when asleep, costumed, or motion playing
    if (this._renderer.isAsleep || this._renderer.isCostumed || this._renderer.isMotionPlaying) {
      return;
    }

    this._longPressTimer = setTimeout(() => {
      this._longPressTimer = null;
      this._enterLongPress();
    }, 800);
  }

  /**
   * Cancel the long-press timer and exit long-press mode if active.
   * Called from app.js on mouseup, or when drag starts.
   */
  cancelLongPressTimer() {
    if (this._longPressTimer) {
      clearTimeout(this._longPressTimer);
      this._longPressTimer = null;
    }
    if (this._longPressActive) {
      this._exitLongPress();
    }
  }

  /**
   * Enter long-press head pat mode — enjoying expression + param animations.
   */
  _enterLongPress() {
    this._longPressActive = true;

    // First-time discovery check
    if (this._discovery && this._discovery.isFirstTime('longPress')) {
      this._discovery.markDiscovered('longPress');
      // Still enter long-press mode but with discovery reaction on release
    }

    // Expression: half-closed eyes, enjoying
    this._renderer.setExpression('smalleye');
    this._renderer.squish('soft');

    // Param animations: head tilt down, blush, smile eyes
    if (this._paramAnimator) {
      this._paramAnimator.animate('ParamAngleY', { to: 3, duration: 1000, easing: 'easeInOut' });
      this._paramAnimator.animate('ParamCheek', { to: 0.3, duration: 800, easing: 'easeOut' });
      this._paramAnimator.animate('ParamEyeLSmile', { to: 0.5, duration: 600, easing: 'easeOut' });
      this._paramAnimator.animate('ParamEyeRSmile', { to: 0.5, duration: 600, easing: 'easeOut' });
    }

    // Start ongoing bubble timer (~every 2s)
    this._startOngoingBubbles();
  }

  /**
   * Exit long-press head pat mode — happy reaction + slow blush fade.
   */
  _exitLongPress() {
    this._longPressActive = false;
    this._stopOngoingBubbles();

    // Pick a release reaction
    const reaction = InteractionHandler.LONG_PRESS_RELEASE[
      Math.floor(Math.random() * InteractionHandler.LONG_PRESS_RELEASE.length)
    ];

    // Expression and squish
    this._renderer.setExpression(reaction.expr);
    this._renderer.squish('soft');

    // TTS + bubble
    if (reaction.text) {
      this._bubble.show(reaction.text, 3000);
      this._tts.speakWithCooldown(reaction.text);
    }

    // Particles
    if (reaction.particles) this._particles.emit(reaction.particles);

    // Mood boost + XP
    this._mood.adjust(+1.5);
    if (window.aniya) window.aniya.reportInteractionXp('longPress');

    // Param animations: reset head tilt, slow blush fade
    if (this._paramAnimator) {
      this._paramAnimator.animate('ParamAngleY', { to: 0, duration: 1000, easing: 'easeInOut' });
      this._paramAnimator.animate('ParamCheek', { to: 0, duration: 5000, easing: 'easeOut' });
      this._paramAnimator.animate('ParamEyeLSmile', { to: 0, duration: 1500, easing: 'easeInOut' });
      this._paramAnimator.animate('ParamEyeRSmile', { to: 0, duration: 1500, easing: 'easeInOut' });
    }

    // Return to scene cycle
    clearTimeout(this._clickReturnTimer);
    this._clickReturnTimer = setTimeout(() => {
      this._scene.startSceneCycle(this._scene.currentScene);
    }, 4000);

    if (this._longPressResetSleep) {
      this._longPressResetSleep();
      this._longPressResetSleep = null;
    }
  }

  /**
   * Start periodic ongoing bubbles during long-press hold.
   */
  _startOngoingBubbles() {
    this._stopOngoingBubbles();
    this._longPressOngoingTimer = setInterval(() => {
      if (!this._longPressActive) return;
      for (const entry of InteractionHandler.LONG_PRESS_ONGOING) {
        if (Math.random() < entry.probability) {
          this._bubble.show(entry.bubble, 2000);
          break;
        }
      }
    }, 2000);
  }

  /**
   * Stop the ongoing bubble timer.
   */
  _stopOngoingBubbles() {
    if (this._longPressOngoingTimer) {
      clearInterval(this._longPressOngoingTimer);
      this._longPressOngoingTimer = null;
    }
  }

  // Play a first-time discovery reaction with amplified two-phase sequence
  _applyDiscoveryReaction(type) {
    const def = DiscoverySystem.REACTIONS[type];
    if (!def) return;

    // Phase 1: initial surprise
    this._renderer.setExpression(def.expr);
    this._renderer.squish('hard');
    if (def.text) {
      this._bubble.show(def.text, 3000);
      this._tts.speakWithCooldown(def.text);
    }
    if (def.particles) this._particles.emit(def.particles);
    this._mood.adjust(def.moodDelta || +1.0);

    // Phase 2: follow-up reaction
    if (def.followUp) {
      clearTimeout(this._clickReturnTimer);
      setTimeout(() => {
        if (def.followUp.expr) this._renderer.setExpression(def.followUp.expr);
        if (def.followUp.text) {
          this._bubble.show(def.followUp.text, 3000);
          this._tts.speakWithCooldown(def.followUp.text);
        }
        if (def.followUp.particles) this._particles.emit(def.followUp.particles);
        this._renderer.squish('medium');

        // Return to scene cycle after follow-up
        this._clickReturnTimer = setTimeout(() => {
          this._scene.startSceneCycle(this._scene.currentScene);
        }, 4000);
      }, def.followUp.delay || 1500);
    } else {
      clearTimeout(this._clickReturnTimer);
      this._clickReturnTimer = setTimeout(() => {
        this._scene.startSceneCycle(this._scene.currentScene);
      }, 4000);
    }
  }

  _applyReaction(reaction, moodDelta) {
    this._renderer.setExpression(reaction.expr);
    this._renderer.squish('medium');
    if (reaction.particles) this._particles.emit(reaction.particles);
    if (reaction.motion) this._renderer.playMotion(reaction.motion, 0, reaction.idleDelay || 5000);
    if (reaction.text) this._bubble.show(reaction.text, 3000);
    if (reaction.text) this._tts.speakWithCooldown(reaction.text);
    this._mood.adjust(moodDelta);

    clearTimeout(this._clickReturnTimer);
    const returnDelay = reaction.motion
      ? (reaction.idleDelay || 5000) + 1000
      : this._mood.getReturnDelay(reaction.expr);
    this._clickReturnTimer = setTimeout(() => {
      this._scene.startSceneCycle(this._scene.currentScene);
    }, returnDelay);
  }

  _pickReaction(pool, lastIdx) {
    if (pool.length <= 1) return { idx: 0, reaction: pool[0] };
    let idx;
    do {
      idx = Math.floor(Math.random() * pool.length);
    } while (idx === lastIdx);
    return { idx, reaction: pool[idx] };
  }
}

// Single click reactions (mood-aware pools)
InteractionHandler.CLICK = {
  neutral: [
    { expr: 'surprise', text: '哇，突然摸人家干嘛' },
    { expr: 'surprise', text: '嗯？怎么了？' },
    { expr: 'gesture', text: '在叫阿尼亚吗～' },
    { expr: 'smalleye', text: '嘿嘿' },
    { expr: 'grin', text: '干嘛啦～' },
    { expr: 'waku', text: '嗯嗯！阿尼亚在！' },
    { expr: 'surprise', text: '啊，被摸到了' },
    { expr: 'grin', text: '嘻嘻，怎么啦' },
  ],
  happy: [
    { expr: 'waku', text: '好激动！再摸摸～', particles: 'stars' },
    { expr: 'star', text: '最喜欢你了！', particles: 'hearts' },
    { expr: 'grin', text: '嘻嘻，好舒服' },
    { expr: 'gesture', text: '还要还要～' },
    { expr: 'smalleye', text: '唔，不要停' },
    { expr: 'waku', text: '阿尼亚今天心情超好！', particles: 'stars' },
    { expr: 'star', text: '有你在真好～', particles: 'hearts' },
  ],
  grumpy: [
    { expr: 'speechless', text: '现在不想理你' },
    { expr: 'angry', text: '哼，不要碰我', particles: 'angry' },
    { expr: 'cry', text: '人家心情不好嘛' },
    { expr: 'gesture', text: '做什么啦' },
    { expr: 'smalleye', text: '嗯' },
  ],
  sleepy: [
    { expr: 'smalleye', text: '哈啊，困了，别闹了' },
    { expr: 'speechless', text: '都这么晚了，你也该睡了' },
    { expr: 'grin', text: '哈啊，你还不睡？' },
  ],
};

InteractionHandler.DOUBLE_CLICK = [
  { expr: 'star', text: '好激动！超开心！', particles: 'hearts' },
  { expr: 'waku', text: '哇，你好热情呀！', particles: 'stars' },
  { expr: 'grin', text: '嘿嘿，人家会害羞的', particles: 'hearts' },
  { expr: 'surprise', text: '啊，阿尼亚心跳加速了', particles: 'hearts' },
  { expr: 'star', text: '最喜欢这样了！', particles: 'confetti' },
  { expr: 'costume', text: '当当！看阿尼亚变身！', particles: 'stars', motion: 'Scene1', idleDelay: 5000 },
  { expr: 'waku', text: '你是不是喜欢阿尼亚！', particles: 'hearts' },
  { expr: 'grin', text: '被摸了两下，嘻嘻', particles: 'hearts' },
];

InteractionHandler.RAPID_CLICK = [
  { expr: 'angry', text: '够了够了！别戳了！', particles: 'angry' },
  { expr: 'cry', text: '呜呜，你欺负阿尼亚', particles: 'tears' },
  { expr: 'shock', text: '哇，你手速好快', particles: 'angry' },
  { expr: 'speechless', text: '你是不是太无聊了' },
  { expr: 'bigcry', text: '不要一直戳阿尼亚啦！', particles: 'tears', motion: 'Scene3' },
];

InteractionHandler.DRAG_START = [
  { expr: 'surprise', text: '啊，你要带阿尼亚去哪？' },
  { expr: 'shock', text: '哇哇哇！抓稳了！' },
  { expr: 'waku', text: '出发！' },
  { expr: 'surprise', text: '等等等等！' },
];

InteractionHandler.DRAG_DROP_GENTLE = [
  { expr: 'grin', text: '这里不错嘛～' },
  { expr: 'surprise', text: '呼，到了吗？' },
  { expr: 'smalleye', text: '嗯，这里也行' },
  { expr: 'gesture', text: '到站啦？' },
];

InteractionHandler.DRAG_DROP_ROUGH = [
  { expr: 'angry', text: '头好晕！你能不能温柔点！' },
  { expr: 'speechless', text: '你是不是把阿尼亚当球扔' },
  { expr: 'shock', text: '呜，眼冒金星了' },
  { expr: 'cry', text: '好晕，你太粗暴了啦' },
];

// Long-press head pat — ongoing bubbles (shown periodically while held)
InteractionHandler.LONG_PRESS_ONGOING = [
  { bubble: '嗯...', probability: 0.3 },
  { bubble: '还要...', probability: 0.2 },
  { bubble: '好舒服呀...', probability: 0.2 },
  { bubble: '...zzz', probability: 0.1 },
];

// Long-press head pat — release reactions (when user lifts mouse)
InteractionHandler.LONG_PRESS_RELEASE = [
  { expr: 'grin', text: '嘿嘿，还想要更多嘛', particles: null },
  { expr: 'waku', text: '谢谢你呀！', particles: 'hearts' },
  { expr: 'smalleye', text: '嗯，好舒服呢', particles: null },
  { expr: 'grin', text: '下次还要摸阿尼亚哦', particles: 'hearts' },
];
