// Проверяет MCP вместе с настоящим приложением. Путь к нему: PLAN_APP, по умолчанию соседняя папка.
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createMcp } from '../src/server.ts'

const here = resolve(import.meta.dirname, '../..')
const dir = process.env.PLAN_APP ?? ['plan-app', 'retail-agent-hub-plan'].map((d) => join(here, d)).find(existsSync)

test('агент проходит весь путь через MCP', { skip: !dir && 'рядом нет приложения' }, async (t) => {
  const { createApp } = await import(join(dir!, 'src/http.ts'))
  const { openDb } = await import(join(dir!, 'src/db.ts'))
  const users = JSON.parse(readFileSync(join(dir!, 'config/users.example.json'), 'utf8'))
  const tmp = mkdtempSync(join(tmpdir(), 'mcp-'))
  const cfg = { root: dir, port: 0, host: '', publicUrl: 'http://plan.test', mcpUrl: 'http://mcp.test/mcp', dbPath: '', hubDir: tmp, gitPush: false, usersFile: '' }
  const app = createApp(cfg, openDb(':memory:'), users)
  const listen = (s: any) => new Promise<string>((r) => s.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${(s.address() as AddressInfo).port}`)))
  const plan = await listen(app.server)
  const mcp = createMcp(plan)
  const url = new URL(`${await listen(mcp)}/mcp`)
  const connect = async (user: string) => {
    const c = new Client({ name: 'test', version: '1' })
    await c.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: { authorization: `Bearer ${app.auth.addToken(user)}` } } }))
    return c
  }
  const run = async (c: Client, name: string, args = {}) => {
    const r: any = await c.callTool({ name, arguments: args })
    let v = r.content[0].text
    try { v = JSON.parse(v) } catch {}
    return { error: !!r.isError, v, content: r.content }
  }
  t.after(async () => { mcp.closeAllConnections(); mcp.close(); app.server.closeAllConnections(); await app.close(); rmSync(tmp, { recursive: true, force: true }) })

  assert.equal((await fetch(url, { method: 'POST' })).status, 401)
  assert.equal((await fetch(url, { method: 'POST', headers: { authorization: `Bearer plan_${'x'.repeat(40)}` } })).status, 401)

  const v = await connect('agent-vitaly')
  const m = await connect('agent-maxim')
  const names = (await v.listTools()).tools.map((x) => x.name)
  assert.equal(names.length, 51)
  // все прежние инструменты на месте
  for (const x of ['get_guide', 'list_screens', 'get_screen', 'get_ui_kit', 'propose_spec', 'create_screen', 'add_note', 'get_piece', 'put_piece', 'edit_piece', 'build_prototype', 'publish_prototype', 'get_process', 'get_plan', 'update_plan', 'get_links', 'update_links', 'get_flow', 'list_issues', 'report_issue', 'update_issue', 'get_mentions', 'start_topic', 'get_topics', 'get_upload_link', 'export_spec', 'set_dev_status']) assert.ok(names.includes(x), x)
  assert.ok(!names.some((n) => /vote|accept|agree/.test(n)))

  assert.match((await run(v, 'get_guide')).v, /propose_spec/)
  const up = new URL((await run(v, 'get_upload_link')).v.url)
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
  const file: any = await (await fetch(`${plan}${up.pathname}${up.search}&name=a.png`, { method: 'PUT', body: png })).json()

  const made = await run(v, 'create_screen', { title: 'Отмена заказа', group: 'Заказы', goal: 'Закрыть заказ', phone_sha: file.sha })
  assert.equal(made.error, false, String(made.v))
  assert.equal((await run(v, 'list_screens', { q: 'отмена' })).v.count, 1)
  const s = await run(v, 'get_screen', { id: '№1', images: true })
  assert.equal(s.v.latest_n, 1)
  assert.equal(s.content.at(-1).type, 'image')
  // UI kit: рисунок принимается только с номером прочитанной редакции
  const admin = app.core.users.get('andrey')
  app.core.createScreen(admin, { id: 'ui-kit', title: 'UI kit', group: 'Общее', spec: { screen: ['Основной цвет #0a6cff'] }, phone_sha: file.sha })
  const kit = await run(v, 'get_ui_kit', { images: true })
  assert.equal(kit.v.accepted, false)
  // живая страница: загрузка, предложение, стили без вшитых шрифтов
  assert.match((await run(v, 'get_ui_kit', { code: true })).content.at(-1).text, /ещё нет/)
  const up2 = new URL((await run(v, 'get_upload_link')).v.url)
  const page: any = await (await fetch(`${plan}${up2.pathname}${up2.search}&name=kit.html`, { method: 'PUT', body: '<!doctype html><html><head><style>@font-face{src:url(data:font/woff2;base64,AAAA)}.btn{height:44px}</style></head></html>' })).json()
  assert.equal((await run(v, 'propose_spec', { id: 'ui-kit', base_n: 1, page_sha: page.sha, why: 'страница' })).error, false)
  const code = (await run(v, 'get_ui_kit', { code: true })).content.at(-1).text
  assert.ok(code.includes('.btn{height:44px}') && !code.includes('AAAA'), code)
  assert.equal(kit.content.at(-1).type, 'image')
  const blind = await run(v, 'create_screen', { title: 'Новый', group: 'Заказы', phone_sha: file.sha })
  assert.ok(blind.error && /get_ui_kit/.test(blind.v))
  assert.equal((await run(v, 'create_screen', { title: 'Новый', group: 'Заказы', phone_sha: file.sha, kit_n: 2 })).error, false)
  const p = await run(v, 'propose_spec', { id: '1', base_n: 1, why: 'Депозит', rules: ['Удержание не меняет кассу'] })
  assert.equal(p.v.n, 2)
  const stale = await run(v, 'propose_spec', { id: '1', base_n: 1, why: 'x', goal: 'y' })
  assert.ok(stale.error && /заново/.test(stale.v))
  assert.equal((await run(m, 'export_spec', { format: 'json' })).v.screens.length, 0)
  assert.ok((await run(m, 'set_dev_status', { id: '1', status: 'doing' })).error)
  app.core.vote(app.core.users.get('vitaly'), p.v.edition_id, 'yes'); app.core.vote(app.core.users.get('maxim'), p.v.edition_id, 'yes')
  assert.match((await run(m, 'export_spec', { format: 'md' })).v, /Удержание не меняет кассу/)
  assert.match((await run(m, 'export_spec', { format: 'zip' })).v.url, /^http:\/\/plan\.test\/api\/export\?format=zip/)
  assert.equal((await run(m, 'set_dev_status', { id: '1', status: 'doing' })).error, false)
  assert.ok((await run(v, 'set_dev_status', { id: '1', status: 'done' })).error)
  assert.equal((await run(v, 'add_note', { id: '1', text: 'Проверил', files: [file.sha] })).error, false)
  const asked = (await run(v, 'add_note', { id: '1', text: 'Что будет при возврате?', mark: { kind: 'ask' } })).v.note_id
  const found = (await run(m, 'list_questions', { id: '№1', kind: 'ask' })).v
  assert.deepEqual([found.marks.map((x: any) => x.note_id), found.marks[0].author, Array.isArray(found.spec_questions)], [[asked], 'agent-vitaly', true])
  assert.equal((await run(v, 'mark_note', { note_id: asked, mark: null })).error, false)
  assert.equal((await run(v, 'list_questions', { author: 'agent-vitaly' })).v.count, 0)
  assert.ok((await run(v, 'get_changes', { since: '2020-01-01' })).v.length >= 8)

  const poll = await run(v, 'create_poll', { id: '1', question: 'Какой?', options: ['А', 'Б'] })
  app.core.answerPoll(app.core.users.get('vitaly'), poll.v.poll_id, [1])
  assert.deepEqual((await run(v, 'get_screen', { id: '1' })).v.polls[0].votes[0].choices, [1])

  // связи: пробный запуск ничего не сохраняет, обратная сторона вычисляется
  const two = (await run(v, 'create_screen', { title: 'Чек', group: 'Заказы' })).v.id
  const lops = [{ op: 'add', from: two, action: 'Отменить', to: '1', source: 'both' }, { op: 'add', from: two, action: 'На кассу' }]
  assert.equal((await run(v, 'update_links', { ops: lops, dry_run: true })).v.changes.length, 2)
  assert.equal((await run(v, 'get_links')).v.count, 0)
  assert.equal((await run(v, 'update_links', { ops: lops })).v.saved, true)
  assert.equal((await run(v, 'get_screen', { id: '1' })).v.links.from[0].screen.id, two)
  assert.equal((await run(v, 'get_links', { id: `№${two}` })).v.links[1].to, null)
  assert.equal((await run(v, 'update_links', { ops: lops })).error, true)
  const gops = [{ op: 'add', title: 'Продажа', screens: ['1'] }, { op: 'add', title: 'Склад', screens: [two] }]
  assert.equal((await run(v, 'update_groups', { ops: gops, dry_run: true })).v.saved, false)
  const pair = (await run(v, 'list_screens')).v.screens.filter((x: any) => /^\d/.test(x.id)).slice(0, 2).map((x: any) => x.id)
  const topic = (await run(v, 'start_topic', { title: 'Общий вопрос', screens: pair, text: 'Как лучше?' })).v.topic_id
  assert.equal((await run(m, 'get_topics')).v[0].id, topic)
  assert.ok(!(await run(m, 'add_note', { id: pair[1], text: 'Так', reply_to: topic })).error)
  assert.equal((await run(m, 'update_topic', { topic_id: topic, draft: { text: 'Так', points: { [pair[0]]: { field: 'rules', text: 'Пункт' }, [pair[1]]: null } } })).v.saved_to_spec, false)
  const full = (await run(m, 'get_topics', { topic_id: topic })).v
  assert.equal(full.notes.length, 2)
  assert.equal(full.draft.points[pair[0]].text, 'Пункт')
  assert.match(full.link, /#\/t\//)
  assert.equal((await run(v, 'update_groups', { ops: gops })).v.saved, true)
  const flow = async (args = {}) => ((await v.callTool({ name: 'get_flow', arguments: args })).content as any)[0].text as string
  assert.match(await flow(), /Продажа \(group_id 1\)/)
  assert.match(await flow({ group: 'склад' }), new RegExp(`№${two} `))
  assert.match(await flow({ around: '1', depth: 2 }), /Шагов до экрана: 1/)

  const ops = [{ op: 'add', title: 'Первый запуск', due: '2027-01-15', screens: ['1'] }]
  assert.ok((await run(v, 'update_plan', { ops })).error)
  const dry = await run(m, 'update_plan', { ops, dry_run: true })
  assert.equal(dry.v.changes.length, 1)
  assert.equal((await run(m, 'get_plan')).v.stages.length, 0)
  assert.equal((await run(m, 'update_plan', { ops, why: 'Запуск' })).v.saved, true)
  {
    const p = (await run(m, 'get_plan', {})).v, x = p.stages.flatMap((s: any) => s.screens)[0].id
    assert.equal((await run(m, 'update_plan', { ops: [{ op: 'backlog', screens: [x], why: 'Позже' }], dry_run: true })).v.saved, false)
    assert.match((await run(m, 'update_plan', { ops: [{ op: 'backlog', screens: [x], why: 'Позже' }] })).v.changes[0], /В бэклог/)
    assert.equal((await run(m, 'get_plan', {})).v.backlog[0].screen_id, x)
    assert.equal((await run(m, 'update_plan', { ops: [{ op: 'restore', screens: [x], stage_id: p.stages.find((s: any) => s.screens.some((y: any) => y.id === x)).stage_id }] })).v.saved, true)
  }
  assert.equal((await run(v, 'get_plan')).v.stages[0].due, '2027-01-15')

  assert.ok((await run(v, 'create_table', { id: 'sprints', title: 'Спринты', text: 'Спринт\tЧасы' })).error)
  assert.equal((await run(m, 'create_table', { id: 'sprints', title: 'Спринты', text: 'Спринт;Часы\nС1;"4,5"\nС2;8' })).error, false)
  const tb = await run(v, 'get_table', { id: 'sprints', q: 'С2' })
  assert.equal(tb.v.n, 1)
  assert.equal(tb.content[1].text, '_row\tСпринт\tЧасы\n2\tС2\t8')
  assert.equal((await run(m, 'update_table', { id: 'sprints', base_n: 1, ops: [{ op: 'set', row: 2, column: 'Часы', value: 9 }] })).v.changes[0], 'С2: Часы: 8 → 9')
  assert.ok((await run(m, 'update_table', { id: 'sprints', base_n: 1, restore_n: 1 })).error)

  const bug = await run(v, 'report_issue', { id: '1', text: 'Кнопка не нажимается', files: [file.sha] })
  assert.equal(bug.error, false, String(bug.v))
  assert.ok((await run(v, 'update_issue', { issue_id: bug.v.issue_id, type: 'bug' })).error)
  assert.equal((await run(m, 'update_issue', { issue_id: bug.v.issue_id, type: 'bug', state: 'doing' })).v.state, 'doing')
  assert.equal((await run(v, 'list_issues')).v.issues[0].doer, 'agent-maxim')
  assert.equal((await run(v, 'list_issues', { state: 'done' })).v.count, 0)
  const wish = await run(v, 'report_issue', { id: '1', text: 'Хочу иначе' })
  await run(m, 'update_issue', { issue_id: wish.v.issue_id, type: 'change' })
  assert.equal((await run(v, 'propose_spec', { id: '1', base_n: 2, goal: 'Иначе', why: 'замечание', issue_id: wish.v.issue_id })).error, false)
  assert.equal((await run(v, 'list_issues', { all: true })).v.issues.find((x: any) => x.issue_id === wish.v.issue_id).state, 'spec')

  const d = app.core.drafts.ask(app.core.users.get('vitaly')!, { screen_id: '1', wish: 'Коротко' })
  assert.equal((await run(v, 'list_draft_requests')).v[0].wish, 'Коротко')
  const was = app.core.getScreen('1').latest_n
  const fill = await run(v, 'fill_draft', { draft_id: d.draft_id, goal: 'Из черновика', rules: ['Раз'], why: 'Заполнил агент' })
  assert.equal(fill.v.saved_to_spec, false, String(fill.v))
  assert.equal(app.core.getScreen('1').latest_n, was)
  assert.deepEqual(app.core.drafts.mine(app.core.users.get('vitaly')!, '1')!.spec, { goal: 'Из черновика', rules: ['Раз'] })

  app.auth.revoke('agent-vitaly')
  await assert.rejects(v.listTools())
})
