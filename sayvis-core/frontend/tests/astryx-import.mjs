// Check Astryx's component subpath and compiled CSS in an isolated fixture.
// The real SAYVIS authentication and conference controls have separate UI tests.
import assert from 'node:assert/strict'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Button } from '@astryxdesign/core/Button'
import { build } from 'vite'

const html = renderToStaticMarkup(React.createElement(Button, { label: 'ادامه', variant: 'primary' }))
assert.match(html, /^<button\b/)
assert.match(html, /ادامه/)
assert.match(html, /astryx-button/)

// Use the project's Vite config and an in-memory entry to exercise the
// published stylesheet independently of the application's own overrides.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const entry = resolve(root, 'tests/astryx-virtual-entry.js')
const schemeModule = '\0virtual:astryx-test-scheme.css'
const result = await build({
  configFile: resolve(root, 'vite.config.ts'),
  root,
  publicDir: false,
  logLevel: 'silent',
  plugins: [{
    name: 'astryx-smoke-entry',
    resolveId(id) {
      if (id === entry) return id
      if (id === 'virtual:astryx-test-scheme.css') return schemeModule
    },
    load(id) {
      if (id === schemeModule) return ':root { color-scheme: dark; }'
      if (id === entry) return `
        import React, { useState } from 'react'
        import { createRoot } from 'react-dom/client'
        import { Button } from '@astryxdesign/core/Button'
        import '@astryxdesign/core/astryx.css'
        import 'virtual:astryx-test-scheme.css'
        function Example() {
          const [clicked, setClicked] = useState(false)
          return React.createElement(Button, {
            label: clicked ? 'کلیک شد' : 'ادامه',
            variant: 'primary',
            onClick: () => setClicked(true),
          })
        }
        createRoot(document.getElementById('root')).render(React.createElement(Example))
      `
    },
  }],
  build: { write: false, rollupOptions: { input: entry } },
})
const outputs = (Array.isArray(result) ? result : [result]).flatMap(bundle => bundle.output)
const modules = outputs.filter(output => output.type === 'chunk').flatMap(output => Object.keys(output.modules))
const js = outputs.find(output => output.type === 'chunk' && output.isEntry)
const css = outputs.find(output => output.type === 'asset' && output.fileName.endsWith('.css'))
assert.ok(js && css, 'Vite must produce JS and CSS')
assert.ok(modules.some(id => id.includes('/@astryxdesign/core/dist/Button/')), 'Button must be bundled')
const cssText = String(css.source)
assert.ok(cssText.includes('astryx-base'), 'Astryx CSS must be bundled')
// If Lightning CSS lowers light-dark(), its toggles must be initialized at
// the root; otherwise both fallback colors are concatenated into an invalid color.
if (cssText.includes('var(--lightningcss-light,')) {
  assert.match(cssText, /:root\s*\{[^}]*--lightningcss-light:/)
  assert.match(cssText, /:root\s*\{[^}]*--lightningcss-dark:/)
}
console.log('PASS: Astryx Button subpath import, React rendering, and Vite CSS/JS bundling')

// Optional real-browser check; all requests are fulfilled from build output.
// Install a compatible Chromium separately and set PLAYWRIGHT_CHROMIUM_PATH.
if (process.env.PLAYWRIGHT_CHROMIUM_PATH) {
  const { chromium } = await import('playwright-core')
  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  })
  try {
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    const assets = new Map(outputs.map(output => [`/${output.fileName}`, output]))
    const pageHtml = `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><link rel="stylesheet" href="/${css.fileName}"></head><body><div id="root"></div><script type="module" src="/${js.fileName}"></script></body></html>`
    await page.route('**/*', route => {
      const path = new URL(route.request().url()).pathname
      if (path === '/') return route.fulfill({ contentType: 'text/html', body: pageHtml })
      if (path === '/favicon.ico') return route.fulfill({ status: 204 })
      const asset = assets.get(path)
      if (!asset) { errors.push(`Unexpected request: ${path}`); return route.abort() }
      const contentType = path.endsWith('.js') ? 'text/javascript' : path.endsWith('.css') ? 'text/css' : 'application/octet-stream'
      const body = asset.type === 'chunk' ? asset.code : asset.source
      return route.fulfill({ contentType, body: typeof body === 'string' ? body : Buffer.from(body) })
    })
    await page.goto('http://astryx-smoke.invalid/', { waitUntil: 'networkidle' })
    const button = page.getByRole('button', { name: 'ادامه' })
    await button.waitFor()
    const style = await button.evaluate(element => ({
      display: getComputedStyle(element).display,
      background: getComputedStyle(element).backgroundColor,
      direction: getComputedStyle(element).direction,
    }))
    assert.equal(style.direction, 'rtl')
    assert.match(style.display, /flex/)
    assert.notEqual(style.background, 'rgba(0, 0, 0, 0)', 'primary button needs a resolved background color')
    await button.click()
    await page.getByRole('button', { name: 'کلیک شد' }).waitFor()
    assert.deepEqual(errors, [])
    console.log('PASS: Chromium renders the styled RTL Button and handles a click')
  } finally {
    await browser.close()
  }
}
