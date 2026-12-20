import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const contentDir = fileURLToPath(new URL('../content', import.meta.url))

// base './' keeps the build portable for GitHub Pages project sites (/battleviewer/).
export default defineConfig({
  base: './',
  plugins: [react()],
  resolve: { alias: { '@content': contentDir } },
  server: { fs: { allow: ['..'] } },
  test: { environment: 'node' },
})
