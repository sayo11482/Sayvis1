// Structural checks for the repository's adapted, text-only developer skills.
// These checks do not prove that a particular agent automatically discovers them
// or that upstream recommendations are correct or safe.
import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { promises as fs } from 'node:fs'
import { fileURLToPath } from 'node:url'

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const skillsRoot = path.join(repository, '.agents', 'skills')
const sources = {
  'sayvis-react-best-practices': ['vercel-labs/agent-skills', '063bee94c3f4df8453406c830b0a7df0f2860278', 'MIT'],
  'sayvis-webapp-testing': ['github/awesome-copilot', '7568a482ce2df38f8965ab5336a3220db796a4ba', 'MIT'],
  'sayvis-web-design-reviewer': ['github/awesome-copilot', '7568a482ce2df38f8965ab5336a3220db796a4ba', 'MIT'],
  'sayvis-android-testing': ['android/skills', 'bac232fd02b0855df9275281a2a7a47643768719', 'Apache-2.0'],
  'sayvis-fastapi-router': ['microsoft/skills', '903dc62b1e4c833235b54db918a9a51cb6d3cc8f', 'MIT'],
  'sayvis-pytest-testing': ['github/awesome-copilot', '7568a482ce2df38f8965ab5336a3220db796a4ba', 'MIT'],
}

async function filesWithin(directory) {
  const result = []
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    const absolute = path.join(directory, entry.name)
    assert.equal(entry.isSymbolicLink(), false, `Symlink in skill: ${absolute}`)
    if (entry.isDirectory()) result.push(...await filesWithin(absolute))
    else {
      assert.equal(entry.isFile(), true, `Non-regular skill file: ${absolute}`)
      assert.ok(entry.name.endsWith('.md') || entry.name === 'LICENSE.txt', `Unexpected executable/asset: ${absolute}`)
      result.push(absolute)
    }
  }
  return result
}

function field(frontmatter, key) {
  const match = frontmatter.match(new RegExp(`^${key}:\\s*(.+)$`, 'm'))
  return match?.[1].trim() || ''
}

test('adapted skills retain traceable source metadata, licenses, and valid local references', async t => {
  const readme = await fs.readFile(path.join(skillsRoot, 'README.md'), 'utf8')
  const folders = (await fs.readdir(skillsRoot, { withFileTypes: true })).filter(item => item.isDirectory()).map(item => item.name).sort()
  assert.deepEqual(folders, Object.keys(sources).sort())
  for (const [name, [source, commit, license]] of Object.entries(sources)) {
    await t.test(name, async () => {
      const directory = path.join(skillsRoot, name)
      const entry = await fs.readFile(path.join(directory, 'SKILL.md'), 'utf8')
      const parts = entry.split(/^---\s*$/m)
      assert.ok(parts.length >= 3 && !parts[0].trim(), 'Missing YAML frontmatter')
      const frontmatter = parts[1]
      assert.equal(field(frontmatter, 'name'), name)
      assert.ok(field(frontmatter, 'description').length > 0)
      assert.equal(field(frontmatter, 'license'), license)
      assert.equal(field(frontmatter, '  source'), source)
      assert.equal(field(frontmatter, '  source-commit'), commit)
      assert.match(entry, /adapt(?:ation|ed)/i)
      assert.ok(readme.includes(name) && readme.includes(`https://github.com/${source}/tree/${commit}/`))
      assert.ok((await fs.readFile(path.join(directory, 'LICENSE.txt'), 'utf8')).length > 500)
      for (const file of await filesWithin(directory)) {
        if (!file.endsWith('.md')) continue
        const text = await fs.readFile(file, 'utf8')
        for (const match of text.matchAll(/\]\(([^\s)]+)(?:\s+[^)]*)?\)/g)) {
          const target = match[1].split('#')[0]
          if (!target || /^(?:https?:|mailto:)/i.test(target)) continue
          assert.ok(!path.isAbsolute(target), `Absolute reference in ${file}: ${target}`)
          const resolved = path.resolve(path.dirname(file), target)
          const relative = path.relative(directory, resolved)
          assert.ok(relative && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative), `Reference escapes skill: ${target}`)
          assert.ok((await fs.stat(resolved)).isFile(), `Missing reference in ${file}: ${target}`)
        }
      }
    })
  }
})
