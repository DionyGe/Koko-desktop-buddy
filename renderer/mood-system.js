// Mood system — influences expression selection
// Includes mood value, decay, modifiers, tier detection, and recovery timing

class MoodSystem {
  constructor() {
    this._mood = 0;
    this._min = -3;
    this._max = 3;

    // Mood decays toward 0 every 60s
    this._decayInterval = setInterval(() => {
      if (this._mood > 0) this._mood -= 0.5;
      else if (this._mood < 0) this._mood += 0.5;
      if (Math.abs(this._mood) < 0.5) this._mood = 0;
    }, 60000);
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

  adjust(delta) {
    this._mood = Math.max(this._min, Math.min(this._max, this._mood + delta));
    console.log(`[Mood] ${delta > 0 ? '+' : ''}${delta} → ${this._mood}`);
  }

  // Weighted random selection from {expression: weight} pool + mood modifier
  pickFromPool(basePool) {
    const weights = { ...basePool };

    const moodMod = this._getMoodModifier();
    if (moodMod) {
      for (const [expr, bonus] of Object.entries(moodMod)) {
        weights[expr] = (weights[expr] || 0) + bonus;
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
}

MoodSystem.MOOD_MODIFIERS = {
  high:     { waku: 2, star: 1, grin: 1 },
  positive: { waku: 1, grin: 1 },
  negative: { smalleye: 1, speechless: 1 },
  low:      { speechless: 2, cry: 1, smalleye: 1 },
};

MoodSystem.NEGATIVE_EXPRESSIONS = new Set(['angry', 'cry', 'bigcry', 'shock', 'speechless']);
MoodSystem.POSITIVE_EXPRESSIONS = new Set(['star', 'waku', 'peanut']);
