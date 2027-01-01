// Кусочки прототипа через MCP с настоящим приложением и его службой сборки.
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, before, test } from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createMcp } from '../src/server.ts'

const here = resolve(import.meta.dirname, '../..')
const dir = process.env.PLAN_APP ?? ['plan-app', 'retail-agent-hub-plan'].map((d) => join(here, d)).find(existsSync)
const skip = !dir && 'рядом нет приложения'
const tmp = mkdtempSync(join(tmpdir(), 'mcp-pieces-'))
let kit: any, s: any, service: any, mcp: any, m: Client, v: Client, url: URL
const sent: string[] = []
const run = async (c: Client, name: string, args = {}) => {
  const r: any = await c.callTool({ name, arguments: args })
  let v = r.content[0].text
  try { v = JSON.parse(v) } catch {}
  return { error: !!r.isError, v, text: r.content.map((x: any) => x.text).join('\n'), last: r.content.at(-1).text }
}
before(async () => {
  if (skip) return
  kit = await import(join(dir!, 'test/pieces.ts'))
  service = await kit.builder(join(tmp, 'b.sock'))
  s = await kit.site(join(tmp, 'hub'), join(tmp, 'plan.db'), { buildSocket: join(tmp, 'b.sock') })
  await s.screens()
  s.app.server.on('request', (q: any) => sent.push(`${q.method} ${decodeURIComponent(q.url)}`))
  mcp = createMcp(s.base)
  await new Promise<void>((r) => mcp.listen(0, '127.0.0.1', r))
  url = new URL(`http://127.0.0.1:${(mcp.address() as AddressInfo).port}/mcp`)
  const connect = async (user: string) => { const c = new Client({ name: 'test', version: '1' }); await c.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: { authorization: `Bearer ${s.app.auth.addToken(user)}` } } })); return c }
  m = await connect('agent-maxim'); v = await connect('agent-vitaly')
})
after(async () => {
  if (skip) return
  service.kill(); mcp.closeAllConnections(); mcp.close(); s.app.server.closeAllConnections(); await s.app.close(); rmSync(tmp, { recursive: true, force: true })
})

test('новые кусочки: вместе с ТЗ, общие только у агента Максима', { skip }, async () => {
  const kitN = (await run(m, 'get_piece', { id: 'ui-kit' })).v.latest_n
  assert.equal((await run(m, 'put_piece', { id: 'ui-kit', base_n: kitN, files: kit.piece('ui-kit') })).error, false)
  assert.match((await run(v, 'put_piece', { id: 'data', base_n: 0, files: kit.piece('data') })).text, /Общие кусочки app и data меняют архитектор, менеджер/)
  for (const id of ['data', 'app']) assert.equal((await run(m, 'put_piece', { id, base_n: 0, files: kit.piece(id) })).error, false)
  for (const id of ['32', '34', '129']) {
    const r = await run(v, 'put_piece', { id, base_n: (await run(v, 'get_piece', { id })).v.latest_n, files: kit.piece(id), spec: { goal: `Цель ${id}` }, why: 'Первый кусочек' })
    assert.equal(r.error, false, r.text)
    assert.equal(r.v.needs_spec, undefined)
  }
  assert.equal(s.app.core.getScreen('34').proposal.spec.goal, 'Цель 34')
})

test('правка одного текста: прочитан только один файл одного экрана', { skip }, async () => {
  const list = await run(v, 'get_piece')
  assert.match(list.text, /34 \| Выдача и оплата \| orders \| ждёт согласования/)
  assert.match(list.text, /41 \| Отмена заказа \| - \| нет/)
  assert.match((await run(v, 'get_piece', { process: 'П1-И5' })).text, /34 \|[^\n]*П1-И5/)
  sent.length = 0
  const p = await run(v, 'get_piece', { id: '34' })
  const f = await run(v, 'get_piece', { id: '34', file: 'screen.tsx' })
  assert.equal(f.last, kit.piece('34')['screen.tsx'])
  const r = await run(v, 'edit_piece', { id: '34', base_n: p.v.latest_n, edits: [{ file: 'screen.tsx', old: 'Заказ уже оплачен', new: 'Оплата получена' }], why: 'Короче' })
  assert.equal(r.error, false, r.text)
  assert.deepEqual(r.v.changed_files, ['screen.tsx'])
  assert.deepEqual(sent.filter((x) => !x.endsWith('/api/me')), ['GET /api/screens/34/piece', 'GET /api/screens/34/piece?file=screen.tsx', 'POST /api/screens/34/piece'])
  assert.ok(p.text.length + f.text.length + r.text.length < 3500, String(p.text.length + f.text.length + r.text.length))
  assert.match((await run(v, 'edit_piece', { id: '34', base_n: p.v.latest_n, edits: [{ file: 'screen.tsx', old: 'Депозит', new: 'x' }] })).text, /Прочитайте кусочек заново/)
})

test('запрет называет файл, строку и что делать; dry_run ничего не сохраняет', { skip }, async () => {
  const n = (await run(v, 'get_piece', { id: '32' })).v.latest_n
  const bad = await run(v, 'edit_piece', { id: '32', base_n: n, edits: [{ file: 'screen.tsx', old: '<p>Заказов пока нет</p>', new: "<p style={{ top: 1 }}>x</p>" }], dry_run: true })
  assert.equal(bad.error, true)
  assert.match(bad.text, /screen\.tsx:6 Свой style запрещён\. Берите компонент/)
  assert.equal((await run(v, 'edit_piece', { id: '32', base_n: n, edits: [{ file: 'screen.tsx', old: 'Заказов пока нет', new: 'Пусто' }], dry_run: true })).v.ok, true)
  assert.equal((await run(v, 'get_piece', { id: '32' })).v.latest_n, n)
})

