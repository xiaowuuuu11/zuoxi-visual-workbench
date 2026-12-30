// Bake 的 vite.config.ts (0.0.7+ runtime). 已经 inline 了 rh-visual-edit 的
// rhSourcePlugin —— 模型不需要再调 rh-visual-edit skill 装它.
//
// ⚠️ 整体 Write 覆盖本文件是禁忌. 改时用 Read + Edit 局部改:
//   - 加 alias / 改 server 配置: 修对应字段
//   - 加别的 plugin: 在 plugins 数组里追加, 但 rhSourcePlugin() 必须在第 0 位 (enforce: 'pre' 保证它在 react/oxc 之前跑)
//   - 不要删 rhSourcePlugin 那段函数定义, 也不要删 @babel/parser / @babel/traverse / magic-string 这三个 import
import path from 'node:path'
import http from 'node:http'
import https from 'node:https'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { parse as babelParse } from '@babel/parser'
import _traverse from '@babel/traverse'
import MagicString from 'magic-string'

/** 把 /__comfy_view?filename=...&_host=127.0.0.1&_port=8188 代理到 http://<host>:<port>/view?...
 *  用于绕开浏览器对 ComfyUI /view 跨端口 fetch 的 CORS 限制，让历史记录封面能持久化为 dataURL。 */
function comfyViewProxyPlugin() {
  return {
    name: 'comfy-view-proxy',
    apply: 'serve' as const,
    configureServer(server: any) {
      server.middlewares.use('/__comfy_view', (req: any, res: any) => {
        try {
          const u = new URL(req.url || '', 'http://127.0.0.1')
          const host = u.searchParams.get('_host') || '127.0.0.1'
          const port = Number(u.searchParams.get('_port') || '8188')
          u.searchParams.delete('_host')
          u.searchParams.delete('_port')
          const qs = u.searchParams.toString()
          const upstreamPath = `/view${qs ? `?${qs}` : ''}`
          const upstream = http.request({
            host,
            port,
            path: upstreamPath,
            method: req.method || 'GET',
            headers: { ...(req.headers || {}), host: `${host}:${port}` },
          }, (up: http.IncomingMessage) => {
            // 透传 CORS 头，保证浏览器端 fetch 无 CORS 障碍
            const headers = { ...(up.headers || {}) }
            headers['access-control-allow-origin'] = '*'
            res.writeHead(up.statusCode || 502, headers)
            up.pipe(res)
          })
          upstream.on('error', (err: any) => {
            res.writeHead(502, { 'Content-Type': 'text/plain', 'access-control-allow-origin': '*' })
            res.end(`comfy proxy error: ${err?.message || 'unknown'}`)
          })
          req.pipe(upstream)
        } catch (e: any) {
          res.writeHead(500, { 'Content-Type': 'text/plain', 'access-control-allow-origin': '*' })
          res.end(`comfy proxy fatal: ${e?.message || 'unknown'}`)
        }
      })
    },
  }
}

/**
 * Local-only upstream proxy for RunningHub AI/OpenAPI.
 * The browser cannot reliably POST to RH directly because of CORS and some
 * Windows network policies. The user's key stays in the request headers and
 * is never written to the Vite process environment.
 */
function runningHubProxyPlugin() {
  return {
    name: 'runninghub-upstream-proxy',
    apply: 'serve' as const,
    configureServer(server: any) {
      const forward = (prefix: string, upstreamBase: string) => {
        server.middlewares.use(prefix, (req: any, res: any) => {
          const requestPath = String(req.url || '/').split('?')[0]
          const rawPath = requestPath.startsWith(prefix) ? requestPath.slice(prefix.length) || '/' : requestPath
          const query = String(req.url || '').includes('?') ? `?${String(req.url).split('?').slice(1).join('?')}` : ''
          const target = new URL(`${upstreamBase}${rawPath}${query}`)
          const headers: Record<string, string> = { ...(req.headers || {}) }
          delete headers.host
          delete headers.connection
          headers.host = target.host
          const client = https.request({
            protocol: target.protocol,
            hostname: target.hostname,
            port: target.port || 443,
            path: `${target.pathname}${target.search}`,
            method: req.method || 'GET',
            headers,
          }, (up: any) => {
            res.writeHead(up.statusCode || 502, {
              ...up.headers,
              'access-control-allow-origin': req.headers?.origin || '*',
              'access-control-allow-headers': '*',
            })
            up.pipe(res)
          })
          client.on('error', (err: any) => {
            res.writeHead(502, { 'Content-Type': 'application/json', 'access-control-allow-origin': '*' })
            res.end(JSON.stringify({ error: 'runninghub_proxy_error', message: err?.message || 'RunningHub 网络请求失败' }))
          })
          req.pipe(client)
        })
      }
      // /__rh/chat/completions -> https://llm.runninghub.ai/v1/chat/completions
      // /__rh-ai/<model>/* and /__rh-ai/query are AI-site model proxy fallbacks.
      forward('/__rh', 'https://llm.runninghub.ai/v1')
      forward('/__rh-ai', 'https://www.runninghub.ai/openapi/v2')
      // 账号管理：RunningHub 账户信息（/uc/openapi/accountStatus 不在 /openapi/v2 下）
      forward('/__rh-account', 'https://www.runninghub.cn')
      forward('/__rh-ai-account', 'https://www.runninghub.ai')
    },
  }
}

// @babel/traverse 在不同 bundler 下 ESM/CJS interop 形态不一致, 兜底取 default.
const traverse = ((_traverse as any).default ?? _traverse) as typeof _traverse

