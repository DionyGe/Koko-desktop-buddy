// i18n module — lightweight JSON-based internationalization for renderer (browser)
// Loaded via <script> tag before all renderer modules.
// Creates window.i18n with t(), tRandom(), tAll() functions.

(function () {
  let _locale = 'en';
  let _messages = {};

  function _resolve(key) {
    const parts = key.split('.');
    let obj = _messages;
    for (const part of parts) {
      if (obj == null || typeof obj !== 'object') return undefined;
      obj = obj[part];
    }
    return obj;
  }

  function _interpolate(str, params) {
    if (!params || typeof str !== 'string') return str;
    return str.replace(/\{(\w+)\}/g, (match, key) => {
      return key in params ? params[key] : match;
    });
  }

  function t(key, params) {
    const val = _resolve(key);
    if (typeof val === 'string') return _interpolate(val, params);
    if (Array.isArray(val) && val.length > 0) return _interpolate(val[0], params);
    return key;
  }

  function tRandom(key, params) {
    const val = _resolve(key);
    if (Array.isArray(val) && val.length > 0) {
      const picked = val[Math.floor(Math.random() * val.length)];
      return _interpolate(picked, params);
    }
    if (typeof val === 'string') return _interpolate(val, params);
    return key;
  }

  function tAll(key) {
    const val = _resolve(key);
    if (Array.isArray(val)) return val;
    if (typeof val === 'string') return [val];
    return [];
  }

  /**
   * Initialize: load locale JSON via fetch.
   * @param {string} locale - 'en' or 'zh'
   * @returns {Promise<void>}
   */
  async function init(locale) {
    _locale = locale || 'en';
    try {
      const resp = await fetch(`../i18n/locales/${_locale}.json`);
      _messages = await resp.json();
      console.log(`[i18n] Renderer loaded locale: ${_locale}`);
    } catch (err) {
      console.error(`[i18n] Renderer failed to load locale '${_locale}':`, err);
      _messages = {};
    }
  }

  function getLocale() {
    return _locale;
  }

  window.i18n = { init, t, tRandom, tAll, getLocale };
})();
