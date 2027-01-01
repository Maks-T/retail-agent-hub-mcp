import { createServer } from 'node:http'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { buildServer } from './tools.ts'

class ApiError extends Error {
  status: number
  constructor(status: number, message: string) { super(message); this.status = status }
}

/** planUrl: внутренний адрес приложения. Токен агента проверяет само приложение, здесь ничего не хранится. */
export function createMcp(planUrl: string) {
  const base = planUrl.replace(/\/$/, '')
  const hits = new Map<string, { n: number; at: number }>()
  const limited = (key: string, max: number) => {
    const now = Date.now()
    if (hits.size > 5000) hits.clear()
    const h = hits.get(key)
    if (!h || now - h.at > 60_000) { hits.set(key, { n: 1, at: now }); return false }
    return ++h.n > max
  }

  return createServer(async (req, res) => {
    const reply = (status: number, message: string, head = {}) => res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', ...head }).end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message }, id: null }))
    try {
      const path = (req.url ?? '/').split('?')[0]
      if (path === '/health') return void res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}')
      if (path !== '/mcp' && path !== '/') return void reply(404, 'Адрес MCP: /mcp')
      const auth = req.headers.authorization ?? ''
      const ip = String(req.headers['x-real-ip'] ?? req.socket.remoteAddress)
      const denied = () => reply(401, 'Нужен заголовок Authorization: Bearer <токен>', { 'www-authenticate': 'Bearer' })
      if (!/^Bearer \S{20,200}$/i.test(auth)) return void denied()
      if (limited(ip, 300)) return void reply(429, 'Слишком много запросов, подождите минуту')
      if (req.method !== 'POST') return void reply(405, 'Только POST', { allow: 'POST' })

      const call = async (url: string, init: RequestInit = {}) => {
        try { return await fetch(url, { ...init, signal: AbortSignal.timeout(url.endsWith('/api/builds') ? 90_000 : 30_000) }) } catch { throw new ApiError(502, 'Приложение не отвечает, попробуйте позже') }
      }
      const api = async (method: string, p: string, body?: unknown, project?: string) => {
        const r = await call(`${base}${project ? `/p/${project}` : ''}/api${p}`, { method, headers: { authorization: auth, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined })
        const json = r.headers.get('content-type')?.includes('json')
        const data: any = json ? await r.json() : await r.text()
        if (!r.ok) throw new ApiError(r.status, data?.error ?? `Ошибка приложения ${r.status}`)
        return data
      }
      const image = async (url: string) => {
        const r = await call(`${base}${new URL(url).pathname}`, { headers: { authorization: auth } })
        const mimeType = r.headers.get('content-type') ?? ''
        if (!r.ok || !mimeType.startsWith('image/')) return null
        const buf = Buffer.from(await r.arrayBuffer())
        return buf.length > 3_000_000 ? null : { data: buf.toString('base64'), mimeType }
      }

      const source = async (url: string) => {
        const r = await call(`${base}${new URL(url).pathname}`, { headers: { authorization: auth } })
        return r.ok ? r.text() : null
      }

      try { await api('GET', '/me') } catch (e: any) {
        return void (e.status === 401 ? denied() : reply(e.status ?? 502, e.message))
      }
      const chunks: Buffer[] = []
      let size = 0
      for await (const c of req) {
        size += c.length
        if (size > 4 << 20) return void reply(413, 'Слишком большой запрос', { connection: 'close' })
        chunks.push(c)
      }
      let body: unknown
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { return void reply(400, 'Неверный JSON') }
      const server = buildServer(api, image, source)
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
      res.on('close', () => { void transport.close(); void server.close() })
      await server.connect(transport)
      await transport.handleRequest(req, res, body)
    } catch (e: any) {
      console.error(e.message)
      if (!res.headersSent) reply(500, 'Ошибка сервера')
    }
  })
}
