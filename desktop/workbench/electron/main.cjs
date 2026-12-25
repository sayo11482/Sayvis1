const { app, BrowserWindow, ipcMain, dialog } = require('electron')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

let mainWindow = null
let workspace = null
if (process.platform === 'win32') app.setAppUserModelId('ai.sayvis.workbench')
const lock = app.requestSingleInstanceLock()
if (!lock) app.quit()

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  }
})

async function start() {
  const root = app.getAppPath()
  const { WorkspaceStore } = await import(pathToFileURL(path.join(root, 'core/store.mjs')).href)
  const { ProviderRegistry } = await import(pathToFileURL(path.join(root, 'core/providers.mjs')).href)
  const { Workspace } = await import(pathToFileURL(path.join(root, 'core/workspace.mjs')).href)
  workspace = await new Workspace({
    store: new WorkspaceStore(path.join(app.getPath('userData'), 'workbench.json')),
    registry: new ProviderRegistry(),
    selectProjectDirectory: async () => {
      if (!mainWindow || mainWindow.isDestroyed()) throw new Error('پنجرهٔ اصلی در دسترس نیست.')
      const choice = await dialog.showOpenDialog(mainWindow, { title: 'پوشهٔ مشخص پروژهٔ وب را انتخاب کنید', properties: ['openDirectory'] })
      return choice.canceled || choice.filePaths.length !== 1 ? null : choice.filePaths[0]
    },
  }).init()
  const indexFile = path.join(root, 'dist/index.html')
  const trustedUrl = pathToFileURL(indexFile).href
  ipcMain.handle('sayvis:call', async (event, method, payload) => {
    if (!mainWindow || event.sender.id !== mainWindow.webContents.id || event.senderFrame !== mainWindow.webContents.mainFrame || event.senderFrame.url.split('#')[0] !== trustedUrl) {
      return { ok: false, error: 'درخواست از پنجرهٔ اصلی نیست.' }
    }
    try { return { ok: true, data: await workspace.dispatch(method, payload) } }
    catch (error) { return { ok: false, error: error?.message || 'عملیات ناموفق بود.' } }
  })
  mainWindow = new BrowserWindow({
    width: 1520, height: 940, minWidth: 900, minHeight: 650,
    title: 'SAYVIS — مرکز فرمان هوش', backgroundColor: '#070d11',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(root, 'electron/preload.cjs'),
      contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true,
    },
  })
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  mainWindow.webContents.on('will-navigate', (event, url) => { if (url.split('#')[0] !== trustedUrl) event.preventDefault() })
  mainWindow.webContents.on('will-attach-webview', event => event.preventDefault())
  mainWindow.webContents.session.setPermissionCheckHandler(() => false)
  mainWindow.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  await mainWindow.loadFile(indexFile)
  mainWindow.on('closed', () => { mainWindow = null })
}

if (lock) app.whenReady().then(start).catch(error => {
  // Do not log user prompts, credentials or provider responses.
  console.error('SAYVIS could not start:', error?.message || 'unknown error')
  dialog.showErrorBox('SAYVIS — خطا در آغاز برنامه', error?.message || 'باز کردن میز کار ناموفق بود.')
  app.quit()
})
app.on('window-all-closed', () => app.quit())
app.on('before-quit', () => { if (workspace) void workspace.close() })
