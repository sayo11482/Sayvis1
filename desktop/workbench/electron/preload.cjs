const { contextBridge, ipcRenderer } = require('electron')

const allowed = new Set([
  'snapshot', 'models.scan', 'models.configure', 'models.importLegacyGemini', 'models.test', 'models.pull', 'models.pull.cancel',
  'skills.installStarter', 'skills.installText', 'skills.remove',
  'job.start', 'job.cancel', 'company.start', 'company.configure', 'company.memory.clear', 'company.memory.persist',
  'project.select', 'project.start', 'project.decide', 'project.cancel', 'project.undo', 'project.command.start', 'project.command.cancel',
  'hardware.inspect',
])

// Only a fixed application API is exposed. No Node, shell, paths or arbitrary IPC.
contextBridge.exposeInMainWorld('sayvisNative', Object.freeze({
  call(method, payload = {}) {
    if (!allowed.has(method)) return Promise.resolve({ ok: false, error: 'عملیات پشتیبانی نمی‌شود.' })
    return ipcRenderer.invoke('sayvis:call', method, payload)
  },
}))
