// Mood system — influences expression selection
// Includes mood value, decay, modifiers, tier detection, and recovery timing

class MoodSystem {
  constructor() {
    this._mood = 0;
    this._min = -3;
    this._max = 3;
    this._onTierChanged = null;
    this._claudeStatus = 'idle';
    this._soulEngine = null;

    // Mood decays toward 0 every 60s
    this._decayInterval = setInterval(() => {
      const oldTier = this.tier;
      if (this._mood > 0) this._mood -= 0.5;
      else if (this._mood < 0) this._mood += 0.5;
      if (Math.abs(this._mood) < 0.5) this._mood = 0;
      if (this.tier !== oldTier && this._onTierChanged) this._onTierChanged(oldTier, this.tier);
    }, 60000);
  }

  set onTierChanged(fn) {
    this._onTierChanged = fn;
  }

  get value() {
    return this._mood;
  }

  // Mood tier for click reactions (combines mood + time-of-day)
  get tier() {
    const hour = new Date().getHours();
    if (hour >= 23 || hour < 5) return 'sleepy';
    if (this._mood >= 2) return 'happy';
    if (this._mood <= -1) return 'grumpy';
    return 'neutral';
  }

  // Soul engine integration
  setSoulEngine(soul) { this._soulEngine = soul; }

  adjust(delta) {
    const oldTier = this.tier;
    this._mood = Math.max(this._min, Math.min(this._max, this._mood + delta));
    console.log(`[Mood] ${delta > 0 ? '+' : ''}${delta} → ${this._mood}`);
    if (this.tier !== oldTier && this._onTierChanged) this._onTierChanged(oldTier, this.tier);
    // Feed mood changes to soul engine's emotion dimension
    if (this._soulEngine) this._soulEngine.onMoodAdjusted(delta);
  }

  serialize() {
    return { value: this._mood, timestamp: Date.now() };
  }

  restore(data) {
    this._mood = Math.max(this._min, Math.min(this._max, data.value * 0.5));
  }

  // Weighted random selection from {expression: weight} pool + mood + time modifiers
  // When soul engine is active, delegates to soul engine first
  pickFromPool(basePool) {
    if (this._soulEngine) {
      const soulPick = this._soulEngine.pickExpression(basePool);
      if (soulPick) return soulPick;
    }
    const weights = { ...basePool };

    const moodMod = this._getMoodModifier();
    if (moodMod) {
      for (const [expr, bonus] of Object.entries(moodMod)) {
        weights[expr] = (weights[expr] || 0) + bonus;
      }
    }

    // Claude work state modifier — overlay when Claude is active
    const claudeMod = MoodSystem.CLAUDE_WEIGHTS[this._claudeStatus];
    if (claudeMod) {
      for (const [expr, bonus] of Object.entries(claudeMod)) {
        weights[expr] = Math.max(0, (weights[expr] || 0) + bonus);
      }
    }

    // Time-of-day modifier — Aniya's energy follows the clock
    const timeMod = this._getTimeModifier();
    if (timeMod) {
      for (const [expr, bonus] of Object.entries(timeMod)) {
        weights[expr] = Math.max(0, (weights[expr] || 0) + bonus);
      }
    }

    const entries = Object.entries(weights).filter(([, w]) => w > 0);
    const totalWeight = entries.reduce((sum, [, w]) => sum + w, 0);
    if (totalWeight <= 0) return 'grin';

    let roll = Math.random() * totalWeight;
    for (const [expr, weight] of entries) {
      roll -= weight;
      if (roll <= 0) return expr;
    }
    return entries[0][0];
  }

  // Recovery timing — 恢復力強: fast bounce-back from negative emotions
  getReturnDelay(expression) {
    if (MoodSystem.NEGATIVE_EXPRESSIONS.has(expression)) return 2500;
    if (MoodSystem.POSITIVE_EXPRESSIONS.has(expression)) return 6000;
    return 4500;
  }

  setClaudeStatus(status) {
    this._claudeStatus = status;
  }

  destroy() {
    clearInterval(this._decayInterval);
  }

  _getMoodModifier() {
    if (this._mood >= 2) return MoodSystem.MOOD_MODIFIERS.high;
    if (this._mood >= 1) return MoodSystem.MOOD_MODIFIERS.positive;
    if (this._mood <= -2) return MoodSystem.MOOD_MODIFIERS.low;
    if (this._mood <= -1) return MoodSystem.MOOD_MODIFIERS.negative;
    return null;
  }

  _getTimeModifier() {
    const h = new Date().getHours();
    if (h >= 23 || h < 5) return MoodSystem.TIME_MODIFIERS.lateNight;
    if (h < 8)            return MoodSystem.TIME_MODIFIERS.earlyMorning;
    if (h < 12)           return MoodSystem.TIME_MODIFIERS.morning;
    if (h >= 20)          return MoodSystem.TIME_MODIFIERS.night;
    if (h >= 18)          return MoodSystem.TIME_MODIFIERS.evening;
    return null; // afternoon — no modifier
  }
}

MoodSystem.MOOD_MODIFIERS = {
  high:     { waku: 2, star: 1, grin: 1 },
  positive: { waku: 1, grin: 1 },
  negative: { smalleye: 1, speechless: 1 },
  low:      { speechless: 2, cry: 1, smalleye: 1 },
};

MoodSystem.TIME_MODIFIERS = {
  lateNight:    { smalleye: 3, speechless: 1, waku: -2, surprise: -1 },  // 很困
  earlyMorning: { smalleye: 1, grin: 1, waku: -1 },                     // 还没完全醒
  morning:      { waku: 1, grin: 1 },                                    // 精力充沛
  evening:      { grin: 1, smalleye: 1 },                                // 开始放松
  night:        { smalleye: 2, grin: 1, waku: -1, surprise: -1 },       // 渐渐犯困
};

MoodSystem.CLAUDE_WEIGHTS = {
  thinking: { surprise: 3, waku: 1 },
  coding:   { default: 2, smalleye: 2, sleepy: -2 },
  running:  { waku: 2, surprise: 1 },
  error:    { cry: 3, speechless: 1, waku: -2 },
  // idle + complete: no weight overlay
};

MoodSystem.NEGATIVE_EXPRESSIONS = new Set(['angry', 'cry', 'bigcry', 'shock', 'speechless']);
MoodSystem.POSITIVE_EXPRESSIONS = new Set(['star', 'waku', 'peanut']);
