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

  // TTS (Fish Audio)
  'tts.apiKey': { type: 'string', default: '', label: 'Fish Audio API Key', group: 'tts' },

  // STT (Groq Whisper)
  'stt.apiKey':   { type: 'string', default: '', label: 'Groq API Key', group: 'stt' },
  'stt.language': { type: 'string', default: 'zh', label: '识别语言', group: 'stt' },

  // Episodic Memory
  'memory.enabled':              { type: 'boolean', default: true,  label: '启用情景记忆', group: 'memory' },
  'memory.recallProbability':    { type: 'number',  default: 0.15,  min: 0, max: 1, label: '记忆召回概率', group: 'memory' },
  'memory.greetingMemoryChance': { type: 'number',  default: 0.2,   min: 0, max: 1, label: '启动记忆招呼概率', group: 'memory' },

  // Character
  'character.id':          { type: 'string',  default: 'anya',  label: '角色 ID',          group: 'character', restart: true },
  'character.name':        { type: 'string',  default: '阿尼亚', label: '角色名称',         group: 'character', restart: true },
  'character.modelPath':   { type: 'string',  default: 'assets/live2d/ANIYA-walk/ANIYA-walk/ANIYA.model3.json', label: '模型路径', group: 'character', restart: true },
  'character.fishVoiceId': { type: 'string',  default: '',      label: 'Fish Audio Voice ID', group: 'character' },
  'character.systemVoice': { type: 'string',  default: '',         label: '系统语音名称',   group: 'character' },
  'character.promptFile':  { type: 'string',  default: 'prompts/aniya.md', label: '角色 Prompt 路径', group: 'character', restart: true },
  'character.hideZzzPart': { type: 'boolean', default: true,    label: '隐藏 zzz 部件',    group: 'character', restart: true },

  // Features
  'features.mute': { type: 'boolean', default: false, label: '静音模式', group: 'features' },

  // Onboarding
  'onboarding.completed': { type: 'boolean', default: false, label: '已完成引导', group: 'features' },
};

// Group labels for UI rendering
const GROUPS = {
  character:      { label: '角色设置', icon: '🎭', order: -2 },
  user:           { label: '个人设置', icon: '👤', order: -1 },
  health:         { label: '健康提醒', icon: '💪', order: 0 },
  contextBrain:   { label: '上下文感知', icon: '⚡', order: 1 },
  desktopMonitor: { label: '桌面监控', icon: '🖥️', order: 2 },
  llm:            { label: 'LLM 设置', icon: '🤖', order: 3 },
  tts:            { label: 'TTS 语音合成', icon: '🔊', order: 4 },
  stt:            { label: 'STT 语音识别', icon: '🎙️', order: 5 },
  memory:         { label: '情景记忆', icon: '🧠', order: 6 },
  features:       { label: '功能开关', icon: '⚙️', order: 7 },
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
    // Reject keys not in schema to prevent config pollution
    if (!(key in SCHEMA)) {
      console.warn(`[Config] Rejecting unknown key: ${key}`);
      return;
    }
    value = this._coerce(key, value);
    if (value === undefined) return; // NaN number → skip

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
      let v = this._coerce(key, value);
      if (v === undefined) continue; // NaN number → skip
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

  _coerce(key, value) {
    const def = SCHEMA[key];
    if (!def) return value;
    if (def.type === 'boolean') return value === true || value === 'true';
    if (def.type === 'number') {
      let n = Number(value);
      if (isNaN(n)) return undefined;
      if (def.min !== undefined) n = Math.max(def.min, n);
      if (def.max !== undefined) n = Math.min(def.max, n);
      return n;
    }
    return String(value);
  }

  _load() {
    try {
      this._data = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf-8'));
      console.log(`[Config] Loaded ${Object.keys(this._data).length} keys from ${CONFIG_FILE}`);
      this._migrateKeys();
    } catch (_) {
      this._data = {};
      console.log('[Config] No config file found, using defaults');
    }
  }

  // Migrate legacy key names to schema-compatible keys
  _migrateKeys() {
    const migrations = {
      fishApiKey: 'tts.apiKey',
      groqApiKey: 'stt.apiKey',
    };
    let migrated = false;
    for (const [oldKey, newKey] of Object.entries(migrations)) {
      if (oldKey in this._data && !(newKey in this._data)) {
        this._data[newKey] = this._data[oldKey];
        delete this._data[oldKey];
        migrated = true;
        console.log(`[Config] Migrated ${oldKey} → ${newKey}`);
      } else if (oldKey in this._data) {
        delete this._data[oldKey];
        migrated = true;
      }
    }
    if (migrated) this._save();
  }

  _save() {
    try {
      const tmpFile = CONFIG_FILE + '.tmp';
      fs.writeFileSync(tmpFile, JSON.stringify(this._data, null, 2));
      fs.renameSync(tmpFile, CONFIG_FILE);
    } catch (err) {
      console.error('[Config] Failed to save:', err.message);
    }
  }
}

// Singleton
const config = new ConfigManager();

module.exports = { config, SCHEMA, GROUPS };
