import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// The browser only calls /api on the current origin. This proxy runs server-side.
const proxy = { '/api': { target: 'http://127.0.0.1:8000', changeOrigin: false } }
const allowedHosts = ['.e2b.app', 'localhost', '127.0.0.1']

export default defineConfig({
  plugins: [react()],
  server: { host: '0.0.0.0', allowedHosts, proxy },
  preview: { host: '0.0.0.0', allowedHosts, proxy },
})
