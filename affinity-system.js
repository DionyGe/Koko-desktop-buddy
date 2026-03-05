// Affinity System — relationship level tracking for Aniya companion
// Tracks XP, levels, titles, milestones. Persisted via MemoryTracker.
// Emits: 'level-up', 'xp-gained', 'milestone'

const { EventEmitter } = require('events');

// Level table: xpToNext(level) = Math.round(80 * Math.pow(level, 1.5))
const LEVELS = [
  { level: 1,  title: '陌生人',     address: '那个人',          xpToNext: 80 },
  { level: 2,  title: '认识的人',   address: '你',              xpToNext: 226 },
  { level: 3,  title: '有点熟了',   address: '嘿',              xpToNext: 416 },
  { level: 4,  title: '朋友',       address: '朋友',            xpToNext: 640 },
  { level: 5,  title: '好朋友',     address: '{name}!',         xpToNext: 894 },
  { level: 6,  title: '很好的朋友', address: '{name}~',         xpToNext: 1176 },
  { level: 7,  title: '知己',       address: '{name}酱',        xpToNext: 1481 },
  { level: 8,  title: '最好的朋友', address: '最重要的{name}',  xpToNext: 1810 },
  { level: 9,  title: '灵魂伙伴',   address: '{name}♡',        xpToNext: 2160 },
  { level: 10, title: '永远的伙伴', address: '{name}!!!',       xpToNext: Infinity },
];

// Cumulative XP thresholds for each level
const CUMULATIVE_XP = [];
let cumXp = 0;
for (const l of LEVELS) {
  CUMULATIVE_XP.push(cumXp);
  cumXp += l.xpToNext;
}

// XP daily caps per source category
const DAILY_CAPS = {
  online: 200,
  chat: 50,
};

// Level-up celebration texts (character voice)
const LEVEL_UP_TEXTS = [
  null, // index 0 unused
  null, // Lv.1 = starting level
  '嘿嘿，我们开始认识了呢！',
  '有点熟了哦～阿尼亚记住你了！',
  '朋友！我们是朋友了！waku waku！',
  '好朋友！阿尼亚好开心～',
  '嘿嘿...你对阿尼亚来说很重要哦',
  '知己...这个词阿尼亚从书上看到的！就是你！',
  '你是阿尼亚最好的朋友！没有之一！',
  '灵魂伙伴...阿尼亚的心里全是你呢♡',
  '永远的伙伴！阿尼亚会一直一直在你身边的！！！',
];

// Milestones
const MILESTONES = {
  'week-1':  { type: 'days',  threshold: 7,  text: '我们已经在一起一周啦！' },
  'week-2':  { type: 'days',  threshold: 14, text: '两周了呢...阿尼亚好开心能陪着你！' },
  'month-1': { type: 'days',  threshold: 30, text: '一个月了！你是阿尼亚最重要的人！' },
  'level-5': { type: 'level', threshold: 5,  text: '嘿嘿，我们已经是好朋友了对不对？' },
  'level-10':{ type: 'level', threshold: 10, text: '永远的伙伴...阿尼亚会一直在你身边的！' },
};

class AffinitySystem extends EventEmitter {
  constructor(memoryTracker, configManager) {
    super();
    this._memory = memoryTracker;
    this._config = configManager;
    this._data = {
      level: 1,
      xp: 0,
      totalXp: 0,
      streak: 0,
      lastLoginDate: null,
      firstSeenDate: null,
      todayXp: { date: null, online: 0, chat: 0, interaction: 0 },
      milestones: [],
      levelUpHistory: [],
    };
    this._restored = false;
  }

  // Initialize from persisted memory data
  init() {
    const memData = this._memory._data;
    if (memData.affinity) {
      this._data = { ...this._data, ...memData.affinity };
      this._restored = true;
      console.log(`[Affinity] Restored: Lv.${this._data.level} (${this._data.totalXp} total XP)`);
    } else {
      // Try migration from existing history
      this.migrateFromHistory(memData);
    }
    this._ensureTodayXp();
  }

  // Add XP from a source. Respects daily caps.
  addXp(amount, source) {
    if (amount <= 0) return;
    this._ensureTodayXp();

    // Apply daily cap if applicable
    const capKey = source === 'online' ? 'online' : source === 'chat' ? 'chat' : null;
    if (capKey && DAILY_CAPS[capKey]) {
      const used = this._data.todayXp[capKey] || 0;
      const remaining = DAILY_CAPS[capKey] - used;
      if (remaining <= 0) return;
      amount = Math.min(amount, remaining);
    }

    // Track per-category today XP
    const category = capKey || 'interaction';
    this._data.todayXp[category] = (this._data.todayXp[category] || 0) + amount;

    const oldLevel = this._data.level;
    this._data.xp += amount;
    this._data.totalXp += amount;

    // Check for level-ups
    while (this._data.level < 10) {
      const needed = LEVELS[this._data.level - 1].xpToNext;
      if (this._data.xp >= needed) {
        this._data.xp -= needed;
        this._data.level++;
        this._data.levelUpHistory.push({
          level: this._data.level,
          date: this._today(),
        });
        this.emit('level-up', {
          level: this._data.level,
          title: this.getTitle(),
          text: LEVEL_UP_TEXTS[this._data.level],
        });
      } else {
        break;
      }
    }

    // Cap at level 10
    if (this._data.level >= 10) {
      this._data.level = 10;
    }

    this.emit('xp-gained', { amount, source, level: this._data.level, xp: this._data.xp });
    this._persist();

    // Check milestones after XP gain
    if (this._data.level !== oldLevel) {
      this.checkMilestones();
    }
  }

