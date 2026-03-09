// IPC handlers for system features (character, onboarding, external links)

const { shell } = require('electron');

function register(ipcMain, ctx) {
  // Character config
  const ALLOWED_CHARACTER_IDS = ['anya', 'koko'];
  ipcMain.handle('get-character-config', () => {
    let id = ctx.config.get('character.id', 'anya');
    if (!ALLOWED_CHARACTER_IDS.includes(id)) id = 'anya';
    let profile;
    try {
      profile = require(`../characters/${id}.js`);
    } catch (_) {
      profile = require('../characters/anya.js');
    }
    return {
      id,
      name: ctx.config.get('character.name', ctx.i18n.t('main.charNameDefault')),
      modelPath: ctx.config.get('character.modelPath', 'assets/live2d/ANIYA-walk/ANIYA-walk/ANIYA.model3.json'),
      fishVoiceId: ctx.config.get('character.fishVoiceId', ''),
      systemVoice: ctx.config.get('character.systemVoice', ''),
      promptFile: ctx.config.get('character.promptFile', 'prompts/aniya.md'),
      hideZzzPart: ctx.config.get('character.hideZzzPart', false),
      profile,
    };
  });

  ipcMain.handle('get-language', () => {
    return ctx.config.get('language', 'en');
  });

  // External links (whitelist-gated)
  const ALLOWED_EXTERNAL_DOMAINS = ['platform.deepseek.com', 'console.anthropic.com', 'console.groq.com', 'fish.audio', 'github.com', 'ollama.com'];
  ipcMain.on('open-external', (event, url) => {
    if (url && typeof url === 'string' && url.startsWith('https://')) {
      try {
        const hostname = new URL(url).hostname;
        if (ALLOWED_EXTERNAL_DOMAINS.some(d => hostname === d || hostname.endsWith('.' + d))) {
          shell.openExternal(url);
        }
      } catch (_) { /* invalid URL */ }
    }
  });

}

module.exports = { register };
