import http from 'node:http'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'
import { promises as fs } from 'node:fs'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { WorkspaceStore } from '../core/store.mjs'
import { ProviderRegistry } from '../core/providers.mjs'
import { Workspace } from '../core/workspace.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DIST = path.join(ROOT, 'dist')
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.ttf': 'font/ttf', '.txt': 'text/plain; charset=utf-8' }

function sameToken(actual, expected) {
  if (typeof actual !== 'string') return false
  const a = Buffer.from(actual), b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

async function readBody(req, limit = 140000) {
  let size = 0
  const pieces = []
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) throw new Error('درخواست بیش از حد بزرگ است.')
    pieces.push(chunk)
  }
  try { return JSON.parse(Buffer.concat(pieces).toString('utf8')) }
  catch { throw new Error('درخواست معتبر نیست.') }
}

function send(res, code, value) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(value))
}

export async function createPreviewServer({ dataDir, dist = DIST } = {}) {
  const directory = dataDir || await fs.mkdtemp(path.join(os.tmpdir(), 'sayvis-windows-preview-'))
  const workspace = await new Workspace({ store: new WorkspaceStore(path.join(directory, 'workbench.json')),
    registry: new ProviderRegistry({ env: {} }), preview: true }).init()
  const token = randomBytes(32).toString('base64url')
  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
    try {
      const url = new URL(req.url, 'http://local.invalid')
      if (url.pathname === '/api/call') {
        if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'روش نامعتبر است.' })
        let origin
        try { origin = new URL(req.headers.origin || '') } catch { return send(res, 403, { ok: false, error: 'مبدأ نامعتبر است.' }) }
        if (origin.host !== req.headers.host || !sameToken(req.headers['x-sayvis-token'], token)) return send(res, 403, { ok: false, error: 'مبدأ یا نشست نامعتبر است.' })
        if (!(req.headers['content-type'] || '').toLowerCase().startsWith('application/json')) return send(res, 415, { ok: false, error: 'نوع درخواست نامعتبر است.' })
        const input = await readBody(req)
        try { return send(res, 200, { ok: true, data: await workspace.dispatch(input.method, input.payload || {}) }) }
        catch (error) { return send(res, 400, { ok: false, error: error?.message || 'عملیات ناموفق بود.' }) }
      }
      if (req.method !== 'GET') return send(res, 405, { ok: false, error: 'روش نامعتبر است.' })
      let name = decodeURIComponent(url.pathname)
      if (name === '/') name = '/index.html'
      const target = path.resolve(dist, `.${name}`)
      if (!target.startsWith(path.resolve(dist) + path.sep)) return send(res, 404, { ok: false, error: 'پیدا نشد.' })
      let content = await fs.readFile(target)
      if (target.endsWith(`${path.sep}index.html`)) {
        content = Buffer.from(content.toString('utf8').replace('</head>', `<meta name="sayvis-preview-token" content="${token}"></head>`))
      }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(target)] || 'application/octet-stream', 'Cache-Control': 'no-store' })
      res.end(content)
    } catch { if (!res.headersSent) send(res, 404, { ok: false, error: 'پیدا نشد یا درخواست نامعتبر بود.' }); else res.end() }
  })
  return { server, workspace, directory, token, async close() {
    await workspace.close()
    if (server.listening) await new Promise(resolve => server.close(resolve))
    if (!dataDir) await fs.rm(directory, { recursive: true, force: true })
  } }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const preview = await createPreviewServer()
  const port = Number(process.env.PORT || 8028)
  preview.server.listen(port, '0.0.0.0', () => console.log(`SAYVIS Windows preview listening on port ${port}; model and hardware access disabled.`))
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { void preview.close().finally(() => process.exit(0)) })
}
