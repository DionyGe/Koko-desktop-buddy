// Discovery System — tracks first-time interactions and provides amplified reactions
// Persists discovered interactions to ~/.aniya-config.json via IPC

class DiscoverySystem {
  constructor() {
    // All trackable interaction types
    this._discovered = {
      click: false,
      doubleClick: false,
      longPress: false,
      drag: false,
      rightClick: false,
      rapidClick: false,
    };
    // Hint impression counts per interaction type
    this._hintImpressions = {
      longPress: 0,
      doubleClick: 0,
      drag: 0,
      rightClick: 0,
      rapidClick: 0,
    };
    this._loaded = false;
  }

  // Load discoveries from main process config
  async load() {
    if (!window.aniya || !window.aniya.getDiscoveries) {
      console.warn('[Discovery] No IPC channel available, using defaults');
      this._loaded = true;
      return;
    }
    try {
      const data = await window.aniya.getDiscoveries();
      if (data && typeof data === 'object') {
        for (const key of Object.keys(this._discovered)) {
          if (key in data) this._discovered[key] = Boolean(data[key]);
        }
        if (data._hintImpressions && typeof data._hintImpressions === 'object') {
          for (const key of Object.keys(this._hintImpressions)) {
            if (key in data._hintImpressions) {
              this._hintImpressions[key] = Number(data._hintImpressions[key]) || 0;
            }
          }
        }
      }
      console.log('[Discovery] Loaded:', JSON.stringify(this._discovered));
    } catch (err) {
      console.error('[Discovery] Failed to load:', err);
    }
    this._loaded = true;
  }

  // Check if this interaction type has never been triggered before
  isFirstTime(interactionType) {
    if (!(interactionType in this._discovered)) return false;
    return !this._discovered[interactionType];
  }

  // Returns count of discovered interaction types
  getTotalDiscovered() {
    return Object.values(this._discovered).filter(Boolean).length;
  }

  // Returns array of interaction type strings that haven't been discovered yet
  getUndiscovered() {
    return Object.keys(this._hintImpressions).filter(type => this._discovered[type] === false);
  }

  // Returns a copy of hint impression counts
  getHintImpressions() {
    return { ...this._hintImpressions };
  }

  // Increment the hint impression count for a type and persist
  incrementHintImpression(type) {
    if (!(type in this._hintImpressions)) return;
    this._hintImpressions[type]++;
    this._save();
  }

  // Mark an interaction type as discovered and persist
  markDiscovered(interactionType) {
    if (!(interactionType in this._discovered)) return;
    if (this._discovered[interactionType]) return; // already discovered
    this._discovered[interactionType] = true;
    console.log(`[Discovery] First time: ${interactionType}`);
    this._save();
  }

  // Persist to main process
  _save() {
    if (!window.aniya || !window.aniya.saveDiscoveries) return;
    window.aniya.saveDiscoveries({
      ...this._discovered,
      _hintImpressions: { ...this._hintImpressions },
    });
  }
}

// First-time discovery reaction definitions
// Each interaction type maps to a special amplified reaction sequence
DiscoverySystem.REACTIONS = {
  longPress: {
    expr: 'surprise',
    text: '哇，你在摸阿尼亚的头吗？',
    followUp: { expr: 'star', text: '嘿嘿，阿尼亚喜欢', particles: 'hearts', delay: 1800 },
    moodDelta: +2.5,
  },
  doubleClick: {
    expr: 'surprise',
    text: '哇！你摸了两下呢？',
    followUp: { expr: 'waku', text: '还要还要！', particles: 'confetti', delay: 1500 },
    moodDelta: +2.0,
  },
  drag: {
    expr: 'shock',
    text: '哇，阿尼亚飞起来了！',
    followUp: { expr: 'surprise', particles: 'stars', delay: 1500 },
    moodDelta: +1.0,
  },
  rightClick: {
    expr: 'question',
    followUp: { expr: 'surprise', text: '啊，可以说话吗？好激动！', delay: 1200 },
    moodDelta: +1.0,
  },
  rapidClick: {
    expr: 'surprise',
    text: '哇哇，你在连打吗？',
    followUp: { expr: 'grin', delay: 1200 },
    moodDelta: +0.5,
  },
};
