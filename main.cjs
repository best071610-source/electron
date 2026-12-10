'use strict';

const path = require('node:path');
const { app, BrowserWindow, desktopCapturer, dialog, session, shell } = require('electron');

const PRODUCT_NAME = 'Тет-а-тет';
app.setName(PRODUCT_NAME);

let mainWindow;

function isAppWindow(webContents) {
  return Boolean(mainWindow && !mainWindow.isDestroyed() && webContents.id === mainWindow.webContents.id);
}

function configureMediaPermissions() {
  const defaultSession = session.defaultSession;

  defaultSession.setPermissionCheckHandler((webContents, permission) => {
    return isAppWindow(webContents) && ['media', 'display-capture'].includes(permission);
  });

  defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    if (!isAppWindow(webContents)) return callback(false);

    if (permission === 'media') {
      const requestedTypes = details?.mediaTypes || [];
      return callback(requestedTypes.length === 0 || requestedTypes.every((type) => ['audio', 'video'].includes(type)));
    }

    if (permission === 'display-capture') return callback(true);
    return callback(false);
  });

  defaultSession.setDisplayMediaRequestHandler(async (_request, callback) => {
    try {
      const sources = await desktopCapturer.getSources({
        types: ['screen', 'window'],
        thumbnailSize: { width: 320, height: 180 },
      });

      if (!sources.length || !mainWindow || mainWindow.isDestroyed()) return callback({});

      const buttons = [...sources.map((source) => source.name), 'Отмена'];
      const { response } = await dialog.showMessageBox(mainWindow, {
        type: 'question',
        title: 'Демонстрация экрана',
        message: 'Выберите экран или окно для демонстрации',
        buttons,
        cancelId: buttons.length - 1,
        noLink: true,
      });

      if (response < 0 || response >= sources.length) return callback({});
      callback({ video: sources[response] });
    } catch (error) {
      console.error('Не удалось открыть список экранов:', error);
      callback({});
    }
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 640,
    title: PRODUCT_NAME,
    backgroundColor: '#f4f3ef',
    autoHideMenuBar: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('file://')) event.preventDefault();
  });

  mainWindow.loadFile(path.join(__dirname, 'index.html'));
  mainWindow.on('closed', () => { mainWindow = null; });
}

app.whenReady().then(() => {
  configureMediaPermissions();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
