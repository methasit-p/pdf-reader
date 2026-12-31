import { cpSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

/** Copies the PDF.js font data, then tells the service worker which files make the app open offline. */
const offline = (): Plugin => ({
  name: 'offline',
  apply: 'build',
  closeBundle() {
    for (const dir of ['cmaps', 'standard_fonts']) cpSync(`node_modules/pdfjs-dist/${dir}`, `dist/pdfjs/${dir}`, { recursive: true })
    const files = ['./', 'icon.svg', 'manifest.webmanifest', ...readdirSync('dist/assets').map((f) => `assets/${f}`)]
    const sw = readFileSync('dist/sw.js', 'utf8')
    writeFileSync('dist/sw.js', sw.replace('/*FILES*/', files.map((f) => JSON.stringify(f)).join(',')).replace('VERSION', String(Date.now())))
  },
})

// Tablets without Google Play can have an older browser engine than a phone's Chrome.
export default defineConfig({
  base: './',
  plugins: [react(), offline()],
  build: { target: ['chrome87', 'safari14'], cssTarget: 'chrome87', chunkSizeWarningLimit: 900 },
})
