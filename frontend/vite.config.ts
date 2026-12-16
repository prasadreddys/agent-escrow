import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id: string) {
          if (id.includes('@stellar/stellar-sdk')) return 'stellar'
          if (id.includes('@stellar/freighter-api')) return 'freighter'
          return undefined
        },
      },
    },
  },
})
