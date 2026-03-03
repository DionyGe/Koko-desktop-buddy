// Config Manager — centralized configuration with file persistence
// Reads/writes ~/.aniya-config.json, emits 'changed' on updates
// Pattern: config.get('key', default) / config.set('key', value)

const { EventEmitter } = require('events');
const fs = require('fs');
const path = require('path');
const os = require('os');

const CONFIG_FILE = path.join(os.homedir(), '.aniya-config.json');

// ─── Schema: defines all configurable keys with type, default, and UI metadata ───
const SCHEMA = {
  // User
  'user.name': { type: 'string', default: '', label: '你的名字', group: 'user' },

  // Health Reminder
  'health.enabled':                    { type: 'boolean', default: true,  label: '健康提醒总开关',   group: 'health' },
  'health.microIntervalMin':           { type: 'number',  default: 30,    min: 10,  max: 120, unit: 'min', label: '微运动间隔', group: 'health' },
  'health.microExercise':              { type: 'boolean', default: true,  label: '微运动提醒',       group: 'health' },
  'health.reminders.morning_water':    { type: 'boolean', default: true,  label: '晨间喝水',         group: 'health' },
  'health.reminders.morning_exercise': { type: 'boolean', default: true,  label: '晨间训练',         group: 'health' },
  'health.reminders.morning_breathe':  { type: 'boolean', default: true,  label: '共鸣呼吸',         group: 'health' },
  'health.reminders.breakfast':        { type: 'boolean', default: true,  label: '早餐提醒',         group: 'health' },
  'health.reminders.lunch':            { type: 'boolean', default: true,  label: '午餐提醒',         group: 'health' },
  'health.reminders.snack':            { type: 'boolean', default: true,  label: '下午加餐',         group: 'health' },
  'health.reminders.exercise':         { type: 'boolean', default: true,  label: '运动提醒',         group: 'health' },
  'health.reminders.dinner':           { type: 'boolean', default: true,  label: '晚餐提醒',         group: 'health' },
  'health.reminders.evening':          { type: 'boolean', default: true,  label: '晚间训练',         group: 'health' },

  // Context Brain
  'contextBrain.enabled':              { type: 'boolean', default: true,  label: '上下文感知总开关', group: 'contextBrain' },
  'contextBrain.cooldownMin':          { type: 'number',  default: 5,     min: 1,   max: 30,  unit: 'min',  label: '反应冷却时间', group: 'contextBrain' },
  'contextBrain.maxReactionsPerHour':  { type: 'number',  default: 3,     min: 1,   max: 10,  unit: '次/h', label: '每小时上限',   group: 'contextBrain' },
  'contextBrain.deepWorkThresholdMin': { type: 'number',  default: 10,    min: 3,   max: 60,  unit: 'min',  label: '深度工作保护', group: 'contextBrain' },

  // Desktop Monitor
  'desktopMonitor.overworkWarningHours':  { type: 'number',  default: 2,  min: 1, max: 8,  unit: 'h', label: '加班预警',     group: 'desktopMonitor' },
  'desktopMonitor.overworkCriticalHours': { type: 'number',  default: 4,  min: 2, max: 12, unit: 'h', label: '加班严重预警', group: 'desktopMonitor' },
  'desktopMonitor.lateNightEnabled':      { type: 'boolean', default: true, label: '深夜提醒',       group: 'desktopMonitor' },

  // LLM Bridge
  'llm.provider': { type: 'select', default: 'deepseek', options: ['deepseek', 'claude', 'ollama'], label: 'LLM 提供商', group: 'llm' },
  'llm.apiKey':   { type: 'string', default: '',           label: 'API Key',      group: 'llm' },
  'llm.model':    { type: 'string', default: '',           label: '模型（留空用默认）', group: 'llm' },
};

// Group labels for UI rendering
const GROUPS = {
  user:           { label: '个人设置', icon: '👤', order: -1 },
  health:         { label: '健康提醒', icon: '💪', order: 0 },
  contextBrain:   { label: '上下文感知', icon: '⚡', order: 1 },
  desktopMonitor: { label: '桌面监控', icon: '🖥️', order: 2 },
  llm:            { label: 'LLM 设置', icon: '🤖', order: 3 },
};

class ConfigManager extends EventEmitter {
  constructor() {
    super();
    this._data = {};
    this._load();
  }

  // Get a config value. Falls back to schema default, then provided fallback.
  get(key, fallback) {
    if (key in this._data) return this._data[key];
    if (key in SCHEMA) return SCHEMA[key].default;
    return fallback;
  }

  // Set a config value and persist to disk. Emits 'changed' with { key, value, oldValue }.
  set(key, value) {
    // Type coercion based on schema
    if (key in SCHEMA) {
      const s = SCHEMA[key];
      if (s.type === 'boolean') value = Boolean(value);
      if (s.type === 'number') {
        value = Number(value);
        if (isNaN(value)) return;
        if (s.min !== undefined) value = Math.max(s.min, value);
        if (s.max !== undefined) value = Math.min(s.max, value);
      }
      if (s.type === 'string' || s.type === 'select') value = String(value);
    }

    const oldValue = this.get(key);
    if (oldValue === value) return;

    this._data[key] = value;
    this._save();
    this.emit('changed', { key, value, oldValue });
  }

  // Bulk set: { key: value, ... }
  setMany(updates) {
    const changes = [];
    for (const [key, value] of Object.entries(updates)) {
      const oldValue = this.get(key);
      let v = value;
      if (key in SCHEMA) {
        const s = SCHEMA[key];
        if (s.type === 'boolean') v = Boolean(v);
        if (s.type === 'number') {
          v = Number(v);
          if (isNaN(v)) continue;
          if (s.min !== undefined) v = Math.max(s.min, v);
          if (s.max !== undefined) v = Math.min(s.max, v);
        }
        if (s.type === 'string' || s.type === 'select') v = String(v);
      }
      if (oldValue !== v) {
        this._data[key] = v;
        changes.push({ key, value: v, oldValue });
      }
    }
    if (changes.length > 0) {
      this._save();
      for (const c of changes) this.emit('changed', c);
    }
  }

  // Get all values with schema metadata (for HTTP API / UI rendering)
  getAll() {
    const result = {};
    for (const [key, schema] of Object.entries(SCHEMA)) {
      result[key] = {
        value: this.get(key),
        ...schema,
      };
    }
    return result;
  }

  // Get schema + groups (for UI)
  getSchema() {
    return { schema: SCHEMA, groups: GROUPS };
  }

  // ─── Internal ───

  _load() {
    try {
      this._data = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf-8'));
      console.log(`[Config] Loaded ${Object.keys(this._data).length} keys from ${CONFIG_FILE}`);
    } catch (_) {
      this._data = {};
      console.log('[Config] No config file found, using defaults');
    }
  }

  _save() {
    try {
      fs.writeFileSync(CONFIG_FILE, JSON.stringify(this._data, null, 2));
    } catch (err) {
      console.error('[Config] Failed to save:', err.message);
    }
  }
}

// Singleton
const config = new ConfigManager();

module.exports = { config, SCHEMA, GROUPS };
