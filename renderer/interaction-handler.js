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

    // Click state
    this._clickCount = 0;
    this._clickTimer = null;
    this._clickReturnTimer = null;
    this._rapidClickTimes = [];
    this._lastClickIdx = -1;
    this._lastDoubleClickIdx = -1;
    this._lastRapidClickIdx = -1;

    // Peanut interaction cooldown
    this._peanutCooldown = false;

    // Long-press head pat state
    this._longPressTimer = null;
    this._longPressActive = false;
    this._longPressOngoingTimer = null;
    this._longPressResetSleep = null;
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
      this._renderer.squish('soft');
      this._tts.speakWithCooldown(i18n.t('interaction.wake'));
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
        const text = isPeanut ? (p.costumeWearingText || i18n.t('interaction.costume.wearingText')) : i18n.t('interaction.costume.wearingTextDefault');
        const btnLabel = isPeanut ? (p.costumeRemoveButton || i18n.t('interaction.costume.removeButton')) : i18n.t('interaction.costume.removeButton');

        if (window.aniya) window.aniya.setMousePassthrough(false);

        this._bubble.showWithAction(text, btnLabel, () => {
          // Reluctant removal reaction
          this._renderer.exitCostume();
          this._renderer.setExpression('grin');
          this._renderer.squish('medium');
          this._tts.speakWithCooldown(i18n.t('interaction.costume.removeReaction'));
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

      const { idx, reaction } = this._pickReaction(InteractionHandler.RAPID_CLICK, this._lastRapidClickIdx);
      this._lastRapidClickIdx = idx;
      this._applyReaction(reaction, -1);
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
        this._clickCount = 0;
      }, 300);
    } else if (this._clickCount >= 2) {
      // Double click → excited/shy reaction
      clearTimeout(this._clickTimer);
      this._rapidClickTimes = []; // reset rapid-click window to prevent post-double-click rapid trigger

      // 20% chance: peanut interaction when idle + positive mood + not on cooldown
      const curScene = this._scene.currentScene;
      if (curScene === 'idle' && this._mood.value > 0 && !this._peanutCooldown && Math.random() < 0.2) {
        this._clickCount = 0;
        this._peanutInteraction(resetSleepTimer);
        return;
      }

      const { idx, reaction } = this._pickReaction(InteractionHandler.DOUBLE_CLICK, this._lastDoubleClickIdx);
      this._lastDoubleClickIdx = idx;
      this._applyReaction(reaction, +1.5);
      this._clickCount = 0;
    }

    resetSleepTimer();
  }

  handleDragStart(resetSleepTimer) {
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

  // Peanut feeding interaction — plays eating animation
  // Public: called from context menu; private: called from double-click random trigger
  feedPeanut(resetSleepTimer) {
    this._peanutInteraction(resetSleepTimer);
  }

  _peanutInteraction(resetSleepTimer) {
    this._peanutCooldown = true;
    setTimeout(() => { this._peanutCooldown = false; }, 30 * 60 * 1000); // 30min cooldown

    // Phase 1: Excited surprise
    this._renderer.setExpression('surprise');
    this._renderer.squish('hard');
    const offerText = i18n.t('interaction.peanut.offer');
    this._bubble.show(offerText, 2500);
    this._tts.speakWithCooldown(offerText);
    this._mood.adjust(+1);

    // Phase 2: Eat peanuts (after 2.5s)
    setTimeout(() => {
      this._renderer.setExpression('peanut');
      this._renderer.playMotion('Scene2', 0, 12000);
    }, 2500);

    // Phase 3: Happy reaction (after eating ~14s)
    setTimeout(() => {
      const happyText = i18n.t('interaction.peanut.happy');
      this._renderer.setExpression('star');
      this._renderer.squish('medium');
      this._bubble.show(happyText, 4000);
      this._tts.speakWithCooldown(happyText);
      this._particles.emit('stars');
      this._mood.adjust(+1);
      clearTimeout(this._clickReturnTimer);
      this._clickReturnTimer = setTimeout(() => {
        this._scene.startSceneCycle(this._scene.currentScene);
      }, 5000);
    }, 14500);

    resetSleepTimer();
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
    { expr: 'surprise' },
    { expr: 'surprise' },
    { expr: 'gesture' },
    { expr: 'smalleye' },
    { expr: 'grin' },
    { expr: 'waku' },
    { expr: 'surprise' },
    { expr: 'grin' },
  ],
  happy: [
    { expr: 'waku', particles: 'stars' },
    { expr: 'star', particles: 'hearts' },
    { expr: 'grin' },
    { expr: 'gesture' },
    { expr: 'smalleye' },
    { expr: 'waku', particles: 'stars' },
    { expr: 'star', particles: 'hearts' },
  ],
  grumpy: [
    { expr: 'speechless' },
    { expr: 'angry', particles: 'angry' },
    { expr: 'cry' },
    { expr: 'gesture' },
    { expr: 'smalleye' },
  ],
  sleepy: [
    { expr: 'smalleye' },
    { expr: 'speechless' },
    { expr: 'grin' },
  ],
};

