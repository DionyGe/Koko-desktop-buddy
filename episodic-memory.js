const { EventEmitter } = require('events');
const fs = require('fs');
const path = require('path');
const os = require('os');

const EPISODES_FILE = path.join(os.homedir(), '.aniya-episodes.json');

const EMPTY_DATA = {
  version: 1,
  episodes: [],
  compressed: [],
  digests: [],
  lastCompression: null,
};

// Template pools for memory-based text generation (fallback when LLM unavailable)
const MEMORY_TEMPLATES = {
  late_night: [
    '上次{relativeTime}你也熬到{hour}点呢...',
    '记得{relativeTime}你熬夜写代码...',
    '{relativeTime}你也是很晚才睡呢...',
  ],
  overwork: [
    '{relativeTime}你连续工作了{hours}小时呢...',
    '记得{relativeTime}你工作了好久...',
  ],
  milestone: [
    '嘿嘿，{relativeTime}我们升到{level}级了！',
    '{relativeTime}达成了「{title}」呢~',
  ],
  chat_topic: [
    '上次我们聊了{topic}呢~',
    '记得{relativeTime}我们聊过{topic}...',
  ],
  mood_extreme: [
    '{relativeTime}你心情{moodDesc}...',
    '记得{relativeTime}你{moodDesc}的样子...',
  ],
  behavior_chain: [
    '上次阿尼亚{action}被你发现了...',
    '嘿嘿，{relativeTime}阿尼亚{action}了~',
  ],
};

// Recent greeting templates (last 24h) — multiple variations per type
const GREETING_RECENT = {
  late_night: [
    '话说你昨天好晚才睡呢...',
    '昨天你{hour}点才睡，不要太勉强哦',
  ],
  late_night_morning: [ // time contrast: was late last night + now is morning
    '昨天{hour}点才睡，今天这么早就来了？注意身体哦！',
    '诶，昨晚那么晚今天起这么早...你还好吧？',
  ],
  overwork: [
    '话说你昨天写了好久代码呢...',
    '昨天在{app}写了{hours}小时，有好好休息吗？',
  ],
  milestone: [
    '嘿嘿，我们现在是「{title}」了呢！',
    '对了，「{title}」！好开心~',
  ],
  chat_topic: [
    '诶...我们上次聊了{topic}呢',
    '上次聊的{topic}，后来怎么样了？',
  ],
  mood_happy: [
    '昨天你心情好好呢~今天也开心哦！',
    '嘿嘿，你昨天笑了好多~',
  ],
  mood_grumpy: [
    '昨天你好像不太开心...今天会好的！',
    '希望你今天心情好一点...',
  ],
  streak: ['连续第{n}天见面了！wakuwaku~'],
};

// Distant memory templates (older than 24h) — casual "不经意想起" tone
const GREETING_DISTANT = {
  late_night: [
    '忽然想起来...{relativeTime}你也熬到{hour}点呢',
    '诶，{relativeTime}你也很晚才睡来着...',
  ],
  overwork: [
    '对了，{relativeTime}你连续工作了{hours}小时，后来有没有好好休息呀？',
    '忽然想起{relativeTime}你在{app}写了好久代码...',
  ],
  chat_topic: [
    '诶...忽然想起来，我们之前聊过{topic}呢',
    '话说之前我们聊{topic}来着~',
  ],
  milestone: [
    '对了对了！{relativeTime}我们升到了{level}级！',
    '嘿嘿，{relativeTime}达成了「{title}」~',
  ],
  mood_extreme: [
    '{relativeTime}你心情{moodDesc}...还记得吗？',
    '忽然想起{relativeTime}你的样子...',
  ],
  behavior_chain: [
    '嘿嘿，{relativeTime}阿尼亚{action}了~还记得吗？',
    '诶，{relativeTime}阿尼亚好像{action}了来着...',
  ],
};

class EpisodicMemory extends EventEmitter {
  constructor(options = {}) {
    super();
    this._filePath = options.filePath || EPISODES_FILE;
    this._data = JSON.parse(JSON.stringify(EMPTY_DATA));
    this._autoSaveTimer = null;
    this._dirty = false;
    this._recentRecalls = new Set(); // track recently recalled episode IDs
    this._lastRecordedMoodTier = null;
    this._load();
  }

  // ─── Recording ───

