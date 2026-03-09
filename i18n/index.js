// i18n module — lightweight JSON-based internationalization for Node.js (main process)
// Usage: const { t, tRandom, tAll, init } = require('./i18n');

const fs = require('fs');
const path = require('path');

let _locale = 'en';
let _messages = {};

/**
 * Initialize i18n with a locale. Loads the corresponding JSON file.
 * @param {string} locale - 'en' or 'zh'
 */
function init(locale) {
  _locale = locale || 'en';
  const filePath = path.join(__dirname, 'locales', `${_locale}.json`);
  try {
    _messages = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    console.log(`[i18n] Loaded locale: ${_locale}`);
  } catch (err) {
    console.error(`[i18n] Failed to load locale '${_locale}':`, err.message);
    _messages = {};
  }
}

/**
 * Resolve a dot-path key to a value in the messages object.
 * @param {string} key - e.g. 'startup.greeting.morning'
 * @returns {*} The resolved value, or undefined
 */
function _resolve(key) {
  const parts = key.split('.');
  let obj = _messages;
  for (const part of parts) {
    if (obj == null || typeof obj !== 'object') return undefined;
    obj = obj[part];
  }
  return obj;
}

/**
 * Interpolate {param} placeholders in a string.
 * @param {string} str
 * @param {Object} params - e.g. { name: 'Anya' }
 * @returns {string}
 */
function _interpolate(str, params) {
  if (!params || typeof str !== 'string') return str;
  return str.replace(/\{(\w+)\}/g, (match, key) => {
    return key in params ? params[key] : match;
  });
}

/**
 * Get a translated string by key. Supports {param} interpolation.
 * @param {string} key - dot-path key
 * @param {Object} [params] - interpolation params
 * @returns {string} The translated string, or the key itself as fallback
 */
function t(key, params) {
  const val = _resolve(key);
  if (typeof val === 'string') return _interpolate(val, params);
  if (Array.isArray(val) && val.length > 0) return _interpolate(val[0], params);
  return key; // fallback: return the key
}

/**
 * Get a random string from an array at the given key.
 * @param {string} key - dot-path key pointing to an array
 * @param {Object} [params] - interpolation params
 * @returns {string}
 */
function tRandom(key, params) {
  const val = _resolve(key);
  if (Array.isArray(val) && val.length > 0) {
    const picked = val[Math.floor(Math.random() * val.length)];
    return _interpolate(picked, params);
  }
  if (typeof val === 'string') return _interpolate(val, params);
  return key;
}

/**
 * Get the full array at a key.
 * @param {string} key - dot-path key pointing to an array
 * @returns {string[]}
 */
function tAll(key) {
  const val = _resolve(key);
  if (Array.isArray(val)) return val;
  if (typeof val === 'string') return [val];
  return [];
}

/**
 * Get current locale.
 * @returns {string}
 */
function getLocale() {
  return _locale;
}

module.exports = { init, t, tRandom, tAll, getLocale };
