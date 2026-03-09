// IPC handlers for app state (mood persistence, onboarding flag)

function register(ipcMain, ctx) {
  ipcMain.handle('get-last-mood', () => {
    const raw = ctx.config.get('_mood', null);
    if (!raw) return null;
    try { return JSON.parse(raw); } catch { return null; }
  });

  ipcMain.handle('save-mood', (event, data) => {
    ctx.config.set('_mood', JSON.stringify(data));
  });

  ipcMain.handle('get-onboarded', () => {
    return ctx.config.get('_onboarded', false);
  });

  ipcMain.handle('set-onboarded', () => {
    ctx.config.set('_onboarded', true);
  });

  // Settings window — return schema + groups + current values
  ipcMain.handle('get-config-all', () => {
    const { schema, groups } = ctx.config.getSchema();
    const all = ctx.config.getAll();
    const values = {};
    for (const [key, entry] of Object.entries(all)) {
      values[key] = entry.value;
    }
    return { schema, groups, values };
  });

  ipcMain.handle('set-config', (_event, key, value) => {
    ctx.config.set(key, value);
  });

}

module.exports = { register };
