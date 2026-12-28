import { createServer } from 'vite'
import { spawn } from 'node:child_process'

const api = spawn(process.execPath, ['--watch', 'server/local.js'], { stdio: 'inherit' })
process.on('exit', () => api.kill())
api.on('exit', (code) => process.exit(code || 0))
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => process.exit(0))
const vite = await createServer()
await vite.listen()
vite.printUrls()
