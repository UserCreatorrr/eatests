import { defineConfig } from 'vitest/config'
import path from 'path'

export default defineConfig({
  resolve: { alias: { '@': path.resolve(__dirname) } },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    // Los tests de registro dan por hecho el alta abierta; los de invitación la cierran.
    env: { OPEN_REGISTRATION: 'true' },
  },
})
