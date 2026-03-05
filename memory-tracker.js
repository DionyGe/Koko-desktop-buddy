// Memory Tracker — L0 behavioral pattern tracking for Aniya companion
// Tracks wake times, health reminders, config changes, app usage, active hours
// Stores data in ~/.aniya-memory.json with 30-day rolling window

const { EventEmitter } = require('events');
const fs = require('fs');
const path = require('path');
const os = require('os');

const MEMORY_FILE = path.join(os.homedir(), '.aniya-memory.json');
const MAX_HISTORY_DAYS = 30;
const MAX_CONFIG_CHANGES = 50;

const EMPTY_DATA = {
  wakeHistory: [],
  healthLog: [],
  configChanges: [],
  appUsage: {},
  activeHours: {},
};

class MemoryTracker extends EventEmitter {
  constructor() {
    super();
    this._data = JSON.parse(JSON.stringify(EMPTY_DATA));
    this._autoSaveTimer = null;
    this._dirty = false;
    this._load();
  }

  // ─── Recording Events ───

  // Called when app starts. Records current time as today's wake time.
  // Only one entry per date (skip if already recorded today).
  recordWakeTime() {
    const today = this._today();
    const alreadyRecorded = this._data.wakeHistory.some(e => e.date === today);
    if (alreadyRecorded) return;

    this._data.wakeHistory.push({ date: today, time: this._nowTime() });
    this._dirty = true;
  }

  // Called when a health reminder fires. status = 'fired'
  // Stores { date, id, status }
  recordHealthReminder(id, status) {
    if (!id || !status) return;
    this._data.healthLog.push({ date: this._today(), id, status });
    this._dirty = true;
  }

  // Called when config changes. Records the change for preference tracking.
  // Only keep last MAX_CONFIG_CHANGES entries.
  recordConfigChange(key, value) {
    if (!key) return;
    this._data.configChanges.push({ date: this._today(), key, value });
    // Trim to last N entries
    if (this._data.configChanges.length > MAX_CONFIG_CHANGES) {
      this._data.configChanges = this._data.configChanges.slice(-MAX_CONFIG_CHANGES);
    }
    this._dirty = true;
  }

  // Called periodically by desktop-monitor integration.
  // Accumulates minutes per app per day. durationMs is the time since last poll.
  recordAppUsage(appName, durationMs) {
    if (!appName || typeof durationMs !== 'number' || durationMs <= 0) return;
    const today = this._today();
    if (!this._data.appUsage[today]) this._data.appUsage[today] = {};

    const minutes = durationMs / 60000;
    const dayData = this._data.appUsage[today];
    dayData[appName] = (dayData[appName] || 0) + minutes;
    // Round to 1 decimal to avoid floating point noise
    dayData[appName] = Math.round(dayData[appName] * 10) / 10;
    this._dirty = true;
  }

  // Called every poll (~30s). Increments counter for current hour of current day.
  // This builds a histogram of active hours.
  recordActiveHour() {
    const today = this._today();
    const hour = String(new Date().getHours());
    if (!this._data.activeHours[today]) this._data.activeHours[today] = {};

    const dayData = this._data.activeHours[today];
    dayData[hour] = (dayData[hour] || 0) + 1;
    this._dirty = true;
  }

  saveMood(moodData) {
    this._data.lastMood = moodData;
    this._dirty = true;
  }

  saveSoulState(data) {
    this._data.soulState = data;
    this._dirty = true;
  }

  // ─── Querying ───

  getLastMood() {
    return this._data.lastMood || null;
  }

  getSoulState() {
    return this._data.soulState || null;
  }

  // Returns average wake time as "HH:MM" string from last N days.
  // Returns null if no data.
  getAverageWakeTime(days = 7) {
    const cutoff = this._dateDaysAgo(days);
    const recent = this._data.wakeHistory.filter(e => e.date >= cutoff);
    if (recent.length === 0) return null;

    let totalMinutes = 0;
    for (const entry of recent) {
      const [h, m] = entry.time.split(':').map(Number);
      totalMinutes += h * 60 + m;
    }
    const avg = Math.round(totalMinutes / recent.length);
    const avgH = Math.floor(avg / 60);
    const avgM = avg % 60;
    return `${String(avgH).padStart(2, '0')}:${String(avgM).padStart(2, '0')}`;
  }

  // Returns { total: N, fired: N, rate: 0.XX } for last N days.
  getHealthCompletionRate(days = 7) {
    const cutoff = this._dateDaysAgo(days);
    const recent = this._data.healthLog.filter(e => e.date >= cutoff);
    const total = recent.length;
    const fired = recent.filter(e => e.status === 'fired').length;
    return {
      total,
      fired,
      rate: total > 0 ? Math.round((fired / total) * 100) / 100 : 0,
    };
  }

