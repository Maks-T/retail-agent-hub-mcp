import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createMcp } from './server.ts'

const env = process.env.MCP_ENV ?? join(resolve(import.meta.dirname, '..'), '.env')
if (existsSync(env)) process.loadEnvFile(env)
const port = Number(process.env.PORT ?? 8791)
const host = process.env.HOST ?? '127.0.0.1'
const plan = process.env.PLAN_URL ?? 'http://127.0.0.1:8790'
const server = createMcp(plan)
server.listen(port, host, () => console.log(`MCP: http://${host}:${port}/mcp, приложение ${plan}`))
for (const s of ['SIGTERM', 'SIGINT'] as const) process.once(s, () => { server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 5000).unref() })
