import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Browser requests remain same-origin; these targets are used only by Vite on
// the server. Preview documents must keep their backend CSP/security headers.
const backend = { target: 'http://127.0.0.1:8000', changeOrigin: false }
const proxy = { '/api': backend, '/studio-preview': backend }
const allowedHosts = ['.e2b.app', 'localhost', '127.0.0.1']

export default defineConfig({
  plugins: [react()],
  server: { host: '0.0.0.0', allowedHosts, proxy },
  preview: { host: '0.0.0.0', allowedHosts, proxy },
})
