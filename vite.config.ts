import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      // The Bedrock SDK's SigV4 signing path imports Node's `assert`. Vite
      // replaces it with a non-callable stub in the browser, so every signed
      // request would fail at signing time with a misleading error that reads
      // like a credentials problem. See src/shims/assert.ts.
      assert: fileURLToPath(new URL('./src/shims/assert.ts', import.meta.url)),
    },
  },
})