  // Returns array of reminder IDs that were disabled via config.
  // Reads from configChanges where key matches 'health.reminders.*' and value is false.
  getDisabledReminders() {
    // Build a map of the latest value for each health.reminders.* key
    const latestValues = {};
    for (const change of this._data.configChanges) {
      if (change.key && change.key.startsWith('health.reminders.')) {
        latestValues[change.key] = change.value;
      }
    }
    // Return IDs where the latest value is false
    const disabled = [];
    for (const [key, value] of Object.entries(latestValues)) {
      if (value === false) {
        // Extract reminder ID from key like 'health.reminders.morning_water'
        const id = key.replace('health.reminders.', '');
        disabled.push(id);
      }
    }
    return disabled;
  }

  // Returns array of top 3 most active hours like [14, 15, 16].
  getMostActiveHours(days = 7) {
    const cutoff = this._dateDaysAgo(days);
    const hourTotals = {};

    for (const [date, hours] of Object.entries(this._data.activeHours)) {
      if (date < cutoff) continue;
      for (const [hour, count] of Object.entries(hours)) {
        const h = Number(hour);
        hourTotals[h] = (hourTotals[h] || 0) + count;
      }
    }

    return Object.entries(hourTotals)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([hour]) => Number(hour));
  }

  // Returns array of top 5 apps like [{app: "Cursor", minutes: 240}, ...].
  getMostUsedApps(days = 7) {
    const cutoff = this._dateDaysAgo(days);
    const appTotals = {};

    for (const [date, apps] of Object.entries(this._data.appUsage)) {
      if (date < cutoff) continue;
      for (const [app, minutes] of Object.entries(apps)) {
        appTotals[app] = (appTotals[app] || 0) + minutes;
      }
    }

    return Object.entries(appTotals)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([app, minutes]) => ({ app, minutes: Math.round(minutes) }));
  }

  // Returns a human-readable summary string combining all stats.
  // This can be injected into LLM context for smarter responses.
  getWorkPatternSummary() {
    const parts = [];

    // Average wake time
    const avgWake = this.getAverageWakeTime(7);
    if (avgWake) parts.push(`平均起床 ${avgWake}`);

    // Health completion rate
    const health = this.getHealthCompletionRate(7);
    if (health.total > 0) {
      parts.push(`健康完成率 ${Math.round(health.rate * 100)}%`);
    }

    // Most active hours
    const activeHours = this.getMostActiveHours(7);
    if (activeHours.length > 0) {
      const sorted = [...activeHours].sort((a, b) => a - b);
      const min = sorted[0];
      const max = sorted[sorted.length - 1];
      parts.push(`最活跃 ${min}-${max + 1}时`);
    }

    // Most used apps (top 2)
    const topApps = this.getMostUsedApps(7);
    if (topApps.length > 0) {
      const names = topApps.slice(0, 2).map(a => a.app).join('/');
      parts.push(`常用 ${names}`);
    }

    // Disabled reminders
    const disabled = this.getDisabledReminders();
    if (disabled.length > 0) {
      parts.push(`已关闭 ${disabled.length}项提醒`);
    }

    return parts.length > 0 ? parts.join(' | ') : '暂无行为数据';
  }

  // Returns a daily summary object for the given date (defaults to yesterday).
  generateDailySummary(date) {
    if (!date) {
      const d = new Date();
      d.setDate(d.getDate() - 1);
      date = d.toISOString().slice(0, 10);
    }

    const appUsage = this._data.appUsage[date] || {};
    const activeHours = this._data.activeHours[date] || {};
    const healthLog = (this._data.healthLog || []).filter(h => h.date === date);

    // Top 3 apps by usage time
    const topApps = Object.entries(appUsage)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([app, mins]) => ({ app, hours: (mins / 60).toFixed(1) }));

    // Total work hours
    const totalHours = (Object.values(appUsage).reduce((s, v) => s + v, 0) / 60).toFixed(1);

    // Latest active hour
    const latestHour = Object.keys(activeHours)
      .map(Number)
      .sort((a, b) => b - a)[0] || null;

    // Health completion
    const healthFired = new Set(healthLog.map(h => h.id)).size;
    const healthTotal = 9;

    return {
      date,
      topApps,
      totalHours,
      latestHour,
      healthRate: healthTotal > 0 ? Math.round(healthFired / healthTotal * 100) : 0,
      hasData: Object.keys(appUsage).length > 0,
    };
  }

  // Formats a daily summary into a Chinese diary string in Aniya's voice.
  // Returns null if no data is available.
  formatDiarySummary(summary) {
    if (!summary || !summary.hasData) return null;

    const userName = '主人';
    const app1 = summary.topApps[0] ? MemoryTracker._sanitize(summary.topApps[0].app) : '未知应用';
    const hours1 = summary.topApps[0] ? summary.topApps[0].hours : '0';
    const app2 = summary.topApps[1] ? MemoryTracker._sanitize(summary.topApps[1].app) : null;
    const hours2 = summary.topApps[1] ? summary.topApps[1].hours : null;
    const totalHours = summary.totalHours;
    const healthRate = summary.healthRate;

    // Late hour comment
    let latestHourComment = '';
    if (summary.latestHour !== null) {
      if (summary.latestHour >= 23 || (summary.latestHour >= 0 && summary.latestHour < 5)) {
        latestHourComment = '...不过好晚才休息，阿尼亚有点担心呢';
      }
    }

    // Health comment
    let healthComment = '';
    if (healthRate < 50) {
      healthComment = '，阿尼亚觉得要多注意身体哦！';
    } else if (healthRate > 80) {
      healthComment = '，做得好棒！阿尼亚很开心～';
    } else {
      healthComment = '';
    }

    // Pick a random template (3 variants)
    const variant = Math.floor(Math.random() * 3);
    let text;

    if (variant === 0) {
      const app2Part = app2 ? `，${app2}用了${hours2}小时呢` : '呢';
      text = `昨天${userName}在${app1}待了${hours1}小时${app2Part}！总共忙了${totalHours}小时${latestHourComment}。健康提醒完成了${healthRate}%${healthComment}！`;
    } else if (variant === 1) {
      const extraApps = app2 ? `和${app2}（${hours2}小时）` : '';
      text = `阿尼亚看到了哦～昨天${userName}主要在用${app1}（${hours1}小时）${extraApps}，一共工作了${totalHours}小时呢${latestHourComment}。健康方面嘛...${healthRate}%${healthComment}！`;
    } else {
      text = `嗯...昨天的报告！${userName}用${app1}最多（${hours1}小时），总共${totalHours}小时${latestHourComment}。健康任务完成${healthRate}%${healthComment}～`;
    }

    return MemoryTracker._sanitize(text);
  }

  // ─── Lifecycle ───

  // Save to disk every intervalMs if dirty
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

  // ─── Internal ───

  // Strip URLs, file paths, and email addresses from text for privacy.
  static _sanitize(text) {
    return text
      .replace(/https?:\/\/[^\s]+/g, '[链接]')
      .replace(/\/[\w./-]{3,}/g, '[路径]')
      .replace(/[\w.-]+@[\w.-]+\.\w+/g, '[邮箱]');
  }

  _load() {
    try {
      const raw = fs.readFileSync(MEMORY_FILE, 'utf-8');
      const parsed = JSON.parse(raw);

      // Merge with defaults to handle missing fields from older versions
      this._data = {
        wakeHistory: Array.isArray(parsed.wakeHistory) ? parsed.wakeHistory : [],
        healthLog: Array.isArray(parsed.healthLog) ? parsed.healthLog : [],
        configChanges: Array.isArray(parsed.configChanges) ? parsed.configChanges : [],
        appUsage: (parsed.appUsage && typeof parsed.appUsage === 'object') ? parsed.appUsage : {},
        activeHours: (parsed.activeHours && typeof parsed.activeHours === 'object') ? parsed.activeHours : {},
        lastMood: parsed.lastMood || null,
      };

      console.log(`[Memory] Loaded ${this._data.wakeHistory.length} days of wake history, ${this._data.healthLog.length} health logs`);
    } catch (_) {
      this._data = JSON.parse(JSON.stringify(EMPTY_DATA));
      console.log('[Memory] No memory file found, starting fresh');
    }
  }

  // Write to MEMORY_FILE atomically (write to .tmp then rename)
  // Prune old data beyond MAX_HISTORY_DAYS before writing.
  _save() {
    this._prune();
    const tmpFile = MEMORY_FILE + '.tmp';
    try {
      fs.writeFileSync(tmpFile, JSON.stringify(this._data, null, 2));
      fs.renameSync(tmpFile, MEMORY_FILE);
      this._dirty = false;
    } catch (err) {
      console.error('[Memory] Failed to save:', err.message);
      // Clean up tmp file on failure
      try { fs.unlinkSync(tmpFile); } catch (_) {}
    }
  }

  // Remove entries older than MAX_HISTORY_DAYS from ALL arrays and objects.
  _prune() {
    const cutoff = this._dateDaysAgo(MAX_HISTORY_DAYS);

    // Prune arrays with .date field
    this._data.wakeHistory = this._data.wakeHistory.filter(e => e.date >= cutoff);
    this._data.healthLog = this._data.healthLog.filter(e => e.date >= cutoff);
    this._data.configChanges = this._data.configChanges.filter(e => e.date >= cutoff);

    // Prune date-keyed objects
    for (const key of Object.keys(this._data.appUsage)) {
      if (key < cutoff) delete this._data.appUsage[key];
    }
    for (const key of Object.keys(this._data.activeHours)) {
      if (key < cutoff) delete this._data.activeHours[key];
    }
  }

  _today() {
    return new Date().toISOString().slice(0, 10); // "YYYY-MM-DD"
  }

  _nowTime() {
    const d = new Date();
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  // Returns a "YYYY-MM-DD" string for N days ago
  _dateDaysAgo(days) {
    const d = new Date();
    d.setDate(d.getDate() - days);
    return d.toISOString().slice(0, 10);
  }
}

module.exports = { MemoryTracker };