test('сборка, просмотр предложения и проверка', { skip }, async () => {
  const b = await run(v, 'build_prototype')
  assert.equal(b.error, false, b.text)
  assert.deepEqual([b.v.build, b.v.screens, b.v.not_accepted], [1, 3, 3])
  assert.match(b.v.url, /#\/play\//)
  const file = new URL(b.v.download_url)
  assert.equal((await fetch(s.base + file.pathname + file.search)).status, 200)
  assert.equal((await run(v, 'build_prototype', { check: '34' })).v.ok, true)
  assert.equal(s.app.builds.list().length, 1)
  assert.match((await run(v, 'build_prototype', { draft: '41' })).text, /ещё нет кусочка/)
})

test('компоненты UI kit: список и один подробно', { skip }, async () => {
  const all = await run(v, 'get_ui_kit', { components: true })
  assert.match(all.text, /Button .*kind\?/)
  assert.match(all.text, /Классы: .*grow/)
  assert.doesNotMatch(all.text, /return <button/)
  assert.match((await run(v, 'get_ui_kit', { name: 'Button' })).v.code, /return <button/)
  assert.equal((await run(v, 'get_ui_kit')).error, false)
})

test('процесс: прочитать схему, написать о шаге, ответить', { skip }, async () => {
  assert.match((await run(v, 'get_process')).text, /Схем пока нет/)
  const { readSchemes } = await import(join(dir!, 'src/penpot.ts')), { penpot, process1 } = await import(join(dir!, 'test/penpot.ts'))
  s.app.processes.save(readSchemes(penpot({ 'П1. Заказ': process1() })).schemes)
  assert.match((await run(v, 'get_process')).text, /^П1\. Заказ, шагов: 3$/)
  assert.match((await run(v, 'get_process', { id: 'П1' })).text, /П1-И5 \| Выдача и оплата \| №34/)
  const n = await run(v, 'add_note', { scheme: { process: 'П1', step: 'П1-И5' }, text: 'Виден ли депозит? @Агент Максима' })
  assert.equal(n.error, false, n.text)
  assert.match(n.v.link, /#\/schemes\//)
  assert.match((await run(m, 'get_mentions')).text, /#\/schemes\//)
  assert.equal((await run(m, 'add_note', { id: 'общие', reply_to: n.v.note_id, text: 'Да' })).error, false)
  assert.match((await run(v, 'get_process', { id: 'П1' })).text, new RegExp(`note_id ${n.v.note_id}, шаг «Выдача и оплата»`))
  assert.match((await run(v, 'get_process', { id: 'П1' })).text, /Экраны процесса: 4, в прототипе 3[\s\S]*41 \| Отмена заказа \| нет[\s\S]*Запуск процесса: http\S+p-/)
  const go = await run(m, 'build_prototype', { process: 'П1' })
  assert.equal(go.error, false, go.text)
  assert.deepEqual([go.v.process, go.v.missing], ['П1', ['41']])
  assert.match(go.v.process_url, /#\/schemes\/%D0%9F1\/p-$/)
  // область и стрелка: координаты из get_process
  assert.equal((await run(v, 'add_note', { scheme: { process: 'П1', x: 300, y: 450, w: 80, h: 40 }, text: 'Пустое место' })).v.scheme.kind, 'area')
  assert.equal((await run(v, 'add_note', { scheme: { process: 'П1', step: 'Заказы', to: { step: 'Отмена' } }, text: 'Сюда' })).v.scheme.kind, 'arrow')
  assert.match((await run(m, 'get_process', { id: 'П1' })).text, /область на листе «Как будет»: x 300, y 450[\s\S]*стрелка от «Заказы» к «Отмена»/)
  assert.match((await run(v, 'add_note', { text: 'x' })).text, /Укажите id экрана или scheme/)
  assert.match((await run(v, 'add_note', { scheme: { process: 'П1', step: 'нет' }, text: 'x' })).text, /Такого блока/)
})

test('блок: часы и проверка сдвига', { skip }, async () => {
  const add = await run(m, 'update_plan', { ops: [{ op: 'add', title: 'Касса', gives: 'Продаёт', hours: 21 }, { op: 'add', title: 'Заказы', gives: 'Ведёт заказы', hours: 21 }] })
  assert.equal(add.error, false, add.text)
  const p = (await run(m, 'get_plan')).v, a = p.stages.find((x: any) => x.title === 'Касса')
  assert.equal(a.work.hours, 21)
  assert.ok(p.project.launch)
  const dry = await run(m, 'update_plan', { ops: [{ op: 'set', stage_id: a.stage_id, spent: 5, left: 60 }], base_v: p.v, dry_run: true })
  assert.equal(dry.v.saved, false)
  assert.ok(dry.v.shift.launch.days > 0)
  assert.match((await run(m, 'update_plan', { ops: [{ op: 'set', stage_id: a.stage_id, left: 1 }], base_v: p.v - 1 })).text, /План успели изменить/)
})

test('описания инструментов не разрослись', { skip }, async () => {
  const size = JSON.stringify((await v.listTools()).tools).length
  // было 52 000 на 42 инструмента, стало на десять больше
  assert.ok(size < 58_000, String(size))
})
