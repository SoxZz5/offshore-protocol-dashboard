import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    port: 4326,
    host: true,
    strictPort: true,
    // Windows + cross-mount file edits don't always fire native fsevents,
    // so use polling-based file watching for reliable HMR.
    watch: { usePolling: true, interval: 500 },
  },
})
