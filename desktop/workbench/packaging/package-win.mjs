// Build a portable Windows x64 folder without touching previous output or the
// old SAYVIS installation. Only an explicit runtime allowlist is staged.
import os from 'node:os'
import path from 'node:path'
import { promises as fs } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { packager } from '@electron/packager'
import { prepareStage } from './stage.mjs'

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/** `electronZipDir` is injectable for an offline synthetic-binary test. */
export async function packageWindows({ root = DEFAULT_ROOT, electronZipDir, quiet = false } = {}) {
  const release = path.join(root, 'release')
  await fs.mkdir(release, { recursive: true })
  const output = await fs.mkdtemp(path.join(release, 'windows-'))
  const stage = await fs.mkdtemp(path.join(os.tmpdir(), 'sayvis-windows-stage-'))
  let completed = false
  try {
    const { manifest, electronVersion } = await prepareStage(root, stage)
    const paths = await packager({
      dir: stage, out: output, name: manifest.productName, executableName: manifest.productName,
      platform: 'win32', arch: 'x64', electronVersion, appVersion: manifest.version,
      win32metadata: { CompanyName: 'SAYVIS' }, appBundleId: 'ai.sayvis.workbench',
      asar: false, prune: false, overwrite: false, quiet,
      ...(electronZipDir ? { electronZipDir } : {}),
    })
    if (paths.length !== 1) throw new Error('No new Windows bundle was created.')
    completed = true
    return paths[0]
  } finally {
    await fs.rm(stage, { recursive: true, force: true })
    // Only remove the empty, uniquely-created output directory if packaging failed.
    if (!completed) await fs.rmdir(output).catch(() => {})
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await packageWindows()
  console.log(`Portable Windows bundle: ${result}`)
  console.log('Keep the entire folder together; this is not a signed installer.')
}
