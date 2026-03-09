// Config Manager — centralized configuration with file persistence
// Reads/writes config.json in app data dir, emits 'changed' on updates
// Pattern: config.get('key', default) / config.set('key', value)
// Sensitive keys (API keys) encrypted at rest via Electron safeStorage

const { EventEmitter } = require('events');
const fs = require('fs');
const { configFile: CONFIG_FILE } = require('./data-paths');

// Electron safeStorage for API key encryption (unavailable in tests)
let safeStorage = null;
try {
  safeStorage = require('electron').safeStorage;
} catch {}

function _isEncryptionAvailable() {
  return safeStorage && typeof safeStorage.isEncryptionAvailable === 'function' && safeStorage.isEncryptionAvailable();
}

const SENSITIVE_KEYS = new Set(['tts.apiKey']);

// ─── Schema: defines all configurable keys with type, default, and UI metadata ───
const SCHEMA = {
  // User
  'user.name': { type: 'string', default: '', label: 'Your Name', group: 'user' },

  // Desktop Monitor
  'desktopMonitor.overworkWarningHours':  { type: 'number',  default: 2,  min: 1, max: 8,  unit: 'h', label: 'Overwork Warning',     group: 'desktopMonitor' },
  'desktopMonitor.overworkCriticalHours': { type: 'number',  default: 4,  min: 2, max: 12, unit: 'h', label: 'Critical Overwork Warning', group: 'desktopMonitor' },
  'desktopMonitor.lateNightEnabled':      { type: 'boolean', default: true, label: 'Late Night Reminder',       group: 'desktopMonitor' },

  // TTS (Fish Audio)
  'tts.apiKey':       { type: 'string', default: '',  label: 'Fish Audio API Key', group: 'tts' },
  'tts.temperature':  { type: 'number', default: 0.2, min: 0, max: 1, label: 'Voice Stability (lower = more consistent)', group: 'tts' },
  'tts.topP':         { type: 'number', default: 0.5, min: 0, max: 1, label: 'Voice Variation (lower = less variation)', group: 'tts' },

  // Character
  'character.id':          { type: 'string',  default: 'anya',  label: 'Character ID',          group: 'character', restart: true },
  'character.name':        { type: 'string',  default: 'Anya', label: 'Character Name',         group: 'character', restart: true },
  'character.modelPath':   { type: 'string',  default: 'assets/live2d/hiyori_free_t08.model3.json', label: 'Model Path', group: 'character', restart: true },
  'character.fishVoiceId': { type: 'string',  default: '',      label: 'Fish Audio Voice ID', group: 'character' },
  'character.systemVoice': { type: 'string',  default: '',         label: 'System Voice Name',   group: 'character' },
  'character.promptFile':  { type: 'string',  default: 'prompts/aniya.md', label: 'Character Prompt Path', group: 'character', restart: true },
  'character.hideZzzPart': { type: 'boolean', default: true,    label: 'Hide zzz Parts',    group: 'character', restart: true },

  // Language
  'language': { type: 'select', default: 'en', options: ['en', 'zh', 'ja'], label: 'Language', group: 'features' },

  // Features
  'features.mute': { type: 'boolean', default: false, label: 'Mute Mode', group: 'features' },

  // Internal (not user-facing)
  '_mood': { type: 'string', default: '', group: '_internal' },
  '_onboarded': { type: 'boolean', default: false, group: '_internal' },
};

// Group labels for UI rendering (only groups listed here appear in Settings)
const GROUPS = {
  character: { label: 'Character', icon: '🎭', order: 0 },
  user:      { label: 'Personal', icon: '👤', order: 1 },
  tts:       { label: 'Voice', icon: '🔊', order: 2 },
  features:  { label: 'General', icon: '⚙️', order: 3 },
};

class ConfigManager extends EventEmitter {
  constructor() {
    super();
    this._data = {};
    this._load();
  }

  // Get a config value. Falls back to schema default, then provided fallback.
  // Sensitive keys are transparently decrypted.
  get(key, fallback) {
    if (key in this._data) {
      const raw = this._data[key];
      if (SENSITIVE_KEYS.has(key) && typeof raw === 'string' && raw.startsWith('enc:')) {
        try {
          return safeStorage.decryptString(Buffer.from(raw.slice(4), 'base64'));
        } catch {
          console.error(`[Config] Failed to decrypt ${key}, returning empty`);
          return '';
        }
      }
      return raw;
    }
    if (key in SCHEMA) return SCHEMA[key].default;
    return fallback;
  }

  // Set a config value and persist to disk. Emits 'changed' with { key, value, oldValue }.
  // Sensitive keys are transparently encrypted before storage.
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

    this._data[key] = this._encryptIfSensitive(key, value);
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
        this._data[key] = this._encryptIfSensitive(key, v);
        changes.push({ key, value: v, oldValue });
      }
    }
    if (changes.length > 0) {
      this._save();
      for (const c of changes) this.emit('changed', c);
    }
  }

  // Get all values with schema metadata (for UI rendering)
  // Only returns entries whose group is listed in GROUPS (user-visible settings)
  getAll() {
    const result = {};
    for (const [key, schema] of Object.entries(SCHEMA)) {
      if (schema.group && !(schema.group in GROUPS)) continue;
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

  _encryptIfSensitive(key, value) {
    if (SENSITIVE_KEYS.has(key) && value && _isEncryptionAvailable()) {
      return 'enc:' + safeStorage.encryptString(String(value)).toString('base64');
    }
    return value;
  }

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
      this._pruneStaleKeys();
      this._encryptPlaintextKeys();
    } catch (_) {
      this._data = {};
      console.log('[Config] No config file found, using defaults');
    }
  }

  // Migrate legacy key names to schema-compatible keys
  _migrateKeys() {
    const migrations = {
      fishApiKey: 'tts.apiKey',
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

  // Remove keys not in SCHEMA (leftover from deleted features)
  _pruneStaleKeys() {
    const stale = Object.keys(this._data).filter(k => !(k in SCHEMA));
    if (stale.length === 0) return;
    for (const k of stale) delete this._data[k];
    this._save();
    console.log(`[Config] Pruned ${stale.length} stale keys: ${stale.join(', ')}`);
  }

  // Auto-encrypt any plaintext API keys on load (one-time migration)
  _encryptPlaintextKeys() {
    if (!_isEncryptionAvailable()) {
      const hasKeys = [...SENSITIVE_KEYS].some(k => this._data[k]);
      if (hasKeys) console.warn('[Config] safeStorage unavailable — API keys stored in plaintext');
      return;
    }
    let changed = false;
    for (const key of SENSITIVE_KEYS) {
      const raw = this._data[key];
      if (raw && typeof raw === 'string' && !raw.startsWith('enc:')) {
        this._data[key] = 'enc:' + safeStorage.encryptString(raw).toString('base64');
        changed = true;
        console.log(`[Config] Encrypted ${key}`);
      }
    }
    if (changed) this._save();
  }

  _save() {
    try {
      const tmpFile = CONFIG_FILE + '.tmp';
      fs.writeFileSync(tmpFile, JSON.stringify(this._data));
      fs.renameSync(tmpFile, CONFIG_FILE);
    } catch (err) {
      console.error('[Config] Failed to save:', err.message);
    }
  }
}

// Singleton
const config = new ConfigManager();

module.exports = { config, SCHEMA, GROUPS };
