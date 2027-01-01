// Новые инструменты: коды, схемы, база знаний, второй проект.
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createMcp } from '../src/server.ts'

const here = resolve(import.meta.dirname, '../..'), dir = process.env.PLAN_APP ?? ['plan-app', 'retail-agent-hub-plan'].map((d) => join(here, d)).find(existsSync)
test('новые инструменты и второй проект', { skip: !dir && 'рядом нет приложения' }, async (t) => {
  const { createApp } = await import(join(dir!, 'src/http.ts')), { openDb } = await import(join(dir!, 'src/db.ts')), users = JSON.parse(readFileSync(join(dir!, 'config/users.example.json'), 'utf8')), tmp = mkdtempSync(join(tmpdir(), 'mcp-'))
  const app = createApp({ root: dir, port: 0, host: '', publicUrl: 'http://plan.test', mcpUrl: 'http://mcp.test/mcp', dbPath: join(tmp, 'plan.db'), hubDir: join(tmp, 'hub'), gitPush: false, usersFile: '' } as any, openDb(join(tmp, 'plan.db')), users)
  const listen = (s: any) => new Promise<string>((r) => s.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${(s.address() as AddressInfo).port}`))), plan = await listen(app.server), mcp = createMcp(plan), url = new URL(`${await listen(mcp)}/mcp`)
  t.after(async () => { mcp.closeAllConnections(); mcp.close(); app.server.closeAllConnections(); await app.close(); rmSync(tmp, { recursive: true, force: true }) })
  const connect = async (user: string) => { const c = new Client({ name: 'test', version: '1' }); await c.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: { authorization: `Bearer ${app.auth.addToken(user)}` } } })); return c }
  const run = async (c: Client, name: string, args = {}) => { const r: any = await c.callTool({ name, arguments: args }); let v = r.content[0].text; try { v = JSON.parse(v) } catch {} return { error: !!r.isError, v } }
  const m = await connect('agent-maxim'), node = { id: 'a', kind: 'step', title: 'Взять', screens: [], x: 0, y: 0, w: 100, h: 50 }
  const made = await run(m, 'propose_scheme', { process: 'А1', why: 'первая', scheme: { title: 'Запись', sheets: [{ title: 'Как будет', w: 300, h: 100, nodes: [node], edges: [] }], notes: [] } })
  assert.equal(made.error, false, JSON.stringify(made.v)); assert.equal(made.v.status, 'draft')
  assert.equal((await run(m, 'get_scheme', { process: 'А1' })).error, true)
  assert.match(JSON.stringify((await run(m, 'get_articles', { q: 'BPMN' })).v), /Кружок/)
  assert.equal((await run(m, 'get_parts')).v.parts.length, 0)
  assert.equal((await run(m, 'get_code', { code: '№999-п1' })).error, true)
  // второй проект с другими людьми: чужое закрыто, своё открыто
  app.people.create(app.people.members('main').find((x: any) => x.id === 'maxim'), { id: 'clinic', title: 'Клиника' }); app.openSpace('clinic')
  const added = app.people.add('clinic', { id: 'olga', name: 'Ольга', kind: 'architect', role: 'Врач' })
  const o = await connect(`agent-${added.user.id}`)
  assert.deepEqual((await run(o, 'list_projects', { project: 'clinic' })).v.map((x: any) => x.id), ['clinic'])
  assert.equal((await run(o, 'list_screens', { project: 'main' })).error, true); assert.equal((await run(o, 'list_screens')).v.count, 0); assert.equal((await run(o, 'list_screens', { project: 'clinic' })).v.count, 0)
  assert.equal((await run(await connect('agent-vitaly'), 'list_screens', { project: 'clinic' })).error, true)
  assert.equal((await run(o, 'list_screens', { project: '../api' })).error, true)
})