// Infinite Canvas mock API：拦截 canvas.html 对 /api/canvases 的请求，直接返回内存中的画布数据，无需跑 Python 后端
function canvasMockPlugin() {
  const canvases = new Map<string, any>()
  const DEFAULT_CANVAS = {
    id: 'default', title: '我的画布', kind: 'classic', project: 'default',
    nodes: [], connections: [], viewport: { x: 100, y: 100, scale: 1 },
    logs: [], created: Date.now(), updated_at: Date.now(),
  }
  canvases.set('default', DEFAULT_CANVAS)

  return {
    name: 'canvas-mock',
    apply: 'serve' as const,
    configureServer(server: any) {
      server.middlewares.use('/api', (req: any, res: any, next: any) => {
        const pathname = (req.url || '').split('?')[0]
        const send = (code: number, data: any) => {
          res.statusCode = code
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify(data))
        }
        // 画布列表
        if (pathname === '/canvases' && req.method === 'GET') {
          return send(200, [...canvases.values()])
        }
        // 创建画布
        if (pathname === '/canvases' && req.method === 'POST') {
          let body = ''
          req.on('data', (c: Buffer) => (body += c))
          req.on('end', () => {
            try {
              const data = JSON.parse(body || '{}')
              const id = data.id || `c-${Date.now()}`
              const canvas = { ...DEFAULT_CANVAS, ...data, id, updated_at: Date.now() }
              canvases.set(id, canvas)
              send(200, canvas)
            } catch (e: any) { send(500, { error: String(e) }) }
          })
          return
        }
        // /canvases/:id
        const m = pathname.match(/^\/canvases\/([^/]+)$/)
        if (m) {
          const id = decodeURIComponent(m[1])
          if (req.method === 'GET') {
            if (canvases.has(id)) return send(200, canvases.get(id))
            return send(404, { error: 'not found' })
          }
          if (req.method === 'PATCH' || req.method === 'PUT') {
            let body = ''
            req.on('data', (c: Buffer) => (body += c))
            req.on('end', () => {
              try {
                const data = JSON.parse(body || '{}')
                const cur = canvases.get(id) || { ...DEFAULT_CANVAS, id }
                const merged = { ...cur, ...data, id, updated_at: Date.now() }
                canvases.set(id, merged)
                send(200, merged)
              } catch (e: any) { send(500, { error: String(e) }) }
            })
            return
          }
        }
        // 其他 /api 路径不处理，让 vite 默认 404
        next()
      })
    },
  }
}

// rh-visual-edit: 独立 Vite plugin, 给每个 JSX 元素加 data-rh-src="<rel>:<line>:<col>".
// 不依赖 @vitejs/plugin-react 的 babel hook (plugin-react v6+ 已切到 oxc, 不再接受 babel 选项).
function rhSourcePlugin() {
  return {
    name: 'rh-source',
    enforce: 'pre' as const,
    apply: 'serve' as const,
    transform(code: string, id: string) {
      const cleanId = id.split('?')[0]
      if (!/\.(jsx|tsx)$/.test(cleanId)) return null
      if (cleanId.includes('/node_modules/')) return null
      let ast: any
      try {
        ast = babelParse(code, {
          sourceType: 'module',
          allowReturnOutsideFunction: true,
          plugins: ['jsx', 'typescript'],
        })
      } catch {
        return null
      }
      const cwd = process.cwd()
      const rel = cleanId.startsWith(cwd + '/') ? cleanId.slice(cwd.length + 1) : cleanId
      const filename = rel.replace(/\\/g, '/')
      const ms = new MagicString(code)
      traverse(ast, {
        JSXOpeningElement(p: any) {
          const node = p.node
          const loc = node.loc
          if (!loc) return
          const exists = node.attributes.some(
            (a: any) => a.type === 'JSXAttribute' && a.name && a.name.name === 'data-rh-src',
          )
          if (exists) return
          const nameNode = node.name
          if (!nameNode || nameNode.end == null) return
          // TSX 里 <Foo<T> /> 合法; 必须插在 typeArguments 之后, 否则会变成
          // <Foo data-rh-src="..."<T> /> 导致 oxc/babel 解析失败.
          const insertEnd =
            (node.typeArguments && node.typeArguments.end) ??
            (node.typeParameters && node.typeParameters.end) ??
            nameNode.end
          ms.appendRight(
            insertEnd,
            ` data-rh-src="${filename}:${loc.start.line}:${loc.start.column}"`,
          )
        },
      })
      if (!ms.hasChanged()) return null
      return {
        code: ms.toString(),
        map: ms.generateMap({ hires: true, source: id }),
      }
    },
  }
}

export default defineConfig({
  plugins: [comfyViewProxyPlugin(), runningHubProxyPlugin(), canvasMockPlugin(), rhSourcePlugin(), react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  // 用默认 node_modules/.vite（VIBEX 网关对这个路径已做转发）；
  // EXDEV 跨挂载 rename 问题通过「启动前清空旧缓存、首次构建直接写最终位置」规避
  // 强制预构建 react-router 间接引入的 cookie 模块
  optimizeDeps: {
    include: ['cookie', 'set-cookie-parser'],
  },
  server: {
    allowedHosts: ['.runninghub.cn', '.vibex.cn'],
    host: '0.0.0.0',
    port: 8000,
    strictPort: true,
  },
  preview: {
    host: '0.0.0.0',
    port: 8000,
  },
})