  record(type, summary, context = {}, significance = 2, tags = []) {
    const id = `ep_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
    const episode = {
      id,
      type,
      timestamp: Date.now(),
      summary,
      context,
      significance,
      tags,
    };
    this._data.episodes.push(episode);
    this._dirty = true;
    this.emit('episode-recorded', episode);
    console.log(`[EpisodicMemory] Recorded: ${type} — ${summary}`);
    return episode;
  }

  // ─── Querying ───

  getRecent(n = 10) {
    return this._data.episodes
      .slice()
      .sort((a, b) => b.timestamp - a.timestamp)
      .slice(0, n);
  }

  getByType(type, n = 5) {
    return this._data.episodes
      .filter(ep => ep.type === type)
      .sort((a, b) => b.timestamp - a.timestamp)
      .slice(0, n);
  }

  search(query) {
    const q = query.toLowerCase();
    return this._data.episodes.filter(ep =>
      ep.summary.toLowerCase().includes(q) ||
      ep.tags.some(t => t.toLowerCase().includes(q))
    );
  }

  // ─── Recall (context-aware) ───

  recall({ scene, timeOfDay, mood, limit = 3 } = {}) {
    const now = Date.now();
    const candidates = this._data.episodes.filter(ep => {
      // Don't recall very recent episodes (< 1 hour)
      if (now - ep.timestamp < 3600000) return false;
      return true;
    });

    const scored = candidates.map(ep => ({
      episode: ep,
      score: this._relevanceScore(ep, { scene, timeOfDay, mood, now }),
    }));

    return scored
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map(s => {
        this._recentRecalls.add(s.episode.id);
        return s.episode;
      });
  }

  _relevanceScore(episode, { scene, timeOfDay, mood, now }) {
    let score = episode.significance;

    // Recency boost
    const ageMs = now - episode.timestamp;
    const ageDays = ageMs / (24 * 3600000);
    if (ageDays < 7) score += 2;
    else if (ageDays < 30) score += 1;

    // Context match: scene
    if (scene) {
      if (scene === 'working' && (episode.type === 'overwork' || episode.type === 'late_night')) score += 2;
      if (scene === 'idle' && (episode.type === 'behavior_chain' || episode.type === 'mood_extreme')) score += 2;
      if (scene === 'music' && episode.tags.includes('music')) score += 2;
    }

    // Context match: time of day
    if (timeOfDay) {
      const epHour = new Date(episode.timestamp).getHours();
      if (timeOfDay === 'night' && (epHour >= 22 || epHour < 5)) score += 1;
      if (timeOfDay === 'morning' && epHour >= 5 && epHour < 12) score += 1;
    }

    // Emotional resonance
    if (mood !== undefined) {
      if (mood > 0.6 && episode.context.tier === 'happy') score += 1;
      if (mood < -0.3 && (episode.type === 'overwork' || episode.context.tier === 'grumpy')) score += 1;
    }

    // Variety penalty: recently recalled
    if (this._recentRecalls.has(episode.id)) score -= 3;

    return score;
  }

  // ─── Greeting Context ───

  getGreetingContext() {
    const now = Date.now();
    const currentHour = new Date().getHours();

    // 50% chance: try distant memory recall (beyond 24h) for variety
    if (Math.random() < 0.5) {
      const distant = this._tryDistantGreeting(now, currentHour);
      if (distant) return distant;
    }

    // Recent memory (last 24h)
    const yesterday = now - 24 * 3600000;
    const recentEpisodes = this._data.episodes.filter(ep =>
      ep.timestamp > yesterday && ep.timestamp < now
    );

    if (recentEpisodes.length > 0) {
      const priority = ['milestone', 'late_night', 'overwork', 'chat_topic', 'mood_extreme'];
      for (const type of priority) {
        const ep = recentEpisodes.find(e => e.type === type);
        if (ep) {
          const text = this._fillRecentGreeting(type, ep, currentHour);
          if (text) {
            return {
              text,
              expression: type === 'milestone' ? 'grin' : type === 'mood_extreme' ? 'pensive' : 'smile',
              episode: ep,
            };
          }
        }
      }
    }

    // Fallback: streak check
    const streakDays = this._getStreakDays();
    if (streakDays >= 3) {
      return {
        text: this._pickRandom(GREETING_RECENT.streak).replace('{n}', streakDays),
        expression: 'grin',
      };
    }

    return null;
  }

  // Try recalling an older memory (1-7 days) with casual tone
  _tryDistantGreeting(now, currentHour) {
    const oneDayAgo = now - 24 * 3600000;
    const sevenDaysAgo = now - 7 * 24 * 3600000;
    const olderEpisodes = this._data.episodes.filter(ep =>
      ep.timestamp > sevenDaysAgo && ep.timestamp < oneDayAgo
    );
    if (olderEpisodes.length === 0) return null;

    // Pick a random episode, weighted by significance
    const weighted = olderEpisodes.map(ep => ({
      ep,
      weight: ep.significance + (this._recentRecalls.has(ep.id) ? -2 : 0),
    })).filter(w => w.weight > 0);
    if (weighted.length === 0) return null;

    const totalWeight = weighted.reduce((s, w) => s + w.weight, 0);
    let roll = Math.random() * totalWeight;
    let picked = weighted[0].ep;
    for (const w of weighted) {
      roll -= w.weight;
      if (roll <= 0) { picked = w.ep; break; }
    }

    const type = picked.type;
    const templates = GREETING_DISTANT[type];
    if (!templates || templates.length === 0) return null;

    const tpl = this._pickRandom(templates);
    const text = this._fillTemplate(tpl, picked);
    this._recentRecalls.add(picked.id);

    return {
      text,
      expression: type === 'milestone' ? 'grin' : type === 'mood_extreme' ? 'pensive' : 'smile',
      episode: picked,
    };
  }

  // Fill recent (24h) greeting with time-contrast awareness
  _fillRecentGreeting(type, episode, currentHour) {
    let templateKey = type;

    // Time contrast: late_night episode + current morning → special template
    if (type === 'late_night' && currentHour >= 5 && currentHour < 12) {
      templateKey = 'late_night_morning';
    }

    // mood_extreme → pick happy or grumpy variant
    if (type === 'mood_extreme') {
      const tier = (episode.context || {}).tier;
      templateKey = tier === 'happy' ? 'mood_happy' : 'mood_grumpy';
    }

    const templates = GREETING_RECENT[templateKey];
    if (!templates || templates.length === 0) return null;

    return this._fillTemplate(this._pickRandom(templates), episode);
  }

  _pickRandom(arr) {
    return arr[Math.floor(Math.random() * arr.length)];
  }

  // ─── Memory Bubble ───

  getMemoryBubble(scene) {
    const episodes = this.recall({ scene, limit: 1 });
    if (episodes.length === 0) return null;

    const ep = episodes[0];
    const templates = MEMORY_TEMPLATES[ep.type];
    if (!templates || templates.length === 0) return null;

    const tpl = templates[Math.floor(Math.random() * templates.length)];
    const text = this._fillTemplate(tpl, ep);

    return { text, episode: ep };
  }

  // ─── Template Helpers ───

  _fillTemplate(template, episode) {
    const relativeTime = this._formatRelativeTime(episode.timestamp);
    const ctx = episode.context || {};
    return template
      .replace('{relativeTime}', relativeTime)
      .replace('{hour}', ctx.hour || '')
      .replace('{hours}', ctx.workMinutes ? Math.round(ctx.workMinutes / 60) : '')
      .replace('{app}', ctx.app || '')
      .replace('{level}', ctx.level || '')
      .replace('{title}', ctx.title || '')
      .replace('{topic}', ctx.topic || episode.summary || '')
      .replace('{moodDesc}', ctx.tier === 'happy' ? '特别好' : '不太好')
      .replace('{action}', ctx.chainId ? this._chainName(ctx.chainId) : '')
      .replace('{n}', ctx.n || '');
  }

  _formatRelativeTime(timestamp) {
    const diffMs = Date.now() - timestamp;
    const diffHours = diffMs / 3600000;
    const diffDays = diffMs / (24 * 3600000);

    if (diffHours < 1) return '刚才';
    if (diffHours < 24) return '今天';
    if (diffDays < 2) return '昨天';
    if (diffDays < 7) return `${Math.floor(diffDays)}天前`;
    if (diffDays < 14) return '上周';
    if (diffDays < 30) return `${Math.floor(diffDays / 7)}周前`;
    if (diffDays < 60) return '上个月';
    return `${Math.floor(diffDays / 30)}个月前`;
  }

  _chainName(chainId) {
    const names = {
      'dozing-off': '打瞌睡',
      'stretching': '伸懒腰',
      'bored': '无聊',
      'humming': '哼歌',
      'curious': '好奇',
      'sleepy-drool': '流口水',
      'active-affection': '撒娇',
      'missing-you': '想你',
      'secret-sharing': '说秘密',
    };
    return names[chainId] || chainId;
  }

  _getStreakDays() {
    const days = new Set();
    for (const ep of this._data.episodes) {
      days.add(new Date(ep.timestamp).toISOString().slice(0, 10));
    }
    // Count consecutive days ending today
    let streak = 0;
    const today = new Date();
    for (let i = 0; i < 365; i++) {
      const d = new Date(today);
      d.setDate(d.getDate() - i);
      const key = d.toISOString().slice(0, 10);
      if (days.has(key)) {
        streak++;
      } else {
        break;
      }
    }
    return streak;
  }

  // ─── Compression Pipeline ───

  compress() {
    const now = Date.now();
    const THIRTY_DAYS = 30 * 24 * 3600000;
    const NINETY_DAYS = 90 * 24 * 3600000;

    // Phase 1: episodes > 30 days → compressed summaries
    const toCompress = this._data.episodes.filter(ep => now - ep.timestamp > THIRTY_DAYS);
    if (toCompress.length > 0) {
      const byWeek = this._groupByWeek(toCompress);
      for (const [weekKey, episodes] of Object.entries(byWeek)) {
        this._data.compressed.push({
          week: weekKey,
          types: [...new Set(episodes.map(e => e.type))],
          highlights: episodes.filter(e => e.significance >= 3).map(e => e.summary),
          count: episodes.length,
        });
      }
      this._data.episodes = this._data.episodes.filter(ep => now - ep.timestamp <= THIRTY_DAYS);
      console.log(`[EpisodicMemory] Compressed ${toCompress.length} old episodes`);
    }

    // Phase 2: compressed > 90 days → monthly digests
    const oldCompressed = this._data.compressed.filter(c => {
      const weekDate = this._weekKeyToDate(c.week);
      return now - weekDate > NINETY_DAYS;
    });
    if (oldCompressed.length > 0) {
      const byMonth = this._groupByMonth(oldCompressed);
      for (const [monthKey, entries] of Object.entries(byMonth)) {
        const totalCount = entries.reduce((s, e) => s + e.count, 0);
        const allHighlights = entries.flatMap(e => e.highlights);
        this._data.digests.push({
          month: monthKey,
          summary: allHighlights.slice(0, 5).join('；') || `${totalCount}条记忆`,
          episodeCount: totalCount,
        });
      }
      const cutoff = now - NINETY_DAYS;
      this._data.compressed = this._data.compressed.filter(c =>
        this._weekKeyToDate(c.week) > cutoff
      );
      console.log(`[EpisodicMemory] Digested ${oldCompressed.length} old compressed entries`);
    }

    this._data.lastCompression = new Date().toISOString().slice(0, 10);
    this._dirty = true;
  }

  _groupByWeek(episodes) {
    const groups = {};
    for (const ep of episodes) {
      const d = new Date(ep.timestamp);
      const year = d.getFullYear();
      const weekNum = Math.ceil(((d - new Date(year, 0, 1)) / 86400000 + 1) / 7);
      const key = `${year}-W${String(weekNum).padStart(2, '0')}`;
      if (!groups[key]) groups[key] = [];
      groups[key].push(ep);
    }
    return groups;
  }

  _groupByMonth(entries) {
    const groups = {};
    for (const entry of entries) {
      const d = this._weekKeyToDate(entry.week);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      if (!groups[key]) groups[key] = [];
      groups[key].push(entry);
    }
    return groups;
  }

  _weekKeyToDate(weekKey) {
    // "2026-W05" → Date of that week's Monday
    const [yearStr, wStr] = weekKey.split('-W');
    const year = parseInt(yearStr);
    const week = parseInt(wStr);
    const jan1 = new Date(year, 0, 1);
    const dayOffset = (week - 1) * 7;
    return new Date(jan1.getTime() + dayOffset * 86400000);
  }

  // ─── Persistence ───

  _load() {
    try {
      const raw = fs.readFileSync(this._filePath, 'utf-8');
      const parsed = JSON.parse(raw);
      this._data = {
        version: parsed.version || 1,
        episodes: Array.isArray(parsed.episodes) ? parsed.episodes : [],
        compressed: Array.isArray(parsed.compressed) ? parsed.compressed : [],
        digests: Array.isArray(parsed.digests) ? parsed.digests : [],
        lastCompression: parsed.lastCompression || null,
      };
      console.log(`[EpisodicMemory] Loaded ${this._data.episodes.length} episodes`);
    } catch (_) {
      this._data = JSON.parse(JSON.stringify(EMPTY_DATA));
      console.log('[EpisodicMemory] No episodes file found, starting fresh');
    }
    // Run compression on load
    this.compress();
  }

  _save() {
    const tmpFile = this._filePath + '.tmp';
    try {
      fs.writeFileSync(tmpFile, JSON.stringify(this._data, null, 2));
      fs.renameSync(tmpFile, this._filePath);
      this._dirty = false;
    } catch (err) {
      console.error('[EpisodicMemory] Failed to save:', err.message);
      try { fs.unlinkSync(tmpFile); } catch (_) {}
    }
  }

  save() {
    if (this._dirty) this._save();
  }

  startAutoSave(intervalMs = 5 * 60 * 1000) {
    if (this._autoSaveTimer) clearInterval(this._autoSaveTimer);
    this._autoSaveTimer = setInterval(() => {
      if (this._dirty) this._save();
    }, intervalMs);
  }

  stop() {
    if (this._autoSaveTimer) {
      clearInterval(this._autoSaveTimer);
      this._autoSaveTimer = null;
    }
    if (this._dirty) this._save();
  }

  // ─── Accessors ───

  get episodeCount() {
    return this._data.episodes.length;
  }

  get data() {
    return this._data;
  }
}

module.exports = { EpisodicMemory };
