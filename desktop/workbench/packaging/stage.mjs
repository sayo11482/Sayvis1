import path from 'node:path'
import { constants, promises as fs } from 'node:fs'

// Stage only the app runtime. Never copy the project root, node_modules,
// personal files, tests, lockfile, or a developer's environment/configuration.
export const RUNTIME_FILES = Object.freeze([
  'core/catalog.mjs', 'core/company.mjs', 'core/legacy.mjs', 'core/model-download.mjs', 'core/project-agent.mjs', 'core/project-commands.mjs', 'core/project-files.mjs', 'core/providers.mjs', 'core/router.mjs', 'core/skills.mjs',
  'core/store.mjs', 'core/workspace.mjs', 'electron/main.cjs', 'electron/preload.cjs',
  'THIRD-PARTY-NOTICES.md',
])
export const RUNTIME_TREES = Object.freeze(['dist', 'licenses'])

async function copyWithoutLinks(source, target) {
  const info = await fs.lstat(source)
  if (info.isSymbolicLink()) throw new Error('Packaging refuses symbolic links in runtime files.')
  if (info.isDirectory()) {
    await fs.mkdir(target, { recursive: true })
    for (const name of await fs.readdir(source)) await copyWithoutLinks(path.join(source, name), path.join(target, name))
  } else if (info.isFile()) {
    await fs.mkdir(path.dirname(target), { recursive: true })
    await fs.copyFile(source, target, constants.COPYFILE_EXCL)
  } else throw new Error('Packaging accepts regular files and directories only.')
}

/** Stage into an already-created empty directory; no existing output is replaced. */
export async function prepareStage(root, stage) {
  if ((await fs.readdir(stage)).length) throw new Error('The staging directory must be empty.')
  const source = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'))
  const electronVersion = source.devDependencies?.electron
  if (source.name !== 'sayvis-windows-workbench' || source.productName !== 'SAYVIS Workbench' ||
      source.main !== 'electron/main.cjs' || source.type !== 'module' ||
      typeof source.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(source.version) ||
      typeof electronVersion !== 'string' || !/^\d+\.\d+\.\d+$/.test(electronVersion)) {
    throw new Error('Unexpected application manifest; refusing to package.')
  }
  // No scripts, build-time dependencies, secrets or other arbitrary metadata.
  const manifest = { name: source.name, productName: source.productName, version: source.version,
    description: source.description, type: 'module', main: 'electron/main.cjs' }
  await fs.writeFile(path.join(stage, 'package.json'), JSON.stringify(manifest, null, 2), { flag: 'wx' })
  for (const item of [...RUNTIME_FILES, ...RUNTIME_TREES]) {
    await copyWithoutLinks(path.join(root, item), path.join(stage, item))
  }
  return { manifest, electronVersion }
}