InteractionHandler.DOUBLE_CLICK = [
  { expr: 'star', particles: 'hearts' },
  { expr: 'waku', particles: 'stars' },
  { expr: 'grin', particles: 'hearts' },
  { expr: 'surprise', particles: 'hearts' },
  { expr: 'star', particles: 'confetti' },
  { expr: 'costume', particles: 'stars', motion: 'Scene1', idleDelay: 5000 },
  { expr: 'waku', particles: 'hearts' },
  { expr: 'grin', particles: 'hearts' },
];

InteractionHandler.RAPID_CLICK = [
  { expr: 'angry', particles: 'angry' },
  { expr: 'cry', particles: 'tears' },
  { expr: 'shock', particles: 'angry' },
  { expr: 'speechless' },
  { expr: 'bigcry', particles: 'tears', motion: 'Scene3' },
];

InteractionHandler.DRAG_START = [
  { expr: 'surprise', text: i18n.t('interaction.dragStart.0') },
  { expr: 'shock', text: i18n.t('interaction.dragStart.1') },
  { expr: 'waku', text: i18n.t('interaction.dragStart.2') },
  { expr: 'surprise', text: i18n.t('interaction.dragStart.3') },
];

InteractionHandler.DRAG_DROP_GENTLE = [
  { expr: 'grin', text: i18n.t('interaction.dragDropGentle.0') },
  { expr: 'surprise', text: i18n.t('interaction.dragDropGentle.1') },
  { expr: 'smalleye', text: i18n.t('interaction.dragDropGentle.2') },
  { expr: 'gesture', text: i18n.t('interaction.dragDropGentle.3') },
];

InteractionHandler.DRAG_DROP_ROUGH = [
  { expr: 'angry', text: i18n.t('interaction.dragDropRough.0') },
  { expr: 'speechless', text: i18n.t('interaction.dragDropRough.1') },
  { expr: 'shock', text: i18n.t('interaction.dragDropRough.2') },
  { expr: 'cry', text: i18n.t('interaction.dragDropRough.3') },
];

// Long-press head pat — ongoing bubbles (shown periodically while held)
InteractionHandler.LONG_PRESS_ONGOING = [
  { bubble: i18n.t('interaction.longPress.ongoing.0'), probability: 0.3 },
  { bubble: i18n.t('interaction.longPress.ongoing.1'), probability: 0.2 },
  { bubble: i18n.t('interaction.longPress.ongoing.2'), probability: 0.2 },
  { bubble: i18n.t('interaction.longPress.ongoing.3'), probability: 0.1 },
];

// Long-press head pat — release reactions (when user lifts mouse)
InteractionHandler.LONG_PRESS_RELEASE = [
  { expr: 'grin', text: i18n.t('interaction.longPress.release.0'), particles: null },
  { expr: 'waku', text: i18n.t('interaction.longPress.release.1'), particles: 'hearts' },
  { expr: 'smalleye', text: i18n.t('interaction.longPress.release.2'), particles: null },
  { expr: 'grin', text: i18n.t('interaction.longPress.release.3'), particles: 'hearts' },
];
