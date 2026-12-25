import { spawn } from 'node:child_process'
import { StringDecoder } from 'node:string_decoder'
import os from 'node:os'
import path from 'node:path'
import { randomBytes } from 'node:crypto'

// Commands are fixed: the model and renderer cannot supply an executable,
// arbitrary arguments, a shell script, or a working directory. Nevertheless,
// npm scripts are arbitrary owner-privileged code, NOT an OS sandbox.
export const PROJECT_COMMANDS = Object.freeze([
  Object.freeze({ id: 'test', label: 'npm test', downloadExpected: false }),
  Object.freeze({ id: 'build', label: 'npm run build', downloadExpected: false }),
  Object.freeze({ id: 'install', label: 'npm install --ignore-scripts --no-audit --no-fund', downloadExpected: true }),
])
const ARGUMENTS = Object.freeze({ test: ['test'], build: ['run', 'build'], install: ['install', '--ignore-scripts', '--no-audit', '--no-fund'] })
const MAX_OUTPUT = 32000
const MAX_TIME = 180000

function environment(source) {
  const keep = new Set(['path', 'home', 'userprofile', 'appdata', 'localappdata', 'temp', 'tmp', 'systemroot', 'systemdrive',
    'windir', 'comspec', 'pathext', 'programfiles', 'programfiles(x86)', 'lang', 'lc_all', 'number_of_processors'])
  const result = Object.fromEntries(Object.entries(source).filter(([key, value]) => keep.has(key.toLowerCase()) && typeof value === 'string'))
  result.CI = '1'
  result.FORCE_COLOR = '0'
  // User/global npm config may hold credentials; project config and npm's own
  // behavior are still outside this tool's control and must be disclosed.
  result.npm_config_userconfig = os.devNull
  // npm rejects loading the same path as both user and global config.
  // A fresh, uncreated path makes the global config absent without writing it.
  result.npm_config_globalconfig = path.join(os.tmpdir(), `sayvis-empty-${randomBytes(16).toString('hex')}.npmrc`)
  return result
}
function commandSpec(id, platform, env) {
  if (!Object.hasOwn(ARGUMENTS, id)) throw new Error('فرمان انتخاب‌شده مجاز نیست.')
  const args = ARGUMENTS[id]
  if (platform === 'win32') {
    // A fixed string is needed to launch npm.cmd; no path or user text is
    // interpolated into the cmd.exe command line. /d disables AutoRun.
    const shell = env.ComSpec || env.COMSPEC || 'cmd.exe'
    return { executable: shell, args: ['/d', '/s', '/c', `npm.cmd ${args.join(' ')}`] }
  }
  return { executable: 'npm', args }
}

export async function runProjectCommand({ root, commandId, signal, onOutput = () => {}, spawnImpl = spawn,
  platform = process.platform, env = process.env, timeoutMs = MAX_TIME }) {
  if (!PROJECT_COMMANDS.some(command => command.id === commandId)) throw new Error('فرمان انتخاب‌شده مجاز نیست.')
  if (signal?.aborted) throw new Error('اجرا متوقف شد.')
  const spec = commandSpec(commandId, platform, env)
  const child = spawnImpl(spec.executable, spec.args, { cwd: root, shell: false, windowsHide: true,
    env: environment(env), stdio: ['ignore', 'pipe', 'pipe'] })
  let output = '', truncated = false, timedOut = false, settled = false, stopping = false, forceTimer
  const decoders = [new StringDecoder('utf8'), new StringDecoder('utf8')]
  function append(value) {
    const clean = value.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '')
    if (output.length + clean.length > MAX_OUTPUT) truncated = true
    output = (output + clean).slice(0, MAX_OUTPUT)
    onOutput({ output, truncated })
  }
  const stdout = chunk => append(decoders[0].write(Buffer.from(chunk)))
  const stderr = chunk => append(decoders[1].write(Buffer.from(chunk)))
  child.stdout?.on('data', stdout)
  child.stderr?.on('data', stderr)
  return await new Promise(resolve => {
    const finish = (status, exitCode, error = '') => {
      if (settled) return
      for (const decoder of decoders) append(decoder.end())
      settled = true
      clearTimeout(timer); clearTimeout(forceTimer)
      signal?.removeEventListener('abort', abort)
      child.stdout?.off('data', stdout); child.stderr?.off('data', stderr)
      resolve({ status, exitCode, error, output, truncated })
    }
    const stop = () => {
      if (stopping || settled) return
      stopping = true
      try { child.kill() } catch { /* It may already have exited. */ }
      // Descendants can keep stdout open or ignore termination. Stop waiting;
      // the UI explicitly warns that they may continue running.
      forceTimer = setTimeout(() => {
        child.stdout?.destroy(); child.stderr?.destroy(); child.unref?.()
        finish(signal?.aborted ? 'cancelled' : 'error', null,
          signal?.aborted ? 'توقف درخواست شد؛ فرایندهای فرزند ممکن است ادامه دهند.' : 'مهلت فرمان تمام شد؛ فرایندهای فرزند ممکن است ادامه دهند.')
      }, 2500)
      forceTimer.unref?.()
    }
    const abort = () => stop()
    const timer = setTimeout(() => { timedOut = true; stop() }, timeoutMs)
    timer.unref?.()
    if (signal?.aborted) abort()
    else signal?.addEventListener('abort', abort, { once: true })
    child.once('error', () => finish(signal?.aborted ? 'cancelled' : 'error', null,
      signal?.aborted ? 'توقف درخواست شد؛ فرایندهای فرزند ممکن است ادامه دهند.' : 'اجرای npm ممکن نشد؛ نصب Node.js و npm را بررسی کنید.'))
    child.once('close', (code) => {
      if (signal?.aborted) return finish('cancelled', code, 'توقف درخواست شد؛ فرایندهای فرزند ممکن است ادامه دهند.')
      if (timedOut) return finish('error', code, 'مهلت فرمان تمام شد؛ فرایندهای فرزند ممکن است ادامه دهند.')
      return finish(code === 0 ? 'done' : 'error', code, code === 0 ? '' : 'فرمان با خطا پایان یافت؛ خروجی را بررسی کنید.')
    })
  })
}
