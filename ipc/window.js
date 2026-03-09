// IPC handlers for window control (passthrough, move, center)

const { screen } = require('electron');

function register(ipcMain, ctx) {
  ipcMain.on('set-mouse-passthrough', (event, passthrough) => {
    const win = ctx.mainWindow;
    if (win) win.setIgnoreMouseEvents(passthrough, { forward: true });
  });

  ipcMain.on('move-window', (event, { deltaX, deltaY }) => {
    const win = ctx.mainWindow;
    if (win) {
      const [x, y] = win.getPosition();
      win.setPosition(x + deltaX, y + deltaY);
      ctx.debouncedSavePosition();
    }
  });

  ipcMain.on('center-window', () => {
    const win = ctx.mainWindow;
    if (win) {
      const { workArea } = screen.getPrimaryDisplay();
      const [w, h] = win.getSize();
      const x = Math.round(workArea.x + (workArea.width - w) / 2);
      const y = Math.round(workArea.y + (workArea.height - h) / 2);
      win.setPosition(x, y);
      ctx.debouncedSavePosition();
    }
  });
}

module.exports = { register };
