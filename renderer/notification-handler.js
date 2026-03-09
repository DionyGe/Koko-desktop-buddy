// Notification handler — maps notification types to expressions/particles/TTS
// Handles discrete events from HTTP API and Claude monitor

class NotificationHandler {
  constructor(renderer, bubble, particles, tts, mood, scene) {
    this._renderer = renderer;
    this._bubble = bubble;
    this._particles = particles;
    this._tts = tts;
    this._mood = mood;
    this._scene = scene;

    this._overworkNotified = {};
    this._lateNightNotified = false;
  }

  handle(data) {
    const type = data.type || '';
    const mapping = NotificationHandler.NOTIFY_MAP[type] || NotificationHandler.FALLBACK;

    // Deduplicate overwork (only fire once per session per level)
    if (type === 'overwork') {
      if (this._overworkNotified[data.level]) return;
      this._overworkNotified[data.level] = true;
    }

    // Deduplicate late_night (only fire once per session)
    if (type === 'late_night') {
      if (this._lateNightNotified) return;
      this._lateNightNotified = true;
    }

    // Wake from sleep
    if (this._renderer.isAsleep) {
      this._renderer.wake();
    }

    // Exit costume state so new expression can apply
    if (this._renderer.isCostumed) {
      this._renderer.exitCostume();
    }

    // Apply expression
    let appliedExpr;
    if (Array.isArray(mapping.expr)) {
      const pick = mapping.expr[Math.floor(Math.random() * mapping.expr.length)];
      this._renderer.setExpression(pick);
      appliedExpr = pick;
    } else {
      this._renderer.setExpression(mapping.expr);
      appliedExpr = mapping.expr;
    }

    // Play motion if specified
    if (mapping.motion) {
      const motionDuration = mapping.idleDelay || 5000;
      this._renderer.playMotion(mapping.motion, 0, motionDuration);
    }

    // Special: bigcry triggers Scene3
    if (appliedExpr === 'bigcry') {
      this._renderer.playMotion('Scene3', 0, 5000);
    }

    // Show bubble synced with TTS
    if (mapping.bubble && data.text) {
      this._tts.setPriority(true);
      this._tts.speak(data.text).then(dur => {
        this._bubble.show(data.text, Math.max(5000, dur * 1000), null, mapping.bubbleStyle || null);
        setTimeout(() => { this._tts.setPriority(false); }, Math.max(500, dur * 1000));
      }).catch(() => { this._tts.setPriority(false); });
    }

    // Mood adjustments based on event type
    if (type === 'claude_complete') {
      this._mood.adjust(+0.5);
    } else if (type === 'claude_waiting') {
      this._mood.adjust(+0.2);
    } else if (type === 'claude_error') {
      this._mood.adjust(-0.3);
    } else if (type === 'complete') {
      this._mood.adjust(+1);
    } else if (['error', 'failure', 'warning'].includes(type)) {
      this._mood.adjust(-1);
    } else if (['overwork', 'late_night'].includes(type)) {
      this._mood.adjust(-0.5);
    }

    // Particle effects for notifications
    if (type === 'complete') {
      this._particles.emit('stars');
    } else if (type === 'claude_complete') {
      this._particles.emit('confetti');
      this._particles.emit('stars');
    } else if (['error', 'warning', 'permission'].includes(type)) {
      this._particles.emit('angry');
    } else if (type === 'failure') {
      this._particles.emit('tears');
    }

    // Return to scene-based expression after notification
    if (mapping.expr !== 'default') {
      const delay = mapping.idleDelay || this._mood.getReturnDelay(appliedExpr);
      this._scene.scheduleReturn(delay);
    }
  }
}

NotificationHandler.NOTIFY_MAP = {
  complete:             { expr: 'star', bubble: true },
  question:             { expr: 'surprise', bubble: true },
  error:                { expr: ['shock', 'surprise'], bubble: true },
  permission:           { expr: 'surprise', bubble: true },
  warning:              { expr: 'angry', bubble: true },
  failure:              { expr: ['cry', 'bigcry'], bubble: true },
  speechless:           { expr: 'speechless', bubble: true },
  costume:              { expr: 'costume', bubble: true, motion: 'Scene1', idleDelay: 5000 },
  overwork:             { expr: 'cry', bubble: true },
  late_night:           { expr: 'speechless', bubble: true },
  context_entertainment: { expr: 'waku', bubble: true, bubbleStyle: 'context' },
  context_struggling:   { expr: 'surprise', bubble: true, bubbleStyle: 'context' },
  context_self_aware:   { expr: 'surprise', bubble: true, bubbleStyle: 'context' },
  context_music:        { expr: 'grin', bubble: true, bubbleStyle: 'context' },
  reminder:             { expr: 'grin', bubble: true },
  idle:                 { expr: 'gesture', bubble: true },
  claude_complete:      { expr: 'waku', bubble: true },
  claude_waiting:       { expr: 'surprise', bubble: true },
  claude_error:         { expr: 'cry', bubble: true },
};

NotificationHandler.FALLBACK = { expr: 'grin', bubble: true };