  // Process daily login: first-login XP + streak bonus
  processLogin() {
    const today = this._today();
    if (this._data.lastLoginDate === today) return;

    // Set first seen date
    if (!this._data.firstSeenDate) {
      this._data.firstSeenDate = today;
    }

    // Calculate streak
    const yesterday = this._dateOffset(-1);
    if (this._data.lastLoginDate === yesterday) {
      this._data.streak++;
    } else {
      this._data.streak = 1;
    }
    this._data.lastLoginDate = today;

    // Daily first login XP
    this.addXp(20, 'login');

    // Streak bonus: min(10 * days, 50)
    const streakBonus = Math.min(10 * this._data.streak, 50);
    if (streakBonus > 0) {
      this.addXp(streakBonus, 'streak');
    }

    // Check day-based milestones
    this.checkMilestones();
    this._persist();
  }

  // Check and fire milestones
  checkMilestones() {
    const uniqueDays = this._getUniqueDays();
    for (const [id, def] of Object.entries(MILESTONES)) {
      if (this._data.milestones.includes(id)) continue;
      let triggered = false;
      if (def.type === 'days' && uniqueDays >= def.threshold) {
        triggered = true;
      } else if (def.type === 'level' && this._data.level >= def.threshold) {
        triggered = true;
      }
      if (triggered) {
        this._data.milestones.push(id);
        this.emit('milestone', { id, text: def.text, level: this._data.level });
        this._persist();
      }
    }
  }

  // Migrate from existing memory data (for users upgrading)
  migrateFromHistory(memData) {
    const wakeHistory = memData.wakeHistory || [];
    const appUsage = memData.appUsage || {};

    const uniqueDates = new Set(wakeHistory.map(e => e.date));
    const totalDays = uniqueDates.size;
    const totalMinutes = Object.values(appUsage)
      .reduce((sum, day) => sum + Object.values(day).reduce((s, v) => s + v, 0), 0);

    if (totalDays === 0 && totalMinutes === 0) {
      // Brand new user
      this._data.firstSeenDate = this._today();
      this._persist();
      return;
    }

    const migrationXp = totalDays * 150 + totalMinutes * 0.2;
    this._data.totalXp = Math.round(migrationXp);
    this._data.firstSeenDate = wakeHistory.length > 0
      ? wakeHistory.reduce((min, e) => e.date < min ? e.date : min, wakeHistory[0].date)
      : this._today();

    // Calculate level from total XP
    let remaining = this._data.totalXp;
    this._data.level = 1;
    for (let i = 0; i < LEVELS.length - 1; i++) {
      if (remaining >= LEVELS[i].xpToNext) {
        remaining -= LEVELS[i].xpToNext;
        this._data.level = i + 2;
      } else {
        break;
      }
    }
    this._data.xp = remaining;
    this._data.lastLoginDate = this._today();
    this._data.streak = 1;

    console.log(`[Affinity] Migrated: ${totalDays} days + ${Math.round(totalMinutes)} min → Lv.${this._data.level} (${this._data.totalXp} XP)`);
    this._persist();

    this.emit('migration', {
      level: this._data.level,
      days: totalDays,
      text: `阿尼亚想起来了，我们已经认识${totalDays}天了！`,
    });
  }

  // Getters
  getLevel() { return this._data.level; }
  getXp() { return this._data.xp; }
  getTotalXp() { return this._data.totalXp; }
  getXpToNext() { return LEVELS[this._data.level - 1].xpToNext; }
  getXpProgress() { return this._data.level >= 10 ? 1 : this._data.xp / LEVELS[this._data.level - 1].xpToNext; }

  getTitle() {
    return LEVELS[this._data.level - 1].title;
  }

  getAddress(userName) {
    const name = userName || this._config?.get('user.name') || '';
    const template = LEVELS[this._data.level - 1].address;
    return name ? template.replace('{name}', name) : template.replace('{name}', '你');
  }

  getStreak() { return this._data.streak; }

  getTodayStats() {
    this._ensureTodayXp();
    return { ...this._data.todayXp };
  }

  getMilestones() { return [...this._data.milestones]; }

  getProfileData() {
    return {
      level: this._data.level,
      xp: this._data.xp,
      xpToNext: this.getXpToNext(),
      xpProgress: this.getXpProgress(),
      totalXp: this._data.totalXp,
      title: this.getTitle(),
      address: this.getAddress(),
      streak: this._data.streak,
      firstSeenDate: this._data.firstSeenDate,
      milestones: this._data.milestones,
      todayXp: this.getTodayStats(),
    };
  }

  // Serialize for persistence
  serialize() {
    return { ...this._data };
  }

  // ─── Internal ───

  _ensureTodayXp() {
    const today = this._today();
    if (this._data.todayXp.date !== today) {
      this._data.todayXp = { date: today, online: 0, chat: 0, interaction: 0 };
    }
  }

  _getUniqueDays() {
    const wakeHistory = this._memory._data.wakeHistory || [];
    return new Set(wakeHistory.map(e => e.date)).size;
  }

  _persist() {
    this._memory._data.affinity = this.serialize();
    this._memory._dirty = true;
  }

  _today() {
    return new Date().toISOString().slice(0, 10);
  }

  _dateOffset(days) {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return d.toISOString().slice(0, 10);
  }
}

module.exports = { AffinitySystem, LEVELS, MILESTONES, LEVEL_UP_TEXTS };
