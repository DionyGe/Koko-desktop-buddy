const { EventEmitter } = require('events');
const { config } = require('./config-manager');

const DEFAULT_COOLDOWN_MS = 5 * 60 * 1000;       // 5 minutes between reactions
const DEFAULT_MAX_REACTIONS_PER_HOUR = 3;
const DEFAULT_DEEP_WORK_THRESHOLD_MS = 10 * 60 * 1000;  // 10 min continuous IDE = deep work

// Title patterns that trigger reactions
const PATTERNS = [
  {
    name: 'youtube',
    test: (ctx) => ctx.title && /youtube|bilibili|nico/i.test(ctx.title),
    probability: 0.4,
    type: 'entertainment',
  },
  {
    name: 'stackoverflow',
    test: (ctx) => ctx.title && /stack\s?overflow|error|bug|issue|debug/i.test(ctx.title),
    probability: 0.5,
    type: 'struggling',
  },
  {
    name: 'aniya-code',
    test: (ctx) => ctx.title && /aniya/i.test(ctx.title),
    probability: 0.6,
    type: 'self-aware',
  },
  {
    name: 'music',
    test: (ctx) => ctx.music && ctx.musicTrack,
    probability: 0.3,
    type: 'music',
  },
  {
    name: 'task-boundary',
    test: (ctx) => {
      const wasIDE = /cursor|code|xcode|terminal|iterm|warp/i.test(ctx.previousApp);
      const nowBrowser = /chrome|safari|arc|firefox|edge|brave/i.test(ctx.app);
      return wasIDE && nowBrowser;
    },
    probability: 0.3,
    type: 'transition',
  },
  {
    name: 'late-night',
    test: (ctx) => {
      const h = new Date().getHours();
      return (h >= 23 || h < 5) && /working/.test(ctx.scene);
    },
    probability: 1.0,  // Always trigger, but once per session
    type: 'late-night',
  },
];

class ContextBrain extends EventEmitter {
  constructor() {
    super();
    this._lastReactionTime = 0;
    this._reactionTimestamps = [];   // timestamps of reactions in current hour
    this._lateNightTriggered = false;
    this._lateNightDate = '';  // date string when flag was set, resets on new day
    this._lastTitle = '';
    this._lastApp = '';
  }

  // Called by desktop-monitor's context-update event
  update(context) {
    // Global toggle
    if (!config.get('contextBrain.enabled', true)) return;

    // Skip if title hasn't changed (avoid re-triggering on same content)
    if (context.title && context.title === this._lastTitle &&
        context.app === this._lastApp) {
      return;
    }
    this._lastTitle = context.title || '';
    this._lastApp = context.app || '';

    // Check cooldown (read from config, convert min → ms)
    const now = Date.now();
    const cooldownMs = config.get('contextBrain.cooldownMin', 5) * 60 * 1000;
    if (now - this._lastReactionTime < cooldownMs) return;

    // Check hourly cap
    this._pruneOldReactions(now);
    const maxPerHour = config.get('contextBrain.maxReactionsPerHour', 3);
    if (this._reactionTimestamps.length >= maxPerHour) return;

    // Deep work protection (read from config, convert min → ms)
    const deepWorkMs = config.get('contextBrain.deepWorkThresholdMin', 10) * 60 * 1000;
    if (context.workDurationMs > deepWorkMs &&
        /working/.test(context.scene)) {
      return;
    }

    // Try each pattern
    for (const pattern of PATTERNS) {
      if (!pattern.test(context)) continue;

      // Late-night: once per calendar day (resets across midnight)
      if (pattern.name === 'late-night') {
        const today = new Date().toDateString();
        if (this._lateNightTriggered && this._lateNightDate === today) continue;
        this._lateNightTriggered = true;
        this._lateNightDate = today;
      }

      // Roll probability
      if (Math.random() > pattern.probability) continue;

      // Trigger reaction
      this._lastReactionTime = now;
      this._reactionTimestamps.push(now);

      const reaction = {
        type: pattern.type,
        patternName: pattern.name,
        context: {
          app: context.app,
          title: context.title,
          scene: context.scene,
          musicTrack: context.musicTrack,
        },
      };

      console.log(`[ContextBrain] Triggered: ${pattern.name} (${pattern.type})`);
      this.emit('should-react', reaction);
      return; // Only one reaction per update
    }
  }

  _pruneOldReactions(now) {
    const oneHourAgo = now - 60 * 60 * 1000;
    this._reactionTimestamps = this._reactionTimestamps.filter(t => t > oneHourAgo);
  }
}

module.exports = { ContextBrain };
